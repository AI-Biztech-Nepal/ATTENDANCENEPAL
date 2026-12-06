'use client';

import { useMemo, useState } from 'react';
import { usePageTitle } from '@/lib/pageTitle';
import { useCalendarSystem } from '@/lib/calendarSystem';
import { buildMonth, monthDateRange, stepAnchor, todayAnchor } from '@/lib/calendar';
import { otherCalendarSpan, visibleGroups, type KpiGroupId } from '@/lib/kpi';
import { isKpiOn, kpiLabel, type KpiId } from '@/lib/kpiSettings';
import { isFormKpi, settingsForRole } from '@/lib/kpiRoles';
import { onlyOn, ownColumnId } from '@/lib/ownKpi';
import { problemsOf } from '@/lib/kpiLoad';
import { COLLEAGUE_KPIS } from '@/lib/colleagueKpi';
import { weekBars } from '@/lib/serviceKpi';
import { addDays } from '@/lib/taskSchedule';
import { useEmployeeKpi } from '@/lib/useEmployeeKpi';
import { useKpiSettings } from '@/lib/useKpiSettings';
import { useOwnKpis } from '@/lib/useOwnKpis';
import { usePersonOwn } from '@/lib/useOwnKpiValues';
import { usePersonServices } from '@/lib/useServiceLog';
import { utilisationOf } from '@/lib/serviceLog';
import { usePersonFeedback } from '@/lib/useFeedbackKpi';
import { useMyColleagues, useMyEmployeeId, useMyRebooking } from '@/lib/useMyKpi';
import { useFormValues, useKpiTargets } from '@/lib/useKpiRoles';
import { monthShown, notShownText, useMonthFor } from '@/lib/useKpiMonths';
import PublishedFigures from '@/components/kpi/PublishedFigures';
import { PageBody } from '@/components/employee/parts';
import LoadProblems from '@/components/kpi/LoadProblems';
import MonthStepper from '@/components/kpi/MonthStepper';
import { AttendanceCard, CardModeProvider, ColleagueCard, FeedbackCard, FormKpiCard, NpsCard, OwnKpiCard, RebookingCard, ServicesCard, TargetsProvider, UtilisationCard } from '@/components/kpi/EmployeeKpiCards';
import KpiReportDialog from '@/components/kpi/KpiReports';
import type { ReportKind } from '@/lib/reportKpi';

// My KPIs: the person's own KPIs from the owner's sheet (and any the company added), each with the chart that suits it, next to last
// month's. It is the same numbers, worked out the same way, as the admin's page for this person, but it is read only, it talks to
// the person, and it only ever shows their own: nothing is added up, ranked or set against a colleague. What customers and
// colleagues said, and giving feedback, are on the Feedback page.
export default function MyKpisPage() {
  usePageTitle('My KPIs');
  const employeeId = useMyEmployeeId();
  if (employeeId === undefined) {
    return (
      <PageBody>
        <p className="m-0 text-sm text-slate-600">Loading…</p>
      </PageBody>
    );
  }
  if (employeeId === null) {
    return (
      <PageBody>
        <p role="alert" className="m-0 rounded-xl border border-slate-200 bg-white px-5 py-6 text-sm font-semibold text-slate-700 shadow-sm">
          Your account is not linked to an employee record, so there are no KPIs to show. Ask your admin to link it.
        </p>
      </PageBody>
    );
  }
  return (
    <PageBody>
      <MyKpis employeeId={employeeId} />
    </PageBody>
  );
}

