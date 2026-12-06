// Ported from admin-web/lib/useRebookingKpi.ts — keep the two in step (see mobile-app/README.md, "Shared logic").
import { useEffect, useState } from 'react';
import { computeRebooking, type Rebooking } from './rebookingKpi';
import { nepalTodayIso } from './shift';
import { anyVisits, readVisits } from './rebookingVisits';
import type { MonthRange } from './useServiceKpi';

/** Why there is nothing to work out for a month: 'none' = no visit by a known customer is on file for it. */
export type RebookingReason = 'none' | null;

/**
 * Everyone's rebooking for the month `start`..`end`: of the customers each person served, how many came back on a later
 * day, with no time limit. The visits run from the month's start with no end, because a customer can come back any time
 * after. `enabled` holds the work back (when the KPI is off, or the month has not begun). `error` is set when the visits
 * could not be read, which is not the same as "no data".
 */
export function useRebooking(start: string, end: string, enabled: boolean): { loading: boolean; byEmployee: Map<string, Rebooking> | null; reason: RebookingReason; error: string } {
  const key = `${start}|${end}`;
  const [done, setDone] = useState<{ key: string; byEmployee: Map<string, Rebooking> | null; reason: RebookingReason; error: string } | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    (async () => {
      const { visits, error } = await readVisits({ from: start });
      const byEmployee = computeRebooking(visits, start, end, nepalTodayIso());
      // Nobody has a customer in the month: then it holds no visit at all.
      const reason: RebookingReason = byEmployee.size > 0 || error ? null : 'none';
      if (live) setDone({ key, byEmployee: byEmployee.size > 0 ? byEmployee : null, reason, error });
    })();
    return () => {
      live = false;
    };
    // `key` carries start and end.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);

  return enabled && done && done.key === key ? { loading: false, byEmployee: done.byEmployee, reason: done.reason, error: done.error } : { loading: enabled, byEmployee: null, reason: null, error: '' };
}

export type PersonRebooking = {
  loading: boolean;
  /** The month on screen, or null when this person served no customers in it. */
  current: Rebooking | null;
  /** The month before, or null when this person served no customers then. */
  previous: Rebooking | null;
  /** Set when the month on screen has nothing to count for anyone. */
  reason: RebookingReason;
  /** Set when the services could not be read: not the same as "no data". */
  error: string;
};

/**
 * One person's rebooking for the month `cur` and the month `prev` before it. Only this person's customers are looked up:
 * first their own visits, then every visit by those customers (to anyone) from the start of the month before, with no end.
 */
export function usePersonRebooking(employeeId: string, cur: MonthRange, prev: MonthRange, enabled: boolean): PersonRebooking {
  const key = `${employeeId}|${cur.start}|${cur.end}|${prev.start}|${prev.end}`;
  const [done, setDone] = useState<{ key: string; value: Omit<PersonRebooking, 'loading'> } | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    (async () => {
      const own = await readVisits({ from: prev.start, to: cur.end, employeeId });
      const keys = [...new Set(own.visits.map(v => v.customer_key))];
      const all = !own.error && keys.length ? await readVisits({ from: prev.start, keys }) : { visits: [], error: '' };
      const error = own.error || all.error;
      const current = computeRebooking(all.visits, cur.start, cur.end, nepalTodayIso()).get(employeeId) ?? null;
      const previous = computeRebooking(all.visits, prev.start, prev.end, nepalTodayIso()).get(employeeId) ?? null;
      // Nothing to show for this person: is it because the month has nothing for anyone?
      const reason: RebookingReason = current || error || (await anyVisits(cur.start, cur.end)) ? null : 'none';
      if (live) setDone({ key, value: { current, previous, reason, error } });
    })();
    return () => {
      live = false;
    };
    // `key` carries every value used here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);

  return enabled && done && done.key === key ? { loading: false, ...done.value } : { loading: enabled, current: null, previous: null, reason: null, error: '' };
}
