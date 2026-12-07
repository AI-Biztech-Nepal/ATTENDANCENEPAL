import React, { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors } from '../theme';
import { supabase } from '../lib/supabase';
import { useCalendarSystem } from '../lib/CalendarSystemContext';
import { buildMonth, formatAdDate, monthDateRange, stepAnchor, todayAnchor } from '../lib/calendar';
import { otherCalendarSpan } from '../lib/kpi';
import { nepalTodayIso } from '../lib/shift';
import { fetchAllChecked, loadProblem } from '../lib/kpiLoad';
import { REPORT_COLUMNS, onTimePct, overdueTasks, teamReport, type ReportTask, type TeamLine } from '../lib/taskReport';
import type { Employee } from '../types';
import { Message, MonthStepper, Page } from '../components/kpi/KpiUi';

type Person = Pick<Employee, 'id' | 'name' | 'department'>;

/**
 * More > Tasks > Task reports, for admin and HR: each team's tasks in a month by status, with on-time completion, and the month's overdue
 * tasks. A team is a department. There is no per-person score. Same as admin-web/app/(admin)/tasks/reports/page.tsx (the table there is a
 * card per team here).
 */
export default function TaskReportsScreen() {
  const { system } = useCalendarSystem();
  const [anchor, setAnchor] = useState(() => todayAnchor());
  const { start, end } = useMemo(() => monthDateRange(system, anchor), [system, anchor]);
  const label = useMemo(() => buildMonth(system, anchor).label, [system, anchor]);
  const otherSpan = useMemo(() => otherCalendarSpan(system, start, end), [system, start, end]);

  const data = useMonthTasks(start, end);
  const report = useMemo(() => (data.ready ? teamReport(data.tasks, data.people, start, end, data.now, data.today) : null), [data, start, end]);
  const overdue = useMemo(() => (data.ready ? overdueTasks(data.tasks, data.people, start, end, data.now, data.today) : []), [data, start, end]);
  const soFar = data.ready && start <= data.today && data.today <= end;

  return (
    <Page>
      <MonthStepper
        label={label}
        subtitle={[otherSpan, soFar ? 'month so far' : ''].filter(Boolean).join(' · ')}
        onPrevious={() => setAnchor(a => stepAnchor(system, a, -1))}
        onNext={() => setAnchor(a => stepAnchor(system, a, 1))}
      />

      {data.error ? (
        <View accessibilityRole="alert" style={s.alert}>
          <Text style={s.alertText}>{data.error}</Text>
        </View>
      ) : null}

      <Text style={s.heading} accessibilityRole="header">
        By team
      </Text>
      {!data.ready ? (
        <Message title="Loading…" />
      ) : !report || report.teams.length === 0 ? (
        <Message title={data.error ? 'The tasks could not be read.' : 'No tasks in this month.'} />
      ) : (
        <>
          {report.teams.map(l => (
            <TeamCard key={l.team} line={l} />
          ))}
          {report.teams.length > 1 ? <TeamCard line={report.all} total /> : null}
        </>
      )}

      <Text style={s.heading} accessibilityRole="header">
        Overdue tasks{data.ready && overdue.length > 0 ? ` (${overdue.length})` : ''}
      </Text>
      {!data.ready ? null : overdue.length === 0 ? (
        <Message title={data.error ? 'The tasks could not be read.' : 'Nothing is overdue.'} />
      ) : (
        overdue.map(o => (
          <View key={o.task.id} style={s.card}>
            <Text style={s.taskTitle}>{o.task.title.trim() || 'Untitled task'}</Text>
            <Text style={s.meta}>
              {o.person} · {o.team}
            </Text>
            <View style={s.overdueRow}>
              <Text style={s.meta}>{formatAdDate(o.task.due_date, system)}</Text>
              <Text style={s.overdueBy}>{o.days === 0 ? 'Today' : `${o.days} ${o.days === 1 ? 'day' : 'days'}`}</Text>
            </View>
          </View>
        ))
      )}
    </Page>
  );
}

