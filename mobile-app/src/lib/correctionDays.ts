// Ported from admin-web/lib/correctionDays.ts — keep the two in step.
// For attendance corrections: what each person's day holds, with the punches sorted into duties the way the Attendance report
// sorts them (a night shift belongs to the day it began), which finished days are missing a time, and what a typed request
// must look like. Plain code with no network.

import { buildEmployeeDayRows } from './payrollDetail';
import { addDays, buildWeeklyPatternByEmployee, isWeekOff, nepalDateKey, nepalDateTimeToUtcMs, punchMinuteOfDay, resolveShiftForDate, type DailyShiftByDate } from './shift';
import { weekOffDatesByGender } from './weekOff';
import type { AttendanceLog, CompanyHoliday, Employee, PayrollSummary, Shift } from '../types';

export type CorrectionDay = {
  employeeId: string;
  date: string;
  checkIn: string | null;
  checkOut: string | null;
  /** The shift that day ends the next morning. */
  night: boolean;
  /** Which time a finished day lacks, when it has the other. */
  missing: 'Check In' | 'Check Out' | null;
};

export type CorrectionInput = {
  /** The first day looked at, and today (Nepal). */
  from: string;
  today: string;
  shifts: Shift[];
  /** Punches from the day before `from`; saved daily results and the roster likewise (the roster to the day after today). */
  logs: AttendanceLog[];
  summaries: PayrollSummary[];
  roster: { employee_id: string; work_date: string; shift_id: string | null }[];
  pattern: { employee_id: string; weekday: number; shift_id: string | null }[];
  holidays: CompanyHoliday[];
  weeklyOffDay: number | null;
};

// How long after a night shift's end its check-out is still awaited (the same two hours the punches are given).
const NIGHT_GRACE_MS = 2 * 3600000;

export const dayKey = (employeeId: string, date: string) => `${employeeId}|${date}`;

/** A moment as the Nepal clock showed it, "HH:MM", for a time box. */
export function clockOf(iso: string): string {
  const m = punchMinuteOfDay(iso);
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

const CLOCK = /^([01]?[0-9]|2[0-3]):[0-5][0-9]$/;

export type CorrectionTimes = { checkIn: string; checkOut: string } | { error: string };

/**
 * The two times an employee typed for a day, dated, ready to send: both are needed, and a night shift's check-out is the next
 * morning (`nextDay`). `today` is today in Nepal. The database refuses the same pairs
 * (20261201270000_correction_request_times.sql).
 */
export function correctionTimes(typed: { date: string; checkIn: string; checkOut: string; nextDay: boolean }, today: string): CorrectionTimes {
  const checkIn = typed.checkIn.trim();
  const checkOut = typed.checkOut.trim();
  if (!typed.date) return { error: 'Pick a date.' };
  if (typed.date > today) return { error: 'That date has not come yet.' };
  if (!checkIn || !checkOut) return { error: 'Type both the check-in and the check-out time.' };
  if (!CLOCK.test(checkIn) || !CLOCK.test(checkOut)) return { error: 'Type times like 09:00 or 17:30.' };
  const from = nepalDateTimeToUtcMs(typed.date, checkIn);
  const to = nepalDateTimeToUtcMs(typed.nextDay ? addDays(typed.date, 1) : typed.date, checkOut);
  if (to <= from) {
    return { error: typed.nextDay ? 'Check-out must be after check-in.' : 'Check-out must be after check-in. Choose "Next day" if you left the following morning.' };
  }
  if (to - from > 24 * 3600000) return { error: 'Check-out is more than 24 hours after check-in. Check the date and "Next day".' };
  return { checkIn: new Date(from).toISOString(), checkOut: new Date(to).toISOString() };
}

/** Every day from `from` to today for everyone active, and for anyone else with a punch, by `dayKey`. */
export function correctionDays(input: CorrectionInput, employees: Employee[], now: number): Map<string, CorrectionDay> {
  const { from, today, shifts } = input;
  const roster: DailyShiftByDate = new Map();
  for (const r of input.roster) {
    const mine = roster.get(r.employee_id) ?? new Map<string, string | null>();
    mine.set(r.work_date, r.shift_id);
    roster.set(r.employee_id, mine);
  }
  const pattern = buildWeeklyPatternByEmployee(input.pattern);
  const weekOffs = weekOffDatesByGender(from, today, input.weeklyOffDay, input.holidays);
  const group = <T extends { employee_id: string }>(list: T[]) => {
    const map = new Map<string, T[]>();
    for (const item of list) {
      const mine = map.get(item.employee_id);
      if (mine) mine.push(item);
      else map.set(item.employee_id, [item]);
    }
    return map;
  };
  const logsOf = group(input.logs);
  const summariesOf = group(input.summaries);

  const out = new Map<string, CorrectionDay>();
  for (const employee of employees) {
    const logs = logsOf.get(employee.id) ?? [];
    if (employee.status !== 'active' && !logs.length) continue;
    const weekOff = weekOffs(employee.gender);
    for (const row of buildEmployeeDayRows(employee, shifts, summariesOf.get(employee.id) ?? [], logs, from, today, roster, weekOff, undefined, pattern)) {
      const shift = resolveShiftForDate(employee, shifts, row.date, roster, weekOff, pattern);
      const night = !isWeekOff(shift) && shift.end_time <= shift.start_time;
      let { checkIn, checkOut } = row;
      // A duty's only punch, made the next morning, is its check-out: the check-in was never made.
      if (checkIn && !checkOut && nepalDateKey(checkIn) > row.date) [checkIn, checkOut] = [null, checkIn];
      // Today is not over, and neither is last night's shift until its check-out has had its time.
      const over = row.date < today && (isWeekOff(shift) || !night || now >= nepalDateTimeToUtcMs(addDays(row.date, 1), shift.end_time) + NIGHT_GRACE_MS);
      const missing = !over ? null : checkIn && !checkOut ? 'Check Out' : !checkIn && checkOut ? 'Check In' : null;
      out.set(dayKey(employee.id, row.date), { employeeId: employee.id, date: row.date, checkIn, checkOut, night, missing });
    }
  }
  return out;
}
