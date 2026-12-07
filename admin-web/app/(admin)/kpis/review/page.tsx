'use client';

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { usePageTitle } from '@/lib/pageTitle';
import { useCalendarSystem } from '@/lib/calendarSystem';
import { buildMonth, formatAdDate, formatDateTime, monthDateRange, stepAnchor, todayAnchor } from '@/lib/calendar';
import { otherCalendarSpan, parseMonthParam } from '@/lib/kpi';
import { nepalTodayIso } from '@/lib/shift';
import { isMissingTable, loadProblem } from '@/lib/kpiLoad';
import { FORM_IDS } from '@/lib/kpiForms';
import { SOURCES } from '@/lib/kpiSources';
import { MONTHS_MIGRATION, monthStanding, roleOn, type Figure, type KpiMonth } from '@/lib/kpiPublish';
import { askFor, useKpiMonths, usePublishAsks, type PublishAsk } from '@/lib/useKpiMonths';
import { useMonthReview } from '@/lib/useMonthReview';
import { useFormSetup } from '@/lib/useFormSetup';
import { useIsAdmin } from '@/lib/useKpiRoles';
import { useConfirm } from '@/components/ConfirmDialog';
import LoadProblems from '@/components/kpi/LoadProblems';
import MonthStepper from '@/components/kpi/MonthStepper';
import { STANDING_STYLE } from '@/components/kpi/EmployeeKpiCards';
import { STANDING_TEXT, type KpiPlan, type KpiRole } from '@/lib/kpiRoles';
import { ENTRY_TH, FormMessages } from '@/components/kpi/EntryParts';

const CARD = 'min-w-0 rounded-xl border border-slate-200 bg-white shadow-sm';
const PRIMARY = 'min-h-[44px] rounded-[10px] bg-teal-700 px-6 text-sm font-extrabold text-white hover:bg-teal-800 disabled:opacity-60';
const OUTLINE = 'min-h-[44px] rounded-[10px] border border-teal-700 bg-white px-[18px] text-sm font-extrabold text-teal-700 hover:bg-teal-50 disabled:opacity-60';
const LINK = 'font-extrabold text-teal-700 underline';
const ASKS_MIGRATION = '20261207240000_own_revenue_reviews_publish_ask.sql';

type Row = { id: string; name: string; role: string; figures: Figure[] };

// KPIs > Review and publish: one month's figures for everyone, what is still missing, and publishing it, which locks it.
// A published month is reopened by an admin (HR asks, with a reason), corrected and published again. Admin and HR.
export default function ReviewPage() {
  // useSearchParams needs a Suspense boundary, like the other pages that read the address.
  return (
    <Suspense fallback={null}>
      <Review />
    </Suspense>
  );
}

function Review() {
  usePageTitle('Review and publish');
  const params = useSearchParams();
  const { system } = useCalendarSystem();
  // Without a month in the address it opens on last month: the one there is to publish.
  const [anchor, setAnchor] = useState(() => parseMonthParam(params.get('date')) ?? stepAnchor(system, todayAnchor(), -1));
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
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href={`/kpis?date=${start}`} className="inline-flex min-h-[44px] items-center text-sm font-extrabold text-teal-700 hover:text-teal-800">
          ‹ KPIs
        </Link>
        <MonthStepper label={label} subtitle={otherSpan} onPrevious={() => setAnchor(a => stepAnchor(system, a, -1))} onNext={() => setAnchor(a => stepAnchor(system, a, 1))} />
      </div>
      {!months.loaded ? (
        <p className="m-0 text-sm text-slate-600">Loading…</p>
      ) : months.error ? (
        <p role="alert" className="m-0 rounded-xl border border-critical/30 bg-critical-bg px-4 py-3 text-sm font-semibold text-critical-text">
          {months.error}
        </p>
      ) : (
        // A new month starts afresh: no half-typed reason or old message carries over.
        <ReviewMonth key={`${start}|${end}`} start={start} end={end} label={label} standing={standing} ask={askFor(asks.asks, start, end)} reload={reload} />
      )}
    </div>
  );
}

