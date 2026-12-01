'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { usePageTitle } from '@/lib/pageTitle';
import { useCalendarSystem } from '@/lib/calendarSystem';
import { buildMonth, formatAdDate, monthDateRange, stepAnchor, todayAnchor } from '@/lib/calendar';
import { otherCalendarSpan, parseMonthParam } from '@/lib/kpi';
import { useMonthInUrl } from '@/lib/useMonthInUrl';
import { useAllFeedback } from '@/lib/useFeedback';
import { FEEDBACK_RELATIONS, RELATION_ONE, ratingWord, type FeedbackRelation } from '@/lib/colleagueFeedback';
import MonthStepper from '@/components/kpi/MonthStepper';
import { ENTRY_TH } from '@/components/kpi/EntryParts';

const CARD = 'min-w-0 rounded-xl border border-slate-200 bg-white shadow-sm';
const SELECT = 'h-11 rounded-xl border border-slate-300 bg-white px-3.5 pr-9 text-sm font-semibold text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent';
const LINK = 'font-bold text-ink hover:text-teal-700 hover:underline';
/** The "Given by" choice for feedback whose giver has no name on file (their account and record are gone). */
const NO_NAME = '__no_name__';

// KPIs > Who reviewed whom: every piece of colleague feedback given in the company in a month, with who gave it and who it is about,
// for the admin to look into. Admin only (the owner's "Super Admin"); HR is told so and nothing is read.
export default function ReviewersPage() {
  // useSearchParams needs a Suspense boundary, like the other pages that read the address.
  return (
    <Suspense fallback={null}>
      <Reviewers />
    </Suspense>
  );
}

function Reviewers() {
  usePageTitle('Who reviewed whom');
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
  const feedback = useAllFeedback(start, end, isAdmin);
  const people = usePeople(isAdmin);

  const [giver, setGiver] = useState('');
  const [about, setAbout] = useState('');
  const [kind, setKind] = useState<FeedbackRelation | ''>('');

  const nameOf = (id: string) => people.get(id) ?? 'Removed person';
  const givers = useMemo(() => [...new Set(feedback.items.map(f => f.giver_name ?? NO_NAME))].sort((a, b) => (a === NO_NAME ? 1 : b === NO_NAME ? -1 : a.localeCompare(b))), [feedback.items]);
  const subjects = useMemo(
    () => [...new Set(feedback.items.map(f => f.subject_id))].map(id => ({ id, name: people.get(id) ?? 'Removed person' })).sort((a, b) => a.name.localeCompare(b.name)),
    [feedback.items, people]
  );
  // A choice that is not in this month's list counts as "everyone".
  const activeGiver = givers.includes(giver) ? giver : '';
  const activeAbout = subjects.some(s => s.id === about) ? about : '';
  const shown = feedback.items.filter(f => (!activeGiver || (f.giver_name ?? NO_NAME) === activeGiver) && (!activeAbout || f.subject_id === activeAbout) && (!kind || f.relation === kind));
  const filtered = !!(activeGiver || activeAbout || kind);
  const clear = () => {
    setGiver('');
    setAbout('');
    setKind('');
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <Link href={`/kpis?date=${start}`} className="inline-flex min-h-[44px] items-center text-sm font-extrabold text-teal-700 hover:text-teal-800">
          ‹ KPIs
        </Link>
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
          Only an admin can see who reviewed whom.
        </p>
      ) : (
        <>
          {feedback.error && (
            <p role="alert" className="m-0 rounded-xl border border-critical/30 bg-critical-bg px-4 py-3 text-sm font-semibold text-critical-text">
              {feedback.error}
            </p>
          )}
          {feedback.namesError && (
            <p role="alert" className="m-0 rounded-xl border border-warning-text/30 bg-warning-bg px-4 py-3 text-sm font-semibold text-warning-text">
              {feedback.namesError}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <select aria-label="Given by" value={activeGiver} onChange={e => setGiver(e.target.value)} className={SELECT}>
              <option value="">Given by anyone</option>
              {givers.map(g => (
                <option key={g} value={g}>
                  {g === NO_NAME ? 'No name on file' : g}
                </option>
              ))}
            </select>
            <select aria-label="About" value={activeAbout} onChange={e => setAbout(e.target.value)} className={SELECT}>
              <option value="">About anyone</option>
              {subjects.map(s => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <select aria-label="Kind" value={kind} onChange={e => setKind(e.target.value as FeedbackRelation | '')} className={SELECT}>
              <option value="">Every kind</option>
              {FEEDBACK_RELATIONS.map(r => (
                <option key={r} value={r}>
                  {RELATION_ONE[r]}
                </option>
              ))}
            </select>
          </div>

          <section aria-labelledby="reviewers-list" className={`${CARD} overflow-hidden`}>
            <h2 id="reviewers-list" className="m-0 px-5 py-4 text-lg font-extrabold text-ink">
              Reviews{feedback.loading ? '' : ` (${filtered ? `${shown.length} of ${feedback.items.length}` : feedback.items.length})`}
            </h2>
            {feedback.loading ? (
              <p className="m-0 px-5 pb-5 text-sm text-slate-600">Loading…</p>
            ) : shown.length === 0 ? (
              <div className="flex flex-wrap items-center gap-3 px-5 pb-5">
                <p className="m-0 text-sm text-slate-600">{feedback.error ? 'The feedback could not be read.' : filtered ? 'No reviews match.' : 'No reviews in this month.'}</p>
                {filtered && (
                  <button type="button" onClick={clear} className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-slate-700 hover:bg-slate-50">
                    Show all
                  </button>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] border-collapse text-left">
                  <thead>
                    <tr className="border-y border-slate-200 bg-slate-50">
                      <th scope="col" className={ENTRY_TH}>Day</th>
                      <th scope="col" className={ENTRY_TH}>Given by</th>
                      <th scope="col" className={ENTRY_TH}>About</th>
                      <th scope="col" className={ENTRY_TH}>Kind</th>
                      <th scope="col" className={ENTRY_TH}>Rating</th>
                      <th scope="col" className={`${ENTRY_TH} pr-5`}>Comment</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map(f => (
                      <tr key={f.id} className="border-b border-slate-100 align-top text-[13px] text-slate-700 last:border-0">
                        <td className="whitespace-nowrap py-3 pl-5 pr-3">{formatAdDate(f.given_on, system)}</td>
                        <th scope="row" className="px-3 py-3 text-sm font-bold text-ink">
                          {f.giver_name ?? <span className="font-semibold italic text-slate-600">No name on file</span>}
                        </th>
                        <td className="px-3 py-3 text-sm">
                          <Link href={`/kpis/${f.subject_id}/reviews?date=${start}`} className={LINK}>
                            {nameOf(f.subject_id)}
                          </Link>
                        </td>
                        <td className="px-3 py-3">{RELATION_ONE[f.relation]}</td>
                        <td className="whitespace-nowrap px-3 py-3">
                          <b className="text-ink">{f.rating}</b> · {ratingWord(f.rating)}
                        </td>
                        <td className="max-w-[360px] py-3 pl-3 pr-5 [overflow-wrap:anywhere]">{f.comment?.trim() || <span className="text-slate-500">–</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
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

/** Everyone's name by their employee id, those who have left included, so old feedback still says who it was about. */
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
