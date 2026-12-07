'use client';

import { useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useCalendarSystem } from '@/lib/calendarSystem';
import { monthDateRange, todayAnchor } from '@/lib/calendar';
import { isMissingTable, loadProblem } from '@/lib/kpiLoad';
import { ROLES_MIGRATION, ROLE_NAME_MAX, jobTitles, latestPlan, roleNameProblem, roleWithTitle, titleKey, type CatalogueKpi, type KpiPlan, type KpiRole, type Person } from '@/lib/kpiRoles';
import ReportDialog from '@/components/kpi/ReportDialog';
import { ENTRY_BOX, Field, FormMessages } from '@/components/kpi/EntryParts';

const PRIMARY = 'min-h-[44px] rounded-[10px] bg-teal-700 px-6 text-sm font-extrabold text-white hover:bg-teal-800 disabled:opacity-60';

/**
 * A job title is in one role only (the database refuses two). Takes the picked titles off every other role, so the role being
 * saved can have them. `undo` puts them back, for when that save then fails. `error`: what went wrong, or ''.
 */
export async function moveTitlesHere(roles: KpiRole[], ownId: string, picked: string[]): Promise<{ error: string; undo: () => Promise<unknown> }> {
  const keys = new Set(picked.map(titleKey));
  const moved: KpiRole[] = [];
  const undo = () => Promise.all(moved.map(r => supabase.from('kpi_roles').update({ job_titles: r.job_titles }).eq('id', r.id)));
  for (const r of roles) {
    if (r.id === ownId || !r.job_titles.some(t => keys.has(titleKey(t)))) continue;
    const { data, error } = await supabase.from('kpi_roles').update({ job_titles: r.job_titles.filter(t => !keys.has(titleKey(t))) }).eq('id', r.id).select('id');
    if (!data?.length) {
      await undo();
      return { error: error ? `Could not move the job titles from ${r.name}: ${error.message}` : 'Nothing was saved: only an admin can change roles.', undo };
    }
    moved.push(r);
  }
  return { error: '', undo };
}

