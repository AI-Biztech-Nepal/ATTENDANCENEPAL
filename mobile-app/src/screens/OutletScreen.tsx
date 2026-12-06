import React, { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { supabase } from '../lib/supabase';
import { buildMonth, formatAdDate, monthDateRange, stepAnchor, todayAnchor } from '../lib/calendar';
import { useCalendarSystem } from '../lib/CalendarSystemContext';
import { otherCalendarSpan } from '../lib/kpi';
import { loadOutletBranches, useOutletId, useOutletTeam } from '../lib/outlet';
import { teamAttendance, type TeamFigures } from '../lib/outletResults';
import { useTeamToday, type TodayStatus } from '../lib/teamToday';
import { useMyEmployeeId } from '../lib/useMyKpi';
import { monthShown, notShownText, useMonthFor } from '../lib/useMonthFor';
import { isSentBack, withTimeStatus } from '../lib/taskClock';
import type { Task } from '../types';
import { colors } from '../theme';
import { Message, MonthStepper, Page, Segmented, SLATE } from '../components/kpi/KpiUi';
import PublishedFigures from '../components/kpi/PublishedFigures';
import AuditsEntry from '../components/kpi/AuditsEntry';
import ComplaintsEntry from '../components/kpi/ComplaintsEntry';

type Section = 'team' | 'results' | 'audits' | 'complaints';

const DOT: Record<TodayStatus['kind'], string> = { in: '#059669', late: '#f59e0b', leave: '#0ea5e9', absent: '#dc2626', off: '#94a3b8' };
const statusText = (s: TodayStatus) => (s.kind === 'in' ? (s.time ?? 'In') : { late: 'Late', leave: 'Leave', absent: 'Absent', off: 'Off' }[s.kind]);
const taskStatus = (t: Task) => {
  const status = withTimeStatus(t, Date.now()).status;
  if (status === 'rejected') return isSentBack(t) ? 'Sent back' : 'Not done';
  return { pending: 'Pending', in_progress: 'In progress', submitted: 'Submitted', approved: 'Completed' }[status as 'pending'] ?? status;
};

/**
 * The outlet manager's page: the team at their outlet (how each person's day stands, a person's published KPIs and tasks) and the outlet's
 * results for a published month, and the audits and complaints of their outlets, which they can write down. Look only otherwise. Same as admin-web/app/(employee)/outlet.
 */
export default function OutletScreen() {
  const outletId = useOutletId();
  const [section, setSection] = useState<Section>('team');
  const [personId, setPersonId] = useState<string | null>(null);
  const [anchor, setAnchor] = useState(() => todayAnchor());

  if (outletId === undefined) {
    return (
      <Page>
        <Text style={{ fontSize: 14, color: SLATE[600] }}>Loading…</Text>
      </Page>
    );
  }
  if (outletId === null) {
    return (
      <Page>
        <Message title="This page is for outlet managers." />
      </Page>
    );
  }
  return (
    <Page>
      {!personId && (
        <Segmented
          label="Outlet sections"
          value={section}
          options={[
            { id: 'team', label: 'Team' },
            { id: 'results', label: 'Results' },
            { id: 'audits', label: 'Audits' },
            { id: 'complaints', label: 'Complaints' },
          ]}
          onChange={setSection}
        />
      )}
      {section === 'audits' && !personId ? (
        <AuditsEntry outlet />
      ) : section === 'complaints' && !personId ? (
        <ComplaintsEntry outlet />
      ) : section === 'results' ? (
        <Results anchor={anchor} onAnchor={setAnchor} onOpen={id => { setPersonId(id); setSection('team'); }} />
      ) : personId ? (
        <Person id={personId} anchor={anchor} onAnchor={setAnchor} onBack={() => setPersonId(null)} />
      ) : (
        <Team onOpen={setPersonId} />
      )}
    </Page>
  );
}

/** The team, each person with how their day stands. Without `onOpen` a row is plain (the front desk's and the supervisor's own pages use this too). */
export function Team({ onOpen }: { onOpen?: (id: string) => void }) {
  const { team, loaded, error } = useOutletTeam();
  const { summary, statusOf } = useTeamToday(team, true);
  const people = team.filter(p => p.status === 'active');
  // A manager of several outlets sees which outlet each person is at.
  const [outlets, setOutlets] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    loadOutletBranches().then(setOutlets);
  }, []);
  const outletOf = (id: string | null) => (outlets.length > 1 ? outlets.find(b => b.id === id)?.name : undefined);
  return (
    <>
      {error ? <Message title={error} /> : null}
      {loaded && summary && (
        <Text accessibilityLabel="Team today" style={s.summary}>
          {`In ${summary.onTime} · Late ${summary.late} · Absent ${summary.absent} · On leave ${summary.onLeave}`}
        </Text>
      )}
      {!loaded ? <Text style={{ fontSize: 14, color: SLATE[600] }}>Loading…</Text> : null}
      {loaded && people.length === 0 && !error ? <Message title={outlets.length > 1 ? 'No one is at your outlets.' : 'No one is at your outlet.'} /> : null}
      <View style={{ gap: 8 }}>
        {people.map(p => {
          const status = statusOf(p.id);
          const content = (
            <>
              <View style={{ flex: 1 }}>
                <Text style={s.name}>{p.name}</Text>
                <Text style={s.sub}>{[p.designation, p.department, outletOf(p.branch_id)].filter(Boolean).join(' · ')}</Text>
              </View>
              {status ? (
                <View style={s.status}>
                  <View style={[s.dot, { backgroundColor: DOT[status.kind] }]} />
                  <Text style={s.statusText}>{statusText(status)}</Text>
                </View>
              ) : null}
            </>
          );
          return onOpen ? (
            <TouchableOpacity key={p.id} accessibilityRole="button" accessibilityLabel={`${p.name}, open`} onPress={() => onOpen(p.id)} style={s.row}>
              {content}
            </TouchableOpacity>
          ) : (
            <View key={p.id} style={s.row}>
              {content}
            </View>
          );
        })}
      </View>
    </>
  );
}

