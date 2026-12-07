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
  TRAINING_COLUMNS, TRAINING_MIGRATION, emptyTraining, hoursText, peopleText, sameTraining, trainingDraft, trainingProblem, trainingRow,
  type TrainingDraft, type TrainingProblem, type TrainingRow,
} from '@/lib/trainingLog';
import DatePicker from '@/components/DatePicker';
import { DuplicateNote, ENTRY_BOX, ENTRY_PAGE_SIZE, ENTRY_TH, EditButton, EnteredBy, EntryHeader, Field, FormButtons, FormGate, FormMessages, ListFooter, useStaffAndOutlets } from '@/components/kpi/EntryParts';

// How many names a saved row spells out, and how long the staff list gets before it has a box to search it.
const NAMES_SHOWN = 6;
const SEARCH_FROM = 9;

// One row each time training is given: the day, its hours and who attended. The same day, branch, hours and people is one
// training. Who typed a row comes from the database.
export default function TrainingPage() {
  // useSearchParams needs a Suspense boundary, like the other pages that read the address.
  return (
    <Suspense fallback={null}>
      <FormGate form="training">{setup => <Training setup={setup} />}</FormGate>
    </Suspense>
  );
}

function Training({ setup }: { setup: FormSetup }) {
  const title = setup.forms.training.name;
  usePageTitle(title);
  const params = useSearchParams();
  const { system } = useCalendarSystem();
  const today = useMemo(nepalTodayIso, []);
  const { people, outlets, error: setupError, canPick } = useStaffAndOutlets();
  const listName = `the ${inSentence(title)}`;

  const [draft, setDraft] = useState<TrainingDraft>(() => emptyTraining(today));
  const [find, setFind] = useState('');
  const [editing, setEditing] = useState<TrainingRow | null>(null);
  const [problem, setProblem] = useState<TrainingProblem | null>(null);
  const [formError, setFormError] = useState('');
  const [duplicate, setDuplicate] = useState<TrainingDraft | null>(null);
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const hoursRef = useRef<HTMLInputElement>(null);

  const [anchor, setAnchor] = useState(() => parseMonthParam(params.get('date')) ?? todayAnchor());
  const [page, setPage] = useState(0);
  const [list, setList] = useState<{ key: string; rows: TrainingRow[]; total: number; error: string } | null>(null);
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
        .from('kpi_training')
        .select(TRAINING_COLUMNS, { count: 'exact' })
        .gte('training_date', start)
        .lte('training_date', end)
        .order('training_date', { ascending: false })
        .order('created_at', { ascending: false })
        .range(page * ENTRY_PAGE_SIZE, page * ENTRY_PAGE_SIZE + ENTRY_PAGE_SIZE - 1);
      if (!live) return;
      setList({
        key: `${start}|${end}|${page}`,
        rows: (data as TrainingRow[] | null) ?? [],
        total: count ?? 0,
        error: error ? loadProblem(listName, error, TRAINING_MIGRATION) : '',
      });
    })();
    return () => {
      live = false;
    };
  }, [start, end, page, reloadKey, listName]);

  // A dash while the staff list is still being read, so nobody looks removed.
  const nameOf = (id: string) => people.find(p => p.id === id)?.name ?? (people.length ? 'Removed person' : '—');
  const branchName = (id: string | null) => outlets.find(o => o.id === id)?.name ?? '';
  const namesOf = (ids: string[]) => {
    const names = ids.map(nameOf).sort((a, b) => a.localeCompare(b));
    return names.length > NAMES_SHOWN ? `${names.slice(0, NAMES_SHOWN).join(', ')} and ${names.length - NAMES_SHOWN} more` : names.join(', ');
  };

  // Everyone active, anyone already ticked, and (first) ticked people no longer on the staff list, so they can be seen.
  const staff = people.filter(p => (p.status === 'active' && canPick(p.id)) || draft.people.includes(p.id));
  const gone = people.length ? draft.people.filter(id => !people.some(p => p.id === id)).map(id => ({ id, name: 'Removed person' })) : [];
  const sought = find.trim().toLowerCase();
  const choices = [...gone, ...staff].filter(p => p.name.toLowerCase().includes(sought));

  function change(next: Partial<TrainingDraft>) {
    setDraft(d => ({ ...d, ...next }));
    setProblem(null);
    setDuplicate(null);
    setFormError('');
    setNotice('');
  }

  const tick = (id: string) => change({ people: draft.people.includes(id) ? draft.people.filter(p => p !== id) : [...draft.people, id] });

  function reset(next: TrainingDraft = emptyTraining(today)) {
    setDraft(next);
    setFind('');
    setEditing(null);
    setProblem(null);
    setDuplicate(null);
    setFormError('');
  }

  function edit(row: TrainingRow) {
    reset(trainingDraft(row));
    setEditing(row);
    setNotice('');
    hoursRef.current?.focus();
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setNotice('');
    setFormError('');
    setDuplicate(null);
    const found = trainingProblem(draft, today, outlets.length > 0);
    setProblem(found);
    if (found) return;
    setSaving(true);
    const row = trainingRow(draft);
    const { data, error } = editing
      ? await supabase.from('kpi_training').update(row).eq('id', editing.id).select('id')
      : await supabase.from('kpi_training').insert(row).select('id');
    setSaving(false);
    if (error) {
      if (error.code === '23505') setDuplicate(draft);
      else setFormError(isMissingTable(error) ? loadProblem(listName, error, TRAINING_MIGRATION) : `Could not save: ${error.message}`);
      return;
    }
    if (!data?.length) {
      setFormError('Nothing was saved: you may not have permission to change this training.');
      return;
    }
    setNotice(`Saved: ${hoursText(row.hours!)} · ${peopleText(row.employee_ids.length)} · ${formatAdDate(draft.date, system)}.`);
    // Ready for the next sheet: the day and the branch usually stay.
    reset({ ...emptyTraining(draft.date), branch: draft.branch });
    setAnchor(parseMonthParam(draft.date) ?? todayAnchor());
    setPage(0);
    setReloadKey(k => k + 1);
    hoursRef.current?.focus();
  }

  const error = (field: keyof TrainingDraft) => (problem?.field === field ? problem.message : '');
  const box = (field: keyof TrainingDraft) => `${ENTRY_BOX} ${error(field) ? 'border-critical' : 'border-slate-300'}`;
  const rows = shown?.rows ?? [];
  const headings = ['Date', 'Hours', 'Who attended', 'Entered by'];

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
        <form noValidate onSubmit={save} aria-labelledby="training-form" className="flex w-full min-w-0 max-w-[440px] flex-[1_1_360px] flex-col gap-3.5 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 id="training-form" className="m-0 text-lg font-extrabold text-ink">
            {editing ? 'Edit training' : 'New training'}
          </h2>
          {duplicate && <DuplicateNote what="training" />}
          <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2">
            {/* Not a <label>: the date box has its own name. */}
            <div className="flex min-w-0 flex-col gap-1.5 text-[13px] font-extrabold text-ink">
              Date
              <DatePicker value={draft.date} onChange={v => v !== draft.date && change({ date: v })} ariaLabel="Date" className="min-h-[44px] font-medium" />
              {error('date') && <span role="alert" className="font-bold text-critical-text">{error('date')}</span>}
            </div>
            <Field title="Hours" error={error('hours')}>
              <input ref={hoursRef} value={draft.hours} onChange={e => change({ hours: e.target.value })} inputMode="decimal" autoComplete="off" aria-invalid={!!error('hours')} className={box('hours')} />
            </Field>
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
          <fieldset className="m-0 flex min-w-0 flex-col gap-1.5 border-0 p-0">
            <legend className="mb-1.5 p-0 text-[13px] font-extrabold text-ink">
              Who attended{draft.people.length > 0 && ` · ${peopleText(draft.people.length)}`}
            </legend>
            {staff.length >= SEARCH_FROM && (
              <input
                type="search"
                value={find}
                onChange={e => setFind(e.target.value)}
                // Enter here is for searching, not for saving the training.
                onKeyDown={e => e.key === 'Enter' && e.preventDefault()}
                aria-label="Find a person"
                placeholder="Find a person"
                className={`${ENTRY_BOX} border-slate-300`}
              />
            )}
            <div className={`max-h-64 overflow-y-auto rounded-lg border px-3 py-1 ${error('people') ? 'border-critical' : 'border-slate-300'}`}>
              {choices.map(p => (
                <label key={p.id} className="flex min-h-[44px] items-center gap-2.5 text-sm font-medium text-ink">
                  <input type="checkbox" checked={draft.people.includes(p.id)} onChange={() => tick(p.id)} className="h-[18px] w-[18px] shrink-0 accent-teal-700" />
                  {p.name}
                </label>
              ))}
              {choices.length === 0 && <p className="m-0 py-3 text-sm text-slate-600">{sought ? 'No one by that name.' : 'No employees to pick.'}</p>}
            </div>
            {error('people') && <span role="alert" className="text-[13px] font-bold text-critical-text">{error('people')}</span>}
          </fieldset>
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

        <section aria-labelledby="saved-training" className="min-w-0 flex-[3_1_560px] overflow-hidden rounded-xl border border-slate-200 bg-white pt-5 shadow-sm">
          <h2 id="saved-training" className="m-0 px-5 pb-3.5 text-lg font-extrabold text-ink">
            Saved training
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[600px] border-collapse text-left">
              <thead>
                <tr className="border-y border-slate-200 bg-slate-50">
                  {headings.map(h => (
                    <th key={h} scope="col" className={ENTRY_TH}>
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
                      {!shown ? 'Loading…' : shown.error ? 'Could not be read.' : `No training in ${label}.`}
                    </td>
                  </tr>
                ) : (
                  rows.map(r => (
                    <tr key={r.id} className={`border-b border-slate-100 text-[13px] text-slate-700 last:border-0 ${duplicate && sameTraining(r, duplicate) ? 'bg-critical-bg' : ''}`}>
                      <td className="whitespace-nowrap py-3 pl-5 pr-3">{formatAdDate(r.training_date, system)}</td>
                      <td className="px-3 py-3 font-extrabold text-ink">
                        <span className="whitespace-nowrap">{hoursText(r.hours)}</span>
                        {branchName(r.branch_id) && <span className="block text-xs font-normal text-slate-600">{branchName(r.branch_id)}</span>}
                      </td>
                      <td className="min-w-[180px] px-3 py-3">
                        <span className="block font-extrabold text-ink">{peopleText(r.employee_ids.length)}</span>
                        <span className="block text-xs text-slate-600">{namesOf(r.employee_ids)}</span>
                      </td>
                      <EnteredBy name={r.entered_by_name} at={r.created_at} />
                      <EditButton label={`Edit the training of ${formatAdDate(r.training_date, system)}, ${hoursText(r.hours)}`} onClick={() => edit(r)} />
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
