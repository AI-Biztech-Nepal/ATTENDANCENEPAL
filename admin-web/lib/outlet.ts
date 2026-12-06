'use client';

import { useEffect, useState } from 'react';
import { supabase } from './supabase';
import type { Employee } from './types';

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

/** The manager's own outlet as the pickers want it: one entry, or none. */
export async function loadOutletBranches(): Promise<{ id: string; name: string }[]> {
  const { data: id } = await supabase.rpc('my_outlet_id');
  if (!id) return [];
  const { data } = await supabase.from('branches').select('id, name').eq('id', id as string);
  return (data as { id: string; name: string }[] | null) ?? [];
}
