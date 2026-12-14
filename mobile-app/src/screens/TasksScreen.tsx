import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, FlatList, StyleSheet, TouchableOpacity, Modal, TextInput, ScrollView } from 'react-native';
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
import { supabase } from '../lib/supabase';
import { nepalTodayIso } from '../lib/shift';
import type { Employee, Task, TaskStatus, TaskUpdate } from '../types';
import { colors } from '../theme';
import Badge from '../components/Badge';
import { formatAdDate, formatDateTime } from '../lib/calendar';
import { loadProblem } from '../lib/kpiLoad';
import { isMissed, isOverdue as overdueOn, isSentBack } from '../lib/taskClock';
import { confirmAsync, notify } from '../components/hr/HrKit';
import { useCalendarSystem } from '../lib/CalendarSystemContext';

const STATUS_TONE: Record<TaskStatus, 'good' | 'warning' | 'critical' | 'info' | 'neutral'> = {
  pending: 'neutral',
  in_progress: 'info',
  submitted: 'warning',
  approved: 'good',
  rejected: 'critical',
};
const FILTERS: (TaskStatus | 'All')[] = ['All', 'pending', 'in_progress', 'submitted', 'approved', 'rejected'];
/** A status in words; 'rejected' is a task marked not done. */
const words = (status: TaskStatus | 'All') => (status === 'rejected' ? 'not done' : status.replace('_', ' '));

const EMPTY_FORM = { employee_id: '', title: '', description: '', due_date: '', needs_signoff: false };

