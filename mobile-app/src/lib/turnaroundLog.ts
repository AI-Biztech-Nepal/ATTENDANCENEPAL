// Ported from admin-web/lib/turnaroundLog.ts (all of it) — keep the two in step (see mobile-app/README.md, "Shared logic").
import { wordsFor, type PeopleWord } from './kpiSettings';
import type { BusinessType } from './kpiForms';

// The turnaround log (KPI data; each company names the page): what a typed turnaround must look like. The database
// refuses the same things (TURNAROUNDS_MIGRATION).

export const TURNAROUNDS_MIGRATION = '20261130235000_kpi_turnarounds.sql';
export const TURNAROUND_COLUMNS = 'id, employee_id, branch_id, turn_date, space, left_at, ready_at, entered_by_name, created_at';
export const SPACE_MAX = 60;

/** What is got ready and who does it, in the template's words (the spa's file: a room, by an attendant), and what to
 * call the moment it was left. */
export function turnaroundWords(type: BusinessType, people: PeopleWord) {
  const left = `${wordsFor(people).One} left`;
  return type === 'spa' ? { space: 'Room', person: 'Attendant', left } : { space: 'Room or space', person: 'Done by', left };
}

export type TurnaroundRow = {
  id: string;
  /** Who got it ready. */
  employee_id: string;
  branch_id: string | null;
  turn_date: string;
  space: string;
  /** Times as the database sends them, HH:MM:SS. */
  left_at: string;
  ready_at: string;
  entered_by_name: string | null;
  created_at: string;
};

export type TurnaroundDraft = { date: string; branch: string; space: string; person: string; left: string; ready: string };
export type TurnaroundProblem = { field: keyof TurnaroundDraft; message: string };

export const emptyTurnaround = (date: string): TurnaroundDraft => ({ date, branch: '', space: '', person: '', left: '', ready: '' });

/** The first thing wrong with a typed turnaround, or null. */
export function turnaroundProblem(d: TurnaroundDraft, today: string, needsBranch: boolean, words: ReturnType<typeof turnaroundWords>): TurnaroundProblem | null {
  const bad = (field: keyof TurnaroundDraft, message: string) => ({ field, message });
  const left = words.left.toLowerCase();
  if (!d.date) return bad('date', 'Pick the date.');
  if (d.date > today) return bad('date', 'That date is in the future.');
  if (needsBranch && !d.branch) return bad('branch', 'Pick the branch.');
  if (!d.space.trim()) return bad('space', `Type the ${words.space.toLowerCase()}.`);
  if (d.space.trim().length > SPACE_MAX) return bad('space', `Too long (${SPACE_MAX} characters at most).`);
  if (!d.person) return bad('person', 'Pick who got it ready.');
  if (!d.left) return bad('left', `Type when the ${left}.`);
  if (!d.ready) return bad('ready', 'Type when it was ready.');
  if (d.ready <= d.left) return bad('ready', `Ready must be after the ${left}.`);
  return null;
}

export const turnaroundRow = (d: TurnaroundDraft) => ({
  turn_date: d.date,
  branch_id: d.branch || null,
  space: d.space.trim(),
  employee_id: d.person,
  left_at: d.left,
  ready_at: d.ready,
});

export const turnaroundDraft = (r: TurnaroundRow): TurnaroundDraft => ({
  date: r.turn_date,
  branch: r.branch_id ?? '',
  space: r.space,
  person: r.employee_id,
  left: r.left_at.slice(0, 5),
  ready: r.ready_at.slice(0, 5),
});
