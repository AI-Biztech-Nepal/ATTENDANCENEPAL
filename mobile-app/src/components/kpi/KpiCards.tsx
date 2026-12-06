import React, { createContext, useContext } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Text as SvgText } from 'react-native-svg';
import { colors } from '../../theme';
import { attendanceFigure, type AttendanceKpi, type KpiGroup } from '../../lib/kpi';
import { compare, compareServices, lowerFirst } from '../../lib/compareKpi';
import { isKpiOn, type KpiId, type KpiSettings } from '../../lib/kpiSettings';
import { numberText } from '../../lib/ownKpi';
import { serviceWord, type WeekBar } from '../../lib/serviceKpi';
import type { PersonServices } from '../../lib/useServiceLog';
import { hoursText, utilisationPct, type Utilisation } from '../../lib/serviceLog';
import { rebookingPct } from '../../lib/rebookingKpi';
import { averageText, feedbackState, formWord } from '../../lib/feedbackKpi';
import { npsState, scoreText, scoreWords, sharePct } from '../../lib/npsKpi';
import { PEERS_WAIT, RELATION_OF_KPI, reviewWord, roleState } from '../../lib/colleagueKpi';
import type { PersonColleagues } from '../../lib/useColleagueKpi';
import type { PersonFeedback } from '../../lib/useFeedbackKpi';
import type { PersonRebooking } from '../../lib/useRebookingKpi';
import { useKpiSettings } from '../../lib/useKpiSettings';
import { FORM_KPIS, formDetail, formFigure, formKpiGroup, isAtMost, isRunning, kindOf, standing, targetText, type PlanItem } from '../../lib/kpiRoles';
import type { FormValues } from '../../lib/useKpiRoles';
import { Bars, KPI_COLORS, Pie, Ring } from './KpiCharts';
import { STANDING } from './PublishedFigures';
import { Card, CardLink, Compare, LegendRow, Message, SLATE, Stat, UNREAD, useCardMode } from './KpiUi';

// The KPI cards of the phone app: the same cards, numbers and words as the website's (admin-web/components/kpi/EmployeeKpiCards.tsx), one under
// the other. A card with nothing to show draws its own chart empty instead of writing a sentence; a card whose numbers could not be read says so.

const dayCount = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;

/** The targets of the person's role, by KPI (lib/kpiRoles). Without them the cards say nothing about targets. */
const TargetsContext = createContext<Map<string, PlanItem> | null>(null);
export const TargetsProvider = TargetsContext.Provider;

/** Under a card's number: its monthly target and how the month stands against it. `unknown` shows the target alone (still loading,
 * unreadable, or a month not begun). `compact` is for a row inside a card. */
function TargetLine({ kpi, value, unknown = false, running = false, detail = '', compact = false }: {
  kpi: string;
  value: number | null;
  unknown?: boolean;
  /** A total still growing: short of "at least" it is in progress, not below. */
  running?: boolean;
  /** The figure the target is set on, when the card does not already show it. */
  detail?: string;
  compact?: boolean;
}) {
  const item = useContext(TargetsContext)?.get(kpi);
  if (!item) return null;
  if (item.target == null) return compact ? null : <View style={st.target}><Text style={st.targetDetail}>No target</Text></View>;
  const state = unknown ? null : standing(value, item.target, isAtMost(item), running);
  return (
    <View style={compact ? st.targetCompact : st.target}>
      <View style={{ flexShrink: 1 }}>
        <Text style={st.targetText}>{targetText(kindOf(kpi), item.target, isAtMost(item))}</Text>
        {detail ? <Text style={st.targetDetail}>{detail}</Text> : null}
      </View>
      {state ? (
        <View style={[st.pill, { backgroundColor: STANDING[state].bg }]}>
          <Text style={[st.pillText, { color: STANDING[state].ink }]}>{STANDING[state].text}</Text>
        </View>
      ) : null}
    </View>
  );
}

