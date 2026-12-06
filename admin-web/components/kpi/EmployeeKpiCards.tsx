'use client';

import { createContext, useContext } from 'react';
import { FORM_KPIS, STANDING_TEXT, formDetail, formFigure, formKpiGroup, isAtMost, isRunning, kindOf, standing, targetText, type PlanItem, type Standing } from '@/lib/kpiRoles';
import type { FormValues } from '@/lib/useKpiRoles';
import { attendanceFigure, type AttendanceKpi, type KpiGroup } from '@/lib/kpi';
import { compare, compareServices, lowerFirst, type Change } from '@/lib/compareKpi';
import { isKpiOn, type KpiId, type KpiSettings } from '@/lib/kpiSettings';
import { numberText } from '@/lib/ownKpi';
import { serviceWord, type WeekBar } from '@/lib/serviceKpi';
import type { PersonServices } from '@/lib/useServiceLog';
import { hoursText, utilisationPct, type Utilisation } from '@/lib/serviceLog';
import { rebookingPct } from '@/lib/rebookingKpi';
import { averageText, feedbackState, formWord } from '@/lib/feedbackKpi';
import { npsState, scoreText, scoreWords, sharePct } from '@/lib/npsKpi';
import { PEERS_WAIT, RELATION_OF_KPI, reviewWord, roleState } from '@/lib/colleagueKpi';
import type { PersonColleagues } from '@/lib/useColleagueKpi';
import type { PersonFeedback } from '@/lib/useFeedbackKpi';
import Link from 'next/link';
import type { PersonRebooking } from '@/lib/useRebookingKpi';
import { useKpiSettings } from '@/lib/useKpiSettings';
import { Bars, KPI_COLORS, Pie, Ring } from './KpiCharts';
import type { ReportKind } from '@/lib/reportKpi';
import { useCalendarSystem } from '@/lib/calendarSystem';
import { latestDay, originText } from '@/lib/kpiUpdated';
import type { Origin } from '@/lib/useKpiUpdated';

const dayCount = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;

/** What a card says when its numbers could not be read, so it never claims "nothing logged" or "no forms" for data that
 * is only out of reach. The note above the cards (LoadProblems) says why. */
const UNREAD = { title: 'Could not be read', text: 'The note above says why.' };

/**
 * How the cards speak. On an admin's page for one person (the default) they talk ABOUT someone and tell the admin what to do ("Add
 * visits in the Service log", "Type in a form"). On the employee's own page (`mine`) they talk TO the person, say who fills things in, offer
 * no way to change anything and link to the Feedback page.
 */
export type CardMode = {
  mine: boolean;
  /** Where "See your forms" and "See what colleagues said" go (the employee's Feedback page). */
  feedbackHref: string | null;
  /** Opens the report behind a card (the page shows it in a pop-up). Without it the cards are not clickable. */
  openReport?: (kind: ReportKind) => void;
};
const CardModeContext = createContext<CardMode>({ mine: false, feedbackHref: null });
export const CardModeProvider = CardModeContext.Provider;
const useCardMode = () => useContext(CardModeContext);

/** The targets of the person's role, by KPI (lib/kpiRoles). Without them the cards say nothing about targets. */
const TargetsContext = createContext<Map<string, PlanItem> | null>(null);
export const TargetsProvider = TargetsContext.Provider;

/** Where each KPI's numbers come from and when that data last changed (lib/useKpiUpdated). Without them the cards do not say. */
const OriginsContext = createContext<Map<string, Origin> | null>(null);
export const OriginsProvider = OriginsContext.Provider;

export const STANDING_STYLE: Record<Standing, string> = {
  met: 'bg-emerald-50 text-emerald-800',
  below: 'bg-warning-bg text-warning-text',
  above: 'bg-warning-bg text-warning-text',
  progress: 'bg-slate-100 text-slate-700',
  nodata: 'bg-slate-100 text-slate-700',
};

