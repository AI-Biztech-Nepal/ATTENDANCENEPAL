// Ported from admin-web/lib/outlet.ts (the parts the phone uses: it has no audit or complaint entry) — keep the two in step (see mobile-app/README.md, "Shared logic").
import { useEffect, useState } from 'react';
import { supabase } from './supabase';
import type { Employee } from '../types';

// The outlet manager (20261206200000_outlet_manager.sql): an employee Admin or HR mark as the manager of their outlet. They read their outlet's team
// through outlet_team(), which hands over a short list of columns, and never the employees table itself.

/** The outlet the signed-in person manages: undefined while it is being read, null when they manage none (or the database has no outlet managers yet). */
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

/** The people at the signed-in manager's outlet, the manager included. Typed as an Employee so it feeds computeTeamToday, which only reads the columns outlet_team() gives. */
export function useOutletTeam(): { team: Employee[]; loaded: boolean; error: string } {
  const [state, setState] = useState<{ team: Employee[]; loaded: boolean; error: string }>({ team: [], loaded: false, error: '' });
  useEffect(() => {
    let live = true;
    supabase.rpc('outlet_team').then(({ data, error }) => {
      if (live) setState({ team: ((data as unknown as Employee[] | null) ?? []), loaded: true, error: error ? `Could not load the team: ${error.message}` : '' });
    });
    return () => {
      live = false;
    };
  }, []);
  return state;
}
