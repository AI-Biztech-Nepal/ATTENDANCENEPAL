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
import { wordsFor } from '@/lib/kpiSettings';
import { SALES_MIGRATION, SALE_COLUMNS, emptySale, saleDraft, saleKinds, saleProblem, saleRow, readAmount, type SaleDraft, type SaleProblem, type SaleRow } from '@/lib/salesLog';
import DatePicker from '@/components/DatePicker';
import { DuplicateNote, ENTRY_BOX, ENTRY_PAGE_SIZE, ENTRY_TH, EditButton, EnteredBy, EntryHeader, Field, FormButtons, FormGate, FormMessages, ListFooter, useStaffAndOutlets } from '@/components/kpi/EntryParts';

type Visit = { id: string; employee_id: string; customer_ref: string; started_at: string };

const money = (amount: number | string) => Number(amount).toLocaleString(undefined, { maximumFractionDigits: 2 });

// Add-ons and product sales, one per row, with who sold each. A company that keeps the session log picks the visit a
// sale belongs to (every sale, if it asks for that). Amounts are over zero; who typed a row comes from the database.
export default function ExtraSalesPage() {
  // useSearchParams needs a Suspense boundary, like the other pages that read the address.
  return (
    <Suspense fallback={null}>
      <FormGate form="upsells">{setup => <ExtraSales setup={setup} />}</FormGate>
    </Suspense>
  );
}

