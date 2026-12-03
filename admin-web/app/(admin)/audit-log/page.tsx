'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { usePageTitle } from '@/lib/pageTitle';
import { useCalendarSystem } from '@/lib/calendarSystem';
import { buildMonth, formatDateTime, monthDateRange, stepAnchor, todayAnchor } from '@/lib/calendar';
import { otherCalendarSpan, parseMonthParam } from '@/lib/kpi';
import { useMonthInUrl } from '@/lib/useMonthInUrl';
import { fetchAllChecked, loadProblem } from '@/lib/kpiLoad';
import { nepalDayBounds } from '@/lib/privateViewLog';
import {
  ACTION_LABEL, AREA_LABEL, AUDIT_COLUMNS, AUDIT_MIGRATION, actorName, actorNote, areaOf, changeSentence, fieldLabel, olderThan, searchFilter, tablesIn, valueText,
  type Area, type ChangeAction, type ChangeLine, type Words,
} from '@/lib/changeLog';
import MonthStepper from '@/components/kpi/MonthStepper';
import ReportDialog from '@/components/kpi/ReportDialog';
import { ENTRY_TH } from '@/components/kpi/EntryParts';

const CARD = 'min-w-0 rounded-xl border border-slate-200 bg-white shadow-sm';
const SELECT = 'h-11 rounded-xl border border-slate-300 bg-white px-3.5 pr-9 text-sm font-semibold text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent';
const BUTTON = 'min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-slate-700 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50';
const PAGE = 100;

type Who = '' | 'people' | 'system';
type Filters = { area: Area | ''; action: ChangeAction | ''; who: Who; search: string };
const NO_FILTERS: Filters = { area: '', action: '', who: '', search: '' };

// Audit log: every record added, changed or removed, and every sign-in, newest first, a month at a time. Written by the database
// (20261201230000_audit_log.sql, 20261201240000_audit_sign_ins.sql); only the admin reads it, and nobody can change it.
export default function AuditLogPage() {
  // useSearchParams needs a Suspense boundary, like the other pages that read the address.
  return (
    <Suspense fallback={null}>
      <AuditLog />
    </Suspense>
  );
}

