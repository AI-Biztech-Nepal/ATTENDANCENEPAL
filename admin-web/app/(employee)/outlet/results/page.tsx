'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { supabase } from '@/lib/supabase';
import { usePageTitle } from '@/lib/pageTitle';
import { useCalendarSystem } from '@/lib/calendarSystem';
import { buildMonth, monthDateRange, stepAnchor, todayAnchor } from '@/lib/calendar';
import { otherCalendarSpan } from '@/lib/kpi';
import { useOutletTeam } from '@/lib/outlet';
import { teamAttendance, type TeamFigures } from '@/lib/outletResults';
import { useMyEmployeeId } from '@/lib/useMyKpi';
import { notShownText, useMonthFor } from '@/lib/useKpiMonths';
import MonthStepper from '@/components/kpi/MonthStepper';
import PublishedFigures from '@/components/kpi/PublishedFigures';
import OutletPage from '@/components/outlet/OutletParts';

// How the outlet did in a month, for its manager. Published months only: the figures the company published for the manager's own
// role (the outlet's audit, complaints, training), the team's attendance averaged from what was published for each person, and
// each person's attendance with a way into their page.
export default function OutletResultsPage() {
  usePageTitle('Outlet');
  return (
    <OutletPage>
      <Results />
    </OutletPage>
  );
}

function Results() {
  const { system } = useCalendarSystem();
  const [anchor, setAnchor] = useState(() => todayAnchor());
  const { start, end } = useMemo(() => monthDateRange(system, anchor), [system, anchor]);
  const label = useMemo(() => buildMonth(system, anchor).label, [system, anchor]);
  const otherSpan = useMemo(() => otherCalendarSpan(system, start, end), [system, start, end]);

  const { team } = useOutletTeam();
  const me = useMyEmployeeId();
  // Whether the month is published is the company's, so the manager's own month says it.
  const month = useMonthFor(me ?? null, start, end);
  const published = month.loaded && month.state === 'published';

  const key = `${start}|${end}`;
  const [read, setRead] = useState<{ key: string; rows: TeamFigures[]; error: string } | null>(null);
  useEffect(() => {
    if (!published) return;
    let live = true;
    supabase.rpc('outlet_month_figures', { p_start: start, p_end: end }).then(({ data, error }) => {
      if (live) setRead({ key, rows: (data as TeamFigures[] | null) ?? [], error: error ? `Could not load the results: ${error.message}` : '' });
    });
    return () => {
      live = false;
    };
  }, [published, start, end, key]);
  const rows = published && read?.key === key ? read : null;

  const average = useMemo(() => (rows ? teamAttendance(rows.rows) : null), [rows]);
  // The manager's own attendance is theirs, in the list below; what is left of their month is the outlet's.
  const outletFigures = useMemo(() => [...(average ? [average] : []), ...(month.figures ?? []).filter(f => f.kpi !== 'attendance')], [average, month.figures]);
  const byPerson = useMemo(() => new Map((rows?.rows ?? []).map(r => [r.employee_id, r.figures])), [rows]);
  const people = team.filter(p => p.status === 'active');

  return (
    <>
      <MonthStepper label={label} subtitle={otherSpan} onPrevious={() => setAnchor(a => stepAnchor(system, a, -1))} onNext={() => setAnchor(a => stepAnchor(system, a, 1))} />

      {(month.error || rows?.error) && (
        <p role="alert" className="m-0 rounded-xl border border-critical/30 bg-critical-bg px-4 py-3 text-sm font-semibold text-critical-text">
          {month.error || rows?.error}
        </p>
      )}
      {!month.loaded && <p className="m-0 text-sm text-slate-600">Loading…</p>}
      {month.loaded && !published && !month.error && (
        <p role="status" className="m-0 rounded-xl border border-slate-200 bg-white px-5 py-6 text-sm font-semibold text-slate-700 shadow-sm">
          {notShownText(month, label, system)}
        </p>
      )}

      {rows && (
        <>
          <section aria-label="Outlet results" className="flex flex-col gap-3">
            <h2 className="m-0 text-lg font-extrabold text-ink">Outlet</h2>
            {outletFigures.length ? (
              <PublishedFigures figures={outletFigures} mine={false} />
            ) : (
              <p className="m-0 rounded-xl border border-slate-200 bg-white px-5 py-6 text-sm font-semibold text-slate-700">No outlet figures were published for this month.</p>
            )}
          </section>

          <section aria-labelledby="team-attendance" className="overflow-hidden rounded-xl border border-slate-200 bg-white pt-5 shadow-sm">
            <h2 id="team-attendance" className="m-0 px-5 pb-3.5 text-lg font-extrabold text-ink">
              Attendance by person
            </h2>
            <ul className="m-0 list-none border-t border-slate-200 p-0">
              {people.map(p => {
                const figures = byPerson.get(p.id);
                const own = figures?.find(f => f.kpi === 'attendance');
                return (
                  <li key={p.id} className="border-b border-slate-100 last:border-0">
                    <Link href={`/outlet/team/${p.id}`} className="flex min-h-[48px] items-center gap-3 px-5 py-2 text-sm hover:bg-slate-50">
                      <span className="min-w-0 flex-1 truncate font-semibold text-ink">{p.name}</span>
                      <span className="shrink-0 font-bold tabular-nums text-slate-700">{own ? own.shown : 'Not in this month'}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        </>
      )}
    </>
  );
}
