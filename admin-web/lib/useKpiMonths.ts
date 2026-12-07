'use client';

import { useCallback, useEffect, useState } from 'react';
import { supabase } from './supabase';
import { isMissingTable, loadProblem } from './kpiLoad';
import { MONTHS_MIGRATION, MONTH_COLUMNS, type Figure, type KpiMonth } from './kpiPublish';
import { formatAdDate, type CalendarSystem } from './calendar';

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

/** What an employee is told about a month they are not shown. */
export function notShownText(month: MonthFor, label: string, system: CalendarSystem): string {
  if (month.state === 'reopened') return `${label} is being corrected. It shows again once it is published.`;
  if (month.state === 'other') return `Published as ${formatAdDate(month.monthStart, system)} to ${formatAdDate(month.monthEnd, system)}. Switch the calendar to ${system === 'AD' ? 'BS' : 'AD'} to see it.`;
  return `${label} is not published yet.`;
}

/** An employee is shown a month once it is published ('live': a database with no publishing at all, so nothing to wait for). */
export const monthShown = (month: MonthFor) => month.loaded && !month.error && (month.state === 'live' || month.state === 'published');

/** How the month `start`..`end` stands for one person. A database without publishing is 'live'; a read that fails for another
 * reason says so and shows nothing. With no person (null) nothing is read and it never counts as loaded. */
export function useMonthFor(employeeId: string | null, start: string, end: string): MonthFor {
  const key = `${employeeId}|${start}|${end}`;
  const [done, setDone] = useState<{ key: string; value: Omit<MonthFor, 'loaded'> } | null>(null);

  useEffect(() => {
    if (!employeeId) return;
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
