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
  SPACE_MAX, TURNAROUNDS_MIGRATION, TURNAROUND_COLUMNS, emptyTurnaround, turnaroundDraft, turnaroundProblem, turnaroundRow, turnaroundWords,
  type TurnaroundDraft, type TurnaroundProblem, type TurnaroundRow,
} from '@/lib/turnaroundLog';
import DatePicker from '@/components/DatePicker';
import { DuplicateNote, ENTRY_BOX, ENTRY_PAGE_SIZE, ENTRY_TH, EditButton, EnteredBy, EntryHeader, Field, FormButtons, FormGate, FormMessages, ListFooter, useStaffAndOutlets } from '@/components/kpi/EntryParts';

// One row each time a room or space is got ready again: who did it, when it was left and when it was ready (always
// after). Who typed a row comes from the database.
export default function TurnaroundLogPage() {
  // useSearchParams needs a Suspense boundary, like the other pages that read the address.
  return (
    <Suspense fallback={null}>
      <FormGate form="turnaround">{setup => <Turnarounds setup={setup} />}</FormGate>
    </Suspense>
  );
}

function Turnarounds({ setup }: { setup: FormSetup }) {
  const title = setup.forms.turnaround.name;
  usePageTitle(title);
  const params = useSearchParams();
  const { system } = useCalendarSystem();
  const today = useMemo(nepalTodayIso, []);
  const { people, outlets, error: setupError, canPick } = useStaffAndOutlets();
  const words = turnaroundWords(setup.type, setup.people);
  const listName = `the ${inSentence(title)}`;

  const [draft, setDraft] = useState<TurnaroundDraft>(() => emptyTurnaround(today));
  const [editing, setEditing] = useState<TurnaroundRow | null>(null);
  const [problem, setProblem] = useState<TurnaroundProblem | null>(null);
  const [formError, setFormError] = useState('');
  const [duplicate, setDuplicate] = useState<TurnaroundDraft | null>(null);
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const spaceRef = useRef<HTMLInputElement>(null);

  const [anchor, setAnchor] = useState(() => parseMonthParam(params.get('date')) ?? todayAnchor());
  const [page, setPage] = useState(0);
  const [list, setList] = useState<{ key: string; rows: TurnaroundRow[]; total: number; error: string } | null>(null);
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
        .from('kpi_turnarounds')
        .select(TURNAROUND_COLUMNS, { count: 'exact' })
        .gte('turn_date', start)
        .lte('turn_date', end)
        .order('turn_date', { ascending: false })
        .order('left_at', { ascending: false })
        .range(page * ENTRY_PAGE_SIZE, page * ENTRY_PAGE_SIZE + ENTRY_PAGE_SIZE - 1);
      if (!live) return;
      setList({
        key: `${start}|${end}|${page}`,
        rows: (data as TurnaroundRow[] | null) ?? [],
        total: count ?? 0,
        error: error ? loadProblem(listName, error, TURNAROUNDS_MIGRATION) : '',
      });
    })();
    return () => {
      live = false;
    };
  }, [start, end, page, reloadKey, listName]);

  const nameOf = (id: string) => people.find(p => p.id === id)?.name ?? '—';

  function change(next: Partial<TurnaroundDraft>) {
    setDraft(d => ({ ...d, ...next }));
    setProblem(null);
    setDuplicate(null);
    setFormError('');
    setNotice('');
  }

  function reset(next: TurnaroundDraft = emptyTurnaround(today)) {
    setDraft(next);
    setEditing(null);
    setProblem(null);
    setDuplicate(null);
    setFormError('');
  }

  function edit(row: TurnaroundRow) {
    reset(turnaroundDraft(row));
    setEditing(row);
    setNotice('');
    spaceRef.current?.focus();
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setNotice('');
    setFormError('');
    setDuplicate(null);
    const found = turnaroundProblem(draft, today, outlets.length > 0, words);
    setProblem(found);
    if (found) return;
    setSaving(true);
    const row = turnaroundRow(draft);
    const { data, error } = editing
      ? await supabase.from('kpi_turnarounds').update(row).eq('id', editing.id).select('id')
      : await supabase.from('kpi_turnarounds').insert(row).select('id');
    setSaving(false);
    if (error) {
      if (error.code === '23505') setDuplicate(draft);
      else setFormError(isMissingTable(error) ? loadProblem(listName, error, TURNAROUNDS_MIGRATION) : `Could not save: ${error.message}`);
      return;
    }
    if (!data?.length) {
      setFormError('Nothing was saved: you may not have permission to change this turnaround.');
      return;
    }
    setNotice(`Saved: ${row.space} · ${formatAdDate(draft.date, system)} · ${draft.left} to ${draft.ready}.`);
    // Ready for the next line of the paper log: the day, the branch and the person usually stay.
    reset({ ...emptyTurnaround(draft.date), branch: draft.branch, person: draft.person });
    setAnchor(parseMonthParam(draft.date) ?? todayAnchor());
    setPage(0);
    setReloadKey(k => k + 1);
    spaceRef.current?.focus();
  }

  const error = (field: keyof TurnaroundDraft) => (problem?.field === field ? problem.message : '');
  const box = (field: keyof TurnaroundDraft) => `${ENTRY_BOX} ${error(field) ? 'border-critical' : 'border-slate-300'}`;
  // The same person, day, time left and space, however it was capitalised.
  const isDuplicate = (r: TurnaroundRow) =>
    !!duplicate &&
    r.employee_id === duplicate.person &&
    r.turn_date === duplicate.date &&
    r.left_at.slice(0, 5) === duplicate.left &&
    r.space.trim().toLowerCase() === duplicate.space.trim().toLowerCase();
  const rows = shown?.rows ?? [];
  const headings = ['Date', words.space, words.person, `${words.left} · ready`, 'Entered by'];

  const time = (field: 'left' | 'ready', name: string) => (
    <Field title={name} error={error(field)}>
      <input type="time" value={draft[field]} onChange={e => change({ [field]: e.target.value })} aria-invalid={!!error(field)} className={box(field)} />
    </Field>
  );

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
        <form noValidate onSubmit={save} aria-labelledby="turnaround-form" className="flex w-full min-w-0 max-w-[440px] flex-[1_1_360px] flex-col gap-3.5 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 id="turnaround-form" className="m-0 text-lg font-extrabold text-ink">
            {editing ? 'Edit turnaround' : 'New turnaround'}
          </h2>
          {duplicate && <DuplicateNote what="turnaround" />}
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
            <Field title={words.space} error={error('space')}>
              <input ref={spaceRef} value={draft.space} onChange={e => change({ space: e.target.value })} maxLength={SPACE_MAX} autoComplete="off" aria-invalid={!!error('space')} className={box('space')} />
            </Field>
            <Field title={words.person} error={error('person')}>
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
            {time('left', words.left)}
            {time('ready', 'Ready at')}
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

        <section aria-labelledby="saved-turnarounds" className="min-w-0 flex-[3_1_560px] overflow-hidden rounded-xl border border-slate-200 bg-white pt-5 shadow-sm">
          <h2 id="saved-turnarounds" className="m-0 px-5 pb-3.5 text-lg font-extrabold text-ink">
            Saved turnarounds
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
                      {!shown ? 'Loading…' : shown.error ? 'Could not be read.' : `No turnarounds in ${label}.`}
                    </td>
                  </tr>
                ) : (
                  rows.map(r => (
                    <tr key={r.id} className={`border-b border-slate-100 text-[13px] text-slate-700 last:border-0 ${isDuplicate(r) ? 'bg-critical-bg' : ''}`}>
                      <td className="whitespace-nowrap py-3 pl-5 pr-3">{formatAdDate(r.turn_date, system)}</td>
                      <td className="px-3 py-3 font-extrabold text-ink">{r.space}</td>
                      <td className="px-3 py-3">{nameOf(r.employee_id)}</td>
                      <td className="whitespace-nowrap px-3 py-3 tabular-nums">
                        {r.left_at.slice(0, 5)} · {r.ready_at.slice(0, 5)}
                      </td>
                      <EnteredBy name={r.entered_by_name} at={r.created_at} />
                      <EditButton label={`Edit the turnaround of ${r.space} on ${formatAdDate(r.turn_date, system)} at ${r.left_at.slice(0, 5)}`} onClick={() => edit(r)} />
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
