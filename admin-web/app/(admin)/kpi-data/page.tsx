'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePageTitle } from '@/lib/pageTitle';
import { useCalendarSystem } from '@/lib/calendarSystem';
import { buildMonth, formatDateTime, monthDateRange, stepAnchor, todayAnchor } from '@/lib/calendar';
import { otherCalendarSpan } from '@/lib/kpi';
import { MIGRATION, loadProblem } from '@/lib/kpiLoad';
import { SESSIONS_MIGRATION } from '@/lib/sessionLog';
import { AUDITS_MIGRATION } from '@/lib/auditLog';
import { supabase } from '@/lib/supabase';
import LoadProblems from '@/components/kpi/LoadProblems';
import MonthStepper from '@/components/kpi/MonthStepper';

// The data the role KPIs are worked out from: the data types of the "KPI Task System — Workflow Design" (section 4), who
// enters each and what it feeds. A `form` is one that exists; the others get numbers when theirs is built.
type FormId = 'sessions' | 'feedback' | 'audits';
const DATA_TYPES: { name: string; by: string; feeds: string; form?: FormId }[] = [
  { name: 'Session log', by: 'Front desk', feeds: 'Rebooking, treatment punctuality, utilisation, services (therapist); wait time (front desk)', form: 'sessions' },
  { name: 'Feedback form', by: 'Front desk', feeds: 'Guest satisfaction (therapist, front desk)', form: 'feedback' },
  { name: 'Audit checklist', by: 'Outlet manager', feeds: 'Hygiene compliance (therapist), cleanliness (attendant), outlet audit (manager)', form: 'audits' },
  { name: 'Upsell and retail sales', by: 'Front desk or manager', feeds: 'Upselling (therapist, front desk)' },
  { name: 'Enquiry log', by: 'Front desk', feeds: 'Booking conversion, response time (front desk)' },
  { name: 'Turnaround log', by: 'Attendant supervisor', feeds: 'Turnaround (attendant)' },
  { name: 'Stock log', by: 'Attendant supervisor', feeds: 'Stockouts (attendant)' },
  { name: 'Safety log', by: 'Attendant supervisor', feeds: 'Incidents (attendant)' },
  { name: 'Complaints log', by: 'Outlet manager', feeds: 'Complaint resolution (manager)' },
  { name: 'Outlet revenue, budget, cost', by: 'Finance or manager', feeds: 'Revenue, cost control (manager)' },
  { name: 'Training hours', by: 'HR', feeds: 'Team training (manager)' },
];

type Entries = { key: string; count: number; lastAt: string | null; lastBy: string; error: string };

// Where each form's records are, and which of their columns is the day they belong to.
const SOURCES: Record<FormId, { table: string; day: string; what: string; migration: string }> = {
  sessions: { table: 'kpi_sessions', day: 'session_date', what: 'the session log', migration: SESSIONS_MIGRATION },
  audits: { table: 'kpi_audits', day: 'audit_date', what: 'the audits', migration: AUDITS_MIGRATION },
  feedback: { table: 'customer_feedback', day: 'given_on', what: 'the customer forms', migration: MIGRATION.forms },
};

