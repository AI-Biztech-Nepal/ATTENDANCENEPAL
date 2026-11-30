// Ported from admin-web/lib/useKpiReport.ts — keep the two in step (see mobile-app/README.md, "Shared logic").
import { useEffect, useState } from 'react';
import { supabase } from './supabase';
import { MIGRATION, fetchAllChecked } from './kpiLoad';
import { rebookingGuests, type GuestLine, type ReportVisit } from './reportKpi';
import { fetchMyVisits } from './useMyKpi';

// What a report reads when its card is opened (components/kpi/KpiReports.tsx). Each hook reads nothing until `enabled`, and says
// "loading" until its rows for exactly the person and days asked for have arrived. An employee cannot read the booking rows:
// their guests come through a function that hands over just what is needed and never who did the others.

const KEYS_PER_REQUEST = 100;

/**
 * The guests one person served in the month, by name, and whether each came back on any later day (no time limit). An admin
 * reads the table: the person's own visits, then every visit by those guests (in chunks of keys). An employee (`mine`) gets
 * the same visits from fetchMyVisits().
 */
export function useReportRebooking(p: { employeeId: string; start: string; end: string; mine: boolean; enabled: boolean }): { loading: boolean; guests: GuestLine[]; error: string } {
  const { employeeId, start, end, mine, enabled } = p;
  const key = `${employeeId}|${start}|${end}|${mine}`;
  const [done, setDone] = useState<{ key: string; guests: GuestLine[]; error: string } | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    (async () => {
      let visits: ReportVisit[] = [];
      let error = '';
      if (mine) {
        ({ visits, error } = await fetchMyVisits(employeeId, start, end));
      } else {
        // The person's own visits in the month say which guests to look for.
        const own = await fetchAllChecked<ReportVisit>(
          (a, b) =>
            supabase
              .from('service_records')
              .select('id, employee_id, customer_key, customer_name, performed_on')
              .eq('employee_id', employeeId)
              .not('customer_key', 'is', null)
              .gte('performed_on', start)
              .lte('performed_on', end)
              .order('id', { ascending: true })
              .range(a, b),
          'the services data',
          MIGRATION.services
        );
        error = own.error;
        // Then every visit by those guests (to anyone) from the month's start, with no end, in chunks of keys. The person's
        // own visits come back in it too, with their names and ids.
        const keys = [...new Set(own.rows.map(r => r.customer_key).filter(Boolean))];
        for (let i = 0; i < keys.length && !error; i += KEYS_PER_REQUEST) {
          const chunk = keys.slice(i, i + KEYS_PER_REQUEST);
          const got = await fetchAllChecked<ReportVisit>(
            (a, b) =>
              supabase
                .from('service_records')
                .select('id, employee_id, customer_key, customer_name, performed_on')
                .in('customer_key', chunk)
                .gte('performed_on', start)
                .order('id', { ascending: true })
                .range(a, b),
            'the services data',
            MIGRATION.services
          );
          visits.push(...got.rows);
          error = got.error;
        }
      }
      if (live) setDone({ key, guests: error ? [] : rebookingGuests(visits, employeeId, start, end), error });
    })();
    return () => {
      live = false;
    };
    // `key` carries every value used here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);

  if (!enabled) return { loading: false, guests: [], error: '' };
  return done && done.key === key ? { loading: false, guests: done.guests, error: done.error } : { loading: true, guests: [], error: '' };
}