/** Under a card's number: its monthly target and how the month stands against it. `unknown` shows the target alone (still
 * loading, unreadable, or a month not begun). `compact` is for a row inside a card. */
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
  const box = compact ? 'mt-1 gap-x-2 gap-y-1' : 'mt-3 justify-between gap-2 border-t border-slate-200 pt-3';
  if (item.target == null) return compact ? null : <div className={`flex ${box} text-[12.5px] text-slate-600`}>No target</div>;
  const state = unknown ? null : standing(value, item.target, isAtMost(item), running);
  return (
    <div className={`flex flex-wrap items-center ${box}`}>
      <span className="text-[12.5px] font-bold text-ink">
        {targetText(kindOf(kpi), item.target, isAtMost(item))}
        {detail && <span className="block font-normal text-slate-600">{detail}</span>}
      </span>
      {state && (
        <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-extrabold ${STANDING_STYLE[state]}`}>
          {state !== 'progress' && state !== 'nodata' && <span aria-hidden="true">{state === 'met' ? '✓ ' : '! '}</span>}
          {STANDING_TEXT[state]}
        </span>
      )}
    </div>
  );
}

/** A small outlined link under a card, with an arrow ("See your forms") or a plus ("Type in a form"). */
function CardLink({ href, children, plus = false }: { href: string; children: React.ReactNode; plus?: boolean }) {
  return (
    <Link
      href={href}
      className="mt-3 inline-flex min-h-[40px] items-center gap-1.5 self-start rounded-lg border border-teal-700 bg-white px-3.5 text-[12.5px] font-extrabold text-teal-700 hover:bg-teal-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
    >
      <svg viewBox="0 0 24 24" width={13} height={13} fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={plus ? 'M12 5v14M5 12h14' : 'M5 12h14M13 6l6 6-6 6'} />
      </svg>
      {children}
    </Link>
  );
}

function Card({ eyebrow, name, kpis, className = '', footer, children, report, reportable = true }: {
  eyebrow: string;
  name: string;
  /** The KPIs the card shows, for its line saying where the numbers come from. */
  kpis: string[];
  className?: string;
  footer?: React.ReactNode;
  children: React.ReactNode;
  /** The report this card opens when it is clicked, once there is something to report (`reportable`). */
  report?: ReportKind;
  reportable?: boolean;
}) {
  const { openReport } = useCardMode();
  const open = openReport && report && reportable ? () => openReport(report) : null;
  const { system } = useCalendarSystem();
  const origins = useContext(OriginsContext);
  const found = kpis.flatMap(k => origins?.get(k) ?? []);
  const origin = found.length ? originText(found[0].from, latestDay(found.map(o => o.updated)), system) : '';
  return (
    // Clicking anywhere on the card opens the report, except on a link or button inside it; the corner button is the same thing for the keyboard.
    <section
      aria-label={name}
      onClick={open ? e => !(e.target as HTMLElement).closest('a, button') && open() : undefined}
      className={`relative flex flex-col rounded-xl border border-slate-200 bg-white p-5 shadow-sm ${open ? 'cursor-pointer transition-shadow hover:border-teal-300 hover:shadow-md' : ''} ${className}`}
    >
      <div className="pr-11 text-[11.5px] font-extrabold uppercase tracking-wider text-slate-600">{eyebrow}</div>
      <h2 className="m-0 mb-3 mt-0.5 pr-11 text-[15px] font-extrabold text-ink">{name}</h2>
      {/* A column, so a message that fills the card and a link after it stack instead of the link spilling over what is below. */}
      <div className="flex flex-1 flex-col">{children}</div>
      {(footer || origin) && (
        <div className="mt-auto pt-3 text-xs text-slate-600">
          {footer}
          {origin && <div className={footer ? 'mt-2' : ''}>{origin}</div>}
        </div>
      )}
      {/* Last in the card (it sits in the corner by position), so the card's chart stays the first graphic in it. */}
      {open && (
        <button
          type="button"
          onClick={open}
          aria-label={`Open the report for ${name}`}
          className="absolute right-2 top-2 flex h-11 w-11 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-teal-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
        >
          <svg viewBox="0 0 24 24" width={18} height={18} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
          </svg>
        </button>
      )}
    </section>
  );
}

function LegendRow({ color, label, value, bordered = false }: { color: string; label: string; value: string; bordered?: boolean }) {
  return (
    <div className="flex items-center gap-2 text-[13px] text-slate-700">
      <i className={`block h-3 w-3 shrink-0 rounded-[3px] ${bordered ? 'border border-slate-400' : ''}`} style={{ background: color }} />
      <span className="flex-1">{label}</span>
      <b className="tabular-nums text-ink">{value}</b>
    </div>
  );
}

function Stat({ big, label }: { big: string; label: string }) {
  return (
    <div>
      <div className="text-[30px] font-extrabold leading-[1.1] tabular-nums text-ink">{big}</div>
      <div className="mt-0.5 text-[12.5px] font-bold text-ink">{label}</div>
    </div>
  );
}

/** One line saying how a number moved since last month: a small arrow for the direction and the words that carry the same
 * meaning. The arrow is only for the eye, and neither it nor its colour says whether the change is good: that depends on
 * the KPI. Every card works its two numbers out from its own data (see lib/compareKpi.ts). */
function Compare({ change, label }: { change: Change; label?: string }) {
  return (
    <div className="flex items-center gap-1.5">
      {change.dir !== 'none' && (
        <svg aria-hidden="true" viewBox="0 0 24 24" width={10} height={10} fill="currentColor" className="shrink-0 text-slate-500">
          {change.dir === 'up' ? <path d="M12 5 21 19H3z" /> : change.dir === 'down' ? <path d="M12 19 3 5h18z" /> : <path d="M4 8h16v3H4zM4 14h16v3H4z" />}
        </svg>
      )}
      <span>
        {label ? (
          <>
            <b className="font-bold text-slate-700">{label}:</b> {lowerFirst(change.text)}
          </>
        ) : (
          change.text
        )}
      </span>
    </div>
  );
}

function Message({ title, text }: { title: string; text?: string }) {
  return (
    <div className="flex min-h-[120px] flex-1 flex-col items-center justify-center gap-1 py-4 text-center">
      <div className="text-sm font-bold text-slate-700">{title}</div>
      {text && <div className="text-xs text-slate-600">{text}</div>}
    </div>
  );
}

/** A KPI the company added itself: the number typed in for this person for the month, as it was typed in, with a plain
 * comparison against last month's. There is nothing to chart: it is one number, so it is shown as one. Without a number
 * the card says so and offers to type it in. */
export function OwnKpiCard({ eyebrow, name, kpiId, data, monthName, previousName, notStarted, typeInHref, className = '' }: {
  eyebrow: string;
  name: string;
  /** "own:<id>", to find its target. */
  kpiId?: string;
  data: { loading: boolean; current: number | null; previous: number | null; error: string };
  /** The month on screen without its year ("November", "Mangsir"). */
  monthName: string;
  previousName: string;
  notStarted: boolean;
  /** Where "Type in the numbers" goes: the Your own KPIs section, on this KPI. Not for the employee's own page. */
  typeInHref?: string;
  className?: string;
}) {
  const mode = useCardMode();
  let body: React.ReactNode;
  // Nothing typed in yet (or a month that has not begun): a dash where the number goes, not a sentence.
  if (!data.loading && !data.error && (notStarted || data.current == null)) {
    body = (
      <div title={mode.mine || notStarted ? undefined : `Nothing typed in for ${monthName}. Type in this person's number for the month.`} className="flex items-baseline gap-3">
        <div aria-label={notStarted ? 'This month has not started' : `Nothing typed in for ${mode.mine ? 'you in ' : ''}${monthName}`} className="text-[34px] font-extrabold leading-[1.1] tabular-nums text-slate-300">
          –
        </div>
        <div className="text-[12.5px] text-slate-600">for {monthName}</div>
      </div>
    );
  } else if (data.loading) body = <Message title="Loading…" />;
  else if (data.error) body = <Message title={UNREAD.title} text={UNREAD.text} />;
  else if (data.current != null) {
    body = (
      <div className="flex items-baseline gap-3">
        <div className="text-[34px] font-extrabold leading-[1.1] tabular-nums text-ink">{numberText(data.current)}</div>
        <div className="text-[12.5px] text-slate-600">typed in for {monthName}</div>
      </div>
    );
  }
  const footer =
    !notStarted && !data.loading && !data.error && data.current != null && data.previous != null ? (
      <Compare change={compare(data.current, data.previous, { name: previousName, unit: 'number' })} />
    ) : null;
  return (
    <Card eyebrow={eyebrow} name={name} kpis={kpiId ? [kpiId] : []} className={className} footer={footer}>
      {body}
      {kpiId && <TargetLine kpi={kpiId} value={data.current} unknown={data.loading || !!data.error || notStarted} />}
      {!notStarted && typeInHref && !mode.mine && (
        <CardLink href={typeInHref} plus>
          Type in the numbers
        </CardLink>
      )}
    </Card>
  );
}

