import type { AttendanceLog, Employee, Shift } from './types';

const DEFAULT_SHIFT: Pick<Shift, 'id' | 'name' | 'start_time' | 'end_time' | 'grace_minutes'> = {
  id: 'default',
  name: 'Default',
  start_time: '09:00',
  end_time: '18:00',
  grace_minutes: 10,
};

// Lowest `id` among matches, not just the first one the array happens to
// list first — shifts are fetched with no `.order()` anywhere, so array
// order isn't guaranteed. If an admin ever creates two shift templates for
// the same employee or department (nothing stops that), this needs to pick
// the SAME one every time and agree with the server's own tiebreak
// (`order by s.id limit 1` in find_employee_shift, supabase/payroll.sql).
function lowestId<T extends { id: string }>(candidates: T[]): T | undefined {
  return candidates.reduce<T | undefined>((min, s) => (!min || s.id < min.id ? s : min), undefined);
}

// Mirrors find_employee_shift() in supabase/payroll.sql: employee's own shift,
// else their department's, else the default.
export function resolveShift(employee: Employee, shifts: Shift[]) {
  const own = lowestId(shifts.filter(s => s.employee_id === employee.id));
  if (own) return own;
  const dept = lowestId(shifts.filter(s => s.employee_id === null && s.department === employee.department));
  if (dept) return dept;
  return DEFAULT_SHIFT;
}

/** employeeId -> work_date (YYYY-MM-DD) -> shift_id, from employee_daily_shifts.
 * A `null` value means an explicit Week Off row exists for that date. No entry
 * for a date at all means "not on the roster" — falls back to resolveShift(). */
export type DailyShiftByDate = Map<string, Map<string, string | null>>;

/** employeeId -> weekday (0=Sunday..6=Saturday) -> shift_id, from
 * employee_weekly_pattern (20260818100000) — the Monthly Roster's fallback
 * for any date with no exact-date row: build it once, an employee with no
 * pattern of their own falls through resolveShiftForDate() to resolveShift()
 * exactly as before. Same null-means-Week-Off convention as DailyShiftByDate. */
export type WeeklyPatternByEmployee = Map<string, Map<number, string | null>>;

export function buildWeeklyPatternByEmployee(
  rows: { employee_id: string; weekday: number; shift_id: string | null }[]
): WeeklyPatternByEmployee {
  const map: WeeklyPatternByEmployee = new Map();
  for (const r of rows) {
    let perWeekday = map.get(r.employee_id);
    if (!perWeekday) {
      perWeekday = new Map();
      map.set(r.employee_id, perWeekday);
    }
    perWeekday.set(r.weekday, r.shift_id);
  }
  return map;
}

/** Sentinel for "explicitly no shift today" (Week Off), distinct from a day
 * with no roster entry at all (which still resolves via resolveShift()). */
export const WEEK_OFF = { id: 'week-off', name: 'Week Off' } as const;
export type ResolvedShift = Shift | typeof DEFAULT_SHIFT | typeof WEEK_OFF;

export function isWeekOff(shift: ResolvedShift): shift is typeof WEEK_OFF {
  return shift === WEEK_OFF;
}

/** Mirrors find_employee_shift_for_date() in the roster migration: an
 * employee_daily_shifts row for this exact date wins (its shift, or
 * WEEK_OFF if shift_id is null) — a deliberate, specific override, so it
 * beats everything else including a company-wide Week-off below. No roster
 * row at all falls through to a matching weekday in employee_weekly_pattern
 * (20260818100000) — the Monthly Roster auto-fills every blank day from this
 * exact fallback, so an employee's Weekly Pattern is always live the moment
 * it's set, with no separate mode to switch on. After that, falls through to
 * a company-wide Week-off date (weeklyOffDay or a company_holidays row,
 * passed in by the caller — see lib/weekOff.ts) if this date is one, and
 * only then to the normal own-shift/department/default chain — an employee
 * with no weekly pattern of their own sees no change from before. */
