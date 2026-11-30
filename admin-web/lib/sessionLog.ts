import { isWeekOff, resolveShiftForDate, buildWeeklyPatternByEmployee } from './shift';
import { weekOffDatesInRange } from './weekOff';
import type { CompanyHoliday, Employee, Shift } from './types';

// The session log (KPI data > Session log): what a typed session must look like, and whether its therapist was on shift.
// The database refuses the same things (all but the week off / roster rule, which only this checks).

export const SESSIONS_MIGRATION = '20261130150000_kpi_sessions.sql';
export const SESSION_COLUMNS = 'id, employee_id, branch_id, front_desk_id, session_date, customer_ref, arrived_at, booked_at, started_at, ended_at, entered_by_name, created_at';

export type SessionRow = {
  id: string;
  employee_id: string;
  branch_id: string | null;
  front_desk_id: string | null;
  session_date: string;
  customer_ref: string;
  /** Times as the database sends them, HH:MM:SS. */
  arrived_at: string;
  booked_at: string | null;
  started_at: string;
  ended_at: string;
  entered_by_name: string | null;
  created_at: string;
};

export type SessionDraft = {
  date: string;
  outlet: string;
  therapist: string;
  customerRef: string;
  frontDesk: string;
  /** Times as the time boxes give them, HH:MM. */
  arrived: string;
  booked: string;
  started: string;
  ended: string;
};

export type SessionProblem = { field: keyof SessionDraft; message: string };

export const emptySession = (date: string): SessionDraft => ({ date, outlet: '', therapist: '', customerRef: '', frontDesk: '', arrived: '', booked: '', started: '', ended: '' });

/** The first thing wrong with a typed session, or null. `needsOutlet` when the company has outlets to pick from. */
export function sessionProblem(d: SessionDraft, today: string, needsOutlet: boolean): SessionProblem | null {
  const bad = (field: keyof SessionDraft, message: string) => ({ field, message });
  if (!d.date) return bad('date', 'Pick the date.');
  if (d.date > today) return bad('date', 'That date is in the future.');
  if (needsOutlet && !d.outlet) return bad('outlet', 'Pick the outlet.');
  if (!d.therapist) return bad('therapist', 'Pick the therapist.');
  if (!/^[0-9]{1,8}$/.test(d.customerRef.trim())) return bad('customerRef', 'Use the reference number (up to 8 digits), not a name or phone.');
  if (!d.frontDesk) return bad('frontDesk', 'Pick who was at the front desk.');
  if (!d.arrived) return bad('arrived', 'Type when the guest arrived.');
  if (!d.started) return bad('started', 'Type when it started.');
  if (!d.ended) return bad('ended', 'Type when it ended.');
  if (d.started < d.arrived) return bad('started', 'It cannot start before the guest arrived.');
  if (d.ended <= d.started) return bad('ended', 'End must be after start.');
  return null;
}

export const sessionRow = (d: SessionDraft) => ({
  session_date: d.date,
  branch_id: d.outlet || null,
  employee_id: d.therapist,
  customer_ref: d.customerRef.trim(),
  front_desk_id: d.frontDesk || null,
  arrived_at: d.arrived,
  booked_at: d.booked || null,
  started_at: d.started,
  ended_at: d.ended,
});

export const sessionDraft = (r: SessionRow): SessionDraft => ({
  date: r.session_date,
  outlet: r.branch_id ?? '',
  therapist: r.employee_id,
  customerRef: r.customer_ref,
  frontDesk: r.front_desk_id ?? '',
  arrived: r.arrived_at.slice(0, 5),
  booked: r.booked_at?.slice(0, 5) ?? '',
  started: r.started_at.slice(0, 5),
  ended: r.ended_at.slice(0, 5),
});

/**
 * Why this therapist was not on shift on `date`, or '' when they were. A punch that day always counts as on shift;
 * otherwise approved leave is not, and nor is a week off (their roster for the day, then their weekly pattern, then the
 * company's weekly day and holidays: the same order as the attendance pages).
 */
export function offShiftReason(i: {
  person: Employee;
  date: string;
  punched: boolean;
  onLeave: boolean;
  shifts: Shift[];
  roster: { shift_id: string | null }[];
  pattern: { employee_id: string; weekday: number; shift_id: string | null }[];
  weeklyOffDay: number | null;
  holidays: Pick<CompanyHoliday, 'holiday_date' | 'applies_to'>[];
}): string {
  if (i.punched) return '';
  if (i.onLeave) return `${i.person.name} is on approved leave this day.`;
  const shift = resolveShiftForDate(
    i.person,
    i.shifts,
    i.date,
    new Map([[i.person.id, new Map(i.roster.map(r => [i.date, r.shift_id]))]]),
    weekOffDatesInRange(i.date, i.date, i.weeklyOffDay, i.holidays, i.person.gender),
    buildWeeklyPatternByEmployee(i.pattern)
  );
  return isWeekOff(shift) ? `${i.person.name} is not on shift this day (week off or holiday).` : '';
}
