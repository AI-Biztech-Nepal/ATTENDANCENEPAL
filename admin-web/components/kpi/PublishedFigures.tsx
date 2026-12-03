'use client';

import { useCalendarSystem } from '@/lib/calendarSystem';
import { STANDING_TEXT } from '@/lib/kpiRoles';
import { originText } from '@/lib/kpiUpdated';
import type { Figure } from '@/lib/kpiPublish';
import { STANDING_STYLE } from '@/components/kpi/EmployeeKpiCards';

/** One person's month as it was published: a card for each KPI with the figure, what it came from, its target and how it
 * stood. Nothing here is worked out again, so it does not change until the month is published again. */
export default function PublishedFigures({ figures, mine }: { figures: Figure[] | null; mine: boolean }) {
  const { system } = useCalendarSystem();
  if (!figures?.length) {
    return <p className="m-0 rounded-xl border border-slate-200 bg-white px-5 py-6 text-sm font-semibold text-slate-700">{mine ? 'You have no figures in this month.' : 'This person has no figures in this month.'}</p>;
  }
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
      {figures.map(f => (
        <section key={f.kpi} aria-label={f.name} className="flex min-w-0 flex-col rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="text-[11.5px] font-extrabold uppercase tracking-wider text-slate-600">{f.group}</div>
          <h2 className="m-0 mb-3 mt-0.5 text-[15px] font-extrabold text-ink">{f.name}</h2>
          <div className={`font-extrabold tabular-nums ${f.value == null ? 'text-lg text-slate-600' : 'text-[32px] leading-[1.1] text-ink'}`}>{f.shown}</div>
          {f.detail && <div className="mt-1 text-[12.5px] text-slate-600">{f.detail}</div>}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3">
            <span className={f.target ? 'text-[12.5px] font-bold text-ink' : 'text-[12.5px] text-slate-600'}>{f.target || 'No target'}</span>
            {f.standing && <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-extrabold ${STANDING_STYLE[f.standing]}`}>{STANDING_TEXT[f.standing]}</span>}
          </div>
          {f.source && <div className="mt-auto pt-3 text-xs text-slate-600">{originText(f.source, f.updated, system)}</div>}
        </section>
      ))}
    </div>
  );
}
