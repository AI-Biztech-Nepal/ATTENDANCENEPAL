// Ported from admin-web/lib/kpiRoles.ts — keep the two in step (see mobile-app/README.md, "Shared logic").
// KPI roles and targets (KPIs > Roles and targets): which job titles make a role, which KPIs each role has, the monthly
// target for each, and how a number stands against its target. Plain code with no network, so it can be tested on its
// own; the database refuses the same things (ROLES_MIGRATION).

import { KPI_IDS, isKpiOn, kpiLabel, wordsFor, type KpiId, type KpiSettings } from './kpiSettings';
import { isOwnColumn, numberText, onlyOn, ownColumnId, type OwnKpi } from './ownKpi';
import { template, type FormId, type FormSetup } from './kpiForms';
/** A checklist as the roles need it (admin-web/lib/auditLog.ts has the whole one). */
type Checklist = { kind: string; name: string; once_per: 'person' | 'branch' };

export const ROLES_MIGRATION = '20261201150000_kpi_roles.sql';
export const FORM_VALUES_MIGRATION = '20261201180000_kpi_form_values.sql';
export const EVERYONE = 'Everyone else';
export const ROLE_NAME_MAX = 60;
export const ROLE_COLUMNS = 'id, name, job_titles, is_default';
export const PLAN_COLUMNS = 'role_id, applies_from, items';

export type KpiRole = { id: string; name: string; job_titles: string[]; is_default: boolean };
/** One KPI in a role's plan. `at_most` is for the company's own KPIs, where a lower number can be the better one;
 * `branch` counts a form KPI for the person's branch instead of for them. */
export type PlanItem = { kpi: string; target: number | null; at_most?: boolean; branch?: boolean };
export type KpiPlan = { role_id: string; applies_from: string; items: PlanItem[] };
export type Person = { id: string; name: string; designation: string | null; status: string };

// ---------------------------------------------------------------------------
// Roles and people
// ---------------------------------------------------------------------------

/** A job title as it is compared: capitals and outer spaces do not matter. */
export const titleKey = (title: string | null | undefined) => (title ?? '').trim().toLowerCase();

export const active = (people: Person[]) => people.filter(p => p.status === 'active');

/** The job titles of active staff, each once (under its most used spelling), the most common first. */
export function jobTitles(people: Person[]): { title: string; count: number }[] {
  const found = new Map<string, { count: number; spellings: Map<string, number> }>();
  for (const p of active(people)) {
    const key = titleKey(p.designation);
    if (!key) continue;
    const entry = found.get(key) ?? { count: 0, spellings: new Map<string, number>() };
    entry.count += 1;
    const spelling = p.designation!.trim();
    entry.spellings.set(spelling, (entry.spellings.get(spelling) ?? 0) + 1);
    found.set(key, entry);
  }
  return [...found.values()]
    .map(e => ({ title: [...e.spellings].sort((a, b) => b[1] - a[1])[0][0], count: e.count }))
    .sort((a, b) => b.count - a.count || a.title.localeCompare(b.title));
}

/** The roles (not the default) a job title is in: it can be in several. */
export const rolesWithTitle = (roles: KpiRole[], title: string) => roles.filter(r => !r.is_default && r.job_titles.some(t => titleKey(t) === titleKey(title)));

/** A role (not the default) a job title is in. */
export const roleWithTitle = (roles: KpiRole[], title: string) => rolesWithTitle(roles, title)[0];

/** The active people with one of these job titles, by name. */
export function peopleWithTitles(titles: string[], people: Person[]): Person[] {
  const keys = new Set(titles.map(titleKey));
  return active(people).filter(p => keys.has(titleKey(p.designation))).sort((a, b) => a.name.localeCompare(b.name));
}

/** The active people no role takes by their job title: "Everyone else". */
export function peopleWithoutRole(roles: KpiRole[], people: Person[]): Person[] {
  return active(people).filter(p => !roleWithTitle(roles, p.designation ?? '')).sort((a, b) => a.name.localeCompare(b.name));
}

/** What a new role may not be called: a name another role has, or the default role's. */
export function roleNameProblem(name: string, roles: KpiRole[], ownId = ''): string {
  const typed = name.trim();
  if (!typed) return 'Type a name for the role.';
  if (typed.length > ROLE_NAME_MAX) return `Too long (${ROLE_NAME_MAX} characters at most).`;
  const key = typed.toLowerCase();
  if (key === EVERYONE.toLowerCase() || roles.some(r => r.id !== ownId && r.name.trim().toLowerCase() === key)) return 'A role with this name already exists.';
  return '';
}

