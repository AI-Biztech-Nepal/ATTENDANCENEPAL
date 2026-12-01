import React, { useEffect, useRef, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, FlatList, StyleSheet, Switch } from 'react-native';
import * as Location from 'expo-location';
import { supabase } from '../lib/supabase';
import { nepalTodayIso } from '../lib/shift';
import { clockOf, correctionTimes } from '../lib/correctionDays';
import { readCorrectionDay } from '../lib/readCorrectionDay';
import type { CorrectionRequest } from '../types';
import { colors } from '../theme';
import Badge from '../components/Badge';
import { formatAdDate } from '../lib/calendar';
import { useCalendarSystem } from '../lib/CalendarSystemContext';
import DatePicker from '../components/DatePicker';

// Pushed from Check In/Out as its own stack page (same as Leave) so the
// shared header's back button handles going back, not an in-page link.

function statusTone(status: string) {
  if (status === 'approved') return 'good' as const;
  if (status === 'rejected') return 'critical' as const;
  return 'warning' as const;
}
function formatTime(value: string | null) {
  return value ? new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—';
}

export default function FixPunchScreen() {
  const { system } = useCalendarSystem();
  const [employeeId, setEmployeeId] = useState<string | null>(null);
  const [requests, setRequests] = useState<CorrectionRequest[]>([]);
  const [workDate, setWorkDate] = useState('');
  const [checkInTime, setCheckInTime] = useState('');
  const [checkOutTime, setCheckOutTime] = useState('');
  // null: not yet decided, by the shift on the day or by the person.
  const [nextDay, setNextDay] = useState<boolean | null>(null);
  // The date the boxes are being filled for, so a slow read of another date is dropped.
  const pickedDate = useRef('');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function reload(empId: string) {
    supabase
      .from('attendance_correction_requests')
      .select('*')
      .eq('employee_id', empId)
      .order('created_at', { ascending: false })
      .then(({ data }) => setRequests((data as CorrectionRequest[]) ?? []));
  }

  useEffect(() => {
    supabase.auth.getUser().then(async ({ data }) => {
      if (!data.user) return;
      const { data: profile } = await supabase.from('profiles').select('employee_id').eq('id', data.user.id).single();
      if (profile?.employee_id) {
        setEmployeeId(profile.employee_id);
        reload(profile.employee_id);
      }
    });
  }, []);

  /** A change to a time clears what was said about the old one. */
  function edit<T>(set: (value: T) => void) {
    return (value: T) => {
      setError(null);
      set(value);
    };
  }

  /** The day's recorded times fill the boxes, so only what is missing or wrong needs typing. */
  function pickDate(date: string) {
    if (date === workDate) return;
    pickedDate.current = date;
    setError(null);
    setWorkDate(date);
    setCheckInTime('');
    setCheckOutTime('');
    setNextDay(null);
    if (!employeeId || !date) return;
    readCorrectionDay(employeeId, date).then(day => {
      if (!day || pickedDate.current !== date) return;
      // Only into what is still empty.
      if (day.checkIn) setCheckInTime(typed => typed || clockOf(day.checkIn!));
      if (day.checkOut) setCheckOutTime(typed => typed || clockOf(day.checkOut!));
      setNextDay(chosen => chosen ?? day.night);
    });
  }

  async function handleSubmit() {
    if (!employeeId) return;
    setError(null);
    const times = correctionTimes({ date: workDate, checkIn: checkInTime, checkOut: checkOutTime, nextDay: !!nextDay }, nepalTodayIso());
    if ('error' in times) {
      setError(times.error);
      return;
    }
    if (!reason.trim()) {
      setError('Type a reason.');
      return;
    }
    setSubmitting(true);
    let coords: { lat: number; lng: number } | null = null;
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status === 'granted') {
        const pos = await Location.getCurrentPositionAsync({});
        coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      }
    } catch {
      // best-effort only
    }
    const { error: insertError } = await supabase.from('attendance_correction_requests').insert({
      employee_id: employeeId,
      work_date: workDate,
      requested_check_in: times.checkIn,
      requested_check_out: times.checkOut,
      reason: reason.trim(),
      lat: coords?.lat ?? null,
      lng: coords?.lng ?? null,
    });
    setSubmitting(false);
    if (insertError) {
      setError(insertError.message);
      return;
    }
    pickedDate.current = '';
    setWorkDate('');
    setCheckInTime('');
    setCheckOutTime('');
    setNextDay(null);
    setReason('');
    reload(employeeId);
  }

  return (
    <FlatList
      style={styles.container}
      contentContainerStyle={{ padding: 16 }}
      ListHeaderComponent={
        <>
          <Text style={styles.intro}>
            Forgot to check in or out? Request a correction and HR/Admin will review it. Your current location is captured
            automatically as confirmation.
          </Text>
          <View style={styles.form}>
            <Text style={styles.label}>Date</Text>
            <DatePicker value={workDate} onChange={pickDate} />
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <View style={{ flex: 1 }}>
                <Text style={styles.label}>Check-in (HH:MM)</Text>
                <TextInput style={styles.input} value={checkInTime} onChangeText={edit(setCheckInTime)} placeholder="09:00" placeholderTextColor={colors.slate400} accessibilityLabel="Check-in time" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.label}>Check-out (HH:MM)</Text>
                <TextInput style={styles.input} value={checkOutTime} onChangeText={edit(setCheckOutTime)} placeholder="18:00" placeholderTextColor={colors.slate400} accessibilityLabel="Check-out time" />
              </View>
            </View>
            <View style={styles.nextDayRow}>
              <Text style={styles.nextDayText}>Next day</Text>
              <Switch value={!!nextDay} onValueChange={edit(setNextDay)} trackColor={{ true: colors.accent, false: colors.slate200 }} accessibilityLabel="Next day" />
            </View>
            <Text style={styles.label}>Reason</Text>
            <TextInput style={[styles.input, { height: 60 }]} value={reason} onChangeText={edit(setReason)} multiline placeholderTextColor={colors.slate400} accessibilityLabel="Reason" />
            {error && <Text style={styles.errorText}>{error}</Text>}
            <TouchableOpacity style={[styles.submitBtn, submitting && { opacity: 0.6 }]} onPress={handleSubmit} disabled={submitting}>
              <Text style={styles.submitBtnText}>{submitting ? 'Submitting…' : 'Submit request'}</Text>
            </TouchableOpacity>
          </View>
          <Text style={styles.sectionHeading}>My requests</Text>
        </>
      }
      data={requests}
      keyExtractor={item => item.id}
      renderItem={({ item }) => (
        <View style={styles.row}>
          <View style={{ flex: 1 }}>
            <Text style={styles.rowTitle}>{formatAdDate(item.work_date, system)}</Text>
            <Text style={styles.rowSub}>
              In {formatTime(item.requested_check_in)} · Out {formatTime(item.requested_check_out)}
            </Text>
            {item.reason ? <Text style={styles.rowSub}>{item.reason}</Text> : null}
            {item.status === 'rejected' && item.review_note ? <Text style={styles.rowRejected}>Rejected: {item.review_note}</Text> : null}
          </View>
          <Badge tone={statusTone(item.status)}>{item.status}</Badge>
        </View>
      )}
      ListEmptyComponent={<Text style={styles.empty}>No correction requests yet.</Text>}
    />
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.slate50 },
  intro: { fontSize: 12, color: colors.slate500, marginBottom: 12, lineHeight: 18 },
  sectionHeading: { fontSize: 14, fontWeight: '700', color: colors.ink, marginTop: 16, marginBottom: 8 },
  row: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.white, borderRadius: 10, borderWidth: 1, borderColor: colors.slate200, padding: 12, marginBottom: 8, gap: 10 },
  rowTitle: { fontSize: 13, fontWeight: '600', color: colors.ink },
  rowSub: { fontSize: 11, color: colors.slate400, marginTop: 2 },
  rowRejected: { fontSize: 11, color: colors.criticalText, marginTop: 2 },
  empty: { textAlign: 'center', color: colors.slate400, marginTop: 20 },
  form: { backgroundColor: colors.white, borderRadius: 12, borderWidth: 1, borderColor: colors.slate200, padding: 14, marginBottom: 12 },
  label: { fontSize: 12, fontWeight: '600', color: colors.slate500, marginBottom: 4, marginTop: 8 },
  input: { borderWidth: 1, borderColor: colors.slate200, borderRadius: 10, padding: 10, fontSize: 14, color: colors.ink },
  errorText: { color: colors.criticalText, fontSize: 12, marginTop: 8 },
  nextDayRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginTop: 10, minHeight: 44 },
  nextDayText: { fontSize: 12, fontWeight: '600', color: colors.slate500 },
  submitBtn: { backgroundColor: colors.accent, borderRadius: 10, paddingVertical: 12, alignItems: 'center', marginTop: 14 },
  submitBtnText: { color: colors.white, fontWeight: '700', fontSize: 14 },
});
