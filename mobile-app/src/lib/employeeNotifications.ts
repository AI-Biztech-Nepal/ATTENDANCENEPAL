// Ported from admin-web/lib/employeeNotifications.ts — keep the two in step.
import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { supabase } from './supabase';
import { formatAdDate, type CalendarSystem } from './calendar';
import { SEPARATION_TYPES } from './employeeSeparation';
import { formatSlot, timeToHour, weekdayName } from './taskClock';

/** One row of employee_notifications (20261104180000_employee_notifications.sql). The database stores what
 * changed, not a sentence — the words and the dates (AD or BS) are made here, for each person's own calendar. */
export type NotificationChange = { k: string; v?: string | number | null };

/** What a task notice carries: the task's title, day and time (20261124180000_task_notifications.sql). */
export type TaskNoticePayload = {
  title?: string;
  due_date?: string | null;
  start_time?: string | null;
  end_time?: string | null;
  /** A reminder (20261203160000_task_reminders.sql), sent as a 'task_changed' notice so an older app still understands it. */
  event?: 'rework' | 'due_soon' | 'overdue' | 'verified' | 'sent_back';
  /** Why it was sent back (for rework, or by the supervisor who checks it). */
  reason?: string | null;
};

/** What a complaint notice carries (20261206200000_outlet_manager.sql): the outlet, what happened and the day it was received. */
export type ComplaintNoticePayload = { branch?: string | null; description?: string | null; received_on?: string | null };

const REMINDER = { rework: 'Rework needed', due_soon: 'Due soon', overdue: 'Overdue', verified: 'Verified', sent_back: 'Sent back' };

export type EmployeeNotification = {
  id: string;
  kind: 'exit_started' | 'exit_updated' | 'task_assigned' | 'task_changed' | 'complaint_received';
  payload: ({ changes?: NotificationChange[] } & TaskNoticePayload & ComplaintNoticePayload) | null;
  created_at: string;
  read_at: string | null;
};

const ASSET_LABEL: Record<string, string> = {
  uniform_id: 'Your uniform / ID card',
  asset_keys: 'Keys',
  asset_equipment: 'Equipment',
  asset_device: 'Your device',
  asset_other: 'Other company assets',
};

/** One change as a sentence, or '' for a key this version doesn't know (so a newer database never breaks an older app). */
export function describeChange(c: NotificationChange, system: CalendarSystem): string {
  const v = c.v;
  switch (c.k) {
    case 'separation_type': {
      const label = SEPARATION_TYPES.find(t => t.value === v)?.label ?? String(v ?? '');
      return label ? `Your exit is recorded as a ${label.toLowerCase()}` : '';
    }
    case 'last_working_on':
      return v ? `Your last working day is ${formatAdDate(String(v), system)}` : '';
    case 'notice_required_days': {
      const n = Number(v);
      return Number.isFinite(n) ? `Your notice period is ${n} day${n === 1 ? '' : 's'}` : '';
    }
    case 'exit_interview':
      return v === 'completed' ? 'Your exit interview is marked completed' : 'Your exit interview is pending again';
    case 'clearance':
      return v === 'cleared' ? 'Your department clearance is done' : v === 'in_progress' ? 'Your department clearance is in progress' : 'Your department clearance is pending again';
    case 'uniform_id':
    case 'asset_keys':
    case 'asset_equipment':
    case 'asset_device':
    case 'asset_other': {
      const what = ASSET_LABEL[c.k];
      return v === 'returned' ? `${what} marked as returned` : v === 'not_applicable' ? `${what} marked not applicable` : `${what} set back to pending`;
    }
    case 'experience_letter':
      return v === 'issued' ? 'Your experience letter has been issued' : 'Your experience letter is pending again';
    case 'settlement':
      return v === 'processed' ? 'Your final settlement is being processed' : v === 'completed' ? 'Your final settlement is completed' : 'Your final settlement is pending';
    case 'amounts':
      return 'Your settlement figures were updated';
    default:
      return '';
  }
}

