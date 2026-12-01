'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { usePageTitle } from '@/lib/pageTitle';
import { useCalendarSystem } from '@/lib/calendarSystem';
import { buildMonth, formatAdDate, formatDateTime, localDateKey, monthDateRange, stepAnchor, todayAnchor } from '@/lib/calendar';
import { otherCalendarSpan, parseMonthParam } from '@/lib/kpi';
import { useMonthInUrl } from '@/lib/useMonthInUrl';
import { fetchAllChecked } from '@/lib/kpiLoad';
import { KIND_LABEL, SOURCE_LABEL, VIEW_LOG_COLUMNS, VIEW_LOG_MIGRATION, nepalDayBounds, roleLabel, viewDetail, type ViewKind, type ViewLine } from '@/lib/privateViewLog';
import { RELATION_ONE, ratingWord, type FeedbackRelation } from '@/lib/colleagueFeedback';
import MonthStepper from '@/components/kpi/MonthStepper';
import ReportDialog from '@/components/kpi/ReportDialog';
import { ENTRY_TH } from '@/components/kpi/EntryParts';

const CARD = 'min-w-0 rounded-xl border border-slate-200 bg-white shadow-sm';
const SELECT = 'h-11 rounded-xl border border-slate-300 bg-white px-3.5 pr-9 text-sm font-semibold text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent';
const NO_NAME = '__no_name__';

// Privacy log: every time someone was shown a colleague reviewer's name or a guest's phone or email, newest first, a month at a
// time. Written by the database (20261201220000_private_view_log.sql); only the admin reads it, and nobody can change it.
export default function PrivacyLogPage() {
  // useSearchParams needs a Suspense boundary, like the other pages that read the address.
  return (
    <Suspense fallback={null}>
      <PrivacyLog />
    </Suspense>
  );
}

