'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { usePageTitle } from '@/lib/pageTitle';
import { useCalendarSystem } from '@/lib/calendarSystem';
import { buildMonth } from '@/lib/calendar';
import { nepalTodayIso } from '@/lib/shift';
import { parseMonthParam } from '@/lib/kpi';
import { EVERYONE, catalogue, jobTitles, latestPlan, peopleWithTitles, peopleWithoutRole, roleWithTitle, rolesFromTitles, type KpiRole } from '@/lib/kpiRoles';
import { useKpiRoles, type RoleSetup } from '@/lib/useKpiRoles';
import { useKpiSettings } from '@/lib/useKpiSettings';
import { useOwnKpis } from '@/lib/useOwnKpis';
import { useFormSetup } from '@/lib/useFormSetup';
import { AddRoleDialog } from '@/components/kpi/RoleDialogs';
import ReadyRoles from '@/components/kpi/ReadyRoles';
import { ENTRY_TH } from '@/components/kpi/EntryParts';

const PRIMARY = 'inline-flex min-h-[44px] items-center rounded-[10px] bg-teal-700 px-5 text-sm font-extrabold text-white hover:bg-teal-800 disabled:opacity-60';
const OUTLINE = 'inline-flex min-h-[44px] items-center rounded-[10px] border border-teal-700 bg-white px-[18px] text-sm font-extrabold text-teal-700 hover:bg-teal-50';
const BACK = 'inline-flex min-h-[44px] items-center text-sm font-extrabold text-teal-700 hover:text-teal-800';
const CARD = 'rounded-xl border border-slate-200 bg-white shadow-sm';

// KPIs > Roles and targets: the company's roles (each a group of job titles), and how far each one's KPIs and targets are
// set up. Only an admin changes them.
export default function KpiRolesPage() {
  usePageTitle('Roles and targets');
  const { data, reload } = useKpiRoles();
  const { settings, loaded } = useKpiSettings();
  const own = useOwnKpis();
  const forms = useFormSetup();
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  // What "Add ready-made spa roles" last did. After it the KPI data setup is read again (a form may have been switched on).
  const [added, setAdded] = useState({ notice: '', error: '' });
  const ready = !!data && loaded && own.loaded && !forms.loading;
  const readyMade = (className: string) =>
    ready && (
      <ReadyRoles
        data={data}
        setup={forms.setup}
        settings={settings}
        className={className}
        onDone={(notice, error) => {
          setAdded({ notice, error });
          if (notice || error) {
            reload();
            forms.reload();
          }
        }}
      />
    );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href="/kpis" className={BACK}>
          ‹ KPIs
        </Link>
        {ready && data.isAdmin && !data.error && data.roles.length > 0 && (
          <div className="flex flex-wrap gap-3">
            {readyMade(OUTLINE)}
            <button type="button" onClick={() => setAdding(true)} className={PRIMARY}>
              Add a role
            </button>
          </div>
        )}
      </div>
      {added.notice && (
        <p role="status" className="m-0 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm font-semibold text-emerald-800">
          {added.notice}
        </p>
      )}
      {added.error && (
        <p role="alert" className="m-0 rounded-xl border border-critical/30 bg-critical-bg px-4 py-3 text-sm font-semibold text-critical-text">
          {added.error}
        </p>
      )}

      {!ready ? (
        <p className="m-0 text-sm text-slate-600">Loading…</p>
      ) : data.error ? (
        <p role="alert" className="m-0 rounded-xl border border-critical/30 bg-critical-bg px-4 py-3 text-sm font-semibold text-critical-text">
          {data.error}
        </p>
      ) : !data.isAdmin ? (
        <p role="alert" className="m-0 text-sm font-semibold text-ink">
          Only an admin can change roles and targets.
        </p>
      ) : data.roles.length === 0 ? (
        <NoRoles data={data} onAddOne={() => setAdding(true)} onMade={reload} readyMade={readyMade(OUTLINE)} />
      ) : (
        <RoleList data={data} kpiIds={new Set(catalogue(settings, own.kpis, { setup: forms.setup, checklists: data.checklists }).map(k => k.id))} />
      )}

      {adding && data && (
        <AddRoleDialog roles={data.roles} plans={data.plans} people={data.people} onClose={() => setAdding(false)} onAdded={id => router.push(`/kpis/roles/${id}`)} />
      )}
    </div>
  );
}

