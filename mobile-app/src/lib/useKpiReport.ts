// Ported from admin-web/lib/useKpiReport.ts — keep the two in step (see mobile-app/README.md, "Shared logic").
import { useEffect, useState } from 'react';
import { rebookingGuests, type GuestLine, type ReportVisit } from './reportKpi';
import { fetchMyVisits } from './useMyKpi';
import { readVisits } from './rebookingVisits';
import { nepalTodayIso } from './shift';

// What a report reads when its card is opened (components/kpi/KpiReports.tsx). Each hook reads nothing until `enabled`, and says
// "loading" until its rows for exactly the person and days asked for have arrived. An employee cannot read the visits:
// their guests come through a function that hands over just what is needed and never who did the others.

/**
 * The guests one person served in the month and whether each came back on any later day (no time limit). An admin's visits
 * come from readVisits() (the Service log and earlier imports); an employee (`mine`) gets the same from fetchMyVisits().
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
        // The person's own visits in the month say which customers to look for; then every visit by those customers (to
        // anyone) from the month's start, with no end. The person's own come back in it too.
        const own = await readVisits({ from: start, to: end, employeeId });
        const keys = [...new Set(own.visits.map(v => v.customer_key))];
        ({ visits, error } = !own.error && keys.length ? await readVisits({ from: start, keys }) : { visits: [], error: own.error });
      }
      if (live) setDone({ key, guests: error ? [] : rebookingGuests(visits, employeeId, start, end, nepalTodayIso()), error });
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