export function resolveShiftForDate(
  employee: Employee,
  shifts: Shift[],
  date: string,
  dailyShiftByDate?: DailyShiftByDate,
  companyWeekOffDates?: Set<string>,
  weeklyPattern?: WeeklyPatternByEmployee
): ResolvedShift {
  const perDate = dailyShiftByDate?.get(employee.id);
  if (perDate?.has(date)) {
    const shiftId = perDate.get(date);
    if (shiftId === null) return WEEK_OFF;
    const shift = shifts.find(s => s.id === shiftId);
    if (shift) return shift;
  }
  const perWeekday = weeklyPattern?.get(employee.id);
  if (perWeekday?.size) {
    const weekday = new Date(date + 'T00:00:00Z').getUTCDay();
    if (perWeekday.has(weekday)) {
      const shiftId = perWeekday.get(weekday);
      if (shiftId === null) return WEEK_OFF;
      const shift = shifts.find(s => s.id === shiftId);
      if (shift) return shift;
    }
  }
  if (companyWeekOffDates?.has(date)) return WEEK_OFF;
  return resolveShift(employee, shifts);
}

function isOvernightShift(shift: Pick<Shift, 'start_time' | 'end_time'>) {
  return toMinutes(shift.end_time) <= toMinutes(shift.start_time);
}

/** The punches that count as checking in for the night shift that began on
 * `date`: from 4 hours before it starts until midnight. */
function eveningPunches(date: string, shift: Pick<Shift, 'start_time'>, logs: AttendanceLog[]) {
  const from = nepalDateTimeToUtcMs(date, shift.start_time) - 4 * 3600000;
  const midnight = nepalDateTimeToUtcMs(addDays(date, 1), '00:00');
  return logs.filter(l => {
    const t = Date.parse(l.punch_time);
    return t >= from && t < midnight;
  });
}

/** Whether the night shift that began on `date` takes the next morning's
 * punches. It does, unless nobody checked in that evening and the next day
 * (`next`) is a day shift: then an early arrival belongs to that day. `logs`
 * are one employee's. Mirrors shift_window_for_date()
 * (20261201260000_idle_night_shift.sql). */
export function nightKeepsMorning(date: string, shift: Pick<Shift, 'start_time'>, logs: AttendanceLog[], next: ResolvedShift) {
  return isWeekOff(next) || isOvernightShift(next) || eveningPunches(date, shift, logs).length > 0;
}

export function formatShiftHours(shift: Pick<Shift, 'start_time' | 'end_time'>) {
  return `${shift.start_time.slice(0, 5)}–${shift.end_time.slice(0, 5)}`;
}

export type DayStatus = {
  hasIn: boolean;
  hasOut: boolean;
  isLate: boolean;
  isEarly: boolean;
  checkIn: AttendanceLog;
  checkOut: AttendanceLog | null;
  /** Minutes the check-in was AFTER shift start (0 if on time / early). */
  lateMinutes: number;
  /** Minutes the check-out was BEFORE shift end (0 if on time / late). */
  earlyMinutes: number;
  /** Minutes the check-in was BEFORE shift start (0 if on time / late). */
  earlyArrivalMinutes: number;
  /** Minutes the check-out was AFTER shift end (0 if on time / early). */
  lateDepartureMinutes: number;
  /** Worked minutes this day — 0 until there's both an in and an out. */
  totalMinutes: number;
  /** Minutes worked beyond the shift's duration — 0 unless totalMinutes exceeds it. */
  overtimeMinutes: number;
};

/** Punch type -> the label shown everywhere a single punch is rendered
 * (live feeds, history rows, request review). Only '0'/'1' are produced now;
 * legacy '2'/'3' (break punches, since removed) fall through to Check In. */
export function punchTypeLabel(punchType: string): string {
  return punchType === '1' ? 'Check Out' : 'Check In';
}

/** Minutes -> "Xh Ym" — used everywhere a duration (late-by, early-by, total
 * hours, overtime) is shown, so every table reads the same way. */