/** What a ring card draws when there is nothing to show yet: the ring itself, empty, with dashes for the numbers. */
function EmptyRingBody({ aria, small, rows }: { aria: string; small?: string; rows: { color: string; label: string; bordered?: boolean }[] }) {
  return (
    <View>
      <View style={{ alignItems: 'center' }}>
        <Ring pct={0} size={156} stroke={16} aria={aria} big="–" small={small} />
      </View>
      <View style={st.legend}>
        {rows.map(r => (
          <LegendRow key={r.label} color={r.color} bordered={r.bordered} label={r.label} value="–" />
        ))}
      </View>
    </View>
  );
}

/** A bar for each rating from 5 stars to 1, with how many gave it. All empty when no form has a rating yet. */
function StarRows({ counts }: { counts: number[] }) {
  const top = Math.max(...counts, 1);
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={`Ratings: ${[5, 4, 3, 2, 1].map(n => `${n} ${n === 1 ? 'star' : 'stars'} ${counts[n - 1]}`).join(', ')}`} style={[st.legend, { marginTop: 14 }]}>
      {[5, 4, 3, 2, 1].map(n => (
        <View key={n} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Text style={{ width: 54, fontSize: 12.5, color: SLATE[700] }}>
            {n} {n === 1 ? 'star' : 'stars'}
          </Text>
          <View style={{ flex: 1, height: 10, borderRadius: 5, backgroundColor: colors.slate200, overflow: 'hidden' }}>
            <View style={{ width: `${(counts[n - 1] / top) * 100}%`, height: '100%', borderRadius: 5, backgroundColor: KPI_COLORS.accent }} />
          </View>
          <Text style={{ width: 24, textAlign: 'right', fontSize: 12.5, fontWeight: '800', color: colors.ink }}>{counts[n - 1]}</Text>
        </View>
      ))}
    </View>
  );
}

/** A big number with a small caption beside it ("18 services this month so far"). */
function BigNumber({ value, caption, faint = false, suffix, label }: { value: string; caption?: string; faint?: boolean; suffix?: string; label?: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6, flexWrap: 'wrap' }}>
      <Text accessibilityLabel={label} style={[st.big, faint && { color: SLATE[300] }]}>
        {value}
      </Text>
      {suffix ? <Text style={st.bigSuffix}>{suffix}</Text> : null}
      {caption ? <Text style={st.caption}>{caption}</Text> : null}
    </View>
  );
}

/** A KPI the company added itself: the number typed in for this person for the month, as it was typed in, with a plain comparison against last
 * month's. There is nothing to chart: it is one number, so it is shown as one. */
export function OwnKpiCard({ eyebrow, name, kpiId, data, monthName, previousName, notStarted }: {
  eyebrow: string;
  name: string;
  /** "own:<id>", to find its target. */
  kpiId: string;
  data: { loading: boolean; current: number | null; previous: number | null; error: string };
  monthName: string;
  previousName: string;
  notStarted: boolean;
}) {
  const mode = useCardMode();
  let body: React.ReactNode;
  if (!data.loading && !data.error && (notStarted || data.current == null)) {
    body = <BigNumber value="–" faint caption={`for ${monthName}`} label={notStarted ? 'This month has not started' : `Nothing typed in for ${mode.mine ? 'you in ' : ''}${monthName}`} />;
  } else if (data.loading) body = <Message title="Loading…" />;
  else if (data.error) body = <Message title={UNREAD.title} text={UNREAD.text} />;
  else if (data.current != null) body = <BigNumber value={numberText(data.current)} caption={`typed in for ${monthName}`} />;
  const footer = !notStarted && !data.loading && !data.error && data.current != null && data.previous != null ? <Compare change={compare(data.current, data.previous, { name: previousName, unit: 'number' })} /> : null;
  return (
    <Card eyebrow={eyebrow} name={name} kpis={[kpiId]} footer={footer}>
      {body}
      <TargetLine kpi={kpiId} value={data.current} unknown={data.loading || !!data.error || notStarted} />
    </Card>
  );
}

/** A KPI worked out from a KPI data form (see kpi_form_values() in the database): the month's figure, what it was worked out from, and
 * last month's. Only a role that has it shows it. With nothing typed in for the month it shows a dash. */