/** Before the first role: the job titles there are, and one click to make a role of each. */
function NoRoles({ data, onAddOne, onMade, readyMade }: { data: RoleSetup; onAddOne: () => void; onMade: () => void; readyMade: React.ReactNode }) {
  const titles = jobTitles(data.people);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  async function makeAll() {
    if (saving) return;
    setSaving(true);
    setError('');
    const { data: made, error: failed } = await supabase.from('kpi_roles').insert(rolesFromTitles(data.roles, data.people)).select('id');
    if (failed || !made?.length) {
      setSaving(false);
      setError(failed ? `Could not save: ${failed.message}` : 'Nothing was saved: only an admin can add roles.');
      return;
    }
    onMade();
  }

  return (
    <section aria-labelledby="no-roles" className={`${CARD} flex flex-col items-center gap-4 px-6 py-14 text-center`}>
      <h2 id="no-roles" className="m-0 text-xl font-extrabold text-ink">
        No roles yet
      </h2>
      {titles.length > 0 ? (
        <>
          <p className="m-0 text-[13px] font-extrabold text-slate-600">Job titles in your company</p>
          <ul className="m-0 flex max-w-[640px] list-none flex-wrap justify-center gap-2.5 p-0">
            {titles.map(t => (
              <li key={t.title} className="inline-flex items-center gap-2 rounded-full bg-slate-100 px-3.5 py-1.5 text-[13px] font-bold text-ink">
                {t.title}
                <span className="font-medium text-slate-600">{t.count}</span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="m-0 text-[15px] text-slate-600">
          Add a job title to each employee on the{' '}
          <Link href="/employees" className="font-extrabold text-teal-700 underline">
            Employees
          </Link>{' '}
          page, then group them into roles.
        </p>
      )}
      {error && (
        <p role="alert" className="m-0 text-sm font-semibold text-critical-text">
          {error}
        </p>
      )}
      <div className="flex flex-wrap justify-center gap-3">
        {titles.length > 0 && (
          <button type="button" onClick={makeAll} disabled={saving} className={PRIMARY}>
            {saving ? 'Saving…' : 'Make a role for each job title'}
          </button>
        )}
        <button type="button" onClick={onAddOne} className={OUTLINE}>
          Add one role
        </button>
        {readyMade}
      </div>
    </section>
  );
}

function RoleList({ data, kpiIds }: { data: RoleSetup; kpiIds: Set<string> }) {
  const { system } = useCalendarSystem();
  const today = nepalTodayIso();
  const others = peopleWithoutRole(data.roles, data.people);
  // "Everyone else" is listed from the start, saved or not.
  const everyone: KpiRole = data.roles.find(r => r.is_default) ?? { id: 'everyone-else', name: EVERYONE, job_titles: [], is_default: true };
  const rows = [...data.roles.filter(r => !r.is_default), everyone];

  const otherTitles = [
    ...jobTitles(data.people).filter(t => !roleWithTitle(data.roles, t.title)).map(t => t.title),
    ...(others.some(p => !p.designation?.trim()) ? ['no job title'] : []),
  ];

  return (
    <div className={`${CARD} overflow-x-auto`}>
      <table className="w-full min-w-[820px] border-collapse text-left">
        <thead>
          <tr className="border-b border-slate-200 bg-slate-50">
            {['Role', 'Job titles in it', 'People', 'KPIs', 'Targets'].map(h => (
              <th key={h} scope="col" className={ENTRY_TH}>
                {h}
              </th>
            ))}
            <th scope="col" aria-label="Open" className="px-3 py-3" />
          </tr>
        </thead>
        <tbody>
          {rows.map(role => {
            const plan = latestPlan(data.plans, role.id);
            // A KPI the company has since switched off or removed is not counted: it shows on nobody's page.
            const items = (plan?.items ?? []).filter(i => kpiIds.has(i.kpi));
            const set = items.filter(i => i.target != null).length;
            const count = role.is_default ? others.length : peopleWithTitles(role.job_titles, data.people).length;
            const href = `/kpis/roles/${role.is_default ? 'everyone-else' : role.id}`;
            const later = plan && plan.applies_from > today ? buildMonth(system, parseMonthParam(plan.applies_from)!).label : '';
            return (
              <tr key={role.id} className={`border-b border-slate-100 text-[13px] text-slate-700 last:border-0 ${role.is_default ? 'bg-slate-50' : ''}`}>
                <th scope="row" className="py-3.5 pl-5 pr-3 text-sm font-extrabold text-ink">
                  {role.name}
                  {role.is_default && <span className="block text-xs font-medium text-slate-600">People in no other role</span>}
                </th>
                <td className="max-w-[300px] px-3 py-3.5">{(role.is_default ? otherTitles : role.job_titles).join(', ') || '—'}</td>
                <td className="px-3 py-3.5 font-extrabold tabular-nums text-ink">{count}</td>
                <td className="px-3 py-3.5 font-extrabold tabular-nums text-ink">{items.length}</td>
                <td className="px-3 py-3.5">
                  <span className={`inline-block whitespace-nowrap rounded-full px-3 py-1 text-xs font-extrabold ${items.length > 0 && set === items.length ? 'bg-emerald-50 text-emerald-800' : 'bg-warning-bg text-warning-text'}`}>
                    {items.length === 0 ? 'No KPIs yet' : set === items.length ? 'All set' : `${set} of ${items.length} set`}
                  </span>
                  {later && <span className="mt-1 block text-xs text-slate-600">from {later}</span>}
                </td>
                <td className="whitespace-nowrap px-3 py-3.5 text-right">
                  {items.length === 0 ? (
                    <Link href={`${href}?add=1`} aria-label={`Add KPIs to ${role.name}`} className={OUTLINE}>
                      Add KPIs
                    </Link>
                  ) : (
                    <Link href={href} aria-label={`Open ${role.name}`} className={PRIMARY}>
                      Open
                    </Link>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