function AuditLog() {
  usePageTitle('Audit log');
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
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [typed, setTyped] = useState('');
  // The database is searched once the typing pauses.
  useEffect(() => {
    const timer = setTimeout(() => setFilters(f => (f.search === typed.trim() ? f : { ...f, search: typed.trim() })), 350);
    return () => clearTimeout(timer);
  }, [typed]);

  const log = useAuditLines(start, end, filters, isAdmin);
  const { names, employees } = useNames(isAdmin);
  const words: Words = { names, system };
  const [opened, setOpened] = useState<ChangeLine | null>(null);
  const filtered = !!(filters.area || filters.action || filters.who || filters.search);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <MonthStepper label={label} subtitle={otherSpan} onPrevious={() => setAnchor(a => stepAnchor(system, a, -1))} onNext={() => setAnchor(a => stepAnchor(system, a, 1))} />
        {!isThisMonth && (
          <button type="button" onClick={() => setAnchor(todayAnchor())} className={BUTTON}>
            This month
          </button>
        )}
      </div>

      {role === null ? (
        <p className="m-0 text-sm text-slate-600">Loading…</p>
      ) : !isAdmin ? (
        <p role="alert" className="m-0 text-sm font-semibold text-ink">
          Only an admin can see the audit log.
        </p>
      ) : (
        <>
          {log.error && (
            <p role="alert" className="m-0 rounded-xl border border-critical/30 bg-critical-bg px-4 py-3 text-sm font-semibold text-critical-text">
              {log.error}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <select aria-label="Part of the app" value={filters.area} onChange={e => setFilters(f => ({ ...f, area: e.target.value as Area | '' }))} className={SELECT}>
              <option value="">Everything</option>
              {(Object.keys(AREA_LABEL) as Area[]).map(a => (
                <option key={a} value={a}>
                  {AREA_LABEL[a]}
                </option>
              ))}
            </select>
            <select aria-label="Kind" value={filters.action} onChange={e => setFilters(f => ({ ...f, action: e.target.value as ChangeAction | '' }))} className={SELECT}>
              <option value="">Any kind</option>
              {(Object.keys(ACTION_LABEL) as ChangeAction[]).map(a => (
                <option key={a} value={a}>
                  {ACTION_LABEL[a]}
                </option>
              ))}
            </select>
            <select aria-label="Who" value={filters.who} onChange={e => setFilters(f => ({ ...f, who: e.target.value as Who }))} className={SELECT}>
              <option value="">Anyone</option>
              <option value="people">People</option>
              <option value="system">System and devices</option>
            </select>
            <input type="search" aria-label="Search by name" placeholder="Search by name" value={typed} onChange={e => setTyped(e.target.value)} className={`${SELECT} w-full pr-3.5 font-normal sm:w-64`} />
          </div>

          <section aria-labelledby="audit-log-list" className={`${CARD} overflow-hidden`}>
            <h2 id="audit-log-list" className="m-0 px-5 py-4 text-lg font-extrabold text-ink">
              Entries{log.loading || log.total === null ? '' : ` (${log.total})`}
            </h2>
            {log.loading ? (
              <p className="m-0 px-5 pb-5 text-sm text-slate-600">Loading…</p>
            ) : log.lines.length === 0 ? (
              <div className="flex flex-wrap items-center gap-3 px-5 pb-5">
                <p className="m-0 text-sm text-slate-600">{log.error ? 'The log could not be read.' : filtered ? 'Nothing matches.' : 'Nothing in this month.'}</p>
                {filtered && (
                  <button
                    type="button"
                    onClick={() => {
                      setTyped('');
                      setFilters(NO_FILTERS);
                    }}
                    className={BUTTON}
                  >
                    Show all
                  </button>
                )}
              </div>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px] border-collapse text-left">
                    <thead>
                      <tr className="border-y border-slate-200 bg-slate-50">
                        <th scope="col" className={ENTRY_TH}>When</th>
                        <th scope="col" className={ENTRY_TH}>Who</th>
                        <th scope="col" className={`${ENTRY_TH} pr-5`}>What happened</th>
                      </tr>
                    </thead>
                    <tbody>
                      {log.lines.map(l => (
                        <tr key={l.id} className="border-b border-slate-100 align-top text-[13px] text-slate-700 last:border-0">
                          <td className="whitespace-nowrap py-3 pl-5 pr-3">{formatDateTime(l.at, system)}</td>
                          <th scope="row" className="px-3 py-3 font-normal">
                            <span className="block text-sm font-bold text-ink">{actorName(l)}</span>
                            {actorNote(l) && <span className="block text-xs text-slate-600">{actorNote(l)}</span>}
                          </th>
                          <td className="py-3 pl-3 pr-5">
                            <button
                              type="button"
                              onClick={() => setOpened(l)}
                              className="text-left text-[13px] text-slate-700 underline decoration-slate-300 underline-offset-2 [overflow-wrap:anywhere] hover:text-teal-700 hover:decoration-teal-700"
                            >
                              {changeSentence(l, words)}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {log.more && (
                  <div className="border-t border-slate-200 px-5 py-3">
                    <button type="button" onClick={log.showOlder} disabled={log.loadingMore} className={BUTTON}>
                      {log.loadingMore ? 'Loading…' : 'Show older'}
                    </button>
                  </div>
                )}
              </>
            )}
          </section>
        </>
      )}

      {opened && <ChangeDialog line={opened} words={words} hasRecord={!!opened.employee_id && employees.has(opened.employee_id)} onClose={() => setOpened(null)} />}
    </div>
  );
}

/** One line of the log, opened: every field it covers, with the value before and after. */
function ChangeDialog({ line, words, hasRecord, onClose }: { line: ChangeLine; words: Words; hasRecord: boolean; onClose: () => void }) {
  const columns = Object.keys(line.changes);
  const both = line.action === 'update';
  const side = line.action === 'delete' ? 'from' : 'to';
  const TH = 'px-3 py-2.5 text-left text-xs font-extrabold uppercase tracking-wider text-slate-600 first:pl-0';
  const TD = 'px-3 py-2.5 align-top [overflow-wrap:anywhere] first:pl-0';

  return (
    <ReportDialog eyebrow={areaOf(line.table_name)} title={actorName(line)} subtitle={[actorNote(line), formatDateTime(line.at, words.system)].filter(Boolean).join(' · ')} onClose={onClose} closeLabel="Close">
      <div className="flex flex-col gap-4">
        <p className="m-0 text-[15px] font-bold text-ink [overflow-wrap:anywhere]">{changeSentence(line, words)}</p>
        {columns.length > 0 && (
          <table aria-label="The fields" className="w-full border-collapse text-[13px] text-slate-700">
            <thead>
              <tr className="border-b border-slate-200">
                <th scope="col" className={TH}>Field</th>
                {both ? (
                  <>
                    <th scope="col" className={TH}>Before</th>
                    <th scope="col" className={TH}>After</th>
                  </>
                ) : (
                  <th scope="col" className={TH}>{line.action === 'delete' ? 'Was' : 'Value'}</th>
                )}
              </tr>
            </thead>
            <tbody>
              {columns.map(c => (
                <tr key={c} className="border-b border-slate-100 last:border-0">
                  <th scope="row" className={`${TD} text-left font-bold text-ink`}>{fieldLabel(c)}</th>
                  {both && <td className={TD}>{valueText(line.table_name, c, line.changes[c].from, words)}</td>}
                  <td className={TD}>{valueText(line.table_name, c, line.changes[c][both ? 'to' : side], words)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {hasRecord && (
          <div>
            <Link href={`/employees/${line.employee_id}`} className="inline-flex min-h-[44px] items-center rounded-[10px] border border-teal-700 bg-white px-4 text-sm font-extrabold text-teal-700 hover:bg-teal-50">
              Open {line.employee_name ?? 'the employee'}&apos;s record
            </Link>
          </div>
        )}
      </div>
    </ReportDialog>
  );
}

/** A month of the log, newest first, a page at a time, filtered by the database. */
function useAuditLines(start: string, end: string, filters: Filters, enabled: boolean) {
  const { area, action, who, search } = filters;
  const key = [start, end, area, action, who, search].join('|');
  const [done, setDone] = useState<{ key: string; lines: ChangeLine[]; total: number | null; more: boolean; error: string } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  /** One page: the newest, or the ones after `last`. The first page also counts them all. */
  async function read(last?: ChangeLine) {
    const { from, to } = nepalDayBounds(start, end);
    let q = supabase.from('audit_log').select(AUDIT_COLUMNS, last ? undefined : { count: 'exact' }).gte('at', from).lt('at', to);
    if (area) q = q.in('table_name', tablesIn(area));
    if (action) q = q.eq('action', action);
    if (who) q = q.in('actor_kind', who === 'people' ? ['person', 'hidden'] : ['system', 'device']);
    if (searchFilter(search)) q = q.or(searchFilter(search));
    if (last) q = q.or(olderThan(last));
    const { data, error, count } = await q.order('at', { ascending: false }).order('id', { ascending: false }).limit(PAGE);
    const lines = (data as unknown as ChangeLine[] | null) ?? [];
    return { lines, count, more: lines.length === PAGE, error: error ? loadProblem('the audit log', error, AUDIT_MIGRATION) : '' };
  }

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    read().then(r => {
      if (live) setDone({ key, lines: r.lines, total: r.error ? null : r.count, more: r.more, error: r.error });
    });
    return () => {
      live = false;
    };
    // `key` holds everything read() depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);

  const current = done?.key === key ? done : null;

  async function showOlder() {
    const last = current?.lines[current.lines.length - 1];
    if (!current || !last || loadingMore) return;
    setLoadingMore(true);
    const r = await read(last);
    // Left alone if the month or a filter changed meanwhile.
    setDone(d => (d?.key === current.key ? { ...d, lines: [...d.lines, ...r.lines], more: r.error ? d.more : r.more, error: r.error } : d));
    setLoadingMore(false);
  }

  return {
    loading: !current,
    lines: current?.lines ?? [],
    total: current?.total ?? null,
    more: current?.more ?? false,
    error: current?.error ?? '',
    loadingMore,
    showOlder,
  };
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

// The tables whose records other records point at.
const NAMED = ['employees', 'branches', 'departments', 'shifts', 'devices', 'kpi_roles', 'custom_kpis'] as const;

/** Names for the ids in the lines, and which employees are still there. A name that cannot be read just shows as gone. */
function useNames(enabled: boolean) {
  const [found, setFound] = useState<{ names: Map<string, string>; employees: Set<string> }>({ names: new Map(), employees: new Set() });
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    (async () => {
      const all = <T,>(table: string, columns: string) => fetchAllChecked<T>((a, b) => supabase.from(table).select(columns).order('id').range(a, b), table);
      const [logins, ...lists] = await Promise.all([
        all<{ id: string; full_name: string | null; employee_id: string | null }>('profiles', 'id, full_name, employee_id'),
        ...NAMED.map(t => all<{ id: string; name: string }>(t, 'id, name')),
        // A task goes by its title.
        all<{ id: string; name: string }>('tasks', 'id, name:title'),
      ]);
      const names = new Map<string, string>(lists.flatMap(l => (l.rows as { id: string; name: string }[]).map(r => [r.id, r.name] as [string, string])));
      for (const p of logins.rows as { id: string; full_name: string | null; employee_id: string | null }[]) {
        const name = (p.employee_id && names.get(p.employee_id)) || p.full_name;
        if (name) names.set(p.id, name);
      }
      if (live) setFound({ names, employees: new Set((lists[0].rows as { id: string }[]).map(e => e.id)) });
    })();
    return () => {
      live = false;
    };
  }, [enabled]);
  return found;
}