export function FormKpiCard({ kpi, data, monthName, previousName, thisMonthSoFar, notStarted }: {
  kpi: string;
  data: FormValues;
  monthName: string;
  previousName: string;
  thisMonthSoFar: boolean;
  notStarted: boolean;
}) {
  const mode = useCardMode();
  const { words } = useKpiSettings();
  const now = data.current.get(kpi);
  const last = data.previous.get(kpi);
  // A checklist's name comes with its numbers.
  const name = FORM_KPIS[kpi]?.name ?? (now?.label || last?.label || 'Checklist');
  const value = notStarted || data.loading || data.error ? null : (now?.value ?? null);
  let body: React.ReactNode;
  if (data.loading) body = <Message title="Loading…" />;
  else if (data.error) body = <Message title={UNREAD.title} text={UNREAD.text} />;
  else if (value == null || !now) body = <BigNumber value="–" faint caption={`for ${monthName}`} label={notStarted ? 'This month has not started' : `No figure ${mode.mine ? 'for you ' : ''}in ${monthName}`} />;
  else {
    const figure = formFigure(kpi, value);
    const detail = formDetail(kpi, now);
    body = (
      <View style={{ gap: 4 }}>
        <BigNumber value={figure.big} suffix={figure.unit || undefined} />
        {detail ? <Text style={st.caption}>{detail}</Text> : null}
      </View>
    );
  }
  let footer: React.ReactNode = null;
  if (value != null && last?.value != null) {
    const percent = kindOf(kpi) === 'percent' || kindOf(kpi) === 'ratio';
    // A total still growing is not "down" for being short of a whole month.
    footer =
      thisMonthSoFar && isRunning(kpi) ? (
        `${previousName} in all: ${formFigure(kpi, last.value).big}`
      ) : (
        <Compare change={compare(value, last.value, { name: previousName, unit: percent ? 'points' : 'number', shown: percent ? formFigure(kpi, last.value).big : undefined })} />
      );
  }
  return (
    <Card eyebrow={words.t(formKpiGroup(kpi))} name={name} kpis={[kpi]} footer={footer}>
      {body}
      <TargetLine kpi={kpi} value={value} unknown={data.loading || !!data.error || notStarted} running={thisMonthSoFar && isRunning(kpi)} />
    </Card>
  );
}

/** Attendance and punctuality: the month's working days as a pie of on time / late / absent, with the two percentages beside it. */
export function AttendanceCard({ eyebrow, name, current, previous, previousName, loading, notStarted }: {
  eyebrow: string;
  name: string;
  current: AttendanceKpi | null;
  previous: AttendanceKpi | null;
  previousName: string;
  loading: boolean;
  notStarted: boolean;
}) {
  const mode = useCardMode();
  // Present and on time, out of the working days: the figure shown, and the one the target is set on.
  const both = current?.tracked ? attendanceFigure(current) : null;
  let body: React.ReactNode;
  if (loading || !current) body = <Message title="Loading…" />;
  else if (!current.tracked) body = <Message title="Not tracked" text={mode.mine ? 'You are excused from attendance.' : 'This person is excused from attendance.'} />;
  else {
    const onTime = current.presentDays - current.lateDays;
    const absent = current.expectedDays - current.presentDays;
    body = (
      <View style={{ gap: 16 }}>
        <View style={{ alignItems: 'center' }}>
          <Pie
            size={168}
            label
            aria={current.expectedDays === 0 ? 'No working days counted yet' : `Of ${dayCount(current.expectedDays)} of work: ${onTime} on time, ${current.lateDays} late, ${absent} absent`}
            slices={[
              { value: onTime, color: KPI_COLORS.good },
              { value: current.lateDays, color: KPI_COLORS.warn },
              { value: absent, color: KPI_COLORS.bad },
            ]}
          />
        </View>
        <View style={st.legend}>
          <LegendRow color={KPI_COLORS.good} label="On time" value={dayCount(onTime)} />
          <LegendRow color={KPI_COLORS.warn} label="Late" value={dayCount(current.lateDays)} />
          <LegendRow color={KPI_COLORS.bad} label="Absent" value={dayCount(absent)} />
        </View>
        <Stat big={both == null ? '–' : `${both}%`} label="present and on time" />
      </View>
    );
  }
  let footer: React.ReactNode = null;
  if (!loading && previous?.tracked) {
    if (previous.expectedDays === 0) footer = `${previousName}: no working days`;
    else {
      const before = attendanceFigure(previous) as number;
      footer = both != null ? <Compare change={compare(both, before, { name: previousName, unit: 'points', shown: `${before}%` })} /> : `${previousName}: ${before}%`;
    }
  }
  return (
    <Card eyebrow={eyebrow} name={name} kpis={['attendance']} footer={footer} report="attendance" reportable={!loading && !notStarted && !!current?.tracked}>
      {body}
      <TargetLine kpi="attendance" value={both} unknown={loading || !current || !current.tracked || notStarted} />
    </Card>
  );
}

