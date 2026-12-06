// Ported from admin-web/lib/staffRole.ts (all of it) — keep the two in step (see mobile-app/README.md, "Shared logic").
import { useEffect, useState } from 'react';
import { supabase } from './supabase';

// Front desk, attendant supervisor and finance (20261206210000_staff_roles.sql): one setting on the employee record that Admin or HR give.
// Like the outlet manager they keep their ordinary employee login; the role adds one page of their own.

export type StaffRole = 'front_desk' | 'attendant_supervisor' | 'finance';

export const STAFF_ROLES: { id: StaffRole; label: string; href: string; needsBranch: boolean }[] = [
  { id: 'front_desk', label: 'Front desk', href: '/desk', needsBranch: true },
  { id: 'attendant_supervisor', label: 'Attendant supervisor', href: '/supervise', needsBranch: true },
  { id: 'finance', label: 'Finance', href: '/finance', needsBranch: false },
];

export const staffRoleLabel = (role: string | null | undefined) => STAFF_ROLES.find(r => r.id === role)?.label ?? null;

/** The signed-in person's role: undefined while it is being read, null when they have none (or the database has no staff roles yet). */
export function useStaffRole(): StaffRole | null | undefined {
  const [role, setRole] = useState<StaffRole | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    supabase.rpc('my_staff_role').then(({ data, error }) => {
      if (live) setRole(error ? null : ((data as StaffRole | null) ?? null));
    });
    return () => {
      live = false;
    };
  }, []);
  return role;
}
