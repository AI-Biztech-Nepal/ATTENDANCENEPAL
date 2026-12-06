import React, { useMemo, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { colors } from '../../theme';
import { buildMonth, formatAdDate, formatDateTime, monthDateRange, stepAnchor, type CalendarAnchor } from '../../lib/calendar';
import { monthShown, notShownText, useMonthFor } from '../../lib/useMonthFor';
import PublishedFigures from './PublishedFigures';
import { useCalendarSystem } from '../../lib/CalendarSystemContext';
import { otherCalendarSpan, visibleGroups, type KpiGroupId } from '../../lib/kpi';
import { isFormKpi, settingsForRole } from '../../lib/kpiRoles';
import { onlyOn, ownColumnId } from '../../lib/ownKpi';
import { useFormValues, useKpiTargets } from '../../lib/useKpiRoles';
import { isKpiOn, kpiLabel, type KpiId } from '../../lib/kpiSettings';
import { problemsOf } from '../../lib/kpiLoad';
import { COLLEAGUE_KPIS } from '../../lib/colleagueKpi';
import { weekBars } from '../../lib/serviceKpi';
import { addDays } from '../../lib/taskClock';
import type { ReportKind } from '../../lib/reportKpi';
import { useEmployeeKpi } from '../../lib/useEmployeeKpi';
import { useKpiSettings } from '../../lib/useKpiSettings';
import { useOwnKpis } from '../../lib/useOwnKpis';
import { usePersonOwn } from '../../lib/useOwnKpiValues';
import { usePersonServices } from '../../lib/useServiceLog';
import { utilisationOf } from '../../lib/serviceLog';
import { usePersonFeedback } from '../../lib/useFeedbackKpi';
import { usePersonColleagues } from '../../lib/useColleagueKpi';
import { usePersonRebooking } from '../../lib/useRebookingKpi';
import { useMyColleagues, useMyRebooking } from '../../lib/useMyKpi';
import { usePersonOrigins } from '../../lib/useKpiUpdated';
import { AttendanceCard, ColleagueCard, FeedbackCard, FormKpiCard, NpsCard, OwnKpiCard, RebookingCard, ServicesCard, TargetsProvider, UtilisationCard } from './KpiCards';
import { CardModeProvider, LoadProblems, Message, MonthStepper, OriginsProvider, SLATE } from './KpiUi';
import KpiReportDialog from './KpiReports';

/**
 * One person's KPIs, the cards of the owner's sheet each with the chart that suits it, next to the person's own last month. The employee's own
 * "My KPIs" (`mine`) and an admin's Overview section for one person are the same screen with a different voice and a different way to read
 * rows that belong to other people: the cards talk TO the person on their own, ABOUT them for an admin. Nothing is added up, ranked or set
 * against anyone else. Same as admin-web/app/(employee)/my-kpis/page.tsx and app/(admin)/kpis/[employeeId]/page.tsx.
 */
export default function PersonKpis({ employeeId, mine, anchor, onAnchor, openFeedback, typeInForm, openReview }: {
  employeeId: string;
  mine: boolean;
  /** The month on screen; the screen that owns it can keep the other sections on the same month. */
  anchor: CalendarAnchor;
  onAnchor: (anchor: CalendarAnchor) => void;
  /** "See your forms" / "See what colleagues said": goes to the Feedback section (employee only). */
  openFeedback?: () => void;
  /** "Type in a form": goes to the person's Customer feedback section (admin only). */
  typeInForm?: (monthStart: string) => void;
  /** "Review the month": opens Review and publish on this month (admin only). */
  openReview?: (monthStart: string) => void;
}) {
  const { system } = useCalendarSystem();
  const { start, end } = useMemo(() => monthDateRange(system, anchor), [system, anchor]);
  const previousAnchor = useMemo(() => stepAnchor(system, anchor, -1), [system, anchor]);
  const previous = useMemo(() => monthDateRange(system, previousAnchor), [system, previousAnchor]);
  const label = useMemo(() => buildMonth(system, anchor).label, [system, anchor]);
  // "October" / "Kartik": the month's name without its year, for the "last month" line under a KPI.
  const previousName = useMemo(() => buildMonth(system, previousAnchor).label.split(' ')[0], [system, previousAnchor]);
  const monthName = label.split(' ')[0];
  const otherSpan = useMemo(() => otherCalendarSpan(system, start, end), [system, start, end]);

  const { loading, error, notFound, employee, current, previous: previousKpi, today } = useEmployeeKpi(employeeId, { start, end }, previous);
  const serviceData = usePersonServices(employeeId, { start, end }, previous, start <= today);
  // A month that has not begun still gets its weeks on the chart, empty: pass a day after its end so none is left out.
  const bars = useMemo(() => weekBars(serviceData.dates, start, end, start > today ? addDays(end, 1) : today, system), [serviceData.dates, start, end, today, system]);

  // Which KPIs this company uses, what it calls them and the rules (KPIs > Settings), and the KPIs it added itself.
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
  // The KPIs and targets of this person's role (set up on the website under KPIs > Roles and targets). With none, every KPI shows.
  const targets = useKpiTargets(employeeId, end);
  const plan = useMemo(() => (targets.items.length ? new Map(targets.items.map(i => [i.kpi, i])) : null), [targets.items]);
  const settings = useMemo(() => settingsForRole(company, plan ? new Set(plan.keys()) : null), [company, plan]);
  const own = useMemo(() => onlyOn(ownKpis.kpis).filter(k => !plan || plan.has(ownColumnId(k.id))), [ownKpis.kpis, plan]);
  const groups = useMemo(() => visibleGroups(settings, own), [settings, own]);
  const ownIds = useMemo(() => own.map(k => k.id), [own]);
  // The KPIs of the role that come from the KPI data forms.
  const formKpis = useMemo(() => targets.items.map(i => i.kpi).filter(isFormKpi), [targets.items]);
  const formData = useFormValues(employeeId, { start, end }, previous, formKpis.length > 0);
  const group = (id: KpiGroupId) => groups.find(g => g.id === id);
  const on = (id: KpiId) => isKpiOn(id, settings);
  const attendance = group('attendance');
  const services = group('services');
  const customers = group('customers');
  const colleagues = group('colleagues');
  const ownGroup = group('own');

  const begun = start <= today;
  const feedbackData = usePersonFeedback(employeeId, { start, end }, previous, (on('feedback') || on('nps')) && begun);
  // An employee reads only their own rows, so what needs other people's rows comes through functions that hand over just what is needed.
  const wantColleagues = COLLEAGUE_KPIS.some(on) && begun;
  const colleaguesAdmin = usePersonColleagues(employeeId, { start, end }, previous, wantColleagues && !mine);
  const colleaguesMine = useMyColleagues({ start, end }, previous, wantColleagues && mine);
  const colleagueData = mine ? colleaguesMine : colleaguesAdmin;
  const ownData = usePersonOwn(employeeId, ownIds, { start, end }, previous, ownIds.length > 0 && begun);
  const rebookingAdmin = usePersonRebooking(employeeId, { start, end }, previous, on('rebooking') && begun && !mine);
  const rebookingMine = useMyRebooking(employeeId, { start, end }, previous, on('rebooking') && begun && mine);
  const rebookingData = mine ? rebookingMine : rebookingAdmin;
  // The employee sees a month only once HR has published it, and then exactly as published.
  // An admin sees a published month as published too (locked), with the current calculation a tap away.
  const month = useMonthFor(employeeId, start, end);
  const [currentFor, setCurrentFor] = useState('');
  const frozen = month.loaded && month.state === 'published' && (mine || currentFor !== start);
  const live = mine ? month.loaded && month.state === 'live' && !month.error : month.loaded && !frozen;
  // The cards wait for the role, so that those it leaves out do not flash up first.
  const cards = live && targets.loaded;
  // Under each card: where its numbers come from, and when that data was last entered or changed. It reads the rows behind
  // them, so it is for an admin's page.
  const sources = usePersonOrigins(employeeId, { start, end }, settings, own, formKpis, formData.current, cards && loaded && begun && !mine);

  // Tapping a graph card opens the report behind it in a pop-up (KpiReports.tsx): only this person's own rows on their own screen.
  const [report, setReport] = useState<ReportKind | null>(null);
  const mode = useMemo(
    () => ({ mine, openReport: setReport, openFeedback: mine ? openFeedback : undefined, typeInForm: !mine && typeInForm ? () => typeInForm(start) : undefined }),
    [mine, openFeedback, typeInForm, start]
  );

  if (notFound || error) return <Message title={error || (mine ? 'Your employee record was not found.' : 'That employee was not found.')} />;

  const subtitle = [otherSpan, begun && today <= end ? 'month so far' : ''].filter(Boolean).join(' · ');
  const role = employee ? [employee.department, employee.designation].filter(Boolean).join(' · ') : '';
  const notStarted = start > today;

  return (
    <CardModeProvider value={mode}>
      <View style={{ gap: 14 }}>
        {!mine && (
          <View accessibilityLabel="Employee" style={s.person}>
            <Text style={s.personName}>{employee ? employee.name : 'Loading…'}</Text>
            {role ? <Text style={s.personRole}>{role}</Text> : null}
            {plan ? <Text style={s.personRole}>KPI role: {targets.roleName}</Text> : null}
          </View>
        )}
        <MonthStepper label={label} subtitle={subtitle} onPrevious={() => onAnchor(stepAnchor(system, anchor, -1))} onNext={() => onAnchor(stepAnchor(system, anchor, 1))} />

        {/* A table that is missing or a refused read is said out loud, so a dash never hides a number that could not be read. */}
        {!mine && month.loaded && month.state !== 'live' && (
          <View accessibilityRole="summary" accessibilityLabel="Publishing" style={s.note}>
            <Text style={s.noteText} accessibilityLiveRegion="polite">
              {month.state === 'published'
                ? `Published ${formatDateTime(month.publishedAt, system)}${month.publishedBy ? ` by ${month.publishedBy}` : ''}. ${frozen ? 'These figures are locked.' : 'Showing the current calculation.'}`
                : month.state === 'reopened'
                  ? 'Reopened for correction: not shown to the employee until it is published again.'
                  : month.state === 'unpublished'
                    ? 'Not published: not shown to the employee yet.'
                    : `Published as ${formatAdDate(month.monthStart, system)} to ${formatAdDate(month.monthEnd, system)}. Switch the calendar to see it.`}
            </Text>
            <View style={s.noteLinks}>
              {month.state === 'published' && (
                <TouchableOpacity accessibilityRole="button" onPress={() => setCurrentFor(frozen ? start : '')} style={s.noteLink}>
                  <Text style={s.noteLinkText}>{frozen ? 'Show the current calculation' : 'Show the published figures'}</Text>
                </TouchableOpacity>
              )}
              {openReview && (
                <TouchableOpacity accessibilityRole="link" onPress={() => openReview(start)} style={s.noteLink}>
                  <Text style={s.noteLinkText}>Review the month</Text>
                </TouchableOpacity>
              )}
            </View>
          </View>
        )}

        <LoadProblems
          problems={
            live ? problemsOf(month.error, serviceData.error, rebookingData.error, feedbackData.error, colleagueData.error, ownKpis.error, ownData.error, targets.error, formData.error, sources.error) : problemsOf(month.error)
          }
        />

        {(!month.loaded || (live && !targets.loaded)) && <Message title="Loading…" />}
        {frozen && <PublishedFigures figures={month.figures} mine={mine} />}
        {mine && month.loaded && !monthShown(month) && !month.error && <Message title={notShownText(month, label, system)} />}

        <TargetsProvider value={plan}>
        <OriginsProvider value={sources.origins}>
        {cards && attendance && (
          <AttendanceCard
            eyebrow={attendance.title}
            name={kpiLabel('attendance', settings)}
            current={current}
            previous={previousKpi}
            previousName={previousName}
            loading={loading || !loaded}
            notStarted={notStarted}
          />
        )}
        {cards && services && on('services') && (
          <ServicesCard
            eyebrow={services.title}
            name={kpiLabel('services', settings, 'Number of services performed')}
            data={serviceData}
            bars={bars}
            monthName={monthName}
            previousName={previousName}
            thisMonthSoFar={begun && today <= end}
            notStarted={notStarted}
          />
        )}
        {cards && services && on('rebooking') && (
          <RebookingCard
            eyebrow={services.title}
            name={kpiLabel('rebooking', settings)}
            data={loaded ? rebookingData : { ...rebookingData, loading: true }}
            monthName={monthName}
            previousName={previousName}
            notStarted={notStarted}
          />
        )}
        {cards && services && on('utilisation') && (
          <UtilisationCard eyebrow={services.title} name={kpiLabel('utilisation', settings)} data={serviceData} current={utilisation.current} previous={utilisation.previous} monthName={monthName} previousName={previousName} notStarted={notStarted} />
        )}
        {cards && customers && on('feedback') && (
          <FeedbackCard
            eyebrow={customers.title}
            name={kpiLabel('feedback', settings)}
            data={loaded ? feedbackData : { ...feedbackData, loading: true }}
            monthName={monthName}
            previousName={previousName}
            notStarted={notStarted}
          />
        )}
        {cards && customers && on('nps') && (
          <NpsCard eyebrow={customers.title} name={kpiLabel('nps', settings)} data={loaded ? feedbackData : { ...feedbackData, loading: true }} monthName={monthName} previousName={previousName} notStarted={notStarted} />
        )}
        {cards && colleagues && <ColleagueCard group={colleagues} settings={settings} data={colleagueData} previousName={previousName} notStarted={notStarted} />}
        {cards &&
          ownGroup &&
          own.map(k => (
            <OwnKpiCard
              key={k.id}
              kpiId={ownColumnId(k.id)}
              eyebrow={ownGroup.title}
              name={k.name}
              data={{ loading: ownData.loading, current: ownData.byKpi.get(k.id)?.current ?? null, previous: ownData.byKpi.get(k.id)?.previous ?? null, error: ownData.error }}
              monthName={monthName}
              previousName={previousName}
              notStarted={notStarted}
            />
          ))}
        {cards &&
          formKpis.map(kpi => <FormKpiCard key={kpi} kpi={kpi} data={formData} monthName={monthName} previousName={previousName} thisMonthSoFar={begun && today <= end} notStarted={notStarted} />)}
        {cards && groups.length === 0 && formKpis.length === 0 && <Message title="No KPIs to show." />}
        </OriginsProvider>
        </TargetsProvider>
      </View>

      {report && (employee || mine) && (
        <KpiReportDialog
          kind={report}
          onClose={() => setReport(null)}
          ctx={{ employeeId, start, end, monthLabel: label, personName: mine ? 'You' : employee?.name ?? '', mine, today, attendance: current }}
        />
      )}
    </CardModeProvider>
  );
}

const s = StyleSheet.create({
  person: { backgroundColor: colors.white, borderRadius: 14, borderWidth: 1, borderColor: colors.slate200, paddingHorizontal: 16, paddingVertical: 14 },
  personName: { fontSize: 20, fontWeight: '800', color: colors.ink },
  personRole: { fontSize: 13, color: SLATE[600], marginTop: 2 },
  note: { backgroundColor: colors.white, borderRadius: 14, borderWidth: 1, borderColor: colors.slate200, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 4 },
  noteText: { fontSize: 13.5, fontWeight: '700', color: SLATE[700], lineHeight: 19 },
  noteLinks: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 18 },
  noteLink: { minHeight: 44, justifyContent: 'center' },
  noteLinkText: { fontSize: 13.5, fontWeight: '800', color: colors.accent, textDecorationLine: 'underline' },
});
