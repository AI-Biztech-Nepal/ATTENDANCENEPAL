import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { colors } from '../theme';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/AuthContext';
import { useCalendarSystem } from '../lib/CalendarSystemContext';
import { buildMonth, formatAdDate, formatDateTime, monthDateRange, stepAnchor, todayAnchor } from '../lib/calendar';
import { otherCalendarSpan, parseMonthParam } from '../lib/kpi';
import { nepalTodayIso } from '../lib/shift';
import { isMissingTable, loadProblem } from '../lib/kpiLoad';
import { FORM_IDS, type FormId } from '../lib/kpiForms';
import { SOURCES } from '../lib/kpiSources';
import { MONTHS_MIGRATION, monthStanding, roleOn, type Figure, type KpiMonth } from '../lib/kpiPublish';
import type { KpiPlan, KpiRole } from '../lib/kpiRoles';
import { askFor, useKpiMonths, usePublishAsks, type PublishAsk } from '../lib/useKpiMonths';
import { useMonthReview } from '../lib/useMonthReview';
import { useFormSetup } from '../lib/useFormSetup';
import { Button, LoadProblems, Message, MonthStepper, Page, SLATE } from '../components/kpi/KpiUi';
import { Field } from '../components/kpi/FormParts';
import { STANDING } from '../components/kpi/PublishedFigures';

type Row = { id: string; name: string; role: string; figures: Figure[] };
type Nav = { navigate: (screen: string, params?: object) => void };

/**
 * KPIs > Review and publish, an admin's or HR's view: one month's figures for everyone, what is still missing, and publishing it, which locks
 * it. A published month is reopened by an admin (HR asks, with a reason), corrected and published again. Opened from the KPI list for the
 * month it was looking at. Same as admin-web/app/(admin)/kpis/review/page.tsx (the table there is a card per person here).
 */
export default function KpiReviewScreen({ route, navigation }: any) {
  const { system } = useCalendarSystem();
  // Without a month it opens on last month: the one there is to publish.
  const [anchor, setAnchor] = useState(() => parseMonthParam(route.params?.start ?? null) ?? stepAnchor(system, todayAnchor(), -1));
  const { start, end } = useMemo(() => monthDateRange(system, anchor), [system, anchor]);
  const label = useMemo(() => buildMonth(system, anchor).label, [system, anchor]);
  const otherSpan = useMemo(() => otherCalendarSpan(system, start, end), [system, start, end]);
  const months = useKpiMonths();
  const asks = usePublishAsks();
  const standing = monthStanding(months.months, start, end);
  const reloadMonths = months.reload;
  const reloadAsks = asks.reload;
  const reload = useCallback(() => {
    reloadMonths();
    reloadAsks();
  }, [reloadMonths, reloadAsks]);

  return (
    <Page>
      <MonthStepper label={label} subtitle={otherSpan} onPrevious={() => setAnchor(a => stepAnchor(system, a, -1))} onNext={() => setAnchor(a => stepAnchor(system, a, 1))} />
      {!months.loaded ? (
        <Message title="Loading…" />
      ) : months.error ? (
        <View accessibilityRole="alert" style={s.alert}>
          <Text style={s.alertText}>{months.error}</Text>
        </View>
      ) : (
        // A new month starts afresh: no half-typed reason or old message carries over.
        <ReviewMonth
          key={`${start}|${end}`}
          start={start}
          end={end}
          label={label}
          standing={standing}
          ask={askFor(asks.asks, start, end)}
          reload={reload}
          navigation={navigation}
        />
      )}
    </Page>
  );
}

const ASKS_MIGRATION = '20261207240000_own_revenue_reviews_publish_ask.sql';

/** Asks before publishing: the phone's own dialog, or the browser's when the app runs on the web. */
function askToPublish(title: string, message: string): Promise<boolean> {
  if (Platform.OS === 'web') return Promise.resolve(typeof window !== 'undefined' ? window.confirm(`${title}\n\n${message}`) : false);
  const { Alert } = require('react-native') as typeof import('react-native');
  return new Promise(resolve => {
    Alert.alert(title, message, [
      { text: 'Not yet', style: 'cancel', onPress: () => resolve(false) },
      { text: 'Publish', onPress: () => resolve(true) },
    ], { cancelable: true, onDismiss: () => resolve(false) });
  });
}