type AnchorProps = { anchor: ReturnType<typeof todayAnchor>; onAnchor: (a: ReturnType<typeof todayAnchor>) => void };

function useMonth(anchor: AnchorProps['anchor']) {
  const { system } = useCalendarSystem();
  const { start, end } = useMemo(() => monthDateRange(system, anchor), [system, anchor]);
  const label = useMemo(() => buildMonth(system, anchor).label, [system, anchor]);
  const otherSpan = useMemo(() => otherCalendarSpan(system, start, end), [system, start, end]);
  return { system, start, end, label, otherSpan };
}

function Person({ id, anchor, onAnchor, onBack }: AnchorProps & { id: string; onBack: () => void }) {
  const { system, start, end, label, otherSpan } = useMonth(anchor);
  const { team, loaded } = useOutletTeam();
  const person = team.find(p => p.id === id);
  const { statusOf } = useTeamToday(team, true);
  const status = person ? statusOf(person.id) : null;
  const month = useMonthFor(id, start, end);

  if (loaded && !person) {
    return (
      <>
        <BackLink onBack={onBack} />
        <Message title="This person is not at your outlet." />
      </>
    );
  }
  return (
    <>
      <BackLink onBack={onBack} />
      {person ? (
        <View style={s.header}>
          <View style={{ flex: 1 }}>
            <Text style={s.title}>{person.name}</Text>
            <Text style={s.sub}>{[person.designation, person.department].filter(Boolean).join(' · ')}</Text>
          </View>
          {status ? (
            <View style={s.status}>
              <View style={[s.dot, { backgroundColor: DOT[status.kind] }]} />
              <Text style={s.statusText}>{statusText(status)}</Text>
            </View>
          ) : null}
        </View>
      ) : null}
      <MonthStepper label={label} subtitle={otherSpan} onPrevious={() => onAnchor(stepAnchor(system, anchor, -1))} onNext={() => onAnchor(stepAnchor(system, anchor, 1))} />
      {month.error ? <Message title={month.error} /> : null}
      {month.loaded && month.state === 'published' ? <PublishedFigures figures={month.figures} mine={false} /> : null}
      {month.loaded && !monthShown(month) && !month.error ? <Message title={notShownText(month, label, system)} /> : null}
      {!month.loaded ? <Text style={{ fontSize: 14, color: SLATE[600] }}>Loading…</Text> : null}

      <PersonTasks id={id} start={start} end={end} label={label} />
    </>
  );
}

/** One person's tasks for the days from `start` to `end`, newest first. Look only. */
export function PersonTasks({ id, start, end, label }: { id: string; start: string; end: string; label: string }) {
  const { system } = useCalendarSystem();
  const key = `${id}|${start}|${end}`;
  const [tasks, setTasks] = useState<{ key: string; rows: Task[]; error: string } | null>(null);
  useEffect(() => {
    let live = true;
    supabase
      .from('tasks')
      .select('*')
      .eq('assigned_to', id)
      .gte('due_date', start)
      .lte('due_date', end)
      .order('due_date', { ascending: false })
      .then(({ data, error }) => {
        if (live) setTasks({ key, rows: (data as Task[] | null) ?? [], error: error ? `Could not load the tasks: ${error.message}` : '' });
      });
    return () => {
      live = false;
    };
  }, [id, start, end, key]);
  const shown = tasks?.key === key ? tasks : null;
  return (
    <>
      <Text style={s.section}>Tasks</Text>
      {shown?.error ? <Message title={shown.error} /> : null}
      {!shown ? <Text style={{ fontSize: 14, color: SLATE[600] }}>Loading…</Text> : null}
      {shown && shown.rows.length === 0 && !shown.error ? <Message title={`No tasks in ${label}.`} /> : null}
      <View style={{ gap: 8 }}>
        {shown?.rows.map(t => (
          <View key={t.id} style={s.row}>
            <View style={{ flex: 1 }}>
              <Text style={s.name}>{t.title}</Text>
              <Text style={s.sub}>{[t.due_date ? formatAdDate(t.due_date, system) : '', t.start_time && t.end_time ? `${t.start_time.slice(0, 5)}–${t.end_time.slice(0, 5)}` : ''].filter(Boolean).join(' · ')}</Text>
            </View>
            <Text style={s.statusText}>{taskStatus(t)}</Text>
          </View>
        ))}
      </View>
    </>
  );
}