/** Services performed: the treatments in the Service log in the month, and bars of how many in each week. The week that is still
 * going is a pale bar. Under it, the whole of last month. With none in the month it shows a dash. */
export function ServicesCard({ eyebrow, name, data, bars, monthName, previousName, thisMonthSoFar, notStarted }: {
  eyebrow: string;
  name: string;
  data: PersonServices;
  bars: WeekBar[];
  monthName: string;
  previousName: string;
  thisMonthSoFar: boolean;
  notStarted: boolean;
}) {
  const total = data.dates.length;
  const partial = bars.some(b => b.partial);
  let body: React.ReactNode;
  if (!data.loading && !data.error && (notStarted || !data.monthHasData)) {
    body = (
      <View>
        <BigNumber value="–" faint caption={`services in ${monthName}`} />
        <Bars bars={bars} aria={notStarted ? `Services performed each week in ${monthName}: this month has not started` : `Services performed each week in ${monthName}: no services logged this month`} />
      </View>
    );
  } else if (data.loading) body = <Message title="Loading…" />;
  else if (data.error) body = <Message title={UNREAD.title} text={UNREAD.text} />;
  else {
    body = (
      <View>
        <BigNumber value={String(total)} caption={thisMonthSoFar ? `${serviceWord(total)} this month so far` : `${serviceWord(total)} in ${monthName}`} />
        <Bars bars={bars} aria={`Services performed each week in ${monthName}: ${bars.map(b => `${b.label} ${b.value}`).join(', ')}. Total ${total}.${partial ? ' The last bar is the week so far.' : ''}`} />
      </View>
    );
  }
  const showPrevious = !notStarted && !data.loading && !data.error && data.monthHasData && data.previousTotal != null;
  const footer =
    (showPrevious && data.previousTotal != null) || (partial && total > 0) ? (
      <View style={{ gap: 4 }}>
        {showPrevious && data.previousTotal != null && <Compare change={compareServices(total, data.previousTotal, previousName, !thisMonthSoFar)} />}
        {partial && total > 0 && <Text style={st.footerText}>The pale bar is the week so far.</Text>}
      </View>
    ) : null;
  return (
    <Card eyebrow={eyebrow} name={name} kpis={['services']} footer={footer} report="services" reportable={!data.loading && !data.error && !notStarted && data.monthHasData}>
      {body}
      <TargetLine kpi="services" value={data.monthHasData ? total : null} unknown={data.loading || !!data.error || notStarted} running={thisMonthSoFar} />
    </Card>
  );
}

