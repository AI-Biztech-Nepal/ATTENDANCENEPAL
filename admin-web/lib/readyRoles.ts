// Ready-made roles (KPIs > Roles and targets): four a service business has in some form (who does the work, who receives the
// people served, support staff and the manager), each with its KPIs, and a checklist to score three of them on. They are named
// in the company's own words from its KPI data setup; one set up from "Spa and salon" gets the names and checks of a spa's
// requirements, which no other business is shown. Only the forms the company has switched on are used, and targets are left
// empty. Plain code with no network, so it can be tested on its own.

import type { ChecklistItem } from './auditLog';
import type { FormSetup } from './kpiForms';
import { FORM_KPIS, jobTitles, latestPlan, roleWithTitle, titleKey, type FormChoices, type KpiPlan, type KpiRole, type Person, type PlanItem } from './kpiRoles';
import { KPI_IDS, isKpiOn, kpiLabel, type KpiId, type KpiSettings } from './kpiSettings';

type ListKey = 'work' | 'cleanliness' | 'branch';
export type ReadyChecklist = { key: ListKey; name: string; who: string; once_per: 'person' | 'branch'; items: ChecklistItem[] };

export type ReadyRole = {
  name: string;
  /** Whether a job title (in small letters) belongs in it. */
  takes: (title: string) => boolean;
  /** KPI ids; "list:<key>" is one of the ready checklists. */
  kpis: string[];
  /** Counted for the person's branch instead of for them. */
  branch?: string[];
};

/** Every role has attendance and the four colleague reviews. */
const COLLEAGUES = ['peers', 'manager', 'clevel', 'training'];

const quarters = (...items: string[]) => items.map(item => ({ item, points: 25 }));
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const mentions = (...words: string[]) => (title: string) => words.some(w => title.includes(w.trim().toLowerCase()));

/** The ready roles and their checklists in this company's words. */
export function readySet(setup: FormSetup): { roles: ReadyRole[]; lists: ReadyChecklist[] } {
  const spa = setup.type === 'spa';
  const worker = setup.worker.trim();
  const receiver = setup.receiver.trim();
  const support = spa ? 'Attendant' : 'Support staff';
  const roles: ReadyRole[] = [
    { name: worker, takes: mentions(worker), kpis: ['attendance', 'services', 'utilisation', 'rebooking', 'started_on_time', 'feedback', 'list:work', 'extra_sales', ...COLLEAGUES] },
    { name: receiver, takes: mentions(receiver, 'reception', 'front desk'), kpis: ['attendance', 'feedback', 'waiting_time', 'booking_rate', 'reply_time', 'extra_sales', ...COLLEAGUES] },
    { name: support, takes: spa ? mentions('attendant', 'housekeep') : mentions('attendant', 'housekeep', 'cleaner', 'support staff'), kpis: ['attendance', 'list:cleanliness', 'turnaround_time', 'stockouts', 'incidents', ...COLLEAGUES] },
    {
      name: 'Manager',
      // Only a branch's manager: an HR or accounts manager is not scored on the branch.
      takes: t => /^((spa|branch|outlet|shop|store) )?manager$/.test(t),
      kpis: ['attendance', 'list:branch', 'complaint_days', 'revenue_budget', 'cost_share', 'training_hours', ...COLLEAGUES],
      branch: ['complaint_days', 'training_hours'],
    },
  ];
  const lists: ReadyChecklist[] = [
    spa
      ? { key: 'work', name: 'Hygiene compliance', who: worker, once_per: 'person', items: quarters('Hands cleaned before and after each session', 'Fresh linen and towels', 'Tools and products clean and closed', 'Treatment room wiped down') }
      : { key: 'work', name: 'Work quality', who: worker, once_per: 'person', items: quarters('Work done as agreed', 'Work area left clean and tidy', 'Tools and equipment checked', 'Records filled in') },
    { key: 'cleanliness', name: 'Cleanliness', who: support, once_per: 'person', items: quarters('Floors and surfaces clean', 'Washrooms clean and stocked', spa ? 'Towels and linen stocked' : 'Supplies stocked', 'Bins emptied') },
    { key: 'branch', name: spa ? 'Outlet audit' : 'Branch audit', who: 'Manager', once_per: 'branch', items: quarters(spa ? 'Reception tidy and ready' : 'Entrance and waiting area tidy', 'Fire exits clear', 'First aid box complete', 'Records up to date') },
  ];
  // Two words alike (or one that is "Manager") make one role.
  return { roles: roles.filter((r, i) => roles.findIndex(x => sameName(x.name, r.name)) === i), lists };
}