/** A KPI worked out from a KPI data form (see kpi_form_values() in the database): the month's figure, what it was worked
 * out from, and last month's. Only a role that has it shows it. With nothing typed in for the month it shows a dash. */
export function FormKpiCard({ kpi, data, monthName, previousName, thisMonthSoFar, notStarted, className = '' }: {
  kpi: string;
  data: FormValues;
  monthName: string;
  previousName: string;
  thisMonthSoFar: boolean;
  notStarted: boolean;
  className?: string;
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
  else if (value == null || !now) {
    body = (
      <div title={mode.mine || notStarted ? undefined : `Nothing to work this out from in ${monthName}. Type it in under KPI data.`} className="flex items-baseline gap-3">
        <div aria-label={notStarted ? 'This month has not started' : `No figure ${mode.mine ? 'for you ' : ''}in ${monthName}`} className="text-[34px] font-extrabold leading-[1.1] tabular-nums text-slate-300">
          –
        </div>
        <div className="text-[12.5px] text-slate-600">for {monthName}</div>
      </div>
    );
  } else {
    const figure = formFigure(kpi, value);
    const detail = formDetail(kpi, now);
    body = (
      <>
        <div className="flex items-baseline gap-2">
          <div className="text-[34px] font-extrabold leading-[1.1] tabular-nums text-ink">{figure.big}</div>
          {figure.unit && <div className="text-[15px] font-semibold text-slate-600">{figure.unit}</div>}
        </div>
        {detail && <div className="mt-1 text-[12.5px] text-slate-600">{detail}</div>}
      </>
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
    <Card eyebrow={words.t(formKpiGroup(kpi))} name={name} kpis={[kpi]} className={className} footer={footer}>
      {body}
      <TargetLine kpi={kpi} value={value} unknown={data.loading || !!data.error || notStarted} running={thisMonthSoFar && isRunning(kpi)} />
    </Card>
  );
}

/** What a ring card draws when there is nothing to show yet: the ring itself, empty, with dashes for the numbers. `hint` is what an admin can do about it, shown on hover. */
function EmptyRingBody({ aria, small, rows, hint }: { aria: string; small?: string; rows: { color: string; label: string; bordered?: boolean }[]; hint?: string }) {
  return (
    <div title={hint}>
      <div className="flex justify-center">
        <Ring pct={0} size={156} stroke={16} aria={aria} big="–" small={small} />
      </div>
      <div className="mt-3.5 flex flex-col gap-2">
        {rows.map(r => (
          <LegendRow key={r.label} color={r.color} bordered={r.bordered} label={r.label} value="–" />
        ))}
      </div>
    </div>
  );
}

/** A bar for each rating from 5 stars to 1, with how many gave it. All empty when no form has a rating yet. */
function StarRows({ counts }: { counts: number[] }) {
  const top = Math.max(...counts, 1);
  return (
    <div role="img" aria-label={`Ratings: ${[5, 4, 3, 2, 1].map(n => `${n} ${n === 1 ? 'star' : 'stars'} ${counts[n - 1]}`).join(', ')}`} className="mt-3.5 flex flex-col gap-2">
      {[5, 4, 3, 2, 1].map(n => (
        <div key={n} className="flex items-center gap-2.5">
          <span className="w-[52px] whitespace-nowrap text-[12.5px] text-slate-700">
            {n} {n === 1 ? 'star' : 'stars'}
          </span>
          <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-slate-200">
            <div className="h-full rounded-full" style={{ width: `${(counts[n - 1] / top) * 100}%`, background: KPI_COLORS.accent }} />
          </div>
          <span className="w-[22px] text-right text-[12.5px] font-extrabold tabular-nums text-ink">{counts[n - 1]}</span>
        </div>
      ))}
    </div>
  );
}

/** Attendance and punctuality: the month's working days as a pie of on time / late / absent, with the one figure
 * (present and on time, out of the working days) beside it. The one KPI that is real so far; the others below wait for their input. */
export function AttendanceCard({ eyebrow, name, current, previous, previousName, loading, notStarted, className = '' }: {
  /** The group's name and the KPI's name, as this company set them (see visibleGroups). */
  eyebrow: string;
  name: string;
  current: AttendanceKpi | null;
  previous: AttendanceKpi | null;
  /** The month before, as it is written under the KPI ("October", "Kartik"). */
  previousName: string;
  loading: boolean;
  notStarted: boolean;
  className?: string;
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
      <div className="flex flex-wrap items-center gap-x-8 gap-y-5">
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
        <div className="flex min-w-[170px] flex-1 flex-col gap-2.5">
          <LegendRow color={KPI_COLORS.good} label="On time" value={dayCount(onTime)} />
          <LegendRow color={KPI_COLORS.warn} label="Late" value={dayCount(current.lateDays)} />
          <LegendRow color={KPI_COLORS.bad} label="Absent" value={dayCount(absent)} />
        </div>
        <Stat big={both == null ? '–' : `${both}%`} label="present and on time" />
      </div>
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
    <Card eyebrow={eyebrow} name={name} className={className} kpis={['attendance']} footer={footer} report="attendance" reportable={!loading && !notStarted && !!current?.tracked}>
      {body}
      <TargetLine kpi="attendance" value={both} unknown={loading || !current || !current.tracked || notStarted} />
    </Card>
  );
}

/** Services performed: the treatments in the Service log in the month, and bars of how many in each week. The
 * week that is still going is a pale bar. Under it, the whole of last month. With no task in the month it shows a dash. */
export function ServicesCard({ eyebrow, name, data, bars, monthName, previousName, thisMonthSoFar, notStarted, className = '' }: {
  eyebrow: string;
  name: string;
  data: PersonServices;
  bars: WeekBar[];
  /** The month on screen without its year ("November", "Mangsir"). */
  monthName: string;
  previousName: string;
  /** The month on screen is the one going on now. */
  thisMonthSoFar: boolean;
  notStarted: boolean;
  className?: string;
}) {
  const mode = useCardMode();
  const total = data.dates.length;
  const partial = bars.some(b => b.partial);
  const hint = mode.mine || notStarted ? undefined : 'No services logged this month. Add them in the Service log, under KPI data, to fill this in.';
  let body: React.ReactNode;
  if (!data.loading && !data.error && (notStarted || !data.monthHasData)) {
    // Nothing to show yet: the chart is drawn all the same, 0 and an empty bar for each week.
    body = (
      <div title={hint}>
        <div className="-mt-1 mb-1 flex items-baseline gap-3">
          {/* A dash, not a 0: with no task in the month there is nothing to count. */}
          <div className="text-[34px] font-extrabold leading-[1.1] tabular-nums text-slate-300">–</div>
          <div className="text-[12.5px] text-slate-600">services in {monthName}</div>
        </div>
        <Bars bars={bars} aria={notStarted ? `Services performed each week in ${monthName}: this month has not started` : `Services performed each week in ${monthName}: no services logged this month`} />
      </div>
    );
  } else if (data.loading) body = <Message title="Loading…" />;
  else if (data.error) body = <Message title={UNREAD.title} text={UNREAD.text} />;
  else {
    body = (
      <>
        <div className="-mt-1 mb-1 flex items-baseline gap-3">
          <div className="text-[34px] font-extrabold leading-[1.1] tabular-nums text-ink">{total}</div>
          <div className="text-[12.5px] text-slate-600">{thisMonthSoFar ? `${serviceWord(total)} this month so far` : `${serviceWord(total)} in ${monthName}`}</div>
        </div>
        <Bars
          bars={bars}
          aria={`Services performed each week in ${monthName}: ${bars.map(b => `${b.label} ${b.value}`).join(', ')}. Total ${total}.${partial ? ' The last bar is the week so far.' : ''}`}
        />
      </>
    );
  }
  const showPrevious = !notStarted && !data.loading && !data.error && data.monthHasData && data.previousTotal != null;
  const footer =
    (showPrevious && data.previousTotal != null) || (partial && total > 0) ? (
      <div className="flex flex-col gap-1">
        {showPrevious && data.previousTotal != null && <Compare change={compareServices(total, data.previousTotal, previousName, !thisMonthSoFar)} />}
        {partial && total > 0 && <div>The pale bar is the week so far.</div>}
      </div>
    ) : null;
  return (
    <Card eyebrow={eyebrow} name={name} className={className} kpis={['services']} footer={footer} report="services" reportable={!data.loading && !data.error && !notStarted && data.monthHasData}>
      {body}
      <TargetLine kpi="services" value={data.monthHasData ? total : null} unknown={data.loading || !!data.error || notStarted} running={thisMonthSoFar} />
    </Card>
  );
}

/** Rebooking rate: a ring of the share of this person's customers who booked again, with the two numbers beside it.
 * Under it, last month's rate. The empty states say what is missing (nothing logged, no customers). */
export function RebookingCard({ eyebrow, name, data, monthName, previousName, notStarted, className = '' }: {
  eyebrow: string;
  name: string;
  data: PersonRebooking;
  /** The month on screen without its year ("November", "Mangsir"). */
  monthName: string;
  previousName: string;
  notStarted: boolean;
  className?: string;
}) {
  const mode = useCardMode();
  const { words } = useKpiSettings();
  const cur = data.current;
  const hint =
    mode.mine || notStarted
      ? undefined
      : data.reason === 'none'
        ? 'Nothing logged for this month. Add visits in the Service log, under KPI data, to fill this in.'
        : words.t(`No customers served in ${monthName}`);
  let body: React.ReactNode;
  if (!data.loading && !data.error && (notStarted || !cur)) {
    body = (
      <EmptyRingBody
        hint={hint}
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
      <>
        <div className="flex justify-center">
          <Ring pct={pct} size={156} stroke={16} aria={`${pct} percent: ${cur.back} of ${cur.served} ${cur.served === 1 ? words.one : words.many} booked again`} big={`${pct}%`} small="booked again" />
        </div>
        <div className="mt-3.5 flex flex-col gap-2">
          <LegendRow color={KPI_COLORS.accent} label="Booked again" value={String(cur.back)} />
          <LegendRow color={KPI_COLORS.track} bordered label="Not yet" value={String(cur.open)} />
          <LegendRow color={KPI_COLORS.track} bordered label="Did not come back" value={String(cur.served - cur.back - cur.open)} />
        </div>
      </>
    );
  }
  const previousPct = data.previous ? rebookingPct(data.previous) : null;
  const currentPct = cur ? rebookingPct(cur) : null;
  // Customers who have not come back but still have days left: the rate can still rise.
  const provisional = !notStarted && !data.loading && !data.error && (cur?.open ?? 0) > 0;
  const compareLine =
    !notStarted && !data.loading && !data.error && !data.reason && currentPct != null && previousPct != null ? (
      <Compare change={compare(currentPct, previousPct, { name: previousName, unit: 'points', shown: `${previousPct}%` })} />
    ) : null;
  const footer =
    provisional || compareLine ? (
      <div className="flex flex-col gap-1">
        {provisional && cur && <div>Provisional: {cur.open} can still come back</div>}
        {compareLine}
      </div>
    ) : null;
  return (
    <Card eyebrow={eyebrow} name={name} className={className} kpis={['rebooking']} footer={footer} report="rebooking" reportable={!data.loading && !data.error && !notStarted && !!cur}>
      {body}
      <TargetLine kpi="rebooking" value={currentPct} unknown={data.loading || !!data.error || notStarted} running={provisional} />
    </Card>
  );
}

/** Hour utilisation per day: a ring of the time this person spent with customers (each treatment in the Service log, start to end) out of
 * their working day (the working days so far times the hours in a working day), with the two numbers beside it. Under it, last month. */
export function UtilisationCard({ eyebrow, name, data, current, previous, monthName, previousName, notStarted, className = '' }: {
  eyebrow: string;
  name: string;
  data: PersonServices;
  /** Time with customers out of the working day, for the month on screen and the one before (utilisationOf in lib/serviceLog). */
  current: Utilisation | null;
  previous: Utilisation | null;
  monthName: string;
  previousName: string;
  notStarted: boolean;
  className?: string;
}) {
  const mode = useCardMode();
  const pct = utilisationPct(current);
  const prevPct = utilisationPct(previous);
  const hint = mode.mine || notStarted ? undefined : data.monthHasData ? `No working days to set it against in ${monthName} yet` : 'No services logged this month. Add them in the Service log, under KPI data, to fill this in.';
  let body: React.ReactNode;
  if (!data.loading && !data.error && (notStarted || pct == null || !current)) {
    body = (
      <EmptyRingBody
        hint={hint}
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
      <>
        <div className="flex justify-center">
          <Ring
            pct={Math.min(pct, 100)}
            size={156}
            stroke={16}
            aria={`${pct} percent: ${hoursText(current.minutes)} with customers out of ${hoursText(current.available)}`}
            big={`${pct}%`}
            small={`${hoursText(current.minutes)} of ${hoursText(current.available)}`}
          />
        </div>
        <div className="mt-3.5 flex flex-col gap-2">
          <LegendRow color={KPI_COLORS.accent} label="With customers" value={hoursText(current.minutes)} />
          <LegendRow color={KPI_COLORS.track} bordered label="Free" value={hoursText(Math.max(current.available - current.minutes, 0))} />
        </div>
      </>
    );
  }
  const footer =
    !notStarted && !data.loading && !data.error && pct != null && prevPct != null ? (
      <Compare change={compare(pct, prevPct, { name: previousName, unit: 'points', shown: `${prevPct}%` })} />
    ) : null;
  return (
    <Card eyebrow={eyebrow} name={name} className={className} kpis={['utilisation']} footer={footer} report="utilisation" reportable={!data.loading && !data.error && !notStarted && pct != null}>
      {body}
      <TargetLine kpi="utilisation" value={pct} unknown={data.loading || !!data.error || notStarted} />
    </Card>
  );
}

/** Customer feedback: the average rating out of 5 with how many forms it comes from, and a bar for each rating. It shows
 * from the first form. Always offers to type in a form. */
export function FeedbackCard({ eyebrow, name, data, monthName, previousName, notStarted, typeInHref, className = '' }: {
  eyebrow: string;
  name: string;
  data: PersonFeedback;
  monthName: string;
  previousName: string;
  notStarted: boolean;
  /** Where "Type in a form" goes: this person's Customer feedback section. Not for the employee's own page. */
  typeInHref?: string;
  className?: string;
}) {
  const mode = useCardMode();
  const { words } = useKpiSettings();
  const state = feedbackState(data.current);
  const hint = mode.mine || notStarted ? undefined : !data.monthHasForms ? words.t('No forms typed in for this month. Type in the paper forms customers filled in, in the Customer feedback section.') : `No forms typed in for this employee in ${monthName}`;
  let body: React.ReactNode;
  if (!data.loading && !data.error && (notStarted || !data.monthHasForms || state.kind === 'none')) {
    body = (
      <div title={hint}>
        <div className="flex items-baseline gap-1.5">
          <div aria-label={notStarted ? 'This month has not started' : `No customer forms ${mode.mine ? 'for you ' : ''}in ${monthName}`} className="text-[34px] font-extrabold leading-[1.1] tabular-nums text-slate-300">
            –
          </div>
          <div className="text-[15px] font-semibold text-slate-600">/ 5</div>
        </div>
        <StarRows counts={[0, 0, 0, 0, 0]} />
      </div>
    );
  } else if (data.loading) body = <Message title="Loading…" />;
  else if (data.error) body = <Message title={UNREAD.title} text={UNREAD.text} />;
  else if (state.kind === 'ok') {
    const s = state.summary;
    body = (
      <>
        <div className="flex items-baseline gap-1.5">
          <div className="text-[34px] font-extrabold leading-[1.1] tabular-nums text-ink">{averageText(s.average)}</div>
          <div className="text-[15px] font-semibold text-slate-600">/ 5</div>
          <div className="ml-1.5 text-[12.5px] text-slate-600">
            from {s.count} {formWord(s.count)}
          </div>
        </div>
        <StarRows counts={s.byRating} />
      </>
    );
  }
  const previous = feedbackState(data.previous);
  const footer =
    !notStarted && !data.loading && state.kind === 'ok' && previous.kind === 'ok' ? (
      <Compare change={compare(state.summary.average, previous.summary.average, { name: previousName, unit: 'rating' })} />
    ) : null;
  return (
    <Card eyebrow={eyebrow} name={name} className={className} kpis={['feedback']} footer={footer} report="feedback" reportable={!data.loading && !data.error && !notStarted && state.kind === 'ok'}>
      {body}
      <TargetLine kpi="feedback" value={state.kind === 'ok' ? state.summary.average : null} unknown={data.loading || !!data.error || notStarted} />
      {typeInHref && !mode.mine && (
        <CardLink href={typeInHref} plus>
          Type in a form
        </CardLink>
      )}
      {mode.mine && mode.feedbackHref && <CardLink href={mode.feedbackHref}>See your forms</CardLink>}
    </Card>
  );
}

/** NPS: a donut of who would recommend (9 or 10), who is neutral (7 or 8) and who is not likely (0 to 6), with the score in the
 * middle (from -100 to +100). It shows from the first form. */
export function NpsCard({ eyebrow, name, data, monthName, previousName, notStarted, className = '' }: {
  eyebrow: string;
  name: string;
  data: PersonFeedback;
  monthName: string;
  previousName: string;
  notStarted: boolean;
  className?: string;
}) {
  const mode = useCardMode();
  const { words } = useKpiSettings();
  const state = npsState(data.nps);
  const hint =
    mode.mine || notStarted
      ? undefined
      : !data.monthHasNps
        ? data.monthHasForms
          ? words.t('No recommend numbers typed in for this month. Type in the paper forms customers filled in, in the Customer feedback section.')
          : words.t('No forms typed in for this month. Type in the paper forms customers filled in, in the Customer feedback section.')
        : `No recommend numbers for this employee in ${monthName}`;
  let body: React.ReactNode;
  if (!data.loading && !data.error && (notStarted || !data.monthHasNps || state.kind === 'none')) {
    body = (
      <div title={hint}>
        <div className="flex justify-center">
          <Pie size={156} hole={52} gap={3} aria={notStarted ? 'This month has not started: nothing to show yet' : `NPS: no recommend numbers ${mode.mine ? 'for you ' : ''}in ${monthName}`} slices={[]}>
            <text x={78} y={80} textAnchor="middle" fontSize={28} fontWeight={800} fill="#0f172a">
              –
            </text>
            <text x={78} y={98} textAnchor="middle" fontSize={12} fill="#475569">
              NPS
            </text>
          </Pie>
        </div>
        <div className="mt-3.5 flex flex-col gap-2">
          <LegendRow color={KPI_COLORS.good} label="Would recommend" value="–" />
          <LegendRow color={KPI_COLORS.warn} label="Neutral" value="–" />
          <LegendRow color={KPI_COLORS.bad} label="Not likely" value="–" />
        </div>
      </div>
    );
  } else if (data.loading) body = <Message title="Loading…" />;
  else if (data.error) body = <Message title={UNREAD.title} text={UNREAD.text} />;
  else if (state.kind === 'ok') {
    const s = state.summary;
    body = (
      <>
        <div className="flex justify-center">
          <Pie
            size={156}
            hole={52}
            gap={3}
            aria={`NPS ${scoreWords(s.score)}: ${s.promoters} would recommend, ${s.passives} neutral, ${s.detractors} not likely`}
            slices={[
              { value: s.promoters, color: KPI_COLORS.good },
              { value: s.passives, color: KPI_COLORS.warn },
              { value: s.detractors, color: KPI_COLORS.bad },
            ]}
          >
            <text x={78} y={80} textAnchor="middle" fontSize={28} fontWeight={800} fill="#0f172a">
              {scoreText(s.score)}
            </text>
            <text x={78} y={98} textAnchor="middle" fontSize={12} fill="#475569">
              NPS
            </text>
          </Pie>
        </div>
        <div className="mt-3.5 flex flex-col gap-2">
          <LegendRow color={KPI_COLORS.good} label="Would recommend" value={`${s.promoters} · ${sharePct(s.promoters, s.count)}%`} />
          <LegendRow color={KPI_COLORS.warn} label="Neutral" value={`${s.passives} · ${sharePct(s.passives, s.count)}%`} />
          <LegendRow color={KPI_COLORS.bad} label="Not likely" value={`${s.detractors} · ${sharePct(s.detractors, s.count)}%`} />
        </div>
      </>
    );
  }
  const previous = npsState(data.npsPrevious);
  const footer =
    !notStarted && !data.loading && state.kind === 'ok' && previous.kind === 'ok' ? (
      <Compare change={compare(state.summary.score, previous.summary.score, { name: previousName, unit: 'points', shown: scoreText(previous.summary.score) })} />
    ) : null;
  return (
    <Card eyebrow={eyebrow} name={name} className={className} kpis={['nps']} footer={footer} report="nps" reportable={!data.loading && !data.error && !notStarted && state.kind === 'ok'}>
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

/** The four colleague-feedback KPIs on one scale of 0 to 5: the average rating from peers, from the manager, from the C-level
 * executive and from training and compliance. A role shows from its first review. Under each, how many reviews it is and
 * last month's average. */
export function ColleagueCard({ group, settings, data, previousName, notStarted, className = '' }: {
  group: KpiGroup;
  settings: KpiSettings;
  data: PersonColleagues;
  previousName: string;
  notStarted: boolean;
  className?: string;
}) {
  const mode = useCardMode();
  const rows = COLLEAGUES.filter(c => isKpiOn(c.id, settings)).map(c => ({ id: c.id, label: settings.names[c.id] ?? c.label, relation: RELATION_OF_KPI[c.id as keyof typeof RELATION_OF_KPI] }));
  if (data.loading) {
    return (
      <Card eyebrow={group.title} name="Feedback from colleagues" kpis={rows.map(r => r.id)} className={className}>
        <Message title="Loading…" />
      </Card>
    );
  }
  const anyFeedback = rows.some(r => roleState(data.current?.[r.relation]).kind === 'ok');
  return (
    <Card eyebrow={group.title} name="Feedback from colleagues" kpis={rows.map(r => r.id)} className={className} report="colleagues" reportable={!data.error && !notStarted && anyFeedback}>
      <div className="flex flex-col">
        <div aria-hidden="true" className="hidden flex-wrap items-center gap-x-6 sm:flex">
          <div className="sm:w-[250px]" />
          <div className="relative h-[14px] min-w-[120px] flex-1">
            {[0, 1, 2, 3, 4, 5].map(n => (
              <span key={n} className="absolute -translate-x-1/2 text-[11px] text-slate-600" style={{ left: `${n * 20}%` }}>
                {n}
              </span>
            ))}
          </div>
          <div className="w-[74px]" />
        </div>
        {rows.map(({ id, label, relation }) => {
          const state = roleState(data.current?.[relation]);
          const last = roleState(data.previous?.[relation]);
          let meta: string;
          if (data.error) meta = UNREAD.title;
          else if (state.kind === 'none') meta = id === 'peers' && data.peersHidden ? PEERS_WAIT : '';
          else meta = `${state.given} ${reviewWord(state.given)}${last.kind === 'ok' ? ` · ${lowerFirst(compare(state.average, last.average, { name: previousName, unit: 'rating' }).text)}` : ''}`;
          return (
            <div key={id} className="flex flex-wrap items-center gap-x-6 gap-y-1 border-t border-slate-200 py-3">
              <div className="sm:w-[250px]">
                <div className="text-sm font-bold text-ink">{label}</div>
                {meta && <div className="mt-0.5 text-[12.5px] text-slate-600">{meta}</div>}
                <TargetLine compact kpi={id} value={state.kind === 'ok' ? state.average : null} unknown={!!data.error || notStarted} />
              </div>
              <div className="relative h-[18px] min-w-[120px] flex-1">
                {[0, 1, 2, 3, 4, 5].map(n => (
                  <i key={n} aria-hidden="true" className="absolute bottom-0 top-0 w-px bg-slate-200" style={{ left: `${n * 20}%` }} />
                ))}
                {state.kind === 'ok' && (
                  <div
                    role="img"
                    aria-label={`${label}: ${averageText(state.average)} out of 5 from ${state.given} ${reviewWord(state.given)}`}
                    className="absolute left-0 top-[3px] h-3 rounded-r-md"
                    style={{ width: `${(state.average / 5) * 100}%`, background: KPI_COLORS.accent }}
                  />
                )}
              </div>
              <div className="w-[74px] text-right text-2xl font-extrabold leading-none tabular-nums text-ink">
                {state.kind === 'ok' ? (
                  <>
                    {averageText(state.average)}
                    <span className="text-[13px] font-semibold text-slate-600"> / 5</span>
                  </>
                ) : (
                  // The line under the name already says why there is no number, so the dash is only for the eye.
                  <span aria-hidden="true" className="text-slate-400">
                    –
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>
      {mode.mine && mode.feedbackHref && <CardLink href={mode.feedbackHref}>See what colleagues said, and give feedback</CardLink>}
    </Card>
  );
}
