import { SESSIONS_MIGRATION } from './sessionLog';
import { AUDITS_MIGRATION } from './auditLog';
import { SALES_MIGRATION } from './salesLog';
import { ENQUIRIES_MIGRATION } from './enquiryLog';
import { TURNAROUNDS_MIGRATION } from './turnaroundLog';
import { STOCKOUTS_MIGRATION } from './stockLog';
import { INCIDENTS_MIGRATION } from './safetyLog';
import { COMPLAINTS_MIGRATION } from './complaintLog';
import { REVENUE_MIGRATION } from './revenueLog';
import { TRAINING_MIGRATION } from './trainingLog';
import { MIGRATION } from './kpiLoad';
import type { FormId } from './kpiForms';

// Each form: where its records are, which of their columns is the day they belong to, and its page.
export const SOURCES: Record<FormId, { table: string; day: string; migration: string; page: string; hint?: string }> = {
  sessions: { table: 'kpi_sessions', day: 'session_date', migration: SESSIONS_MIGRATION, page: '/kpi-data/sessions' },
  audits: { table: 'kpi_audits', day: 'audit_date', migration: AUDITS_MIGRATION, page: '/kpi-data/audits' },
  upsells: { table: 'kpi_sales', day: 'sale_date', migration: SALES_MIGRATION, page: '/kpi-data/sales' },
  enquiries: { table: 'kpi_enquiries', day: 'received_on', migration: ENQUIRIES_MIGRATION, page: '/kpi-data/enquiries' },
  turnaround: { table: 'kpi_turnarounds', day: 'turn_date', migration: TURNAROUNDS_MIGRATION, page: '/kpi-data/turnaround' },
  stock: { table: 'kpi_stockouts', day: 'stock_date', migration: STOCKOUTS_MIGRATION, page: '/kpi-data/stock' },
  safety: { table: 'kpi_incidents', day: 'incident_date', migration: INCIDENTS_MIGRATION, page: '/kpi-data/safety' },
  complaints: { table: 'kpi_complaints', day: 'received_on', migration: COMPLAINTS_MIGRATION, page: '/kpi-data/complaints' },
  revenue: { table: 'kpi_revenue', day: 'period_start', migration: REVENUE_MIGRATION, page: '/kpi-data/revenue' },
  training: { table: 'kpi_training', day: 'training_date', migration: TRAINING_MIGRATION, page: '/kpi-data/training' },
  // Feedback forms are typed in on a person's page, so this opens the list of people.
  feedback: { table: 'customer_feedback', day: 'given_on', migration: MIGRATION.forms, page: '/kpis', hint: 'Choose a person, then their feedback' },
};