/** The ready roles still to be made: not there by name, or there with no KPIs yet (a run that stopped half way). */
export const rolesToMake = (roles: KpiRole[], plans: KpiPlan[], setup: FormSetup) =>
  readySet(setup)
    .roles.map(ready => ({ ready, existing: roles.find(r => !r.is_default && sameName(r.name, ready.name)) ?? null }))
    .filter(x => !x.existing || !latestPlan(plans, x.existing.id));

/** Whether a KPI's data form is switched off here, or does not ask the time the KPI needs. */
function formMissing(kpi: string, setup: FormSetup): boolean {
  if (kpi.startsWith('list:')) return !setup.forms.audits.on;
  if (kpi === 'rebooking') return !setup.forms.sessions.on;
  const form = FORM_KPIS[kpi];
  return !!form && (!setup.forms[form.form].on || (!!form.needs && !setup.ask[form.needs]));
}

const switchedOff = (kpi: string, settings: KpiSettings) => (KPI_IDS as readonly string[]).includes(kpi) && !isKpiOn(kpi as KpiId, settings);

export type ReadyWork = {
  /** Each role to make (or to give its KPIs), with the job titles a new one starts with. */
  roles: { ready: ReadyRole; existing: KpiRole | null; titles: string[] }[];
  /** Checklists the company does not have yet, by name. */
  lists: ReadyChecklist[];
  /** KPIs left out because their form is off. */
  leftOut: string[];
  /** Matching job titles that are in another role, and stay there. */
  taken: string[];
};

export function readyWork(roles: KpiRole[], plans: KpiPlan[], people: Person[], setup: FormSetup, checklists: FormChoices['checklists'], settings: KpiSettings): ReadyWork {
  const taken: string[] = [];
  const placed = new Set<string>();
  const make = rolesToMake(roles, plans, setup).map(({ ready, existing }) => {
    const titles: string[] = [];
    if (!existing) {
      for (const { title } of jobTitles(people)) {
        const key = titleKey(title);
        if (placed.has(key) || !ready.takes(key)) continue;
        placed.add(key);
        if (roleWithTitle(roles, title)) taken.push(title);
        else titles.push(title);
      }
    }
    return { ready, existing, titles };
  });
  const kpis = [...new Set(make.flatMap(m => m.ready.kpis))].filter(k => !switchedOff(k, settings));
  const all = readySet(setup).lists;
  const lists = all.filter(l => kpis.includes(`list:${l.key}`) && !formMissing(`list:${l.key}`, setup) && !checklists.some(c => sameName(c.name, l.name)));
  const nameOf = (kpi: string) => (kpi.startsWith('list:') ? all.find(l => `list:${l.key}` === kpi)!.name : (FORM_KPIS[kpi]?.name ?? kpiLabel(kpi as KpiId, settings)));
  return { roles: make, lists, leftOut: kpis.filter(k => formMissing(k, setup)).map(nameOf), taken };
}

/** A ready role's KPIs as a plan, with no targets. `checklists` are the company's, the new ones included. */
export function readyItems(ready: ReadyRole, checklists: FormChoices['checklists'], settings: KpiSettings, setup: FormSetup): PlanItem[] {
  const all = readySet(setup).lists;
  return ready.kpis.flatMap(kpi => {
    if (switchedOff(kpi, settings) || formMissing(kpi, setup)) return [];
    if (kpi.startsWith('list:')) {
      const want = all.find(l => `list:${l.key}` === kpi)!;
      const have = checklists.find(c => sameName(c.name, want.name));
      return have ? [{ kpi: `check:${have.kind}`, target: null, ...(have.once_per === 'branch' ? { branch: true } : {}) }] : [];
    }
    // Without "who received them" nobody has a waiting time of their own.
    const branch = ready.branch?.includes(kpi) || FORM_KPIS[kpi]?.branchOnly || (kpi === 'waiting_time' && !setup.ask.receiver);
    return [{ kpi, target: null, ...(branch ? { branch: true } : {}) }];
  });
}

/** What the question before adding says. */
export function readyQuestion(work: ReadyWork): string {
  const list = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names.join(''));
  return [
    `This adds the KPIs of ${list(work.roles.map(r => r.ready.name))}, with no targets.`,
    work.lists.length ? `New checklists: ${list(work.lists.map(l => l.name))}.` : '',
    work.leftOut.length ? `Left out, as their forms are off in KPI data: ${list(work.leftOut)}.` : '',
    work.taken.length ? `These job titles are in other roles and stay there: ${list(work.taken)}.` : '',
  ]
    .filter(Boolean)
    .join(' ');
}
