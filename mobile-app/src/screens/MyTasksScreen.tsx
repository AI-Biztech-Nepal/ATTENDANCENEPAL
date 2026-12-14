import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, AppState, KeyboardAvoidingView, Modal, Platform, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { supabase } from '../lib/supabase';
import type { Task, TaskUpdate } from '../types';
import { colors } from '../theme';
import { formatAdDate, formatDateTime } from '../lib/calendar';
import { isMissingTable } from '../lib/kpiLoad';
import { useCalendarSystem } from '../lib/CalendarSystemContext';
import { nepalDateKey } from '../lib/shift';
import { canSubmit, daysBetween, formatDuration, formatSlot, isMissed, isOverdue, isSentBack, slotEndMs, slotLength, slotStartMs, taskSlot, timeLeft, weekdayName, withTimeStatus } from '../lib/taskClock';

type Kind = 'overdue' | 'working' | 'upcoming' | 'done';

/** How many finished tasks are listed before "Show all". */
const DONE_SHOWN = 8;

/** Oldest first by day and start time; a task with no day goes last, and one with a day but no time goes after that day's timed tasks. */
const when = (t: Task) => `${t.due_date ?? '9999-12-31'}T${t.start_time ?? '99:99'}`;

/** The employee's own tasks. The manager enters the work and the clock does the rest (a task starts when its time begins and is done when
 * its time ends), so there is nothing to accept, start or finish here: what is overdue, what they are working on now, what is coming up,
 * and what is done. They can write a progress update on any of them, which changes nothing else. A new task is announced in the bell.
 * The one exception: a task marked for sign-off does not finish by the clock. Once its day has come the employee presses Submit (with an
 * optional note), and a supervisor verifies it or sends it back with a reason, which makes it theirs to do again.
 * Kept in step with admin-web/app/(employee)/my-tasks/page.tsx. */
