// Approving or rejecting a correction request or a phone check-in, with the reviewer's reason where one is needed. The database
// writes who did it. Same file as admin-web/lib/reviewAttendance.ts.

import { supabase } from './supabase';
import { notYetInDatabase } from './attendanceReasons';

/** `note` is the reviewer's reason, or '' where none was asked for. `noteDropped`: it was done, but the database cannot keep
 * the reason yet. */
export async function reviewAttendanceRequest(
  item: { kind: 'correction' | 'gps'; id: string },
  action: 'approve' | 'reject',
  note: string
): Promise<{ error: string; noteDropped: boolean }> {
  const table = item.kind === 'correction' ? 'attendance_correction_requests' : 'attendance_gps_requests';
  let noteDropped = false;

  if (action === 'approve') {
    // Saved first: approve_attendance_correction() reads it for a request that has no reason of its own.
    if (note) {
      const { error } = await supabase.from(table).update({ review_note: note }).eq('id', item.id);
      if (error && !notYetInDatabase(error)) return { error: error.message, noteDropped };
      noteDropped = !!error;
    }
    const { error } = await supabase.rpc(item.kind === 'correction' ? 'approve_attendance_correction' : 'approve_attendance_gps_request', { p_request_id: item.id });
    return { error: error?.message ?? '', noteDropped };
  }

  const { data } = await supabase.auth.getUser();
  // The reviewer and time are for a database that does not yet write them itself.
  const rejected = { status: 'rejected', reviewed_by: data.user?.id, reviewed_at: new Date().toISOString() };
  let { error } = await supabase.from(table).update({ ...rejected, review_note: note }).eq('id', item.id);
  if (notYetInDatabase(error)) {
    noteDropped = true;
    ({ error } = await supabase.from(table).update(rejected).eq('id', item.id));
  }
  return { error: error?.message ?? '', noteDropped: noteDropped && !error };
}

/** The staff record whose attendance the signed-in person may not change: an HR's own (20261201290000_own_attendance.sql).
 * Empty for anyone else. */
export async function fetchHrOwnEmployeeId(): Promise<string> {
  const { data } = await supabase.auth.getUser();
  if (!data.user) return '';
  const me = (await supabase.from('profiles').select('role, employee_id').eq('id', data.user.id).single()).data as { role?: string; employee_id?: string | null } | null;
  return me?.role === 'hr' ? (me.employee_id ?? '') : '';
}
