'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { usePageTitle } from '@/lib/pageTitle';
import { useCalendarSystem } from '@/lib/calendarSystem';
import { buildMonth, formatAdDate, monthDateRange, stepAnchor, todayAnchor } from '@/lib/calendar';
import { nepalTodayIso } from '@/lib/shift';
import { otherCalendarSpan, parseMonthParam } from '@/lib/kpi';
import { isMissingTable, loadProblem } from '@/lib/kpiLoad';
import { inSentence, type FormSetup } from '@/lib/kpiForms';
import {
  FIGURES, REVENUE_COLUMNS, REVENUE_MIGRATION, figuresChanged, figuresOf, figuresProblem, figuresRow, revenueLines, revenueShares,
  type Figure, type Figures, type RevenueLine, type RevenueRow,
} from '@/lib/revenueLog';
import { useConfirm } from '@/components/ConfirmDialog';
import { ENTRY_BOX, ENTRY_TH, EnteredBy, EntryHeader, FormGate, FormMessages, LockedNote } from '@/components/kpi/EntryParts';

// The month's revenue, budget and cost, one line for each branch (or one for the whole company), saved together. A month
// is the Nepali or English month on screen; days already covered by the other calendar's month cannot be entered twice.
export default function RevenuePage() {
  // useSearchParams needs a Suspense boundary, like the other pages that read the address.
  return (
    <Suspense fallback={null}>
      <FormGate form="revenue">{setup => <Revenue setup={setup} />}</FormGate>
    </Suspense>
  );
}

const money = (value: number | string | null) => (value == null ? '—' : Number(value).toLocaleString(undefined, { maximumFractionDigits: 2 }));
const percent = (value: number | null) => (value == null ? '—' : `${value}%`);

