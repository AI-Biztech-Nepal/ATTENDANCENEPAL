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
import { SETUP_MIGRATION, type FormSetup } from '@/lib/kpiForms';
import {
  AUDITS_MIGRATION, AUDIT_COLUMNS, CHECKLIST_COLUMNS, ITEM_MAX, MAX_ITEMS, NAME_MAX, auditDraft, auditProblem, auditRow, checklistDraft, earnedProblem, emptyAudit, readChecklist,
  type AuditDraft, type AuditProblem, type AuditRow, type Checklist, type ChecklistDraft,
} from '@/lib/auditLog';
import { useMyEmployeeId } from '@/lib/useMyKpi';
import DatePicker from '@/components/DatePicker';
import { DuplicateNote, ENTRY_BOX, ENTRY_PAGE_SIZE, ENTRY_TH, EditButton, EnteredBy, EntryHeader, Field, FormButtons, FormGate, FormMessages, ListFooter, useEntryScope, useStaffAndOutlets } from '@/components/kpi/EntryParts';

const CARD = 'flex min-w-0 flex-col gap-3.5 rounded-xl border border-slate-200 bg-white p-6 shadow-sm';
const OUTLINE_BUTTON = 'min-h-[44px] rounded-[10px] border border-teal-700 bg-white px-[18px] text-sm font-extrabold text-teal-700 hover:bg-teal-50';

// The company's own checklists, typed in from paper: pick one, score each item (never above its points possible), save.
// Who typed a check and when, and its totals, come from the database. Months are not locked yet, so every date up to
// today can be typed.
export default function ChecklistPage() {
  // useSearchParams needs a Suspense boundary, like the other pages that read the address.
  return (
    <Suspense fallback={null}>
      <FormGate form="audits">{setup => <Checklists setup={setup} />}</FormGate>
    </Suspense>
  );
}

