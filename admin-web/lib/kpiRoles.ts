// KPI roles and targets (KPIs > Roles and targets): which job titles make a role, which KPIs each role has, the monthly
// target for each, and how a number stands against its target. Plain code with no network, so it can be tested on its
// own; the database refuses the same things (ROLES_MIGRATION).

import { KPI_IDS, isKpiOn, kpiLabel, wordsFor, type KpiId, type KpiSettings } from './kpiSettings';
import { onlyOn, ownColumnId, type OwnKpi } from './ownKpi';

export const ROLES_MIGRATION = '20261201150000_kpi_roles.sql';
export const EVERYONE = 'Everyone else';
export const ROLE_NAME_MAX = 60;
export const ROLE_COLUMNS = 'id, name, job_titles, is_default';
export const PLAN_COLUMNS = 'role_id, applies_from, items';

export type KpiRole = { id: string; name: string; job_titles: string[]; is_default: boolean };
/** One KPI in a role's plan. `at_most` is for the company's own KPIs, where a lower number can be the better one. */
export type PlanItem = { kpi: string; target: number | null; at_most?: boolean };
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

/** The role (not the default) a job title is in. */
export const roleWithTitle = (roles: KpiRole[], title: string) => roles.find(r => !r.is_default && r.job_titles.some(t => titleKey(t) === titleKey(title)));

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

/** The scale a KPI's target is on. */
export type KpiKind = 'percent' | 'rating' | 'nps' | 'count' | 'number';

export type CatalogueKpi = {
  /** One of the app's KPI ids, or "own:<id>" for the company's own. */
  id: string;
  name: string;
  /** The heading it is listed under in "Add a KPI". */
  group: string;
  from: string;
  /** What follows the target box. */
  unit: string;
  kind: KpiKind;
};

const SHAPE: Record<KpiId, { group: string; from: string; unit: string; kind: KpiKind }> = {
  attendance: { group: 'Attendance and work', from: 'Check-ins', unit: '% present and on time', kind: 'percent' },
  services: { group: 'Attendance and work', from: 'Tasks', unit: 'services', kind: 'count' },
  utilisation: { group: 'Attendance and work', from: 'Tasks', unit: '% of tasks done', kind: 'percent' },
  rebooking: { group: 'Customers', from: 'Imported bookings', unit: '%', kind: 'percent' },
  feedback: { group: 'Customers', from: 'Feedback forms', unit: 'out of 5', kind: 'rating' },
  nps: { group: 'Customers', from: 'Feedback forms', unit: 'from −100 to +100', kind: 'nps' },
  peers: { group: 'Colleagues', from: 'Colleague feedback', unit: 'out of 5', kind: 'rating' },
  manager: { group: 'Colleagues', from: 'Colleague feedback', unit: 'out of 5', kind: 'rating' },
  clevel: { group: 'Colleagues', from: 'Colleague feedback', unit: 'out of 5', kind: 'rating' },
  training: { group: 'Colleagues', from: 'Colleague feedback', unit: 'out of 5', kind: 'rating' },
};

/** The KPIs this company uses, under the names it gave them: the app's (those it has not switched off), then its own. */
export function catalogue(settings: KpiSettings, own: OwnKpi[]): CatalogueKpi[] {
  const words = wordsFor(settings.word);
  const builtIn = (Object.keys(SHAPE) as KpiId[])
    .filter(id => isKpiOn(id, settings))
    .map(id => ({ id, name: kpiLabel(id, settings), ...SHAPE[id], group: words.t(SHAPE[id].group) }));
  return [...builtIn, ...onlyOn(own).map(k => ({ id: ownColumnId(k.id), name: k.name, group: 'Your own', from: 'Typed in each month', unit: '', kind: 'number' as const }))];
}

// ---------------------------------------------------------------------------
// Targets as typed
// ---------------------------------------------------------------------------

/** A KPI's line in the editor: the target is the text in its box. */
export type DraftItem = { kpi: string; target: string; atMost: boolean };

export const draftItems = (items: PlanItem[]): DraftItem[] => items.map(i => ({ kpi: i.kpi, target: i.target == null ? '' : String(i.target), atMost: !!i.at_most }));

const RANGES: Record<KpiKind, { min: number; max: number; whole: boolean; message: string }> = {
  percent: { min: 0, max: 100, whole: false, message: 'Type a number from 0 to 100.' },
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
  items.map(i => ({ kpi: i.kpi, target: i.target.trim() ? Number(i.target.trim()) : null, ...(i.atMost ? { at_most: true } : {}) }));

/** The same KPIs with the same targets, whatever order they are listed in. */
export function sameItems(a: PlanItem[], b: PlanItem[]): boolean {
  const key = (items: PlanItem[]) => JSON.stringify(items.map(i => [i.kpi, i.target, !!i.at_most]).sort((x, y) => String(x[0]).localeCompare(String(y[0]))));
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
  const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(target);
  return `Target: ${atMost ? 'at most' : 'at least'} ${number}${kind === 'percent' ? '%' : kind === 'rating' ? ' out of 5' : ''}`;
}

/** What each of the app's KPIs is measured on (the company's own are plain numbers). */
export const kindOf = (kpi: string): KpiKind => ((KPI_IDS as readonly string[]).includes(kpi) ? SHAPE[kpi as KpiId].kind : 'number');

/** The company's settings narrowed to a role's KPIs: the others count as switched off, so every card follows. */
export const settingsForRole = (settings: KpiSettings, kpis: Set<string> | null): KpiSettings =>
  kpis ? { ...settings, off: KPI_IDS.filter(id => settings.off.includes(id) || !kpis.has(id)) } : settings;