function ExtraSales({ setup }: { setup: FormSetup }) {
  const title = setup.forms.upsells.name;
  usePageTitle(title);
  const params = useSearchParams();
  const { system } = useCalendarSystem();
  const today = useMemo(nepalTodayIso, []);
  const { people, outlets, error: setupError, canPick } = useStaffAndOutlets();
  const visits = setup.forms.sessions.on;
  const visit = inSentence(setup.visit);
  const served = wordsFor(setup.people);
  const kinds = saleKinds(setup.type);
  const listName = `the ${inSentence(title)}`;

  const [draft, setDraft] = useState<SaleDraft>(() => emptySale(today));
  const [editing, setEditing] = useState<SaleRow | null>(null);
  const [problem, setProblem] = useState<SaleProblem | null>(null);
  const [formError, setFormError] = useState('');
  const [duplicate, setDuplicate] = useState<SaleDraft | null>(null);
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const amountRef = useRef<HTMLInputElement>(null);

  // The visits of the day in the form, to pick one from; null until read.
  const [dayVisits, setDayVisits] = useState<{ date: string; rows: Visit[]; error: string } | null>(null);
  const offered = dayVisits?.date === draft.date ? dayVisits : null;

  const [anchor, setAnchor] = useState(() => parseMonthParam(params.get('date')) ?? todayAnchor());
  const [page, setPage] = useState(0);
  const [list, setList] = useState<{ key: string; rows: SaleRow[]; total: number; error: string } | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const { start, end } = useMemo(() => monthDateRange(system, anchor), [system, anchor]);
  const label = useMemo(() => buildMonth(system, anchor).label, [system, anchor]);
  const otherSpan = useMemo(() => otherCalendarSpan(system, start, end), [system, start, end]);
  const listKey = `${start}|${end}|${page}`;
  const shown = list?.key === listKey ? list : null;

  useEffect(() => {
    if (!visits || !draft.date) return;
    let live = true;
    const date = draft.date;
    supabase
      .from('kpi_sessions')
      .select('id, employee_id, customer_ref, started_at')
      .eq('session_date', date)
      .order('started_at', { ascending: true })
      .then(({ data, error }) => {
        if (live) setDayVisits({ date, rows: (data as Visit[] | null) ?? [], error: error ? `Could not read that day: ${error.message}` : '' });
      });
    return () => {
      live = false;
    };
  }, [visits, draft.date]);

  useEffect(() => {
    let live = true;
    (async () => {
      const { data, count, error } = await supabase
        .from('kpi_sales')
        .select(SALE_COLUMNS, { count: 'exact' })
        .gte('sale_date', start)
        .lte('sale_date', end)
        .order('sale_date', { ascending: false })
        .order('created_at', { ascending: false })
        .range(page * ENTRY_PAGE_SIZE, page * ENTRY_PAGE_SIZE + ENTRY_PAGE_SIZE - 1);
      if (!live) return;
      setList({
        key: `${start}|${end}|${page}`,
        rows: (data as unknown as SaleRow[] | null) ?? [],
        total: count ?? 0,
        error: error ? loadProblem(listName, error, SALES_MIGRATION) : '',
      });
    })();
    return () => {
      live = false;
    };
  }, [start, end, page, reloadKey, listName]);

  const nameOf = (id: string) => people.find(p => p.id === id)?.name ?? '—';
  const visitText = (v: { customer_ref: string; employee_id: string }) => `${served.One} ${v.customer_ref} · ${nameOf(v.employee_id)}`;

  function change(next: Partial<SaleDraft>) {
    setDraft(d => ({ ...d, ...next }));
    setProblem(null);
    setDuplicate(null);
    setFormError('');
    setNotice('');
  }

  function reset(next: SaleDraft = emptySale(today)) {
    setDraft(next);
    setEditing(null);
    setProblem(null);
    setDuplicate(null);
    setFormError('');
  }

  function edit(row: SaleRow) {
    reset(saleDraft(row));
    setEditing(row);
    setNotice('');
    amountRef.current?.focus();
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setNotice('');
    setFormError('');
    setDuplicate(null);
    const found = saleProblem(draft, today, { visits, needsVisit: setup.saleNeedsVisit, visit, needsBranch: outlets.length > 0 });
    setProblem(found);
    if (found) return;
    setSaving(true);
    const row = saleRow(draft, visits);
    const { data, error } = editing
      ? await supabase.from('kpi_sales').update(row).eq('id', editing.id).select('id')
      : await supabase.from('kpi_sales').insert(row).select('id');
    setSaving(false);
    if (error) {
      if (error.code === '23505') setDuplicate(draft);
      else setFormError(isMissingTable(error) ? loadProblem(listName, error, SALES_MIGRATION) : `Could not save: ${error.message}`);
      return;
    }
    if (!data?.length) {
      setFormError('Nothing was saved: you may not have permission to change this sale.');
      return;
    }
    setNotice(`Saved: ${nameOf(draft.seller)} · ${money(readAmount(draft.amount)!)}.`);
    // Ready for the next sale: the day, the branch and the seller usually stay.
    reset({ ...emptySale(draft.date), branch: draft.branch, seller: draft.seller });
    setAnchor(parseMonthParam(draft.date) ?? todayAnchor());
    setPage(0);
    setReloadKey(k => k + 1);
    amountRef.current?.focus();
  }

  const error = (field: keyof SaleDraft) => (problem?.field === field ? problem.message : '');
  const box = (field: keyof SaleDraft) => `${ENTRY_BOX} ${error(field) ? 'border-critical' : 'border-slate-300'}`;
  const isDuplicate = (r: SaleRow) =>
    !!duplicate && r.visit_id === duplicate.visit && r.kind === duplicate.kind && r.seller_id === duplicate.seller && Number(r.amount) === readAmount(duplicate.amount);
  const rows = shown?.rows ?? [];
  const headings = ['Date', ...(visits ? [setup.visit] : []), 'Kind', 'Amount', 'Sold by', 'Entered by'];
  // A saved sale's visit stays pickable while it is being corrected, even before the day is read.
  const choices = offered?.rows ?? [];
  const keepsVisit = !!draft.visit && !choices.some(v => v.id === draft.visit) && editing?.visit_id === draft.visit;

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

      {(setupError || offered?.error || shown?.error) && (
        <p role="alert" className="m-0 rounded-xl border border-critical/30 bg-critical-bg px-4 py-3 text-sm font-semibold text-critical-text">
          {setupError || offered?.error || shown?.error}
        </p>
      )}

      <div className="flex flex-wrap items-start gap-5">
        <form noValidate onSubmit={save} aria-labelledby="sale-form" className="flex w-full min-w-0 max-w-[440px] flex-[1_1_360px] flex-col gap-3.5 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 id="sale-form" className="m-0 text-lg font-extrabold text-ink">
            {editing ? 'Edit sale' : 'New sale'}
          </h2>
          {duplicate && <DuplicateNote what="sale" />}
          {/* Not a <label>: the date box has its own name. */}
          <div className="flex min-w-0 flex-col gap-1.5 text-[13px] font-extrabold text-ink">
            Date
            {/* Another day has other visits. */}
            <DatePicker value={draft.date} onChange={v => v !== draft.date && change({ date: v, visit: '' })} ariaLabel="Date" className="min-h-[44px] font-medium" />
            {error('date') && <span role="alert" className="font-bold text-critical-text">{error('date')}</span>}
          </div>
          {visits && (
            <Field title={setup.visit} error={error('visit')}>
              <select value={draft.visit} onChange={e => change({ visit: e.target.value })} aria-invalid={!!error('visit')} className={`${box('visit')} pr-9`}>
                <option value="">{setup.saleNeedsVisit ? 'Choose…' : `Not linked to a ${visit}`}</option>
                {keepsVisit && editing?.visit && <option value={draft.visit}>{visitText(editing.visit)}</option>}
                {choices.map(v => (
                  <option key={v.id} value={v.id}>
                    {visitText(v)} · {v.started_at.slice(0, 5)}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {visits && offered && !offered.error && offered.rows.length === 0 && (
            <p role="status" className="m-0 -mt-2 text-[13px] font-semibold text-warning-text">
              Nothing in the {inSentence(setup.forms.sessions.name)} on this day.
            </p>
          )}
          {outlets.length > 0 && !(visits && draft.visit) && (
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
          <fieldset className="m-0 flex flex-wrap gap-x-6 border-0 p-0">
            <legend className="mb-1 p-0 text-[13px] font-extrabold text-ink">Kind</legend>
            {kinds.map(k => (
              <label key={k.id} className="flex min-h-[44px] items-center gap-2.5 text-sm text-ink">
                <input type="radio" name="sale-kind" checked={draft.kind === k.id} onChange={() => change({ kind: k.id })} className="h-[18px] w-[18px] accent-teal-700" />
                {k.title}
              </label>
            ))}
          </fieldset>
          <Field title="Amount" error={error('amount')}>
            <input ref={amountRef} value={draft.amount} onChange={e => change({ amount: e.target.value })} inputMode="decimal" autoComplete="off" aria-invalid={!!error('amount')} className={box('amount')} />
          </Field>
          <Field title="Sold by" error={error('seller')}>
            <select value={draft.seller} onChange={e => change({ seller: e.target.value })} aria-invalid={!!error('seller')} className={`${box('seller')} pr-9`}>
              <option value="">Choose…</option>
              {people
                .filter(p => (p.status === 'active' && canPick(p.id)) || p.id === draft.seller)
                .map(p => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </select>
          </Field>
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

        <section aria-labelledby="saved-sales" className="min-w-0 flex-[3_1_560px] overflow-hidden rounded-xl border border-slate-200 bg-white pt-5 shadow-sm">
          <h2 id="saved-sales" className="m-0 px-5 pb-3.5 text-lg font-extrabold text-ink">
            Saved sales
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[660px] border-collapse text-left">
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
                      {!shown ? 'Loading…' : shown.error ? 'Could not be read.' : `No sales in ${label}.`}
                    </td>
                  </tr>
                ) : (
                  rows.map(r => (
                    <tr key={r.id} className={`border-b border-slate-100 text-[13px] text-slate-700 last:border-0 ${isDuplicate(r) ? 'bg-critical-bg' : ''}`}>
                      <td className="whitespace-nowrap py-3 pl-5 pr-3">{formatAdDate(r.sale_date, system)}</td>
                      {visits && <td className="px-3 py-3">{r.visit ? visitText(r.visit) : '—'}</td>}
                      <td className="px-3 py-3">{kinds.find(k => k.id === r.kind)?.title}</td>
                      <td className="whitespace-nowrap px-3 py-3 font-extrabold tabular-nums text-ink">{money(r.amount)}</td>
                      <td className="px-3 py-3">{nameOf(r.seller_id)}</td>
                      <EnteredBy name={r.entered_by_name} at={r.created_at} />
                      <EditButton label={`Edit the sale of ${money(r.amount)} by ${nameOf(r.seller_id)} on ${formatAdDate(r.sale_date, system)}`} onClick={() => edit(r)} />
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