function MyKpis({ employeeId }: { employeeId: string }) {
  const { system } = useCalendarSystem();
  const [anchor, setAnchor] = useState(() => todayAnchor());

  const { start, end } = useMemo(() => monthDateRange(system, anchor), [system, anchor]);
  const previousAnchor = useMemo(() => stepAnchor(system, anchor, -1), [system, anchor]);
  const previous = useMemo(() => monthDateRange(system, previousAnchor), [system, previousAnchor]);
  const label = useMemo(() => buildMonth(system, anchor).label, [system, anchor]);
  // "October" / "Kartik": the month's name without its year, for the "last month" line under a KPI.
  const previousName = useMemo(() => buildMonth(system, previousAnchor).label.split(' ')[0], [system, previousAnchor]);
  const monthName = label.split(' ')[0];
  const otherSpan = useMemo(() => otherCalendarSpan(system, start, end), [system, start, end]);

  const { loading, error, notFound, current, previous: previousKpi, today } = useEmployeeKpi(employeeId, { start, end }, previous);
  const serviceData = usePersonServices(employeeId, { start, end }, previous, start <= today);
  // A month that has not begun still gets its weeks on the chart, empty: pass a day after its end so none is left out.
  const bars = useMemo(() => weekBars(serviceData.dates, start, end, start > today ? addDays(end, 1) : today, system), [serviceData.dates, start, end, today, system]);

  // Which KPIs this company uses, what it calls them and the rules (set by the admin in KPIs > Settings), and the KPIs it added itself.
  const { settings: company, loaded } = useKpiSettings();
  // Time with customers out of the working day: the working days so far are those attendance counts.
  const utilisation = useMemo(
    () => ({
      current: utilisationOf(serviceData.current, current?.tracked ? current.expectedDays : 0, company.hoursPerDay),
      previous: utilisationOf(serviceData.previous, previousKpi?.tracked ? previousKpi.expectedDays : 0, company.hoursPerDay),
    }),
    [serviceData.current, serviceData.previous, current, previousKpi, company.hoursPerDay]
  );
  const ownKpis = useOwnKpis();
  // The KPIs and targets of this person's role. With none, every KPI shows, as before.
  const targets = useKpiTargets(employeeId, end);
  const plan = useMemo(() => (targets.items.length ? new Map(targets.items.map(i => [i.kpi, i])) : null), [targets.items]);
  const settings = useMemo(() => settingsForRole(company, plan ? new Set(plan.keys()) : null), [company, plan]);
  const own = useMemo(() => onlyOn(ownKpis.kpis).filter(k => !plan || plan.has(ownColumnId(k.id))), [ownKpis.kpis, plan]);
  const groups = useMemo(() => visibleGroups(settings, own), [settings, own]);
  const ownIds = useMemo(() => own.map(k => k.id), [own]);
  // The KPIs of the role that come from the KPI data forms.
  const formKpis = useMemo(() => targets.items.map(i => i.kpi).filter(isFormKpi), [targets.items]);
  const formData = useFormValues(employeeId, { start, end }, previous, formKpis.length > 0);
  // A month shows only once HR has published it, and then exactly as published.
  const month = useMonthFor(employeeId, start, end);
  const live = month.loaded && month.state === 'live' && !month.error;
  const group = (id: KpiGroupId) => groups.find(g => g.id === id);
  const on = (id: KpiId) => isKpiOn(id, settings);
  const attendance = group('attendance');
  const services = group('services');
  const customers = group('customers');
  const colleagues = group('colleagues');
  const ownGroup = group('own');

  const feedbackData = usePersonFeedback(employeeId, { start, end }, previous, (on('feedback') || on('nps')) && start <= today);
  const colleagueData = useMyColleagues({ start, end }, previous, COLLEAGUE_KPIS.some(on) && start <= today);
  const ownData = usePersonOwn(employeeId, ownIds, { start, end }, previous, ownIds.length > 0 && start <= today);
  const rebookingData = useMyRebooking(employeeId, { start, end }, previous, on('rebooking') && start <= today);
  // Clicking a graph card opens the report behind it in a pop-up (components/kpi/KpiReports.tsx): only this person's own rows.
  const [report, setReport] = useState<ReportKind | null>(null);
  const mode = useMemo(() => ({ mine: true, feedbackHref: '/my-feedback', openReport: setReport }), []);

  if (notFound || error) {
    return (
      <p role="alert" className="m-0 rounded-xl border border-slate-200 bg-white px-5 py-6 text-sm font-semibold text-slate-700 shadow-sm">
        {error || 'Your employee record was not found.'}
      </p>
    );
  }

  const subtitle = [otherSpan, start <= today && today <= end ? 'month so far' : ''].filter(Boolean).join(' · ');

  return (
    <CardModeProvider value={mode}>
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <MonthStepper label={label} subtitle={subtitle} onPrevious={() => setAnchor(a => stepAnchor(system, a, -1))} onNext={() => setAnchor(a => stepAnchor(system, a, 1))} />
        </div>


        {/* A table that is missing or a refused read is said out loud, so a dash never hides a number that could not be read. */}
        <LoadProblems problems={live ? problemsOf(serviceData.error, rebookingData.error, feedbackData.error, colleagueData.error, ownKpis.error, ownData.error, targets.error, formData.error) : problemsOf(month.error)} />

        {month.loaded && month.state === 'published' && <PublishedFigures figures={month.figures} mine />}
        {month.loaded && !monthShown(month) && !month.error && (
          <p role="status" className="m-0 rounded-xl border border-slate-200 bg-white px-5 py-6 text-sm font-semibold text-slate-700 shadow-sm">
            {notShownText(month, label, system)}
          </p>
        )}
        {/* Waits for the role, so that cards it leaves out do not flash up first. */}
        {(!month.loaded || (live && !targets.loaded)) && <p className="m-0 text-sm text-slate-600">Loading…</p>}
        {live && targets.loaded && groups.length === 0 && formKpis.length === 0 && <p className="m-0 text-sm text-slate-600">No KPIs to show.</p>}
        <TargetsProvider value={plan}>
        {live && targets.loaded && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
          {attendance && (
            <AttendanceCard
              className="md:col-span-2"
              eyebrow={attendance.title}
              name={kpiLabel('attendance', settings)}
              current={current}
              previous={previousKpi}
              previousName={previousName}
              loading={loading || !loaded}
              notStarted={start > today}
            />
          )}
          {services && on('services') && (
            <ServicesCard
              className="md:col-span-2"
              eyebrow={services.title}
              name={kpiLabel('services', settings, 'Number of services performed')}
              data={serviceData}
              bars={bars}
              monthName={monthName}
              previousName={previousName}
              thisMonthSoFar={start <= today && today <= end}
              notStarted={start > today}
            />
          )}
          {services && on('rebooking') && (
            <RebookingCard
              eyebrow={services.title}
              name={kpiLabel('rebooking', settings)}
              data={loaded ? rebookingData : { ...rebookingData, loading: true }}
              monthName={monthName}
              previousName={previousName}
              notStarted={start > today}
            />
          )}
          {services && on('utilisation') && (
            <UtilisationCard
              eyebrow={services.title}
              name={kpiLabel('utilisation', settings)}
              data={serviceData}
              current={utilisation.current}
              previous={utilisation.previous}
              monthName={monthName}
              previousName={previousName}
              notStarted={start > today}
            />
          )}
          {customers && on('feedback') && (
            <FeedbackCard
              eyebrow={customers.title}
              name={kpiLabel('feedback', settings)}
              data={loaded ? feedbackData : { ...feedbackData, loading: true }}
              monthName={monthName}
              previousName={previousName}
              notStarted={start > today}
            />
          )}
          {customers && on('nps') && (
            <NpsCard
              eyebrow={customers.title}
              name={kpiLabel('nps', settings)}
              data={loaded ? feedbackData : { ...feedbackData, loading: true }}
              monthName={monthName}
              previousName={previousName}
              notStarted={start > today}
            />
          )}
          {colleagues && (
            <ColleagueCard className="md:col-span-2 xl:col-span-4" group={colleagues} settings={settings} data={colleagueData} previousName={previousName} notStarted={start > today} />
          )}
          {ownGroup &&
            own.map(k => (
              <OwnKpiCard
                key={k.id}
                kpiId={ownColumnId(k.id)}
                eyebrow={ownGroup.title}
                name={k.name}
                data={{ loading: ownData.loading, current: ownData.byKpi.get(k.id)?.current ?? null, previous: ownData.byKpi.get(k.id)?.previous ?? null, error: ownData.error }}
                monthName={monthName}
                previousName={previousName}
                notStarted={start > today}
              />
            ))}
          {formKpis.map(kpi => (
            <FormKpiCard key={kpi} kpi={kpi} data={formData} monthName={monthName} previousName={previousName} thisMonthSoFar={start <= today && today <= end} notStarted={start > today} />
          ))}
        </div>
        )}
        </TargetsProvider>
      </div>

      {report && (
        <KpiReportDialog
          kind={report}
          onClose={() => setReport(null)}
          ctx={{ employeeId, start, end, monthLabel: label, personName: 'You', mine: true, today, attendance: current }}
        />
      )}
    </CardModeProvider>
  );
}
