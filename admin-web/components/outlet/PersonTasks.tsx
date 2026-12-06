'use client';

import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useCalendarSystem } from '@/lib/calendarSystem';
import { formatAdDate } from '@/lib/calendar';
import { withTimeStatus } from '@/lib/taskSchedule';
import type { Task } from '@/lib/types';
import { statusLabel } from '@/components/tasks/taskStyles';

const hhmm = (t: string | null) => (t ? t.slice(0, 5) : '');

/** One person's tasks for the days from `start` to `end`, newest first. Look only (the database lets the outlet manager and the
 * attendant supervisor read the tasks of their outlet's team, and no one of them change one here). */
export default function PersonTasks({ personId, start, end, label }: { personId: string; start: string; end: string; label: string }) {
  const { system } = useCalendarSystem();
  const [tasks, setTasks] = useState<{ key: string; rows: Task[]; error: string } | null>(null);
  const key = `${personId}|${start}|${end}`;
  useEffect(() => {
    let live = true;
    supabase
      .from('tasks')
      .select('*')
      .eq('assigned_to', personId)
      .gte('due_date', start)
      .lte('due_date', end)
      .order('due_date', { ascending: false })
      .order('start_time', { ascending: false })
      .then(({ data, error }) => {
        if (live) setTasks({ key, rows: (data as Task[] | null) ?? [], error: error ? `Could not load the tasks: ${error.message}` : '' });
      });
    return () => {
      live = false;
    };
  }, [personId, start, end, key]);
  const shown = tasks?.key === key ? tasks : null;
  const now = Date.now();
  return (
    <section aria-labelledby="person-tasks" className="overflow-hidden rounded-xl border border-slate-200 bg-white pt-5 shadow-sm">
      <h2 id="person-tasks" className="m-0 px-5 pb-3.5 text-lg font-extrabold text-ink">
        Tasks
      </h2>
      {shown?.error && (
        <p role="alert" className="m-0 px-5 pb-4 text-sm font-semibold text-critical-text">
          {shown.error}
        </p>
      )}
      <ul className="m-0 list-none border-t border-slate-200 p-0">
        {!shown && <li className="px-5 py-8 text-center text-sm text-slate-600">Loading…</li>}
        {shown && shown.rows.length === 0 && !shown.error && <li className="px-5 py-8 text-center text-sm text-slate-600">No tasks in {label}.</li>}
        {shown?.rows.map(t => (
          <li key={t.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-slate-100 px-5 py-3 text-[13px] text-slate-700 last:border-0">
            <span className="w-[110px] shrink-0 whitespace-nowrap tabular-nums">{t.due_date ? formatAdDate(t.due_date, system) : '—'}</span>
            <span className="w-[110px] shrink-0 whitespace-nowrap tabular-nums text-slate-600">{t.start_time && t.end_time ? `${hhmm(t.start_time)}–${hhmm(t.end_time)}` : ''}</span>
            <span className="min-w-0 flex-1 font-semibold text-ink">{t.title}</span>
            <span className="shrink-0 font-bold">{statusLabel(withTimeStatus(t, now))}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
