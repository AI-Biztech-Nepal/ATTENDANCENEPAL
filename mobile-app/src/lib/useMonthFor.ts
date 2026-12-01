import { useEffect, useState } from 'react';
import { supabase } from './supabase';
import { isMissingTable, loadProblem } from './kpiLoad';

// How a month stands for the signed-in employee once their company publishes KPI months (admin-web/lib/useKpiMonths.ts
// and lib/kpiPublish.ts: keep in step). Publishing is done on the website; the phone only shows it.

const MONTHS_MIGRATION = '20261201200000_kpi_months.sql';

/** One KPI as published, already written out in words. */
export type Figure = {
  kpi: string;
  name: string;
  group: string;
  source: string;
  value: number | null;
  shown: string;
  detail: string;
  target: string;
  standing: 'met' | 'below' | 'above' | 'progress' | 'nodata' | null;
};

export type MonthFor = {
  loaded: boolean;
  state: 'live' | 'published' | 'reopened' | 'other' | 'unpublished';
  /** The published month's own dates ('other': the other calendar's). */
  monthStart: string;
  monthEnd: string;
  figures: Figure[] | null;
  error: string;
};

type Row = { state: MonthFor['state']; month_start: string | null; month_end: string | null; figures: Figure[] | null };

const LIVE: Omit<MonthFor, 'loaded'> = { state: 'live', monthStart: '', monthEnd: '', figures: null, error: '' };

/** `enabled` is false on an admin's view of someone else, which always shows the current calculation. A database without
 * publishing is 'live', as before; a read that fails for another reason says so and shows nothing. */
export function useMonthFor(employeeId: string, start: string, end: string, enabled: boolean): MonthFor {
  const key = `${employeeId}|${start}|${end}`;
  const [done, setDone] = useState<{ key: string; value: Omit<MonthFor, 'loaded'> } | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    supabase.rpc('kpi_month_for', { p_employee: employeeId, p_start: start, p_end: end }).then(({ data, error }) => {
      if (!live) return;
      const row = (data as Row[] | null)?.[0];
      const value: Omit<MonthFor, 'loaded'> = error
        ? { ...LIVE, error: isMissingTable(error) ? '' : loadProblem('whether this month is published', error, MONTHS_MIGRATION) }
        : row
          ? { state: row.state, monthStart: row.month_start ?? '', monthEnd: row.month_end ?? '', figures: row.figures, error: '' }
          : LIVE;
      setDone({ key: `${employeeId}|${start}|${end}`, value });
    });
    return () => {
      live = false;
    };
  }, [employeeId, start, end, enabled]);

  if (!enabled) return { loaded: true, ...LIVE };
  return done?.key === key ? { loaded: true, ...done.value } : { loaded: false, ...LIVE };
}
