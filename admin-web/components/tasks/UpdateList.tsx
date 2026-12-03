'use client';

import { formatDateTime } from '@/lib/calendar';
import { useCalendarSystem } from '@/lib/calendarSystem';
import type { TaskUpdate } from '@/lib/types';

/** The database file that creates the table, and the longest note it takes. */
export const UPDATES_FILE = '20261203100000_task_updates.sql';
export const UPDATE_MAX = 500;

/** Progress updates on a task, in the order given. `nameOf` names the writer where that is not obvious. */
export default function UpdateList({ updates, nameOf }: { updates: TaskUpdate[]; nameOf?: (employeeId: string) => string | null }) {
  const { system } = useCalendarSystem();
  return (
    <ul className="m-0 grid list-none gap-2 p-0">
      {updates.map(u => {
        const who = nameOf?.(u.employee_id);
        return (
          <li key={u.id} className="rounded-lg bg-slate-50 px-3 py-2">
            <p className="whitespace-pre-line break-words text-[13px] leading-relaxed text-slate-700">{u.note}</p>
            <p className="mt-0.5 text-xs tabular-nums text-slate-600">
              {who ? `${who} · ` : ''}
              {formatDateTime(u.created_at, system)}
            </p>
          </li>
        );
      })}
    </ul>
  );
}