function ReviewMonth({ start, end, label, standing, ask, reload, navigation }: {
  start: string;
  end: string;
  label: string;
  standing: ReturnType<typeof monthStanding>;
  ask: PublishAsk | undefined;
  reload: () => void;
  navigation: Nav;
}) {
  const { system } = useCalendarSystem();
  const { profile } = useAuth();
  const isAdmin = profile?.role === 'admin';
  const today = useMemo(nepalTodayIso, []);
  const month = standing.kind === 'open' ? null : standing.month;
  const published = standing.kind === 'published';
  const over = end < today;
  const review = useMonthReview(start, end);
  const frozen = useFrozen(published ? month : null);

  const [reason, setReason] = useState('');
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const day = (iso: string) => formatAdDate(iso, system);
  const rows: Row[] = published ? frozen.rows : review.rows.map(r => ({ id: r.employee.id, name: r.employee.name, role: r.role, figures: r.figures }));
  const loading = published ? frozen.loading : review.loading;

  async function run(call: () => PromiseLike<{ error: { code?: string; message: string } | null }>, done: string, migration = MONTHS_MIGRATION) {
    setBusy(true);
    setError('');
    setNotice('');
    const { error: failed } = await call();
    setBusy(false);
    if (failed) {
      setError(isMissingTable(failed) ? loadProblem('publishing months', failed, migration) : failed.message);
    } else {
      setNotice(done);
      setAsking(false);
      setReason('');
    }
    reload();
  }

  async function publish() {
    const empty = rows.filter(r => r.figures.some(f => f.shown === 'No data')).length;
    const missing = empty ? ` ${empty} ${empty === 1 ? 'person has' : 'people have'} a KPI with no data.` : '';
    if (!(await askToPublish(`Publish ${label}?`, `Employees will see their figures, and the month is locked: a correction needs it reopened.${missing}`))) return;
    await run(() => supabase.rpc('publish_kpi_month', { p_start: start, p_end: end, p_figures: rows.map(r => ({ employee_id: r.id, figures: r.figures })) }), `Published ${label}. Employees can see it now.`);
  }

  function reopen() {
    if (busy || !month) return;
    if (!reason.trim()) {
      setError(isAdmin ? 'Say why the month is reopened.' : 'Say why the month should be reopened.');
      return;
    }
    run(() => supabase.rpc('reopen_kpi_month', { p_month: month.id, p_reason: reason }), isAdmin ? `Reopened ${label}.` : 'Sent to the admin.');
  }

  const heading = standing.kind === 'published' ? 'Published' : standing.kind === 'reopened' ? 'Reopened for correction' : standing.kind === 'other' ? 'Published under the other calendar' : 'Not published';
  const sub =
    standing.kind === 'published'
      ? `${formatDateTime(standing.month.published_at, system)}${standing.month.published_by_name ? ` by ${standing.month.published_by_name}` : ''}${standing.month.version > 1 ? ` · published ${standing.month.version} times` : ''}`
      : standing.kind === 'reopened'
        ? 'Employees see it again once it is published.'
        : standing.kind === 'other'
          ? `${day(standing.month.period_start)} to ${day(standing.month.period_end)} is published. Switch the calendar to open it.`
          : !over
            ? `This month is still running. It can be published after ${day(end)}.`
            : 'Employees do not see it until it is published.';

  return (
    <>
      <View accessibilityLabel="Status" style={[s.card, { gap: 12 }]}>
        <View>
          <Text style={s.heading} accessibilityRole="header">
            {heading}
          </Text>
          <Text style={s.sub}>{sub}</Text>
        </View>

        {(standing.kind === 'open' || standing.kind === 'reopened') && over ? (
          isAdmin ? (
            <Button
              label={standing.kind === 'reopened' ? 'Publish again' : `Publish ${label}`}
              onPress={publish}
              busy={busy}
              disabled={loading || review.problems.length > 0 || rows.length === 0}
            />
          ) : ask ? null : (
            // 20261207220000: the database publishes only from an Admin; HR asks them (20261207240000).
            <Button label="Ask the Admin to publish" busy={busy} onPress={() => run(() => supabase.rpc('ask_publish_kpi_month', { p_start: start, p_end: end }), 'Sent to the Admin.', ASKS_MIGRATION)} />
          )
        ) : null}
        {(standing.kind === 'open' || standing.kind === 'reopened') && ask ? (
          <View style={s.asked}>
            <Text style={s.askedText}>
              {ask.asked_by_name ?? 'HR'} asked {isAdmin ? 'you' : 'the Admin'} to publish it, {formatDateTime(ask.asked_at, system)}.
            </Text>
          </View>
        ) : null}
        {published && month && !month.asked_at && !asking ? <Button kind="outline" label={isAdmin ? 'Reopen' : 'Ask to reopen'} onPress={() => setAsking(true)} /> : null}

        {published && month?.asked_at ? (
          <View style={s.asked}>
            <Text style={s.askedText}>
              {month.asked_by_name ?? 'HR'} asked to reopen it: {month.asked_reason}
            </Text>
            {isAdmin ? (
              <View style={s.buttons}>
                <Button label="Approve and reopen" busy={busy} onPress={() => run(() => supabase.rpc('reopen_kpi_month', { p_month: month.id, p_reason: '' }), `Reopened ${label}.`)} />
                <Button kind="outline" label="Refuse" disabled={busy} onPress={() => run(() => supabase.rpc('refuse_kpi_reopen', { p_month: month.id }), 'Refused. The month stays published.')} />
              </View>
            ) : null}
          </View>
        ) : null}

        {published && asking && !month?.asked_at ? (
          <View accessibilityLabel="Reopen the month" style={{ gap: 10 }}>
            <Field
              label="What needs correcting?"
              value={reason}
              onChange={v => {
                setReason(v);
                setError('');
              }}
              multiline
              maxLength={500}
              error={!!error && !reason.trim()}
            />
            <View style={s.buttons}>
              <Button
                kind="outline"
                label="Cancel"
                onPress={() => {
                  setAsking(false);
                  setError('');
                }}
              />
              <Button label={isAdmin ? 'Reopen the month' : 'Send to the admin'} busy={busy} onPress={reopen} />
            </View>
          </View>
        ) : null}

        {error ? (
          <Text accessibilityRole="alert" style={s.error}>
            {error}
          </Text>
        ) : null}
        {notice ? (
          <Text accessibilityLiveRegion="polite" style={s.notice}>
            {notice}
          </Text>
        ) : null}
      </View>

      <LoadProblems problems={published ? (frozen.error ? [frozen.error] : []) : review.problems} />

      {!published && standing.kind !== 'other' ? <Checks start={start} end={end} rows={rows} loading={loading} navigation={navigation} /> : null}
      {published && month ? <Waiting month={month} /> : null}

      <Text style={s.listHeading} accessibilityRole="header">
        {published ? 'Published figures' : 'Figures so far'}
      </Text>
      {loading ? (
        <Text style={s.state}>Working out the figures…</Text>
      ) : rows.length === 0 ? (
        <Text style={s.state}>No one to show for this month.</Text>
      ) : (
        rows.map(r => <PersonFigures key={r.id} row={r} onOpen={() => navigation.navigate('KpiPerson', { employeeId: r.id, start })} />)
      )}

      {month && standing.kind !== 'other' ? <History month={month} /> : null}
    </>
  );
}

