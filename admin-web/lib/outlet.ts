'use client';

import { useEffect, useState } from 'react';
import { supabase } from './supabase';
import type { Employee } from './types';
import type { KpiMonth } from './kpiPublish';

// The outlet manager (20261206200000_outlet_manager.sql): an employee Admin or HR mark as the manager of their outlet. They read
// their outlet's team through outlet_team(), which hands over a short list of columns, and never the employees table itself.

/** The outlet the signed-in person manages: undefined while it is being read, null when they manage none (or the database has no
 * outlet managers yet). */
export function useOutletId(): string | null | undefined {
  const [id, setId] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    supabase.rpc('my_outlet_id').then(({ data, error }) => {
      if (live) setId(error ? null : ((data as string | null) ?? null));
    });
    return () => {
      live = false;
    };
  }, []);
  return id;
}

/** What outlet_team() gives for each person: nothing about pay, ID numbers or contact details. */
export const OUTLET_PERSON_FIELDS = ['id', 'employee_code', 'name', 'department', 'designation', 'branch_id', 'profile_photo_url', 'gender', 'status', 'attendance_exempt', 'date_of_joining'] as const;
export type OutletPerson = Pick<Employee, (typeof OUTLET_PERSON_FIELDS)[number]>;

/** The people at the signed-in manager's outlet, the manager included. `team` is typed as an Employee so it feeds the rules that
 * work out the day (computeTeamToday), which only read the columns above. */
export function useOutletTeam(): { team: Employee[]; loaded: boolean; error: string } {
  const [state, setState] = useState<{ team: Employee[]; loaded: boolean; error: string }>({ team: [], loaded: false, error: '' });
  useEffect(() => {
    let live = true;
    supabase.rpc('outlet_team').then(({ data, error }) => {
      if (live) setState({ team: ((data as OutletPerson[] | null) ?? []) as Employee[], loaded: true, error: error ? `Could not load the team: ${error.message}` : '' });
    });
    return () => {
      live = false;
    };
  }, []);
  return state;
}

/** The manager's outlets as the pickers want them: one entry for most managers, several for one who looks after more, none for anyone else. */
export async function loadOutletBranches(): Promise<{ id: string; name: string }[]> {
  // A manager's outlets, or the one outlet of a front desk person or supervisor (20261206210000_staff_roles.sql).
  const [{ data: ids }, { data: desk }] = await Promise.all([supabase.rpc('my_outlet_ids'), supabase.rpc('my_desk_branch')]);
  const all = [...((ids as string[] | null) ?? []), ...(desk ? [desk as string] : [])];
  if (all.length === 0) return [];
  const { data } = await supabase.from('branches').select('id, name').in('id', all).order('name');
  return (data as { id: string; name: string }[] | null) ?? [];
}

/** The company's published months (first and last day), for the note on the entry pages: an entry for a day in one waits until the month is reopened. */
export function useOutletLockedMonths(enabled: boolean): KpiMonth[] {
  const [months, setMonths] = useState<KpiMonth[]>([]);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    supabase.rpc('outlet_locked_months').then(({ data }) => {
      // Only the two dates come over, which is all lockedMonth() reads besides the status.
      if (live) setMonths(((data as { period_start: string; period_end: string }[] | null) ?? []).map(m => ({ ...m, status: 'published' }) as KpiMonth));
    });
    return () => {
      live = false;
    };
  }, [enabled]);
  return months;
}
