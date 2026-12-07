import React, { useCallback, useMemo, useState } from 'react';
import { StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { colors } from '../theme';
import { buildMonth, monthDateRange, stepAnchor, todayAnchor } from '../lib/calendar';
import { useCalendarSystem } from '../lib/CalendarSystemContext';
import { attendanceFigure, otherCalendarSpan, visibleGroups, type AttendanceKpi, type KpiGroup } from '../lib/kpi';
import { isKpiOn } from '../lib/kpiSettings';
import { problemsOf } from '../lib/kpiLoad';
import { serviceWord } from '../lib/serviceKpi';
import { rebookingPct } from '../lib/rebookingKpi';
import { hoursText, utilisationOf, utilisationPct } from '../lib/serviceLog';
import { averageText, feedbackState, formWord } from '../lib/feedbackKpi';
import { npsState, scoreText } from '../lib/npsKpi';
import { RELATION_OF_KPI, reviewWord, roleState, COLLEAGUE_KPIS } from '../lib/colleagueKpi';
import { isOwnColumn, numberText, ownIdOf } from '../lib/ownKpi';
import { useKpiOverview } from '../lib/useKpiOverview';
import { useKpiSettings } from '../lib/useKpiSettings';
import { useServiceMonth } from '../lib/useServiceLog';
import { useRebooking } from '../lib/useRebookingKpi';
import { useFeedbackMonth } from '../lib/useFeedbackKpi';
import { useColleagueMonth } from '../lib/useColleagueKpi';
import { useOwnKpis } from '../lib/useOwnKpis';
import { useOwnMonth } from '../lib/useOwnKpiValues';
import { askFor, useKpiMonths, usePublishAsks } from '../lib/useKpiMonths';
import { monthStanding } from '../lib/kpiPublish';
import type { Employee } from '../types';
import { Button, LoadProblems, Message, MonthStepper, Page, SLATE } from '../components/kpi/KpiUi';
import { PickerField } from '../components/kpi/FormParts';

/**
 * Every employee against every KPI for one month, an admin's or HR's view: one card per person, the KPIs of the owner's sheet down it. Each KPI
 * stands on its own: there is no total, no ranking and no weighting, and people are listed by name. A dash means there is nothing to show yet,
 * or its numbers could not be read (the note above the list says so in that case). A card opens that person's own KPI screen for the same
 * month. Same as admin-web/app/(admin)/kpis/page.tsx (the table there is cards here, because a phone has no room for a wide table).
 */
export default function KpisScreen({ navigation }: any) {
  const { system } = useCalendarSystem();
  const [anchor, setAnchor] = useState(() => todayAnchor());
  const [department, setDepartment] = useState('');
  const [search, setSearch] = useState('');

  const { start, end } = useMemo(() => monthDateRange(system, anchor), [system, anchor]);
  const label = useMemo(() => buildMonth(system, anchor).label, [system, anchor]);
  const otherSpan = useMemo(() => otherCalendarSpan(system, start, end), [system, start, end]);

  const { loading, error, employees, attendance, today } = useKpiOverview(start, end);
  const services = useServiceMonth(start, end, start <= today);
  // Which KPIs this company uses, and what it calls them (KPIs > Settings), and the KPIs it added itself.
  const { settings, loaded } = useKpiSettings();
  const ownKpis = useOwnKpis();
  const groups = useMemo(() => visibleGroups(settings, ownKpis.kpis), [settings, ownKpis.kpis]);
  const ownIds = useMemo(() => ownKpis.inUse.map(k => k.id), [ownKpis.inUse]);
  const begun = start <= today;
  const own = useOwnMonth(ownIds, start, end, ownIds.length > 0 && begun);
  const feedback = useFeedbackMonth(start, end, (isKpiOn('feedback', settings) || isKpiOn('nps', settings)) && begun);
  const colleagues = useColleagueMonth(start, end, COLLEAGUE_KPIS.some(id => isKpiOn(id, settings)) && begun);
  const rebooking = useRebooking(start, end, isKpiOn('rebooking', settings) && begun);
  // Whether the month is published, read again on coming back from Review and publish.
  const months = useKpiMonths();
  const asks = usePublishAsks();
  const reloadMonths = months.reload;
  const reloadAsks = asks.reload;
  useFocusEffect(
    useCallback(() => {
      reloadMonths();
      reloadAsks();
    }, [reloadMonths, reloadAsks])
  );
  const standing = monthStanding(months.months, start, end);
  const askedPublish = standing.kind !== 'published' && standing.kind !== 'other' && !!askFor(asks.asks, start, end);
  const asked = (standing.kind === 'published' && !!standing.month.asked_at) || askedPublish;
  const pill = askedPublish
    ? `${standing.kind === 'reopened' ? 'Reopened' : 'Not published'} · publishing asked`
    : standing.kind === 'open' ? null : standing.kind === 'reopened' ? 'Reopened' :standing.kind === 'other' ? 'Published by the other calendar' : asked ? 'Published · reopening asked' : 'Published';

  const departments = useMemo(() => [...new Set(employees.map(e => e.department).filter((d): d is string => !!d))].sort((a, b) => a.localeCompare(b)), [employees]);
  // A department that is not in the new month's list is the same as "all".
  const activeDepartment = departments.includes(department) ? department : '';
  const term = search.trim().toLowerCase();
  const shown = useMemo(
    () => employees.filter(e => (!activeDepartment || e.department === activeDepartment) && (!term || [e.name, e.employee_code, e.department, e.designation, e.phone, e.email].some(v => !!v && v.toLowerCase().includes(term)))),
    [employees, activeDepartment, term]
  );

  const problems = problemsOf(services.error, rebooking.error, feedback.error, colleagues.error, ownKpis.error, own.error);
  const notStarted = start > today;
  const busy = loading || !loaded || !ownKpis.loaded;

  // One KPI's value for one person: the big line, and a small line under it. `null` is a dash.
  function value(columnId: string, emp: Employee, kpi: AttendanceKpi | undefined): { big: string; small?: string } | null {
    if (busy || notStarted) return null;
    switch (columnId) {
      case 'attendance': {
        if (!kpi || !kpi.tracked || kpi.expectedDays === 0) return null;
        return { big: `${attendanceFigure(kpi)}%`, small: 'present and on time' };
      }
      case 'services': {
        if (services.loading || services.error || !services.byEmployee) return null;
        const n = services.byEmployee.get(emp.id)?.services ?? 0;
        return { big: String(n), small: serviceWord(n) };
      }
      case 'utilisation': {
        const u = utilisationOf(services.byEmployee?.get(emp.id), kpi?.tracked ? kpi.expectedDays : 0, settings.hoursPerDay);
        const pct = utilisationPct(u);
        if (services.loading || services.error || !u || pct == null) return null;
        return { big: `${pct}%`, small: `${hoursText(u.minutes)} of ${hoursText(u.available)}` };
      }
      case 'rebooking': {
        const r = rebooking.byEmployee?.get(emp.id);
        const pct = r ? rebookingPct(r) : null;
        if (rebooking.loading || rebooking.error || rebooking.reason || !r || pct == null) return null;
        return { big: `${pct}%`, small: `${r.back} of ${r.served}${r.open > 0 ? ' · provisional' : ''}` };
      }
      case 'feedback': {
        const st = feedbackState(feedback.byEmployee?.get(emp.id));
        if (feedback.loading || feedback.error || !feedback.byEmployee || st.kind === 'none') return null;
        return { big: `${averageText(st.summary.average)} / 5`, small: `${st.summary.count} ${formWord(st.summary.count)}` };
      }
      case 'nps': {
        const st = npsState(feedback.nps?.get(emp.id));
        if (feedback.loading || feedback.error || !feedback.nps || st.kind === 'none') return null;
        return { big: scoreText(st.summary.score), small: `${st.summary.count} ${formWord(st.summary.count)}` };
      }
      case 'peers':
      case 'manager':
      case 'clevel':
      case 'training': {
        const st = roleState(colleagues.bySubject?.get(emp.id)?.[RELATION_OF_KPI[columnId]]);
        if (colleagues.loading || colleagues.error || !colleagues.bySubject || st.kind === 'none') return null;
        return { big: `${averageText(st.average)} / 5`, small: `${st.given} ${reviewWord(st.given)}` };
      }
      default: {
        if (!isOwnColumn(columnId)) return null;
        const n = own.byKpi.get(ownIdOf(columnId))?.get(emp.id);
        if (own.loading || own.error || n == null) return null;
        return { big: numberText(n) };
      }
    }
  }

  return (
    <Page>
      <MonthStepper label={label} subtitle={otherSpan} onPrevious={() => setAnchor(a => stepAnchor(system, a, -1))} onNext={() => setAnchor(a => stepAnchor(system, a, 1))} />
      {start !== monthDateRange(system, todayAnchor()).start ? (
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="This month" onPress={() => setAnchor(todayAnchor())} style={s.thisMonth}>
          <Text style={s.thisMonthText}>This month</Text>
        </TouchableOpacity>
      ) : null}
      <View style={s.publishRow}>
        {pill ? (
          <View style={[s.pill, standing.kind === 'published' && !asked ? s.pillGood : s.pillWarn]}>
            <Text style={[s.pillText, { color: standing.kind === 'published' && !asked ? colors.goodText : colors.warningText }]}>{pill}</Text>
          </View>
        ) : null}
        <Button label="Review and publish" onPress={() => navigation.navigate('KpiReview', { start })} />
      </View>
      <View style={{ gap: 10 }}>
        <TextInput
          accessibilityLabel="Search employees"
          value={search}
          onChangeText={setSearch}
          placeholder="Search by name"
          placeholderTextColor={colors.slate400}
          autoCapitalize="none"
          autoCorrect={false}
          style={s.search}
        />
        {departments.length > 0 ? (
          <PickerField label="Department" title="Department" value={activeDepartment} placeholder="All departments" options={[{ id: '', label: 'All departments' }, ...departments.map(d => ({ id: d, label: d }))]} onChange={setDepartment} />
        ) : null}
      </View>

      {error ? <Message title={error} /> : null}
      <LoadProblems problems={problems} />

      {busy ? (
        <Text style={s.state}>Loading…</Text>
      ) : shown.length === 0 ? (
        <Text style={s.state}>{term ? `No employee matches “${search.trim()}”.` : 'No employees to show.'}</Text>
      ) : (
        shown.map(emp => {
          const kpi = attendance.get(emp.id);
          return (
            <TouchableOpacity
              key={emp.id}
              accessibilityRole="button"
              accessibilityLabel={`Open ${emp.name}'s KPIs`}
              onPress={() => navigation.navigate('KpiPerson', { employeeId: emp.id, start })}
              style={s.card}
            >
              <Text style={s.name}>{emp.name}</Text>
              <Text style={s.sub}>{subtitle(emp, kpi)}</Text>
              {groups.map(g => (
                <GroupRows key={g.id} group={g} emp={emp} kpi={kpi} value={value} />
              ))}
            </TouchableOpacity>
          );
        })
      )}
    </Page>
  );
}

function GroupRows({ group, emp, kpi, value }: { group: KpiGroup; emp: Employee; kpi: AttendanceKpi | undefined; value: (id: string, e: Employee, k: AttendanceKpi | undefined) => { big: string; small?: string } | null }) {
  return (
    <>
      {group.columns.map(c => {
        const v = value(c.id, emp, kpi);
        return (
          <View key={c.id} style={s.row} accessible accessibilityLabel={`${c.label}: ${v ? `${v.big}${v.small ? `, ${v.small}` : ''}` : 'nothing to show'}`}>
            <Text style={s.rowLabel}>{c.label}</Text>
            <View style={{ alignItems: 'flex-end' }}>
              <Text style={[s.rowValue, !v && { color: SLATE[600] }]}>{v ? v.big : '–'}</Text>
              {v?.small ? <Text style={s.rowSmall}>{v.small}</Text> : null}
            </View>
          </View>
        );
      })}
    </>
  );
}

function subtitle(emp: Employee, kpi: AttendanceKpi | undefined) {
  const parts: string[] = [];
  if (emp.department) parts.push(emp.department);
  if (kpi && !kpi.tracked) parts.push('Excused from attendance');
  else if (kpi && kpi.leaveDays > 0) parts.push(`${kpi.leaveDays} ${kpi.leaveDays === 1 ? 'day' : 'days'} on leave`);
  return parts.join(' · ');
}

const s = StyleSheet.create({
  thisMonth: { alignSelf: 'center', minHeight: 44, justifyContent: 'center', paddingHorizontal: 16, borderRadius: 12, borderWidth: 1, borderColor: '#cbd5e1', backgroundColor: colors.white },
  thisMonthText: { fontSize: 14, fontWeight: '700', color: SLATE[700] },
  publishRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 },
  pill: { borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 },
  pillGood: { backgroundColor: colors.goodBg },
  pillWarn: { backgroundColor: colors.warningBg },
  pillText: { fontSize: 12, fontWeight: '800' },
  search: { minHeight: 48, borderRadius: 10, borderWidth: 1, borderColor: '#cbd5e1', backgroundColor: colors.white, paddingHorizontal: 12, fontSize: 15, color: colors.ink },
  state: { textAlign: 'center', paddingVertical: 28, fontSize: 14, color: SLATE[600] },
  card: { backgroundColor: colors.white, borderRadius: 14, borderWidth: 1, borderColor: colors.slate200, paddingHorizontal: 16, paddingVertical: 14 },
  name: { fontSize: 16, fontWeight: '800', color: colors.ink },
  sub: { fontSize: 12.5, color: SLATE[600], marginTop: 1, marginBottom: 6 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12, paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.slate100 },
  rowLabel: { flex: 1, fontSize: 13, fontWeight: '600', color: SLATE[700] },
  rowValue: { fontSize: 14.5, fontWeight: '800', color: colors.ink },
  rowSmall: { fontSize: 11.5, color: SLATE[600] },
});
