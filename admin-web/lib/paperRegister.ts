// The paper attendance register (20261201250000_paper_register.sql): Admin and HR type the times written on paper, a day at a
// time. This file works out what each person's day already holds and what is wrong with a typed line. The database refuses the
// same things. Plain code with no network, so it can be tested on its own.

import {
  applyOvernightShiftCorrection, buildWeeklyPatternByEmployee, dedupePunches, dropPunchesClaimedBySummaries, isDeletedDay, isWeekOff,
  nepalDateKey, nepalDateTimeToUtcMs, punchMinuteOfDay, resolveShiftForDate, selectDayPunches, withoutSupersededSummaries, type DailyShiftByDate, type ResolvedShift,
} from './shift';
import { holidayDatesByGender, weekOffDatesByGender } from './weekOff';
import { ATTENDANCE_LOG_COLUMNS, type AttendanceLog, type CompanyHoliday, type Employee, type PayrollSummary, type Shift } from './types';

export const REGISTER_MIGRATION = '20261201250000_paper_register.sql';
export const REGISTER_LOG_COLUMNS = `${ATTENDANCE_LOG_COLUMNS}, entered_by_name`;
export const REGISTER_STAFF_COLUMNS = 'id, name, employee_code, department, gender, status, date_of_joining, resigned_at, branch_id, attendance_exempt';

export type RegisterLog = AttendanceLog & { entered_by_name?: string | null };
export type RegisterPerson = Pick<Employee, 'id' | 'name' | 'employee_code' | 'department' | 'gender' | 'status' | 'date_of_joining' | 'resigned_at' | 'branch_id' | 'attendance_exempt'>;

/** A time already on record. `removeId` is set for a typed time that can be taken back. */
export type Recorded = { time: string; nextDay: boolean; source: string; removeId: string | null };
export type RegisterRow = {
  person: RegisterPerson;
  /** "09:00–18:00", or "Week off". */
  shift: string;
  /** A shift that ends the next morning, in minutes of the day; null for any other. */
  night: { start: number; end: number } | null;
  holiday: boolean;
  /** Why nothing can be typed for this day, or ''. */
  closed: string;
  checkIn: Recorded | null;
  checkOut: Recorded | null;
  /** Typed times on the day that are neither its check-in nor its check-out, so they can still be seen and taken back. */
  others: Recorded[];
};

