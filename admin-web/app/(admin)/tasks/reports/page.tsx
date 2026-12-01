'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { usePageTitle } from '@/lib/pageTitle';
import { useCalendarSystem } from '@/lib/calendarSystem';
import { buildMonth, formatAdDate, monthDateRange, stepAnchor, todayAnchor } from '@/lib/calendar';
import { otherCalendarSpan, parseMonthParam } from '@/lib/kpi';
import { nepalTodayIso } from '@/lib/shift';
import { fetchAllChecked, loadProblem } from '@/lib/kpiLoad';
import { useMonthInUrl } from '@/lib/useMonthInUrl';
import { REPORT_COLUMNS, onTimePct, overdueTasks, teamReport, type ReportTask, type TeamLine } from '@/lib/taskReport';
import type { Employee } from '@/lib/types';
import MonthStepper from '@/components/kpi/MonthStepper';
import { ENTRY_TH } from '@/components/kpi/EntryParts';

const CARD = 'min-w-0 rounded-xl border border-slate-200 bg-white shadow-sm';
const TD = 'px-3 py-3 text-right tabular-nums';
type Person = Pick<Employee, 'id' | 'name' | 'department'>;

// Tasks > Task reports: each team's tasks in a month by status, with on-time completion, and the month's overdue tasks. A team is a
// department. There is no per-person score: the counts are a team's, and the overdue list is the work still to do. Admin and HR.
export default function TaskReportsPage() {
  // useSearchParams needs a Suspense boundary, like the other pages that read the address.
  return (
    <Suspense fallback={null}>
      <TaskReports />
    </Suspense>
  );
}

