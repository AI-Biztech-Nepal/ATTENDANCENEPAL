// Ported from admin-web/lib/useKpiMonths.ts (useMonthFor) — keep the two in step (see mobile-app/README.md, "Shared logic").
// How a month stands for one person once their company publishes KPI months: what the employee is shown, and the note on an
// admin's view of them. Admin and HR review and publish on KpiReviewScreen.
import { useEffect, useState } from 'react';
import { supabase } from './supabase';
import { isMissingTable, loadProblem } from './kpiLoad';
import { MONTHS_MIGRATION, type Figure } from './kpiPublish';

export type { Figure };

export type MonthFor = {
  loaded: boolean;
  state: 'live' | 'published' | 'reopened' | 'other' | 'unpublished';
  /** The published month's own dates ('other': the other calendar's). */
  monthStart: string;
  monthEnd: string;
  publishedAt: string;
  publishedBy: string;
  /** The person's figures as published; null when they were not in the month. */
  figures: Figure[] | null;
  error: string;
};

type Row = { state: MonthFor['state']; month_start: string | null; month_end: string | null; published_at: string | null; published_by_name: string | null; figures: Figure[] | null };

const LIVE: Omit<MonthFor, 'loaded'> = { state: 'live', monthStart: '', monthEnd: '', publishedAt: '', publishedBy: '', figures: null, error: '' };

/** How the month `start`..`end` stands for one person. A database without publishing is 'live', as before; a read that
 * fails for another reason says so and shows nothing as published. */
export function useMonthFor(employeeId: string, start: string, end: string): MonthFor {
  const key = `${employeeId}|${start}|${end}`;
  const [done, setDone] = useState<{ key: string; value: Omit<MonthFor, 'loaded'> } | null>(null);

  useEffect(() => {
    let live = true;
    supabase.rpc('kpi_month_for', { p_employee: employeeId, p_start: start, p_end: end }).then(({ data, error }) => {
      if (!live) return;
      const row = (data as Row[] | null)?.[0];
      const value: Omit<MonthFor, 'loaded'> = error
        ? { ...LIVE, error: isMissingTable(error) ? '' : loadProblem('whether this month is published', error, MONTHS_MIGRATION) }
        : row
          ? { state: row.state, monthStart: row.month_start ?? '', monthEnd: row.month_end ?? '', publishedAt: row.published_at ?? '', publishedBy: row.published_by_name ?? '', figures: row.figures, error: '' }
          : LIVE;
      setDone({ key: `${employeeId}|${start}|${end}`, value });
    });
    return () => {
      live = false;
    };
  }, [employeeId, start, end]);

  return done?.key === key ? { loaded: true, ...done.value } : { loaded: false, ...LIVE };
}
