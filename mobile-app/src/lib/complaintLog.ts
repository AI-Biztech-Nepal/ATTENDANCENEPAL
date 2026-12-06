// Ported from admin-web/lib/complaintLog.ts (all of it) — keep the two in step (see mobile-app/README.md, "Shared logic").
import type { BusinessType } from './kpiForms';

// The complaints log (KPI data; each company names the page): what a typed complaint must look like. The database refuses
// the same things (COMPLAINTS_MIGRATION).

export const COMPLAINTS_MIGRATION = '20261130235900_kpi_complaints.sql';
export const COMPLAINT_COLUMNS = 'id, employee_id, branch_id, received_on, resolved_on, description, entered_by_name, created_at';
export const COMPLAINT_MAX = 500;

/** What to call the person who handles complaints, in the template's words (the spa's file: the manager). */
export const complaintPerson = (type: BusinessType) => (type === 'spa' ? 'Manager' : 'Handled by');

export type ComplaintRow = {
  id: string;
  /** Who handled it; null while nobody has. */
  employee_id: string | null;
  branch_id: string | null;
  received_on: string;
  resolved_on: string | null;
  description: string;
  entered_by_name: string | null;
  created_at: string;
};

export type ComplaintDraft = { received: string; branch: string; what: string; person: string; resolved: string };
export type ComplaintProblem = { field: keyof ComplaintDraft; message: string };

export const emptyComplaint = (date: string): ComplaintDraft => ({ received: date, branch: '', what: '', person: '', resolved: '' });

/** The first thing wrong with a typed complaint, or null. It may be saved before anyone handles it; once it is resolved,
 * someone must be named. `saved` is the row being corrected: one already resolved whose handler has since been removed
 * can be corrected without naming another. */
export function complaintProblem(d: ComplaintDraft, today: string, needsBranch: boolean, saved?: ComplaintRow | null): ComplaintProblem | null {
  const bad = (field: keyof ComplaintDraft, message: string) => ({ field, message });
  if (!d.received) return bad('received', 'Pick the day it was received.');
  if (d.received > today) return bad('received', 'That date is in the future.');
  if (needsBranch && !d.branch) return bad('branch', 'Pick the branch.');
  if (!d.what.trim()) return bad('what', 'Write the complaint.');
  if (d.what.trim().length > COMPLAINT_MAX) return bad('what', `Too long (${COMPLAINT_MAX} characters at most).`);
  if (!d.resolved) return null;
  if (d.resolved > today) return bad('resolved', 'That date is in the future.');
  if (d.resolved < d.received) return bad('resolved', 'It cannot be resolved before it was received.');
  const handlerGone = !!saved && !saved.employee_id && saved.resolved_on === d.resolved;
  if (!d.person && !handlerGone) return bad('person', 'Pick who handled it.');
  return null;
}

export const complaintRow = (d: ComplaintDraft) => ({
  received_on: d.received,
  branch_id: d.branch || null,
  description: d.what.trim(),
  employee_id: d.person || null,
  resolved_on: d.resolved || null,
});

export const complaintDraft = (r: ComplaintRow): ComplaintDraft => ({
  received: r.received_on,
  branch: r.branch_id ?? '',
  what: r.description,
  person: r.employee_id ?? '',
  resolved: r.resolved_on ?? '',
});

/** Whether a saved row is the complaint just typed: the same day received, branch and words, however capitalised. */
export const sameComplaint = (r: ComplaintRow, d: ComplaintDraft) =>
  r.received_on === d.received && (r.branch_id ?? '') === d.branch && r.description.trim().toLowerCase() === d.what.trim().toLowerCase();