/** One person's card: their name (which opens their KPIs), their role, and each figure with its target and how it stands. */
function PersonFigures({ row, onOpen }: { row: Row; onOpen: () => void }) {
  return (
    <View style={s.card}>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel={`Open ${row.name}'s KPIs`} onPress={onOpen} style={s.personLink}>
        <Text style={s.name}>{row.name}</Text>
        {row.role ? <Text style={s.sub}>{row.role}</Text> : null}
      </TouchableOpacity>
      {row.figures.length === 0 ? <Text style={s.sub}>No KPIs</Text> : null}
      {row.figures.map(f => {
        const pill = f.standing && f.standing !== 'nodata' ? STANDING[f.standing] : null;
        return (
          <View
            key={f.kpi}
            accessible
            accessibilityLabel={`${f.name}: ${f.shown}${f.target ? `. ${f.target}` : ''}${pill ? `. ${pill.text}` : ''}`}
            style={[s.figure, f.shown === 'No data' && s.figureMissing]}
          >
            <View style={{ flex: 1 }}>
              <Text style={s.figureName}>{f.name}</Text>
              {f.target ? <Text style={s.small}>{f.target}</Text> : null}
            </View>
            <View style={{ alignItems: 'flex-end', gap: 3 }}>
              <Text style={[s.figureValue, f.value == null && { color: SLATE[600] }]}>{f.shown}</Text>
              {pill ? (
                <View style={[s.pill, { backgroundColor: pill.bg }]}>
                  <Text style={[s.pillText, { color: pill.ink }]}>{pill.text}</Text>
                </View>
              ) : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}

/** A published month's figures as saved, with the names of the people in it (those since left included). */
function useFrozen(month: KpiMonth | null) {
  const id = month?.id ?? '';
  const key = `${id}|${month?.version ?? 0}`;
  const [done, setDone] = useState<{ key: string; rows: Row[]; error: string } | null>(null);

  useEffect(() => {
    if (!id) return;
    let live = true;
    (async () => {
      const [figures, staff, roles, plans] = await Promise.all([
        supabase.from('kpi_month_figures').select('employee_id, figures').eq('month_id', id),
        supabase.from('employees').select('id, name, designation'),
        supabase.from('kpi_roles').select('id, name, job_titles, is_default'),
        supabase.from('kpi_role_plans').select('role_id, applies_from, items'),
      ]);
      const people = new Map(((staff.data ?? []) as { id: string; name: string; designation: string | null }[]).map(p => [p.id, p]));
      const failed = figures.error ?? staff.error;
      const rows = ((figures.data ?? []) as { employee_id: string; figures: Figure[] }[])
        .map(f => {
          const person = people.get(f.employee_id);
          const role = month ? roleOn(person?.designation ?? null, (roles.data ?? []) as KpiRole[], (plans.data ?? []) as KpiPlan[], month.period_end).name : '';
          return { id: f.employee_id, name: person?.name ?? 'Removed person', role, figures: f.figures };
        })
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
      if (live) setDone({ key, rows, error: failed ? loadProblem('the published figures', failed, MONTHS_MIGRATION) : '' });
    })();
    return () => {
      live = false;
    };
    // `key` carries the month and how often it was published.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  if (!id) return { loading: false, rows: [] as Row[], error: '' };
  return done?.key === key ? { loading: false, rows: done.rows, error: done.error } : { loading: true, rows: [] as Row[], error: '' };
}

/** What to look at before publishing: forms with nothing in them, attendance corrections waiting, and people with gaps. */
function Checks({ start, end, rows, loading, navigation }: { start: string; end: string; rows: Row[]; loading: boolean; navigation: Nav }) {
  const { setup } = useFormSetup();
  const [found, setFound] = useState<{ empty: FormId[]; corrections: number } | null>(null);
  const on = FORM_IDS.filter(id => setup?.forms[id].on);
  const key = on.join(',');

  useEffect(() => {
    let live = true;
    (async () => {
      const count = (table: string, day: string) => supabase.from(table).select('id', { count: 'exact', head: true }).gte(day, start).lte(day, end);
      const [corrections, ...forms] = await Promise.all([
        count('attendance_correction_requests', 'work_date').eq('status', 'pending'),
        ...(key ? (key.split(',') as FormId[]) : []).map(async id => {
          const res = await count(SOURCES[id].table, SOURCES[id].day);
          // A table that is not there is reported on the website's KPI data page, not here.
          return !res.error && res.count === 0 ? id : null;
        }),
      ]);
      if (live) setFound({ empty: forms.filter((id): id is FormId => !!id), corrections: corrections.count ?? 0 });
    })();
    return () => {
      live = false;
    };
  }, [start, end, key]);

  const gaps = rows.filter(r => r.figures.some(f => f.shown === 'No data'));
  // Rebooking counts a customer who comes back within 60 days: until those days are over, the published rate stays as it was that day.
  const provisional = rows.filter(r => r.figures.some(f => f.kpi === 'rebooking' && f.detail.endsWith('provisional')));
  const clear = found && !loading && !found.empty.length && !found.corrections && !gaps.length && !provisional.length;

  return (
    <View style={s.card}>
      <Text style={s.heading} accessibilityRole="header">
        Before publishing
      </Text>
      {!found || loading ? (
        <Text style={s.body}>Checking…</Text>
      ) : clear ? (
        <Text style={[s.body, { fontWeight: '700', color: colors.goodText }]}>Nothing is missing.</Text>
      ) : (
        <View style={{ gap: 6, marginTop: 4 }}>
          {found.corrections > 0 ? (
            <View style={s.bulletRow}>
              <Text style={s.body}>
                • {found.corrections} attendance {found.corrections === 1 ? 'correction is' : 'corrections are'} waiting.
              </Text>
              <TouchableOpacity accessibilityRole="link" accessibilityLabel="Open the attendance corrections" onPress={() => navigation.navigate('MoreTab', { screen: 'Corrections', initial: false })} style={s.inlineLink}>
                <Text style={s.link}>Corrections</Text>
              </TouchableOpacity>
            </View>
          ) : null}
          {found.empty.map(id => (
            <Text key={id} style={s.body}>
              • {setup?.forms[id].name}: nothing typed in for this month.
            </Text>
          ))}
          {gaps.length > 0 ? (
            <Text style={s.body}>
              • {gaps.length} {gaps.length === 1 ? 'person has' : 'people have'} a KPI with no data: {gaps.slice(0, 6).map(g => g.name).join(', ')}
              {gaps.length > 6 ? ` and ${gaps.length - 6} more` : ''}.
            </Text>
          ) : null}
          {provisional.length > 0 ? (
            <Text style={s.body}>
              • Rebooking is provisional for {provisional.length} {provisional.length === 1 ? 'person' : 'people'}: customers can still come back within 60 days.
            </Text>
          ) : null}
        </View>
      )}
    </View>
  );
}

/** What was typed in or changed after publishing: it counts once the month is reopened and published again. */
function Waiting({ month }: { month: KpiMonth }) {
  const { setup } = useFormSetup();
  const [late, setLate] = useState<{ source: string; entries: number }[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    supabase.rpc('kpi_month_late', { p_month: month.id }).then(({ data, error: failed }) => {
      if (!live) return;
      setLate((data as { source: string; entries: number }[] | null) ?? []);
      setError(failed ? loadProblem('what is waiting', failed, MONTHS_MIGRATION) : '');
    });
    return () => {
      live = false;
    };
  }, [month.id, month.version]);

  const other: Record<string, string> = { colleagues: 'Colleague reviews', own: 'Your own KPIs', bookings: 'Imported bookings' };

  return (
    <View style={s.card}>
      <Text style={s.heading} accessibilityRole="header">
        Waiting since publishing
      </Text>
      {error ? (
        <Text accessibilityRole="alert" style={s.error}>
          {error}
        </Text>
      ) : !late ? (
        <Text style={s.body}>Checking…</Text>
      ) : late.length === 0 ? (
        <Text style={s.body}>Nothing new or changed.</Text>
      ) : (
        <View style={{ gap: 6, marginTop: 4 }}>
          {late.map(l => (
            <Text key={l.source} style={s.body}>
              • {l.source in SOURCES ? (setup?.forms[l.source as FormId].name ?? l.source) : (other[l.source] ?? l.source)}: {l.entries} new or changed.
            </Text>
          ))}
        </View>
      )}
    </View>
  );
}

const STEP: Record<string, string> = { published: 'Published', reopen_asked: 'Reopening asked', reopen_refused: 'Reopening refused', reopened: 'Reopened' };

function History({ month }: { month: KpiMonth }) {
  const { system } = useCalendarSystem();
  const [log, setLog] = useState<{ id: number; action: string; reason: string | null; by_name: string | null; at: string }[]>([]);

  useEffect(() => {
    let live = true;
    supabase
      .from('kpi_month_log')
      .select('id, action, reason, by_name, at')
      .eq('month_id', month.id)
      .order('id', { ascending: false })
      .then(({ data }) => {
        if (live) setLog((data as typeof log | null) ?? []);
      });
    return () => {
      live = false;
    };
  }, [month.id, month.version, month.status, month.asked_at]);

  if (!log.length) return null;
  return (
    <View style={s.card}>
      <Text style={s.heading} accessibilityRole="header">
        History
      </Text>
      {log.map((l, i) => (
        <View key={l.id} style={[s.logRow, i === 0 && { borderTopWidth: 0 }]}>
          <Text style={s.body}>
            <Text style={{ fontWeight: '800', color: colors.ink }}>{STEP[l.action] ?? l.action}</Text>
            {l.by_name ? ` by ${l.by_name}` : ''} · {formatDateTime(l.at, system)}
          </Text>
          {l.reason ? <Text style={s.small}>{l.reason}</Text> : null}
        </View>
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: colors.white, borderRadius: 14, borderWidth: 1, borderColor: colors.slate200, padding: 16 },
  heading: { fontSize: 17, fontWeight: '800', color: colors.ink },
  sub: { fontSize: 13, color: SLATE[600], marginTop: 2 },
  body: { fontSize: 13.5, color: SLATE[700], marginTop: 4, lineHeight: 19 },
  small: { fontSize: 12, color: SLATE[600], marginTop: 2 },
  alert: { borderRadius: 12, borderWidth: 1, borderColor: '#fca5a5', backgroundColor: colors.criticalBg, padding: 14 },
  alertText: { fontSize: 13.5, fontWeight: '700', color: colors.criticalText },
  asked: { borderRadius: 10, backgroundColor: colors.warningBg, padding: 12, gap: 10 },
  askedText: { fontSize: 13.5, fontWeight: '700', color: colors.warningText },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  error: { fontSize: 13.5, fontWeight: '700', color: colors.criticalText },
  notice: { fontSize: 13.5, fontWeight: '700', color: colors.goodText },
  listHeading: { fontSize: 17, fontWeight: '800', color: colors.ink, marginTop: 4 },
  state: { textAlign: 'center', paddingVertical: 28, fontSize: 14, color: SLATE[600] },
  personLink: { minHeight: 44, justifyContent: 'center', marginBottom: 6 },
  name: { fontSize: 16, fontWeight: '800', color: colors.accent, textDecorationLine: 'underline' },
  figure: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 9, paddingHorizontal: 10, borderRadius: 10, borderWidth: 1, borderColor: colors.slate200, marginTop: 6 },
  figureMissing: { backgroundColor: colors.warningBg, borderColor: '#fdba74' },
  figureName: { fontSize: 13.5, fontWeight: '600', color: SLATE[700] },
  figureValue: { fontSize: 14.5, fontWeight: '800', color: colors.ink, textAlign: 'right' },
  pill: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  pillText: { fontSize: 11, fontWeight: '800' },
  bulletRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 6 },
  inlineLink: { minHeight: 32, justifyContent: 'center' },
  link: { fontSize: 13.5, fontWeight: '800', color: colors.accent, textDecorationLine: 'underline', marginTop: 4 },
  logRow: { borderTopWidth: 1, borderTopColor: colors.slate100, paddingVertical: 8 },
});