/** A role for each job title that no role has yet, named after it ("Make a role for each job title"). */
export function rolesFromTitles(roles: KpiRole[], people: Person[]): { name: string; job_titles: string[] }[] {
  const taken = new Set([EVERYONE.toLowerCase(), ...roles.map(r => r.name.trim().toLowerCase())]);
  const made: { name: string; job_titles: string[] }[] = [];
  for (const { title } of jobTitles(people)) {
    const name = title.slice(0, ROLE_NAME_MAX).trim();
    if (roleWithTitle(roles, title) || taken.has(name.toLowerCase())) continue;
    taken.add(name.toLowerCase());
    made.push({ name, job_titles: [title] });
  }
  return made;
}

// ---------------------------------------------------------------------------
// Plans
// ---------------------------------------------------------------------------

/** A role's newest plan: what holds from here on. */
export const latestPlan = (plans: KpiPlan[], roleId: string): KpiPlan | null =>
  plans.filter(p => p.role_id === roleId).sort((a, b) => b.applies_from.localeCompare(a.applies_from))[0] ?? null;

// ---------------------------------------------------------------------------
// The KPIs a role can have
// ---------------------------------------------------------------------------

/** The scale a KPI's target is on. 'ratio' is a percentage that can pass 100 (revenue against budget). */
export type KpiKind = 'percent' | 'ratio' | 'rating' | 'nps' | 'count' | 'minutes' | 'days' | 'number';

export type CatalogueKpi = {
  /** One of the app's KPI ids, a form KPI's (FORM_KPIS or "check:<checklist>"), or "own:<id>" for the company's own. */
  id: string;
  name: string;
  /** The heading it is listed under in "Add a KPI". */
  group: string;
  from: string;
  /** What follows the target box. */
  unit: string;
  kind: KpiKind;
  /** Who it can be counted for: the person only, the person or their branch, or the branch only. */
  scope: 'person' | 'either' | 'branch';
  /** Counted for the branch when it is first added. */
  byBranch: boolean;
  /** What has to be switched on before it can be added; '' when it can. */
  off: string;
};

type FormKpi = {
  name: string;
  /** The KPI data form its numbers come from, and the optional box of that form it needs. */
  form: FormId;
  needs?: 'arrived' | 'booked';
  group: string;
  unit: string;
  kind: KpiKind;
  /** A lower number is the better one. */
  lower?: boolean;
  /** A total that is still growing while the month runs. */
  running?: boolean;
  branchOnly?: boolean;
};

const QUALITY = 'Quality, safety and stock';
const MONEY = 'Money and training';

/** The KPIs worked out from the KPI data forms (kpi_form_values() in the database), besides one for each checklist. */
export const FORM_KPIS: Record<string, FormKpi> = {
  started_on_time: { name: 'Started on time', form: 'sessions', needs: 'booked', group: 'Customers', unit: '% of booked visits', kind: 'percent' },
  waiting_time: { name: 'Waiting time', form: 'sessions', needs: 'arrived', group: 'Customers', unit: 'minutes', kind: 'minutes', lower: true },
  booking_rate: { name: 'Enquiries that became a booking', form: 'enquiries', group: 'Customers', unit: '%', kind: 'percent' },
  reply_time: { name: 'Reply time', form: 'enquiries', group: 'Customers', unit: 'minutes', kind: 'minutes', lower: true },
  complaint_days: { name: 'Days to resolve a complaint', form: 'complaints', group: 'Customers', unit: 'days', kind: 'days', lower: true },
  turnaround_time: { name: 'Turnaround time', form: 'turnaround', group: QUALITY, unit: 'minutes', kind: 'minutes', lower: true },
  stockouts: { name: 'Stock-outs', form: 'stock', group: QUALITY, unit: 'times', kind: 'count', lower: true, running: true },
  incidents: { name: 'Safety incidents', form: 'safety', group: QUALITY, unit: 'incidents', kind: 'count', lower: true, running: true },
  extra_sales: { name: 'Extra sales', form: 'upsells', group: MONEY, unit: 'in sales', kind: 'number', running: true },
  revenue_budget: { name: 'Revenue against budget', form: 'revenue', group: MONEY, unit: '% of budget', kind: 'ratio', running: true, branchOnly: true },
  cost_share: { name: 'Cost as a share of revenue', form: 'revenue', group: MONEY, unit: '% of revenue', kind: 'ratio', lower: true, branchOnly: true },
  training_hours: { name: 'Training hours', form: 'training', group: MONEY, unit: 'hours', kind: 'number', running: true },
};