export const isTaskNotice = (n: Pick<EmployeeNotification, 'kind'>) => n.kind === 'task_assigned' || n.kind === 'task_changed';

export const isComplaintNotice = (n: Pick<EmployeeNotification, 'kind'>) => n.kind === 'complaint_received';

export function notificationTitle(n: Pick<EmployeeNotification, 'kind' | 'payload'>): string {
  if (isComplaintNotice(n)) return n.payload?.branch ? `New complaint at ${n.payload.branch}` : 'New complaint at your outlet';
  const task = n.payload?.title?.trim() || 'a task';
  if (isTaskNotice(n) && n.payload?.event && REMINDER[n.payload.event]) return `${REMINDER[n.payload.event]}: ${task}`;
  if (n.kind === 'task_assigned') return `New task: ${task}`;
  if (n.kind === 'task_changed') return `Task moved: ${task}`;
  return n.kind === 'exit_started' ? 'HR started your exit process' : 'HR updated your exit';
}

/** "Tue 24 Nov 2026 · 2:00–3:00 PM", or what is missing ("No time set yet"). */
export function taskWhen(p: TaskNoticePayload | null | undefined, system: CalendarSystem): string {
  const day = p?.due_date ? `${weekdayName(p.due_date)} ${formatAdDate(p.due_date, system)}` : 'No day set yet';
  const start = timeToHour(p?.start_time);
  const end = timeToHour(p?.end_time);
  const time = start !== null && end !== null && end > start ? formatSlot({ start, end }) : 'no time set yet';
  return `${day} · ${time}`;
}

/** "5 min ago" / "yesterday" (same as admin-web/lib/pendingApprovals.ts). */
export function timeAgo(iso: string): string {
  const minutes = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}

/** The lines under a notification's title. */
export function notificationLines(n: Pick<EmployeeNotification, 'kind' | 'payload'>, system: CalendarSystem): string[] {
  if (isComplaintNotice(n)) return [n.payload?.description?.trim() || '', n.payload?.received_on ? `Received ${formatAdDate(n.payload.received_on, system)}` : ''].filter(Boolean);
  if (isTaskNotice(n)) return [taskWhen(n.payload, system), ...((n.payload?.event === 'rework' || n.payload?.event === 'sent_back') && n.payload.reason ? [n.payload.reason] : [])];
  if (n.kind === 'exit_started') return ['Open your Exit tab to see the steps.'];
  return (n.payload?.changes ?? []).map(c => describeChange(c, system)).filter(Boolean);
}

/** The signed-in employee's notifications, newest first. Reloaded when `refreshKey` changes (the header passes the
 * screen, so moving around the app picks up anything new), when the app comes back to the foreground, and every 5 minutes.
 * Until the notifications migration has been run the query fails and the list is simply empty. */
export function useMyNotifications(refreshKey: string) {
  const [items, setItems] = useState<EmployeeNotification[]>([]);

  useEffect(() => {
    let active = true;
    const load = () => {
      Promise.resolve(
        supabase.from('employee_notifications').select('id, kind, payload, created_at, read_at').order('created_at', { ascending: false }).limit(30)
      ).then(({ data, error }) => {
        if (active && !error) setItems((data ?? []) as EmployeeNotification[]);
      });
    };
    load();
    const timer = setInterval(load, 5 * 60 * 1000);
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') load();
    });
    return () => {
      active = false;
      clearInterval(timer);
      sub.remove();
    };
  }, [refreshKey]);

  /** Marks everything read — on screen at once, and in the database. */
  const markAllRead = useCallback(async () => {
    const now = new Date().toISOString();
    setItems(list => list.map(n => (n.read_at ? n : { ...n, read_at: now })));
    await supabase.rpc('mark_my_notifications_read');
  }, []);

  return { items, unread: items.filter(n => !n.read_at).length, markAllRead };
}