/** Rebooking rate: a ring of the share of this person's customers who booked again, with the two numbers beside it. */
export function RebookingCard({ eyebrow, name, data, monthName, previousName, notStarted }: {
  eyebrow: string;
  name: string;
  data: PersonRebooking;
  monthName: string;
  previousName: string;
  notStarted: boolean;
}) {
  const { words } = useKpiSettings();
  const cur = data.current;
  let body: React.ReactNode;
  if (!data.loading && !data.error && (notStarted || !cur)) {
    body = (
      <EmptyRingBody
        aria={notStarted ? 'This month has not started: nothing to show yet' : words.t(`0 percent: no customers served in ${monthName}`)}
        small="booked again"
        rows={[
          { color: KPI_COLORS.accent, label: 'Booked again' },
          { color: KPI_COLORS.track, label: 'Not yet', bordered: true },
          { color: KPI_COLORS.track, label: 'Did not come back', bordered: true },
        ]}
      />
    );
  } else if (data.loading) body = <Message title="Loading…" />;
  else if (data.error) body = <Message title={UNREAD.title} text={UNREAD.text} />;
  else if (cur) {
    const pct = rebookingPct(cur) ?? 0;
    body = (
      <View>
        <View style={{ alignItems: 'center' }}>
          <Ring pct={pct} size={156} stroke={16} aria={`${pct} percent: ${cur.back} of ${cur.served} ${cur.served === 1 ? words.one : words.many} booked again`} big={`${pct}%`} small="booked again" />
        </View>
        <View style={st.legend}>
          <LegendRow color={KPI_COLORS.accent} label="Booked again" value={String(cur.back)} />
          <LegendRow color={KPI_COLORS.track} bordered label="Not yet" value={String(cur.open)} />
          <LegendRow color={KPI_COLORS.track} bordered label="Did not come back" value={String(cur.served - cur.back - cur.open)} />
        </View>
      </View>
    );
  }
  const previousPct = data.previous ? rebookingPct(data.previous) : null;
  const currentPct = cur ? rebookingPct(cur) : null;
  // Customers who have not come back but still have days left: the rate can still rise.
  const provisional = !notStarted && !data.loading && !data.error && (cur?.open ?? 0) > 0;
  const compareLine = !notStarted && !data.loading && !data.error && !data.reason && currentPct != null && previousPct != null ? <Compare change={compare(currentPct, previousPct, { name: previousName, unit: 'points', shown: `${previousPct}%` })} /> : null;
  const footer =
    provisional || compareLine ? (
      <View style={{ gap: 4 }}>
        {provisional && cur ? <Text style={st.footerText}>Provisional: {cur.open} can still come back</Text> : null}
        {compareLine}
      </View>
    ) : null;
  return (
    <Card eyebrow={eyebrow} name={name} kpis={['rebooking']} footer={footer} report="rebooking" reportable={!data.loading && !data.error && !notStarted && !!cur}>
      {body}
      <TargetLine kpi="rebooking" value={currentPct} unknown={data.loading || !!data.error || notStarted} running={provisional} />
    </Card>
  );
}

/** Hour utilisation per day: a ring of the time this person spent with customers (each treatment in the Service log, start to end) out of
 * their working day (the working days so far times the hours in a working day), with the two numbers beside it. Under it, last month. */
export function UtilisationCard({ eyebrow, name, data, current, previous, monthName, previousName, notStarted }: {
  eyebrow: string;
  name: string;
  data: PersonServices;
  /** Time with customers out of the working day, for the month on screen and the one before (utilisationOf in lib/serviceLog). */
  current: Utilisation | null;
  previous: Utilisation | null;
  monthName: string;
  previousName: string;
  notStarted: boolean;
}) {
  const pct = utilisationPct(current);
  const prevPct = utilisationPct(previous);
  let body: React.ReactNode;
  if (!data.loading && !data.error && (notStarted || pct == null || !current)) {
    body = (
      <EmptyRingBody
        aria={notStarted ? 'This month has not started: nothing to show yet' : `0 percent: no time with customers logged in ${monthName}`}
        small="of the day"
        rows={[
          { color: KPI_COLORS.accent, label: 'With customers' },
          { color: KPI_COLORS.track, label: 'Free', bordered: true },
        ]}
      />
    );
  } else if (data.loading) body = <Message title="Loading…" />;
  else if (data.error) body = <Message title={UNREAD.title} text={UNREAD.text} />;
  else if (current && pct != null) {
    body = (
      <View>
        <View style={{ alignItems: 'center' }}>
          <Ring
            pct={Math.min(pct, 100)}
            size={156}
            stroke={16}
            aria={`${pct} percent: ${hoursText(current.minutes)} with customers out of ${hoursText(current.available)}`}
            big={`${pct}%`}
            small={`${hoursText(current.minutes)} of ${hoursText(current.available)}`}
          />
        </View>
        <View style={st.legend}>
          <LegendRow color={KPI_COLORS.accent} label="With customers" value={hoursText(current.minutes)} />
          <LegendRow color={KPI_COLORS.track} bordered label="Free" value={hoursText(Math.max(current.available - current.minutes, 0))} />
        </View>
      </View>
    );
  }
  const footer = !notStarted && !data.loading && !data.error && pct != null && prevPct != null ? <Compare change={compare(pct, prevPct, { name: previousName, unit: 'points', shown: `${prevPct}%` })} /> : null;
  return (
    <Card eyebrow={eyebrow} name={name} kpis={['utilisation']} footer={footer} report="utilisation" reportable={!data.loading && !data.error && !notStarted && pct != null}>
      {body}
      <TargetLine kpi="utilisation" value={pct} unknown={data.loading || !!data.error || notStarted} />
    </Card>
  );
}