export default function MyTasksScreen() {
  const { system } = useCalendarSystem();
  const navigation = useNavigation<any>();
  const [employeeId, setEmployeeId] = useState<string | null>(null);
  // The tasks as stored. `tasks` (below) is what is shown by the clock.
  const [rawTasks, setRawTasks] = useState<Task[]>([]);
  const [clock, setClock] = useState(() => Date.now());
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [showAllDone, setShowAllDone] = useState(false);
  // Their progress updates, newest first. Null until read, and while the database has no table for them: the screen then offers none.
  const [updates, setUpdates] = useState<TaskUpdate[] | null>(null);
  const [writing, setWriting] = useState<Task | null>(null);
  const [draft, setDraft] = useState('');
  const [posting, setPosting] = useState(false);
  const [postError, setPostError] = useState('');
  // The sign-off task being submitted, and the note to go with it.
  const [sending, setSending] = useState<Task | null>(null);
  const [sendNote, setSendNote] = useState('');
  const [sendBusy, setSendBusy] = useState(false);
  const [sendError, setSendError] = useState('');

  useEffect(() => {
    let active = true;
    supabase.auth.getUser().then(async ({ data }) => {
      if (!data.user) return;
      const { data: profile } = await supabase.from('profiles').select('employee_id').eq('id', data.user.id).single();
      if (!active) return;
      setEmployeeId((profile?.employee_id as string | null) ?? null);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, []);

  const load = useCallback(() => {
    if (!employeeId) return;
    Promise.all([
      supabase.from('tasks').select('*').eq('assigned_to', employeeId).order('due_date', { ascending: true }),
      // Newest first, so a very long history loses its oldest updates, never today's.
      supabase.from('task_updates').select('*').eq('employee_id', employeeId).order('created_at', { ascending: false }),
    ]).then(([t, u]) => {
      if (!t.error) setRawTasks((t.data as Task[] | null) ?? []);
      if (!u.error) setUpdates((u.data as TaskUpdate[] | null) ?? []);
      const updatesFailed = u.error && !isMissingTable(u.error) ? `Could not load your updates: ${u.error.message}` : '';
      setLoadError(t.error ? `Could not load your tasks: ${t.error.message}` : updatesFailed);
    });
  }, [employeeId]);

  // Read again every time this tab is opened (a notice takes you here), when the app comes back to the foreground, and every 5 minutes,
  // so a task the manager has just entered shows up.
  useFocusEffect(load);
  useEffect(() => {
    const timer = setInterval(load, 5 * 60 * 1000);
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') load();
    });
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [load]);

  // The clock moves once a minute: a task that begins moves to "working on now", one whose time ends moves to "done".
  useEffect(() => {
    const id = setInterval(() => setClock(Date.now()), 60000);
    return () => clearInterval(id);
  }, []);

  const today = nepalDateKey(new Date(clock).toISOString());
  const tasks = useMemo(() => rawTasks.map(t => withTimeStatus(t, clock)), [rawTasks, clock]);
  const overdue = useMemo(() => tasks.filter(t => isOverdue(t, today)).sort((a, b) => when(a).localeCompare(when(b))), [tasks, today]);
  const working = useMemo(() => tasks.filter(t => (t.status === 'in_progress' || isSentBack(t)) && !overdue.includes(t)).sort((a, b) => when(a).localeCompare(when(b))), [tasks, overdue]);
  const upcoming = useMemo(() => tasks.filter(t => t.status === 'pending' && !overdue.includes(t)).sort((a, b) => when(a).localeCompare(when(b))), [tasks, overdue]);
  const done = useMemo(() => tasks.filter(t => (t.status === 'approved' || t.status === 'submitted' || t.status === 'rejected') && !isSentBack(t) && !overdue.includes(t)).sort((a, b) => when(b).localeCompare(when(a))), [tasks, overdue]);

  /** "Today", "Tomorrow" or "Fri 27 Nov 2026", then "· 2:00–3:00 PM · 1 h" when it has a time. */
  function whenText(t: Task): string {
    let day = 'No day set yet';
    if (t.due_date) {
      const n = daysBetween(today, t.due_date);
      day = n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : `${weekdayName(t.due_date)} ${formatAdDate(t.due_date, system)}`;
    }
    const slot = taskSlot(t);
    return slot ? `${day} · ${formatSlot(slot)} · ${formatDuration(slotLength(slot))}` : `${day} · no time set yet`;
  }

  function openUpdate(t: Task) {
    setWriting(t);
    setDraft('');
    setPostError('');
  }

  async function post() {
    if (!writing || !draft.trim() || posting) return;
    setPosting(true);
    setPostError('');
    const { error } = await supabase.rpc('add_task_update', { p_task_id: writing.id, p_note: draft });
    setPosting(false);
    if (error) {
      setPostError(`Could not post your update: ${error.message}`);
      return;
    }
    setWriting(null);
    load();
  }

  function openSubmit(t: Task) {
    setSending(t);
    setSendNote('');
    setSendError('');
  }

  async function send() {
    if (!sending || sendBusy) return;
    setSendBusy(true);
    setSendError('');
    const { error } = await supabase.rpc('submit_task', { p_task_id: sending.id, p_work_notes: sendNote.trim() || null });
    setSendBusy(false);
    if (error) {
      setSendError(`Could not submit it: ${error.message}`);
      return;
    }
    setSending(null);
    load();
  }

  function card(t: Task, kind: Kind) {
    // Oldest first, so they read downwards.
    const mine = (updates ?? []).filter(u => u.task_id === t.id).reverse();
    const start = slotStartMs(t);
    const end = slotEndMs(t);
    // A task a supervisor checks does not end with its time, so there is no countdown once the time is over.
    const timeUp = !!t.needs_signoff && end !== null && clock >= end;
    const pct = kind === 'working' && !timeUp && start !== null && end !== null ? Math.min(100, Math.max(0, Math.round(((clock - start) / (end - start)) * 100))) : null;
    const left = kind === 'working' && !timeUp && end !== null ? Math.max(0, Math.ceil((end - clock) / 60000)) : null;
    const daysLate = kind === 'overdue' && t.due_date ? daysBetween(t.due_date, today) : null;
    return (
      <View key={t.id} style={[styles.card, kind === 'working' && styles.cardNow, kind === 'overdue' && styles.cardLate]}>
        <View style={styles.cardTop}>
          <Text style={styles.title}>
            {t.title}
            {t.needs_signoff ? <Text style={styles.signoff}>  Supervisor verifies</Text> : null}
          </Text>
          {daysLate !== null && <Text style={[styles.tag, { color: colors.criticalText }]}>{isMissed(t) ? 'Marked not done' : daysLate === 1 ? '1 day overdue' : `${daysLate} days overdue`}</Text>}
          {kind === 'done' && t.status === 'approved' && <Text style={[styles.tag, { color: colors.goodText }]}>{t.needs_signoff ? '✓ Verified' : '✓ Done'}</Text>}
          {kind === 'done' && t.status === 'submitted' && <Text style={[styles.tag, { color: colors.warningText }]}>Waiting to be verified</Text>}
          {kind === 'done' && t.status === 'rejected' && <Text style={[styles.tag, { color: colors.criticalText }]}>Sent back</Text>}
        </View>
        <Text style={styles.meta}>{whenText(t)}</Text>
        {t.description ? <Text style={styles.desc}>{t.description}</Text> : null}
        {isSentBack(t) ? (
          <Text style={styles.rework}>
            <Text style={{ fontWeight: '800' }}>Sent back: </Text>
            {t.review_note}
          </Text>
        ) : null}
        {kind !== 'done' && t.rework_at ? (
          <Text style={styles.rework}>
            <Text style={{ fontWeight: '800' }}>Sent back for rework: </Text>
            {t.rework_note}
          </Text>
        ) : null}
        {pct !== null && left !== null ? (
          <View style={{ marginTop: 10 }}>
            <View style={styles.track} accessibilityRole="progressbar" accessibilityLabel={`${t.title}: ${pct}% of its time has passed`} accessibilityValue={{ min: 0, max: 100, now: pct }}>
              <View style={[styles.fill, { width: `${pct}%` }]} />
            </View>
            <Text style={styles.left}>{timeLeft(left)}</Text>
          </View>
        ) : null}
        {canSubmit(t, today) ? (
          <TouchableOpacity style={styles.submitBtn} onPress={() => openSubmit(t)} accessibilityRole="button" accessibilityLabel={`Submit ${t.title}`}>
            <Text style={styles.postText}>Submit</Text>
          </TouchableOpacity>
        ) : null}
        {updates ? (
          <View style={styles.updates}>
            {mine.map(u => (
              <View key={u.id} style={styles.update}>
                <Text style={styles.updateText}>{u.note}</Text>
                <Text style={styles.updateWhen}>{formatDateTime(u.created_at, system)}</Text>
              </View>
            ))}
            <TouchableOpacity style={styles.addBtn} onPress={() => openUpdate(t)} accessibilityRole="button" accessibilityLabel={`Add update to ${t.title}`}>
              <Text style={styles.moreBtnText}>Add update</Text>
            </TouchableOpacity>
          </View>
        ) : null}
      </View>
    );
  }

  function section(title: string, list: Task[], kind: Kind, empty: string, shown: Task[] = list) {
    return (
      <View style={styles.section}>
        <View style={styles.sectionHead}>
          <Text style={styles.sectionTitle} accessibilityRole="header">
            {title}
          </Text>
          <View style={styles.count}>
            <Text style={styles.countText}>{list.length}</Text>
          </View>
        </View>
        {list.length === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={styles.empty}>{empty}</Text>
          </View>
        ) : (
          shown.map(t => card(t, kind))
        )}
        {kind === 'done' && list.length > DONE_SHOWN ? (
          <TouchableOpacity style={styles.moreBtn} onPress={() => setShowAllDone(s => !s)} accessibilityRole="button" accessibilityLabel={showAllDone ? 'Show fewer' : `Show all ${list.length}`}>
            <Text style={styles.moreBtnText}>{showAllDone ? 'Show fewer' : `Show all ${list.length}`}</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    );
  }

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={colors.accent} />
      </View>
    );
  }
  if (!employeeId) {
    return (
      <View style={styles.center}>
        <Text style={styles.warn}>Your account isn't linked to an employee record yet.</Text>
      </View>
    );
  }

  return (
    <>
      <ScrollView style={styles.container} contentContainerStyle={{ padding: 16, paddingBottom: 32 }}>
        {loadError ? <Text style={styles.error}>{loadError}</Text> : null}
        <TouchableOpacity style={[styles.submitBtn, { marginTop: 0, marginBottom: 16 }]} onPress={() => navigation.navigate('DailyReport')} accessibilityRole="button">
          <Text style={styles.postText}>Daily Task Report</Text>
        </TouchableOpacity>
        {overdue.length > 0 && section('Overdue', overdue, 'overdue', '')}
        {section('Working on now', working, 'working', 'Nothing in progress right now.')}
        {section('Upcoming', upcoming, 'upcoming', 'No tasks coming up. When your manager gives you one, you will be told here.')}
        {section('Done', done, 'done', 'No finished tasks yet.', showAllDone ? done : done.slice(0, DONE_SHOWN))}
      </ScrollView>
      <Modal visible={!!sending} transparent animationType="fade" onRequestClose={() => setSending(null)}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.backdrop}>
          <View style={styles.sheet}>
            <Text style={styles.sheetTitle} accessibilityRole="header">
              Submit task
            </Text>
            <Text style={styles.meta}>{sending?.title}</Text>
            <TextInput style={styles.input} value={sendNote} onChangeText={setSendNote} multiline autoFocus maxLength={500} accessibilityLabel="Note (optional)" placeholder="Note (optional)" placeholderTextColor={colors.slate400} />
            {sendError ? <Text style={[styles.error, { marginTop: 10, marginBottom: 0 }]}>{sendError}</Text> : null}
            <View style={styles.sheetActions}>
              <TouchableOpacity style={styles.cancelBtn} onPress={() => setSending(null)} accessibilityRole="button">
                <Text style={styles.cancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.postBtn, sendBusy && { opacity: 0.6 }]} onPress={send} disabled={sendBusy} accessibilityRole="button">
                <Text style={styles.postText}>{sendBusy ? 'Submitting…' : 'Submit'}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
      <Modal visible={!!writing} transparent animationType="fade" onRequestClose={() => setWriting(null)}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.backdrop}>
          <View style={styles.sheet}>
            <Text style={styles.sheetTitle} accessibilityRole="header">
              Progress update
            </Text>
            <Text style={styles.meta}>{writing?.title}</Text>
            <TextInput style={styles.input} value={draft} onChangeText={setDraft} multiline autoFocus maxLength={500} accessibilityLabel="Your update" placeholder="Your update" placeholderTextColor={colors.slate400} />
            {postError ? <Text style={[styles.error, { marginTop: 10, marginBottom: 0 }]}>{postError}</Text> : null}
            <View style={styles.sheetActions}>
              <TouchableOpacity style={styles.cancelBtn} onPress={() => setWriting(null)} accessibilityRole="button">
                <Text style={styles.cancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.postBtn, (posting || !draft.trim()) && { opacity: 0.6 }]} onPress={post} disabled={posting || !draft.trim()} accessibilityRole="button">
                <Text style={styles.postText}>{posting ? 'Posting…' : 'Post update'}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.slate50 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.slate50 },
  warn: { color: colors.warningText, fontSize: 13, textAlign: 'center', padding: 24 },
  error: { color: colors.criticalText, fontSize: 13, backgroundColor: colors.criticalBg, borderRadius: 8, padding: 10, marginBottom: 12 },
  section: { marginBottom: 22 },
  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  sectionTitle: { fontSize: 16, fontWeight: '800', color: colors.ink },
  count: { backgroundColor: colors.slate100, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 2 },
  countText: { fontSize: 12, fontWeight: '700', color: colors.slate500 },
  card: { backgroundColor: colors.white, borderRadius: 12, borderWidth: 1, borderColor: colors.slate200, padding: 14, marginBottom: 10 },
  cardNow: { borderColor: colors.accent },
  cardLate: { borderColor: colors.critical },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 },
  title: { fontSize: 15, fontWeight: '700', color: colors.ink, flex: 1 },
  tag: { fontSize: 12, fontWeight: '800' },
  signoff: { fontSize: 12, fontWeight: '700', color: colors.slate500 },
  submitBtn: { alignSelf: 'flex-start', minHeight: 44, backgroundColor: colors.accent, borderRadius: 10, paddingHorizontal: 20, justifyContent: 'center', marginTop: 12 },
  meta: { fontSize: 12, color: colors.slate500, marginTop: 3 },
  desc: { fontSize: 12, color: colors.slate500, marginTop: 6, lineHeight: 17 },
  rework: { fontSize: 12.5, lineHeight: 18, color: '#78350f', backgroundColor: '#fffbeb', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, marginTop: 8 },
  track: { height: 8, borderRadius: 4, backgroundColor: colors.slate100, overflow: 'hidden' },
  fill: { height: 8, borderRadius: 4, backgroundColor: colors.accent },
  left: { fontSize: 12, fontWeight: '700', color: colors.slate500, marginTop: 4 },
  emptyBox: { borderWidth: 1, borderStyle: 'dashed', borderColor: colors.slate200, borderRadius: 12, paddingVertical: 18, paddingHorizontal: 14 },
  empty: { textAlign: 'center', fontSize: 13, color: colors.slate500 },
  moreBtn: { minHeight: 44, borderRadius: 10, borderWidth: 1, borderColor: colors.slate200, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center', marginTop: 2 },
  moreBtnText: { fontSize: 13, fontWeight: '700', color: colors.ink },
  updates: { marginTop: 10, gap: 8 },
  update: { backgroundColor: colors.slate50, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8 },
  updateText: { fontSize: 13, color: colors.ink, lineHeight: 18 },
  updateWhen: { fontSize: 11, color: colors.slate500, marginTop: 3 },
  addBtn: { alignSelf: 'flex-start', minHeight: 44, borderRadius: 10, borderWidth: 1, borderColor: colors.slate200, paddingHorizontal: 14, justifyContent: 'center' },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.3)', justifyContent: 'center', padding: 20 },
  sheet: { backgroundColor: colors.white, borderRadius: 16, padding: 20 },
  sheetTitle: { fontSize: 16, fontWeight: '800', color: colors.ink },
  input: { borderWidth: 1, borderColor: colors.slate200, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, color: colors.ink, minHeight: 96, textAlignVertical: 'top', marginTop: 12 },
  sheetActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 16 },
  cancelBtn: { minHeight: 44, paddingHorizontal: 14, justifyContent: 'center' },
  cancelText: { fontSize: 13, fontWeight: '600', color: colors.slate500 },
  postBtn: { minHeight: 44, backgroundColor: colors.accent, borderRadius: 10, paddingHorizontal: 16, justifyContent: 'center' },
  postText: { color: colors.white, fontSize: 13, fontWeight: '700' },
});
