'use client';

import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useCalendarSystem } from '@/lib/calendarSystem';
import { formatAdDate } from '@/lib/calendar';
import { useOutletTeam } from '@/lib/outlet';
import type { Task } from '@/lib/types';

const hhmm = (t: string | null) => (t ? t.slice(0, 5) : '');

/** The tasks of the supervisor's outlet that staff have submitted for a check: Verify, or Send back with the reason. Both go through
 * review_signoff_task(), which only lets through a submitted task of someone at the outlet who is not the supervisor. */
export default function SignOffList() {
  const { system } = useCalendarSystem();
  const { team } = useOutletTeam();
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [sending, setSending] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data, error: readError } = await supabase
      .from('tasks')
      .select('*')
      .eq('needs_signoff', true)
      .eq('status', 'submitted')
      .order('submitted_at', { ascending: true });
    setLoadError(readError ? `Could not load the tasks: ${readError.message}` : '');
    setTasks((data as Task[] | null) ?? []);
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const nameOf = (id: string) => team.find(p => p.id === id)?.name ?? 'Someone';

  async function review(task: Task, verdict: 'verified' | 'sent_back') {
    if (busy) return;
    if (verdict === 'sent_back' && !reason.trim()) {
      setError('Write why the task is sent back.');
      return;
    }
    setBusy(true);
    setError('');
    const { error: rpcError } = await supabase.rpc('review_signoff_task', { p_task: task.id, p_verdict: verdict, p_note: verdict === 'sent_back' ? reason.trim() : null });
    setBusy(false);
    if (rpcError) {
      setError(rpcError.message);
      return;
    }
    setNotice(`${verdict === 'verified' ? 'Verified' : 'Sent back'}: ${task.title} (${nameOf(task.assigned_to)}).`);
    setSending(null);
    setReason('');
    load();
  }

  return (
    <section aria-label="Tasks waiting for a check" className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
      {loadError && (
        <p role="alert" className="m-0 px-5 py-3 text-sm font-semibold text-critical-text">
          {loadError}
        </p>
      )}
      {notice && (
        <p role="status" className="m-0 border-b border-emerald-200 bg-emerald-50 px-5 py-2.5 text-[13px] font-semibold text-emerald-800">
          {notice}
        </p>
      )}
      <ul className="m-0 list-none p-0">
        {!tasks && <li className="px-5 py-8 text-center text-sm text-slate-600">Loading…</li>}
        {tasks && tasks.length === 0 && !loadError && <li className="px-5 py-8 text-center text-sm text-slate-600">Nothing is waiting for a check.</li>}
        {tasks?.map(t => (
          <li key={t.id} className="flex flex-col gap-2.5 border-b border-slate-100 px-5 py-4 last:border-0">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="text-sm font-extrabold text-ink">{t.title}</span>
              <span className="text-[13px] font-semibold text-slate-700">{nameOf(t.assigned_to)}</span>
              <span className="text-[13px] tabular-nums text-slate-600">
                {t.due_date ? formatAdDate(t.due_date, system) : ''} {t.start_time && t.end_time ? `${hhmm(t.start_time)}–${hhmm(t.end_time)}` : ''}
              </span>
            </div>
            {t.description && <p className="m-0 text-[13px] text-slate-700">{t.description}</p>}
            {sending === t.id ? (
              <div className="flex flex-col gap-2">
                <label className="flex flex-col gap-1.5 text-[13px] font-extrabold text-ink">
                  Why is it sent back?
                  <textarea value={reason} onChange={e => setReason(e.target.value)} rows={2} maxLength={500} className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-ink" />
                </label>
                {error && (
                  <p role="alert" className="m-0 text-sm font-semibold text-critical-text">
                    {error}
                  </p>
                )}
                <div className="flex gap-2">
                  <button type="button" disabled={busy} onClick={() => review(t, 'sent_back')} className="min-h-[44px] rounded-[10px] bg-teal-700 px-5 text-sm font-extrabold text-white hover:bg-teal-800 disabled:opacity-60">
                    Send back
                  </button>
                  <button type="button" onClick={() => { setSending(null); setReason(''); setError(''); }} className="min-h-[44px] rounded-[10px] border border-slate-300 bg-white px-5 text-sm font-extrabold text-slate-700 hover:bg-slate-50">
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" disabled={busy} onClick={() => review(t, 'verified')} className="min-h-[44px] rounded-[10px] bg-teal-700 px-5 text-sm font-extrabold text-white hover:bg-teal-800 disabled:opacity-60">
                  Verify
                </button>
                <button type="button" disabled={busy} onClick={() => { setSending(t.id); setReason(''); setError(''); setNotice(''); }} className="min-h-[44px] rounded-[10px] border border-teal-700 bg-white px-5 text-sm font-extrabold text-teal-700 hover:bg-teal-50 disabled:opacity-60">
                  Send back
                </button>
                {error && sending === null && (
                  <span role="alert" className="text-sm font-semibold text-critical-text">
                    {error}
                  </span>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