/** Customer feedback: the average rating out of 5 with how many forms it comes from, and a bar for each rating. It shows from the first form. */
export function FeedbackCard({ eyebrow, name, data, monthName, previousName, notStarted }: {
  eyebrow: string;
  name: string;
  data: PersonFeedback;
  monthName: string;
  previousName: string;
  notStarted: boolean;
}) {
  const mode = useCardMode();
  const state = feedbackState(data.current);
  let body: React.ReactNode;
  if (!data.loading && !data.error && (notStarted || !data.monthHasForms || state.kind === 'none')) {
    body = (
      <View>
        <BigNumber value="–" faint suffix="/ 5" label={notStarted ? 'This month has not started' : `No customer forms ${mode.mine ? 'for you ' : ''}in ${monthName}`} />
        <StarRows counts={[0, 0, 0, 0, 0]} />
      </View>
    );
  } else if (data.loading) body = <Message title="Loading…" />;
  else if (data.error) body = <Message title={UNREAD.title} text={UNREAD.text} />;
  else if (state.kind === 'ok') {
    const sm = state.summary;
    body = (
      <View>
        <BigNumber value={averageText(sm.average)} suffix="/ 5" caption={`from ${sm.count} ${formWord(sm.count)}`} />
        <StarRows counts={sm.byRating} />
      </View>
    );
  }
  const previous = feedbackState(data.previous);
  const footer = !notStarted && !data.loading && state.kind === 'ok' && previous.kind === 'ok' ? <Compare change={compare(state.summary.average, previous.summary.average, { name: previousName, unit: 'rating' })} /> : null;
  return (
    <Card
      eyebrow={eyebrow}
      name={name}
      kpis={['feedback']}
      footer={footer}
      report="feedback"
      reportable={!data.loading && !data.error && !notStarted && state.kind === 'ok'}
      action={
        !mode.mine && mode.typeInForm ? (
          <CardLink plus onPress={mode.typeInForm}>
            Type in a form
          </CardLink>
        ) : mode.mine && mode.openFeedback ? (
          <CardLink onPress={mode.openFeedback}>See your forms</CardLink>
        ) : null
      }
    >
      {body}
      <TargetLine kpi="feedback" value={state.kind === 'ok' ? state.summary.average : null} unknown={data.loading || !!data.error || notStarted} />
    </Card>
  );
}

/** NPS: a donut of who would recommend (9 or 10), who is neutral (7 or 8) and who is not likely (0 to 6), with the score in the middle (from
 * -100 to +100). It shows from the first form. */
