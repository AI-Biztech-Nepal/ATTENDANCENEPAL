// Ported from admin-web/lib/useMyKpi.ts — keep the two in step (see mobile-app/README.md, "Shared logic").
import { useEffect, useState } from 'react';
import { supabase } from './supabase';
import { MIGRATION, fetchAllChecked, loadProblem } from './kpiLoad';
import { NO_END, computeRebooking } from './rebookingKpi';
import { nepalTodayIso } from './shift';
import type { ReportVisit } from './reportKpi';
import { summariseFeedback, type Roles } from './colleagueKpi';
import type { FeedbackRelation } from './colleagueFeedback';
import type { PersonRebooking } from './useRebookingKpi';
import type { PersonColleagues } from './useColleagueKpi';
import type { MonthRange } from './useServiceKpi';

// The pieces of the employee's own KPI page (/my-kpis) that cannot be read the way an admin reads them. An employee reads only
// their own rows, so the numbers that need other people's rows come through functions that hand over just what is needed
// and never who: rebooking (a customer's later visit to ANYONE). Colleague feedback comes through my_feedback_received().

/** The signed-in person's employee id: undefined while it is being read, null when the account is not linked to an employee. */
export function useMyEmployeeId(): string | null | undefined {
  const [id, setId] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    (async () => {
      const { data: auth } = await supabase.auth.getUser();
      if (!auth.user) return;
      const { data } = await supabase.from('profiles').select('employee_id').eq('id', auth.user.id).single();
      if (live) setId((data?.employee_id as string | null) ?? null);
    })();
    return () => {
      live = false;
    };
  }, []);
  return id;
}

type Failure = { code?: string; message?: string } | null;

/**
 * Every visit, to anyone and with no end, by the guests the signed-in person served from `from` to `servedTo`. This is how
 * an employee reads visits: they cannot read the Service log. Their own visits bring the row's id and the guest's reference
 * number; someone else's only needs to be "not mine": it counts as a return, whoever performed it.
 */
export async function fetchMyVisits(employeeId: string, from: string, servedTo: string): Promise<{ visits: ReportVisit[]; error: string }> {
  const got = await fetchAllChecked<ReportVisit & { mine: boolean }>(
    (a, b) => supabase.rpc('my_customer_visits', { p_from: from, p_served_to: servedTo, p_to: NO_END }).range(a, b),
    'the services data',
    MIGRATION.mine
  );
  return { visits: got.rows.map(v => ({ ...v, employee_id: v.mine ? employeeId : 'someone-else' })), error: got.error };
}

/**
 * The signed-in person's rebooking for the month `cur` and the month `prev` before it: of the customers they served, how many
 * came back to anyone on a later day, with no time limit. The visits come from my_customer_visits(), which gives the visits of the customers
 * this person served, with whether each was theirs (never who did the others), and the same counting rule as the admin's page.
 */
export function useMyRebooking(employeeId: string | null | undefined, cur: MonthRange, prev: MonthRange, enabled: boolean): PersonRebooking {
  const key = `${employeeId}|${cur.start}|${cur.end}|${prev.start}|${prev.end}`;
  const [done, setDone] = useState<{ key: string; value: Omit<PersonRebooking, 'loading'> } | null>(null);
  const on = enabled && !!employeeId;

  useEffect(() => {
    if (!on || !employeeId) return;
    let live = true;
    fetchMyVisits(employeeId, prev.start, cur.end).then(({ visits, error }) => {
      if (!live) return;
      if (error) {
        setDone({ key, value: { current: null, previous: null, reason: null, error } });
        return;
      }
      setDone({
        key,
        value: {
          current: computeRebooking(visits, cur.start, cur.end, nepalTodayIso()).get(employeeId) ?? null,
          previous: computeRebooking(visits, prev.start, prev.end, nepalTodayIso()).get(employeeId) ?? null,
          reason: null,
          error: '',
        },
      });
    });
    return () => {
      live = false;
    };
    // `key` carries every value used here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, on]);

  if (!on) return { loading: enabled && employeeId === undefined, current: null, previous: null, reason: null, error: '' };
  return done && done.key === key ? { loading: false, ...done.value } : { loading: true, current: null, previous: null, reason: null, error: '' };
}

/**
 * The signed-in person's colleague feedback for the month `cur` and the month `prev` before it, by the kind of colleague who
 * gave it, read through my_feedback_received() (the KPIs count by the kind of colleague). The same counting as the admin's page.
 */
export function useMyColleagues(cur: MonthRange, prev: MonthRange, enabled = true): PersonColleagues {
  const key = `${cur.start}|${cur.end}|${prev.start}|${prev.end}`;
  const [done, setDone] = useState<{ key: string; value: Omit<PersonColleagues, 'loading'> } | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    Promise.all([supabase.rpc('my_feedback_received', { p_from: prev.start, p_to: cur.end }), supabase.rpc('my_peer_feedback_hidden', { p_from: prev.start, p_to: cur.end })]).then(([{ data, error }, held]) => {
      if (!live) return;
      if (error) {
        setDone({ key, value: { current: undefined, previous: undefined, error: loadProblem('the colleague feedback', error as Failure, MIGRATION.reviews) } });
        return;
      }
      const rows = (data as { relation: FeedbackRelation; rating: number | null; given_on: string }[] | null) ?? [];
      const rolesIn = (r: MonthRange): Roles | undefined =>
        summariseFeedback(rows.filter(x => x.given_on >= r.start && x.given_on <= r.end).map(x => ({ subject_id: 'me', relation: x.relation, rating: x.rating }))).get('me');
      setDone({ key, value: { current: rolesIn(cur), previous: rolesIn(prev), error: '', peersHidden: held.data === true } });
    });
    return () => {
      live = false;
    };
    // `key` carries every value used here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);

  if (!enabled) return { loading: false, current: undefined, previous: undefined, error: '' };
  return done && done.key === key ? { loading: false, ...done.value } : { loading: true, current: undefined, previous: undefined, error: '' };
}