function TaskReports() {
  usePageTitle('Task reports');
  const params = useSearchParams();
  const { system } = useCalendarSystem();
  const [anchor, setAnchor] = useState(() => parseMonthParam(params.get('date')) ?? todayAnchor());
  const { start, end } = useMemo(() => monthDateRange(system, anchor), [system, anchor]);
  const label = useMemo(() => buildMonth(system, anchor).label, [system, anchor]);
  const otherSpan = useMemo(() => otherCalendarSpan(system, start, end), [system, start, end]);
  const isThisMonth = useMemo(() => monthDateRange(system, todayAnchor()).start === start, [system, start]);
  useMonthInUrl(start);

  const data = useMonthTasks(start, end);
  const report = useMemo(() => (data.ready ? teamReport(data.tasks, data.people, start, end, data.now, data.today) : null), [data, start, end]);
  const overdue = useMemo(() => (data.ready ? overdueTasks(data.tasks, data.people, start, end, data.now, data.today) : []), [data, start, end]);
  const soFar = data.ready && start <= data.today && data.today <= end;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <Link href="/tasks" className="inline-flex min-h-[44px] items-center text-sm font-extrabold text-teal-700 hover:text-teal-800">
          ‹ Tasks
        </Link>
        <MonthStepper
          label={label}
          subtitle={[otherSpan, soFar ? 'month so far' : ''].filter(Boolean).join(' · ')}
          onPrevious={() => setAnchor(a => stepAnchor(system, a, -1))}
          onNext={() => setAnchor(a => stepAnchor(system, a, 1))}
        />
        {!isThisMonth && (
          <button
            type="button"
            onClick={() => setAnchor(todayAnchor())}
            className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-slate-700 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          >
            This month
          </button>
        )}
      </div>

      {data.error && (
        <p role="alert" className="m-0 rounded-xl border border-critical/30 bg-critical-bg px-4 py-3 text-sm font-semibold text-critical-text">
          {data.error}
        </p>
      )}

      <section aria-labelledby="report-teams" className={`${CARD} overflow-hidden`}>
        <h2 id="report-teams" className="m-0 px-5 py-4 text-lg font-extrabold text-ink">
          By team
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] border-collapse text-left">
            <thead>
              <tr className="border-y border-slate-200 bg-slate-50">
                <th scope="col" className={ENTRY_TH}>Team</th>
                {['Tasks', 'Completed', 'Pending', 'In progress', 'Overdue', 'Submitted', 'Rejected', 'On-time completion'].map(h => (
                  <th key={h} scope="col" className={`${ENTRY_TH} text-right last:pr-5`}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {!report || report.teams.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-5 py-10 text-center text-sm text-slate-600">
                    {!data.ready ? 'Loading…' : data.error ? 'The tasks could not be read.' : 'No tasks in this month.'}
                  </td>
                </tr>
              ) : (
                report.teams.map(l => <TeamRow key={l.team} line={l} />)
              )}
            </tbody>
            {report && report.teams.length > 1 && (
              <tfoot>
                <TeamRow line={report.all} total />
              </tfoot>
            )}
          </table>
        </div>
      </section>

      <section aria-labelledby="report-overdue" className={`${CARD} overflow-hidden`}>
        <h2 id="report-overdue" className="m-0 px-5 py-4 text-lg font-extrabold text-ink">
          Overdue tasks{data.ready && overdue.length > 0 ? ` (${overdue.length})` : ''}
        </h2>
        {!data.ready ? (
          <p className="m-0 px-5 pb-5 text-sm text-slate-600">Loading…</p>
        ) : overdue.length === 0 ? (
          <p className="m-0 px-5 pb-5 text-sm text-slate-600">{data.error ? 'The tasks could not be read.' : 'Nothing is overdue.'}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse text-left">
              <thead>
                <tr className="border-y border-slate-200 bg-slate-50">
                  <th scope="col" className={ENTRY_TH}>Task</th>
                  <th scope="col" className={ENTRY_TH}>Employee</th>
                  <th scope="col" className={ENTRY_TH}>Team</th>
                  <th scope="col" className={ENTRY_TH}>Day</th>
                  <th scope="col" className={`${ENTRY_TH} pr-5 text-right`}>Overdue by</th>
                </tr>
              </thead>
              <tbody>
                {/* Only a task with no time slot can be overdue (one with a slot is completed when it ends), so there is no time to show. */}
                {overdue.map(o => (
                  <tr key={o.task.id} className="border-b border-slate-100 align-top text-[13px] text-slate-700 last:border-0">
                    <th scope="row" className="py-3 pl-5 pr-3 font-normal">
                      <Link href={`/tasks?date=${o.task.due_date}&task=${o.task.id}`} className="text-sm font-extrabold text-ink hover:text-teal-700 hover:underline">
                        {o.task.title.trim() || 'Untitled task'}
                      </Link>
                    </th>
                    <td className="px-3 py-3">{o.person}</td>
                    <td className="px-3 py-3">{o.team}</td>
                    <td className="px-3 py-3">{formatAdDate(o.task.due_date, system)}</td>
                    <td className="py-3 pl-3 pr-5 text-right font-bold text-critical-text">
                      {o.days} {o.days === 1 ? 'day' : 'days'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function TeamRow({ line: l, total = false }: { line: TeamLine; total?: boolean }) {
  const pct = onTimePct(l);
  return (
    <tr className={`align-top text-[13px] text-slate-700 ${total ? 'border-t-2 border-slate-200 bg-slate-50 font-extrabold text-ink' : 'border-b border-slate-100 last:border-0'}`}>
      <th scope="row" className={`py-3 pl-5 pr-3 text-sm ${total ? 'font-extrabold' : 'font-bold'} text-ink`}>
        {l.team}
      </th>
      <td className={TD}>{l.total}</td>
      <td className={TD}>
        {l.completed}
        {l.late > 0 && <span className="block text-xs font-semibold text-warning-text">{l.late} late</span>}
      </td>
      <td className={TD}>{l.pending}</td>
      <td className={TD}>{l.running}</td>
      <td className={`${TD} ${l.overdue > 0 ? 'font-bold text-critical-text' : ''}`}>{l.overdue}</td>
      <td className={TD}>{l.submitted}</td>
      <td className={TD}>{l.rejected}</td>
      <td className={`${TD} pr-5`}>
        {pct == null ? (
          <span aria-label="Nothing due yet">–</span>
        ) : (
          <>
            <span className="font-extrabold text-ink">{pct}%</span>
            <span className="block text-xs font-semibold text-slate-600">
              {l.onTime} of {l.due}
            </span>
          </>
        )}
      </td>
    </tr>
  );
}

/** The month's tasks and everyone they may belong to (those who have left included), read with the clock at that moment. */
function useMonthTasks(start: string, end: string) {
  const key = `${start}|${end}`;
  const [done, setDone] = useState<{ key: string; tasks: ReportTask[]; people: Person[]; now: number; today: string; error: string } | null>(null);

  useEffect(() => {
    let live = true;
    (async () => {
      const [tasks, staff] = await Promise.all([
        fetchAllChecked<ReportTask>((a, b) => supabase.from('tasks').select(REPORT_COLUMNS).gte('due_date', start).lte('due_date', end).order('due_date').order('id').range(a, b), 'the tasks'),
        supabase.from('employees').select('id, name, department'),
      ]);
      if (!live) return;
      setDone({
        key: `${start}|${end}`,
        tasks: tasks.rows,
        people: (staff.data as Person[] | null) ?? [],
        now: Date.now(),
        today: nepalTodayIso(),
        error: tasks.error || (staff.error ? loadProblem('the list of employees', staff.error) : ''),
      });
    })();
    return () => {
      live = false;
    };
  }, [start, end]);

  const ready = done?.key === key;
  return ready
    ? { ready: true, tasks: done.tasks, people: done.people, now: done.now, today: done.today, error: done.error }
    : { ready: false, tasks: [] as ReportTask[], people: [] as Person[], now: 0, today: '', error: '' };
}
