'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePageTitle } from '@/lib/pageTitle';
import { useCalendarSystem } from '@/lib/calendarSystem';
import { buildMonth, formatDateTime, monthDateRange, stepAnchor, todayAnchor } from '@/lib/calendar';
import { otherCalendarSpan } from '@/lib/kpi';
import { MIGRATION, loadProblem } from '@/lib/kpiLoad';
import { FORM_IDS, inSentence, recordsText, type FormId, type FormSetup } from '@/lib/kpiForms';
import { useFormSetup } from '@/lib/useFormSetup';
import { SESSIONS_MIGRATION } from '@/lib/sessionLog';
import { AUDITS_MIGRATION } from '@/lib/auditLog';
import { SALES_MIGRATION } from '@/lib/salesLog';
import { ENQUIRIES_MIGRATION } from '@/lib/enquiryLog';
import { TURNAROUNDS_MIGRATION } from '@/lib/turnaroundLog';
import { STOCKOUTS_MIGRATION } from '@/lib/stockLog';
import { INCIDENTS_MIGRATION } from '@/lib/safetyLog';
import { COMPLAINTS_MIGRATION } from '@/lib/complaintLog';
import { REVENUE_MIGRATION } from '@/lib/revenueLog';
import { supabase } from '@/lib/supabase';
import LoadProblems from '@/components/kpi/LoadProblems';
import MonthStepper from '@/components/kpi/MonthStepper';

type Entries = { key: string; count: number; lastAt: string | null; lastBy: string; error: string };

// The forms that exist: where each one's records are, which of their columns is the day they belong to, and its page.
// The other forms get numbers when theirs is built.
const BUILT: Partial<Record<FormId, { table: string; day: string; migration: string; page: string; hint?: string }>> = {
  sessions: { table: 'kpi_sessions', day: 'session_date', migration: SESSIONS_MIGRATION, page: '/kpi-data/sessions' },
  audits: { table: 'kpi_audits', day: 'audit_date', migration: AUDITS_MIGRATION, page: '/kpi-data/audits' },
  upsells: { table: 'kpi_sales', day: 'sale_date', migration: SALES_MIGRATION, page: '/kpi-data/sales' },
  enquiries: { table: 'kpi_enquiries', day: 'received_on', migration: ENQUIRIES_MIGRATION, page: '/kpi-data/enquiries' },
  turnaround: { table: 'kpi_turnarounds', day: 'turn_date', migration: TURNAROUNDS_MIGRATION, page: '/kpi-data/turnaround' },
  stock: { table: 'kpi_stockouts', day: 'stock_date', migration: STOCKOUTS_MIGRATION, page: '/kpi-data/stock' },
  safety: { table: 'kpi_incidents', day: 'incident_date', migration: INCIDENTS_MIGRATION, page: '/kpi-data/safety' },
  complaints: { table: 'kpi_complaints', day: 'received_on', migration: COMPLAINTS_MIGRATION, page: '/kpi-data/complaints' },
  revenue: { table: 'kpi_revenue', day: 'period_start', migration: REVENUE_MIGRATION, page: '/kpi-data/revenue' },
  // Feedback forms are typed in on a person's page, so this opens the list of people.
  feedback: { table: 'customer_feedback', day: 'given_on', migration: MIGRATION.forms, page: '/kpis', hint: 'Choose a person, then their feedback' },
};

const BUTTON = 'inline-flex min-h-[44px] items-center rounded-[10px] bg-teal-700 px-5 text-sm font-extrabold text-white hover:bg-teal-800';

// The forms this company uses (KPI data > Set up forms), with what has been typed into each this month.
export default function KpiDataPage() {
  usePageTitle('KPI data');
  const { loading, setup, isAdmin, error } = useFormSetup();

  if (loading) return <p className="m-0 text-sm text-slate-600">Loading…</p>;
  if (error) {
    return (
      <p role="alert" className="m-0 rounded-xl border border-critical/30 bg-critical-bg px-4 py-3 text-sm font-semibold text-critical-text">
        {error}
      </p>
    );
  }
  if (!setup || !FORM_IDS.some(id => setup.forms[id].on)) {
    return (
      <section aria-labelledby="no-forms" className="flex flex-col items-center gap-3.5 rounded-xl border border-slate-200 bg-white px-6 py-16 text-center">
        <h2 id="no-forms" className="m-0 text-xl font-extrabold text-ink">
          No forms yet
        </h2>
        <p className="m-0 text-[15px] text-slate-600">{isAdmin ? 'Choose the forms your business uses.' : 'Ask your admin to set up the forms.'}</p>
        {isAdmin && (
          <Link href="/kpi-data/setup" className={BUTTON}>
            Set up forms
          </Link>
        )}
      </section>
    );
  }
  return <FormList setup={setup} isAdmin={isAdmin} />;
}