export function NpsCard({ eyebrow, name, data, monthName, previousName, notStarted }: {
  eyebrow: string;
  name: string;
  data: PersonFeedback;
  monthName: string;
  previousName: string;
  notStarted: boolean;
}) {
  const mode = useCardMode();
  const state = npsState(data.nps);
  let body: React.ReactNode;
  if (!data.loading && !data.error && (notStarted || !data.monthHasNps || state.kind === 'none')) {
    body = (
      <View>
        <View style={{ alignItems: 'center' }}>
          <Pie size={156} hole={52} gap={3} aria={notStarted ? 'This month has not started: nothing to show yet' : `NPS: no recommend numbers ${mode.mine ? 'for you ' : ''}in ${monthName}`} slices={[]}>
            <SvgText x={78} y={80} textAnchor="middle" fontSize={28} fontWeight="800" fill="#0f172a">
              –
            </SvgText>
            <SvgText x={78} y={98} textAnchor="middle" fontSize={12} fill="#475569">
              NPS
            </SvgText>
          </Pie>
        </View>
        <View style={st.legend}>
          <LegendRow color={KPI_COLORS.good} label="Would recommend" value="–" />
          <LegendRow color={KPI_COLORS.warn} label="Neutral" value="–" />
          <LegendRow color={KPI_COLORS.bad} label="Not likely" value="–" />
        </View>
      </View>
    );
  } else if (data.loading) body = <Message title="Loading…" />;
  else if (data.error) body = <Message title={UNREAD.title} text={UNREAD.text} />;
  else if (state.kind === 'ok') {
    const sm = state.summary;
    body = (
      <View>
        <View style={{ alignItems: 'center' }}>
          <Pie
            size={156}
            hole={52}
            gap={3}
            aria={`NPS ${scoreWords(sm.score)}: ${sm.promoters} would recommend, ${sm.passives} neutral, ${sm.detractors} not likely`}
            slices={[
              { value: sm.promoters, color: KPI_COLORS.good },
              { value: sm.passives, color: KPI_COLORS.warn },
              { value: sm.detractors, color: KPI_COLORS.bad },
            ]}
          >
            <SvgText x={78} y={80} textAnchor="middle" fontSize={28} fontWeight="800" fill="#0f172a">
              {scoreText(sm.score)}
            </SvgText>
            <SvgText x={78} y={98} textAnchor="middle" fontSize={12} fill="#475569">
              NPS
            </SvgText>
          </Pie>
        </View>
        <View style={st.legend}>
          <LegendRow color={KPI_COLORS.good} label="Would recommend" value={`${sm.promoters} · ${sharePct(sm.promoters, sm.count)}%`} />
          <LegendRow color={KPI_COLORS.warn} label="Neutral" value={`${sm.passives} · ${sharePct(sm.passives, sm.count)}%`} />
          <LegendRow color={KPI_COLORS.bad} label="Not likely" value={`${sm.detractors} · ${sharePct(sm.detractors, sm.count)}%`} />
        </View>
      </View>
    );
  }
  const previous = npsState(data.npsPrevious);
  const footer = !notStarted && !data.loading && state.kind === 'ok' && previous.kind === 'ok' ? <Compare change={compare(state.summary.score, previous.summary.score, { name: previousName, unit: 'points', shown: scoreText(previous.summary.score) })} /> : null;
  return (
    <Card eyebrow={eyebrow} name={name} kpis={['nps']} footer={footer} report="nps" reportable={!data.loading && !data.error && !notStarted && state.kind === 'ok'}>
      {body}
      <TargetLine kpi="nps" value={state.kind === 'ok' ? state.summary.score : null} unknown={data.loading || !!data.error || notStarted} />
    </Card>
  );
}

const COLLEAGUES: { id: KpiId; label: string }[] = [
  { id: 'peers', label: 'Feedback from peers' },
  { id: 'manager', label: 'Feedback from immediate manager' },
  { id: 'clevel', label: 'Feedback from C-level' },
  { id: 'training', label: 'Feedback from training and compliance' },
];

/** The four colleague-feedback KPIs on one scale of 0 to 5: the average rating from peers, from the manager, from the C-level executive and from
 * training and compliance. A role shows from its first review. Under each, how many reviews it is and last month's average. */
