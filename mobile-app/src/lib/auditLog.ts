// Ported from admin-web/lib/auditLog.ts (all of it; the phone does not edit checklists, so the checklist-draft parts go unused) — keep the two in step (see mobile-app/README.md, "Shared logic").
import { inSentence } from './kpiForms';

// The checklists (KPI data; each company names the page and makes its own): what a checklist and a typed check must
// look like. The database refuses the same things (SETUP_MIGRATION and AUDITS_MIGRATION).

export const AUDITS_MIGRATION = '20261130170000_kpi_audits.sql';
export const AUDIT_COLUMNS = 'id, kind, employee_id, branch_id, audit_date, lines, points_earned, points_possible, entered_by_name, created_at';
export const CHECKLIST_COLUMNS = 'kind, name, who, once_per, items';

export const MAX_ITEMS = 50;
export const ITEM_MAX = 200;
export const POINTS_MAX = 1000;
export const NAME_MAX = 60;

export type ChecklistItem = { item: string; points: number };
export type AuditLine = { item: string; possible: number; earned: number };

export type Checklist = {
  /** The checklist's key. */
  kind: string;
  name: string;
  /** What the company calls the person checked. */
  who: string;
  /** Whether it is done once a day for each person, or once a day for each branch. */
  once_per: 'person' | 'branch';
  items: ChecklistItem[];
};

export type AuditRow = {
  id: string;
  kind: string;
  employee_id: string;
  branch_id: string | null;
  audit_date: string;
  lines: AuditLine[];
  points_earned: number;
  points_possible: number;
  entered_by_name: string | null;
  created_at: string;
};

/** What is typed: one box of earned points per line. */
export type AuditDraft = { date: string; outlet: string; person: string; earned: string[] };
export type AuditProblem = { field: 'date' | 'outlet' | 'person' | number; message: string };

export const emptyAudit = (date: string): AuditDraft => ({ date, outlet: '', person: '', earned: [] });

const whole = (text: string) => (/^[0-9]{1,6}$/.test(text.trim()) ? Number(text.trim()) : null);

/** What is wrong with a typed points box, or '' when it is empty or fine (so it can be shown while typing). */
export function earnedProblem(text: string, possible: number): string {
  if (!text.trim()) return '';
  const n = whole(text);
  if (n == null) return 'Whole numbers only.';
  return n > possible ? `Not more than ${possible}.` : '';
}

/** The first thing wrong with a typed check, or null. `lines` are the items being scored. */
export function auditProblem(d: AuditDraft, lines: { possible: number }[], today: string, needsBranch: boolean, who: string): AuditProblem | null {
  const bad = (field: AuditProblem['field'], message: string) => ({ field, message });
  if (!d.date) return bad('date', 'Pick the date.');
  if (d.date > today) return bad('date', 'That date is in the future.');
  if (needsBranch && !d.outlet) return bad('outlet', 'Pick the branch.');
  if (!d.person) return bad('person', `Pick the ${inSentence(who)}.`);
  for (let i = 0; i < lines.length; i++) {
    const text = d.earned[i] ?? '';
    if (!text.trim()) return bad(i, 'Type the points earned.');
    const wrong = earnedProblem(text, lines[i].possible);
    if (wrong) return bad(i, wrong);
  }
  return null;
}

/** The row to send for a check that passed auditProblem(). The totals are the database's to add up. */
export const auditRow = (kind: string, d: AuditDraft, lines: { item: string; possible: number }[]) => ({
  kind,
  audit_date: d.date,
  branch_id: d.outlet || null,
  employee_id: d.person,
  lines: lines.map((l, i): AuditLine => ({ item: l.item, possible: l.possible, earned: Number(d.earned[i].trim()) })),
});

export const auditDraft = (r: AuditRow): AuditDraft => ({ date: r.audit_date, outlet: r.branch_id ?? '', person: r.employee_id, earned: r.lines.map(l => String(l.earned)) });

export type ChecklistDraft = { name: string; who: string; once_per: Checklist['once_per']; rows: { item: string; points: string }[] };

export const checklistDraft = (c: Checklist | null): ChecklistDraft =>
  c
    ? { name: c.name, who: c.who, once_per: c.once_per, rows: c.items.map(i => ({ item: i.item, points: String(i.points) })) }
    : { name: '', who: '', once_per: 'person', rows: [{ item: '', points: '' }] };

/** A typed checklist as it is stored, or the first thing wrong with it. Rows left completely empty are dropped. */
export function readChecklist(d: ChecklistDraft): { value: Omit<Checklist, 'kind'> | null; problem: string } {
  const bad = (problem: string) => ({ value: null, problem });
  const name = d.name.trim();
  const who = d.who.trim();
  if (!name) return bad('Type the checklist name.');
  if (name.length > NAME_MAX) return bad(`The name is too long (${NAME_MAX} characters at most).`);
  if (!who) return bad('Type who is checked.');
  if (who.length > NAME_MAX) return bad(`"Who is checked" is too long (${NAME_MAX} characters at most).`);
  const filled = d.rows.map((r, i) => ({ item: r.item.trim(), points: r.points.trim(), n: i + 1 })).filter(r => r.item || r.points);
  if (filled.length === 0) return bad('Add at least one item.');
  if (filled.length > MAX_ITEMS) return bad(`${MAX_ITEMS} items at most.`);
  for (const r of filled) {
    if (!r.item) return bad(`Row ${r.n}: type the item.`);
    if (r.item.length > ITEM_MAX) return bad(`Row ${r.n}: the item is too long (${ITEM_MAX} characters at most).`);
    const points = whole(r.points);
    if (points == null || points < 1 || points > POINTS_MAX) return bad(`Row ${r.n}: the points possible must be a whole number from 1 to ${POINTS_MAX}.`);
  }
  return { value: { name, who, once_per: d.once_per, items: filled.map(r => ({ item: r.item, points: Number(r.points) })) }, problem: '' };
}
