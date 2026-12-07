'use client';

import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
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
  STOCKOUTS_MIGRATION, STOCKOUT_COLUMNS, STOCK_ITEM_MAX, emptyStockout, sameStockout, stockPerson, stockoutDraft, stockoutProblem, stockoutRow,
  type StockoutDraft, type StockoutProblem, type StockoutRow,
} from '@/lib/stockLog';
import DatePicker from '@/components/DatePicker';
import { DuplicateNote, ENTRY_BOX, ENTRY_PAGE_SIZE, ENTRY_TH, EditButton, EnteredBy, EntryHeader, Field, FormButtons, FormGate, FormMessages, ListFooter, useStaffAndOutlets } from '@/components/kpi/EntryParts';

// One row each time an item runs out, with who was responsible. The same item at the same branch on the same day is one
// stockout. Who typed a row comes from the database.
export default function StockLogPage() {
  // useSearchParams needs a Suspense boundary, like the other pages that read the address.
  return (
    <Suspense fallback={null}>
      <FormGate form="stock">{setup => <Stockouts setup={setup} />}</FormGate>
    </Suspense>
  );
}

function Stockouts({ setup }: { setup: FormSetup }) {
  const title = setup.forms.stock.name;
  usePageTitle(title);
  const params = useSearchParams();
  const { system } = useCalendarSystem();
  const today = useMemo(nepalTodayIso, []);
  const { people, outlets, error: setupError, canPick } = useStaffAndOutlets();
  const who = stockPerson(setup.type);
  const listName = `the ${inSentence(title)}`;

  const [draft, setDraft] = useState<StockoutDraft>(() => emptyStockout(today));
  const [editing, setEditing] = useState<StockoutRow | null>(null);
  const [problem, setProblem] = useState<StockoutProblem | null>(null);
  const [formError, setFormError] = useState('');
  const [duplicate, setDuplicate] = useState<StockoutDraft | null>(null);
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const itemRef = useRef<HTMLInputElement>(null);

  const [anchor, setAnchor] = useState(() => parseMonthParam(params.get('date')) ?? todayAnchor());
  const [page, setPage] = useState(0);
  const [list, setList] = useState<{ key: string; rows: StockoutRow[]; total: number; error: string } | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const { start, end } = useMemo(() => monthDateRange(system, anchor), [system, anchor]);
  const label = useMemo(() => buildMonth(system, anchor).label, [system, anchor]);
  const otherSpan = useMemo(() => otherCalendarSpan(system, start, end), [system, start, end]);
  const listKey = `${start}|${end}|${page}`;
  const shown = list?.key === listKey ? list : null;

  useEffect(() => {
    let live = true;
    (async () => {
      const { data, count, error } = await supabase
        .from('kpi_stockouts')
        .select(STOCKOUT_COLUMNS, { count: 'exact' })
        .gte('stock_date', start)
        .lte('stock_date', end)
        .order('stock_date', { ascending: false })
        .order('created_at', { ascending: false })
        .range(page * ENTRY_PAGE_SIZE, page * ENTRY_PAGE_SIZE + ENTRY_PAGE_SIZE - 1);
      if (!live) return;
      setList({
        key: `${start}|${end}|${page}`,
        rows: (data as StockoutRow[] | null) ?? [],
        total: count ?? 0,
        error: error ? loadProblem(listName, error, STOCKOUTS_MIGRATION) : '',
      });
    })();
    return () => {
      live = false;
    };
  }, [start, end, page, reloadKey, listName]);

  const nameOf = (id: string) => people.find(p => p.id === id)?.name ?? '—';
  const branchName = (id: string | null) => outlets.find(o => o.id === id)?.name ?? '';

  function change(next: Partial<StockoutDraft>) {
    setDraft(d => ({ ...d, ...next }));
    setProblem(null);
    setDuplicate(null);
    setFormError('');
    setNotice('');
  }

  function reset(next: StockoutDraft = emptyStockout(today)) {
    setDraft(next);
    setEditing(null);
    setProblem(null);
    setDuplicate(null);
    setFormError('');
  }

  function edit(row: StockoutRow) {
    reset(stockoutDraft(row));
    setEditing(row);
    setNotice('');
    itemRef.current?.focus();
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setNotice('');
    setFormError('');
    setDuplicate(null);
    const found = stockoutProblem(draft, today, outlets.length > 0);
    setProblem(found);
    if (found) return;
    setSaving(true);
    const row = stockoutRow(draft);
    const { data, error } = editing
      ? await supabase.from('kpi_stockouts').update(row).eq('id', editing.id).select('id')
      : await supabase.from('kpi_stockouts').insert(row).select('id');
    setSaving(false);
    if (error) {
      if (error.code === '23505') setDuplicate(draft);
      else setFormError(isMissingTable(error) ? loadProblem(listName, error, STOCKOUTS_MIGRATION) : `Could not save: ${error.message}`);
      return;
    }
    if (!data?.length) {
      setFormError('Nothing was saved: you may not have permission to change this stockout.');
      return;
    }
    setNotice(`Saved: ${row.item} · ${formatAdDate(draft.date, system)}.`);
    // Ready for the next line of the paper log: the day, the branch and the person usually stay.
    reset({ ...emptyStockout(draft.date), branch: draft.branch, person: draft.person });
    setAnchor(parseMonthParam(draft.date) ?? todayAnchor());
    setPage(0);
    setReloadKey(k => k + 1);
    itemRef.current?.focus();
  }

  const error = (field: keyof StockoutDraft) => (problem?.field === field ? problem.message : '');
  const box = (field: keyof StockoutDraft) => `${ENTRY_BOX} ${error(field) ? 'border-critical' : 'border-slate-300'}`;
  const rows = shown?.rows ?? [];
  const headings = ['Date', 'Item', who, 'Entered by'];

  return (
    <div className="flex flex-col gap-4">
      <EntryHeader
        label={label}
        subtitle={otherSpan}
        onStep={direction => {
          setAnchor(a => stepAnchor(system, a, direction));
          setPage(0);
        }}
      />

      {(setupError || shown?.error) && (
        <p role="alert" className="m-0 rounded-xl border border-critical/30 bg-critical-bg px-4 py-3 text-sm font-semibold text-critical-text">
          {setupError || shown?.error}
        </p>
      )}

      <div className="flex flex-wrap items-start gap-5">
        <form noValidate onSubmit={save} aria-labelledby="stockout-form" className="flex w-full min-w-0 max-w-[440px] flex-[1_1_360px] flex-col gap-3.5 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 id="stockout-form" className="m-0 text-lg font-extrabold text-ink">
            {editing ? 'Edit stockout' : 'New stockout'}
          </h2>
          {duplicate && <DuplicateNote what="stockout" />}
          <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2">
            {/* Not a <label>: the date box has its own name. */}
            <div className="flex min-w-0 flex-col gap-1.5 text-[13px] font-extrabold text-ink">
              Date
              <DatePicker value={draft.date} onChange={v => v !== draft.date && change({ date: v })} ariaLabel="Date" className="min-h-[44px] font-medium" />
              {error('date') && <span role="alert" className="font-bold text-critical-text">{error('date')}</span>}
            </div>
            {outlets.length > 0 && (
              <Field title="Branch" error={error('branch')}>
                <select value={draft.branch} onChange={e => change({ branch: e.target.value })} aria-invalid={!!error('branch')} className={`${box('branch')} pr-9`}>
                  <option value="">Choose…</option>
                  {outlets.map(o => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <Field title="Item that ran out" error={error('item')}>
              <input ref={itemRef} value={draft.item} onChange={e => change({ item: e.target.value })} maxLength={STOCK_ITEM_MAX} autoComplete="off" aria-invalid={!!error('item')} className={box('item')} />
            </Field>
            <Field title={who} error={error('person')}>
              <select value={draft.person} onChange={e => change({ person: e.target.value })} aria-invalid={!!error('person')} className={`${box('person')} pr-9`}>
                <option value="">Choose…</option>
                {people
                  .filter(p => (p.status === 'active' && canPick(p.id)) || p.id === draft.person)
                  .map(p => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
              </select>
            </Field>
          </div>
          <FormMessages error={formError} notice={notice} />
          <FormButtons
            cancel={editing ? 'Cancel' : 'Clear'}
            onCancel={() => {
              reset();
              setNotice('');
            }}
            save={editing ? 'Save changes' : 'Save'}
            days={[draft.date]}
            saving={saving}
          />
        </form>

        <section aria-labelledby="saved-stockouts" className="min-w-0 flex-[3_1_560px] overflow-hidden rounded-xl border border-slate-200 bg-white pt-5 shadow-sm">
          <h2 id="saved-stockouts" className="m-0 px-5 pb-3.5 text-lg font-extrabold text-ink">
            Saved stockouts
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[600px] border-collapse text-left">
              <thead>
                <tr className="border-y border-slate-200 bg-slate-50">
                  {headings.map((h, i) => (
                    <th key={i} scope="col" className={ENTRY_TH}>
                      {h}
                    </th>
                  ))}
                  <th scope="col" aria-label="Actions" className="px-3 py-3" />
                </tr>
              </thead>
              <tbody>
                {!shown || rows.length === 0 ? (
                  <tr>
                    <td colSpan={headings.length + 1} className="px-5 py-10 text-center text-sm text-slate-600">
                      {!shown ? 'Loading…' : shown.error ? 'Could not be read.' : `No stockouts in ${label}.`}
                    </td>
                  </tr>
                ) : (
                  rows.map(r => (
                    <tr key={r.id} className={`border-b border-slate-100 text-[13px] text-slate-700 last:border-0 ${duplicate && sameStockout(r, duplicate) ? 'bg-critical-bg' : ''}`}>
                      <td className="whitespace-nowrap py-3 pl-5 pr-3">{formatAdDate(r.stock_date, system)}</td>
                      <td className="px-3 py-3 font-extrabold text-ink">
                        {r.item}
                        {branchName(r.branch_id) && <span className="block text-xs font-normal text-slate-600">{branchName(r.branch_id)}</span>}
                      </td>
                      <td className="px-3 py-3">{nameOf(r.employee_id)}</td>
                      <EnteredBy name={r.entered_by_name} at={r.created_at} />
                      <EditButton label={`Edit the stockout of ${r.item} on ${formatAdDate(r.stock_date, system)}`} onClick={() => edit(r)} />
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <ListFooter page={page} shown={rows.length} total={shown?.total ?? 0} onPage={setPage} />
        </section>
      </div>
    </div>
  );
}