export function formatHoursMinutes(minutes: number) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h}h ${m}m`;
}

function toMinutes(hhmm: string) {
  const [h, m] = hhmm.slice(0, 5).split(':').map(Number);
  return h * 60 + m;
}

/** Asia/Kathmandu is a fixed UTC+5:45 offset (no DST) — same value
 * calc_payroll_fields() in supabase/payroll.sql converts to via
 * `at time zone 'Asia/Kathmandu'`. */
const NEPAL_OFFSET_MINUTES = 5 * 60 + 45;

/** Today's date, in Nepal local time, as "YYYY-MM-DD" — computed from the
 * viewer's real UTC instant plus the fixed Nepal offset, not the viewer's own
 * system clock/timezone. Used to tell whether a payroll_summaries row for a
 * given work_date can still change (the day isn't over yet in Nepal, so more
 * punches — like a checkout — can still land after that row was computed). */
export function nepalTodayIso() {
  return nepalDateKey(new Date().toISOString());
}

/** Which Nepal-local calendar date (YYYY-MM-DD) a punch's real UTC instant
 * falls on — NOT `iso.slice(0, 10)`, which reads the UTC date. Nepal is
 * UTC+5:45, so any punch between 00:00-05:44 Nepal time is still the
 * PREVIOUS UTC calendar date; a raw slice silently bucketed those punches
 * under the wrong day everywhere it was used instead of this. */
export function nepalDateKey(iso: string) {
  const d = new Date(new Date(iso).getTime() + NEPAL_OFFSET_MINUTES * 60000);
  return d.toISOString().slice(0, 10);
}

/** Minute-of-day for a punch, in Nepal local time — computed from the punch's
 * real UTC instant plus the fixed Nepal offset, NOT the viewer's own system
 * clock. This used to read the browser's local time (via Date#getHours()),
 * which only produced correct Late/Early numbers when the person looking at
 * the screen happened to have their computer set to Nepal time too — anyone
 * viewing from a different timezone got systematically wrong late/early
 * minutes for every "live" (not yet in payroll_summaries) row, while
 * finalized rows (computed server-side with the fixed Asia/Kathmandu
 * conversion) were correct. Must keep agreeing with that server-side
 * conversion for live and finalized numbers to match. */
export function punchMinuteOfDay(iso: string) {
  const d = new Date(iso);
  const utcMinutes = d.getUTCHours() * 60 + d.getUTCMinutes();
  return (((utcMinutes + NEPAL_OFFSET_MINUTES) % 1440) + 1440) % 1440;
}

/** One calendar day's punches -> the two that actually count: first
 * check-in (or earliest punch) is "in", last check-out (or latest punch, if
 * there's more than one) is "out". Any other punch that day (duplicate
 * ZKTeco taps, etc.) is neither. Mirrors calculateDailyRecord() in calc.js.
 *
 * Legacy break punches ('2'/'3', no longer created) are filtered out first —
 * one could otherwise be mistaken for the day's check-out. */
/** Minimum gap between two punches for the second to count — a read inside
 * this window is a mis-tap (the scanner double-firing, or a stray opposite
 * punch seconds after arriving) and is dropped. Without this, two same-minute
 * punches become a check-in + an instant check-out and zero the day's pay.
 * Mirrors the reject_rapid_duplicate_punch DB trigger. */
export const PUNCH_DEDUP_MINUTES = 15;

/** Drop any punch that lands within PUNCH_DEDUP_MINUTES of the previous KEPT
 * punch (the window resets to each punch that survives). */
export function dedupePunches(sorted: AttendanceLog[]): AttendanceLog[] {
  const gapMs = PUNCH_DEDUP_MINUTES * 60 * 1000;
  const kept: AttendanceLog[] = [];
  for (const l of sorted) {
    const prev = kept[kept.length - 1];
    if (!prev || new Date(l.punch_time).getTime() - new Date(prev.punch_time).getTime() >= gapMs) {
      kept.push(l);
    }
  }
  return kept;
}

/** The deduped, chronologically sorted '0'/'1' punches for one day/window —
 * shared by selectDayPunches() (picks the day's checkIn/checkOut off it) and
 * pairedWorkedMinutes() (sums every in/out pair off the same list), so the
 * two can never disagree about which punches exist. */
function dedupedInOutPunches(logs: AttendanceLog[]): AttendanceLog[] {
  return dedupePunches(
    logs
      .filter(l => l.punch_type !== '2' && l.punch_type !== '3')
      .sort((a, b) => a.punch_time.localeCompare(b.punch_time))
  );
}

export function selectDayPunches(logs: AttendanceLog[]): { checkIn: AttendanceLog; checkOut: AttendanceLog | null } {
  const sorted = dedupedInOutPunches(logs);
  const checkIn = sorted.find(l => l.punch_type === '0') ?? sorted[0];
  const outCandidates = sorted.filter(l => l.punch_type === '1');
  const checkOut = outCandidates.length
    ? outCandidates[outCandidates.length - 1]
    : sorted.length > 1
      ? sorted[sorted.length - 1]
      : null;
  return { checkIn, checkOut: checkOut !== checkIn ? checkOut : null };
}

function minutesBetween(a: AttendanceLog, b: AttendanceLog): number {
  return (new Date(b.punch_time).getTime() - new Date(a.punch_time).getTime()) / 60000;
}

type Pairing = { pairs: [AttendanceLog, AttendanceLog][]; unpaired: boolean };

/** Pairs genuine '0' (open) / '1' (close) punches. A '0' with no open pair
 * starts one; a '1' closes whatever's open and is otherwise ignored — so an
 * unmatched extra check-in (forgot to punch out, then punched in again)
 * simply never closes and contributes nothing, rather than being paired with
 * whatever comes next regardless of its type. */
function pairByType(sorted: AttendanceLog[]): Pairing {
  const pairs: [AttendanceLog, AttendanceLog][] = [];
  let unpaired = false;
  let openIn: AttendanceLog | null = null;
  for (const p of sorted) {
    if (p.punch_type === '0') {
      if (!openIn) openIn = p;
      else unpaired = true;
    } else if (openIn) {
      pairs.push([openIn, p]);
      openIn = null;
    } else {
      unpaired = true;
    }
  }
  return { pairs, unpaired: unpaired || !!openIn };
}

/** The device doesn't distinguish check-in from check-out at all (every
 * punch shares the same type — e.g. a terminal with its Punch State setting
 * off) — the only signal left is chronological order. An EVEN count pairs
 * cleanly as IN/OUT/IN/OUT (a day with one break shows up as exactly two such
 * pairs); an ODD count has an unmatched middle punch with no way to tell
 * whether it's a mis-tap or a break with no recorded return, so it falls back
 * to the plain first-to-last span instead of guessing. */
function pairByPosition(sorted: AttendanceLog[]): Pairing {
  if (sorted.length < 2) return { pairs: [], unpaired: sorted.length === 1 };
  if (sorted.length % 2 !== 0) {
    return { pairs: [[sorted[0], sorted[sorted.length - 1]]], unpaired: true };
  }
  const pairs: [AttendanceLog, AttendanceLog][] = [];
  for (let i = 0; i + 1 < sorted.length; i += 2) pairs.push([sorted[i], sorted[i + 1]]);
  return { pairs, unpaired: false };
}

function pairDay(logs: AttendanceLog[]): Pairing & { sorted: AttendanceLog[] } {
  const sorted = dedupedInOutPunches(logs);
  const hasRealCheckout = sorted.some(l => l.punch_type === '1');
  return { sorted, ...(hasRealCheckout ? pairByType(sorted) : pairByPosition(sorted)) };
}

export type DayBreaks = {
  /** Time away between one worked pair and the next, in time order. */
  breaks: { from: string; to: string }[];
  breakMinutes: number;
  /** A punch with no partner — the day's hours could not be paired cleanly. */
  unpaired: boolean;
  /** Every punch the pairing looked at, in time order. */
  punches: string[];
};

/** The breaks inside one day: the gaps between the worked pairs that
 * pairedWorkedMinutes() sums, so the two always agree. */
export function dayBreaks(logs: AttendanceLog[]): DayBreaks {
  const { sorted, pairs, unpaired } = pairDay(logs);
  const breaks = pairs.slice(1).map(([inPunch], i) => ({ from: pairs[i][1].punch_time, to: inPunch.punch_time }));
  const breakMinutes = pairs.slice(1).reduce((sum, [inPunch], i) => sum + Math.round(minutesBetween(pairs[i][1], inPunch)), 0);
  return { breaks, breakMinutes, unpaired, punches: sorted.map(l => l.punch_time) };
}

/** Worked minutes for one day, summed across every check-in/check-out PAIR
 * instead of spanned from the first punch to the last — so a break (punch
 * out, then punch back in later on the same device used for the shift) isn't
 * counted as time worked. Not the removed break-punch feature (dedicated
 * Start/End Break punch types, undone in 20260904100000_remove_break_concept
 * — this needs no new punch type, just pairs up the ordinary check-in/
 * check-out punches restaurant/retail staff already tap for a lunch break.
 *
 * Prefers pairing by real punch type (pairByType) whenever the device
 * reports at least one genuine '1' — that's more robust against a stray
 * unmatched check-in. Falls back to pairing by chronological position
 * (pairByPosition) only when the device gives no usable type signal at all
 * (every punch typed the same, e.g. Chiyapur's terminal), since otherwise
 * every such day would silently keep counting its break as worked time. */
export function pairedWorkedMinutes(logs: AttendanceLog[]): number {
  return Math.round(pairDay(logs).pairs.reduce((total, [a, b]) => total + minutesBetween(a, b), 0));
}

/** One calendar day's punches -> attendance state for that day. */
export function computeDayStatus(
  logs: AttendanceLog[],
  shift: Pick<Shift, 'start_time' | 'end_time' | 'grace_minutes'>
): DayStatus {
  const { checkIn, checkOut } = selectDayPunches(logs);
  const hasOut = !!checkOut;

  const shiftStartMin = toMinutes(shift.start_time);
  const shiftEndMin = toMinutes(shift.end_time);
  const inMin = punchMinuteOfDay(checkIn.punch_time);
  const isLate = inMin > shiftStartMin + shift.grace_minutes;
  const lateMinutes = isLate ? inMin - shiftStartMin : 0;
  // Arrived ahead of the shift. Clamped: a value beyond half a day is a
  // minute-of-day wrap artefact on an overnight shift, not a real early-in.
  const rawEarlyArrival = inMin < shiftStartMin ? shiftStartMin - inMin : 0;
  const earlyArrivalMinutes = rawEarlyArrival > 720 ? 0 : rawEarlyArrival;

  const outMin = hasOut ? punchMinuteOfDay(checkOut!.punch_time) : null;
  const isEarly = outMin !== null && outMin < shiftEndMin;
  const earlyMinutes = isEarly ? shiftEndMin - outMin! : 0;
  // Stayed past the shift end (overlaps the Overtime column, shown here too
  // as a punctuality signal). Same overnight-wrap clamp as early arrival.
  const rawLateDeparture = outMin !== null && outMin > shiftEndMin ? outMin - shiftEndMin : 0;
  const lateDepartureMinutes = rawLateDeparture > 720 ? 0 : rawLateDeparture;

  const shiftDurationMin =
    shiftEndMin > shiftStartMin ? shiftEndMin - shiftStartMin : 24 * 60 - shiftStartMin + shiftEndMin;
  const totalMinutes = hasOut ? pairedWorkedMinutes(logs) : 0;
  const overtimeMinutes = totalMinutes > shiftDurationMin ? totalMinutes - shiftDurationMin : 0;

  return {
    hasIn: true,
    hasOut,
    isLate,
    isEarly,
    checkIn,
    checkOut: hasOut ? checkOut : null,
    lateMinutes,
    earlyMinutes,
    earlyArrivalMinutes,
    lateDepartureMinutes,
    totalMinutes,
    overtimeMinutes,
  };
}

/** Early-arrival / late-departure minutes computed straight from two ISO
 * punch timestamps against a shift — for callers that have a finalized
 * payroll_summaries row (its check_in/check_out) rather than raw punches.
 * Same overnight-wrap clamp as computeDayStatus(). */
export function edgePunctuality(
  checkInIso: string | null,
  checkOutIso: string | null,
  shift: Pick<Shift, 'start_time' | 'end_time'>
): { earlyArrivalMinutes: number; lateDepartureMinutes: number } {
  const shiftStartMin = toMinutes(shift.start_time);
  const shiftEndMin = toMinutes(shift.end_time);
  let earlyArrivalMinutes = 0;
  let lateDepartureMinutes = 0;
  if (checkInIso) {
    const inMin = punchMinuteOfDay(checkInIso);
    const raw = inMin < shiftStartMin ? shiftStartMin - inMin : 0;
    earlyArrivalMinutes = raw > 720 ? 0 : raw;
  }
  if (checkOutIso) {
    const outMin = punchMinuteOfDay(checkOutIso);
    const raw = outMin > shiftEndMin ? outMin - shiftEndMin : 0;
    lateDepartureMinutes = raw > 720 ? 0 : raw;
  }
  return { earlyArrivalMinutes, lateDepartureMinutes };
}

/** Same as computeDayStatus(), but for a ResolvedShift that might be
 * WEEK_OFF — a day nothing was scheduled, so never late/early, but any
 * hours actually punched still count (entirely as overtime, since there
 * were 0 scheduled hours to exceed). Mirrors calc_payroll_fields()'s
 * is_week_off branch. */
export function computeDayStatusForResolvedShift(logs: AttendanceLog[], resolved: ResolvedShift): DayStatus {
  if (isWeekOff(resolved)) {
    const { checkIn, checkOut } = selectDayPunches(logs);
    const hasOut = !!checkOut;
    const totalMinutes = hasOut ? pairedWorkedMinutes(logs) : 0;
    return {
      hasIn: true,
      hasOut,
      isLate: false,
      isEarly: false,
      checkIn,
      checkOut: hasOut ? checkOut : null,
      lateMinutes: 0,
      earlyMinutes: 0,
      earlyArrivalMinutes: 0,
      lateDepartureMinutes: 0,
      totalMinutes,
      overtimeMinutes: totalMinutes,
    };
  }
  return computeDayStatus(logs, resolved);
}

/** The UTC instant for `time` (HH:MM) on `dateKey` (YYYY-MM-DD), read as
 * Nepal local time — the inverse of punchMinuteOfDay()'s conversion. */
export function nepalDateTimeToUtcMs(dateKey: string, time: string): number {
  const [y, m, d] = dateKey.split('-').map(Number);
  const [hh, mm] = time.slice(0, 5).split(':').map(Number);
  return Date.UTC(y, m - 1, d, hh, mm) - NEPAL_OFFSET_MINUTES * 60000;
}

/** `date` ("YYYY-MM-DD") moved by `days`. */
export function addDays(date: string, days: number) {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The punches to ask the database for when showing the Nepal days `from`..`to`:
 * `.gte('punch_time', since).lt('punch_time', before)`. punch_time is a real
 * instant, so the limits are Nepal midnights — asking by UTC date lost every
 * punch before 05:45 on the first day. A day more at each end: a night shift
 * that began the day before owns some of the first morning, and the last day's
 * night shift ends the morning after. Daily results and the roster are needed
 * from addDays(from, -1) for the same reason. */
export function punchRange(from: string, to: string): { since: string; before: string } {
  return {
    since: new Date(nepalDateTimeToUtcMs(addDays(from, -1), '00:00')).toISOString(),
    before: new Date(nepalDateTimeToUtcMs(addDays(to, 2), '00:00')).toISOString(),
  };
}

/** Drops from each date's bucket any punch that a saved payroll_summaries row
 * for a DIFFERENT date already used as its check-in or check-out. The server
 * can hand a punch to a neighbouring day — an overnight window, or a Week Off
 * duty taking the next morning's punch as its check-out
 * (week_off_duty_checkout(), 20260911120000) — and a day left with no saved
 * row of its own is rebuilt here from raw punches, which would otherwise
 * count that same punch a second time as its own check-in. Summaries dated
 * `today` are ignored, as every caller computes today live. Mutates and
 * returns `byDate`. */
export function dropPunchesClaimedBySummaries(
  byDate: Map<string, AttendanceLog[]>,
  employeeSummaries: SummaryLike[],
  today: string
): Map<string, AttendanceLog[]> {
  const claimedBy = new Map<number, string>();
  for (const s of employeeSummaries) {
    if (s.work_date === today) continue;
    for (const t of [s.check_in, s.check_out]) {
      if (t) claimedBy.set(Date.parse(t), s.work_date);
    }
  }
  const spans = correctedSpans(employeeSummaries);
  if (claimedBy.size === 0 && spans.length === 0) return byDate;
  for (const [date, list] of byDate) {
    const kept = list.filter(l => {
      const t = Date.parse(l.punch_time);
      const owner = claimedBy.get(t);
      if (owner !== undefined && owner !== date) return false;
      return !spans.some(sp => sp.date !== date && t >= sp.start && t < sp.end);
    });
    if (kept.length === list.length) continue;
    if (kept.length > 0) byDate.set(date, kept);
    else byDate.delete(date);
  }
  return byDate;
}

/** A day an admin deleted with Correction mode's Delete: a locked
 * (manually_corrected) payroll_summaries row with no check-in or check-out.
 * The day's punches stay in attendance_logs but are ignored — it reads as
 * Absent, or Week Off on a day off — and neither a device re-sync nor the
 * nightly recompute can bring them back (compute_payroll_summaries() never
 * touches a corrected row). Adding attendance for the day replaces it. */
export function isDeletedDay(
  s: { manually_corrected?: boolean; check_in: string | null; check_out?: string | null } | null | undefined
): boolean {
  return !!s && !!s.manually_corrected && !s.check_in && !s.check_out;
}

type SummaryLike = {
  employee_id?: string;
  work_date: string;
  check_in: string | null;
  check_out: string | null;
  manually_corrected?: boolean;
};

/** The time a manual correction records, to the minute: corrections are
 * entered as HH:MM while the device stamps seconds, so a check-out of 17:23
 * covers a 17:23:16 punch. Mirrors punch_claimed_by_correction()
 * (20260911130000). */
function correctedSpans(summaries: SummaryLike[]): { date: string; start: number; end: number }[] {
  const out: { date: string; start: number; end: number }[] = [];
  for (const s of summaries) {
    if (!s.manually_corrected || !s.check_in) continue;
    const minute = (iso: string) => Math.floor(Date.parse(iso) / 60000) * 60000;
    out.push({ date: s.work_date, start: minute(s.check_in), end: minute(s.check_out ?? s.check_in) + 60000 });
  }
  return out;
}

/** `summaries` minus any automatic (not manually corrected) row whose
 * check-in lies inside a correction made on ANOTHER date for the same
 * employee — e.g. a day corrected to run 12 Aug 09:09 -> 13 Aug 17:23 owns
 * the 17:23 punch, so a 13 Aug row built from that punch is superseded. The
 * server drops such rows on its next recalculation (20260911130000); this
 * keeps every page right in the meantime. */
export function withoutSupersededSummaries<T extends SummaryLike & { employee_id: string }>(summaries: T[]): T[] {
  const spansByEmployee = new Map<string, { date: string; start: number; end: number }[]>();
  for (const s of summaries) {
    if (!s.manually_corrected || !s.check_in) continue;
    const list = spansByEmployee.get(s.employee_id) ?? [];
    list.push(...correctedSpans([s]));
    spansByEmployee.set(s.employee_id, list);
  }
  if (spansByEmployee.size === 0) return summaries;
  return summaries.filter(s => {
    if (s.manually_corrected || !s.check_in) return true;
    const spans = spansByEmployee.get(s.employee_id);
    if (!spans) return true;
    const t = Date.parse(s.check_in);
    return !spans.some(sp => sp.date !== s.work_date && t >= sp.start && t < sp.end);
  });
}

/** Corrects a `byDate` grouping (built by each call site the usual way —
 * bucketing raw punches by their own calendar date) for overnight shifts
 * (Night Duty, Day & Night Duty): a shift starting in the evening has its
 * check-out land on the NEXT calendar date, so naive same-date bucketing
 * loses the shift entirely (the start date sees no matching check-out, and
 * the end date mislabels the lone check-out as its own stray check-in).
 * Mirrors shift_window_for_date()/compute_payroll_summaries()'s fix
 * server-side: for any date whose resolved shift crosses midnight, rebuild
 * that date's bucket from a window starting at the shift's scheduled start
 * and spanning its duration plus a 2-hour overtime allowance, then strip
 * whatever punches that window claimed out of neighboring dates' buckets
 * so nothing gets double-counted. Mutates and returns `byDate`.
 *
 * `rangeDates` (every calendar date the caller is showing) also lets this
 * rescue a rostered overnight-shift date that has NO same-date punch at all:
 * someone doing a 24-hour duty often taps just once — on the way out the
 * next morning — so the duty date's bucket is empty (reads as Absent) while
 * the following day, usually their Week Off, gets that tap and wrongly reads
 * as Present. When the day after is a Week Off (or outside the shown range),
 * the lone morning tap is pulled back onto the duty date. The guard keeps a
 * real working day from ever losing its own check-in this way. */
export function applyOvernightShiftCorrection(
  byDate: Map<string, AttendanceLog[]>,
  allLogs: AttendanceLog[],
  employee: Employee,
  shifts: Shift[],
  dailyShiftByDate?: DailyShiftByDate,
  companyWeekOffDates?: Set<string>,
  weeklyPattern?: WeeklyPatternByEmployee,
  rangeDates?: string[]
): Map<string, AttendanceLog[]> {
  const resolvedFor = (date: string) =>
    resolveShiftForDate(employee, shifts, date, dailyShiftByDate, companyWeekOffDates, weeklyPattern);

  // The day before the first one shown. If it was a night shift it may own some
  // of the first morning, so it is worked out with the others and then dropped.
  // It counts as worked only with a punch from that evening: a punch that
  // morning can be the end of the night before it.
  let eve: string | null = null;
  let dates = rangeDates;
  if (rangeDates?.length) {
    const day = addDays(rangeDates[0], -1);
    const shift = resolvedFor(day);
    if (!isWeekOff(shift) && isOvernightShift(shift)) {
      eve = day;
      dates = [day, ...rangeDates];
      const own = eveningPunches(day, shift, allLogs);
      if (own.length > 0) byDate.set(day, own);
      else byDate.delete(day);
    }
  }

  const punchedDates = new Set(byDate.keys());
  const claimed = new Set<string>();
  const overnightDates = new Set<string>();

  // Rostered overnight-shift dates with no same-date punch — candidates for
  // the next-morning-tap-only rescue described above.
  const zeroPunchOvernight = (dates ?? []).filter(d => {
    if (punchedDates.has(d)) return false;
    const r = resolvedFor(d);
    return !isWeekOff(r) && isOvernightShift(r);
  });

  // Oldest first, so each night takes its morning before the next day looks.
  for (const date of [...punchedDates, ...zeroPunchOvernight].sort()) {
    const resolved = resolvedFor(date);
    if (isWeekOff(resolved) || !isOvernightShift(resolved)) continue;

    const startMin = toMinutes(resolved.start_time);
    const endMin = toMinutes(resolved.end_time);
    const durationMin = 24 * 60 - startMin + endMin;
    // Window starts at midnight, not the scheduled start minute, so a punch
    // a few minutes early (arriving ahead of shift) isn't excluded.
    const windowStartMs = nepalDateTimeToUtcMs(date, '00:00');
    // Two hours past the shift's end — or only to midnight, when nobody came for
    // it and the next morning is a day shift's.
    const following = addDays(date, 1);
    const windowEndMs = nightKeepsMorning(date, resolved, allLogs, resolvedFor(following))
      ? nepalDateTimeToUtcMs(date, resolved.start_time) + (durationMin + 120) * 60000
      : nepalDateTimeToUtcMs(following, '00:00');

    // A night's window starts at midnight, so it has to leave alone the morning
    // the night before already took (compute_payroll_summaries() does too).
    const dayLogs = allLogs.filter(l => {
      const t = new Date(l.punch_time).getTime();
      return t >= windowStartMs && t < windowEndMs && !claimed.has(l.id);
    });

    if (!punchedDates.has(date)) {
      // A zero-punch duty date: only rescue when the window actually caught a
      // tap AND the day after is a Week Off / out of range, so we can never
      // steal a following working day's own check-in.
      const next = addDays(date, 1);
      const nextIsWeekOff = isWeekOff(resolvedFor(next)) || (companyWeekOffDates?.has(next) ?? false);
      const nextInRange = dates?.includes(next) ?? false;
      if (dayLogs.length === 0 || (nextInRange && !nextIsWeekOff)) continue;
    }

    overnightDates.add(date);
    for (const l of dayLogs) claimed.add(l.id);
    if (dayLogs.length > 0) byDate.set(date, dayLogs);
    else byDate.delete(date);
  }

  if (claimed.size > 0) {
    for (const [date, list] of byDate) {
      if (overnightDates.has(date)) continue;
      const filtered = list.filter(l => !claimed.has(l.id));
      if (filtered.length !== list.length) {
        if (filtered.length > 0) byDate.set(date, filtered);
        else byDate.delete(date);
      }
    }
  }

  if (eve) byDate.delete(eve);
  return byDate;
}
