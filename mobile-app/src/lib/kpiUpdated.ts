// Ported from admin-web/lib/kpiUpdated.ts — keep the two in step (see mobile-app/README.md, "Shared logic").
// When the data behind a KPI figure was last entered or changed: a Nepal day (YYYY-MM-DD), shown under each card next to
// where the numbers come from, and kept with a published month. Plain code with no network (useKpiUpdated.ts reads the
// rows). The KPIs from the data forms get their day from kpi_form_values().

import { formatAdDate, type CalendarSystem } from './calendar';
import { RELATION_OF_KPI } from './colleagueKpi';
import type { FeedbackRelation } from './colleagueFeedback';
import { ownColumnId } from './ownKpi';
import type { CustomerVisit } from './rebookingKpi';
import { nepalDateKey } from './shift';
import { taskDone, type KpiTask } from './taskKpi';

/** For each person, the day for each KPI. */
export type UpdatedDays = Map<string, Map<string, string>>;

/** The line under a card: "From: Check-ins · Updated 2 Dec 2026". Without a day, only where the numbers come from. */
export const originText = (from: string, updated: string | undefined, system: CalendarSystem) => `From: ${from}${updated ? ` · Updated ${formatAdDate(updated, system)}` : ''}`;

/** The later of some days, '' when there is none. */
export const latestDay = (days: (string | undefined)[]) => days.reduce<string>((max, d) => (d && d > max ? d : max), '');

/** Keeps the later day of a person's KPI. `when` is a moment (a timestamp) or already a day. */
export function noteDay(days: UpdatedDays, person: string, kpi: string, when: string | null | undefined) {
  if (!when) return;
  const day = when.length > 10 ? nepalDateKey(when) : when;
  const mine = days.get(person) ?? new Map<string, string>();
  mine.set(kpi, latestDay([mine.get(kpi), day]));
  days.set(person, mine);
}

export type PunchEntry = { employee_id: string; punch_time: string; created_at: string | null };

/** Attendance: the check-ins of the month, by the day each was recorded (a paper register is typed in later). */
export function notePunches(days: UpdatedDays, rows: PunchEntry[], start: string, end: string) {
  for (const r of rows) {
    const on = nepalDateKey(r.punch_time);
    if (on >= start && on <= end) noteDay(days, r.employee_id, 'attendance', r.created_at ?? r.punch_time);
  }
}

export type TaskEntry = KpiTask & { created_at: string | null; submitted_at: string | null; reviewed_at: string | null };

/** Services and utilisation: a task changes them when it is given, sent in or reviewed, and when the clock finishes it. */
export function noteTasks(days: UpdatedDays, rows: TaskEntry[], start: string, end: string, nowMs: number) {
  const today = nepalDateKey(new Date(nowMs).toISOString());
  for (const t of rows) {
    if (!t.due_date || t.due_date < start || t.due_date > end) continue;
    const finished = taskDone(t, nowMs) && t.due_date <= today ? t.due_date : null;
    for (const when of [t.created_at, t.submitted_at, t.reviewed_at, finished]) {
      noteDay(days, t.assigned_to, 'services', when);
      noteDay(days, t.assigned_to, 'utilisation', when);
    }
  }
}

export type FormEntry = { employee_id: string; rating: number | null; recommend: number | null; updated_at: string | null };

/** Customer feedback and NPS, from the month's forms: a form counts for the one it has a number for. */
export function noteForms(days: UpdatedDays, rows: FormEntry[]) {
  for (const r of rows) {
    if (r.rating != null) noteDay(days, r.employee_id, 'feedback', r.updated_at);
    if (r.recommend != null) noteDay(days, r.employee_id, 'nps', r.updated_at);
  }
}

export type ReviewEntry = { subject_id: string; relation: FeedbackRelation; given_at: string | null };

export function noteReviews(days: UpdatedDays, rows: ReviewEntry[]) {
  for (const [kpi, relation] of Object.entries(RELATION_OF_KPI)) {
    for (const r of rows) if (r.relation === relation) noteDay(days, r.subject_id, kpi, r.given_at);
  }
}

export type OwnEntry = { kpi_id: string; employee_id: string; updated_at: string | null };

export function noteOwn(days: UpdatedDays, rows: OwnEntry[]) {
  for (const r of rows) noteDay(days, r.employee_id, ownColumnId(r.kpi_id), r.updated_at);
}

export type VisitEntry = CustomerVisit & { updated_at?: string | null };

/** Rebooking rests on the customers a person served in the month, and on every later visit by them (to anyone). */
export function noteVisits(days: UpdatedDays, visits: VisitEntry[], start: string, end: string) {
  const served = new Map<string, Set<string>>();
  for (const v of visits) {
    if (v.performed_on < start || v.performed_on > end) continue;
    served.set(v.customer_key, (served.get(v.customer_key) ?? new Set()).add(v.employee_id));
  }
  for (const v of visits) {
    if (v.performed_on < start) continue;
    for (const person of served.get(v.customer_key) ?? []) noteDay(days, person, 'rebooking', v.updated_at ?? v.performed_on);
  }
}
