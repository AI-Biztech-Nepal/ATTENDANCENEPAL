// Ported from admin-web/lib/rebookingVisits.ts — keep the two in step (see mobile-app/README.md, "Shared logic").
// The visits the rebooking rate is counted from, as an Admin or HR reads them: the Service log, where a customer is only the
// reference number typed there, and the bookings imported before the import was removed (20261201310000_no_booking_import.sql).
// The log counts from the day after the company's last imported booking, so no visit is counted twice. An employee gets the
// same visits from my_customer_visits(), which follows the same rule.

import { supabase } from './supabase';
import { MIGRATION, fetchAllChecked, isMissingTable, loadProblem } from './kpiLoad';
import { addDays } from './shift';
import type { ReportVisit } from './reportKpi';

const WHAT = 'the visits';
const LOG_MIGRATION = '20261130150000_kpi_sessions.sql';
const KEYS_PER_REQUEST = 100;
/** How a customer of the Service log is told apart from one on an imported booking. */
const LOG = 's:';

/** The day of the company's last imported booking, or '' when there is none. */
async function importedTo(): Promise<{ day: string; error: string }> {
  const { data, error } = await supabase.from('service_records').select('performed_on').order('performed_on', { ascending: false }).limit(1);
  if (error) return { day: '', error: isMissingTable(error) ? '' : loadProblem(WHAT, error, MIGRATION.services) };
  return { day: (data as { performed_on: string }[] | null)?.[0]?.performed_on ?? '', error: '' };
}

const chunks = (list: string[]) => Array.from({ length: Math.ceil(list.length / KEYS_PER_REQUEST) }, (_, i) => list.slice(i * KEYS_PER_REQUEST, (i + 1) * KEYS_PER_REQUEST));

/**
 * Visits from the day `from`, up to `to` when given (otherwise with no end). `employeeId` keeps one person's own; `keys` keeps
 * the visits of those customers (to anyone). Visits with no customer are left out.
 */
export async function readVisits(q: { from: string; to?: string; employeeId?: string; keys?: string[] }): Promise<{ visits: ReportVisit[]; error: string }> {
  const cut = await importedTo();
  if (cut.error) return { visits: [], error: cut.error };
  const visits: ReportVisit[] = [];

  // Imported bookings, up to the last one.
  const imported = q.keys?.filter(k => !k.startsWith(LOG));
  if (cut.day && q.from <= cut.day) {
    for (const chunk of imported ? chunks(imported) : [null]) {
      const got = await fetchAllChecked<ReportVisit>(
        (a, b) => {
          let query = supabase.from('service_records').select('id, employee_id, customer_key, performed_on').not('customer_key', 'is', null).gte('performed_on', q.from);
          if (q.to) query = query.lte('performed_on', q.to);
          if (q.employeeId) query = query.eq('employee_id', q.employeeId);
          if (chunk) query = query.in('customer_key', chunk);
          return query.order('id', { ascending: true }).range(a, b);
        },
        WHAT,
        MIGRATION.services
      );
      if (got.error) return { visits: [], error: got.error };
      visits.push(...got.rows);
    }
  }

  // The Service log, from the day after.
  const from = cut.day && cut.day >= q.from ? addDays(cut.day, 1) : q.from;
  const refs = q.keys?.filter(k => k.startsWith(LOG)).map(k => k.slice(LOG.length));
  if (!q.to || from <= q.to) {
    for (const chunk of refs ? chunks(refs) : [null]) {
      const got = await fetchAllChecked<{ id: string; employee_id: string; customer_ref: string; session_date: string; updated_at: string | null }>(
        (a, b) => {
          let query = supabase.from('kpi_sessions').select('id, employee_id, customer_ref, session_date, updated_at').gte('session_date', from);
          if (q.to) query = query.lte('session_date', q.to);
          if (q.employeeId) query = query.eq('employee_id', q.employeeId);
          if (chunk) query = query.in('customer_ref', chunk);
          return query.order('id', { ascending: true }).range(a, b);
        },
        WHAT,
        LOG_MIGRATION
      );
      if (got.error) return { visits: [], error: got.error };
      visits.push(...got.rows.map(r => ({ id: r.id, employee_id: r.employee_id, customer_key: `${LOG}${r.customer_ref}`, performed_on: r.session_date, customer_ref: r.customer_ref, updated_at: r.updated_at })));
    }
  }
  return { visits, error: '' };
}

/** Whether anyone at all has a visit by a known customer from `start` to `end`: for saying why a person has no figure. */
export async function anyVisits(start: string, end: string): Promise<boolean> {
  const cut = await importedTo();
  const imported = await supabase.from('service_records').select('id', { count: 'exact', head: true }).not('customer_key', 'is', null).gte('performed_on', start).lte('performed_on', end);
  if ((imported.count ?? 0) > 0) return true;
  const from = cut.day && cut.day >= start ? addDays(cut.day, 1) : start;
  if (from > end) return false;
  const logged = await supabase.from('kpi_sessions').select('id', { count: 'exact', head: true }).gte('session_date', from).lte('session_date', end);
  return (logged.count ?? 0) > 0;
}
