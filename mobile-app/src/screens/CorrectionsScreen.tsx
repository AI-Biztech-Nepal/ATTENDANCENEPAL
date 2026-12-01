import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, TextInput, FlatList, StyleSheet, TouchableOpacity, Linking } from 'react-native';
import { supabase } from '../lib/supabase';
import type { AttendanceGpsRequest, CorrectionRequest, Employee } from '../types';
import { colors } from '../theme';
import Badge from '../components/Badge';
import { formatAdDate } from '../lib/calendar';
import { useCalendarSystem } from '../lib/CalendarSystemContext';
import { nepalDateKey } from '../lib/shift';
import { usePendingApprovals } from '../lib/PendingApprovals';
import { needsReason, REASON_NOT_SAVED, reviewedLine } from '../lib/attendanceReasons';
import { fetchHrOwnEmployeeId, reviewAttendanceRequest } from '../lib/reviewAttendance';
import { notify } from '../components/hr/HrKit';

const FILTERS = ['All', 'pending', 'approved', 'rejected'] as const;

function formatTime(value: string | null) {
  if (!value) return '—';
  return new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

type UnifiedRequest =
  | { kind: 'correction'; id: string; employee_id: string; status: string; created_at: string; data: CorrectionRequest }
  | { kind: 'gps'; id: string; employee_id: string; status: string; created_at: string; data: AttendanceGpsRequest };

/** `kind` narrows the list to GPS check-ins or missed-punch corrections only —
 * how the owner's Approvals tab embeds this screen; More › Corrections shows both. */
export default function CorrectionsScreen({ kind }: { kind?: 'gps' | 'correction' }) {
  const { system } = useCalendarSystem();
  const { refresh: refreshPending } = usePendingApprovals();
  const [requests, setRequests] = useState<CorrectionRequest[]>([]);
  const [gpsRequests, setGpsRequests] = useState<AttendanceGpsRequest[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('pending');
  const [busyId, setBusyId] = useState<string | null>(null);
  // The card waiting for the reviewer's reason, and what is typed in it.
  const [asking, setAsking] = useState<{ id: string; action: 'approve' | 'reject' } | null>(null);
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState('');
  // An HR's own staff record: they cannot decide its requests.
  const [ownId, setOwnId] = useState('');
  useEffect(() => {
    fetchHrOwnEmployeeId().then(setOwnId);
  }, []);

  function reload() {
    supabase.from('attendance_correction_requests').select('*').order('created_at', { ascending: false }).then(({ data }) => setRequests((data as CorrectionRequest[]) ?? []));
    supabase.from('attendance_gps_requests').select('*').order('created_at', { ascending: false }).then(({ data }) => setGpsRequests((data as AttendanceGpsRequest[]) ?? []));
    supabase.from('employees').select('*').then(({ data }) => setEmployees((data as Employee[]) ?? []));
  }
  useEffect(reload, []);

  const employeeName = (id: string) => employees.find(e => e.id === id)?.name ?? 'Unknown';

  const unified: UnifiedRequest[] = useMemo(() => {
    const corrections: UnifiedRequest[] = requests.map(r => ({ kind: 'correction', id: r.id, employee_id: r.employee_id, status: r.status, created_at: r.created_at, data: r }));
    const gps: UnifiedRequest[] = gpsRequests.map(r => ({ kind: 'gps', id: r.id, employee_id: r.employee_id, status: r.status, created_at: r.created_at, data: r }));
    return [...corrections, ...gps].sort((a, b) => b.created_at.localeCompare(a.created_at));
  }, [requests, gpsRequests]);

  const filtered = useMemo(
    () => unified.filter(r => (!kind || r.kind === kind) && (filter === 'All' || r.status === filter)),
    [unified, filter, kind]
  );

  /** Approve or Reject was pressed: asks for the reason first where one is needed. */
  function start(item: UnifiedRequest, action: 'approve' | 'reject') {
    if (!needsReason(action, item.kind, item.kind === 'correction' ? item.data.reason : null)) {
      review(item, action, '');
      return;
    }
    setNote('');
    setNoteError('');
    setAsking({ id: item.id, action });
  }

  /** The button under the reason box. */
  function confirm(item: UnifiedRequest, action: 'approve' | 'reject') {
    if (!note.trim()) {
      setNoteError('Type a reason.');
      return;
    }
    review(item, action, note.trim());
  }

  async function review(item: UnifiedRequest, action: 'approve' | 'reject', why: string) {
    setAsking(null);
    setBusyId(item.id);
    const { error, noteDropped } = await reviewAttendanceRequest(item, action, why);
    setBusyId(null);
    if (error) notify(action === 'approve' ? 'Could not approve' : 'Could not reject', error);
    else if (noteDropped) notify('Saved', REASON_NOT_SAVED);
    reload();
    refreshPending();
  }

  /** Who added the request, when it was not the employee. */
  const addedBy = (item: UnifiedRequest) =>
    item.kind === 'correction' && item.data.created_by_name && item.data.created_by_name !== employeeName(item.employee_id) ? item.data.created_by_name : '';

  return (
    <View style={styles.container}>
      <FlatList
        data={filtered}
        keyExtractor={item => `${item.kind}-${item.id}`}
        extraData={[asking, note, noteError, busyId, ownId]}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: 16 }}
        ListHeaderComponent={
          <>
            {!kind && (
              <Text style={styles.intro}>
                Requests from employees — a missed punch, or a live check-in/out submitted from their phone. Approving a missed punch
                recalculates that day's hours and locks it against the nightly recompute.
              </Text>
            )}
            <View style={styles.filterBar}>
              {FILTERS.map(f => (
                <TouchableOpacity key={f} style={[styles.chip, filter === f && styles.chipActive]} onPress={() => setFilter(f)}>
                  <Text style={[styles.chipText, filter === f && styles.chipTextActive]}>{f}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </>
        }
        renderItem={({ item }) => {
          const lat = item.data.lat;
          const lng = item.data.lng;
          return (
            <View style={styles.card}>
              <View style={styles.cardTop}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.name}>{employeeName(item.employee_id)}</Text>
                  <Text style={styles.type}>
                    {item.kind === 'correction' ? 'Missed Punch' : item.data.punch_type === '0' ? 'Check In' : 'Check Out'} ·{' '}
                    {formatAdDate(item.kind === 'correction' ? item.data.work_date : nepalDateKey(item.data.punch_time), system)}
                  </Text>
                </View>
                <Badge tone={item.status === 'approved' ? 'good' : item.status === 'rejected' ? 'critical' : 'warning'}>{item.status}</Badge>
              </View>
              <Text style={styles.detail}>
                {item.kind === 'correction' ? `In ${formatTime(item.data.requested_check_in)} · Out ${formatTime(item.data.requested_check_out)}` : formatTime(item.data.punch_time)}
              </Text>
              {item.kind === 'correction' && item.data.reason ? <Text style={styles.reason}>{item.data.reason}</Text> : null}
              {addedBy(item) ? <Text style={styles.reason}>Added by {addedBy(item)}</Text> : null}
              {item.status !== 'pending' ? (
                <Text style={styles.reviewed}>
                  {reviewedLine(item.data, item.kind === 'gps')}
                  {item.data.review_note ? <Text style={styles.reviewNote}>: {item.data.review_note}</Text> : null}
                </Text>
              ) : null}
              {lat != null && lng != null ? (
                <TouchableOpacity onPress={() => Linking.openURL(`https://www.google.com/maps?q=${lat},${lng}`)}>
                  <Text style={styles.locationLink}>View location</Text>
                </TouchableOpacity>
              ) : null}
              {item.status === 'pending' && item.employee_id === ownId && <Text style={styles.waiting}>Someone else has to approve this</Text>}
              {item.status === 'pending' && item.employee_id !== ownId && asking?.id !== item.id && (
                <View style={styles.actions}>
                  <TouchableOpacity disabled={busyId === item.id} style={styles.rejectBtn} onPress={() => start(item, 'reject')}>
                    <Text style={styles.rejectText}>Reject</Text>
                  </TouchableOpacity>
                  <TouchableOpacity disabled={busyId === item.id} style={styles.approveBtn} onPress={() => start(item, 'approve')}>
                    <Text style={styles.approveText}>Approve</Text>
                  </TouchableOpacity>
                </View>
              )}
              {item.status === 'pending' && asking?.id === item.id && (
                <>
                  <Text style={styles.askLabel}>{asking.action === 'reject' ? 'Why reject this?' : 'Why approve this?'}</Text>
                  <TextInput
                    style={styles.askInput}
                    value={note}
                    onChangeText={text => {
                      setNote(text);
                      setNoteError('');
                    }}
                    placeholder="Reason"
                    placeholderTextColor={colors.slate400}
                    accessibilityLabel="Reason"
                    multiline
                    autoFocus
                  />
                  {noteError ? <Text style={styles.askError}>{noteError}</Text> : null}
                  <View style={styles.actions}>
                    <TouchableOpacity style={styles.cancelBtn} onPress={() => setAsking(null)}>
                      <Text style={styles.cancelText}>Cancel</Text>
                    </TouchableOpacity>
                    {asking.action === 'reject' ? (
                      <TouchableOpacity style={styles.rejectBtn} onPress={() => confirm(item, 'reject')} accessibilityLabel="Confirm reject">
                        <Text style={styles.rejectText}>Reject</Text>
                      </TouchableOpacity>
                    ) : (
                      <TouchableOpacity style={styles.approveBtn} onPress={() => confirm(item, 'approve')} accessibilityLabel="Confirm approve">
                        <Text style={styles.approveText}>Approve</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                </>
              )}
            </View>
          );
        }}
        ListEmptyComponent={<Text style={styles.empty}>No {filter !== 'All' ? filter : ''} requests.</Text>}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.slate100 },
  intro: { fontSize: 12, color: colors.slate500, lineHeight: 18, marginBottom: 12 },
  filterBar: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  chip: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 20, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.slate200 },
  chipActive: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { fontSize: 12, fontWeight: '600', color: colors.slate500, textTransform: 'capitalize' },
  chipTextActive: { color: colors.white },
  card: { backgroundColor: colors.white, borderRadius: 16, padding: 14, marginBottom: 10, borderWidth: 1, borderColor: colors.slate200 },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  name: { fontSize: 15, fontWeight: '800', color: colors.ink },
  type: { fontSize: 12, fontWeight: '600', color: colors.slate500, marginTop: 2 },
  detail: { fontSize: 13, fontWeight: '700', color: colors.ink, marginTop: 10 },
  reason: { fontSize: 12, color: colors.slate500, marginTop: 4 },
  locationLink: { fontSize: 13, color: colors.accent, marginTop: 6, fontWeight: '800' },
  reviewed: { fontSize: 12, fontWeight: '700', color: colors.ink, marginTop: 8 },
  reviewNote: { fontWeight: '500', color: colors.slate500 },
  waiting: { fontSize: 12, fontWeight: '600', color: colors.slate500, marginTop: 10 },
  askLabel: { fontSize: 12, fontWeight: '700', color: colors.ink, marginTop: 12, marginBottom: 6 },
  askInput: { borderWidth: 1, borderColor: colors.slate200, borderRadius: 12, padding: 10, minHeight: 60, fontSize: 14, color: colors.ink, textAlignVertical: 'top' },
  askError: { color: colors.criticalText, fontSize: 12, marginTop: 6 },
  cancelBtn: { flex: 1, height: 44, borderRadius: 12, borderWidth: 1.5, borderColor: colors.slate200, alignItems: 'center', justifyContent: 'center' },
  cancelText: { color: colors.slate500, fontSize: 14, fontWeight: '800' },
  actions: { flexDirection: 'row', gap: 10, marginTop: 12 },
  approveBtn: { flex: 1, height: 44, borderRadius: 12, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  approveText: { color: colors.white, fontSize: 14, fontWeight: '800' },
  rejectBtn: { flex: 1, height: 44, borderRadius: 12, borderWidth: 1.5, borderColor: '#fecaca', alignItems: 'center', justifyContent: 'center' },
  rejectText: { color: colors.criticalText, fontSize: 14, fontWeight: '800' },
  empty: { textAlign: 'center', marginTop: 40, color: colors.slate500 },
});