/** The company's job titles as ticks. A title another role has says which; ticking it moves it to this role on saving. */
export function JobTitleList({ people, roles, ownId = '', picked, onChange }: {
  people: Person[];
  roles: KpiRole[];
  /** The role being edited, whose own titles can be unticked. */
  ownId?: string;
  picked: string[];
  onChange: (picked: string[]) => void;
}) {
  const used = jobTitles(people);
  // A ticked title nobody has any more is still listed, so that it can be taken off.
  const titles = [...used, ...picked.filter(t => !used.some(u => titleKey(u.title) === titleKey(t))).map(title => ({ title, count: 0 }))];
  const others = roles.filter(r => r.id !== ownId);
  return (
    <fieldset className="m-0 min-w-0 border-0 p-0">
      <legend className="mb-1.5 p-0 text-[13px] font-extrabold text-ink">Job titles</legend>
      <div className="max-h-72 overflow-y-auto rounded-lg border border-slate-300 px-3 py-1">
        {titles.length === 0 && <p className="m-0 py-3 text-sm text-slate-600">No job titles yet. Add one to each employee on the Employees page.</p>}
        {titles.map(({ title, count }) => {
          const taken = roleWithTitle(others, title);
          const on = picked.some(t => titleKey(t) === titleKey(title));
          return (
            <label key={title} className={`flex min-h-[44px] cursor-pointer items-center gap-2.5 text-sm ${taken && !on ? 'text-slate-600' : 'font-medium text-ink'}`}>
              <input
                type="checkbox"
                checked={on}
                onChange={() => onChange(on ? picked.filter(t => titleKey(t) !== titleKey(title)) : [...picked, title])}
                className="h-[18px] w-[18px] shrink-0 accent-teal-700"
              />
              <span className="min-w-0 flex-1 break-words">{title}</span>
              <span className={`shrink-0 text-xs ${taken && on ? 'font-bold text-warning-text' : 'text-slate-600'}`}>
                {taken ? (on ? `Moves from ${taken.name}` : `In ${taken.name}`) : `${count} ${count === 1 ? 'person' : 'people'}`}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/** A new role: its name, its job titles, and (to save typing) another role's KPIs and targets to start from. */
export function AddRoleDialog({ roles, plans, people, onClose, onAdded }: {
  roles: KpiRole[];
  plans: KpiPlan[];
  people: Person[];
  onClose: () => void;
  onAdded: (id: string) => void;
}) {
  const { system } = useCalendarSystem();
  const [name, setName] = useState('');
  const [titles, setTitles] = useState<string[]>([]);
  const [copy, setCopy] = useState('');
  const [nameError, setNameError] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const copyable = roles.filter(r => latestPlan(plans, r.id)?.items.length);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setError('');
    const problem = roleNameProblem(name, roles);
    setNameError(problem);
    if (problem) return;
    setSaving(true);
    const move = await moveTitlesHere(roles, '', titles);
    if (move.error) {
      setSaving(false);
      setError(move.error);
      return;
    }
    const made = await supabase.from('kpi_roles').insert({ name: name.trim(), job_titles: titles }).select('id');
    const id = made.data?.[0]?.id as string | undefined;
    if (made.error || !id) {
      await move.undo();
      setSaving(false);
      if (made.error?.code === '23505') setNameError('A role with this name already exists.');
      else setError(!made.error ? 'Nothing was saved: only an admin can add a role.' : isMissingTable(made.error) ? loadProblem('the list of roles', made.error, ROLES_MIGRATION) : `Could not save: ${made.error.message}`);
      return;
    }
    const source = copy ? latestPlan(plans, copy) : null;
    if (source) {
      const put = await supabase.from('kpi_role_plans').insert({ role_id: id, applies_from: monthDateRange(system, todayAnchor()).start, items: source.items }).select('role_id');
      // The role is there either way: its page shows whether the KPIs came with it.
      if (put.error) console.error('Could not copy the KPIs and targets', put.error);
    }
    onAdded(id);
  }

  return (
    <ReportDialog eyebrow="Roles and targets" title="Add a role" closeLabel="Close" onClose={onClose}>
      <form noValidate onSubmit={save} className="flex flex-col gap-4">
        <Field title="Role name" error={nameError}>
          <input
            value={name}
            onChange={e => {
              setName(e.target.value);
              setNameError('');
            }}
            maxLength={ROLE_NAME_MAX}
            autoComplete="off"
            aria-invalid={!!nameError}
            className={`${ENTRY_BOX} ${nameError ? 'border-critical' : 'border-slate-300'}`}
          />
        </Field>
        <JobTitleList people={people} roles={roles} picked={titles} onChange={setTitles} />
        {copyable.length > 0 && (
          <Field title="Copy KPIs and targets from" error="">
            <select value={copy} onChange={e => setCopy(e.target.value)} className={`${ENTRY_BOX} border-slate-300 pr-9`}>
              <option value="">Nothing, start empty</option>
              {copyable.map(r => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        <FormMessages error={error} notice="" />
        <div className="flex justify-between gap-3">
          <button type="button" onClick={onClose} className="min-h-[44px] px-1 text-sm font-bold text-slate-600 hover:text-ink">
            Cancel
          </button>
          <button type="submit" disabled={saving} className={PRIMARY}>
            {saving ? 'Saving…' : 'Add role'}
          </button>
        </div>
      </form>
    </ReportDialog>
  );
}

/** The KPIs a role can be given, by heading; the ones it has are marked. Adding changes the page, which then saves. */
export function AddKpiDialog({ roleName, kpis, added, onAdd, onClose, onSetup }: {
  roleName: string;
  kpis: CatalogueKpi[];
  added: Set<string>;
  onAdd: (id: string) => void;
  onClose: () => void;
  /** To the KPI data setup, for a KPI whose form has to be switched on first. */
  onSetup: () => void;
}) {
  const [find, setFind] = useState('');
  const sought = find.trim().toLowerCase();
  const found = kpis.filter(k => k.name.toLowerCase().includes(sought));
  const groups = [...new Set(found.map(k => k.group))];
  return (
    <ReportDialog eyebrow="Roles and targets" title={`Add a KPI to ${roleName}`} closeLabel="Close" onClose={onClose}>
      <div className="flex flex-col gap-5">
        <input type="search" value={find} onChange={e => setFind(e.target.value)} aria-label="Find a KPI" placeholder="Find a KPI" className={`${ENTRY_BOX} border-slate-300`} />
        {groups.length === 0 && <p className="m-0 text-sm text-slate-600">No KPI by that name.</p>}
        <div className="grid grid-cols-1 items-start gap-x-8 gap-y-5 md:grid-cols-2">
          {groups.map(group => (
            <section key={group} aria-label={group}>
              <h3 className="m-0 mb-1 text-xs font-extrabold uppercase tracking-wider text-slate-600">{group}</h3>
              <ul className="m-0 list-none p-0">
                {found
                  .filter(k => k.group === group)
                  .map(k => (
                    <li key={k.id} className="flex min-h-[60px] items-center justify-between gap-3 border-t border-slate-100">
                      <span className="min-w-0">
                        <span className="block text-sm font-extrabold text-ink">{k.name}</span>
                        <span className="block text-xs text-slate-600">{[k.from, k.unit].filter(Boolean).join(' · ')}</span>
                        {k.off && !added.has(k.id) && <span className="block text-xs font-bold text-warning-text">{k.off}</span>}
                      </span>
                      {added.has(k.id) ? (
                        <span className="shrink-0 rounded-full bg-slate-100 px-3 py-1.5 text-xs font-extrabold text-slate-700">Added</span>
                      ) : k.off ? (
                        <button type="button" onClick={onSetup} aria-label={`Switch on ${k.name} in the setup`} className="min-h-[44px] shrink-0 text-[13px] font-extrabold text-teal-700 underline">
                          Switch on
                        </button>
                      ) : (
                        <button type="button" onClick={() => onAdd(k.id)} aria-label={`Add ${k.name}`} className="min-h-[44px] min-w-[72px] shrink-0 rounded-[10px] border border-teal-700 text-[13px] font-extrabold text-teal-700 hover:bg-teal-50">
                          Add
                        </button>
                      )}
                    </li>
                  ))}
              </ul>
            </section>
          ))}
        </div>
        <button type="button" onClick={onClose} className={`${PRIMARY} self-end`}>
          Done
        </button>
      </div>
    </ReportDialog>
  );
}
