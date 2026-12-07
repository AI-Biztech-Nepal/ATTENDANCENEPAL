// Ported from admin-web/lib/useKpiRoles.ts — keep the two in step (see mobile-app/README.md, "Shared logic").
import { useCallback, useEffect, useState } from 'react';
import { supabase } from './supabase';
import { isMissingTable, loadProblem } from './kpiLoad';
import { FORM_VALUES_MIGRATION, PLAN_COLUMNS, ROLES_MIGRATION, ROLE_COLUMNS, type FormChoices, type FormValue, type KpiPlan, type KpiRole, type Person, type PlanItem } from './kpiRoles';
import type { MonthRange } from './useServiceKpi';

async function readIsAdmin(): Promise<boolean> {
  const { data } = await supabase.auth.getUser();
  if (!data.user) return false;
  const me = await supabase.from('profiles').select('role').eq('id', data.user.id).single();
  return me.data?.role === 'admin';
}

/** Whether the person signed in is an admin (false until known): only an admin sees the way into the role setup. */
export function useIsAdmin() {
  const [admin, setAdmin] = useState(false);
  useEffect(() => {
    let live = true;
    readIsAdmin().then(is => live && setAdmin(is));
    return () => {
      live = false;
    };
  }, []);
  return admin;
}

export type RoleSetup = {
  isAdmin: boolean;
  roles: KpiRole[];
  plans: KpiPlan[];
  people: Person[];
  checklists: FormChoices['checklists'];
  hasBranches: boolean;
  error: string;
  /** The database has no roles yet: everyone then has every KPI. */
  missing: boolean;
};

/** What the "Roles and targets" pages show: the roles, their plans, the staff with their job titles, and whether the
 * person signed in may change any of it. Null while first being read; `reload` keeps the old rows until the new ones come. */
export function useKpiRoles() {
  const [data, setData] = useState<RoleSetup | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let live = true;
    (async () => {
      const [roles, plans, staff, lists, branches, isAdmin] = await Promise.all([
        supabase.from('kpi_roles').select(ROLE_COLUMNS).order('name'),
        supabase.from('kpi_role_plans').select(PLAN_COLUMNS),
        supabase.from('employees').select('id, name, designation, status').order('name'),
        // Without the checklists table there are simply no checklist KPIs to offer.
        supabase.from('kpi_checklists').select('kind, name, once_per').order('name'),
        supabase.from('branches').select('id').limit(1),
        readIsAdmin(),
      ]);
      const failed = roles.error ?? plans.error;
      if (!live) return;
      setData({
        isAdmin,
        roles: (roles.data as KpiRole[] | null) ?? [],
        plans: (plans.data as KpiPlan[] | null) ?? [],
        people: (staff.data as Person[] | null) ?? [],
        checklists: (lists.data as FormChoices['checklists'] | null) ?? [],
        hasBranches: !!branches.data?.length,
        missing: !!failed && isMissingTable(failed),
        error: failed ? loadProblem('the list of roles', failed, ROLES_MIGRATION) : staff.error ? loadProblem('the list of employees', staff.error) : '',
      });
    })();
    return () => {
      live = false;
    };
  }, [version]);

  const reload = useCallback(() => setVersion(v => v + 1), []);
  return { data, reload };
}

export type PersonTargets = { loaded: boolean; roleId: string; roleName: string; items: PlanItem[]; error: string };

const NONE = { roleId: '', roleName: '', items: [] as PlanItem[], error: '' };

/**
 * The KPIs and targets of one person's role in force on `on` (the month's last day). No items means there is nothing to
 * narrow the page to: no role plan, or a database without the roles yet (every KPI then shows, as before).
 */