function FormList({ setup, isAdmin }: { setup: FormSetup; isAdmin: boolean }) {
  const { system } = useCalendarSystem();
  const [anchor, setAnchor] = useState(todayAnchor);
  const [branch, setBranch] = useState('');
  const [branches, setBranches] = useState<{ id: string; name: string }[]>([]);

  const { start, end } = useMemo(() => monthDateRange(system, anchor), [system, anchor]);
  const label = useMemo(() => buildMonth(system, anchor).label, [system, anchor]);
  const otherSpan = useMemo(() => otherCalendarSpan(system, start, end), [system, start, end]);

  useEffect(() => {
    supabase.from('branches').select('id, name').order('name').then(({ data }) => setBranches(data ?? []));
  }, []);

  // One read per form that exists, for those that are on (the hooks are always called, in the same order).
  const entries: Partial<Record<FormId, Entries | null>> = {
    sessions: useEntries('sessions', setup, start, end, branch),
    audits: useEntries('audits', setup, start, end, branch),
    upsells: useEntries('upsells', setup, start, end, branch),
    enquiries: useEntries('enquiries', setup, start, end, branch),
    turnaround: useEntries('turnaround', setup, start, end, branch),
    stock: useEntries('stock', setup, start, end, branch),
    safety: useEntries('safety', setup, start, end, branch),
    complaints: useEntries('complaints', setup, start, end, branch),
    revenue: useEntries('revenue', setup, start, end, branch),
    feedback: useEntries('feedback', setup, start, end, branch),
  };
  const problems = Object.values(entries)
    .map(e => e?.error)
    .filter((e): e is string => !!e);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <MonthStepper
          label={label}
          subtitle={otherSpan}
          onPrevious={() => setAnchor(a => stepAnchor(system, a, -1))}
          onNext={() => setAnchor(a => stepAnchor(system, a, 1))}
        />
        {branches.length > 0 && (
          <select
            aria-label="Branch"
            value={branch}
            onChange={e => setBranch(e.target.value)}
            className="h-11 rounded-xl border border-slate-300 bg-white px-3.5 pr-9 text-sm font-semibold text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          >
            <option value="">All branches</option>
            {branches.map(b => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        )}
        {isAdmin && (
          <Link href="/kpi-data/setup" className="ml-auto inline-flex min-h-[44px] items-center rounded-[10px] border border-teal-700 bg-white px-[18px] text-sm font-extrabold text-teal-700 hover:bg-teal-50">
            Set up forms
          </Link>
        )}
      </div>

      <LoadProblems problems={problems} />

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
        <table className="w-full min-w-[820px] border-collapse text-left">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50">
              {['Form', 'What it records', 'This month', 'Last entry'].map(h => (
                <th key={h} scope="col" className="px-4 py-3 text-xs font-extrabold uppercase tracking-wider text-slate-600">
                  {h}
                </th>
              ))}
              <th scope="col" aria-label="Open" className="px-4 py-3" />
            </tr>
          </thead>
          <tbody>
            {FORM_IDS.filter(id => setup.forms[id].on).map(id => {
              const built = BUILT[id];
              const mine = entries[id];
              const counted = mine && !mine.error ? mine : null;
              const name = setup.forms[id].name;
              return (
                <tr key={id} className="border-b border-slate-100 text-[13px] text-slate-700 last:border-0">
                  <th scope="row" className="px-4 py-3.5 text-sm font-extrabold text-ink">{name}</th>
                  <td className="max-w-[340px] px-4 py-3.5">{recordsText(id, setup)}</td>
                  <td className="whitespace-nowrap px-4 py-3.5 font-extrabold tabular-nums text-ink">
                    {built && !mine ? '…' : !counted ? '—' : counted.count > 0 ? counted.count : <span className="text-warning-text">No entries</span>}
                  </td>
                  <td className="px-4 py-3.5">
                    {counted?.lastAt ? (
                      <>
                        {counted.lastBy && <span className="block">{counted.lastBy}</span>}
                        <span className="block text-xs text-slate-600">{formatDateTime(counted.lastAt, system)}</span>
                      </>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3.5">
                    {built ? (
                      <Link href={`${built.page}?date=${start}`} title={built.hint} aria-label={`Open ${name}`} className={BUTTON}>
                        Open
                      </Link>
                    ) : (
                      <span className="text-slate-600">Not built yet</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/**
 * One form's records dated in the month and the last one typed in; null while loading, and when the company has the form
 * off (nothing is read then). A feedback form belongs to the branch of the person it is about; the others name their branch.
 */
function useEntries(id: FormId, setup: FormSetup, start: string, end: string, branch: string): Entries | null {
  const on = setup.forms[id].on;
  const what = `the ${inSentence(setup.forms[id].name)}`;
  const key = `${start}|${end}|${branch}`;
  const [done, setDone] = useState<Entries | null>(null);

  useEffect(() => {
    const form = BUILT[id];
    if (!on || !form) return;
    let live = true;
    (async () => {
      const feedback = id === 'feedback';
      const columns = !feedback ? 'created_at, entered_by_name' : branch ? 'created_at, created_by, employees!inner(branch_id)' : 'created_at, created_by';
      let query = supabase.from(form.table).select(columns, { count: 'exact' }).gte(form.day, start).lte(form.day, end);
      if (branch) query = query.eq(feedback ? 'employees.branch_id' : 'branch_id', branch);
      const { data, count, error } = await query.order('created_at', { ascending: false }).limit(1);
      const last = (data as unknown as { created_at: string; created_by?: string | null; entered_by_name?: string | null }[] | null)?.[0];
      let lastBy = last?.entered_by_name ?? '';
      if (last?.created_by) {
        // HR may read only their own profile, so someone else's name can be missing: the time still shows.
        const { data: who } = await supabase.from('profiles').select('full_name, role').eq('id', last.created_by).maybeSingle();
        if (who) lastBy = who.full_name || (who.role === 'hr' ? 'HR' : 'Admin');
      }
      const problem = error ? loadProblem(what, error, form.migration) : '';
      if (live) setDone({ key, count: count ?? 0, lastAt: last?.created_at ?? null, lastBy, error: problem });
    })();
    return () => {
      live = false;
    };
  }, [id, on, what, key, start, end, branch]);

  return on && done && done.key === key ? done : null;
}