function PrivacyLog() {
  usePageTitle('Privacy log');
  const params = useSearchParams();
  const { system } = useCalendarSystem();
  const [anchor, setAnchor] = useState(() => parseMonthParam(params.get('date')) ?? todayAnchor());
  const { start, end } = useMemo(() => monthDateRange(system, anchor), [system, anchor]);
  const label = useMemo(() => buildMonth(system, anchor).label, [system, anchor]);
  const otherSpan = useMemo(() => otherCalendarSpan(system, start, end), [system, start, end]);
  const isThisMonth = useMemo(() => monthDateRange(system, todayAnchor()).start === start, [system, start]);
  useMonthInUrl(start);

  const role = useRole();
  const isAdmin = role === 'admin';
  const log = useViewLog(start, end, isAdmin);
  const people = usePeople(isAdmin);

  const [kind, setKind] = useState<ViewKind | ''>('');
  const [viewer, setViewer] = useState('');
  // The line opened in the pop-up.
  const [opened, setOpened] = useState<ViewLine | null>(null);
  const viewers = useMemo(
    () => [...new Set(log.lines.map(l => l.viewer_name ?? NO_NAME))].sort((a, b) => (a === NO_NAME ? 1 : b === NO_NAME ? -1 : a.localeCompare(b))),
    [log.lines]
  );
  const activeViewer = viewers.includes(viewer) ? viewer : '';
  const shown = log.lines.filter(l => (!kind || l.kind === kind) && (!activeViewer || (l.viewer_name ?? NO_NAME) === activeViewer));
  const filtered = !!(kind || activeViewer);
  const nameOf = (id: string) => people.get(id) ?? 'Removed person';

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <MonthStepper label={label} subtitle={otherSpan} onPrevious={() => setAnchor(a => stepAnchor(system, a, -1))} onNext={() => setAnchor(a => stepAnchor(system, a, 1))} />
        {!isThisMonth && (
          <button
            type="button"
            onClick={() => setAnchor(todayAnchor())}
            className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-slate-700 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          >
            This month
          </button>
        )}
      </div>

      {role === null ? (
        <p className="m-0 text-sm text-slate-600">Loading…</p>
      ) : !isAdmin ? (
        <p role="alert" className="m-0 text-sm font-semibold text-ink">
          Only an admin can see the privacy log.
        </p>
      ) : (
        <>
          {log.error && (
            <p role="alert" className="m-0 rounded-xl border border-critical/30 bg-critical-bg px-4 py-3 text-sm font-semibold text-critical-text">
              {log.error}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <select aria-label="What was seen" value={kind} onChange={e => setKind(e.target.value as ViewKind | '')} className={SELECT}>
              <option value="">Everything</option>
              {(Object.keys(KIND_LABEL) as ViewKind[]).map(k => (
                <option key={k} value={k}>
                  {KIND_LABEL[k]}
                </option>
              ))}
            </select>
            <select aria-label="Who saw it" value={activeViewer} onChange={e => setViewer(e.target.value)} className={SELECT}>
              <option value="">Anyone</option>
              {viewers.map(v => (
                <option key={v} value={v}>
                  {v === NO_NAME ? 'No name on file' : v}
                </option>
              ))}
            </select>
          </div>

          <section aria-labelledby="privacy-log-list" className={`${CARD} overflow-hidden`}>
            <h2 id="privacy-log-list" className="m-0 px-5 py-4 text-lg font-extrabold text-ink">
              Views{log.loading ? '' : ` (${filtered ? `${shown.length} of ${log.lines.length}` : log.lines.length})`}
            </h2>
            {log.loading ? (
              <p className="m-0 px-5 pb-5 text-sm text-slate-600">Loading…</p>
            ) : shown.length === 0 ? (
              <div className="flex flex-wrap items-center gap-3 px-5 pb-5">
                <p className="m-0 text-sm text-slate-600">{log.error ? 'The log could not be read.' : filtered ? 'No views match.' : 'Nothing was viewed in this month.'}</p>
                {filtered && (
                  <button
                    type="button"
                    onClick={() => {
                      setKind('');
                      setViewer('');
                    }}
                    className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-slate-700 hover:bg-slate-50"
                  >
                    Show all
                  </button>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] border-collapse text-left">
                  <thead>
                    <tr className="border-y border-slate-200 bg-slate-50">
                      <th scope="col" className={ENTRY_TH}>When</th>
                      <th scope="col" className={ENTRY_TH}>Who</th>
                      <th scope="col" className={ENTRY_TH}>What</th>
                      <th scope="col" className={`${ENTRY_TH} pr-5`}>Details</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map(l => (
                      <tr key={l.id} className="border-b border-slate-100 align-top text-[13px] text-slate-700 last:border-0">
                        <td className="whitespace-nowrap py-3 pl-5 pr-3">{formatDateTime(l.viewed_at, system)}</td>
                        <th scope="row" className="px-3 py-3 font-normal">
                          <span className="block text-sm font-bold text-ink">{l.viewer_name ?? <span className="font-semibold italic text-slate-600">No name on file</span>}</span>
                          {roleLabel(l.viewer_role) && <span className="block text-xs text-slate-600">{roleLabel(l.viewer_role)}</span>}
                        </th>
                        <td className="whitespace-nowrap px-3 py-3">{KIND_LABEL[l.kind]}</td>
                        <td className="py-3 pl-3 pr-5">
                          <button
                            type="button"
                            onClick={() => setOpened(l)}
                            className="text-left text-[13px] text-slate-700 underline decoration-slate-300 underline-offset-2 [overflow-wrap:anywhere] hover:text-teal-700 hover:decoration-teal-700"
                          >
                            {viewDetail(l, nameOf)}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}

      {opened && <ViewDialog line={opened} nameOf={nameOf} onClose={() => setOpened(null)} />}
    </div>
  );
}

type Review = { id: string; subject_id: string; relation: FeedbackRelation; rating: number; given_on: string };
type Form = { id: string; employee_id: string; given_on: string; rating: number | null; recommend: number | null };
type Opened = { reviews: Review[]; forms: Form[]; guests: Map<string, string>; imports: { id: string; file_name: string; first_date: string | null; last_date: string | null; rows_imported: number }[]; booking: { performed_on: string; employee_id: string } | null; error: string };

/**
 * One line of the log, opened: exactly which reviews, forms, guest or file the person was shown. The private part itself (who gave
 * each review, a guest's phone or email) is not shown again here, so opening the log is not a new view; the links lead to it.
 */
function ViewDialog({ line, nameOf, onClose }: { line: ViewLine; nameOf: (id: string) => string; onClose: () => void }) {
  const { system } = useCalendarSystem();
  const [data, setData] = useState<Opened | null>(null);
  const day = localDateKey(line.viewed_at);
  const ids = line.record_ids;

  useEffect(() => {
    let live = true;
    (async () => {
      const none = { reviews: [], forms: [], guests: new Map<string, string>(), imports: [], booking: null };
      let out: Opened = { ...none, error: '' };
      if (line.source === 'colleague_feedback' && ids.length) {
        const r = await supabase.from('colleague_feedback').select('id, subject_id, relation, rating, given_on').in('id', ids);
        out = { ...none, reviews: ((r.data as Review[] | null) ?? []).sort((a, b) => b.given_on.localeCompare(a.given_on) || nameOf(a.subject_id).localeCompare(nameOf(b.subject_id))), error: r.error?.message ?? '' };
      } else if ((line.source === 'feedback_forms' || line.source === 'guest_history') && ids.length) {
        // Only the guest's name: their phone and email are not shown again.
        const [f, g] = await Promise.all([
          supabase.from('customer_feedback').select('id, employee_id, given_on, rating, recommend').in('id', ids),
          supabase.from('customer_feedback_guests').select('feedback_id, guest_name').in('feedback_id', ids),
        ]);
        out = {
          ...none,
          forms: ((f.data as Form[] | null) ?? []).sort((a, b) => b.given_on.localeCompare(a.given_on)),
          guests: new Map(((g.data as { feedback_id: string; guest_name: string | null }[] | null) ?? []).map(x => [x.feedback_id, x.guest_name ?? ''])),
          error: f.error?.message ?? g.error?.message ?? '',
        };
        // A history opened from a booking row instead of a form.
        if (line.source === 'guest_history' && !out.forms.length) {
          const s = await supabase.from('service_records').select('performed_on, employee_id').eq('id', ids[0]).maybeSingle();
          out.booking = (s.data as Opened['booking']) ?? null;
        }
      } else if (line.source === 'bookings_import' && ids.length) {
        const i = await supabase.from('service_imports').select('id, file_name, first_date, last_date, rows_imported').in('id', ids);
        out = { ...none, imports: (i.data as Opened['imports'] | null) ?? [], error: i.error?.message ?? '' };
      }
      if (live) setData(out);
    })();
    return () => {
      live = false;
    };
    // The line does not change while the pop-up is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const d = (iso: string | null) => formatAdDate(iso, system);
  const gone = data ? (line.source === 'colleague_feedback' ? ids.length - data.reviews.length : line.source === 'feedback_forms' ? ids.length - data.forms.length : 0) : 0;
  const one = line.subject_ids.length === 1 ? line.subject_ids[0] : null;
  const LINK = 'inline-flex min-h-[44px] items-center rounded-[10px] border border-teal-700 bg-white px-4 text-sm font-extrabold text-teal-700 hover:bg-teal-50';
  const TH = 'px-3 py-2.5 text-left text-xs font-extrabold uppercase tracking-wider text-slate-600 first:pl-0';
  const TD = 'px-3 py-2.5 first:pl-0';

  return (
    <ReportDialog eyebrow={KIND_LABEL[line.kind]} title={line.viewer_name ?? 'No name on file'} subtitle={[roleLabel(line.viewer_role), formatDateTime(line.viewed_at, system), SOURCE_LABEL[line.source]].filter(Boolean).join(' · ')} onClose={onClose} closeLabel="Close">
      <div className="flex flex-col gap-4">
        <p className="m-0 text-[15px] font-bold text-ink">{viewDetail(line, nameOf)}.</p>

        {!data ? (
          <p className="m-0 text-sm text-slate-600">Loading…</p>
        ) : data.error ? (
          <p role="alert" className="m-0 text-sm font-semibold text-critical-text">
            Could not load what was seen: {data.error}
          </p>
        ) : line.source === 'colleague_feedback' ? (
          <table aria-label="The reviews" className="w-full border-collapse text-[13px] text-slate-700">
            <thead>
              <tr className="border-b border-slate-200">
                <th scope="col" className={TH}>Given on</th>
                <th scope="col" className={TH}>About</th>
                <th scope="col" className={TH}>Kind</th>
                <th scope="col" className={TH}>Rating</th>
              </tr>
            </thead>
            <tbody>
              {data.reviews.map(r => (
                <tr key={r.id} className="border-b border-slate-100 last:border-0">
                  <td className={`${TD} whitespace-nowrap`}>{d(r.given_on)}</td>
                  <td className={`${TD} font-bold text-ink`}>{nameOf(r.subject_id)}</td>
                  <td className={TD}>{RELATION_ONE[r.relation]}</td>
                  <td className={`${TD} whitespace-nowrap`}>
                    {r.rating} · {ratingWord(r.rating)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : line.source === 'feedback_forms' || line.source === 'guest_history' ? (
          data.forms.length ? (
            <table aria-label="The customer forms" className="w-full border-collapse text-[13px] text-slate-700">
              <thead>
                <tr className="border-b border-slate-200">
                  <th scope="col" className={TH}>Form of</th>
                  <th scope="col" className={TH}>Guest</th>
                  <th scope="col" className={TH}>Served by</th>
                  <th scope="col" className={TH}>Rating</th>
                </tr>
              </thead>
              <tbody>
                {data.forms.map(f => (
                  <tr key={f.id} className="border-b border-slate-100 last:border-0">
                    <td className={`${TD} whitespace-nowrap`}>{d(f.given_on)}</td>
                    <td className={`${TD} font-bold text-ink`}>{data.guests.get(f.id) || '–'}</td>
                    <td className={TD}>{nameOf(f.employee_id)}</td>
                    <td className={`${TD} whitespace-nowrap`}>{f.rating == null ? '–' : `${f.rating} out of 5`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : data.booking ? (
            <p className="m-0 text-sm text-slate-700">
              Opened from a booking on {d(data.booking.performed_on)}, served by {nameOf(data.booking.employee_id)}.
            </p>
          ) : null
        ) : (
          <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm text-slate-700">
            {data.imports.map(i => (
              <li key={i.id}>
                <b className="text-ink">{i.file_name}</b> · {i.rows_imported} {i.rows_imported === 1 ? 'booking' : 'bookings'} · {d(i.first_date)} to {d(i.last_date)}
              </li>
            ))}
          </ul>
        )}

        {data && gone > 0 && (
          <p className="m-0 text-sm text-slate-600">
            {gone} of {ids.length} {gone === 1 ? 'has' : 'have'} been removed since.
          </p>
        )}
        {line.source === 'guest_history' && line.subject_ids.length > 0 && (
          <p className="m-0 text-sm text-slate-700">
            This guest was served by {line.subject_ids.map(nameOf).join(', ')}.
          </p>
        )}

        <div className="flex flex-wrap gap-2.5">
          {line.source === 'colleague_feedback' && (
            <Link href={one ? `/kpis/${one}/reviews?date=${day}` : `/kpis/reviewers?date=${day}`} className={LINK}>
              {one ? `Open ${nameOf(one)}'s colleague reviews` : 'Open Who reviewed whom'}
            </Link>
          )}
          {line.source === 'feedback_forms' && one && (
            <Link href={`/kpis/${one}/feedback?date=${day}`} className={LINK}>
              Open {nameOf(one)}&apos;s customer feedback
            </Link>
          )}
        </div>
      </div>
    </ReportDialog>
  );
}

/** A month of the log, newest first. A database without the log says which file to run. */
function useViewLog(start: string, end: string, enabled: boolean) {
  const key = `${start}|${end}`;
  const [done, setDone] = useState<{ key: string; lines: ViewLine[]; error: string } | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const { from, to } = nepalDayBounds(start, end);
    fetchAllChecked<ViewLine>(
      (a, b) => supabase.from('private_view_log').select(VIEW_LOG_COLUMNS).gte('viewed_at', from).lt('viewed_at', to).order('viewed_at', { ascending: false }).order('id', { ascending: false }).range(a, b),
      'the privacy log',
      VIEW_LOG_MIGRATION
    ).then(({ rows, error }) => {
      if (live) setDone({ key: `${start}|${end}`, lines: rows, error });
    });
    return () => {
      live = false;
    };
  }, [start, end, enabled]);

  return done?.key === key ? { loading: false, lines: done.lines, error: done.error } : { loading: true, lines: [] as ViewLine[], error: '' };
}

/** The signed-in person's role ('admin', 'hr', …), or null while it is read. */
function useRole(): string | null {
  const [role, setRole] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    (async () => {
      const { data } = await supabase.auth.getUser();
      const me = data.user ? (await supabase.from('profiles').select('role').eq('id', data.user.id).single()).data : null;
      if (live) setRole((me as { role?: string } | null)?.role ?? '');
    })();
    return () => {
      live = false;
    };
  }, []);
  return role;
}

/** Everyone's name by their employee id, those who have left included. */
function usePeople(enabled: boolean): Map<string, string> {
  const [people, setPeople] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    supabase
      .from('employees')
      .select('id, name')
      .then(({ data }) => {
        if (live) setPeople(new Map(((data as { id: string; name: string }[] | null) ?? []).map(e => [e.id, e.name])));
      });
    return () => {
      live = false;
    };
  }, [enabled]);
  return people;
}
