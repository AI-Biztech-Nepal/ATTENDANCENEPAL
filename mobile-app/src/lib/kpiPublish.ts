// Ported from admin-web/lib/kpiPublish.ts — keep the two in step (see mobile-app/README.md, "Shared logic").
// Monthly review, publish and lock (KPIs > Review and publish): the figures a month is published with, and how a month
// stands. A published figure is a copy, written out in words, so that nothing typed in or corrected later changes what
// people were shown. Plain code with no network, so it can be tested on its own (MONTHS_MIGRATION holds the rules).

import { attendanceFigure, type AttendanceKpi } from './kpi';
import { hoursText, utilisationOf, utilisationPct, type ServiceCount } from './serviceLog';
import { rebookingPct, type Rebooking } from './rebookingKpi';
import { averageText, formWord, type FeedbackSummary } from './feedbackKpi';
import { scoreText, type NpsSummary } from './npsKpi';
import { PEERS_WAIT, PEER_MINIMUM, RELATION_OF_KPI, isColleagueKpi, reviewWord, type Roles } from './colleagueKpi';
import { isOwnColumn, numberText, ownIdOf } from './ownKpi';
import { FORM_KPIS, formDetail, formFigure, formKpiGroup, isAtMost, isFormKpi, kindOf, mergeItems, rolesWithTitle, standing, targetText, type CatalogueKpi, type FormValue, type KpiPlan, type KpiRole, type PlanItem, type Standing } from './kpiRoles';
import { wordsFor, type KpiId, type KpiSettings } from './kpiSettings';

export const MONTHS_MIGRATION = '20261201200000_kpi_months.sql';
export const MONTH_COLUMNS = 'id, period_start, period_end, status, version, published_at, published_by_name, asked_at, asked_by_name, asked_reason';

export type KpiMonth = {
  id: string;
  period_start: string;
  period_end: string;
  status: 'published' | 'reopened';
  version: number;
  published_at: string;
  published_by_name: string | null;
  asked_at: string | null;
  asked_by_name: string | null;
  asked_reason: string | null;
};

/** One KPI of one person as published. */
export type Figure = {
  kpi: string;
  name: string;
  group: string;
  source: string;
  value: number | null;
  /** The figure as read: "92%", "No data", "Not tracked". */
  shown: string;
  /** What it was worked out from. */
  detail: string;
  /** "Target: at least 95%", or '' when the role had none. */
  target: string;
  standing: Standing | null;
  /** The day (AD) the data behind it was last entered or changed. '' with no figure; not in months published before it was kept. */
  updated?: string;
};

// ---------------------------------------------------------------------------
// How a month stands
// ---------------------------------------------------------------------------

export type MonthStanding = { kind: 'open' } | { kind: 'published' | 'reopened' | 'other'; month: KpiMonth };

/** How the month `start`..`end` stands among the company's months. 'other': published under the other calendar's month. */
export function monthStanding(months: KpiMonth[], start: string, end: string): MonthStanding {
  const exact = months.find(m => m.period_start === start && m.period_end === end);
  if (exact) return { kind: exact.status, month: exact };
  const over = months.find(m => m.period_start <= end && m.period_end >= start);
  return over ? { kind: 'other', month: over } : { kind: 'open' };
}

/** The published month a day falls in: an entry for it waits until that month is reopened. */
export const lockedMonth = (months: KpiMonth[], day: string) => months.find(m => m.status === 'published' && m.period_start <= day && m.period_end >= day) ?? null;

// ---------------------------------------------------------------------------
// The figures of a month
// ---------------------------------------------------------------------------

/** The person's roles by job title (else "Everyone else"), with the KPIs they had on the day, as one list. The same rule as
 * the database's kpi_targets_for(). */
export function roleOn(designation: string | null, roles: KpiRole[], plans: KpiPlan[], on: string): { name: string; items: PlanItem[] } {
  const titled = rolesWithTitle(roles, designation ?? '');
  const mine = (titled.length ? titled : roles.filter(r => r.is_default)).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const planOf = (id: string) => plans.filter(p => p.role_id === id && p.applies_from <= on).sort((a, b) => b.applies_from.localeCompare(a.applies_from))[0];
  return {
    name: mine.map(r => r.name).sort((a, b) => a.localeCompare(b)).join(', '),
    items: mergeItems(mine.map(r => planOf(r.id)?.items ?? [])),
  };
}

/** The KPIs a person's month lists: their role's (those the company still uses), else every one the company uses. The form
 * KPIs only come with a role. */
export function monthItems(items: PlanItem[], kpis: CatalogueKpi[]): PlanItem[] {
  if (!items.length) return kpis.filter(k => !isFormKpi(k.id)).map(k => ({ kpi: k.id, target: null }));
  const known = new Set(kpis.map(k => k.id));
  return items.filter(i => known.has(i.kpi) || isFormKpi(i.kpi));
}