function BackLink({ onBack }: { onBack: () => void }) {
  return (
    <TouchableOpacity accessibilityRole="button" accessibilityLabel="Back to the team" onPress={onBack} style={{ minHeight: 44, justifyContent: 'center' }}>
      <Text style={{ fontSize: 14, fontWeight: '800', color: colors.accent }}>‹ Team</Text>
    </TouchableOpacity>
  );
}

function Results({ anchor, onAnchor, onOpen }: AnchorProps & { onOpen: (id: string) => void }) {
  const { system, start, end, label, otherSpan } = useMonth(anchor);
  const { team } = useOutletTeam();
  const me = useMyEmployeeId();
  // Whether the month is published is the company's, so the manager's own month says it.
  const month = useMonthFor(me ?? '', start, end);
  const published = !!me && month.loaded && month.state === 'published';

  const key = `${start}|${end}`;
  const [read, setRead] = useState<{ key: string; rows: TeamFigures[]; error: string } | null>(null);
  useEffect(() => {
    if (!published) return;
    let live = true;
    supabase.rpc('outlet_month_figures', { p_start: start, p_end: end }).then(({ data, error }) => {
      if (live) setRead({ key, rows: (data as TeamFigures[] | null) ?? [], error: error ? `Could not load the results: ${error.message}` : '' });
    });
    return () => {
      live = false;
    };
  }, [published, start, end, key]);
  const rows = published && read?.key === key ? read : null;

  const average = useMemo(() => (rows ? teamAttendance(rows.rows) : null), [rows]);
  // The manager's own attendance is theirs, in the list below; what is left of their month is the outlet's.
  const outletFigures = useMemo(() => [...(average ? [average] : []), ...(month.figures ?? []).filter(f => f.kpi !== 'attendance')], [average, month.figures]);
  const byPerson = useMemo(() => new Map((rows?.rows ?? []).map(r => [r.employee_id, r.figures])), [rows]);
  const people = team.filter(p => p.status === 'active');

  return (
    <>
      <MonthStepper label={label} subtitle={otherSpan} onPrevious={() => onAnchor(stepAnchor(system, anchor, -1))} onNext={() => onAnchor(stepAnchor(system, anchor, 1))} />
      {month.error || rows?.error ? <Message title={month.error || rows?.error || ''} /> : null}
      {!month.loaded ? <Text style={{ fontSize: 14, color: SLATE[600] }}>Loading…</Text> : null}
      {month.loaded && !published && !month.error ? <Message title={notShownText(month, label, system)} /> : null}
      {rows ? (
        <>
          <Text style={s.section}>Outlet</Text>
          {outletFigures.length ? <PublishedFigures figures={outletFigures} mine={false} /> : <Message title="No outlet figures were published for this month." />}
          <Text style={s.section}>Attendance by person</Text>
          <View style={{ gap: 8 }}>
            {people.map(p => {
              const own = byPerson.get(p.id)?.find(f => f.kpi === 'attendance');
              return (
                <TouchableOpacity key={p.id} accessibilityRole="button" accessibilityLabel={`${p.name}, open`} onPress={() => onOpen(p.id)} style={s.row}>
                  <Text style={[s.name, { flex: 1 }]}>{p.name}</Text>
                  <Text style={s.statusText}>{own ? own.shown : 'Not in this month'}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </>
      ) : null}
    </>
  );
}

const s = StyleSheet.create({
  summary: { fontSize: 14, fontWeight: '800', color: colors.ink },
  section: { fontSize: 17, fontWeight: '800', color: colors.ink, marginTop: 4 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { fontSize: 20, fontWeight: '800', color: colors.ink },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.slate200, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, minHeight: 52 },
  name: { fontSize: 14, fontWeight: '800', color: colors.ink },
  sub: { fontSize: 12, color: SLATE[600], marginTop: 1 },
  status: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  statusText: { fontSize: 13, fontWeight: '700', color: SLATE[700] },
});
