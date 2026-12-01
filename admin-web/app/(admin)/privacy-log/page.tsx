'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { usePageTitle } from '@/lib/pageTitle';
import { useCalendarSystem } from '@/lib/calendarSystem';
import { buildMonth, formatDateTime, monthDateRange, stepAnchor, todayAnchor } from '@/lib/calendar';
import { otherCalendarSpan, parseMonthParam } from '@/lib/kpi';
import { useMonthInUrl } from '@/lib/useMonthInUrl';
import { fetchAllChecked } from '@/lib/kpiLoad';
import { KIND_LABEL, VIEW_LOG_COLUMNS, VIEW_LOG_MIGRATION, nepalDayBounds, roleLabel, viewDetail, type ViewKind, type ViewLine } from '@/lib/privateViewLog';
import MonthStepper from '@/components/kpi/MonthStepper';
import { ENTRY_TH } from '@/components/kpi/EntryParts';

const CARD = 'min-w-0 rounded-xl border border-slate-200 bg-white shadow-sm';
const SELECT = 'h-11 rounded-xl border border-slate-300 bg-white px-3.5 pr-9 text-sm font-semibold text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent';
const NO_NAME = '__no_name__';

// Privacy log: every time someone was shown a colleague reviewer's name or a guest's phone or email, newest first, a month at a
// time. Written by the database (20261201220000_private_view_log.sql); only the admin reads it, and nobody can change it.
export default function PrivacyLogPage() {
  // useSearchParams needs a Suspense boundary, like the other pages that read the address.
  return (
    <Suspense fallback={null}>
      <PrivacyLog />
    </Suspense>
  );
}

