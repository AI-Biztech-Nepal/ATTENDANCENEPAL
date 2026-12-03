// Ported from admin-web/lib/useKpiUpdated.ts — keep the two in step (see mobile-app/README.md, "Shared logic").
import { useEffect, useMemo, useState } from 'react';
import { supabase } from './supabase';
import { MIGRATION, fetchAllChecked } from './kpiLoad';
import { punchRange } from './shift';
import { readVisits } from './rebookingVisits';
import { COLLEAGUE_KPIS } from './colleagueKpi';
import { isOwnColumn, ownIdOf, type OwnKpi } from './ownKpi';
import { catalogue, isFormKpi, sourceOf, type FormValue } from './kpiRoles';
import type { KpiSettings } from './kpiSettings';
import { useFormSetup } from './useFormSetup';
import { noteForms, noteOwn, notePunches, noteReviews, noteTasks, noteVisits, type FormEntry, type OwnEntry, type PunchEntry, type ReviewEntry, type TaskEntry, type UpdatedDays } from './kpiUpdated';

// Reading the days the KPI data was last entered or changed (the rules are in kpiUpdated.ts). Admin / HR only: it reads the
// rows behind the figures.

type Page<T> = Parameters<typeof fetchAllChecked<T>>[0];

/** Only the sources that `kpis` rest on are read, for everyone or for one person. */
async function readUpdated(kpis: Set<string>, start: string, end: string, employeeId?: string): Promise<{ days: UpdatedDays; error: string }> {
  const days: UpdatedDays = new Map();
  const errors: string[] = [];
  const rows = async <T,>(page: Page<T>, what: string, migration?: string) => {
    const got = await fetchAllChecked<T>(page, what, migration);
    errors.push(got.error);
    return got.rows;
  };
  // One person's rows, or everyone's.
  const only = (column: string): Record<string, string> => (employeeId ? { [column]: employeeId } : {});
  const ownIds = [...kpis].filter(isOwnColumn).map(ownIdOf);

  const punches = async () => {
    const { since, before } = punchRange(start, end);
    notePunches(days, await rows<PunchEntry>((a, b) => supabase.from('attendance_logs').select('employee_id, punch_time, created_at').gte('punch_time', since).lt('punch_time', before).match(only('employee_id')).order('id', { ascending: true }).range(a, b), 'the check-ins'), start, end);
  };
  const tasks = async () => {
    const got = await rows<TaskEntry>((a, b) => supabase.from('tasks').select('id, title, assigned_to, status, due_date, start_time, end_time, created_at, submitted_at, reviewed_at').gte('due_date', start).lte('due_date', end).match(only('assigned_to')).order('id', { ascending: true }).range(a, b), 'the tasks');
    noteTasks(days, got, start, end, Date.now());
  };
  const forms = async () =>
    noteForms(days, await rows<FormEntry>((a, b) => supabase.from('customer_feedback').select('employee_id, rating, recommend, updated_at').gte('given_on', start).lte('given_on', end).match(only('employee_id')).order('id', { ascending: true }).range(a, b), 'the customer forms', MIGRATION.forms));
  const reviews = async () =>
    noteReviews(days, await rows<ReviewEntry>((a, b) => supabase.from('colleague_feedback').select('subject_id, relation, given_at').gte('given_on', start).lte('given_on', end).match(only('subject_id')).order('id', { ascending: true }).range(a, b), 'the colleague feedback', MIGRATION.reviews));
  const own = async () =>
    noteOwn(days, await rows<OwnEntry>((a, b) => supabase.from('custom_kpi_values').select('kpi_id, employee_id, updated_at').in('kpi_id', ownIds).eq('period_start', start).eq('period_end', end).match(only('employee_id')).order('id', { ascending: true }).range(a, b), 'the numbers for your own KPIs', MIGRATION.own));
  const visits = async () => {
    const first = await readVisits({ from: start, to: employeeId ? end : undefined, employeeId });
    // One person: their own customers first, then every later visit by those customers.
    const keys = [...new Set(first.visits.map(v => v.customer_key))];
    const all = employeeId && !first.error && keys.length ? await readVisits({ from: start, keys }) : first;
    errors.push(first.error || all.error);
    noteVisits(days, all.visits, start, end);
  };

  await Promise.all([
    kpis.has('attendance') && punches(),
    (kpis.has('services') || kpis.has('utilisation')) && tasks(),
    (kpis.has('feedback') || kpis.has('nps')) && forms(),
    COLLEAGUE_KPIS.some(id => kpis.has(id)) && reviews(),
    ownIds.length > 0 && own(),
    kpis.has('rebooking') && visits(),
  ]);
  return { days, error: errors.find(Boolean) ?? '' };
}

const NO_DAYS: UpdatedDays = new Map();

/** The day the data behind each of `kpis` was last entered or changed in the month `start`..`end`. */
export function useUpdatedDays(kpis: string[], start: string, end: string, enabled: boolean, employeeId?: string): { loading: boolean; days: UpdatedDays; error: string } {
  const wanted = [...new Set(kpis.filter(k => !isFormKpi(k)))].sort().join(',');
  const key = `${wanted}|${start}|${end}|${employeeId ?? ''}`;
  const on = enabled && wanted !== '';
  const [done, setDone] = useState<{ key: string; days: UpdatedDays; error: string } | null>(null);

  useEffect(() => {
    if (!on) return;
    let live = true;
    readUpdated(new Set(wanted.split(',')), start, end, employeeId).then(r => {
      if (live) setDone({ key, ...r });
    });
    return () => {
      live = false;
    };
    // `key` carries every value used here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, on]);

  if (!on) return { loading: false, days: NO_DAYS, error: '' };
  return done && done.key === key ? { loading: false, days: done.days, error: done.error } : { loading: true, days: NO_DAYS, error: '' };
}

/** Where a KPI's numbers come from, and the day that data was last entered or changed ('' when not known). */
export type Origin = { from: string; updated: string };

/** For one person's cards: each KPI shown, with its origin. `forms` are the data-form figures, which bring their own day. */
export function usePersonOrigins(
  employeeId: string,
  month: { start: string; end: string },
  settings: KpiSettings,
  own: OwnKpi[],
  formKpis: string[],
  forms: Map<string, FormValue>,
  enabled: boolean
): { origins: Map<string, Origin>; error: string } {
  const { setup } = useFormSetup();
  const kpis = useMemo(() => catalogue(settings, own, { setup, checklists: [] }), [settings, own, setup]);
  // The app's KPIs and the company's own that are in use, and the role's form KPIs.
  const shown = [...catalogue(settings, own).map(k => k.id), ...formKpis];
  const { days, error } = useUpdatedDays(shown, month.start, month.end, enabled, employeeId);
  const mine = days.get(employeeId);
  return {
    origins: new Map(shown.map(id => [id, { from: sourceOf(id, kpis, setup), updated: (isFormKpi(id) ? forms.get(id)?.updated : mine?.get(id)) ?? '' }])),
    error,
  };
}
