// Ported from admin-web/lib/salesLog.ts (all of it; the phone uses only readAmount) — keep the two in step (see mobile-app/README.md, "Shared logic").
import type { BusinessType } from './kpiForms';

// Extra sales (KPI data; each company names the page): what a typed sale must look like. The database refuses the same
// things (SALES_MIGRATION), except that linking a visit, where the company wants every sale linked, is asked only here.

export const SALES_MIGRATION = '20261130210000_kpi_sales.sql';
/** The visit comes along, to show which one a sale belongs to. */
export const SALE_COLUMNS = 'id, visit_id, seller_id, branch_id, sale_date, kind, amount, entered_by_name, created_at, visit:kpi_sessions(customer_ref, employee_id)';

export type SaleKind = 'addon' | 'product';

/** The two kinds of extra sale, in the template's words (the spa's file calls them upsell and retail). */
export const saleKinds = (type: BusinessType): { id: SaleKind; title: string }[] =>
  type === 'spa'
    ? [{ id: 'addon', title: 'Upsell' }, { id: 'product', title: 'Retail sale' }]
    : [{ id: 'addon', title: 'Add-on' }, { id: 'product', title: 'Product sale' }];

export type SaleRow = {
  id: string;
  visit_id: string | null;
  seller_id: string;
  branch_id: string | null;
  sale_date: string;
  kind: SaleKind;
  amount: number | string;
  entered_by_name: string | null;
  created_at: string;
  visit: { customer_ref: string; employee_id: string } | null;
};

export type SaleDraft = { date: string; visit: string; branch: string; kind: SaleKind; amount: string; seller: string };
export type SaleProblem = { field: keyof SaleDraft; message: string };

export const emptySale = (date: string): SaleDraft => ({ date, visit: '', branch: '', kind: 'addon', amount: '', seller: '' });

/** The number typed, commas allowed ("1,500" or "12,40,000"), up to two decimals; null when it is not one. */
export function readAmount(text: string, digits = 10): number | null {
  const typed = text.trim();
  // A comma only separates thousands ("1,500", "12,40,000"): "1,50" is refused rather than read as 150.
  if (typed.includes(',') && !/^[0-9]{1,3}(,[0-9]{2,3})*,[0-9]{3}(\.|$)/.test(typed)) return null;
  const plain = typed.replace(/,/g, '');
  return new RegExp(`^[0-9]{1,${digits}}(\\.[0-9]{1,2})?$`).test(plain) ? Number(plain) : null;
}

export type SaleRules = {
  /** Whether a visit can be picked at all (the company uses the session log). */
  visits: boolean;
  needsVisit: boolean;
  /** One visit, in the company's word, inside a sentence. */
  visit: string;
  needsBranch: boolean;
};

/** The first thing wrong with a typed sale, or null. */
export function saleProblem(d: SaleDraft, today: string, r: SaleRules): SaleProblem | null {
  const bad = (field: keyof SaleDraft, message: string) => ({ field, message });
  if (!d.date) return bad('date', 'Pick the date.');
  if (d.date > today) return bad('date', 'That date is in the future.');
  if (r.visits && r.needsVisit && !d.visit) return bad('visit', `Pick the ${r.visit}.`);
  // A linked sale is at the visit's branch.
  if (r.needsBranch && !(r.visits && d.visit) && !d.branch) return bad('branch', 'Pick the branch.');
  const amount = readAmount(d.amount);
  if (!d.amount.trim()) return bad('amount', 'Type the amount.');
  if (amount == null) return bad('amount', 'Numbers only, such as 1500 or 1500.50.');
  if (amount <= 0) return bad('amount', 'Amount must be more than zero.');
  if (!d.seller) return bad('seller', 'Pick who sold it.');
  return null;
}

export type SaleWrite = { seller_id: string; kind: SaleKind; amount: number | null; visit_id?: string | null; sale_date?: string; branch_id?: string | null };

/** The row to send for a sale that passed saleProblem(). A linked sale leaves its day and branch to the database. A
 * company without the session log never sends the link, so an old link is kept. */
export function saleRow(d: SaleDraft, visits: boolean): SaleWrite {
  const sale = { seller_id: d.seller, kind: d.kind, amount: readAmount(d.amount) };
  if (visits && d.visit) return { ...sale, visit_id: d.visit };
  return { ...sale, ...(visits ? { visit_id: null } : {}), sale_date: d.date, branch_id: d.branch || null };
}

export const saleDraft = (r: SaleRow): SaleDraft => ({
  date: r.sale_date,
  visit: r.visit_id ?? '',
  branch: r.branch_id ?? '',
  kind: r.kind,
  amount: String(Number(r.amount)),
  seller: r.seller_id,
});
