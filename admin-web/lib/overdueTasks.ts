'use client';

import { useEffect, useState } from 'react';
import { supabase, supabaseConfigured } from './supabase';
import { nepalTodayIso } from './shift';
import { daysBetween } from './taskSchedule';

/** A task still open after its day, for the Admin / HR bell. Only a task with no time can be: a timed one is completed by the clock. */
export type OverdueTask = { id: string; title: string; day: string; person: string; days: number };

async function readOverdue(): Promise<OverdueTask[] | null> {
  const today = nepalTodayIso();
  const { data, error } = await supabase.from('tasks').select('id, title, assigned_to, due_date').in('status', ['pending', 'in_progress']).is('start_time', null).lt('due_date', today).order('due_date', { ascending: true }).limit(200);
  if (error) return null;
  const rows = (data as { id: string; title: string; assigned_to: string; due_date: string }[] | null) ?? [];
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
