// Ported from admin-web/lib/useMonthReview.ts — keep the two in step (see mobile-app/README.md, "Shared logic").
import { useMemo } from 'react';
import { useKpiOverview } from './useKpiOverview';
import { useKpiSettings } from './useKpiSettings';
import { useOwnKpis } from './useOwnKpis';
import { useOwnMonth } from './useOwnKpiValues';
import { useServiceMonth } from './useServiceLog';
import { useRebooking } from './useRebookingKpi';
import { useFeedbackMonth } from './useFeedbackKpi';
import { useColleagueMonth } from './useColleagueKpi';
import { useAllFormValues, useKpiRoles } from './useKpiRoles';
import { useFormSetup } from './useFormSetup';
import { COLLEAGUE_KPIS } from './colleagueKpi';
import { isKpiOn } from './kpiSettings';
import { catalogue, isFormKpi } from './kpiRoles';
import { buildFigures, monthItems, roleOn, type Figure } from './kpiPublish';
import { useUpdatedDays } from './useKpiUpdated';
import { problemsOf } from './kpiLoad';
import type { Employee } from '../types';

export type ReviewRow = { employee: Employee; role: string; figures: Figure[] };

/**
 * Everyone's figures for the month `start`..`end`, worked out the same way as on the KPI pages: what the review page
 * shows and what publishing freezes. `problems` lists what could not be read; a month is not published while any is left.
 */
export function useMonthReview(start: string, end: string): { loading: boolean; rows: ReviewRow[]; problems: string[] } {
  const overview = useKpiOverview(start, end);
  const { settings, loaded } = useKpiSettings();
  const own = useOwnKpis();
  const roles = useKpiRoles();
  const forms = useFormSetup();
  const ownIds = useMemo(() => own.inUse.map(k => k.id), [own.inUse]);
  const services = useServiceMonth(start, end);
  const rebooking = useRebooking(start, end, isKpiOn('rebooking', settings));
  const feedback = useFeedbackMonth(start, end, isKpiOn('feedback', settings) || isKpiOn('nps', settings));
  const colleagues = useColleagueMonth(start, end, COLLEAGUE_KPIS.some(id => isKpiOn(id, settings)));
  const typed = useOwnMonth(ownIds, start, end);

  const setup = roles.data;
  const kpis = useMemo(() => catalogue(settings, own.kpis, { setup: forms.setup, checklists: setup?.checklists ?? [] }), [settings, own.kpis, forms.setup, setup?.checklists]);
  const people = useMemo(
    () =>
      overview.employees.map(employee => {
        const role = roleOn(employee.designation, setup?.roles ?? [], setup?.plans ?? [], end);
        return { employee, role: role.name, items: monthItems(role.items, kpis) };
      }),
    [overview.employees, setup, kpis, end]
  );
  const ready = !overview.loading && loaded && own.loaded && !!setup && !forms.loading;
  const formIds = people.filter(p => p.items.some(i => isFormKpi(i.kpi))).map(p => p.employee.id);
  const formValues = useAllFormValues(formIds, { start, end }, ready && formIds.length > 0);
  const updated = useUpdatedDays(people.flatMap(p => p.items.map(i => i.kpi)), start, end, ready);

  const loading = !ready || services.loading || rebooking.loading || feedback.loading || colleagues.loading || typed.loading || formValues.loading || updated.loading;
  const problems = problemsOf(overview.error, overview.problem, own.error, setup && !setup.missing ? setup.error : '', services.error, rebooking.error, feedback.error, colleagues.error, typed.error, formValues.error, updated.error);
  const rows: ReviewRow[] = loading
    ? []
    : people.map(p => {
        const id = p.employee.id;
        const mine = new Map<string, number>();
        for (const [kpi, values] of typed.byKpi) {
          const v = values.get(id);
          if (v != null) mine.set(kpi, v);
        }
        const data = {
          attendance: overview.attendance.get(id),
          services: services.byEmployee?.get(id),
          rebooking: rebooking.byEmployee?.get(id),
          feedback: feedback.byEmployee?.get(id),
          nps: feedback.nps?.get(id),
          colleagues: colleagues.bySubject?.get(id),
          own: mine,
          forms: formValues.byEmployee.get(id) ?? new Map(),
          updated: updated.days.get(id),
        };
        return { employee: p.employee, role: p.role, figures: buildFigures(p.items, kpis, data, settings) };
      });
  return { loading, rows, problems };
}
