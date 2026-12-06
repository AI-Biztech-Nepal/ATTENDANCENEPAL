// Ported from admin-web/lib/serviceLog.ts — keep the two in step (see mobile-app/README.md, "Shared logic").
// KPI 2 (number of services performed) and KPI 6 (hour utilisation per day) come from the Service log (KPI data > Session log), one
// row for each treatment, as the owner's document says: tasks never feed KPIs. Plain code with no network, so it can be tested on its
// own; useServiceLog.ts reads the rows (service_sessions() in the database).
//
// - A service is one treatment in the log. The number of services is how many of them the person did in the month.
// - Time with customers is each treatment's start to its end.
// - Utilisation is time with customers out of the working day: the person's working days so far (those attendance counts, so no
//   week-offs, holidays or leave) times the hours in a working day the company set (KPI settings, 9 to begin with).

/** A treatment as service_sessions() hands it over. Times are "HH:MM:SS" (a Postgres `time`). */
export type SessionRow = { id: string; employee_id: string; session_date: string; started_at: string; ended_at: string };

/** The columns the services KPIs read through service_sessions(); the updated day is read by useKpiUpdated. */
export type SessionEntry = SessionRow & { updated_at: string | null };

function toMinutes(time: string): number {
  const m = /^(\d{1,2}):(\d{2})/.exec(time);
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
}

/** The minutes from a treatment's start to its end (the database insists on an end after the start). */
export const sessionMinutes = (r: Pick<SessionRow, 'started_at' | 'ended_at'>) => Math.max(0, toMinutes(r.ended_at) - toMinutes(r.started_at));

/** A person's treatments in a stretch of days: how many, and the minutes with customers. */
export type ServiceCount = { services: number; minutes: number };

const inRange = (r: SessionRow, start: string, end: string) => r.session_date >= start && r.session_date <= end;

/** Each person's treatments in the month `start`..`end`. People with none in it have no entry. */
export function countServices(rows: SessionRow[], start: string, end: string): Map<string, ServiceCount> {
  const out = new Map<string, ServiceCount>();
  for (const r of rows) {
    if (!inRange(r, start, end)) continue;
    const c = out.get(r.employee_id) ?? { services: 0, minutes: 0 };
    c.services += 1;
    c.minutes += sessionMinutes(r);
    out.set(r.employee_id, c);
  }
  return out;
}

/** The day of each treatment in the month, one per treatment (for the bars of services by week). */
export const serviceDates = (rows: SessionRow[], start: string, end: string) => rows.filter(r => inRange(r, start, end)).map(r => r.session_date);

export type ServiceDayLine = { date: string; services: number; minutes: number };

/** One person's month day by day: the treatments that day and the minutes with customers. Days with none are left out. */
export function servicesByDay(rows: SessionRow[], start: string, end: string): ServiceDayLine[] {
  const by = new Map<string, ServiceDayLine>();
  for (const r of rows) {
    if (!inRange(r, start, end)) continue;
    const l = by.get(r.session_date) ?? { date: r.session_date, services: 0, minutes: 0 };
    l.services += 1;
    l.minutes += sessionMinutes(r);
    by.set(r.session_date, l);
  }
  return [...by.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/** Time with customers, and the working day it is out of, both in minutes. */
export type Utilisation = { minutes: number; available: number };

/** The minutes in `workingDays` working days of `hoursPerDay` hours. */
export const availableMinutes = (workingDays: number, hoursPerDay: number) => Math.round(workingDays * hoursPerDay * 60);

/** Utilisation for a person's month: null when they did nothing in the log, or have no working days to set it against. */
export function utilisationOf(count: ServiceCount | null | undefined, workingDays: number | null | undefined, hoursPerDay: number): Utilisation | null {
  if (!count || !workingDays || workingDays <= 0) return null;
  return { minutes: count.minutes, available: availableMinutes(workingDays, hoursPerDay) };
}

/** The share as a whole percent, null when there is nothing to divide by. It can pass 100 for someone who worked longer than the day. */
export const utilisationPct = (u: Utilisation | null | undefined): number | null => (u && u.available > 0 ? Math.round((u.minutes / u.available) * 100) : null);

/** "45 min", "2 h", "2 h 15 min". */
export function hoursText(minutes: number): string {
  const total = Math.round(minutes);
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}