function ReviewMonth({ start, end, label, standing, ask, reload }: {
  start: string;
  end: string;
  label: string;
  standing: ReturnType<typeof monthStanding>;
  ask: PublishAsk | undefined;
  reload: () => void;
}) {
  const { system } = useCalendarSystem();
  const confirm = useConfirm();
  const isAdmin = useIsAdmin();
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
  const rows: Row[] = published
    ? frozen.rows
    : review.rows.map(r => ({ id: r.employee.id, name: r.employee.name, role: r.role, figures: r.figures }));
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
    if (!(await confirm(`Employees will see their figures, and the month is locked: a correction needs it reopened.${missing}`, { title: `Publish ${label}?`, confirmLabel: 'Publish', cancelLabel: 'Not yet' }))) return;
    await run(() => supabase.rpc('publish_kpi_month', { p_start: start, p_end: end, p_figures: rows.map(r => ({ employee_id: r.id, figures: r.figures })) }), `Published ${label}. Employees can see it now.`);
  }

  function reopen(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !month) return;
    if (!reason.trim()) {
      setError(isAdmin ? 'Say why the month is reopened.' : 'Say why the month should be reopened.');
      return;
    }
    run(() => supabase.rpc('reopen_kpi_month', { p_month: month.id, p_reason: reason }), isAdmin ? `Reopened ${label}.` : 'Sent to the admin.');
  }

  return (
    <>
      <section aria-label="Status" className={`${CARD} flex flex-col gap-3.5 p-5`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="m-0 text-lg font-extrabold text-ink">
              {standing.kind === 'published' ? 'Published' : standing.kind === 'reopened' ? 'Reopened for correction' : standing.kind === 'other' ? 'Published under the other calendar' : 'Not published'}
            </h2>
            <p className="m-0 mt-1 text-[13px] text-slate-600">
              {standing.kind === 'published'
                ? `${formatDateTime(standing.month.published_at, system)}${standing.month.published_by_name ? ` by ${standing.month.published_by_name}` : ''}${standing.month.version > 1 ? ` · published ${standing.month.version} times` : ''}`
                : standing.kind === 'reopened'
                  ? 'Employees see it again once it is published.'
                  : standing.kind === 'other'
                    ? `${day(standing.month.period_start)} to ${day(standing.month.period_end)} is published. Switch the calendar to open it.`
                    : !over
                      ? `This month is still running. It can be published after ${day(end)}.`
                      : 'Employees do not see it until it is published.'}
            </p>
          </div>
          {(standing.kind === 'open' || standing.kind === 'reopened') && over && (isAdmin ? (
            <button type="button" onClick={publish} disabled={busy || loading || review.problems.length > 0 || rows.length === 0} className={PRIMARY}>
              {busy ? 'Publishing…' : standing.kind === 'reopened' ? 'Publish again' : `Publish ${label}`}
            </button>
          ) : ask ? null : (
            // 20261207220000: the database publishes only from an Admin; HR asks them (20261207240000).
            <button type="button" disabled={busy} onClick={() => run(() => supabase.rpc('ask_publish_kpi_month', { p_start: start, p_end: end }), 'Sent to the Admin.', ASKS_MIGRATION)} className={PRIMARY}>
              {busy ? 'Sending…' : 'Ask the Admin to publish'}
            </button>
          ))}
          {published && month && !month.asked_at && !asking && (
            <button type="button" onClick={() => setAsking(true)} className={OUTLINE}>
              {isAdmin ? 'Reopen' : 'Ask to reopen'}
            </button>
          )}
        </div>

        {(standing.kind === 'open' || standing.kind === 'reopened') && ask && (
          <p className="m-0 rounded-lg bg-warning-bg px-4 py-3 text-sm font-semibold text-warning-text">
            {ask.asked_by_name ?? 'HR'} asked {isAdmin ? 'you' : 'the Admin'} to publish it, {formatDateTime(ask.asked_at, system)}.
          </p>
        )}

        {published && month?.asked_at && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-warning-bg px-4 py-3">
            <p className="m-0 text-sm font-semibold text-warning-text">
              {month.asked_by_name ?? 'HR'} asked to reopen it: {month.asked_reason}
            </p>
            {isAdmin && (
              <div className="flex gap-2.5">
                <button type="button" disabled={busy} onClick={() => run(() => supabase.rpc('reopen_kpi_month', { p_month: month.id, p_reason: '' }), `Reopened ${label}.`)} className={PRIMARY}>
                  Approve and reopen
                </button>
                <button type="button" disabled={busy} onClick={() => run(() => supabase.rpc('refuse_kpi_reopen', { p_month: month.id }), 'Refused. The month stays published.')} className={OUTLINE}>
                  Refuse
                </button>
              </div>
            )}
          </div>
        )}

        {published && asking && !month?.asked_at && (
          <form noValidate onSubmit={reopen} aria-label="Reopen the month" className="flex flex-col gap-3">
            <label className="flex flex-col gap-1.5 text-[13px] font-extrabold text-ink">
              What needs correcting?
              <textarea
                value={reason}
                onChange={e => {
                  setReason(e.target.value);
                  setError('');
                }}
                maxLength={500}
                rows={2}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
              />
            </label>
            <div className="flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setAsking(false);
                  setError('');
                }}
                className="min-h-[44px] px-2 text-sm font-bold text-slate-600 hover:text-ink"
              >
                Cancel
              </button>
              <button type="submit" disabled={busy} className={PRIMARY}>
                {isAdmin ? 'Reopen the month' : 'Send to the admin'}
              </button>
            </div>
          </form>
        )}
        <FormMessages error={error} notice={notice} />
      </section>

      <LoadProblems problems={published ? (frozen.error ? [frozen.error] : []) : review.problems} />

      {!published && standing.kind !== 'other' && <Checks start={start} end={end} rows={rows} loading={loading} />}
      {published && month && <Waiting month={month} start={start} />}

      <section aria-labelledby="review-figures" className={`${CARD} overflow-hidden`}>
        <h2 id="review-figures" className="m-0 px-5 py-4 text-lg font-extrabold text-ink">
          {published ? 'Published figures' : 'Figures so far'}
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] border-collapse text-left">
            <thead>
              <tr className="border-y border-slate-200 bg-slate-50">
                <th scope="col" className={ENTRY_TH}>Employee</th>
                <th scope="col" className={ENTRY_TH}>Role</th>
                <th scope="col" className={ENTRY_TH}>Figures</th>
              </tr>
            </thead>
            <tbody>
              {loading || rows.length === 0 ? (
                <tr>
                  <td colSpan={3} className="px-5 py-10 text-center text-sm text-slate-600">
                    {loading ? 'Working out the figures…' : 'No one to show for this month.'}
                  </td>
                </tr>
              ) : (
                rows.map(r => (
                  <tr key={r.id} className="border-b border-slate-100 align-top text-[13px] text-slate-700 last:border-0">
                    <th scope="row" className="py-3 pl-5 pr-3">
                      <Link href={`/kpis/${r.id}?date=${start}`} className="inline-flex min-h-[32px] items-center text-sm font-extrabold text-ink hover:text-teal-700 hover:underline">
                        {r.name}
                      </Link>
                    </th>
                    <td className="px-3 py-3">{r.role || '—'}</td>
                    <td className="px-3 py-3">
                      <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
                        {r.figures.map(f => (
                          <li key={f.kpi} title={[f.detail, f.target].filter(Boolean).join(' · ') || undefined} className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 ${f.shown === 'No data' ? 'border-warning-text/30 bg-warning-bg' : 'border-slate-200 bg-white'}`}>
                            <span>
                              {f.name}: <b className="text-ink">{f.shown}</b>
                            </span>
                            {f.standing && f.standing !== 'nodata' && <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-extrabold ${STANDING_STYLE[f.standing]}`}>{STANDING_TEXT[f.standing]}</span>}
                          </li>
                        ))}
                        {r.figures.length === 0 && <li className="text-slate-600">No KPIs</li>}
                      </ul>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {month && standing.kind !== 'other' && <History month={month} />}
    </>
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
function Checks({ start, end, rows, loading }: { start: string; end: string; rows: Row[]; loading: boolean }) {
  const { setup } = useFormSetup();
  const [found, setFound] = useState<{ empty: string[]; corrections: number } | null>(null);
  const on = FORM_IDS.filter(id => setup?.forms[id].on);
  const key = on.join(',');

  useEffect(() => {
    let live = true;
    (async () => {
      const count = (table: string, day: string) => supabase.from(table).select('id', { count: 'exact', head: true }).gte(day, start).lte(day, end);
      const [corrections, ...forms] = await Promise.all([
        count('attendance_correction_requests', 'work_date').eq('status', 'pending'),
        ...(key ? key.split(',') : []).map(async id => {
          const source = SOURCES[id as keyof typeof SOURCES];
          const res = await count(source.table, source.day);
          // A table that is not there is reported on the KPI data page, not here.
          return !res.error && res.count === 0 ? id : '';
        }),
      ]);
      if (live) setFound({ empty: forms.filter(Boolean), corrections: corrections.count ?? 0 });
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
    <section aria-labelledby="review-checks" className={`${CARD} p-5`}>
      <h2 id="review-checks" className="m-0 mb-2 text-lg font-extrabold text-ink">
        Before publishing
      </h2>
      {!found || loading ? (
        <p className="m-0 text-sm text-slate-600">Checking…</p>
      ) : clear ? (
        <p className="m-0 text-sm font-semibold text-emerald-800">Nothing is missing.</p>
      ) : (
        <ul className="m-0 flex list-disc flex-col gap-1.5 pl-5 text-sm text-slate-700">
          {found.corrections > 0 && (
            <li>
              {found.corrections} attendance {found.corrections === 1 ? 'correction is' : 'corrections are'} waiting.{' '}
              <Link href="/corrections" className={LINK}>
                Corrections
              </Link>
            </li>
          )}
          {found.empty.map(id => {
            const source = SOURCES[id as keyof typeof SOURCES];
            return (
              <li key={id}>
                {setup?.forms[id as keyof typeof SOURCES].name}: nothing typed in for this month.{' '}
                <Link href={`${source.page}?date=${start}`} className={LINK}>
                  Open
                </Link>
              </li>
            );
          })}
          {gaps.length > 0 && (
            <li>
              {gaps.length} {gaps.length === 1 ? 'person has' : 'people have'} a KPI with no data: {gaps.slice(0, 6).map(g => g.name).join(', ')}
              {gaps.length > 6 ? ` and ${gaps.length - 6} more` : ''}.
            </li>
          )}
          {provisional.length > 0 && (
            <li>
              Rebooking is provisional for {provisional.length} {provisional.length === 1 ? 'person' : 'people'}: customers can still come back within 60 days.
            </li>
          )}
        </ul>
      )}
    </section>
  );
}

/** What was typed in or changed after publishing: it counts once the month is reopened and published again. */
function Waiting({ month, start }: { month: KpiMonth; start: string }) {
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
    <section aria-labelledby="review-waiting" className={`${CARD} p-5`}>
      <h2 id="review-waiting" className="m-0 mb-2 text-lg font-extrabold text-ink">
        Waiting since publishing
      </h2>
      {error ? (
        <p role="alert" className="m-0 text-sm font-semibold text-critical-text">
          {error}
        </p>
      ) : !late ? (
        <p className="m-0 text-sm text-slate-600">Checking…</p>
      ) : late.length === 0 ? (
        <p className="m-0 text-sm text-slate-600">Nothing new or changed.</p>
      ) : (
        <ul className="m-0 flex list-disc flex-col gap-1.5 pl-5 text-sm text-slate-700">
          {late.map(l => {
            const form = l.source in SOURCES ? SOURCES[l.source as keyof typeof SOURCES] : null;
            return (
              <li key={l.source}>
                {form ? (setup?.forms[l.source as keyof typeof SOURCES].name ?? l.source) : other[l.source]}: {l.entries} new or changed.{' '}
                {form && (
                  <Link href={`${form.page}?date=${start}`} className={LINK}>
                    Open
                  </Link>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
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
      .then(({ data }) => live && setLog((data as typeof log | null) ?? []));
    return () => {
      live = false;
    };
  }, [month.id, month.version, month.status, month.asked_at]);

  if (!log.length) return null;
  return (
    <section aria-labelledby="review-history" className={`${CARD} p-5`}>
      <h2 id="review-history" className="m-0 mb-2 text-lg font-extrabold text-ink">
        History
      </h2>
      <ul className="m-0 flex list-none flex-col p-0 text-[13px] text-slate-700">
        {log.map(l => (
          <li key={l.id} className="border-t border-slate-100 py-2 first:border-0">
            <b className="text-ink">{STEP[l.action] ?? l.action}</b>
            {l.by_name ? ` by ${l.by_name}` : ''} · {formatDateTime(l.at, system)}
            {l.reason && <span className="block text-slate-600">{l.reason}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}