export const isCheckKpi = (kpi: string) => kpi.startsWith('check:');
export const isFormKpi = (kpi: string) => kpi in FORM_KPIS || isCheckKpi(kpi);
/** The heading and the usual name of a form KPI; a checklist's own name comes with its numbers. */
export const formKpiGroup = (kpi: string) => FORM_KPIS[kpi]?.group ?? QUALITY;
export const lowerIsBetter = (kpi: string) => !!FORM_KPIS[kpi]?.lower;
export const isRunning = (kpi: string) => !!FORM_KPIS[kpi]?.running;
/** Whether a line's target is a ceiling: by the KPI's nature, or as chosen for one of the company's own. */
export const isAtMost = (item: PlanItem) => lowerIsBetter(item.kpi) || !!item.at_most;

/**
 * The plans of a person's roles (in role id order) as one list: each KPI once, where it first comes in. Of two lines for the
 * same KPI the stricter target counts: any target over none, then the lowest "at most" or the highest "at least"; the
 * first on a tie. The same rule as kpi_targets_for() in the database.
 */
export function mergeItems(lists: PlanItem[][]): PlanItem[] {
  const strictness = (i: PlanItem) => (i.target == null ? Infinity : isAtMost(i) ? i.target : -i.target);
  const kept = new Map<string, PlanItem>();
  for (const item of lists.flat()) {
    const had = kept.get(item.kpi);
    if (!had || strictness(item) < strictness(had)) kept.set(item.kpi, item);
  }
  return [...kept.values()];
}

/** The company's KPI data setup and checklists, for the form KPIs. */
export type FormChoices = { setup: FormSetup | null; checklists: Pick<Checklist, 'kind' | 'name' | 'once_per'>[] };

const SHAPE: Record<KpiId, { group: string; from: string; unit: string; kind: KpiKind }> = {
  attendance: { group: 'Attendance and work', from: 'Check-ins', unit: '% present and on time', kind: 'percent' },
  services: { group: 'Attendance and work', from: 'Service log', unit: 'services', kind: 'count' },
  utilisation: { group: 'Attendance and work', from: 'Service log', unit: '% of the working day', kind: 'percent' },
  rebooking: { group: 'Customers', from: 'Service log', unit: '%', kind: 'percent' },
  feedback: { group: 'Customers', from: 'Feedback forms', unit: 'out of 5', kind: 'rating' },
  nps: { group: 'Customers', from: 'Feedback forms', unit: 'from −100 to +100', kind: 'nps' },
  peers: { group: 'Colleagues', from: 'Colleague feedback', unit: 'out of 5', kind: 'rating' },
  manager: { group: 'Colleagues', from: 'Colleague feedback', unit: 'out of 5', kind: 'rating' },
  clevel: { group: 'Colleagues', from: 'Colleague feedback', unit: 'out of 5', kind: 'rating' },
  training: { group: 'Colleagues', from: 'Colleague feedback', unit: 'out of 5', kind: 'rating' },
};

const PERSON = { scope: 'person' as const, byBranch: false, off: '' };

/** The KPIs this company uses, under the names it gave them: the app's (those it has not switched off), those from its
 * data forms (when `forms` is given), then its own. */
export function catalogue(settings: KpiSettings, own: OwnKpi[], forms?: FormChoices): CatalogueKpi[] {
  const words = wordsFor(settings.word);
  const builtIn = (Object.keys(SHAPE) as KpiId[])
    .filter(id => isKpiOn(id, settings))
    .map(id => ({ id, name: kpiLabel(id, settings), ...SHAPE[id], ...PERSON, group: words.t(SHAPE[id].group) }))
    // The company's own name for the log ("Session log" in a spa).
    .map(k => (k.id === 'rebooking' || k.id === 'services' || k.id === 'utilisation' ? { ...k, from: forms?.setup?.forms.sessions.name ?? k.from } : k));
  const mine = onlyOn(own).map(k => ({ id: ownColumnId(k.id), name: k.name, group: 'Your own', from: 'Typed in each month', unit: '', kind: 'number' as const, ...PERSON }));
  return [...builtIn, ...(forms ? formCatalogue(settings, forms) : []), ...mine];
}

