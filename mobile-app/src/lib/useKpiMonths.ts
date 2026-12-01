// Ported from admin-web/lib/useKpiMonths.ts (useKpiMonths only) — keep the two in step (see mobile-app/README.md, "Shared logic").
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