export default function TasksScreen() {
  const { system } = useCalendarSystem();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [filter, setFilter] = useState<TaskStatus | 'All'>('submitted');
  // The bell's "Overdue tasks" opens this screen on all of them.
  const asked = useRoute().params as { filter?: 'All'; at?: number } | undefined;
  const navigation = useNavigation<{ navigate: (screen: string) => void }>();
  useEffect(() => {
    if (asked?.filter) setFilter(asked.filter);
  }, [asked?.filter, asked?.at]);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [employeePickerOpen, setEmployeePickerOpen] = useState(false);
  const [reviewingTask, setReviewingTask] = useState<Task | null>(null);
  const [reviewNote, setReviewNote] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  // The progress updates employees wrote, newest first.
  const [updates, setUpdates] = useState<TaskUpdate[]>([]);
  const [updatesError, setUpdatesError] = useState('');

  function reload() {
    // shortcut: the newest 1000 updates (one request); page them if a company writes more than that on tasks still looked at.
    supabase.from('task_updates').select('*').order('created_at', { ascending: false }).limit(1000).then(({ data, error }) => {
      setUpdatesError(loadProblem('the progress updates table', error, '20261203100000_task_updates.sql'));
      if (!error) setUpdates((data as TaskUpdate[]) ?? []);
    });
    supabase.from('tasks').select('*').order('created_at', { ascending: false }).then(({ data }) => setTasks((data as Task[]) ?? []));
    supabase
      .from('employees')
      .select('*')
      .eq('status', 'active')
      .then(({ data }) =>
        setEmployees(((data as Employee[]) ?? []).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })))
      );
  }
  // Read again each time the tab is opened, so an update posted meanwhile shows.
  useFocusEffect(useCallback(reload, []));

  const employeeName = (id: string) => employees.find(e => e.id === id)?.name ?? 'Unknown';
  const filtered = useMemo(() => (filter === 'All' ? tasks : tasks.filter(t => t.status === filter)), [tasks, filter]);
  const today = useMemo(nepalTodayIso, []);
  const isOverdue = (t: Task) => overdueOn(t, today);

  // "Mark as not done" on a finished task (it is then overdue, and the employee is told), or "Mark as done after all". A new time is
  // given on the website.
  async function mark(t: Task, done: boolean) {
    if (!done && !(await confirmAsync('Mark as not done?', `"${t.title}" shows as overdue until it is given a new time, marked done after all, or cancelled. ${employeeName(t.assigned_to)} is told.`, 'Mark as not done'))) return;
    const { data: auth } = await supabase.auth.getUser();
    const change = done ? { status: 'approved', reviewed_by: null, reviewed_at: null } : { status: 'rejected', submitted_at: null, reviewed_by: auth.user?.id, reviewed_at: new Date().toISOString() };
    const { data, error } = await supabase.from('tasks').update(change).eq('id', t.id).select('id');
    if (error || !data?.length) notify('Not saved', error?.message ?? 'The task may be gone, or you may not be allowed to change it.');
    reload();
  }

  async function handleAssign() {
    if (!form.employee_id) {
      setFormError('Select an employee.');
      return;
    }
    if (!form.title.trim()) {
      setFormError('A title is required.');
      return;
    }
    if (!form.due_date) {
      setFormError('A deadline is required — pick a date this task must be finished by.');
      return;
    }
    setSaving(true);
    setFormError(null);
    const { data } = await supabase.auth.getUser();
    const { error } = await supabase.from('tasks').insert({
      assigned_to: form.employee_id,
      assigned_by: data.user?.id,
      title: form.title,
      description: form.description || null,
      due_date: form.due_date,
      // Only when ticked, so assigning still works in a database that has not been given the column yet.
      ...(form.needs_signoff ? { needs_signoff: true } : {}),
    });
    setSaving(false);
    if (error) {
      setFormError(error.message);
      return;
    }
    setForm(EMPTY_FORM);
    setShowForm(false);
    reload();
  }

  function openReview(t: Task) {
    setReviewingTask(t);
    setReviewNote('');
  }

  async function review(status: 'approved' | 'rejected') {
    if (!reviewingTask) return;
    setBusyId(reviewingTask.id);
    const { data } = await supabase.auth.getUser();
    const { error } = await supabase
      .from('tasks')
      .update({
        status,
        review_note: reviewNote.trim() || null,
        reviewed_by: data.user?.id,
        reviewed_at: new Date().toISOString(),
      })
      .eq('id', reviewingTask.id);
    setBusyId(null);
    if (error) {
      notify('Not saved', error.message);
      return;
    }
    setReviewingTask(null);
    reload();
  }

  return (
    <View style={styles.container}>
      <View style={styles.filterBarWrap}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterBar}>
          {FILTERS.map(f => (
            <TouchableOpacity key={f} style={[styles.filterChip, filter === f && styles.filterChipActive]} onPress={() => setFilter(f)}>
              <Text style={[styles.filterChipText, filter === f && styles.filterChipTextActive]}>{words(f)}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
        <TouchableOpacity accessibilityRole="button" style={[styles.assignBtn, styles.reportsBtn]} onPress={() => navigation.navigate('DailyReport')}>
          <Text style={[styles.assignBtnText, styles.reportsBtnText]}>Daily</Text>
        </TouchableOpacity>
        <TouchableOpacity accessibilityRole="button" style={[styles.assignBtn, styles.reportsBtn]} onPress={() => navigation.navigate('TaskReports')}>
          <Text style={[styles.assignBtnText, styles.reportsBtnText]}>Reports</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.assignBtn} onPress={() => setShowForm(true)}>
          <Text style={styles.assignBtnText}>+ Assign</Text>
        </TouchableOpacity>
      </View>

      {updatesError ? <Text style={styles.loadError}>{updatesError}</Text> : null}

      <FlatList
        data={filtered}
        keyExtractor={item => item.id}
        contentContainerStyle={{ padding: 16 }}
        renderItem={({ item: t }) => (
          <View style={styles.card}>
            <View style={styles.cardTop}>
              <View style={{ flex: 1 }}>
                <Text style={styles.employeeName}>{employeeName(t.assigned_to)}</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 }}>
                  <Text style={styles.title}>{t.title}</Text>
                  {t.source === 'self' && <Badge tone="info">Self-assigned</Badge>}
                  {t.needs_signoff && <Badge tone="info">Supervisor verifies</Badge>}
                </View>
              </View>
              <View style={{ alignItems: 'flex-end', gap: 4 }}>
                <Badge tone={STATUS_TONE[t.status]}>{isSentBack(t) ? 'sent back' : t.status === 'submitted' ? 'to verify' : words(t.status)}</Badge>
                {isOverdue(t) && <Badge tone="critical">Overdue</Badge>}
              </View>
            </View>
            {t.description ? <Text style={styles.desc}>{t.description}</Text> : null}
            {updates
              .filter(u => u.task_id === t.id)
              .reverse()
              .map(u => (
                <Text key={u.id} style={styles.note}>
                  <Text style={styles.noteLabel}>Update, {formatDateTime(u.created_at, system)}: </Text>
                  {u.note}
                </Text>
              ))}
            {t.work_notes ? (
              <Text style={styles.note}>
                <Text style={styles.noteLabel}>Employee note: </Text>
                {t.work_notes}
              </Text>
            ) : null}
            {t.review_note ? (
              <Text style={styles.note}>
                <Text style={styles.noteLabel}>{isSentBack(t) ? 'Why it was sent back: ' : 'Review note: '}</Text>
                {t.review_note}
              </Text>
            ) : null}
            {t.rework_at ? (
              <Text style={styles.note}>
                <Text style={styles.noteLabel}>Sent back for rework: </Text>
                {t.rework_note}
              </Text>
            ) : null}
            <Text style={styles.meta}>Due {t.due_date ? formatAdDate(t.due_date, system) : '—'}</Text>
            {t.status === 'approved' || isMissed(t) ? (
              <TouchableOpacity style={styles.markBtn} onPress={() => mark(t, isMissed(t))} accessibilityRole="button" accessibilityLabel={`${isMissed(t) ? 'Mark as done after all' : 'Mark as not done'}: ${t.title}`}>
                <Text style={styles.markBtnText}>{isMissed(t) ? 'Mark as done after all' : 'Mark as not done'}</Text>
              </TouchableOpacity>
            ) : null}
            {t.status === 'submitted' ? (
              <TouchableOpacity style={styles.reviewBtn} onPress={() => openReview(t)}>
                <Text style={styles.reviewBtnText}>Verify</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        )}
        ListEmptyComponent={<Text style={styles.empty}>No {filter !== 'All' ? words(filter) : ''} tasks.</Text>}
      />

      <Modal visible={showForm} transparent animationType="fade" onRequestClose={() => setShowForm(false)}>
        <TouchableOpacity style={styles.modalBackdrop} activeOpacity={1} onPress={() => setShowForm(false)}>
          <TouchableOpacity activeOpacity={1} style={styles.formSheet}>
            <Text style={styles.formTitle}>Assign Task</Text>
            <Text style={styles.formLabel}>Employee</Text>
            <TouchableOpacity style={styles.input} onPress={() => setEmployeePickerOpen(true)}>
              <Text style={{ color: form.employee_id ? colors.ink : colors.slate400 }}>
                {employees.find(e => e.id === form.employee_id)?.name ?? 'Select employee…'}
              </Text>
            </TouchableOpacity>
            <Text style={styles.formLabel}>Title</Text>
            <TextInput style={styles.input} value={form.title} onChangeText={v => setForm(f => ({ ...f, title: v }))} placeholder="e.g. Website development" />
            <Text style={styles.formLabel}>Description (optional)</Text>
            <TextInput style={[styles.input, { height: 70 }]} multiline value={form.description} onChangeText={v => setForm(f => ({ ...f, description: v }))} />
            <Text style={styles.formLabel}>Deadline (YYYY-MM-DD)</Text>
            <TextInput style={styles.input} value={form.due_date} onChangeText={v => setForm(f => ({ ...f, due_date: v }))} placeholder="2026-08-20" />
            <TouchableOpacity
              style={styles.signoffRow}
              onPress={() => setForm(f => ({ ...f, needs_signoff: !f.needs_signoff }))}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: form.needs_signoff }}
              accessibilityLabel="Staff submit this and a supervisor verifies it"
            >
              <View style={[styles.box, form.needs_signoff && styles.boxOn]}>{form.needs_signoff ? <Text style={styles.tick}>✓</Text> : null}</View>
              <Text style={styles.signoffText}>Staff submit this and a supervisor verifies it</Text>
            </TouchableOpacity>
            {formError && <Text style={styles.errorText}>{formError}</Text>}
            <View style={styles.formActions}>
              <TouchableOpacity onPress={() => setShowForm(false)} style={styles.cancelBtn}>
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={handleAssign} disabled={saving} style={styles.saveBtn}>
                <Text style={styles.saveBtnText}>{saving ? 'Assigning…' : 'Assign task'}</Text>
              </TouchableOpacity>
            </View>
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>

      <Modal visible={employeePickerOpen} transparent animationType="fade" onRequestClose={() => setEmployeePickerOpen(false)}>
        <TouchableOpacity style={styles.modalBackdrop} activeOpacity={1} onPress={() => setEmployeePickerOpen(false)}>
          <View style={styles.modalSheet}>
            <FlatList
              data={employees}
              keyExtractor={item => item.id}
              renderItem={({ item }) => (
                <TouchableOpacity
                  style={styles.modalOption}
                  onPress={() => {
                    setForm(f => ({ ...f, employee_id: item.id }));
                    setEmployeePickerOpen(false);
                  }}
                >
                  <Text style={styles.modalOptionText}>{item.name}</Text>
                </TouchableOpacity>
              )}
            />
          </View>
        </TouchableOpacity>
      </Modal>

      <Modal visible={!!reviewingTask} transparent animationType="fade" onRequestClose={() => setReviewingTask(null)}>
        <TouchableOpacity style={styles.modalBackdrop} activeOpacity={1} onPress={() => setReviewingTask(null)}>
          <TouchableOpacity activeOpacity={1} style={styles.formSheet}>
            <Text style={styles.formTitle}>Verify Task</Text>
            {reviewingTask && (
              <>
                <Text style={styles.reviewSub}>
                  {reviewingTask.title} · {employeeName(reviewingTask.assigned_to)}
                </Text>
                {reviewingTask.work_notes ? (
                  <Text style={styles.note}>
                    <Text style={styles.noteLabel}>Employee note: </Text>
                    {reviewingTask.work_notes}
                  </Text>
                ) : null}
                <Text style={styles.formLabel}>Note for {employeeName(reviewingTask.assigned_to)} (needed to send it back)</Text>
                <TextInput style={[styles.input, { height: 60 }]} multiline value={reviewNote} onChangeText={setReviewNote} />
                <View style={styles.formActions}>
                  <TouchableOpacity onPress={() => setReviewingTask(null)} style={styles.cancelBtn}>
                    <Text style={styles.cancelBtnText}>Cancel</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => review('rejected')} disabled={busyId === reviewingTask.id || !reviewNote.trim()} style={[styles.rejectBtn, !reviewNote.trim() && { opacity: 0.5 }]}>
                    <Text style={styles.cancelBtnText}>Send back</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => review('approved')} disabled={busyId === reviewingTask.id} style={styles.approveBtn}>
                    <Text style={styles.saveBtnText}>{busyId === reviewingTask.id ? 'Saving…' : 'Verify'}</Text>
                  </TouchableOpacity>
                </View>
              </>
            )}
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.slate50 },
  filterBarWrap: { backgroundColor: colors.white, borderBottomWidth: 1, borderBottomColor: colors.slate200, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', paddingRight: 12 },
  filterBar: { paddingHorizontal: 12, gap: 8 },
  filterChip: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 20, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.slate200 },
  filterChipActive: { backgroundColor: colors.accent, borderColor: colors.accent },
  filterChipText: { fontSize: 12, fontWeight: '600', color: colors.slate500, textTransform: 'capitalize' },
  filterChipTextActive: { color: colors.white },
  assignBtn: { backgroundColor: colors.accent, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8 },
  assignBtnText: { color: colors.white, fontSize: 12, fontWeight: '700' },
  reportsBtn: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.accent, marginRight: 8 },
  reportsBtnText: { color: colors.accent },
  card: { backgroundColor: colors.white, borderRadius: 12, padding: 12, marginBottom: 10, borderWidth: 1, borderColor: colors.slate200 },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  employeeName: { fontSize: 11, color: colors.slate500 },
  title: { fontSize: 14, fontWeight: '700', color: colors.ink },
  desc: { fontSize: 12, color: colors.slate400, marginTop: 4 },
  note: { fontSize: 12, color: colors.slate500, marginTop: 4 },
  noteLabel: { fontWeight: '700' },
  meta: { fontSize: 11, color: colors.slate500, marginTop: 6 },
  signoffRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 14, minHeight: 44 },
  box: { width: 22, height: 22, borderRadius: 5, borderWidth: 1.5, borderColor: colors.slate400, alignItems: 'center', justifyContent: 'center' },
  boxOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  tick: { color: colors.white, fontSize: 14, fontWeight: '800' },
  signoffText: { flex: 1, fontSize: 13, fontWeight: '600', color: colors.ink },
  reviewBtn: { marginTop: 10, backgroundColor: colors.accent, borderRadius: 8, paddingVertical: 8, alignItems: 'center', alignSelf: 'flex-start', paddingHorizontal: 16 },
  reviewBtnText: { color: colors.white, fontSize: 12, fontWeight: '700' },
  markBtn: { marginTop: 10, minHeight: 44, borderWidth: 1, borderColor: colors.accent, borderRadius: 8, alignSelf: 'flex-start', justifyContent: 'center', paddingHorizontal: 14 },
  markBtnText: { color: colors.accent, fontSize: 12, fontWeight: '700' },
  empty: { textAlign: 'center', marginTop: 40, color: colors.slate400, textTransform: 'capitalize' },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.3)', justifyContent: 'center', padding: 20 },
  modalSheet: { backgroundColor: colors.white, borderRadius: 16, maxHeight: '60%' },
  modalOption: { paddingHorizontal: 20, paddingVertical: 14 },
  modalOptionText: { fontSize: 14, color: colors.ink },
  formSheet: { backgroundColor: colors.white, borderRadius: 16, padding: 20 },
  formTitle: { fontSize: 16, fontWeight: '700', color: colors.ink, marginBottom: 4 },
  reviewSub: { fontSize: 12, color: colors.slate500, marginBottom: 10 },
  formLabel: { fontSize: 12, fontWeight: '600', color: colors.slate500, marginBottom: 4, marginTop: 8 },
  input: { borderWidth: 1, borderColor: colors.slate200, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, fontSize: 14, color: colors.ink, justifyContent: 'center' },
  errorText: { color: colors.criticalText, fontSize: 12, marginTop: 8 },
  loadError: { color: colors.criticalText, backgroundColor: colors.criticalBg, fontSize: 12, borderRadius: 8, padding: 10, marginHorizontal: 16, marginTop: 12 },
  formActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 16 },
  cancelBtn: { paddingHorizontal: 14, paddingVertical: 10 },
  cancelBtnText: { fontSize: 13, fontWeight: '600', color: colors.slate500 },
  rejectBtn: { borderWidth: 1, borderColor: colors.slate200, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 10 },
  approveBtn: { backgroundColor: colors.good, borderRadius: 10, paddingHorizontal: 16, paddingVertical: 10 },
  saveBtn: { backgroundColor: colors.accent, borderRadius: 10, paddingHorizontal: 16, paddingVertical: 10 },
  saveBtnText: { color: colors.white, fontSize: 13, fontWeight: '700' },
});
