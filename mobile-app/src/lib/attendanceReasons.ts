// Who changed attendance and why, as the screens say it (20261201280000_attendance_reasons.sql). Plain code with no network.
// Same file as admin-web/lib/attendanceReasons.ts.

export const ATTENDANCE_REASONS_MIGRATION = '20261201280000_attendance_reasons.sql';

/** True when the database does not have the new column or function yet (the file above has not been run), so the app can still
 * do the thing the old way. */
export const notYetInDatabase = (error: { code?: string | null } | null | undefined) => /^(PGRST202|PGRST204|42703|42883)$/.test(error?.code ?? '');

export const REASON_NOT_SAVED = `The reason was not saved: run ${ATTENDANCE_REASONS_MIGRATION} in the Supabase SQL editor.`;

export type DayNote = { corrected_by_name: string | null; correction_reason: string | null };

/** "Corrected by Asha: forgot to punch out", "Removed by Hari: punched by mistake". The name or the reason is left out where
 * nothing recorded it. */
export function dayNote(removed: boolean, note?: DayNote | null): string {
  const by = note?.corrected_by_name ? ` by ${note.corrected_by_name}` : '';
  const why = note?.correction_reason ? `: ${note.correction_reason}` : '';
  return `${removed ? 'Removed' : 'Corrected'}${by}${why}`;
}

type Reviewed = { status: string; reviewed_by: string | null; reviewed_by_name?: string | null };

/** "Approved by Asha", "Rejected by Hari", "Auto-approved" (a phone check-in nobody had to look at). Empty while it waits. */
export function reviewedLine(request: Reviewed, gps: boolean): string {
  if (request.status === 'pending') return '';
  if (request.reviewed_by_name) return `${request.status === 'approved' ? 'Approved' : 'Rejected'} by ${request.reviewed_by_name}`;
  return gps && request.status === 'approved' && !request.reviewed_by ? 'Auto-approved' : 'Reviewed';
}

/** Whether the reviewer has to type a reason: always to reject, and to approve a correction that was sent without one. */
export const needsReason = (action: 'approve' | 'reject', kind: 'correction' | 'gps', reason?: string | null) =>
  action === 'reject' || (kind === 'correction' && !reason?.trim());
