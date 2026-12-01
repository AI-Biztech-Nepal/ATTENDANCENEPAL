// Ported from admin-web/lib/kpiForms.ts — keep the two in step (see mobile-app/README.md, "Shared logic").
// KPI data for any company (app/(admin)/kpi-data): the forms there are, the templates a company can start from, and its
// own words. Plain code with no network, so it can be tested on its own; useFormSetup() reads the saved row.

import { PEOPLE_WORDS, wordsFor, type PeopleWord } from './kpiSettings';

export const SETUP_MIGRATION = '20261130190000_kpi_any_company.sql';

export const FORM_IDS = ['sessions', 'feedback', 'audits', 'upsells', 'enquiries', 'turnaround', 'stock', 'safety', 'complaints', 'revenue', 'training'] as const;
export type FormId = (typeof FORM_IDS)[number];

export type BusinessType = 'general' | 'spa' | 'blank';
export const BUSINESS_TYPES: { id: BusinessType; title: string }[] = [
  { id: 'general', title: 'General business' },
  { id: 'spa', title: 'Spa and salon' },
  { id: 'blank', title: 'Start empty' },
];

export const WORD_MAX = 40;
export const FORM_NAME_MAX = 60;

export type FormSetup = {
  type: BusinessType;
  /** The people served. Saved with the other KPI settings, so every KPI page uses the same word. */
  people: PeopleWord;
  /** The person who does the work, who receives the people served, and one visit. */
  worker: string;
  receiver: string;
  visit: string;
  forms: Record<FormId, { on: boolean; name: string }>;
  /** The optional boxes of the session log. */
  ask: { arrived: boolean; booked: boolean; receiver: boolean };
  /** Whether every extra sale must belong to a visit in the session log (when that log is used). */
  saleNeedsVisit: boolean;
};

const NAMES: Record<FormId, string> = {
  sessions: 'Service log',
  feedback: 'Customer feedback',
  audits: 'Checklists',
  upsells: 'Extra sales',
  enquiries: 'Enquiry log',
  turnaround: 'Turnaround log',
  stock: 'Stock log',
  safety: 'Safety log',
  complaints: 'Complaints log',
  revenue: 'Revenue, budget and cost',
  training: 'Training hours',
};

const TEMPLATES: Record<BusinessType, { people: PeopleWord; worker: string; receiver: string; visit: string; on: readonly FormId[]; names: Partial<Record<FormId, string>> }> = {
  general: { people: 'customer', worker: 'Staff member', receiver: 'Receptionist', visit: 'Service', on: ['sessions', 'feedback', 'audits', 'enquiries', 'safety', 'complaints', 'training'], names: {} },
  // The spa's own requirements file: its words, its names and all of its forms.
  spa: {
    people: 'guest',
    worker: 'Therapist',
    receiver: 'Front desk',
    visit: 'Session',
    on: FORM_IDS,
    names: { sessions: 'Session log', feedback: 'Feedback form', audits: 'Audit checklist', upsells: 'Upsell and retail sales', revenue: 'Outlet revenue, budget, cost' },
  },
  blank: { people: 'customer', worker: 'Staff member', receiver: 'Receptionist', visit: 'Service', on: [], names: {} },
};

const formsOf = (make: (id: FormId) => { on: boolean; name: string }) => Object.fromEntries(FORM_IDS.map(id => [id, make(id)])) as FormSetup['forms'];

export function template(type: BusinessType): FormSetup {
  const t = TEMPLATES[type];
  return {
    type,
    people: t.people,
    worker: t.worker,
    receiver: t.receiver,
    visit: t.visit,
    forms: formsOf(id => ({ on: t.on.includes(id), name: t.names[id] ?? NAMES[id] })),
    ask: { arrived: true, booked: true, receiver: true },
    saleNeedsVisit: true,
  };
}

/** A word inside a sentence: "Service advisor" becomes "service advisor", "QA lead" stays as typed. */
export const inSentence = (word: string) => (/^[A-Z](?![A-Z])/.test(word) ? word.charAt(0).toLowerCase() + word.slice(1) : word);

export const plural = (word: string) => (/(s|x|ch|sh)$/i.test(word) ? `${word}es` : /[^aeiou]y$/i.test(word) ? `${word.slice(0, -1)}ies` : `${word}s`);

/** The "What it records" line of a form, in the company's words. */
export function recordsText(id: FormId, s: Pick<FormSetup, 'people' | 'visit'>): string {
  const text: Record<FormId, string> = {
    sessions: `Each ${inSentence(s.visit)} given, with its times`,
    feedback: `Ratings from ${wordsFor(s.people).many}`,
    audits: 'Scored checks that you design',
    upsells: 'Add-ons and product sales',
    enquiries: 'Enquiries and replies',
    turnaround: 'Time to get a room or space ready again',
    stock: 'Items that ran out',
    safety: 'Safety incidents',
    complaints: 'Complaints and when they were resolved',
    revenue: 'Monthly figures for each branch',
    training: 'Training given and who attended',
  };
  return text[id];
}

/** The setup in a saved row. A form the row does not mention is off, under its usual name. */
export function setupFromRow(row: Record<string, unknown>, people: PeopleWord): FormSetup {
  const type = BUSINESS_TYPES.find(t => t.id === row.business_type)?.id ?? 'general';
  const base = template(type);
  const word = (v: unknown, usual: string) => (typeof v === 'string' && v.trim() ? v.trim() : usual);
  const saved = (row.forms && typeof row.forms === 'object' ? row.forms : {}) as Partial<Record<FormId, { on?: unknown; name?: unknown }>>;
  return {
    type,
    people: PEOPLE_WORDS.includes(people) ? people : base.people,
    worker: word(row.worker_word, base.worker),
    receiver: word(row.receiver_word, base.receiver),
    visit: word(row.visit_word, base.visit),
    forms: formsOf(id => ({ on: saved[id]?.on === true, name: word(saved[id]?.name, base.forms[id].name) })),
    ask: { arrived: row.ask_arrived !== false, booked: row.ask_booked !== false, receiver: row.ask_receiver !== false },
    saleNeedsVisit: row.sale_needs_visit !== false,
  };
}

/** What is wrong with a setup, or ''. */
export function setupProblem(s: FormSetup): string {
  for (const [title, value] of [['the person who does the service', s.worker], ['the person who receives them', s.receiver], ['one visit', s.visit]] as const) {
    if (!value.trim()) return `Type a word for ${title}.`;
    if (value.trim().length > WORD_MAX) return `The word for ${title} is too long (${WORD_MAX} characters at most).`;
  }
  for (const id of FORM_IDS) {
    const name = s.forms[id].name.trim();
    if (!name) return `Type a name for "${template(s.type).forms[id].name}".`;
    if (name.length > FORM_NAME_MAX) return `The name "${name.slice(0, 20)}…" is too long (${FORM_NAME_MAX} characters at most).`;
  }
  return '';
}

/** The row to save (the people word is saved separately; the database fills in the company). */
export const setupRow = (s: FormSetup) => ({
  business_type: s.type,
  worker_word: s.worker.trim(),
  receiver_word: s.receiver.trim(),
  visit_word: s.visit.trim(),
  forms: formsOf(id => ({ on: s.forms[id].on, name: s.forms[id].name.trim() })),
  ask_arrived: s.ask.arrived,
  ask_booked: s.ask.booked,
  ask_receiver: s.ask.receiver,
  sale_needs_visit: s.saleNeedsVisit,
});
