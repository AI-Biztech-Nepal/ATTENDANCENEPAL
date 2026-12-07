'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { usePageTitle } from '@/lib/pageTitle';
import { useCalendarSystem } from '@/lib/calendarSystem';
import { buildMonth, monthDateRange, stepAnchor, todayAnchor } from '@/lib/calendar';
import { otherCalendarSpan } from '@/lib/kpi';
import { useOutletTeam } from '@/lib/outlet';
import Avatar from '@/components/Avatar';
import MonthStepper from '@/components/kpi/MonthStepper';
import PersonTasks from '@/components/outlet/PersonTasks';
import StaffFrame from '@/components/staff/StaffFrame';
import { useSuperviseTabs } from '@/components/supervise/superviseTabs';

// One person at the outlet, for their attendant supervisor: their tasks for the month. Look only.
export default function SupervisePersonPage() {
  usePageTitle('Supervisor');
  const { id } = useParams<{ id: string }>();
  const { system } = useCalendarSystem();
  const tabs = useSuperviseTabs();
  const { team, loaded } = useOutletTeam();
  const person = team.find(p => p.id === id);
  const [anchor, setAnchor] = useState(() => todayAnchor());
  const { start, end } = useMemo(() => monthDateRange(system, anchor), [system, anchor]);
  const label = useMemo(() => buildMonth(system, anchor).label, [system, anchor]);
  const otherSpan = useMemo(() => otherCalendarSpan(system, start, end), [system, start, end]);
  return (
    <StaffFrame role="attendant_supervisor" tabs={tabs}>
      {loaded && !person ? (
        <p role="alert" className="m-0 rounded-xl border border-slate-200 bg-white px-5 py-6 text-sm font-semibold text-slate-700 shadow-sm">
          This person is not at your outlet.
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Link href="/supervise/team" className="inline-flex min-h-[44px] items-center text-sm font-extrabold text-teal-700 hover:text-teal-800">
              ‹ Team
            </Link>
            {person && (
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <Avatar name={person.name} photoUrl={person.profile_photo_url} className="h-11 w-11 text-sm" />
                <div className="min-w-0">
                  <h2 className="m-0 truncate text-xl font-extrabold text-ink">{person.name}</h2>
                  <div className="truncate text-[13px] text-slate-600">{[person.designation, person.department].filter(Boolean).join(' · ')}</div>
                </div>
              </div>
            )}
          </div>
          <MonthStepper label={label} subtitle={otherSpan} onPrevious={() => setAnchor(a => stepAnchor(system, a, -1))} onNext={() => setAnchor(a => stepAnchor(system, a, 1))} />
          <PersonTasks personId={id} start={start} end={end} label={label} />
        </>
      )}
    </StaffFrame>
  );
}
