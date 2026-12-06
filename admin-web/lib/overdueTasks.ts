'use client';

import { useEffect, useState } from 'react';
import { supabase, supabaseConfigured } from './supabase';
import { nepalTodayIso } from './shift';
import { daysBetween } from './taskSchedule';

/** An overdue task, for the Admin / HR bell: one marked not done, or one with no time still open after its day (a timed one is completed by
 * the clock), or a task a supervisor checks that was not submitted by its day, or was sent back and is still not done after its day. */
export type OverdueTask = { id: string; title: string; day: string; person: string; days: number };

async function readOverdue(): Promise<OverdueTask[] | null> {
  const today = nepalTodayIso();
  const some = () => supabase.from('tasks').select('id, title, assigned_to, due_date').order('due_date', { ascending: true }).limit(200);
  const [open, missed, unsent, sentBack] = await Promise.all([
    some().in('status', ['pending', 'in_progress']).is('start_time', null).lt('due_date', today),
    some().eq('status', 'rejected').is('submitted_at', null),
    // The two for tasks a supervisor checks. A database without needs_signoff (20261206180000_task_signoff.sql not run yet) cannot answer
    // them, and then they are left out: the bell still lists the rest.
    some().eq('needs_signoff', true).in('status', ['pending', 'in_progress']).lt('due_date', today),
    some().eq('needs_signoff', true).eq('status', 'rejected').not('submitted_at', 'is', null).lt('due_date', today),
  ]);
  if (open.error || missed.error) return null;
  type Row = { id: string; title: string; assigned_to: string; due_date: string | null };
  const all = [open.data, missed.data, unsent.error ? null : unsent.data, sentBack.error ? null : sentBack.data].flatMap(d => (d as Row[] | null) ?? []);
  const rows = [...new Map(all.map(r => [r.id, r])).values()]
    .filter((r): r is Row & { due_date: string } => !!r.due_date)
    .sort((a, b) => a.due_date.localeCompare(b.due_date));
  if (rows.length === 0) return [];
  const staff = await supabase.from('employees').select('id, name').in('id', [...new Set(rows.map(r => r.assigned_to))]);
  const names = new Map(((staff.data as { id: string; name: string }[] | null) ?? []).map(e => [e.id, e.name]));
  return rows.map(r => ({ id: r.id, title: r.title, day: r.due_date, person: names.get(r.assigned_to) ?? 'Unknown', days: daysBetween(r.due_date, today) }));
}

/** The overdue tasks, longest overdue first. Read again when `refreshKey` changes (the bell passes the page) and every 5 minutes. */
export function useOverdueTasks(refreshKey: string): OverdueTask[] {
  const [tasks, setTasks] = useState<OverdueTask[]>([]);
  useEffect(() => {
    if (!supabaseConfigured) return;
    let live = true;
    const load = () => readOverdue().then(rows => live && rows && setTasks(rows));
    load();
    const timer = setInterval(load, 5 * 60 * 1000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [refreshKey]);
  return tasks;
}