export function ColleagueCard({ group, settings, data, previousName, notStarted }: {
  group: KpiGroup;
  settings: KpiSettings;
  data: PersonColleagues;
  previousName: string;
  notStarted: boolean;
}) {
  const mode = useCardMode();
  const rows = COLLEAGUES.filter(c => isKpiOn(c.id, settings)).map(c => ({ id: c.id, label: settings.names[c.id] ?? c.label, relation: RELATION_OF_KPI[c.id as keyof typeof RELATION_OF_KPI] }));
  if (data.loading) {
    return (
      <Card eyebrow={group.title} name="Feedback from colleagues" kpis={rows.map(r => r.id)}>
        <Message title="Loading…" />
      </Card>
    );
  }
  const anyFeedback = rows.some(r => roleState(data.current?.[r.relation]).kind === 'ok');
  return (
    <Card
      eyebrow={group.title}
      name="Feedback from colleagues"
      kpis={rows.map(r => r.id)}
      report="colleagues"
      reportable={!data.error && !notStarted && anyFeedback}
      action={mode.mine && mode.openFeedback ? <CardLink onPress={mode.openFeedback}>See what colleagues said, and give feedback</CardLink> : null}
    >
      <View>
        {rows.map(({ id, label, relation }) => {
          const state = roleState(data.current?.[relation]);
          const last = roleState(data.previous?.[relation]);
          let meta: string;
          if (data.error) meta = UNREAD.title;
          else if (state.kind === 'none') meta = id === 'peers' && data.peersHidden ? PEERS_WAIT : '';
          else meta = `${state.given} ${reviewWord(state.given)}${last.kind === 'ok' ? ` · ${lowerFirst(compare(state.average, last.average, { name: previousName, unit: 'rating' }).text)}` : ''}`;
          return (
            <View key={id} style={st.colRow}>
              <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 }}>
                <View style={{ flex: 1 }}>
                  <Text style={st.colName}>{label}</Text>
                  {meta ? <Text style={st.colMeta}>{meta}</Text> : null}
                  <TargetLine compact kpi={id} value={state.kind === 'ok' ? state.average : null} unknown={!!data.error || notStarted} />
                </View>
                <Text style={st.colValue}>
                  {state.kind === 'ok' ? averageText(state.average) : <Text style={{ color: colors.slate400 }}>–</Text>}
                  {state.kind === 'ok' ? <Text style={{ fontSize: 13, fontWeight: '600', color: SLATE[600] }}> / 5</Text> : null}
                </Text>
              </View>
              <View style={st.track}>
                {[0, 1, 2, 3, 4, 5].map(n => (
                  <View key={n} style={[st.tick, { left: `${n * 20}%` }]} />
                ))}
                {state.kind === 'ok' && (
                  <View
                    accessible
                    accessibilityRole="image"
                    accessibilityLabel={`${label}: ${averageText(state.average)} out of 5 from ${state.given} ${reviewWord(state.given)}`}
                    style={[st.fill, { width: `${(state.average / 5) * 100}%` }]}
                  />
                )}
              </View>
            </View>
          );
        })}
      </View>
    </Card>
  );
}

const st = StyleSheet.create({
  target: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, borderTopWidth: 1, borderTopColor: colors.slate200, marginTop: 12, paddingTop: 12 },
  targetCompact: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 8, rowGap: 4, marginTop: 4 },
  targetText: { fontSize: 13, fontWeight: '700', color: colors.ink },
  targetDetail: { fontSize: 12.5, color: SLATE[600] },
  pill: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 },
  pillText: { fontSize: 12, fontWeight: '800' },
  legend: { marginTop: 14, gap: 8 },
  big: { fontSize: 34, fontWeight: '800', color: colors.ink, lineHeight: 38 },
  bigSuffix: { fontSize: 15, fontWeight: '600', color: SLATE[600] },
  caption: { fontSize: 12.5, color: SLATE[600] },
  footerText: { fontSize: 12, color: SLATE[600] },
  colRow: { borderTopWidth: 1, borderTopColor: colors.slate200, paddingVertical: 12, gap: 8 },
  colName: { fontSize: 14, fontWeight: '700', color: colors.ink },
  colMeta: { fontSize: 12.5, color: SLATE[600], marginTop: 2 },
  colValue: { fontSize: 24, fontWeight: '800', color: colors.ink, minWidth: 74, textAlign: 'right' },
  track: { height: 18, position: 'relative' },
  tick: { position: 'absolute', top: 0, bottom: 0, width: 1, backgroundColor: colors.slate200 },
  fill: { position: 'absolute', left: 0, top: 3, height: 12, borderTopRightRadius: 6, borderBottomRightRadius: 6, backgroundColor: KPI_COLORS.accent },
});
