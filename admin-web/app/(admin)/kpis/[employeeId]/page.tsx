'use client';

import { Suspense, useMemo, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { useCalendarSystem } from '@/lib/calendarSystem';
import { buildMonth, monthDateRange, stepAnchor, todayAnchor } from '@/lib/calendar';
import { otherCalendarSpan, parseMonthParam, visibleGroups, type KpiGroupId } from '@/lib/kpi';
import { isKpiOn, kpiLabel, type KpiId } from '@/lib/kpiSettings';
import { isFormKpi, settingsForRole } from '@/lib/kpiRoles';
import { onlyOn, ownColumnId } from '@/lib/ownKpi';
import { useEmployeeKpi } from '@/lib/useEmployeeKpi';
import { useKpiSettings } from '@/lib/useKpiSettings';
import { useMonthInUrl } from '@/lib/useMonthInUrl';
import { usePersonServices } from '@/lib/useServiceLog';
import { utilisationOf } from '@/lib/serviceLog';
import { usePersonRebooking } from '@/lib/useRebookingKpi';
import { usePersonFeedback } from '@/lib/useFeedbackKpi';
import { usePersonColleagues } from '@/lib/useColleagueKpi';
import { COLLEAGUE_KPIS } from '@/lib/colleagueKpi';
import { weekBars } from '@/lib/serviceKpi';
import { addDays } from '@/lib/taskSchedule';
import { problemsOf } from '@/lib/kpiLoad';
import { useOwnKpis } from '@/lib/useOwnKpis';
import { usePersonOwn } from '@/lib/useOwnKpiValues';
import { useFormValues, useIsAdmin, useKpiTargets } from '@/lib/useKpiRoles';
import { useMonthFor } from '@/lib/useKpiMonths';
import { usePersonOrigins } from '@/lib/useKpiUpdated';
import { formatAdDate, formatDateTime } from '@/lib/calendar';
import PublishedFigures from '@/components/kpi/PublishedFigures';
import Link from 'next/link';
import Avatar from '@/components/Avatar';
import LoadProblems from '@/components/kpi/LoadProblems';
import MonthStepper from '@/components/kpi/MonthStepper';
import { AttendanceCard, CardModeProvider, ColleagueCard, FeedbackCard, FormKpiCard, NpsCard, OwnKpiCard, OriginsProvider, RebookingCard, ServicesCard, TargetsProvider, UtilisationCard } from '@/components/kpi/EmployeeKpiCards';
import KpiReportDialog from '@/components/kpi/KpiReports';
import type { ReportKind } from '@/lib/reportKpi';

// One person's KPIs: the Overview section of their pages (the layout has the way back, their name and the other
// sections). It is opened by clicking a name on the KPI list, which also passes the month it was looking at
// (`?date=`). Only the
// KPIs from the owner's sheet are here, each with the chart that suits it, and nothing is added up or
// ranked. Each card compares the person with their own last month, never with another person.
export default function EmployeeKpiPage() {
  // useSearchParams needs a Suspense boundary, like the other pages that read the address.
  return (
    <Suspense fallback={null}>
      <EmployeeKpi />
    </Suspense>
  );
}

function EmployeeKpi() {
  // Clicking a graph card opens the report behind it in a pop-up (components/kpi/KpiReports.tsx).
  const [report, setReport] = useState<ReportKind | null>(null);
  const mode = useMemo(() => ({ mine: false, feedbackHref: null, openReport: setReport }), []);
  return (
    <CardModeProvider value={mode}>
      <EmployeeKpiBody report={report} onClose={() => setReport(null)} />
    </CardModeProvider>
  );
}

function EmployeeKpiBody({ report, onClose }: { report: ReportKind | null; onClose: () => void }) {
  const { employeeId } = useParams<{ employeeId: string }>();
  const params = useSearchParams();
  const { system } = useCalendarSystem();
  const [anchor, setAnchor] = useState(() => parseMonthParam(params.get('date')) ?? todayAnchor());

  const { start, end } = useMemo(() => monthDateRange(system, anchor), [system, anchor]);
  const previousAnchor = useMemo(() => stepAnchor(system, anchor, -1), [system, anchor]);
  const previous = useMemo(() => monthDateRange(system, previousAnchor), [system, previousAnchor]);
  const label = useMemo(() => buildMonth(system, anchor).label, [system, anchor]);
  // "October" / "Kartik": the month's name without its year, for the "last month" line under a KPI.
  const previousName = useMemo(() => buildMonth(system, previousAnchor).label.split(' ')[0], [system, previousAnchor]);
  const otherSpan = useMemo(() => otherCalendarSpan(system, start, end), [system, start, end]);

  useMonthInUrl(start);
  const { loading, error, notFound, employee, current, previous: previousKpi, today } = useEmployeeKpi(employeeId, { start, end }, previous);
  const serviceData = usePersonServices(employeeId, { start, end }, previous, start <= today);
  // A month that has not begun still gets its weeks on the chart, empty: pass a day after its end so none is left out.
  const bars = useMemo(() => weekBars(serviceData.dates, start, end, start > today ? addDays(end, 1) : today, system), [serviceData.dates, start, end, today, system]);
  // "November" / "Mangsir": the month's name without its year.
  const monthName = label.split(' ')[0];
  // Which KPIs this company uses, and what it calls them (KPIs > Settings).
  const { settings: company, loaded } = useKpiSettings();
  // Time with customers out of the working day: the working days so far are those attendance counts.
  const utilisation = useMemo(
    () => ({
      current: utilisationOf(serviceData.current, current?.tracked ? current.expectedDays : 0, company.hoursPerDay),
      previous: utilisationOf(serviceData.previous, previousKpi?.tracked ? previousKpi.expectedDays : 0, company.hoursPerDay),
    }),
    [serviceData.current, serviceData.previous, current, previousKpi, company.hoursPerDay]
  );
  // The KPIs the company added itself (Settings > "Add your own KPI"): one card each, with this person's typed-in number.
  const ownKpis = useOwnKpis();
  // The KPIs and targets of this person's role (KPIs > Roles and targets). With none, every KPI shows, as before.
  const targets = useKpiTargets(employeeId, end);
  const plan = useMemo(() => (targets.items.length ? new Map(targets.items.map(i => [i.kpi, i])) : null), [targets.items]);
  const isAdmin = useIsAdmin();
  const settings = useMemo(() => settingsForRole(company, plan ? new Set(plan.keys()) : null), [company, plan]);
  const own = useMemo(() => onlyOn(ownKpis.kpis).filter(k => !plan || plan.has(ownColumnId(k.id))), [ownKpis.kpis, plan]);
  const groups = useMemo(() => visibleGroups(settings, own), [settings, own]);
  const ownIds = useMemo(() => own.map(k => k.id), [own]);
  // The KPIs of the role that come from the KPI data forms.
  const formKpis = useMemo(() => targets.items.map(i => i.kpi).filter(isFormKpi), [targets.items]);
  const formData = useFormValues(employeeId, { start, end }, previous, formKpis.length > 0);
  // A published month shows what was published; the current calculation is a click away.
  const month = useMonthFor(employeeId, start, end);
  const [currentFor, setCurrentFor] = useState('');
  const frozen = month.state === 'published' && currentFor !== start;
  const group = (id: KpiGroupId) => groups.find(g => g.id === id);
  const on = (id: KpiId) => isKpiOn(id, settings);
  const customers = group('customers');
  const services = group('services');
  const colleagues = group('colleagues');
  const ownGroup = group('own');
  const attendance = group('attendance');
  const feedbackData = usePersonFeedback(employeeId, { start, end }, previous, (on('feedback') || on('nps')) && start <= today);
  const colleagueData = usePersonColleagues(employeeId, { start, end }, previous, COLLEAGUE_KPIS.some(on) && start <= today);
  const ownData = usePersonOwn(employeeId, ownIds, { start, end }, previous, ownIds.length > 0 && start <= today);
  const rebookingData = usePersonRebooking(employeeId, { start, end }, previous, on('rebooking') && start <= today);
  // Under each card: where its numbers come from, and when that data was last entered or changed.
  const sources = usePersonOrigins(employeeId, { start, end }, settings, own, formKpis, formData.current, loaded && targets.loaded && month.loaded && !frozen && start <= today);

  if (notFound || error) {
    return (
      <div className="flex flex-col gap-4">
        <p role="alert" className="m-0 rounded-xl border border-slate-200 bg-white px-5 py-6 text-sm font-semibold text-slate-700 shadow-sm">
          {error || 'That employee was not found.'}
        </p>
      </div>
    );
  }

  const subtitle = [otherSpan, start <= today && today <= end ? 'month so far' : ''].filter(Boolean).join(' · ');
  const role = employee ? [employee.department, employee.designation].filter(Boolean).join(' · ') : '';

  return (
    <div className="flex flex-col gap-4">
      <section aria-label="Employee and month" className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4 rounded-xl border border-slate-200 bg-white px-6 py-4 shadow-sm">
        <div className="flex items-center gap-4">
          {employee ? <Avatar name={employee.name} photoUrl={employee.profile_photo_url} className="h-14 w-14 text-xl" /> : <div className="h-14 w-14 rounded-full bg-slate-100" />}
          <div>
            <div className="text-xl font-extrabold text-ink">{employee ? employee.name : 'Loading…'}</div>
            {role && <div className="mt-0.5 text-[13px] text-slate-600">{role}</div>}
            {plan && (
              <div className="mt-0.5 text-[13px] text-slate-600">
                KPI role: <b className="text-ink">{targets.roleName}</b>
                {isAdmin && (
                  <Link href={targets.roleId ? `/kpis/roles/${targets.roleId}` : '/kpis/roles'} className="ml-2 inline-block py-1 font-extrabold text-teal-700 underline">
                    Change targets
                  </Link>
                )}
              </div>
            )}
          </div>
        </div>
        <MonthStepper
          label={label}
          subtitle={subtitle}
          onPrevious={() => setAnchor(a => stepAnchor(system, a, -1))}
          onNext={() => setAnchor(a => stepAnchor(system, a, 1))}
        />
      </section>

      {month.state !== 'live' && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-5 py-3 text-sm font-semibold text-slate-700 shadow-sm">
          <span>
            {month.state === 'published'
              ? `Published ${formatDateTime(month.publishedAt, system)}${month.publishedBy ? ` by ${month.publishedBy}` : ''}. ${frozen ? 'These figures are locked.' : 'Showing the current calculation.'}`
              : month.state === 'reopened'
                ? 'Reopened for correction: not shown to the employee until it is published again.'
                : month.state === 'unpublished'
                  ? 'Not published: not shown to the employee yet.'
                  : `Published as ${formatAdDate(month.monthStart, system)} to ${formatAdDate(month.monthEnd, system)}. Switch the calendar to see it.`}
          </span>
          <span className="flex flex-wrap items-center gap-4">
            {month.state === 'published' && (
              <button type="button" onClick={() => setCurrentFor(frozen ? start : '')} className="min-h-[44px] font-extrabold text-teal-700 underline">
                {frozen ? 'Show the current calculation' : 'Show the published figures'}
              </button>
            )}
            <Link href={`/kpis/review?date=${start}`} className="inline-flex min-h-[44px] items-center font-extrabold text-teal-700 underline">
              Review the month
            </Link>
          </span>
        </div>
      )}

      {/* A table that is missing or a refused read is said out loud, so a dash never hides a number that could not be read. */}
      <LoadProblems problems={problemsOf(month.error, serviceData.error, rebookingData.error, feedbackData.error, colleagueData.error, ownKpis.error, ownData.error, targets.error, formData.error, sources.error)} />

      {/* Waits for the role, so that cards it leaves out do not flash up first. */}
      {(!targets.loaded || !month.loaded) && <p className="m-0 text-sm text-slate-600">Loading…</p>}
      {month.loaded && frozen && <PublishedFigures figures={month.figures} mine={false} />}
      {targets.loaded && month.loaded && !frozen && groups.length === 0 && formKpis.length === 0 && <p className="m-0 text-sm text-slate-600">No KPIs to show.</p>}
      <TargetsProvider value={plan}>
      <OriginsProvider value={sources.origins}>
      {targets.loaded && month.loaded && !frozen && (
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
            typeInHref={`/kpis/${employeeId}/feedback?date=${start}`}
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
      </OriginsProvider>
      </TargetsProvider>

      {report && employee && (
        <KpiReportDialog
          kind={report}
          onClose={onClose}
          ctx={{ employeeId, start, end, monthLabel: label, personName: employee.name, mine: false, today, attendance: current }}
        />
      )}
    </div>
  );
}
