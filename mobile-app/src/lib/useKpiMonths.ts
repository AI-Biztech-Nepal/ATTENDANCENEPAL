// Ported from admin-web/lib/useKpiMonths.ts (useKpiMonths, usePublishAsks, askFor) — keep the two in step (see mobile-app/README.md, "Shared logic").
// The employee's side of it, useMonthFor, is in useMonthFor.ts.
import { useCallback, useEffect, useState } from 'react';
import { supabase } from './supabase';
import { isMissingTable, loadProblem } from './kpiLoad';
import { MONTHS_MIGRATION, MONTH_COLUMNS, type KpiMonth } from './kpiPublish';

/** The company's published (and reopened) months, newest first, for admin / HR. `missing`: the database has no months
 * table yet, so nothing is published. */
export function useKpiMonths() {
  const [data, setData] = useState<{ months: KpiMonth[]; error: string; missing: boolean } | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let live = true;
    supabase
      .from('kpi_months')
      .select(MONTH_COLUMNS)
      .order('period_start', { ascending: false })
      .then(({ data: rows, error }) => {
        if (live) setData({ months: (rows as KpiMonth[] | null) ?? [], error: error ? loadProblem('publishing months', error, MONTHS_MIGRATION) : '', missing: !!error && isMissingTable(error) });
      });
    return () => {
      live = false;
    };
  }, [version]);

  const reload = useCallback(() => setVersion(v => v + 1), []);
  return { loaded: !!data, months: data?.months ?? [], error: data?.error ?? '', missing: !!data?.missing, reload };
}

export type PublishAsk = { period_start: string; period_end: string; asked_at: string; asked_by_name: string | null };

/** HR's asks for the Admin to publish a month (20261207240000), for admin / HR. A failed read (the table not there yet) shows
 * none: an ask is a reminder, publishing does not depend on it. */
export function usePublishAsks() {
  const [asks, setAsks] = useState<PublishAsk[]>([]);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let live = true;
    supabase
      .from('kpi_publish_asks')
      .select('period_start, period_end, asked_at, asked_by_name')
      .then(({ data }) => {
        if (live) setAsks((data as PublishAsk[] | null) ?? []);
      });
    return () => {
      live = false;
    };
  }, [version]);

  const reload = useCallback(() => setVersion(v => v + 1), []);
  return { asks, reload };
}

/** The ask that covers any day of `start`..`end` (either calendar's month). */
export const askFor = (asks: PublishAsk[], start: string, end: string) => asks.find(a => a.period_start <= end && a.period_end >= start);