export default function KpiDataPage() {
  usePageTitle('KPI data');
  const { system } = useCalendarSystem();
  const [anchor, setAnchor] = useState(todayAnchor);
  const [outlet, setOutlet] = useState('');
  const [outlets, setOutlets] = useState<{ id: string; name: string }[]>([]);

  const { start, end } = useMemo(() => monthDateRange(system, anchor), [system, anchor]);
  const label = useMemo(() => buildMonth(system, anchor).label, [system, anchor]);
  const otherSpan = useMemo(() => otherCalendarSpan(system, start, end), [system, start, end]);

  useEffect(() => {
    supabase.from('branches').select('id, name').order('name').then(({ data }) => setOutlets(data ?? []));
  }, []);

  const sessions = useEntries('sessions', start, end, outlet);
  const feedback = useEntries('feedback', start, end, outlet);
  const audits = useEntries('audits', start, end, outlet);
  const forms = {
    sessions: { entries: sessions, href: `/kpi-data/sessions?date=${start}`, title: undefined },
    audits: { entries: audits, href: `/kpi-data/audits?date=${start}`, title: undefined },
    // Feedback forms are typed in on a person's page, so this opens the list of people.
    feedback: { entries: feedback, href: `/kpis?date=${start}`, title: 'Choose a person, then Customer feedback' },
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <MonthStepper
          label={label}
          subtitle={otherSpan}
          onPrevious={() => setAnchor(a => stepAnchor(system, a, -1))}
          onNext={() => setAnchor(a => stepAnchor(system, a, 1))}
        />
        {outlets.length > 0 && (
          <select
            aria-label="Outlet"
            value={outlet}
            onChange={e => setOutlet(e.target.value)}
            className="h-11 rounded-xl border border-slate-300 bg-white px-3.5 pr-9 text-sm font-semibold text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          >
            <option value="">All outlets</option>
            {outlets.map(o => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        )}
      </div>

      <LoadProblems problems={[sessions?.error, feedback?.error, audits?.error].filter((e): e is string => !!e)} />

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
        <table className="w-full min-w-[900px] border-collapse text-left">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50">
              {['Data type', 'Entered by', 'Feeds KPIs (role)', 'This month', 'Last entry', 'Form'].map(h => (
                <th key={h} scope="col" className="px-4 py-3 text-xs font-extrabold uppercase tracking-wider text-slate-600">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {DATA_TYPES.map(t => {
              const form = t.form ? forms[t.form] : null;
              const entries = form?.entries;
              const read = entries && !entries.error ? entries : null;
              return (
                <tr key={t.name} className="border-b border-slate-100 text-[13px] text-slate-700 last:border-0">
                  <th scope="row" className="px-4 py-3.5 text-sm font-extrabold text-ink">{t.name}</th>
                  <td className="px-4 py-3.5">{t.by}</td>
                  <td className="max-w-[320px] px-4 py-3.5">{t.feeds}</td>
                  <td className="whitespace-nowrap px-4 py-3.5 font-extrabold tabular-nums text-ink">
                    {form && !entries ? '…' : !read ? '—' : read.count > 0 ? read.count : <span className="text-warning-text">No entries</span>}
                  </td>
                  <td className="px-4 py-3.5">
                    {read?.lastAt ? (
                      <>
                        {read.lastBy && <span className="block">{read.lastBy}</span>}
                        <span className="block text-xs text-slate-600">{formatDateTime(read.lastAt, system)}</span>
                      </>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3.5">
                    {form ? (
                      <Link
                        href={form.href}
                        title={form.title}
                        aria-label={`Open ${t.name}`}
                        className="inline-flex min-h-[44px] items-center rounded-[10px] bg-teal-700 px-5 text-sm font-extrabold text-white hover:bg-teal-800"
                      >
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
 * One form's records dated in the month and the last one typed in; null while loading. A customer form belongs to the
 * outlet of the person it is about; the others name their outlet.
 */
function useEntries(form: FormId, start: string, end: string, outlet: string): Entries | null {
  const key = `${start}|${end}|${outlet}`;
  const [done, setDone] = useState<Entries | null>(null);

  useEffect(() => {
    let live = true;
    (async () => {
      const { table, day, what, migration } = SOURCES[form];
      const customer = form === 'feedback';
      const columns = !customer ? 'created_at, entered_by_name' : outlet ? 'created_at, created_by, employees!inner(branch_id)' : 'created_at, created_by';
      let query = supabase.from(table).select(columns, { count: 'exact' }).gte(day, start).lte(day, end);
      if (outlet) query = query.eq(customer ? 'employees.branch_id' : 'branch_id', outlet);
      const { data, count, error } = await query.order('created_at', { ascending: false }).limit(1);
      const last = (data as unknown as { created_at: string; created_by?: string | null; entered_by_name?: string | null }[] | null)?.[0];
      let lastBy = last?.entered_by_name ?? '';
      if (last?.created_by) {
        // HR may read only their own profile, so someone else's name can be missing: the time still shows.
        const { data: who } = await supabase.from('profiles').select('full_name, role').eq('id', last.created_by).maybeSingle();
        if (who) lastBy = who.full_name || (who.role === 'hr' ? 'HR' : 'Admin');
      }
      const problem = error ? loadProblem(what, error, migration) : '';
      if (live) setDone({ key, count: count ?? 0, lastAt: last?.created_at ?? null, lastBy, error: problem });
    })();
    return () => {
      live = false;
    };
  }, [form, key, start, end, outlet]);

  return done && done.key === key ? done : null;
}