function formCatalogue(settings: KpiSettings, { setup, checklists }: FormChoices): CatalogueKpi[] {
  const words = wordsFor(settings.word);
  const formName = (id: FormId) => setup?.forms[id].name ?? template('general').forms[id].name;
  const switchedOff = (id: FormId) => (setup?.forms[id].on ? '' : `${formName(id)} is switched off`);
  return [
    ...Object.entries(FORM_KPIS).map(([id, k]) => ({
      id,
      name: k.name,
      group: words.t(k.group),
      from: formName(k.form),
      unit: k.unit,
      kind: k.kind,
      scope: k.branchOnly ? ('branch' as const) : ('either' as const),
      // Without "who received them" nobody has a waiting time of their own.
      byBranch: !!k.branchOnly || (id === 'waiting_time' && !!setup && !setup.ask.receiver),
      off: switchedOff(k.form) || (k.needs && !setup?.ask[k.needs] ? `${formName(k.form)} does not ask the ${k.needs === 'booked' ? 'booked' : 'arrival'} time` : ''),
    })),
    ...checklists.map(c => ({
      id: `check:${c.kind}`,
      name: c.name,
      group: words.t(QUALITY),
      from: formName('audits'),
      unit: '%',
      kind: 'percent' as const,
      scope: 'either' as const,
      byBranch: c.once_per === 'branch',
      off: switchedOff('audits'),
    })),
  ];
}

/** Where a KPI's numbers come from, in the company's own words. A checklist missing from `kpis` is on the checklists' form. */
export function sourceOf(kpi: string, kpis: CatalogueKpi[], setup: FormSetup | null): string {
  return kpis.find(k => k.id === kpi)?.from ?? (isCheckKpi(kpi) ? (setup?.forms.audits.name ?? template('general').forms.audits.name) : '');
}

// ---------------------------------------------------------------------------
// Targets as typed
// ---------------------------------------------------------------------------

/** A KPI's line in the editor: the target is the text in its box. */
export type DraftItem = { kpi: string; target: string; atMost: boolean; branch: boolean };

export const draftItems = (items: PlanItem[]): DraftItem[] =>
  items.map(i => ({ kpi: i.kpi, target: i.target == null ? '' : String(i.target), atMost: !!i.at_most, branch: !!i.branch }));

const RANGES: Record<KpiKind, { min: number; max: number; whole: boolean; message: string }> = {
  percent: { min: 0, max: 100, whole: false, message: 'Type a number from 0 to 100.' },
  ratio: { min: 0, max: 1000, whole: false, message: 'Type a number from 0 to 1000.' },
  minutes: { min: 0, max: 999999999.99, whole: false, message: 'Type a number of minutes, 0 or more.' },
  days: { min: 0, max: 999999999.99, whole: false, message: 'Type a number of days, 0 or more.' },
  rating: { min: 1, max: 5, whole: false, message: 'Type a number from 1 to 5.' },
  nps: { min: -100, max: 100, whole: true, message: 'Type a whole number from -100 to 100.' },
  count: { min: 0, max: 999999999, whole: true, message: 'Type a whole number, 0 or more.' },
  number: { min: 0, max: 999999999.99, whole: false, message: 'Type a number, 0 or more.' },
};

/** What is wrong with the text in a target box, or ''. An empty box is no target. */
export function targetProblem(kind: KpiKind, text: string): string {
  const typed = text.trim();
  if (!typed) return '';
  const r = RANGES[kind];
  const n = /^-?[0-9]{1,9}(\.[0-9]{1,2})?$/.test(typed) ? Number(typed) : NaN;
  return n >= r.min && n <= r.max && (!r.whole || Number.isInteger(n)) ? '' : r.message;
}

/** The items to save (check each box with targetProblem first). */
export const planItems = (items: DraftItem[]): PlanItem[] =>
  items.map(i => ({ kpi: i.kpi, target: i.target.trim() ? Number(i.target.trim()) : null, ...(i.atMost ? { at_most: true } : {}), ...(i.branch ? { branch: true } : {}) }));

/** The same KPIs with the same targets, whatever order they are listed in. */
export function sameItems(a: PlanItem[], b: PlanItem[]): boolean {
  const key = (items: PlanItem[]) => JSON.stringify(items.map(i => [i.kpi, i.target, !!i.at_most, !!i.branch]).sort((x, y) => String(x[0]).localeCompare(String(y[0]))));
  return key(a) === key(b);
}