function Revenue({ setup }: { setup: FormSetup }) {
  const title = setup.forms.revenue.name;
  usePageTitle(title);
  const params = useSearchParams();
  const { system } = useCalendarSystem();
  const confirm = useConfirm();
  const today = useMemo(nepalTodayIso, []);
  const listName = `the ${inSentence(title)}`;

  // Null until read: a company with branches must not be shown the whole-company line while they load.
  const [branches, setBranches] = useState<{ id: string; name: string }[] | null>(null);
  const [anchor, setAnchor] = useState(() => parseMonthParam(params.get('date')) ?? todayAnchor());
  const [list, setList] = useState<{ key: string; rows: RevenueRow[]; error: string } | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  // What has been typed and not saved, by line.
  const [drafts, setDrafts] = useState<Record<string, Figures>>({});
  const [problems, setProblems] = useState<Record<string, { field: Figure; message: string }>>({});
  const [branchError, setBranchError] = useState('');
  const [formError, setFormError] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);

  const { start, end } = useMemo(() => monthDateRange(system, anchor), [system, anchor]);
  const label = useMemo(() => buildMonth(system, anchor).label, [system, anchor]);
  const otherSpan = useMemo(() => otherCalendarSpan(system, start, end), [system, start, end]);
  const listKey = `${start}|${end}`;
  const shown = list?.key === listKey ? list : null;
  const notBegun = start > today;

  useEffect(() => {
    supabase
      .from('branches')
      .select('id, name')
      .order('name')
      .then(({ data, error }) => {
        if (error) setBranchError(`Could not load the branches: ${error.message}`);
        else setBranches(data ?? []);
      });
  }, []);

  useEffect(() => {
    let live = true;
    // Every entry that touches these days, whichever calendar it was typed in.
    supabase
      .from('kpi_revenue')
      .select(REVENUE_COLUMNS)
      .lte('period_start', end)
      .gte('period_end', start)
      .order('period_start', { ascending: true })
      .then(({ data, error }) => {
        if (live) setList({ key: `${start}|${end}`, rows: (data as RevenueRow[] | null) ?? [], error: error ? loadProblem(listName, error, REVENUE_MIGRATION) : '' });
      });
    return () => {
      live = false;
    };
  }, [start, end, reloadKey, listName]);

  // Switching the calendar shows other months: what was typed belongs to the one left behind.
  useEffect(() => {
    setDrafts({});
    setProblems({});
    setFormError('');
    setNotice('');
  }, [listKey]);

  const lines = shown && !shown.error && branches ? revenueLines(branches, shown.rows, start, end) : null;
  const changed = (lines ?? []).filter(l => drafts[l.branch] && !l.overlapping.length && figuresChanged(drafts[l.branch], l.saved));
  const loadError = shown?.error || branchError;

  // Shows what the database just did without waiting to read the month again (only if that month is still on screen).
  const patch = (id: string, row?: RevenueRow) =>
    setList(l => (l?.key === listKey ? { ...l, rows: [...l.rows.filter(r => r.id !== id), ...(row ? [row] : [])] } : l));

  function type(line: RevenueLine, field: Figure, value: string) {
    setDrafts(d => ({ ...d, [line.branch]: { ...(d[line.branch] ?? figuresOf(line.saved)), [field]: value } }));
    setProblems(p => {
      const next = { ...p };
      delete next[line.branch];
      return next;
    });
    setFormError('');
    setNotice('');
  }

  async function step(direction: 1 | -1) {
    if (changed.length && !(await confirm('What you typed has not been saved.', { title: 'Leave this month?', confirmLabel: 'Leave without saving', cancelLabel: 'Stay', tone: 'danger' }))) return;
    setAnchor(a => stepAnchor(system, a, direction));
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (saving || !lines) return;
    setNotice('');
    setFormError('');
    const wrong = Object.fromEntries(changed.map(l => [l.branch, figuresProblem(drafts[l.branch], notBegun)]).filter(([, p]) => p)) as typeof problems;
    setProblems(wrong);
    if (Object.keys(wrong).length) return;
    if (!changed.length) {
      setFormError('Nothing has been changed.');
      return;
    }
    setSaving(true);
    const failed: string[] = [];
    const done: string[] = [];
    const taken: string[] = [];
    for (const line of changed) {
      const figures = figuresRow(drafts[line.branch]);
      const { data, error } = line.saved
        ? await supabase.from('kpi_revenue').update(figures).eq('id', line.saved.id).select(REVENUE_COLUMNS)
        : await supabase.from('kpi_revenue').insert({ ...figures, branch_id: line.branch || null, period_start: start, period_end: end }).select(REVENUE_COLUMNS);
      const row = (data as RevenueRow[] | null)?.[0];
      if (!error && row) {
        done.push(line.branch);
        patch(row.id, row);
      } else {
        // Someone else got there first: drop what was typed, so their figures show instead of looking replaced.
        if (error?.code === '23505') taken.push(line.branch);
        const why = !error
          ? 'you may not have permission'
          : error.code === '23505'
            ? 'figures for these days are already saved'
            : isMissingTable(error)
              ? loadProblem(listName, error, REVENUE_MIGRATION)
              : error.message;
        failed.push(`${line.name}: ${why}`);
      }
    }
    setSaving(false);
    // What was saved now comes from the database; what failed for another reason stays in its boxes.
    setDrafts(d => Object.fromEntries(Object.entries(d).filter(([branch]) => !done.includes(branch) && !taken.includes(branch))));
    if (failed.length) setFormError(`Not saved. ${failed.join('; ')}.`);
    if (done.length) setNotice(`Saved ${done.length} of ${changed.length} for ${label}.`);
    setReloadKey(k => k + 1);
  }

  async function remove(line: RevenueLine, row: RevenueRow) {
    const period = `${formatAdDate(row.period_start, system)} to ${formatAdDate(row.period_end, system)}`;
    if (!(await confirm(`The figures of ${line.name} for ${period} will be removed.`, { title: 'Remove these figures?', confirmLabel: 'Remove', cancelLabel: 'Keep', tone: 'danger' }))) return;
    setNotice('');
    setFormError('');
    const { data, error } = await supabase.from('kpi_revenue').delete().eq('id', row.id).select('id');
    if (error || !data?.length) {
      setFormError(error ? `Could not remove: ${error.message}` : 'Nothing was removed: you may not have permission.');
      return;
    }
    patch(row.id);
    // Changes typed over the removed entry go with it.
    if (line.saved) setDrafts(d => Object.fromEntries(Object.entries(d).filter(([branch]) => branch !== line.branch)));
    setNotice(`Removed the figures of ${line.name}.`);
    setReloadKey(k => k + 1);
  }

  const badge = (text: string, good: boolean) => (
    <span className={`inline-block whitespace-nowrap rounded-full px-3 py-1 text-xs font-extrabold ${good ? 'bg-emerald-50 text-emerald-800' : 'bg-warning-bg text-warning-text'}`}>{text}</span>
  );
  const removeButton = (line: RevenueLine, row: RevenueRow) => (
    <button type="button" onClick={() => remove(line, row)} aria-label={`Remove the figures of ${line.name} from ${formatAdDate(row.period_start, system)}`} className="min-h-[44px] text-[13px] font-bold text-critical-text hover:underline">
      Remove
    </button>
  );

  return (
    <div className="flex flex-col gap-4">
      <EntryHeader label={label} subtitle={otherSpan} onStep={step} />

      {loadError && (
        <p role="alert" className="m-0 rounded-xl border border-critical/30 bg-critical-bg px-4 py-3 text-sm font-semibold text-critical-text">
          {loadError}
        </p>
      )}
      {notBegun && (
        <p role="status" className="m-0 text-sm font-semibold text-warning-text">
          {label} has not begun: only the budget can be entered.
        </p>
      )}

      <LockedNote days={[start, end]} />

      <form noValidate onSubmit={save} aria-label={`Figures for ${label}`} className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1040px] border-collapse text-left">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50">
                {[branches?.length === 0 ? 'Figures for' : 'Branch', ...FIGURES.map(f => f.title), 'Revenue against budget', 'Cost share of revenue', 'Entered by', 'Status'].map(h => (
                  <th key={h} scope="col" className={ENTRY_TH}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {!lines || lines.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-5 py-10 text-center text-sm text-slate-600">
                    {loadError ? 'Could not be read.' : 'Loading…'}
                  </td>
                </tr>
              ) : (
                lines.map(line => {
                  const elsewhere = line.overlapping.length > 0;
                  const draft = drafts[line.branch] ?? figuresOf(line.saved);
                  const problem = problems[line.branch];
                  // Before the month begins the budget is all there can be.
                  const complete = !!line.saved && (notBegun || FIGURES.every(f => line.saved![f.field] != null));
                  const entry = line.saved ?? line.overlapping[0];
                  // The saved figures, as the KPI cards read them: what is typed shows once it is saved.
                  const shares = revenueShares(line.saved);
                  return (
                    <tr key={line.branch} className="border-b border-slate-100 align-top text-[13px] text-slate-700 last:border-0">
                      <th scope="row" className="py-3 pl-5 pr-3 text-sm font-extrabold text-ink">
                        <span className="flex min-h-[44px] min-w-[110px] items-center">{line.name}</span>
                      </th>
                      {FIGURES.map(({ field, title: figure }) => {
                        const closed = elsewhere || (notBegun && field !== 'budget' && !draft[field]);
                        const wrong = problem?.field === field ? problem.message : '';
                        return (
                          <td key={field} className="px-3 py-3">
                            <input
                              value={elsewhere ? '' : draft[field]}
                              onChange={e => type(line, field, e.target.value)}
                              disabled={closed}
                              inputMode="decimal"
                              autoComplete="off"
                              aria-label={`${line.name} ${figure.toLowerCase()}`}
                              aria-invalid={!!wrong}
                              className={`${ENTRY_BOX} !min-w-[110px] text-right disabled:bg-slate-100 ${wrong ? 'border-critical' : 'border-slate-300'}`}
                            />
                            {wrong && (
                              <span role="alert" className="mt-1 block text-right text-xs font-extrabold text-critical-text">
                                {wrong}
                              </span>
                            )}
                          </td>
                        );
                      })}
                      <td aria-label={`${line.name} revenue against budget`} className="px-3 py-3 text-right font-bold leading-[44px] tabular-nums text-ink">{percent(shares.vsBudget)}</td>
                      <td aria-label={`${line.name} cost share of revenue`} className="px-3 py-3 text-right font-bold leading-[44px] tabular-nums text-ink">{percent(shares.costShare)}</td>
                      {entry ? <EnteredBy name={entry.entered_by_name} at={entry.created_at} /> : <td className="px-3 py-3 leading-[44px]">—</td>}
                      <td className="px-3 py-3">
                        {elsewhere ? (
                          // Figures typed under the other calendar's month, or for no line of this page.
                          line.overlapping.map(row => (
                            <div key={row.id} className="mb-1 last:mb-0">
                              {badge(line.loose ? 'Read only' : 'Entered in another month', false)}
                              <span className="mt-1 block text-xs text-slate-600">
                                {formatAdDate(row.period_start, system)} to {formatAdDate(row.period_end, system)}: {FIGURES.map(f => `${f.title.toLowerCase()} ${money(row[f.field])}`).join(', ')}
                              </span>
                              {removeButton(line, row)}
                            </div>
                          ))
                        ) : line.saved ? (
                          <div className="flex flex-wrap items-center gap-3">
                            {badge(complete ? 'Saved' : 'Incomplete', complete)}
                            {removeButton(line, line.saved)}
                          </div>
                        ) : (
                          <span className="leading-[44px]">{badge('Not entered', false)}</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-200 bg-slate-50 px-5 py-3.5">
          <div className="mr-auto">
            <FormMessages error={formError} notice={notice} />
          </div>
          <button type="submit" disabled={saving || !lines} className="min-h-[44px] rounded-[10px] bg-teal-700 px-7 text-sm font-extrabold text-white hover:bg-teal-800 disabled:opacity-60">
            {saving ? 'Saving…' : `Save ${label}`}
          </button>
        </div>
      </form>
    </div>
  );
}
