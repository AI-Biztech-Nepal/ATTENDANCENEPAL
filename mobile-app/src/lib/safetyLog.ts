// Ported from admin-web/lib/safetyLog.ts (all of it) — keep the two in step (see mobile-app/README.md, "Shared logic").
import type { BusinessType } from './kpiForms';

// The safety log (KPI data; each company names the page): what a typed incident must look like. The database refuses the
// same things (INCIDENTS_MIGRATION).

export const INCIDENTS_MIGRATION = '20261130235800_kpi_incidents.sql';
export const INCIDENT_COLUMNS = 'id, employee_id, branch_id, incident_date, description, entered_by_name, created_at';
export const DESCRIPTION_MAX = 500;

/** What to call the person responsible, in the template's words (the spa's file: the attendant). */
export const safetyPerson = (type: BusinessType) => (type === 'spa' ? 'Attendant' : 'Person responsible');

export type IncidentRow = {
  id: string;
  /** Who was responsible; null when nobody was. */
  employee_id: string | null;
  branch_id: string | null;
  incident_date: string;
  description: string;
  entered_by_name: string | null;
  created_at: string;
};

export type IncidentDraft = { date: string; branch: string; person: string; what: string };
export type IncidentProblem = { field: keyof IncidentDraft; message: string };

export const emptyIncident = (date: string): IncidentDraft => ({ date, branch: '', person: '', what: '' });

/** The first thing wrong with a typed incident, or null. Nobody need be responsible. */
export function incidentProblem(d: IncidentDraft, today: string, needsBranch: boolean): IncidentProblem | null {
  const bad = (field: keyof IncidentDraft, message: string) => ({ field, message });
  if (!d.date) return bad('date', 'Pick the date.');
  if (d.date > today) return bad('date', 'That date is in the future.');
  if (needsBranch && !d.branch) return bad('branch', 'Pick the branch.');
  if (!d.what.trim()) return bad('what', 'Write what happened.');
  if (d.what.trim().length > DESCRIPTION_MAX) return bad('what', `Too long (${DESCRIPTION_MAX} characters at most).`);
  return null;
}

export const incidentRow = (d: IncidentDraft) => ({
  incident_date: d.date,
  branch_id: d.branch || null,
  employee_id: d.person || null,
  description: d.what.trim(),
});

export const incidentDraft = (r: IncidentRow): IncidentDraft => ({ date: r.incident_date, branch: r.branch_id ?? '', person: r.employee_id ?? '', what: r.description });

/** Whether a saved row is the incident just typed: the same day, branch and words, however they were capitalised. */
export const sameIncident = (r: IncidentRow, d: IncidentDraft) =>
  r.incident_date === d.date && (r.branch_id ?? '') === d.branch && r.description.trim().toLowerCase() === d.what.trim().toLowerCase();