// ---------------------------------------------------------------------------
// A number against its target
// ---------------------------------------------------------------------------

export type Standing = 'met' | 'below' | 'above' | 'progress' | 'nodata';

/**
 * How a month's number stands. `running` is for a total that is still growing (services in a month not over): short of an
 * "at least" it is in progress rather than below, and within an "at most" it is in progress rather than met.
 */
export function standing(value: number | null, target: number, atMost: boolean, running = false): Standing {
  if (value == null) return 'nodata';
  if (atMost) return value > target ? 'above' : running ? 'progress' : 'met';
  return value >= target ? 'met' : running ? 'progress' : 'below';
}

export const STANDING_TEXT: Record<Standing, string> = { met: 'Met', below: 'Below target', above: 'Above target', progress: 'In progress', nodata: 'No data' };

/** "Target: at least 95%", "Target: at most 30". */
export function targetText(kind: KpiKind, target: number, atMost: boolean): string {
  const after: Partial<Record<KpiKind, string>> = { percent: '%', ratio: '%', rating: ' out of 5', minutes: ' minutes', days: target === 1 ? ' day' : ' days' };
  return `Target: ${atMost ? 'at most' : 'at least'} ${numberText(target)}${after[kind] ?? ''}`;
}

/** What each KPI is measured on (the company's own are plain numbers). */
export const kindOf = (kpi: string): KpiKind =>
  isOwnColumn(kpi) ? 'number' : isCheckKpi(kpi) ? 'percent' : (FORM_KPIS[kpi]?.kind ?? ((KPI_IDS as readonly string[]).includes(kpi) ? SHAPE[kpi as KpiId].kind : 'number'));

// ---------------------------------------------------------------------------
// A form KPI's month, as a card writes it
// ---------------------------------------------------------------------------

/** One form KPI's month from the database: the figure, the counts behind it, and whose it is ('company': the branch's,
 * where there are no branches). */
export type FormValue = { value: number | null; num: number | null; den: number | null; counted: 'person' | 'branch' | 'company'; label: string; updated?: string };

/** The figure and what follows it: "82%", "12 minutes", "1.5 days". */
export function formFigure(kpi: string, value: number): { big: string; unit: string } {
  const kind = kindOf(kpi);
  if (kind === 'percent') return { big: `${numberText(value)}%`, unit: '' };
  if (kind === 'ratio') return { big: `${numberText(value)}%`, unit: (FORM_KPIS[kpi]?.unit ?? '').replace('% ', '') };
  if (kind === 'minutes') return { big: numberText(value), unit: value === 1 ? 'minute' : 'minutes' };
  if (kind === 'days') return { big: numberText(value), unit: value === 1 ? 'day' : 'days' };
  return { big: numberText(value), unit: kpi === 'training_hours' ? (value === 1 ? 'hour' : 'hours') : '' };
}

/** The line under the figure saying what it was worked out from, and whose it is. */
export function formDetail(kpi: string, v: FormValue): string {
  const n = v.den ?? 0;
  const of = (one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const from: Record<string, () => string> = {
    started_on_time: () => `${v.num} of ${of('booked visit', 'booked visits')}`,
    waiting_time: () => `average of ${of('visit', 'visits')}`,
    booking_rate: () => `${v.num} of ${of('answered enquiry', 'answered enquiries')}`,
    reply_time: () => `average of ${of('reply', 'replies')}`,
    complaint_days: () => `average of ${of('resolved complaint', 'resolved complaints')}`,
    turnaround_time: () => `average of ${of('turnaround', 'turnarounds')}`,
    extra_sales: () => `from ${of('sale', 'sales')}`,
    training_hours: () => (v.counted === 'person' ? `from ${of('training', 'trainings')}` : 'average for each person'),
  };
  const basis = isCheckKpi(kpi) ? `from ${of('check', 'checks')}` : (from[kpi]?.() ?? '');
  const whose = { person: '', branch: 'for the branch', company: 'for the whole company' }[v.counted];
  return [basis, whose].filter(Boolean).join(' · ');
}

/** The company's settings narrowed to a role's KPIs: the others count as switched off, so every card follows. */
export const settingsForRole = (settings: KpiSettings, kpis: Set<string> | null): KpiSettings =>
  kpis ? { ...settings, off: KPI_IDS.filter(id => settings.off.includes(id) || !kpis.has(id)) } : settings;
