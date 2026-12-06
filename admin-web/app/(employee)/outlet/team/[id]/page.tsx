'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { usePageTitle } from '@/lib/pageTitle';
import { useCalendarSystem } from '@/lib/calendarSystem';
import { buildMonth, formatAdDate, monthDateRange, stepAnchor, todayAnchor } from '@/lib/calendar';
import { otherCalendarSpan } from '@/lib/kpi';
import { useOutletTeam } from '@/lib/outlet';
import { useTeamToday } from '@/lib/teamToday';
import { monthShown, notShownText, useMonthFor } from '@/lib/useKpiMonths';
import { withTimeStatus } from '@/lib/taskSchedule';
import type { Task } from '@/lib/types';
import Avatar from '@/components/Avatar';
import MonthStepper from '@/components/kpi/MonthStepper';
import PublishedFigures from '@/components/kpi/PublishedFigures';
import OutletPage from '@/components/outlet/OutletParts';
import { STATUS_DOT, statusText, statusTitle } from '@/components/EmployeeListPanel';
import { statusLabel } from '@/components/tasks/taskStyles';

// One person at the outlet, for their manager: how their day stands, their published KPIs for the month, and their tasks. Look only.
export default function OutletPersonPage() {
  usePageTitle('Outlet');
  return (
    <OutletPage>
      <Person />
    </OutletPage>
  );
}

const hhmm = (t: string | null) => (t ? t.slice(0, 5) : '');

function Person() {
  const { id } = useParams<{ id: string }>();
  const { system } = useCalendarSystem();
  const { team, loaded } = useOutletTeam();
  const person = team.find(p => p.id === id);
  const { statusOf } = useTeamToday(team, true);
  const status = person ? statusOf(person.id) : null;

  const [anchor, setAnchor] = useState(() => todayAnchor());
  const { start, end } = useMemo(() => monthDateRange(system, anchor), [system, anchor]);
  const label = useMemo(() => buildMonth(system, anchor).label, [system, anchor]);
  const otherSpan = useMemo(() => otherCalendarSpan(system, start, end), [system, start, end]);
  const month = useMonthFor(person ? person.id : null, start, end);

  const [tasks, setTasks] = useState<{ key: string; rows: Task[]; error: string } | null>(null);
  const key = `${id}|${start}|${end}`;
  useEffect(() => {
    let live = true;
    supabase
      .from('tasks')
      .select('*')
      .eq('assigned_to', id)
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
  }, [id, start, end, key]);
  const shown = tasks?.key === key ? tasks : null;
  const now = Date.now();

  if (loaded && !person) {
    return (
      <p role="alert" className="m-0 rounded-xl border border-slate-200 bg-white px-5 py-6 text-sm font-semibold text-slate-700 shadow-sm">
        This person is not at your outlet.
      </p>
    );
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Link href="/outlet" className="inline-flex min-h-[44px] items-center text-sm font-extrabold text-teal-700 hover:text-teal-800">
          ‹ Team
        </Link>
        {person && (
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <Avatar name={person.name} photoUrl={person.profile_photo_url} className="h-11 w-11 text-sm" />
            <div className="min-w-0">
              <h2 className="m-0 truncate text-xl font-extrabold text-ink">{person.name}</h2>
              <div className="truncate text-[13px] text-slate-600">{[person.designation, person.department].filter(Boolean).join(' · ')}</div>
            </div>
            {status && (
              <span title={statusTitle(status)} className="ml-auto flex shrink-0 items-center gap-1.5 text-sm font-semibold tabular-nums text-slate-700">
                <span aria-hidden="true" className={`h-2 w-2 rounded-full ${STATUS_DOT[status.kind]}`} />
                {statusText(status)}
              </span>
            )}
          </div>
        )}
      </div>

      <MonthStepper label={label} subtitle={otherSpan} onPrevious={() => setAnchor(a => stepAnchor(system, a, -1))} onNext={() => setAnchor(a => stepAnchor(system, a, 1))} />

      {month.error && (
        <p role="alert" className="m-0 rounded-xl border border-critical/30 bg-critical-bg px-4 py-3 text-sm font-semibold text-critical-text">
          {month.error}
        </p>
      )}
      {month.loaded && month.state === 'published' && <PublishedFigures figures={month.figures} mine={false} />}
      {month.loaded && !monthShown(month) && !month.error && (
        <p role="status" className="m-0 rounded-xl border border-slate-200 bg-white px-5 py-6 text-sm font-semibold text-slate-700 shadow-sm">
          {notShownText(month, label, system)}
        </p>
      )}
      {!month.loaded && <p className="m-0 text-sm text-slate-600">Loading…</p>}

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
    </>
  );
}
