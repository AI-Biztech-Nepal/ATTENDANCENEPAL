import React, { useEffect, useMemo, useState } from 'react';
import { useNavigation } from '@react-navigation/native';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { buildMonth, monthDateRange, stepAnchor, todayAnchor } from '../lib/calendar';
import { useCalendarSystem } from '../lib/CalendarSystemContext';
import { otherCalendarSpan } from '../lib/kpi';
import { useOutletTeam } from '../lib/outlet';
import { staffRoleLabel, useStaffRole } from '../lib/staffRole';
import { useFormSetup } from '../lib/useFormSetup';
import { colors } from '../theme';
import { Message, MonthStepper, Page, Segmented, SLATE } from '../components/kpi/KpiUi';
import SessionsEntry from '../components/kpi/SessionsEntry';
import EnquiriesEntry from '../components/kpi/EnquiriesEntry';
import FeedbackEntry from '../components/kpi/FeedbackEntry';
import RevenueEntry from '../components/kpi/RevenueEntry';
import TurnaroundEntry from '../components/kpi/TurnaroundEntry';
import StockEntry from '../components/kpi/StockEntry';
import SafetyEntry from '../components/kpi/SafetyEntry';
import SignOffList from '../components/staff/SignOffList';
import { PersonTasks, Team } from './OutletScreen';

type DeskSection = 'team' | 'sessions' | 'enquiries' | 'feedback';
type SuperviseSection = 'signoff' | 'team' | 'turnaround' | 'stock' | 'safety';

/**
 * The page of a person Admin or HR gave a role: the front desk (their outlet's team today, and the visits, enquiries and customer feedback to type in), the
 * attendant supervisor (the tasks to check, and the team's tasks) or finance (revenue, budget and cost for each branch). Same as admin-web/app/(employee)/desk, supervise, finance.
 */
export default function StaffRoleScreen() {
  const role = useStaffRole();
  const navigation = useNavigation();
  // The header says which role this is.
  useEffect(() => {
    if (role) navigation.setOptions({ title: staffRoleLabel(role) ?? 'My role' });
  }, [role, navigation]);
  if (role === undefined) {
    return (
      <Page>
        <Text style={{ fontSize: 14, color: SLATE[600] }}>Loading…</Text>
      </Page>
    );
  }
  if (role === null) {
    return (
      <Page>
        <Message title="This page is for the front desk, the attendant supervisor and finance." />
      </Page>
    );
  }
  return <Page>{role === 'front_desk' ? <Desk /> : role === 'attendant_supervisor' ? <Supervisor /> : <RevenueEntry outlet />}</Page>;
}

function Desk() {
  const { setup } = useFormSetup();
  const [section, setSection] = useState<DeskSection>('team');
  // Team, then the forms the company switched on, under its own names for them.
  const options: { id: DeskSection; label: string }[] = [
    { id: 'team', label: 'Team' },
    ...(setup?.forms.sessions.on ? [{ id: 'sessions' as const, label: setup.forms.sessions.name }] : []),
    ...(setup?.forms.enquiries.on ? [{ id: 'enquiries' as const, label: setup.forms.enquiries.name }] : []),
    ...(setup?.forms.feedback.on ? [{ id: 'feedback' as const, label: setup.forms.feedback.name }] : []),
  ];
  return (
    <>
      <Segmented label={`${staffRoleLabel('front_desk')} sections`} value={section} options={options} onChange={setSection} />
      {section === 'sessions' ? <SessionsEntry outlet /> : section === 'enquiries' ? <EnquiriesEntry outlet /> : section === 'feedback' ? <FeedbackEntry /> : <Team />}
    </>
  );
}

function Supervisor() {
  const { setup } = useFormSetup();
  const [section, setSection] = useState<SuperviseSection>('signoff');
  const [personId, setPersonId] = useState<string | null>(null);
  // Sign-off and Team, then the turnaround, stock and safety logs the company switched on, under its own names for them.
  const options: { id: SuperviseSection; label: string }[] = [
    { id: 'signoff', label: 'Sign-off' },
    { id: 'team', label: 'Team' },
    ...(setup?.forms.turnaround.on ? [{ id: 'turnaround' as const, label: setup.forms.turnaround.name }] : []),
    ...(setup?.forms.stock.on ? [{ id: 'stock' as const, label: setup.forms.stock.name }] : []),
    ...(setup?.forms.safety.on ? [{ id: 'safety' as const, label: setup.forms.safety.name }] : []),
  ];
  return (
    <>
      {!personId && <Segmented label="Supervisor sections" value={section} options={options} onChange={setSection} />}
      {personId ? (
        <Person id={personId} onBack={() => setPersonId(null)} />
      ) : section === 'team' ? (
        <Team onOpen={setPersonId} />
      ) : section === 'turnaround' ? (
        <TurnaroundEntry outlet />
      ) : section === 'stock' ? (
        <StockEntry outlet />
      ) : section === 'safety' ? (
        <SafetyEntry outlet />
      ) : (
        <SignOffList />
      )}
    </>
  );
}

function Person({ id, onBack }: { id: string; onBack: () => void }) {
  const { system } = useCalendarSystem();
  const { team, loaded } = useOutletTeam();
  const person = team.find(p => p.id === id);
  const [anchor, setAnchor] = useState(() => todayAnchor());
  const { start, end } = useMemo(() => monthDateRange(system, anchor), [system, anchor]);
  const label = useMemo(() => buildMonth(system, anchor).label, [system, anchor]);
  const otherSpan = useMemo(() => otherCalendarSpan(system, start, end), [system, start, end]);
  return (
    <>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel="Back to the team" onPress={onBack} style={{ minHeight: 44, justifyContent: 'center' }}>
        <Text style={{ fontSize: 14, fontWeight: '800', color: colors.accent }}>‹ Team</Text>
      </TouchableOpacity>
      {loaded && !person ? (
        <Message title="This person is not at your outlet." />
      ) : (
        <>
          {person ? (
            <View>
              <Text style={s.title}>{person.name}</Text>
              <Text style={s.sub}>{[person.designation, person.department].filter(Boolean).join(' · ')}</Text>
            </View>
          ) : null}
          <MonthStepper label={label} subtitle={otherSpan} onPrevious={() => setAnchor(a => stepAnchor(system, a, -1))} onNext={() => setAnchor(a => stepAnchor(system, a, 1))} />
          <PersonTasks id={id} start={start} end={end} label={label} />
        </>
      )}
    </>
  );
}

const s = StyleSheet.create({
  title: { fontSize: 20, fontWeight: '800', color: colors.ink },
  sub: { fontSize: 12, color: SLATE[600], marginTop: 1 },
});
