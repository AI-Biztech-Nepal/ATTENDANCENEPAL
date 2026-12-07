// Ported from admin-web/lib/taskKpi.ts — keep the two in step (see mobile-app/README.md, "Shared logic").
// When a task is due, for Task reports (lib/taskReport.ts). Tasks no longer feed any KPI: services performed and hour utilisation
// come from the Service log (lib/serviceLog.ts).

import { slotEndMs } from './taskClock';

/** Its time has come: expected to be done by now. Its day has gone by, or it is today and its slot is over; a task with no slot is due from the day after. */
export function taskDue(t: { due_date: string | null; start_time?: string | null; end_time?: string | null }, nowMs: number, today: string): boolean {
  if (!t.due_date) return false;
  if (t.due_date < today) return true;
  if (t.due_date > today) return false;
  const end = slotEndMs({ due_date: t.due_date, start_time: t.start_time, end_time: t.end_time });
  return end !== null && nowMs >= end;
}