export const addDays = (date: string, n: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const clock = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;

/** Whether the person was on the staff that day: joined by then, and not yet gone. */
export function onStaff(p: RegisterPerson, date: string): boolean {
  if (p.date_of_joining && p.date_of_joining > date) return false;
  return p.resigned_at ? p.resigned_at >= date : p.status === 'active';
}

/** A time as it gets typed from paper, in 24-hour form: "9", "930", "0930", "9:30", "17.45" -> "HH:MM". null for an empty box,
 * undefined for anything that is not a time. */
export function parseTime(text: string): string | null | undefined {
  const t = text.trim();
  if (!t) return null;
  const m = /^(\d{1,2})(?:[:. ]?([0-5]\d))?$/.exec(t);
  if (!m || Number(m[1]) > 23) return undefined;
  return `${m[1].padStart(2, '0')}:${m[2] ?? '00'}`;
}

export type Entry = { checkIn: string | null; checkOut: string | null; nextDay: boolean; error: string };

/**
 * What was typed on one line, checked: null when both boxes are empty. `elapsed` is how many minutes have passed since the
 * register day began (Nepal time), so a time still to come is refused.
 */
export function checkEntry(inText: string, outText: string, row: Pick<RegisterRow, 'checkIn' | 'night'>, elapsed: number): Entry | null {
  const checkIn = parseTime(inText);
  const checkOut = parseTime(outText);
  if (checkIn === null && checkOut === null) return null;
  const bad = (error: string): Entry => ({ checkIn: checkIn ?? null, checkOut: checkOut ?? null, nextDay: false, error });
  if (checkIn === undefined || checkOut === undefined) return bad('Type a time like 9:30 or 17:30.');

  // The check-in the check-out has to follow: the one typed, or the one on record.
  const start = checkIn ?? (row.checkIn && !row.checkIn.nextDay ? row.checkIn.time : null);
  let nextDay = false;
  if (checkOut && row.night) {
    nextDay = start ? minutes(checkOut) <= minutes(start) : minutes(checkOut) < row.night.start;
    // The database allows two hours past the end of a night shift.
    if (nextDay && minutes(checkOut) >= row.night.end + 120) return bad('Too long after the night shift ends. Correct the day in the Attendance report.');
  } else if (checkOut && start && minutes(checkOut) <= minutes(start)) {
    return bad(`Check-out is before the check-in at ${start}. Use 24-hour time, like 17:30.`);
  }
  const out = checkOut ? minutes(checkOut) + (nextDay ? 1440 : 0) : null;
  if (start && out !== null && out - minutes(start) < 15) return bad('Check-in and check-out must be at least 15 minutes apart.');
  if ((checkIn && minutes(checkIn) > elapsed) || (out !== null && out > elapsed)) return bad('That time has not come yet.');
  return { checkIn, checkOut, nextDay, error: '' };
}

export type RegisterInput = {
  date: string;
  today: string;
  people: RegisterPerson[];
  shifts: Shift[];
  /** Punches and daily results from the day before to the day after. */
  logs: RegisterLog[];
  summaries: PayrollSummary[];
  roster: { employee_id: string; work_date: string; shift_id: string | null }[];
  pattern: { employee_id: string; weekday: number; shift_id: string | null }[];
  holidays: CompanyHoliday[];
  weeklyOffDay: number | null;
  /** Who is on approved leave on the day. */
  onLeave: Set<string>;
};

/** The hours of a shift that ends the next morning, in minutes of the day; null for any other. */
function nightOf(shift: ResolvedShift): RegisterRow['night'] {
  if (isWeekOff(shift)) return null;
  const start = minutes(shift.start_time);
  const end = minutes(shift.end_time);
  return end <= start ? { start, end } : null;
}

/** The day's register: everyone on the staff that day, by name, with what is already recorded for them. */
export function buildRegister(input: RegisterInput): RegisterRow[] {
  const { date, today, shifts, onLeave } = input;
  const before = addDays(date, -1);
  const after = addDays(date, 1);
  const days = [before, date, after];
  const roster: DailyShiftByDate = new Map();
  for (const r of input.roster) {
    const mine = roster.get(r.employee_id) ?? new Map<string, string | null>();
    mine.set(r.work_date, r.shift_id);
    roster.set(r.employee_id, mine);
  }
  const pattern = buildWeeklyPatternByEmployee(input.pattern);
  const weekOffs = weekOffDatesByGender(before, after, input.weeklyOffDay, input.holidays);
  const holidays = holidayDatesByGender(input.holidays);
  const group = <T extends { employee_id: string }>(list: T[]) => {
    const map = new Map<string, T[]>();
    for (const item of list) map.set(item.employee_id, [...(map.get(item.employee_id) ?? []), item]);
    return map;
  };
  const logsOf = group(input.logs);
  const summariesOf = group(input.summaries);

  return input.people
    .filter(p => onStaff(p, date))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
    .map(person => {
      const employee = person as Employee;
      const weekOff = weekOffs(person.gender);
      const resolved = resolveShiftForDate(employee, shifts, date, roster, weekOff, pattern);
      const off = isWeekOff(resolved);
      const night = nightOf(resolved);
      // Until this moment a punch belongs to the night shift that began the day before (two hours past its end, as the
      // database counts it).
      const eve = resolveShiftForDate(employee, shifts, before, roster, weekOff, pattern);
      const lastNight = nightOf(eve);
      const lastNightEnds = lastNight && !isWeekOff(eve) ? nepalDateTimeToUtcMs(before, eve.start_time) + (1440 - lastNight.start + lastNight.end + 120) * 60000 : 0;

      // The day's punches, shared out exactly as the Attendance report does it.
      const mine = logsOf.get(person.id) ?? [];
      const byDate = new Map<string, RegisterLog[]>();
      for (const log of mine) {
        const day = nepalDateKey(log.punch_time);
        if (days.includes(day)) byDate.set(day, [...(byDate.get(day) ?? []), log]);
      }
      applyOvernightShiftCorrection(byDate, mine, employee, shifts, roster, weekOff, pattern, days);
      const results = withoutSupersededSummaries(summariesOf.get(person.id) ?? []);
      dropPunchesClaimedBySummaries(byDate, results, today);
      const dayLogs = ((byDate.get(date) ?? []) as RegisterLog[]).filter(l => Date.parse(l.punch_time) >= lastNightEnds).sort((a, b) => a.punch_time.localeCompare(b.punch_time));

      const result = results.find(s => s.work_date === date);
      const settled = !!result && (result.manually_corrected || result.overtime_approved);
      const recorded = (iso: string, log: RegisterLog | undefined): Recorded => ({
        time: clock(punchMinuteOfDay(iso)),
        nextDay: nepalDateKey(iso) !== date,
        source: !log ? '' : log.method === 'register' ? `Paper register${log.entered_by_name ? ` · ${log.entered_by_name}` : ''}` : log.method === 'zkteco' ? 'Fingerprint' : 'App',
        removeId: log?.method === 'register' && !settled ? log.id : null,
      });
      const at = (iso: string) => mine.find(l => Date.parse(l.punch_time) === Date.parse(iso));

      let checkIn: Recorded | null = null;
      let checkOut: Recorded | null = null;
      const used = new Set<string>();
      // A day settled by hand shows what was settled. So does a finished day the database has already paired in full (it can
      // reach into the next morning in ways the punches alone do not show).
      if (result && (settled || (date !== today && result.check_in && result.check_out))) {
        for (const [side, iso] of [['in', result.check_in], ['out', result.check_out]] as const) {
          if (!iso) continue;
          const log = at(iso);
          if (log) used.add(log.id);
          if (side === 'in') checkIn = recorded(iso, log);
          else checkOut = recorded(iso, log);
        }
      } else if (dayLogs.length) {
        const picked = selectDayPunches(dayLogs);
        // A single punch marked "out" is a check-out with the check-in still missing.
        const outOnly = dedupePunches(dayLogs).length === 1 && picked.checkIn.punch_type === '1';
        const first = outOnly ? null : picked.checkIn;
        const last = outOnly ? picked.checkIn : picked.checkOut;
        if (first) checkIn = recorded(first.punch_time, first as RegisterLog);
        if (last) checkOut = recorded(last.punch_time, last as RegisterLog);
        for (const l of [first, last]) if (l) used.add(l.id);
      }
      const others = dayLogs.filter(l => l.method === 'register' && !used.has(l.id)).map(l => recorded(l.punch_time, l));

      const closed = settled
        ? isDeletedDay(result) ? 'Removed in the Attendance report' : result!.manually_corrected ? 'Corrected' : 'Overtime approved'
        : onLeave.has(person.id) ? 'On leave' : '';
      return {
        person,
        shift: off ? 'Week off' : `${resolved.start_time.slice(0, 5)}–${resolved.end_time.slice(0, 5)}`,
        night,
        holiday: holidays(person.gender).has(date),
        closed,
        checkIn,
        checkOut,
        others,
      };
    });
}
