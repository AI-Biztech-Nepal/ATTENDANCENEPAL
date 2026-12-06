'use client';

import { useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { usePageTitle } from '@/lib/pageTitle';
import { PageBody } from '@/components/employee/parts';
import FormDialog from '@/components/employee/FormDialog';
import UpdateList, { UPDATE_MAX } from '@/components/tasks/UpdateList';
import { formatAdDate } from '@/lib/calendar';
import { useCalendarSystem } from '@/lib/calendarSystem';
import { nepalDateKey } from '@/lib/shift';
import { canSubmit, daysBetween, formatDuration, formatSlot, isMissed, isSentBack, relativeDayLabel, slotEndMs, slotLength, slotStartMs, taskSlot, weekdayName, withTimeStatus } from '@/lib/taskSchedule';
import { bucketOf } from '@/lib/taskReport';
import { isMissingTable } from '@/lib/kpiLoad';
import type { Task, TaskUpdate } from '@/lib/types';

/** How many finished tasks are listed before "Show all". */
const DONE_SHOWN = 8;

type Kind = 'overdue' | 'working' | 'upcoming' | 'done';

/** Oldest first by day and start time; a task with no day goes last, and one with a day but no time goes after that day's timed tasks. */
const when = (t: Task) => `${t.due_date ?? '9999-12-31'}T${t.start_time ?? '99:99'}`;

/** "25 min left", "1 h 5 min left". */
function timeLeft(minutes: number): string {
  if (minutes < 60) return `${minutes} min left`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h} h left` : `${h} h ${m} min left`;
}

/** The employee's own tasks. The manager enters the work and the clock does the rest (a task starts when its time begins and is done when
 * its time ends), so there is nothing to accept, start or finish here: what is overdue, what they are working on now, what is coming up,
 * and what is done. They can write a progress update on any of them, which changes nothing else. A new task is announced in the bell.
 * The one exception to "nothing to finish": a task marked for sign-off does not finish by the clock. Once its day has come the employee
 * presses Submit (with an optional note), and a supervisor verifies it or sends it back with a reason, which makes it theirs to do again. */
export default function MyTasksPage() {
  usePageTitle('My Tasks');
  const { system } = useCalendarSystem();
  const [employeeId, setEmployeeId] = useState<string | null>(null);
  // The tasks as stored. `tasks` (below) is what is shown by the clock.
  const [rawTasks, setRawTasks] = useState<Task[]>([]);
  const [clock, setClock] = useState(() => Date.now());
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [showAllDone, setShowAllDone] = useState(false);
  // Their progress updates, newest first. Null until read, and while the database has no table for them: the page then offers none.
  const [updates, setUpdates] = useState<TaskUpdate[] | null>(null);
  const [writing, setWriting] = useState<Task | null>(null);
  const [draft, setDraft] = useState('');
  const [posting, setPosting] = useState(false);
  const [postError, setPostError] = useState('');
  // Goes up after an update is posted or a task is submitted, so the lists are read again.
  const [posted, setPosted] = useState(0);
  // The sign-off task being submitted, and the note to go with it.
  const [sending, setSending] = useState<Task | null>(null);
  const [sendNote, setSendNote] = useState('');
  const [sendBusy, setSendBusy] = useState(false);
  const [sendError, setSendError] = useState('');

  useEffect(() => {
    let active = true;
    (async () => {
      const { data } = await supabase.auth.getUser();
      if (!data.user) return;
      const { data: profile } = await supabase.from('profiles').select('employee_id').eq('id', data.user.id).single();
      if (!active) return;
      setEmployeeId((profile?.employee_id as string | null) ?? null);
      setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, []);

  // The list is read again when the page comes back into view and every 5 minutes, so a task the manager has just entered shows up.
  useEffect(() => {
    if (!employeeId) return;
    let active = true;
    const load = () => {
      Promise.all([
        supabase.from('tasks').select('*').eq('assigned_to', employeeId).order('due_date', { ascending: true }),
        // Newest first, so a very long history loses its oldest updates, never today's.
        supabase.from('task_updates').select('*').eq('employee_id', employeeId).order('created_at', { ascending: false }),
      ]).then(([t, u]) => {
        if (!active) return;
        if (!t.error) setRawTasks((t.data as Task[] | null) ?? []);
        if (!u.error) setUpdates((u.data as TaskUpdate[] | null) ?? []);
        const updatesFailed = u.error && !isMissingTable(u.error) ? `Could not load your updates: ${u.error.message}` : '';
        setLoadError(t.error ? `Could not load your tasks: ${t.error.message}` : updatesFailed);
      });
    };
    load();
    const timer = setInterval(load, 5 * 60 * 1000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') load();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [employeeId, posted]);

  // The clock moves once a minute: a task that begins moves to "working on now", one whose time ends moves to "done".
  useEffect(() => {
    const id = setInterval(() => setClock(Date.now()), 60000);
    return () => clearInterval(id);
  }, []);

  const today = nepalDateKey(new Date(clock).toISOString());
  const tasks = useMemo(() => rawTasks.map(t => withTimeStatus(t, clock)), [rawTasks, clock]);
  // Marked not done, or a task with no time still open after its day (a timed one is done by the clock). The same rule as Task reports.
  const overdue = useMemo(() => tasks.filter(t => bucketOf(t, clock, today) === 'overdue').sort((a, b) => when(a).localeCompare(when(b))), [tasks, clock, today]);
  const working = useMemo(() => tasks.filter(t => (t.status === 'in_progress' || isSentBack(t)) && !overdue.includes(t)).sort((a, b) => when(a).localeCompare(when(b))), [tasks, overdue]);
  const upcoming = useMemo(() => tasks.filter(t => t.status === 'pending' && !overdue.includes(t)).sort((a, b) => when(a).localeCompare(when(b))), [tasks, overdue]);
  const done = useMemo(() => tasks.filter(t => (t.status === 'approved' || t.status === 'submitted' || t.status === 'rejected') && !isSentBack(t) && !overdue.includes(t)).sort((a, b) => when(b).localeCompare(when(a))), [tasks, overdue]);
  const doneShown = showAllDone ? done : done.slice(0, DONE_SHOWN);

  /** "Today", "Tomorrow" or "Fri 27 Nov 2026", then "· 2:00–3:00 PM · 1 h" when it has a time. */
  function whenText(t: Task): string {
    let day = 'No day set yet';
    if (t.due_date) {
      const rel = relativeDayLabel(t.due_date, today);
      day = rel === 'today' ? 'Today' : rel === 'tomorrow' ? 'Tomorrow' : `${weekdayName(t.due_date)} ${formatAdDate(t.due_date, system)}`;
    }
    const slot = taskSlot(t);
    return slot ? `${day} · ${formatSlot(slot)} · ${formatDuration(slotLength(slot))}` : `${day} · no time set yet`;
  }

  function openUpdate(t: Task) {
    setWriting(t);
    setDraft('');
    setPostError('');
  }

  async function post(e: React.FormEvent) {
    e.preventDefault();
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
    setPosted(n => n + 1);
  }

  function openSubmit(t: Task) {
    setSending(t);
    setSendNote('');
    setSendError('');
  }

  async function send(e: React.FormEvent) {
    e.preventDefault();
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
    setPosted(n => n + 1);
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
      <li key={t.id} className={`rounded-xl border bg-white p-4 shadow-sm ${kind === 'overdue' ? 'border-rose-300' : kind === 'working' ? 'border-accent' : 'border-slate-200'}`}>
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
          <h3 className="min-w-0 text-[15px] font-semibold text-ink">
            {t.title}
            {t.needs_signoff && <span className="ml-2 align-middle text-xs font-bold text-slate-600">Supervisor verifies</span>}
          </h3>
          {daysLate !== null && <span className="text-xs font-bold text-rose-700">{isMissed(t) ? 'Marked not done' : daysLate === 1 ? '1 day overdue' : `${daysLate} days overdue`}</span>}
          {kind === 'done' && t.status === 'approved' && (
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3.2} strokeLinecap="round" strokeLinejoin="round" className="h-3.5 w-3.5" aria-hidden="true">
                <path d="m5 12.5 4.5 4.5L19 7.5" />
              </svg>
              {t.needs_signoff ? 'Verified' : 'Done'}
            </span>
          )}
          {kind === 'done' && t.status === 'submitted' && <span className="text-xs font-bold text-amber-700">Waiting to be verified</span>}
          {kind === 'done' && t.status === 'rejected' && <span className="text-xs font-bold text-rose-700">Sent back</span>}
        </div>
        <p className="mt-0.5 text-[13px] tabular-nums text-slate-600">{whenText(t)}</p>
        {t.description && <p className="mt-1.5 text-[13px] leading-relaxed text-slate-600">{t.description}</p>}
        {isSentBack(t) && (
          <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-[13px] leading-relaxed text-amber-900">
            <b>Sent back:</b> {t.review_note}
          </p>
        )}
        {kind !== 'done' && t.rework_at && (
          <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-[13px] leading-relaxed text-amber-900">
            <b>Sent back for rework:</b> {t.rework_note}
          </p>
        )}
        {pct !== null && left !== null && (
          <div className="mt-3">
            <div role="progressbar" aria-label={`${t.title}: ${pct}% of its time has passed`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} className="h-2 overflow-hidden rounded-full bg-slate-100">
              <div className="h-full rounded-full bg-accent" style={{ width: `${pct}%` }} />
            </div>
            <p className="mt-1 text-xs font-semibold text-slate-600">{timeLeft(left)}</p>
          </div>
        )}
        {canSubmit(t, today) && (
          <button type="button" onClick={() => openSubmit(t)} aria-label={`Submit ${t.title}`} className="mt-3 min-h-[44px] rounded-lg bg-accent px-5 text-sm font-extrabold text-white hover:opacity-90">
            Submit
          </button>
        )}
        {updates && (
          <div className="mt-3 grid justify-items-start gap-2">
            {mine.length > 0 && (
              <div className="w-full">
                <UpdateList updates={mine} />
              </div>
            )}
            <button type="button" onClick={() => openUpdate(t)} aria-label={`Add update to ${t.title}`} className="min-h-[44px] rounded-lg border border-slate-200 bg-white px-4 text-sm font-bold text-slate-700 hover:bg-slate-50">
              Add update
            </button>
          </div>
        )}
      </li>
    );
  }

  function section(id: string, title: string, list: Task[], kind: Kind, empty: string, shown: Task[] = list) {
    return (
      <section aria-labelledby={id} className="mb-8">
        <h2 id={id} className="mb-3 flex items-center gap-2 text-base font-extrabold text-ink">
          {title}
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-bold tabular-nums text-slate-600">{list.length}</span>
        </h2>
        {list.length === 0 ? (
          <p className="rounded-xl border border-dashed border-slate-300 px-4 py-6 text-center text-sm text-slate-500">{empty}</p>
        ) : (
          <ul className="m-0 grid list-none gap-3 p-0">{shown.map(t => card(t, kind))}</ul>
        )}
        {kind === 'done' && list.length > DONE_SHOWN && (
          <button type="button" onClick={() => setShowAllDone(s => !s)} className="mt-3 min-h-[44px] rounded-lg border border-slate-200 bg-white px-4 text-sm font-bold text-slate-700 hover:bg-slate-50">
            {showAllDone ? 'Show fewer' : `Show all ${list.length}`}
          </button>
        )}
      </section>
    );
  }

  if (loading) {
    return <p className="p-4 text-center text-sm text-slate-500">Loading…</p>;
  }

  if (!employeeId) {
    return <p className="p-4 pt-10 text-center text-sm text-warning-text">Your account isn&apos;t linked to an employee record yet.</p>;
  }

  return (
    <PageBody>
      <div className="mx-auto max-w-[860px]">
        {loadError && (
          <p role="alert" className="mb-4 rounded-lg bg-critical-bg px-3 py-2 text-sm text-critical-text">
            {loadError}
          </p>
        )}
        {overdue.length > 0 && section('tasks-overdue', 'Overdue', overdue, 'overdue', '')}
        {section('tasks-now', 'Working on now', working, 'working', 'Nothing in progress right now.')}
        {section('tasks-upcoming', 'Upcoming', upcoming, 'upcoming', 'No tasks coming up. When your manager gives you one, you will be told here.')}
        {section('tasks-done', 'Done', done, 'done', 'No finished tasks yet.', doneShown)}
      </div>
      {sending && (
        <FormDialog title="Submit task" note={sending.title} onSubmit={send} onClose={() => setSending(null)} saving={sendBusy} savingLabel="Submitting…" submitLabel="Submit" error={sendError}>
          <label htmlFor="task-submit-note" className="mb-1.5 block text-sm font-semibold text-ink">
            Note <span className="font-normal text-slate-600">(optional)</span>
          </label>
          <textarea id="task-submit-note" autoFocus rows={4} maxLength={UPDATE_MAX} value={sendNote} onChange={e => setSendNote(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-ink" />
        </FormDialog>
      )}
      {writing && (
        <FormDialog title="Progress update" note={writing.title} onSubmit={post} onClose={() => setWriting(null)} saving={posting} savingLabel="Posting…" submitLabel="Post update" submitDisabled={!draft.trim()} error={postError}>
          <label htmlFor="task-update" className="mb-1.5 block text-sm font-semibold text-ink">
            Your update
          </label>
          <textarea id="task-update" autoFocus rows={4} maxLength={UPDATE_MAX} value={draft} onChange={e => setDraft(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-ink" />
        </FormDialog>
      )}
    </PageBody>
  );
}
