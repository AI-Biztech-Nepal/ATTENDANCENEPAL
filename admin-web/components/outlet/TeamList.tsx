'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { loadOutletBranches, useOutletTeam } from '@/lib/outlet';
import { useTeamToday } from '@/lib/teamToday';
import Avatar from '@/components/Avatar';
import TeamTodayCard from '@/components/TeamTodayCard';
import { STATUS_DOT, statusText, statusTitle } from '@/components/EmployeeListPanel';

/** Who is at the outlet and how each person's day stands: the Team today card and the list. Look only: the team comes through
 * outlet_team() (no pay, ID or contact details). `personHref` makes a row open that person's page; without it a row is plain. */
export default function TeamList({ personHref }: { personHref?: (id: string) => string }) {
  const { team, loaded, error } = useOutletTeam();
  const { summary, nextHoliday, statusOf } = useTeamToday(team, true);
  const people = team.filter(p => p.status === 'active');
  // A manager of several outlets sees which outlet each person is at.
  const [outlets, setOutlets] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    loadOutletBranches().then(setOutlets);
  }, []);
  const outletOf = (id: string | null) => (outlets.length > 1 ? outlets.find(b => b.id === id)?.name : undefined);
  return (
    <>
      {error && (
        <p role="alert" className="m-0 rounded-xl border border-critical/30 bg-critical-bg px-4 py-3 text-sm font-semibold text-critical-text">
          {error}
        </p>
      )}
      <TeamTodayCard summary={loaded ? summary : null} nextHoliday={nextHoliday} />
      <section aria-label="Team" className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <ul className="m-0 list-none p-0">
          {!loaded && <li className="px-5 py-8 text-center text-sm text-slate-600">Loading…</li>}
          {loaded && people.length === 0 && !error && <li className="px-5 py-8 text-center text-sm text-slate-600">No one is at your {outlets.length > 1 ? 'outlets' : 'outlet'}.</li>}
          {people.map(p => {
            const status = statusOf(p.id);
            const row = (
              <>
                <Avatar name={p.name} photoUrl={p.profile_photo_url} className="h-9 w-9 text-xs" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-extrabold text-ink">{p.name}</span>
                  <span className="block truncate text-xs text-slate-600">{[p.designation, p.department, outletOf(p.branch_id)].filter(Boolean).join(' · ')}</span>
                </span>
                {status && (
                  <span title={statusTitle(status)} className="flex shrink-0 items-center gap-1.5 text-xs font-semibold tabular-nums text-slate-600">
                    <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${STATUS_DOT[status.kind]}`} />
                    {statusText(status)}
                  </span>
                )}
              </>
            );
            const box = 'flex min-h-[56px] items-center gap-3 px-5 py-2.5';
            return (
              <li key={p.id} className="border-b border-slate-100 last:border-0">
                {personHref ? (
                  <Link href={personHref(p.id)} className={`${box} hover:bg-slate-50`}>
                    {row}
                  </Link>
                ) : (
                  <div className={box}>{row}</div>
                )}
              </li>
            );
          })}
        </ul>
      </section>
    </>
  );
}
