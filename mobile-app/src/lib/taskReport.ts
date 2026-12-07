// Ported from admin-web/lib/taskReport.ts — keep the two in step (see mobile-app/README.md, "Shared logic").
// Team task reports (More > Tasks > Task reports): each team's tasks in a month counted by status, on-time completion, and the tasks that are
// overdue. A team is a department. Nothing here rates a person: the figures are a team's, and the overdue list is a list of work still
// to do. Plain code with no network, so it can be tested on its own.
//
// It counts the way the Tasks page shows tasks: a task with a time slot is completed once its slot is over (withTimeStatus), so it is
// overdue only when a manager marked it not done; a task with no slot also when still open after its day. A task belongs to the month
// its day (due_date) is in.
//
// - DUE: taskDue: its day has gone by, or it is today and its slot is over. A completed task counts
//   as due too, so a task finished early is not left out.
// - ON TIME: finished by the end of its slot, or by the end of its day (Nepal time) when it has none. A task finished by the clock is on
//   time; one a manager approved after it was sent in is on time if it was sent in by then.
// - On-time completion = tasks completed on time ÷ tasks due.

import type { Employee, Task } from '../types';
import { addDays, daysBetween, isMissed, isSentBack, slotEndMs, withTimeStatus } from './taskClock';
import { taskDue } from './taskKpi';

export const NO_TEAM = 'No department';

export type ReportTask = Pick<Task, 'id' | 'title' | 'assigned_to' | 'status' | 'due_date' | 'start_time' | 'end_time' | 'submitted_at' | 'reviewed_at' | 'needs_signoff'>;

/** The columns the report reads (id, title, assigned_to, status, due_date, start_time, end_time, submitted_at, reviewed_at, needs_signoff). All of
 * them are asked for, not that list, so the report keeps working in a database that has no needs_signoff yet (20261206180000_task_signoff.sql). */
export const REPORT_COLUMNS = '*';

/** Where a task stands now. They do not overlap, so a team's buckets add up to its tasks. */
export type Bucket = 'completed' | 'pending' | 'running' | 'overdue' | 'submitted' | 'rejected';

export function bucketOf(t: ReportTask, nowMs: number, today: string): Bucket {
  const status = withTimeStatus(t as Task, nowMs).status;
  if (status === 'approved') return 'completed';
  if (status === 'submitted') return 'submitted';
  // Marked not done by a manager is overdue; one sent in and turned down (from before) keeps its own column. One a supervisor sent back is
  // work still to do again: overdue once its day has gone by.
  if (status === 'rejected') {
    if (isSentBack(t as Task)) return t.due_date && t.due_date < today ? 'overdue' : 'running';
    return isMissed(t as Task) ? 'overdue' : 'rejected';
  }
  // Still open (pending or in progress) after its day.
  if (t.due_date && t.due_date < today) return 'overdue';
  return status === 'in_progress' ? 'running' : 'pending';
}

/** The moment a task should be finished by: its slot's end, or the end of its day (Nepal time) when it has no slot. */
export function deadlineMs(t: ReportTask): number | null {
  if (!t.due_date) return null;
  return slotEndMs(t) ?? Date.parse(`${addDays(t.due_date, 1)}T00:00:00+05:45`);
}

/** When a completed task was finished: when it was sent in (for one a manager approved), else the end of its slot (it finished by the
 * clock), else when it was approved. Null when nothing says. */
export function finishedMs(t: ReportTask): number | null {
  const at = (iso: string | null) => (iso ? Date.parse(iso) : NaN);
  const sent = at(t.submitted_at);
  if (!Number.isNaN(sent)) return sent;
  const end = slotEndMs(t);
  if (end !== null) return end;
  const approved = at(t.reviewed_at);
  return Number.isNaN(approved) ? null : approved;
}

/** A completed task was finished by its deadline. When either is not known it is not counted as late. */
export function finishedOnTime(t: ReportTask): boolean {
  const deadline = deadlineMs(t);
  const finished = finishedMs(t);
  return deadline === null || finished === null || finished <= deadline;
}

export type TeamLine = {
  team: string;
  /** Every task in the month. */
  total: number;
  completed: number;
  /** Of the completed ones, those finished after their deadline. */
  late: number;
  pending: number;
  running: number;
  overdue: number;
  submitted: number;
  rejected: number;
  /** Tasks due so far (done ones included), and how many of them were completed on time. */
  due: number;
  onTime: number;
};

const empty = (team: string): TeamLine => ({ team, total: 0, completed: 0, late: 0, pending: 0, running: 0, overdue: 0, submitted: 0, rejected: 0, due: 0, onTime: 0 });

/** On-time completion as a whole percent, or null when nothing is due yet. */
export const onTimePct = (l: Pick<TeamLine, 'due' | 'onTime'>): number | null => (l.due > 0 ? Math.round((l.onTime / l.due) * 100) : null);

const inMonth = (t: ReportTask, start: string, end: string) => !!t.due_date && t.due_date >= start && t.due_date <= end;

type Person = Pick<Employee, 'id' | 'name' | 'department'>;

/** A person's team: their department, or "No department". Someone no longer on the list has none. */
export function teamOf(people: Map<string, Person>, id: string): string {
  return people.get(id)?.department?.trim() || NO_TEAM;
}

/**
 * Each team's tasks in the month `start`..`end`, by name ("No department" last), and all of them together. Teams with no task in the
 * month are left out.
 */
export function teamReport(tasks: ReportTask[], employees: Person[], start: string, end: string, nowMs: number, today: string): { teams: TeamLine[]; all: TeamLine } {
  const people = new Map(employees.map(e => [e.id, e]));
  const by = new Map<string, TeamLine>();
  const all = empty('All teams');
  for (const t of tasks) {
    if (!inMonth(t, start, end)) continue;
    const team = teamOf(people, t.assigned_to);
    const line = by.get(team) ?? empty(team);
    const bucket = bucketOf(t, nowMs, today);
    const done = bucket === 'completed';
    const due = done || taskDue(t, nowMs, today);
    const late = done && !finishedOnTime(t);
    for (const l of [line, all]) {
      l.total += 1;
      l[bucket] += 1;
      if (late) l.late += 1;
      if (due) l.due += 1;
      if (done && !late) l.onTime += 1;
    }
    by.set(team, line);
  }
  const teams = [...by.values()].sort((a, b) => (a.team === NO_TEAM ? 1 : b.team === NO_TEAM ? -1 : a.team.localeCompare(b.team, undefined, { numeric: true })));
  return { teams, all };
}

export type OverdueLine = { task: ReportTask; person: string; team: string; days: number };

/** The month's overdue tasks, the longest overdue first. */
export function overdueTasks(tasks: ReportTask[], employees: Person[], start: string, end: string, nowMs: number, today: string): OverdueLine[] {
  const people = new Map(employees.map(e => [e.id, e]));
  return tasks
    .filter(t => inMonth(t, start, end) && bucketOf(t, nowMs, today) === 'overdue')
    .map(t => ({ task: t, person: people.get(t.assigned_to)?.name ?? 'Removed person', team: teamOf(people, t.assigned_to), days: daysBetween(t.due_date as string, today) }))
    .sort((a, b) => b.days - a.days || a.person.localeCompare(b.person) || a.task.title.localeCompare(b.task.title));
}
