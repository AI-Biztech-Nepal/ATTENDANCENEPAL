// Ported from admin-web/lib/enquiryLog.ts (all of it) — keep the two in step (see mobile-app/README.md, "Shared logic").
// The enquiry log (KPI data; each company names the page): what a typed enquiry must look like. The database refuses the
// same things (ENQUIRIES_MIGRATION).

export const ENQUIRIES_MIGRATION = '20261130230000_kpi_enquiries.sql';
export const ENQUIRY_COLUMNS = 'id, employee_id, branch_id, received_on, received_at, replied_on, replied_at, booked, entered_by_name, created_at';

export type EnquiryRow = {
  id: string;
  /** Who handled it. */
  employee_id: string;
  branch_id: string | null;
  received_on: string;
  /** Times as the database sends them, HH:MM:SS. */
  received_at: string;
  replied_on: string | null;
  replied_at: string | null;
  booked: boolean | null;
  entered_by_name: string | null;
  created_at: string;
};

/** Whether it led to a visit: '' while that is not known. */
export type Outcome = '' | 'yes' | 'no';

export type EnquiryDraft = { received: string; receivedAt: string; branch: string; person: string; replied: string; repliedAt: string; outcome: Outcome };
export type EnquiryProblem = { field: keyof EnquiryDraft; message: string };

export const emptyEnquiry = (date: string): EnquiryDraft => ({ received: date, receivedAt: '', branch: '', person: '', replied: '', repliedAt: '', outcome: '' });

/** The first thing wrong with a typed enquiry, or null. `who` is the company's word for who handles it, inside a
 * sentence. A reply may be left out until there is one, but not half typed. */
export function enquiryProblem(d: EnquiryDraft, today: string, needsBranch: boolean, who: string): EnquiryProblem | null {
  const bad = (field: keyof EnquiryDraft, message: string) => ({ field, message });
  if (!d.received) return bad('received', 'Pick the day it was received.');
  if (d.received > today) return bad('received', 'That date is in the future.');
  if (!d.receivedAt) return bad('receivedAt', 'Type when it was received.');
  if (needsBranch && !d.branch) return bad('branch', 'Pick the branch.');
  if (!d.person) return bad('person', `Pick the ${who}.`);
  if (!d.replied && !d.repliedAt) return null;
  if (!d.replied) return bad('replied', 'Pick the day of the reply.');
  if (!d.repliedAt) return bad('repliedAt', 'Type the time of the reply.');
  if (d.replied > today) return bad('replied', 'That date is in the future.');
  if (d.replied < d.received) return bad('replied', 'The reply cannot be before the enquiry was received.');
  if (d.replied === d.received && d.repliedAt < d.receivedAt) return bad('repliedAt', 'The reply cannot be before the enquiry was received.');
  return null;
}

export const enquiryRow = (d: EnquiryDraft) => ({
  received_on: d.received,
  received_at: d.receivedAt,
  branch_id: d.branch || null,
  employee_id: d.person,
  replied_on: d.replied || null,
  replied_at: d.repliedAt || null,
  booked: d.outcome === '' ? null : d.outcome === 'yes',
});

export const enquiryDraft = (r: EnquiryRow): EnquiryDraft => ({
  received: r.received_on,
  receivedAt: r.received_at.slice(0, 5),
  branch: r.branch_id ?? '',
  person: r.employee_id,
  replied: r.replied_on ?? '',
  repliedAt: r.replied_at?.slice(0, 5) ?? '',
  outcome: r.booked == null ? '' : r.booked ? 'yes' : 'no',
});