function TeamCard({ line: l, total = false }: { line: TeamLine; total?: boolean }) {
  const pct = onTimePct(l);
  const counts: [string, number, boolean?][] = [
    ['Tasks', l.total],
    ['Completed', l.completed],
    ['Pending', l.pending],
    ['In progress', l.running],
    ['Overdue', l.overdue, l.overdue > 0],
    ['Submitted', l.submitted],
    ['Rejected', l.rejected],
  ];
  return (
    <View style={[s.card, total && s.totalCard]}>
      <View style={s.teamTop}>
        <Text style={s.team}>{l.team}</Text>
        <View style={{ alignItems: 'flex-end' }}>
          {pct == null ? (
            <Text accessibilityLabel="Nothing due yet" style={s.pct}>
              –
            </Text>
          ) : (
            <>
              <Text style={s.pct}>{pct}%</Text>
              <Text style={s.meta}>
                on time · {l.onTime} of {l.due}
              </Text>
            </>
          )}
        </View>
      </View>
      <View style={s.counts}>
        {counts.map(([name, n, bad]) => (
          <View key={name} style={s.count}>
            <Text style={[s.countN, bad ? s.bad : null]}>{n}</Text>
            <Text style={s.countName}>{name}</Text>
            {name === 'Completed' && l.late > 0 ? <Text style={s.late}>{l.late} late</Text> : null}
          </View>
        ))}
      </View>
    </View>
  );
}

/** The month's tasks and everyone they may belong to (those who have left included), read with the clock at that moment. */
function useMonthTasks(start: string, end: string) {
  const key = `${start}|${end}`;
  const [done, setDone] = useState<{ key: string; tasks: ReportTask[]; people: Person[]; now: number; today: string; error: string } | null>(null);

  useEffect(() => {
    let live = true;
    (async () => {
      const [tasks, staff] = await Promise.all([
        fetchAllChecked<ReportTask>((a, b) => supabase.from('tasks').select(REPORT_COLUMNS).gte('due_date', start).lte('due_date', end).order('due_date').order('id').range(a, b), 'the tasks'),
        supabase.from('employees').select('id, name, department'),
      ]);
      if (!live) return;
      setDone({
        key,
        tasks: tasks.rows,
        people: (staff.data as Person[] | null) ?? [],
        now: Date.now(),
        today: nepalTodayIso(),
        error: tasks.error || (staff.error ? loadProblem('the list of employees', staff.error) : ''),
      });
    })();
    return () => {
      live = false;
    };
  }, [start, end, key]);

  return done?.key === key
    ? { ready: true, tasks: done.tasks, people: done.people, now: done.now, today: done.today, error: done.error }
    : { ready: false, tasks: [] as ReportTask[], people: [] as Person[], now: 0, today: '', error: '' };
}

const s = StyleSheet.create({
  heading: { fontSize: 16, fontWeight: '800', color: colors.ink, marginTop: 4 },
  alert: { backgroundColor: colors.criticalBg, borderRadius: 12, padding: 12 },
  alertText: { color: colors.criticalText, fontSize: 13, fontWeight: '600' },
  card: { backgroundColor: colors.white, borderRadius: 12, padding: 14, borderWidth: 1, borderColor: colors.slate200, gap: 6 },
  totalCard: { backgroundColor: colors.slate50, borderColor: colors.slate400 },
  teamTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 },
  team: { flex: 1, fontSize: 15, fontWeight: '800', color: colors.ink },
  pct: { fontSize: 18, fontWeight: '800', color: colors.ink },
  meta: { fontSize: 12, color: colors.slate500 },
  counts: { flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginTop: 6 },
  count: { minWidth: 64 },
  countN: { fontSize: 16, fontWeight: '800', color: colors.ink },
  countName: { fontSize: 11, color: colors.slate500 },
  late: { fontSize: 11, fontWeight: '600', color: colors.warningText },
  bad: { color: colors.criticalText },
  taskTitle: { fontSize: 14, fontWeight: '700', color: colors.ink },
  overdueRow: { flexDirection: 'row', justifyContent: 'space-between' },
  overdueBy: { fontSize: 12, fontWeight: '700', color: colors.criticalText },
});