/** One person's numbers for the month, as the KPI pages read them. */
export type PersonData = {
  attendance?: AttendanceKpi;
  /** The treatments in the Service log and the minutes with customers. */
  services?: ServiceCount;
  rebooking?: Rebooking;
  feedback?: FeedbackSummary;
  nps?: NpsSummary;
  colleagues?: Roles;
  /** The company's own KPIs, by their id. */
  own: Map<string, number>;
  /** The KPIs from the data forms. */
  forms: Map<string, FormValue>;
  /** For the other KPIs, the day their data was last entered or changed (lib/kpiUpdated). */
  updated?: Map<string, string>;
};

type Read = { value: number | null; shown: string; detail: string; /** A figure still growing: short of its target it is "in progress", not "below". */ running?: boolean; /** Held back (peers, under the minimum): no figure, and no standing against a target. */ hidden?: boolean };
const NONE: Read = { value: null, shown: 'No data', detail: '' };

function read(kpi: string, d: PersonData, settings: KpiSettings): Read {
  const words = wordsFor(settings.word);
  if (isOwnColumn(kpi)) {
    const v = d.own.get(ownIdOf(kpi));
    return v == null ? NONE : { value: v, shown: numberText(v), detail: 'Typed in' };
  }
  if (isFormKpi(kpi)) {
    const v = d.forms.get(kpi);
    if (!v || v.value == null) return NONE;
    const figure = formFigure(kpi, v.value);
    return { value: v.value, shown: [figure.big, figure.unit].filter(Boolean).join(' '), detail: formDetail(kpi, v) };
  }
  if (isColleagueKpi(kpi as KpiId)) {
    const r = d.colleagues?.[RELATION_OF_KPI[kpi as keyof typeof RELATION_OF_KPI]];
    if (kpi === 'peers' && r && r.given > 0 && r.given < PEER_MINIMUM) return { value: null, shown: PEERS_WAIT, detail: '', hidden: true };
    return !r || r.average == null || r.given === 0 ? NONE : { value: r.average, shown: `${averageText(r.average)} out of 5`, detail: `${r.given} ${reviewWord(r.given)}` };
  }
  switch (kpi as KpiId) {
    case 'attendance': {
      const a = d.attendance;
      if (a && !a.tracked) return { value: null, shown: 'Not tracked', detail: 'Excused from attendance' };
      if (!a || a.expectedDays === 0) return NONE;
      // Present and on time, out of the working days: what a target is set on.
      const both = attendanceFigure(a) as number;
      return { value: both, shown: `${both}%`, detail: `Present and on time on ${a.presentDays - a.lateDays} of ${a.expectedDays} working days` };
    }
    case 'services':
      return d.services ? { value: d.services.services, shown: String(d.services.services), detail: `${hoursText(d.services.minutes)} with customers` } : NONE;
    case 'utilisation': {
      // Time with customers out of the working days so far (those attendance counts) times the hours in a working day.
      const u = utilisationOf(d.services, d.attendance?.tracked ? d.attendance.expectedDays : 0, settings.hoursPerDay);
      const pct = utilisationPct(u);
      return u == null || pct == null ? NONE : { value: pct, shown: `${pct}%`, detail: `${hoursText(u.minutes)} with customers out of ${hoursText(u.available)}` };
    }
    case 'rebooking': {
      const pct = d.rebooking ? rebookingPct(d.rebooking) : null;
      const provisional = (d.rebooking?.open ?? 0) > 0;
      return pct == null ? NONE : { value: pct, shown: `${pct}%`, detail: `${d.rebooking!.back} of ${d.rebooking!.served} ${d.rebooking!.served === 1 ? words.one : words.many} booked again${provisional ? ' · provisional' : ''}`, running: provisional };
    }
    case 'feedback': {
      const f = d.feedback;
      return f ? { value: f.average, shown: `${averageText(f.average)} out of 5`, detail: `From ${f.count} ${formWord(f.count)}` } : NONE;
    }
    case 'nps':
      return d.nps ? { value: d.nps.score, shown: scoreText(d.nps.score), detail: `From ${d.nps.count} ${formWord(d.nps.count)}` } : NONE;
    default:
      return NONE;
  }
}

/** The figures a person's month is published with: each KPI's number in words, its target, and how it stands. */
export function buildFigures(items: PlanItem[], kpis: CatalogueKpi[], data: PersonData, settings: KpiSettings): Figure[] {
  const byId = new Map(kpis.map(k => [k.id, k]));
  return items.map(item => {
    const kpi = byId.get(item.kpi);
    const { running, hidden, ...now } = read(item.kpi, data, settings);
    return {
      kpi: item.kpi,
      name: kpi?.name ?? (FORM_KPIS[item.kpi]?.name || data.forms.get(item.kpi)?.label || 'Checklist'),
      group: kpi?.group ?? formKpiGroup(item.kpi),
      source: kpi?.from ?? '',
      ...now,
      updated: now.value == null ? '' : ((isFormKpi(item.kpi) ? data.forms.get(item.kpi)?.updated : data.updated?.get(item.kpi)) ?? ''),
      target: item.target == null ? '' : targetText(kindOf(item.kpi), item.target, isAtMost(item)),
      standing: item.target == null || now.shown === 'Not tracked' || hidden ? null : standing(now.value, item.target, isAtMost(item), !!running),
    };
  });
}
