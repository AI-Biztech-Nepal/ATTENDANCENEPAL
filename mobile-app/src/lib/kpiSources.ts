// Ported from admin-web/lib/kpiSources.ts (where each form's records are) — keep the two in step (see mobile-app/README.md,
// "Shared logic"). The data forms themselves are typed in on the website, so the phone has no page to open for them.
import type { FormId } from './kpiForms';

// Each form: where its records are, and which of their columns is the day they belong to.
export const SOURCES: Record<FormId, { table: string; day: string }> = {
  sessions: { table: 'kpi_sessions', day: 'session_date' },
  audits: { table: 'kpi_audits', day: 'audit_date' },
  upsells: { table: 'kpi_sales', day: 'sale_date' },
  enquiries: { table: 'kpi_enquiries', day: 'received_on' },
  turnaround: { table: 'kpi_turnarounds', day: 'turn_date' },
  stock: { table: 'kpi_stockouts', day: 'stock_date' },
  safety: { table: 'kpi_incidents', day: 'incident_date' },
  complaints: { table: 'kpi_complaints', day: 'received_on' },
  revenue: { table: 'kpi_revenue', day: 'period_start' },
  training: { table: 'kpi_training', day: 'training_date' },
  feedback: { table: 'customer_feedback', day: 'given_on' },
};