function PrivacyLog() {
  usePageTitle('Privacy log');
  const params = useSearchParams();
  const { system } = useCalendarSystem();
  const [anchor, setAnchor] = useState(() => parseMonthParam(params.get('date')) ?? todayAnchor());
  const { start, end } = useMemo(() => monthDateRange(system, anchor), [system, anchor]);
  const label = useMemo(() => buildMonth(system, anchor).label, [system, anchor]);
  const otherSpan = useMemo(() => otherCalendarSpan(system, start, end), [system, start, end]);
  const isThisMonth = useMemo(() => monthDateRange(system, todayAnchor()).start === start, [system, start]);
  useMonthInUrl(start);

  const role = useRole();
  const isAdmin = role === 'admin';
  const log = useViewLog(start, end, isAdmin);
  const people = usePeople(isAdmin);

  const [kind, setKind] = useState<ViewKind | ''>('');
  const [viewer, setViewer] = useState('');
  const viewers = useMemo(
    () => [...new Set(log.lines.map(l => l.viewer_name ?? NO_NAME))].sort((a, b) => (a === NO_NAME ? 1 : b === NO_NAME ? -1 : a.localeCompare(b))),
    [log.lines]
  );
  const activeViewer = viewers.includes(viewer) ? viewer : '';
  const shown = log.lines.filter(l => (!kind || l.kind === kind) && (!activeViewer || (l.viewer_name ?? NO_NAME) === activeViewer));
  const filtered = !!(kind || activeViewer);
  const nameOf = (id: string) => people.get(id) ?? 'Removed person';

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <MonthStepper label={label} subtitle={otherSpan} onPrevious={() => setAnchor(a => stepAnchor(system, a, -1))} onNext={() => setAnchor(a => stepAnchor(system, a, 1))} />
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

      {role === null ? (
        <p className="m-0 text-sm text-slate-600">Loading…</p>
      ) : !isAdmin ? (
        <p role="alert" className="m-0 text-sm font-semibold text-ink">
          Only an admin can see the privacy log.
        </p>
      ) : (
        <>
          {log.error && (
            <p role="alert" className="m-0 rounded-xl border border-critical/30 bg-critical-bg px-4 py-3 text-sm font-semibold text-critical-text">
              {log.error}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <select aria-label="What was seen" value={kind} onChange={e => setKind(e.target.value as ViewKind | '')} className={SELECT}>
              <option value="">Everything</option>
              {(Object.keys(KIND_LABEL) as ViewKind[]).map(k => (
                <option key={k} value={k}>
                  {KIND_LABEL[k]}
                </option>
              ))}
            </select>
            <select aria-label="Who saw it" value={activeViewer} onChange={e => setViewer(e.target.value)} className={SELECT}>
              <option value="">Anyone</option>
              {viewers.map(v => (
                <option key={v} value={v}>
                  {v === NO_NAME ? 'No name on file' : v}
                </option>
              ))}
            </select>
          </div>

          <section aria-labelledby="privacy-log-list" className={`${CARD} overflow-hidden`}>
            <h2 id="privacy-log-list" className="m-0 px-5 py-4 text-lg font-extrabold text-ink">
              Views{log.loading ? '' : ` (${filtered ? `${shown.length} of ${log.lines.length}` : log.lines.length})`}
            </h2>
            {log.loading ? (
              <p className="m-0 px-5 pb-5 text-sm text-slate-600">Loading…</p>
            ) : shown.length === 0 ? (
              <div className="flex flex-wrap items-center gap-3 px-5 pb-5">
                <p className="m-0 text-sm text-slate-600">{log.error ? 'The log could not be read.' : filtered ? 'No views match.' : 'Nothing was viewed in this month.'}</p>
                {filtered && (
                  <button
                    type="button"
                    onClick={() => {
                      setKind('');
                      setViewer('');
                    }}
                    className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-slate-700 hover:bg-slate-50"
                  >
                    Show all
                  </button>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] border-collapse text-left">
                  <thead>
                    <tr className="border-y border-slate-200 bg-slate-50">
                      <th scope="col" className={ENTRY_TH}>When</th>
                      <th scope="col" className={ENTRY_TH}>Who</th>
                      <th scope="col" className={ENTRY_TH}>What</th>
                      <th scope="col" className={`${ENTRY_TH} pr-5`}>Details</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map(l => (
                      <tr key={l.id} className="border-b border-slate-100 align-top text-[13px] text-slate-700 last:border-0">
                        <td className="whitespace-nowrap py-3 pl-5 pr-3">{formatDateTime(l.viewed_at, system)}</td>
                        <th scope="row" className="px-3 py-3 font-normal">
                          <span className="block text-sm font-bold text-ink">{l.viewer_name ?? <span className="font-semibold italic text-slate-600">No name on file</span>}</span>
                          {roleLabel(l.viewer_role) && <span className="block text-xs text-slate-600">{roleLabel(l.viewer_role)}</span>}
                        </th>
                        <td className="whitespace-nowrap px-3 py-3">{KIND_LABEL[l.kind]}</td>
                        <td className="py-3 pl-3 pr-5 [overflow-wrap:anywhere]">{viewDetail(l, nameOf)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}

/** A month of the log, newest first. A database without the log says which file to run. */
function useViewLog(start: string, end: string, enabled: boolean) {
  const key = `${start}|${end}`;
  const [done, setDone] = useState<{ key: string; lines: ViewLine[]; error: string } | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const { from, to } = nepalDayBounds(start, end);
    fetchAllChecked<ViewLine>(
      (a, b) => supabase.from('private_view_log').select(VIEW_LOG_COLUMNS).gte('viewed_at', from).lt('viewed_at', to).order('viewed_at', { ascending: false }).order('id', { ascending: false }).range(a, b),
      'the privacy log',
      VIEW_LOG_MIGRATION
    ).then(({ rows, error }) => {
      if (live) setDone({ key: `${start}|${end}`, lines: rows, error });
    });
    return () => {
      live = false;
    };
  }, [start, end, enabled]);

  return done?.key === key ? { loading: false, lines: done.lines, error: done.error } : { loading: true, lines: [] as ViewLine[], error: '' };
}

/** The signed-in person's role ('admin', 'hr', …), or null while it is read. */
function useRole(): string | null {
  const [role, setRole] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    (async () => {
      const { data } = await supabase.auth.getUser();
      const me = data.user ? (await supabase.from('profiles').select('role').eq('id', data.user.id).single()).data : null;
      if (live) setRole((me as { role?: string } | null)?.role ?? '');
    })();
    return () => {
      live = false;
    };
  }, []);
  return role;
}

/** Everyone's name by their employee id, those who have left included. */
function usePeople(enabled: boolean): Map<string, string> {
  const [people, setPeople] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    supabase
      .from('employees')
      .select('id, name')
      .then(({ data }) => {
        if (live) setPeople(new Map(((data as { id: string; name: string }[] | null) ?? []).map(e => [e.id, e.name])));
      });
    return () => {
      live = false;
    };
  }, [enabled]);
  return people;
}
