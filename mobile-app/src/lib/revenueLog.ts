// Ported from admin-web/lib/revenueLog.ts (all of it) — keep the two in step (see mobile-app/README.md, "Shared logic").
import { readAmount } from './salesLog';

// Revenue, budget and cost (KPI data; each company names the page): one entry per branch per month, or one for the whole
// company where there are no branches. The database refuses the same things (REVENUE_MIGRATION).

export const REVENUE_MIGRATION = '20261201090000_kpi_revenue.sql';
export const REVENUE_COLUMNS = 'id, branch_id, whole_company, period_start, period_end, revenue, budget, cost, entered_by_name, created_at';

export const FIGURES = [
  { field: 'revenue', title: 'Revenue' },
  { field: 'budget', title: 'Budget' },
  { field: 'cost', title: 'Cost' },
] as const;
export type Figure = (typeof FIGURES)[number]['field'];

export type RevenueRow = {
  id: string;
  branch_id: string | null;
  whole_company: boolean;
  period_start: string;
  period_end: string;
  revenue: number | string | null;
  budget: number | string | null;
  cost: number | string | null;
  entered_by_name: string | null;
  created_at: string;
};

/** What is typed in one line's three boxes. */
export type Figures = Record<Figure, string>;

// A month's money runs larger than one sale: the database holds twelve digits before the point.
const read = (text: string) => readAmount(text, 12);

export const figuresOf = (r: RevenueRow | null): Figures => ({
  revenue: r?.revenue == null ? '' : String(Number(r.revenue)),
  budget: r?.budget == null ? '' : String(Number(r.budget)),
  cost: r?.cost == null ? '' : String(Number(r.cost)),
});

/** The first thing wrong with one line, or null. Before the month begins only the budget can be set. */
export function figuresProblem(d: Figures, notBegun: boolean): { field: Figure; message: string } | null {
  for (const { field } of FIGURES) {
    if (d[field].trim() && read(d[field]) == null) return { field, message: 'Numbers only.' };
  }
  if (FIGURES.every(f => !d[f.field].trim())) return { field: 'revenue', message: 'Type at least one figure.' };
  const early = notBegun ? (['revenue', 'cost'] as const).find(f => d[f].trim()) : undefined;
  return early ? { field: early, message: 'The month has not begun.' } : null;
}

/** The figures to send: an empty box is no figure. */
export const figuresRow = (d: Figures) => ({
  revenue: d.revenue.trim() ? read(d.revenue) : null,
  budget: d.budget.trim() ? read(d.budget) : null,
  cost: d.cost.trim() ? read(d.cost) : null,
});

/**
 * What a line's saved figures say, worked out as the KPI cards do (one decimal): revenue as a % of budget, cost as a % of revenue. Null
 * when what it is divided by is missing or 0.
 * shortcut: rounds in the browser, the cards round in the database; a figure exactly on a half of a tenth could differ by 0.1.
 */
export function revenueShares(r: RevenueRow | null): { vsBudget: number | null; costShare: number | null } {
  const num = (v: number | string | null | undefined) => (v == null ? null : Number(v));
  const revenue = num(r?.revenue), budget = num(r?.budget), cost = num(r?.cost);
  const share = (part: number | null, whole: number | null) => (part != null && whole != null && whole > 0 ? Math.round((1000 * part) / whole) / 10 : null);
  return { vsBudget: share(revenue, budget), costShare: share(cost, revenue) };
}

/** Whether what is typed differs from what is saved ("1,500" and 1500.00 are the same figure). */
export function figuresChanged(d: Figures, saved: RevenueRow | null): boolean {
  const was = figuresOf(saved);
  return FIGURES.some(({ field }) => {
    const typed = d[field].trim();
    const number = typed ? read(typed) : null;
    // Something that is not a number is a change too, so that Save points it out.
    return typed && number == null ? true : (number == null ? '' : String(number)) !== was[field];
  });
}

export type RevenueLine = {
  /** The branch's id, or '' for the whole company. */
  branch: string;
  name: string;
  /** The entry for exactly the month on screen. */
  saved: RevenueRow | null;
  /** Entries shown but not editable: the other calendar's month, or (when `loose`) one no line is for. */
  overlapping: RevenueRow[];
  /** An entry whose branch was removed, or one for the whole company typed before it had branches. */
  loose?: boolean;
};

/**
 * One line per branch (or one for the whole company) from the entries that touch the month `start`..`end`, then one for
 * each entry none of those lines is for, so that nothing counted is out of sight.
 */
export function revenueLines(branches: { id: string; name: string }[], rows: RevenueRow[], start: string, end: string): RevenueLine[] {
  const lines = branches.length
    ? branches.map(b => ({ branch: b.id, name: b.name, mine: rows.filter(r => r.branch_id === b.id) }))
    : [{ branch: '', name: 'Whole company', mine: rows.filter(r => r.whole_company) }];
  const used = new Set(lines.flatMap(l => l.mine));
  const loose = rows.filter(r => !used.has(r));
  return [
    ...lines.map(({ branch, name, mine }): RevenueLine => {
      const saved = mine.find(r => r.period_start === start && r.period_end === end) ?? null;
      return { branch, name, saved, overlapping: saved ? [] : mine };
    }),
    ...loose.map((r): RevenueLine => ({ branch: r.id, name: r.whole_company ? 'Whole company' : 'Removed branch', saved: null, overlapping: [r], loose: true })),
  ];
}