export function useKpiTargets(employeeId: string, on: string): PersonTargets {
  const key = `${employeeId}|${on}`;
  const [done, setDone] = useState<{ key: string; value: Omit<PersonTargets, 'loaded'> } | null>(null);

  useEffect(() => {
    let live = true;
    supabase.rpc('kpi_targets_for', { p_employee: employeeId, p_on: on }).then(({ data, error }) => {
      if (!live) return;
      // role_id is null for someone in more than one role.
      const row = (data as { role_id: string | null; role_name: string; items: PlanItem[] }[] | null)?.[0];
      const value = error
        ? { ...NONE, error: isMissingTable(error) ? '' : loadProblem('the targets', error, ROLES_MIGRATION) }
        : row
          ? { roleId: row.role_id ?? '', roleName: row.role_name, items: row.items, error: '' }
          : NONE;
      setDone({ key: `${employeeId}|${on}`, value });
    });
    return () => {
      live = false;
    };
  }, [employeeId, on]);

  return done?.key === key ? { loaded: true, ...done.value } : { loaded: false, ...NONE };
}

export type FormValues = { loading: boolean; current: Map<string, FormValue>; previous: Map<string, FormValue>; error: string };

export type ValueRow = { kpi: string; label: string | null; value: number | string | null; num: number | string | null; den: number | string | null; counted: FormValue['counted']; updated?: string | null };

export const byKpi = (rows: ValueRow[] | null) => {
  const number = (v: number | string | null) => (v == null ? null : Number(v));
  return new Map((rows ?? []).map(r => [r.kpi, { value: number(r.value), num: number(r.num), den: number(r.den), counted: r.counted, label: r.label ?? '', updated: r.updated ?? '' }]));
};

/**
 * One person's form KPIs (those in their role) for the month `cur` and the month `prev` before it, worked out by the
 * database. Both are read for the role as it stands at the end of `cur`.
 */
export function useFormValues(employeeId: string, cur: MonthRange, prev: MonthRange, enabled: boolean): FormValues {
  const key = `${employeeId}|${cur.start}|${cur.end}|${prev.start}|${prev.end}`;
  const [done, setDone] = useState<{ key: string; value: Omit<FormValues, 'loading'> } | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const read = (month: MonthRange) => supabase.rpc('kpi_form_values', { p_employee: employeeId, p_start: month.start, p_end: month.end, p_plan_on: cur.end });
    Promise.all([read(cur), read(prev)]).then(([now, before]) => {
      if (!live) return;
      const failed = now.error ?? before.error;
      setDone({
        key,
        value: {
          current: byKpi(now.data as ValueRow[] | null),
          previous: byKpi(before.data as ValueRow[] | null),
          error: failed ? loadProblem('the numbers from the data forms', failed, FORM_VALUES_MIGRATION) : '',
        },
      });
    });
    return () => {
      live = false;
    };
    // `key` carries every value used here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);

  const empty = { current: new Map<string, FormValue>(), previous: new Map<string, FormValue>(), error: '' };
  if (!enabled) return { loading: false, ...empty };
  return done && done.key === key ? { loading: false, ...done.value } : { loading: true, ...empty };
}

/** The form KPIs of many people for one month, by person: what the monthly review publishes. */
export function useAllFormValues(employeeIds: string[], month: MonthRange, enabled: boolean) {
  const key = `${month.start}|${month.end}|${employeeIds.join(',')}`;
  const [done, setDone] = useState<{ key: string; byEmployee: Map<string, Map<string, FormValue>>; error: string } | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    (async () => {
      const byEmployee = new Map<string, Map<string, FormValue>>();
      let error = '';
      // A few at a time, so a large company does not send hundreds of requests at once.
      for (let i = 0; i < employeeIds.length && !error && live; i += 8) {
        await Promise.all(
          employeeIds.slice(i, i + 8).map(async id => {
            const res = await supabase.rpc('kpi_form_values', { p_employee: id, p_start: month.start, p_end: month.end, p_plan_on: month.end });
            if (res.error) error = loadProblem('the numbers from the data forms', res.error, FORM_VALUES_MIGRATION);
            else byEmployee.set(id, byKpi(res.data as ValueRow[] | null));
          })
        );
      }
      if (live) setDone({ key, byEmployee, error });
    })();
    return () => {
      live = false;
    };
    // `key` carries every value used here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);

  const empty = { byEmployee: new Map<string, Map<string, FormValue>>(), error: '' };
  if (!enabled) return { loading: false, ...empty };
  return done && done.key === key ? { loading: false, byEmployee: done.byEmployee, error: done.error } : { loading: true, ...empty };
}
