// Ported from admin-web/lib/stockLog.ts (all of it) — keep the two in step (see mobile-app/README.md, "Shared logic").
import type { BusinessType } from './kpiForms';

// The stock log (KPI data; each company names the page): what a typed stockout must look like. The database refuses the
// same things (STOCKOUTS_MIGRATION).

export const STOCKOUTS_MIGRATION = '20261130235500_kpi_stockouts.sql';
export const STOCKOUT_COLUMNS = 'id, employee_id, branch_id, stock_date, item, entered_by_name, created_at';
export const STOCK_ITEM_MAX = 100;

/** What to call the person responsible, in the template's words (the spa's file: the attendant). */
export const stockPerson = (type: BusinessType) => (type === 'spa' ? 'Attendant' : 'Person responsible');

export type StockoutRow = {
  id: string;
  /** Who was responsible. */
  employee_id: string;
  branch_id: string | null;
  stock_date: string;
  item: string;
  entered_by_name: string | null;
  created_at: string;
};

export type StockoutDraft = { date: string; branch: string; item: string; person: string };
export type StockoutProblem = { field: keyof StockoutDraft; message: string };

export const emptyStockout = (date: string): StockoutDraft => ({ date, branch: '', item: '', person: '' });

/** The first thing wrong with a typed stockout, or null. */
export function stockoutProblem(d: StockoutDraft, today: string, needsBranch: boolean): StockoutProblem | null {
  const bad = (field: keyof StockoutDraft, message: string) => ({ field, message });
  if (!d.date) return bad('date', 'Pick the date.');
  if (d.date > today) return bad('date', 'That date is in the future.');
  if (needsBranch && !d.branch) return bad('branch', 'Pick the branch.');
  if (!d.item.trim()) return bad('item', 'Type the item that ran out.');
  if (d.item.trim().length > STOCK_ITEM_MAX) return bad('item', `Too long (${STOCK_ITEM_MAX} characters at most).`);
  if (!d.person) return bad('person', 'Pick who was responsible.');
  return null;
}

export const stockoutRow = (d: StockoutDraft) => ({
  stock_date: d.date,
  branch_id: d.branch || null,
  item: d.item.trim(),
  employee_id: d.person,
});

export const stockoutDraft = (r: StockoutRow): StockoutDraft => ({ date: r.stock_date, branch: r.branch_id ?? '', item: r.item, person: r.employee_id });

/** Whether a saved row is the stockout just typed: the same day, branch and item, however it was capitalised. */
export const sameStockout = (r: StockoutRow, d: StockoutDraft) =>
  r.stock_date === d.date && (r.branch_id ?? '') === d.branch && r.item.trim().toLowerCase() === d.item.trim().toLowerCase();
