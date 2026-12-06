// Ported from admin-web/lib/useServiceLog.ts — keep the two in step (see mobile-app/README.md, "Shared logic").
import { useEffect, useState } from 'react';
import { supabase } from './supabase';
import { fetchAllChecked } from './kpiLoad';
import { countServices, serviceDates, type ServiceCount, type SessionEntry, type SessionRow } from './serviceLog';
import type { MonthRange } from './useServiceKpi';

// Reading the Service log for the services KPIs (number of services performed, hour utilisation per day). An admin or HR reads
// everyone's treatments; an employee reads their own: both through service_sessions() in the database.

const WHAT = 'the Service log';
const MIGRATION_FILE = '20261206120000_service_sessions.sql';

/** One request's worth of treatments, a page at a time. `employeeId` keeps one person's. */
export const readSessions = (start: string, end: string, employeeId?: string) =>
  fetchAllChecked<SessionEntry>(
    (a, b) =>
      supabase
        .rpc('service_sessions', { p_start: start, p_end: end, ...(employeeId ? { p_employee: employeeId } : {}) })
        .order('session_date', { ascending: true })
        .order('id', { ascending: true })
        .range(a, b),
    WHAT,
    MIGRATION_FILE
  );

export type ServiceMonth = {
  loading: boolean;
  /** Each person's treatments and minutes with customers in the month. Null when nobody has a treatment in the month, so the list
   * shows dashes, not zeros. */
  byEmployee: Map<string, ServiceCount> | null;
  /** Set when the log could not be read: not the same as "nothing logged". */
  error: string;
};

/** Everyone's treatments in the month `start`..`end`. `enabled` holds the work back (for a month that has not begun). */
export function useServiceMonth(start: string, end: string, enabled = true): ServiceMonth {
  const key = `${start}|${end}`;
  const [done, setDone] = useState<{ key: string; value: Omit<ServiceMonth, 'loading'> } | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    readSessions(start, end).then(({ rows, error }) => {
      if (!live) return;
      const byEmployee = countServices(rows, start, end);
      setDone({ key, value: { byEmployee: byEmployee.size > 0 ? byEmployee : null, error } });
    });
    return () => {
      live = false;
    };
    // `key` carries start and end.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);

  if (!enabled) return { loading: false, byEmployee: null, error: '' };
  return done && done.key === key ? { loading: false, ...done.value } : { loading: true, byEmployee: null, error: '' };
}

export type PersonServices = {
  loading: boolean;
  /** The day of each treatment this person did in the month, one per treatment. */
  dates: string[];
  /** This person did something in the month: false means there is nothing to count. */
  monthHasData: boolean;
  /** The month on screen and the one before: treatments and minutes with customers. Null when there was none. */
  current: ServiceCount | null;
  previous: ServiceCount | null;
  /** How many treatments they did the month before, or null when they did none. */
  previousTotal: number | null;
  /** Set when the log could not be read: not the same as "nothing logged". */
  error: string;
};

const EMPTY: Omit<PersonServices, 'loading'> = { dates: [], monthHasData: false, current: null, previous: null, previousTotal: null, error: '' };

/** One person's treatments for the month `cur` and the month `prev` before it. */
export function usePersonServices(employeeId: string | null | undefined, cur: MonthRange, prev: MonthRange, enabled = true): PersonServices {
  const key = `${employeeId}|${cur.start}|${cur.end}|${prev.start}|${prev.end}`;
  const [done, setDone] = useState<{ key: string; value: Omit<PersonServices, 'loading'> } | null>(null);
  const on = enabled && !!employeeId;

  useEffect(() => {
    if (!on || !employeeId) return;
    let live = true;
    readSessions(prev.start, cur.end, employeeId).then(({ rows, error }) => {
      if (!live) return;
      const c = countServices(rows, cur.start, cur.end).get(employeeId) ?? null;
      const p = countServices(rows, prev.start, prev.end).get(employeeId) ?? null;
      setDone({ key, value: { dates: serviceDates(rows, cur.start, cur.end), monthHasData: c != null, current: c, previous: p, previousTotal: p ? p.services : null, error } });
    });
    return () => {
      live = false;
    };
    // `key` carries every value used here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, on]);

  if (!on) return { loading: enabled && employeeId === undefined, ...EMPTY };
  return done && done.key === key ? { loading: false, ...done.value } : { loading: true, ...EMPTY };
}

/** One person's treatments in a month, for the services and utilisation reports. */
export function useReportSessions(employeeId: string, start: string, end: string, enabled: boolean): { loading: boolean; rows: SessionRow[]; error: string } {
  const key = `${employeeId}|${start}|${end}`;
  const [done, setDone] = useState<{ key: string; rows: SessionRow[]; error: string } | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    readSessions(start, end, employeeId).then(({ rows, error }) => {
      if (live) setDone({ key, rows, error });
    });
    return () => {
      live = false;
    };
    // `key` carries every value used here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);

  if (!enabled) return { loading: false, rows: [], error: '' };
  return done && done.key === key ? { loading: false, rows: done.rows, error: done.error } : { loading: true, rows: [], error: '' };
}
