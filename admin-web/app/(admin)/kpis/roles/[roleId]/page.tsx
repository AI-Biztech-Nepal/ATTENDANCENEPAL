'use client';

import { Suspense, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { usePageTitle } from '@/lib/pageTitle';
import { useCalendarSystem } from '@/lib/calendarSystem';
import { buildMonth, monthDateRange, stepAnchor, todayAnchor } from '@/lib/calendar';
import { parseMonthParam } from '@/lib/kpi';
import {
  EVERYONE, ROLE_NAME_MAX, catalogue, draftItems, jobTitles, kindOf, latestPlan, lowerIsBetter, peopleWithTitles, peopleWithoutRole, planItems, roleNameProblem, roleWithTitle, sameItems, targetProblem,
  type CatalogueKpi, type DraftItem, type KpiRole,
} from '@/lib/kpiRoles';
import { useKpiRoles, type RoleSetup } from '@/lib/useKpiRoles';
import { useKpiSettings } from '@/lib/useKpiSettings';
import { useOwnKpis } from '@/lib/useOwnKpis';
import { useFormSetup } from '@/lib/useFormSetup';
import { isOwnColumn } from '@/lib/ownKpi';
import { useConfirm } from '@/components/ConfirmDialog';
import { AddKpiDialog, JobTitleList, moveTitlesHere } from '@/components/kpi/RoleDialogs';
import { ENTRY_BOX, ENTRY_TH, Field, FormMessages } from '@/components/kpi/EntryParts';

const CARD = 'min-w-0 rounded-xl border border-slate-200 bg-white shadow-sm';
const BACK = 'inline-flex min-h-[44px] items-center text-sm font-extrabold text-teal-700 hover:text-teal-800';

// One role: who is in it (by job title), and its KPIs with the target for each, saved from a chosen month on.
// "everyone-else" is the default role, which exists once it has been saved.
export default function KpiRolePage() {
  // useSearchParams needs a Suspense boundary, like the other pages that read the address.
  return (
    <Suspense fallback={null}>
      <RoleRoute />
    </Suspense>
  );
}

function RoleRoute() {
  const { roleId } = useParams<{ roleId: string }>();
  const { data, reload } = useKpiRoles();
  const { settings, loaded } = useKpiSettings();
  const own = useOwnKpis();
  // Which data forms the company uses decides which of their KPIs can be added.
  const forms = useFormSetup();
  const role = data?.roles.find(r => (roleId === 'everyone-else' ? r.is_default : r.id === roleId)) ?? null;
  const isDefault = roleId === 'everyone-else' || !!role?.is_default;
  usePageTitle(role?.name ?? (isDefault ? EVERYONE : 'Role'));

  const waiting = !data || !loaded || !own.loaded || forms.loading;
  const problem = waiting ? '' : data.error || (!data.isAdmin ? 'Only an admin can change roles and targets.' : !role && !isDefault ? 'That role was not found.' : '');
  if (!data || waiting || problem) {
    return (
      <div className="flex flex-col items-start gap-3">
        <Link href="/kpis/roles" className={BACK}>
          ‹ Roles and targets
        </Link>
        {problem ? (
          <p role="alert" className="m-0 text-sm font-semibold text-ink">
            {problem}
          </p>
        ) : (
          <p className="m-0 text-sm text-slate-600">Loading…</p>
        )}
      </div>
    );
  }
  return <RoleEditor key={roleId} role={role} isDefault={isDefault} data={data} reload={reload} kpis={catalogue(settings, own.kpis, { setup: forms.setup, checklists: data.checklists })} />;
}

function RoleEditor({ role, isDefault, data, reload, kpis }: {
  /** Null only for "Everyone else" before it is first saved. */
  role: KpiRole | null;
  isDefault: boolean;
  data: RoleSetup;
  reload: () => void;
  kpis: CatalogueKpi[];
}) {
  const router = useRouter();
  const params = useSearchParams();
  const confirm = useConfirm();
  const { system } = useCalendarSystem();
  const saved = role ? latestPlan(data.plans, role.id) : null;

  const [name, setName] = useState(role?.name ?? EVERYONE);
  const [titles, setTitles] = useState(role?.job_titles ?? []);
  const [items, setItems] = useState<DraftItem[]>(() => draftItems(saved?.items ?? []));
  const [picked, setPicked] = useState('');
  const [adding, setAdding] = useState(() => params.get('add') === '1');
  const [showNames, setShowNames] = useState(false);
  const [nameError, setNameError] = useState('');
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);

  // This month and the next two; a plan set to start in a later month keeps that month in the list.
  const savedFrom = saved?.applies_from ?? '';
  const months = useMemo(() => {
    let anchor = todayAnchor();
    const list = [0, 1, 2].map(() => {
      const month = { value: monthDateRange(system, anchor).start, label: buildMonth(system, anchor).label };
      anchor = stepAnchor(system, anchor, 1);
      return month;
    });
    if (savedFrom > list[0].value) {
      const label = buildMonth(system, parseMonthParam(savedFrom)!).label;
      const same = list.findIndex(m => m.label === label);
      if (same >= 0) list[same] = { value: savedFrom, label };
      else list.push({ value: savedFrom, label });
    }
    return list;
  }, [system, savedFrom]);
  const from = months.some(m => m.value === picked) ? picked : savedFrom > months[0].value ? savedFrom : months[0].value;

  const metaChanged = !isDefault && !!role && (name.trim() !== role.name || titles.join('\n') !== role.job_titles.join('\n'));
  // Different KPIs or targets, or the same ones brought forward to an earlier month.
  const planChanged =
    items.some(i => targetProblem(kindOf(i.kpi), i.target)) || !sameItems(planItems(items), saved?.items ?? []) || (!!saved && from < saved.applies_from);
  const dirty = metaChanged || planChanged;

  const members = isDefault ? peopleWithoutRole(data.roles, data.people) : peopleWithTitles(titles, data.people);
  const byId = new Map(kpis.map(k => [k.id, k]));
  // A KPI the company has since switched off or removed is kept in the plan but not listed.
  const listed = items.filter(i => byId.has(i.kpi));

  const touched = () => {
    setError('');
    setNotice('');
  };
  const setItem = (kpi: string, next: Partial<DraftItem>) => {
    setItems(list => list.map(i => (i.kpi === kpi ? { ...i, ...next } : i)));
    setProblems(p => ({ ...p, [kpi]: '' }));
    touched();
  };

  /** Writes what changed; what went wrong, or ''. */
  async function store(): Promise<string> {
    const why = (e: { message: string } | null) => (e ? `Could not save: ${e.message}` : 'Nothing was saved: only an admin can change roles.');
    let id = role?.id;
    if (!id) {
      const made = await supabase.from('kpi_roles').insert({ name: EVERYONE, is_default: true }).select('id');
      id = made.data?.[0]?.id as string | undefined;
      if (!id) return why(made.error);
    } else if (metaChanged) {
      const move = await moveTitlesHere(data.roles, id, titles);
      if (move.error) return move.error;
      const put = await supabase.from('kpi_roles').update({ name: name.trim(), job_titles: titles }).eq('id', id).select('id');
      if (!put.data?.length) await move.undo();
      if (put.error?.code === '23505') {
        setNameError('A role with this name already exists.');
        return 'Not saved.';
      }
      if (!put.data?.length) return why(put.error);
    }
    if (planChanged) {
      const put = await supabase.from('kpi_role_plans').upsert({ role_id: id, applies_from: from, items: planItems(items) }, { onConflict: 'role_id,applies_from' }).select('role_id');
      if (!put.data?.length) return why(put.error);
    }
    return '';
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    touched();
    const wrongName = isDefault || !role ? '' : roleNameProblem(name, data.roles, role.id);
    const wrong = Object.fromEntries(listed.map(i => [i.kpi, targetProblem(kindOf(i.kpi), i.target)]).filter(([, p]) => p));
    setNameError(wrongName);
    setProblems(wrong);
    if (wrongName || Object.keys(wrong).length) return;
    if (!dirty) {
      setError('Nothing has been changed.');
      return;
    }
    setSaving(true);
    const failed = await store();
    setSaving(false);
    if (failed) setError(failed);
    else setNotice(planChanged ? `Saved. These targets apply from ${months.find(m => m.value === from)!.label}.` : 'Saved.');
    reload();
  }

  async function leave(to = '/kpis/roles') {
    if (dirty && !(await confirm('What you changed has not been saved.', { title: 'Leave this role?', confirmLabel: 'Leave without saving', cancelLabel: 'Stay', tone: 'danger' }))) return;
    router.push(to);
  }
  const toSetup = () => leave('/kpi-data/setup');

  // Where there are no branches, "their branch" is the whole company.
  const branchWord = data.hasBranches ? 'Their branch' : 'Whole company';

  async function remove() {
    if (!role) return;
    if (!(await confirm(`Its KPIs and targets are removed, past months too. Its people move to ${EVERYONE}.`, { title: `Delete the ${role.name} role?`, confirmLabel: 'Delete role', cancelLabel: 'Keep', tone: 'danger' }))) return;
    touched();
    const gone = await supabase.from('kpi_roles').delete().eq('id', role.id).select('id');
    if (!gone.data?.length) {
      setError(gone.error ? `Could not delete: ${gone.error.message}` : 'Nothing was deleted: only an admin can delete a role.');
      return;
    }
    router.push('/kpis/roles');
  }

  const otherTitles = [
    ...jobTitles(data.people).filter(t => !roleWithTitle(data.roles, t.title)).map(t => t.title),
    ...(members.some(p => !p.designation?.trim()) ? ['no job title'] : []),
  ];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href="/kpis/roles"
          onClick={e => {
            e.preventDefault();
            leave();
          }}
          className={BACK}
        >
          ‹ Roles and targets
        </Link>
        {role && !isDefault && (
          <button type="button" onClick={remove} className="min-h-[44px] px-1 text-sm font-extrabold text-critical-text hover:underline">
            Delete role
          </button>
        )}
      </div>

      <form noValidate onSubmit={save} className="flex flex-wrap items-start gap-5">
        <section aria-labelledby="role-people" className={`${CARD} flex w-full max-w-[360px] flex-[1_1_300px] flex-col gap-3.5 p-5`}>
          <h2 id="role-people" className="m-0 text-lg font-extrabold text-ink">
            Who is in this role
          </h2>
          {isDefault ? (
            <div className="text-[13px] text-slate-700">
              <span className="block font-extrabold text-ink">Job titles</span>
              {otherTitles.join(', ') || '—'}
            </div>
          ) : (
            <>
              <Field title="Role name" error={nameError}>
                <input
                  value={name}
                  onChange={e => {
                    setName(e.target.value);
                    setNameError('');
                    touched();
                  }}
                  maxLength={ROLE_NAME_MAX}
                  autoComplete="off"
                  aria-invalid={!!nameError}
                  className={`${ENTRY_BOX} ${nameError ? 'border-critical' : 'border-slate-300'}`}
                />
              </Field>
              <JobTitleList
                people={data.people}
                roles={data.roles}
                ownId={role?.id}
                picked={titles}
                onChange={next => {
                  setTitles(next);
                  touched();
                }}
              />
            </>
          )}
          <div className="flex items-center justify-between gap-3 border-t border-slate-200 pt-2">
            <b className="text-sm text-ink">
              {members.length} {members.length === 1 ? 'person' : 'people'}
            </b>
            {members.length > 0 && (
              <button type="button" aria-expanded={showNames} onClick={() => setShowNames(s => !s)} className="min-h-[44px] text-[13px] font-extrabold text-teal-700 hover:underline">
                {showNames ? 'Hide names' : 'See names'}
              </button>
            )}
          </div>
          {showNames && (
            <ul className="m-0 max-h-60 list-none overflow-y-auto p-0 text-[13px] text-slate-700">
              {members.map(p => (
                <li key={p.id} className="py-1">
                  {p.name}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="role-kpis" className={`${CARD} flex-[999_1_560px] overflow-hidden`}>
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
            <h2 id="role-kpis" className="m-0 text-lg font-extrabold text-ink">
              KPIs and targets
            </h2>
            <button type="button" onClick={() => setAdding(true)} className="min-h-[44px] rounded-[10px] border border-teal-700 bg-white px-[18px] text-sm font-extrabold text-teal-700 hover:bg-teal-50">
              Add a KPI
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] border-collapse text-left">
              <thead>
                <tr className="border-y border-slate-200 bg-slate-50">
                  <th scope="col" className={ENTRY_TH}>KPI</th>
                  <th scope="col" className={ENTRY_TH}>Counted for</th>
                  <th scope="col" className={ENTRY_TH}>Target each month</th>
                  <th scope="col" aria-label="Remove" className="px-3 py-3" />
                </tr>
              </thead>
              <tbody>
                {listed.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-5 py-10 text-center text-sm text-slate-600">
                      No KPIs yet. These people see every KPI until you add one.
                    </td>
                  </tr>
                )}
                {listed.map(i => {
                  const kpi = byId.get(i.kpi)!;
                  const wrong = problems[i.kpi];
                  return (
                    <tr key={i.kpi} className="border-b border-slate-100 align-top text-[13px] text-slate-700 last:border-0">
                      <th scope="row" className="py-3.5 pl-5 pr-3">
                        <span className="block text-sm font-extrabold text-ink">{kpi.name}</span>
                        <span className="block text-xs font-normal text-slate-600">From: {kpi.from}</span>
                        {kpi.off && (
                          <span className="mt-1 block text-xs font-bold text-warning-text">
                            {kpi.off}.{' '}
                            <button type="button" onClick={toSetup} className="min-h-[32px] font-bold underline">
                              Change the setup
                            </button>
                          </span>
                        )}
                      </th>
                      <td className="px-3 py-3.5">
                        {kpi.scope === 'either' ? (
                          <select
                            value={i.branch ? 'branch' : 'person'}
                            onChange={e => setItem(i.kpi, { branch: e.target.value === 'branch' })}
                            aria-label={`${kpi.name} counted for`}
                            className={`${ENTRY_BOX} !w-[140px] border-slate-300 pr-8`}
                          >
                            <option value="person">Each person</option>
                            <option value="branch">{branchWord}</option>
                          </select>
                        ) : (
                          <span className="leading-[44px]">{kpi.scope === 'branch' ? branchWord : 'Each person'}</span>
                        )}
                      </td>
                      <td className="px-3 py-3.5">
                        <div className="flex flex-wrap items-center gap-2.5">
                          {isOwnColumn(kpi.id) ? (
                            <select
                              value={i.atMost ? 'most' : 'least'}
                              onChange={e => setItem(i.kpi, { atMost: e.target.value === 'most' })}
                              aria-label={`Direction for ${kpi.name}`}
                              className={`${ENTRY_BOX} !w-[110px] border-slate-300 pr-8`}
                            >
                              <option value="least">At least</option>
                              <option value="most">At most</option>
                            </select>
                          ) : (
                            <span className="w-[62px] font-extrabold text-ink">{lowerIsBetter(kpi.id) ? 'At most' : 'At least'}</span>
                          )}
                          <input
                            value={i.target}
                            onChange={e => setItem(i.kpi, { target: e.target.value })}
                            inputMode={kpi.kind === 'nps' ? 'text' : 'decimal'}
                            autoComplete="off"
                            placeholder="No target"
                            aria-label={`Target for ${kpi.name}`}
                            aria-invalid={!!wrong}
                            className={`${ENTRY_BOX} !w-[120px] text-right ${wrong ? 'border-critical' : 'border-slate-300'}`}
                          />
                          <span>{kpi.unit}</span>
                        </div>
                        {wrong && (
                          <span role="alert" className="mt-1.5 block text-xs font-extrabold text-critical-text">
                            {wrong}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3.5 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            setItems(list => list.filter(x => x.kpi !== i.kpi));
                            touched();
                          }}
                          aria-label={`Remove ${kpi.name}`}
                          className="min-h-[44px] text-[13px] font-extrabold text-critical-text hover:underline"
                        >
                          Remove
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-3.5 border-t border-slate-200 bg-slate-50 px-5 py-3.5">
            <label className="mr-auto flex items-center gap-2.5 text-[13px] font-extrabold text-ink">
              Applies from
              <select
                value={from}
                onChange={e => {
                  setPicked(e.target.value);
                  touched();
                }}
                className={`${ENTRY_BOX} !w-auto border-slate-300 pr-9`}
              >
                {months.map(m => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
            <FormMessages error={error} notice={notice} />
            <button type="button" onClick={() => leave()} className="min-h-[44px] px-1 text-sm font-bold text-slate-600 hover:text-ink">
              Cancel
            </button>
            <button type="submit" disabled={saving} className="min-h-[44px] rounded-[10px] bg-teal-700 px-7 text-sm font-extrabold text-white hover:bg-teal-800 disabled:opacity-60">
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </section>
      </form>

      {adding && (
        <AddKpiDialog
          roleName={role?.name ?? EVERYONE}
          kpis={kpis}
          added={new Set(items.map(i => i.kpi))}
          onAdd={id => {
            setItems(list => [...list, { kpi: id, target: '', atMost: false, branch: byId.get(id)!.byBranch }]);
            touched();
          }}
          onClose={() => setAdding(false)}
          onSetup={() => {
            setAdding(false);
            toSetup();
          }}
        />
      )}
    </div>
  );
}