function Checklists({ setup }: { setup: FormSetup }) {
  usePageTitle(setup.forms.audits.name);
  const params = useSearchParams();
  const { system } = useCalendarSystem();
  const today = useMemo(nepalTodayIso, []);
  const { people, outlets, error: setupError } = useStaffAndOutlets();
  // An outlet manager writes checks down; the checklists themselves stay the Admin's.
  const { outlet: asManager } = useEntryScope();
  const me = useMyEmployeeId();

  // Null until read.
  const [checklists, setChecklists] = useState<Checklist[] | null>(null);
  const [checklistError, setChecklistError] = useState('');
  const [chosen, setChosen] = useState('');
  // The editor: for a new checklist, or the one being shown.
  const [writing, setWriting] = useState<'new' | 'edit' | null>(null);
  const current = checklists?.find(c => c.kind === chosen) ?? checklists?.[0] ?? null;
  const kind = current?.kind ?? '';

  const [draft, setDraft] = useState<AuditDraft>(() => emptyAudit(today));
  const [editing, setEditing] = useState<AuditRow | null>(null);
  const [problem, setProblem] = useState<AuditProblem | null>(null);
  const [formError, setFormError] = useState('');
  const [duplicate, setDuplicate] = useState<AuditDraft | null>(null);
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const personRef = useRef<HTMLSelectElement>(null);

  const [anchor, setAnchor] = useState(() => parseMonthParam(params.get('date')) ?? todayAnchor());
  const [page, setPage] = useState(0);
  const [list, setList] = useState<{ key: string; rows: AuditRow[]; total: number; error: string } | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const { start, end } = useMemo(() => monthDateRange(system, anchor), [system, anchor]);
  const label = useMemo(() => buildMonth(system, anchor).label, [system, anchor]);
  const otherSpan = useMemo(() => otherCalendarSpan(system, start, end), [system, start, end]);
  const listKey = `${kind}|${start}|${end}|${page}`;
  const shown = list?.key === listKey ? list : null;

  useEffect(() => {
    supabase
      .from('kpi_checklists')
      .select(CHECKLIST_COLUMNS)
      .order('created_at', { ascending: true })
      .order('name', { ascending: true })
      .then(({ data, error }) => {
        // 42703: the columns the any-company migration adds are not there yet.
        if (error) setChecklistError(error.code === '42703' ? `The checklists are not set up in the database yet (run ${SETUP_MIGRATION}).` : loadProblem('the checklists', error, AUDITS_MIGRATION));
        setChecklists((data as Checklist[] | null) ?? []);
      });
  }, []);

  useEffect(() => {
    if (!kind) return;
    let live = true;
    (async () => {
      const { data, count, error } = await supabase
        .from('kpi_audits')
        .select(AUDIT_COLUMNS, { count: 'exact' })
        .eq('kind', kind)
        .gte('audit_date', start)
        .lte('audit_date', end)
        .order('audit_date', { ascending: false })
        .order('created_at', { ascending: false })
        .range(page * ENTRY_PAGE_SIZE, page * ENTRY_PAGE_SIZE + ENTRY_PAGE_SIZE - 1);
      if (!live) return;
      setList({
        key: `${kind}|${start}|${end}|${page}`,
        rows: (data as AuditRow[] | null) ?? [],
        total: count ?? 0,
        error: error ? loadProblem('the checks', error, AUDITS_MIGRATION) : '',
      });
    })();
    return () => {
      live = false;
    };
  }, [kind, start, end, page, reloadKey]);

  const nameOf = (id: string) => people.find(p => p.id === id)?.name ?? '—';
  const branchName = (id: string | null) => outlets.find(o => o.id === id)?.name ?? '';
  const who = current?.who ?? '';
  // A saved check is corrected against the items it was scored on, not today's checklist.
  const lines = editing ? editing.lines.map(l => ({ item: l.item, possible: l.possible })) : (current?.items ?? []).map(c => ({ item: c.item, possible: c.points }));

  function touched() {
    setProblem(null);
    setDuplicate(null);
    setFormError('');
    setNotice('');
  }

  function change(field: 'date' | 'outlet' | 'person', value: string) {
    setDraft(d => ({ ...d, [field]: value }));
    touched();
  }

  function score(i: number, value: string) {
    setDraft(d => {
      const earned = [...d.earned];
      earned[i] = value;
      return { ...d, earned };
    });
    touched();
  }

  function reset(next: AuditDraft = emptyAudit(today)) {
    setDraft(next);
    setEditing(null);
    setProblem(null);
    setDuplicate(null);
    setFormError('');
  }

  function open(next: string) {
    setChosen(next);
    reset({ ...emptyAudit(draft.date), outlet: draft.outlet });
    setWriting(null);
    setNotice('');
    setPage(0);
  }

  function write(what: 'new' | 'edit') {
    setWriting(what);
    setNotice('');
  }

  function edit(row: AuditRow) {
    reset(auditDraft(row));
    setEditing(row);
    setWriting(null);
    setNotice('');
    personRef.current?.focus();
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (saving || !current) return;
    setNotice('');
    setFormError('');
    setDuplicate(null);
    const found = auditProblem(draft, lines, today, outlets.length > 0, who);
    setProblem(found);
    if (found) return;
    setSaving(true);
    const row = auditRow(current.kind, draft, lines);
    const { data, error } = editing
      ? await supabase.from('kpi_audits').update(row).eq('id', editing.id).select('id')
      : await supabase.from('kpi_audits').insert(row).select('id');
    setSaving(false);
    if (error) {
      if (error.code === '23505') setDuplicate(draft);
      else setFormError(isMissingTable(error) ? loadProblem('the checks', error, AUDITS_MIGRATION) : `Could not save: ${error.message}`);
      return;
    }
    if (!data?.length) {
      setFormError('Nothing was saved: you may not have permission to change this check.');
      return;
    }
    setNotice(`Saved: ${nameOf(draft.person)} · ${formatAdDate(draft.date, system)}.`);
    // Ready for the next paper checklist: the day and the branch stay.
    reset({ ...emptyAudit(draft.date), outlet: draft.outlet });
    setAnchor(parseMonthParam(draft.date) ?? todayAnchor());
    setPage(0);
    setReloadKey(k => k + 1);
    personRef.current?.focus();
  }

  const error = (field: 'date' | 'outlet' | 'person') => (problem?.field === field ? problem.message : '');
  const box = (wrong: boolean) => `${ENTRY_BOX} ${wrong ? 'border-critical' : 'border-slate-300'}`;
  // Once a day for each branch, or for each person, as the checklist says.
  const isDuplicate = (r: AuditRow) =>
    !!duplicate && r.audit_date === duplicate.date && (current?.once_per === 'branch' ? !!duplicate.outlet && r.branch_id === duplicate.outlet : r.employee_id === duplicate.person);
  const rows = shown?.rows ?? [];
  const problemText = setupError || checklistError || shown?.error;
  const tab = (on: boolean) => `-mb-px min-h-[48px] border-b-[3px] px-0.5 text-sm ${on ? 'border-teal-700 font-extrabold text-teal-700' : 'border-transparent font-bold text-slate-600 hover:text-ink'}`;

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

      {current && (
        <div role="group" aria-label="Your checklists" className="flex flex-wrap items-center gap-x-7 border-b border-slate-200">
          {checklists!.map(c => {
            const on = writing !== 'new' && c.kind === kind;
            return (
              <button key={c.kind} type="button" aria-pressed={on} onClick={() => !on && open(c.kind)} className={tab(on)}>
                {c.name}
              </button>
            );
          })}
          {!asManager && (
            <button type="button" aria-pressed={writing === 'new'} onClick={() => write('new')} className={writing === 'new' ? tab(true) : '-mb-px min-h-[48px] border-b-[3px] border-transparent px-0.5 text-sm font-extrabold text-teal-700 hover:text-teal-800'}>
              + New checklist
            </button>
          )}
        </div>
      )}

      {problemText && (
        <p role="alert" className="m-0 rounded-xl border border-critical/30 bg-critical-bg px-4 py-3 text-sm font-semibold text-critical-text">
          {problemText}
        </p>
      )}

      {!checklists ? (
        <p className="m-0 text-sm text-slate-600">Loading…</p>
      ) : writing ? (
        <ChecklistEditor
          key={writing === 'new' ? 'new' : kind}
          saved={writing === 'edit' ? current : null}
          hasBranches={outlets.length > 0}
          onCancel={() => setWriting(null)}
          onSaved={next => {
            setChecklists(all => (all?.some(c => c.kind === next.kind) ? all.map(c => (c.kind === next.kind ? next : c)) : [...(all ?? []), next]));
            open(next.kind);
            setNotice('Checklist saved.');
          }}
        />
      ) : !current ? (
        <div className={`${CARD} items-start`}>
          <h2 className="m-0 text-lg font-extrabold text-ink">No checklists yet</h2>
          {asManager ? (<p className="m-0 text-sm text-slate-600">Your Admin sets the checklists up.</p>) : (
          <button type="button" disabled={!!checklistError} onClick={() => write('new')} className={`${OUTLINE_BUTTON} disabled:opacity-60`}>
            Create a checklist
          </button>
          )}
        </div>
      ) : (
        <div className="flex flex-wrap items-start gap-5">
          <form noValidate onSubmit={save} aria-labelledby="check-form" className={`${CARD} w-full flex-[3_1_520px]`}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 id="check-form" className="m-0 text-lg font-extrabold text-ink">
                {editing ? `Edit ${current.name}` : current.name}
              </h2>
              {!editing && !asManager && (
                <button type="button" onClick={() => write('edit')} className={OUTLINE_BUTTON}>
                  Edit checklist
                </button>
              )}
            </div>
            {duplicate && <DuplicateNote what="check" />}
            <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-3">
              {/* Not a <label>: the date box has its own name. */}
              <div className="flex min-w-0 flex-col gap-1.5 text-[13px] font-extrabold text-ink">
                Date
                <DatePicker value={draft.date} onChange={v => change('date', v)} ariaLabel="Date" className="min-h-[44px] font-medium" />
                {error('date') && <span role="alert" className="font-bold text-critical-text">{error('date')}</span>}
              </div>
              {outlets.length > 0 && (
                <Field title="Branch" error={error('outlet')}>
                  <select value={draft.outlet} onChange={e => change('outlet', e.target.value)} aria-invalid={!!error('outlet')} className={`${box(!!error('outlet'))} pr-9`}>
                    <option value="">Choose…</option>
                    {outlets.map(o => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              <Field title={who} error={error('person')}>
                <select ref={personRef} value={draft.person} onChange={e => change('person', e.target.value)} aria-invalid={!!error('person')} className={`${box(!!error('person'))} pr-9`}>
                  <option value="">Choose…</option>
                  {people
                    // A manager does not write down a check about themselves.
                    .filter(p => (p.status === 'active' || p.id === draft.person) && !(asManager && p.id === me))
                    .map(p => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                </select>
              </Field>
            </div>
            <div className="overflow-x-auto rounded-[10px] border border-slate-200">
              <table className="w-full min-w-[440px] border-collapse text-left">
                <thead>
                  <tr className="bg-slate-50">
                    <th scope="col" className={ENTRY_TH}>Checklist item</th>
                    <th scope="col" className={`${ENTRY_TH} w-[130px]`}>Points possible</th>
                    <th scope="col" className={`${ENTRY_TH} w-[150px]`}>Points earned</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l, i) => {
                    const text = draft.earned[i] ?? '';
                    // Too many points shows as it is typed; an empty box only once Save is pressed.
                    const wrong = problem?.field === i ? problem.message : earnedProblem(text, l.possible);
                    return (
                      <tr key={i} className="border-t border-slate-100 align-top text-[13px] text-slate-700">
                        <td className="py-3 pl-5 pr-3 leading-[44px]">
                          <span className="inline-block align-middle leading-snug">{l.item}</span>
                        </td>
                        <td className="px-3 py-3 font-extrabold leading-[44px] tabular-nums text-ink">{l.possible}</td>
                        <td className="px-3 py-3">
                          <input
                            value={text}
                            onChange={e => score(i, e.target.value)}
                            inputMode="numeric"
                            autoComplete="off"
                            aria-label={`Points earned for ${l.item}`}
                            aria-invalid={!!wrong}
                            className={box(!!wrong)}
                          />
                          {wrong && (
                            <span role="alert" className="mt-1 block text-xs font-extrabold text-critical-text">
                              {wrong}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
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

          <section aria-labelledby="saved-checks" className="min-w-0 flex-[2_1_440px] overflow-hidden rounded-xl border border-slate-200 bg-white pt-5 shadow-sm">
            <h2 id="saved-checks" className="m-0 px-5 pb-3.5 text-lg font-extrabold text-ink">
              Saved checks
            </h2>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[440px] border-collapse text-left">
                <thead>
                  <tr className="border-y border-slate-200 bg-slate-50">
                    {['Date', who, 'Points', 'Entered by'].map((h, i) => (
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
                      <td colSpan={5} className="px-5 py-10 text-center text-sm text-slate-600">
                        {!shown ? 'Loading…' : shown.error ? 'Could not be read.' : `No checks in ${label}.`}
                      </td>
                    </tr>
                  ) : (
                    rows.map(r => (
                      <tr key={r.id} className={`border-b border-slate-100 text-[13px] text-slate-700 last:border-0 ${isDuplicate(r) ? 'bg-critical-bg' : ''}`}>
                        <td className="whitespace-nowrap py-3 pl-5 pr-3">{formatAdDate(r.audit_date, system)}</td>
                        <td className="px-3 py-3">
                          {nameOf(r.employee_id)}
                          {current.once_per === 'branch' && branchName(r.branch_id) && <span className="block text-xs text-slate-600">{branchName(r.branch_id)}</span>}
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 font-extrabold tabular-nums text-ink">
                          {r.points_earned} of {r.points_possible}
                        </td>
                        <EnteredBy name={r.entered_by_name} at={r.created_at} />
                        <EditButton label={`Edit the check of ${nameOf(r.employee_id)} on ${formatAdDate(r.audit_date, system)}`} onClick={() => edit(r)} />
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <ListFooter page={page} shown={rows.length} total={shown?.total ?? 0} onPage={setPage} />
          </section>
        </div>
      )}
    </div>
  );
}

/** A checklist of the company's own: its name, who is checked, how often, and its items with the points possible. */
function ChecklistEditor({ saved, hasBranches, onCancel, onSaved }: { saved: Checklist | null; hasBranches: boolean; onCancel: () => void; onSaved: (c: Checklist) => void }) {
  const [draft, setDraft] = useState<ChecklistDraft>(() => checklistDraft(saved));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const change = (next: Partial<ChecklistDraft>) => {
    setDraft(d => ({ ...d, ...next }));
    setError('');
  };
  const setRow = (i: number, field: 'item' | 'points', value: string) => change({ rows: draft.rows.map((r, n) => (n === i ? { ...r, [field]: value } : r)) });

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    const { value, problem } = readChecklist(draft);
    if (!value) {
      setError(problem);
      return;
    }
    setSaving(true);
    // The company, and a new checklist's key, are the database's to fill in.
    const { data, error: failed } = saved
      ? await supabase.from('kpi_checklists').update(value).eq('kind', saved.kind).select('kind')
      : await supabase.from('kpi_checklists').insert(value).select('kind');
    setSaving(false);
    if (failed) {
      setError(
        failed.code === '23505'
          ? 'A checklist with that name already exists.'
          : failed.code === 'PGRST204' || isMissingTable(failed)
            ? `The checklists are not set up in the database yet (run ${SETUP_MIGRATION}).`
            : `Could not save: ${failed.message}`
      );
      return;
    }
    const kind = (data as { kind: string }[] | null)?.[0]?.kind;
    if (!kind) {
      setError('Nothing was saved: you may not have permission to change the checklist.');
      return;
    }
    onSaved({ kind, ...value });
  }

  return (
    <form noValidate onSubmit={save} aria-labelledby="checklist-form" className={`${CARD} max-w-[760px]`}>
      <h2 id="checklist-form" className="m-0 text-lg font-extrabold text-ink">
        {saved ? `Edit checklist` : 'New checklist'}
      </h2>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field title="Checklist name" error="">
          <input value={draft.name} onChange={e => change({ name: e.target.value })} maxLength={NAME_MAX} className={`${ENTRY_BOX} border-slate-300`} />
        </Field>
        <Field title="Who is checked" error="">
          <input value={draft.who} onChange={e => change({ who: e.target.value })} maxLength={NAME_MAX} className={`${ENTRY_BOX} border-slate-300`} />
        </Field>
      </div>
      {hasBranches && (
        <fieldset className="m-0 flex flex-wrap gap-x-6 border-0 p-0">
          <legend className="mb-1 p-0 text-[13px] font-extrabold text-ink">How often</legend>
          {(
            [
              ['person', 'One per person per day'],
              ['branch', 'One per branch per day'],
            ] as const
          ).map(([value, title]) => (
            <label key={value} className="flex min-h-[44px] items-center gap-2.5 text-sm text-ink">
              <input type="radio" name="how-often" checked={draft.once_per === value} onChange={() => change({ once_per: value })} className="h-[18px] w-[18px] accent-teal-700" />
              {title}
            </label>
          ))}
        </fieldset>
      )}
      <div className="flex flex-col gap-2.5">
        <span className="text-[13px] font-extrabold text-ink">Items and points possible</span>
        {draft.rows.map((r, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2">
            <input value={r.item} onChange={e => setRow(i, 'item', e.target.value)} maxLength={ITEM_MAX} placeholder="Item" aria-label={`Item ${i + 1}`} className={`${ENTRY_BOX} flex-[1_1_220px] border-slate-300`} />
            <input value={r.points} onChange={e => setRow(i, 'points', e.target.value)} inputMode="numeric" placeholder="Points" aria-label={`Points possible for item ${i + 1}`} className={`${ENTRY_BOX} !w-24 border-slate-300`} />
            <button
              type="button"
              disabled={draft.rows.length === 1}
              onClick={() => change({ rows: draft.rows.filter((_, n) => n !== i) })}
              aria-label={`Remove item ${i + 1}`}
              className="min-h-[44px] px-2 text-[13px] font-bold text-critical-text hover:underline disabled:opacity-40"
            >
              Remove
            </button>
          </div>
        ))}
      </div>
      <button type="button" disabled={draft.rows.length >= MAX_ITEMS} onClick={() => change({ rows: [...draft.rows, { item: '', points: '' }] })} className={`${OUTLINE_BUTTON} self-start disabled:opacity-60`}>
        Add item
      </button>
      <FormMessages error={error} notice="" />
      <FormButtons cancel="Cancel" onCancel={onCancel} save="Save checklist" saving={saving} />
    </form>
  );
}
