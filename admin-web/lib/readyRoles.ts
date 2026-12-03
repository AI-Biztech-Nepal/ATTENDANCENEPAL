// Ready-made roles for a spa (KPIs > Roles and targets): the four roles of the owner's requirements, each with the KPIs the
// requirements give it, and the three checklists some of them are scored on. Offered only to a company whose KPI data setup
// starts from "Spa and salon", so no other business is shown a spa's words. Targets are left empty. Plain code with no
// network, so it can be tested on its own.

import type { ChecklistItem } from './auditLog';
import { template, type FormId, type FormSetup } from './kpiForms';
import { FORM_KPIS, jobTitles, latestPlan, roleWithTitle, titleKey, type FormChoices, type KpiPlan, type KpiRole, type Person, type PlanItem } from './kpiRoles';
import { KPI_IDS, isKpiOn, type KpiId, type KpiSettings } from './kpiSettings';

type ListKey = 'hygiene' | 'cleanliness' | 'outlet';
export type ReadyChecklist = { key: ListKey; name: string; who: string; once_per: 'person' | 'branch'; items: ChecklistItem[] };

const quarters = (...items: string[]) => items.map(item => ({ item, points: 25 }));

/** Starting items, for the company to change under KPI data. */
export const READY_CHECKLISTS: ReadyChecklist[] = [
  { key: 'hygiene', name: 'Hygiene compliance', who: 'Therapist', once_per: 'person', items: quarters('Hands cleaned before and after each session', 'Fresh linen and towels', 'Tools and products clean and closed', 'Treatment room wiped down') },
  { key: 'cleanliness', name: 'Cleanliness', who: 'Attendant', once_per: 'person', items: quarters('Floors and surfaces clean', 'Washrooms clean and stocked', 'Towels and linen stocked', 'Bins emptied') },
  { key: 'outlet', name: 'Outlet audit', who: 'Manager', once_per: 'branch', items: quarters('Reception tidy and ready', 'Fire exits clear', 'First aid box complete', 'Records up to date') },
];

/** Every role has attendance and the four colleague reviews. */
const COLLEAGUES = ['peers', 'manager', 'clevel', 'training'];

export type ReadyRole = {
  name: string;
  /** Whether a job title (in small letters) belongs in it. */
  takes: (title: string) => boolean;
  /** KPI ids; "list:<key>" is one of the checklists above. */
  kpis: string[];
  /** Counted for the person's branch instead of for them. */
  branch?: string[];
};

export const READY_ROLES: ReadyRole[] = [
  { name: 'Therapist', takes: t => t.includes('therapist'), kpis: ['attendance', 'services', 'utilisation', 'rebooking', 'started_on_time', 'feedback', 'list:hygiene', 'extra_sales', ...COLLEAGUES] },
  { name: 'Front desk', takes: t => t.includes('front desk') || t.includes('reception'), kpis: ['attendance', 'feedback', 'waiting_time', 'booking_rate', 'reply_time', 'extra_sales', ...COLLEAGUES] },
  { name: 'Attendant', takes: t => t.includes('attendant') || t.includes('housekeep'), kpis: ['attendance', 'list:cleanliness', 'turnaround_time', 'stockouts', 'incidents', ...COLLEAGUES] },
  {
    name: 'Manager',
    // Only an outlet's manager: an HR or accounts manager is not scored on the outlet.
    takes: t => /^((spa|branch|outlet) )?manager$/.test(t),
    kpis: ['attendance', 'list:outlet', 'complaint_days', 'revenue_budget', 'cost_share', 'training_hours', ...COLLEAGUES],
    branch: ['complaint_days', 'training_hours'],
  },
];

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The ready roles still to be made: not there by name, or there with no KPIs yet (a run that stopped half way). */
export const rolesToMake = (roles: KpiRole[], plans: KpiPlan[]) =>
  READY_ROLES.map(ready => ({ ready, existing: roles.find(r => !r.is_default && sameName(r.name, ready.name)) ?? null })).filter(x => !x.existing || !latestPlan(plans, x.existing.id));

/** The data form a KPI's numbers come from, if any. */
const formOf = (kpi: string): FormId | null => (kpi.startsWith('list:') ? 'audits' : kpi === 'rebooking' ? 'sessions' : kpi === 'feedback' ? 'feedback' : (FORM_KPIS[kpi]?.form ?? null));

export type ReadyWork = {
  /** Each role to make (or to give its KPIs), with the job titles a new one starts with. */
  roles: { ready: ReadyRole; existing: KpiRole | null; titles: string[] }[];
  /** Checklists the company does not have yet, by name. */
  lists: ReadyChecklist[];
  /** The form setup to save, with what is needed switched on; null when nothing has to change. */
  setup: FormSetup | null;
  switchedOn: string[];
  /** Matching job titles that are in another role, and stay there. */
  taken: string[];
};

export function readyWork(roles: KpiRole[], plans: KpiPlan[], people: Person[], setup: FormSetup, checklists: FormChoices['checklists']): ReadyWork {
  const taken: string[] = [];
  const make = rolesToMake(roles, plans).map(({ ready, existing }) => {
    const titles: string[] = [];
    if (!existing) {
      for (const { title } of jobTitles(people)) {
        if (!ready.takes(titleKey(title))) continue;
        if (roleWithTitle(roles, title)) taken.push(title);
        else titles.push(title);
      }
    }
    return { ready, existing, titles };
  });
  const kpis = make.flatMap(m => m.ready.kpis);
  const lists = READY_CHECKLISTS.filter(l => kpis.includes(`list:${l.key}`) && !checklists.some(c => sameName(c.name, l.name)));

  const forms = { ...setup.forms };
  const ask = { ...setup.ask };
  const switchedOn: string[] = [];
  for (const id of new Set(kpis.map(formOf).filter((f): f is FormId => !!f))) {
    if (forms[id].on) continue;
    forms[id] = { on: true, name: forms[id].name || template('spa').forms[id].name };
    switchedOn.push(forms[id].name);
  }
  // "Started on time" needs the booked time, waiting time the arrival.
  for (const [kpi, box, words] of [['started_on_time', 'booked', 'booked time'], ['waiting_time', 'arrived', 'arrival time']] as const) {
    if (!kpis.includes(kpi) || ask[box]) continue;
    ask[box] = true;
    switchedOn.push(`the ${words}`);
  }
  return { roles: make, lists, setup: switchedOn.length ? { ...setup, forms, ask } : null, switchedOn, taken };
}

/** A ready role's KPIs as a plan, with no targets. `lists` are the company's checklists, the new ones included. KPIs the company has
 * switched off in its settings are left out. */
export function readyItems(ready: ReadyRole, lists: FormChoices['checklists'], settings: KpiSettings, setup: FormSetup): PlanItem[] {
  return ready.kpis.flatMap(kpi => {
    if (kpi.startsWith('list:')) {
      const want = READY_CHECKLISTS.find(l => `list:${l.key}` === kpi)!;
      const have = lists.find(c => sameName(c.name, want.name));
      return have ? [{ kpi: `check:${have.kind}`, target: null, ...(have.once_per === 'branch' ? { branch: true } : {}) }] : [];
    }
    if ((KPI_IDS as readonly string[]).includes(kpi) && !isKpiOn(kpi as KpiId, settings)) return [];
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
    work.switchedOn.length ? `Switched on in KPI data: ${list(work.switchedOn)}.` : '',
    work.taken.length ? `These job titles are in other roles and stay there: ${list(work.taken)}.` : '',
  ]
    .filter(Boolean)
    .join(' ');
}
