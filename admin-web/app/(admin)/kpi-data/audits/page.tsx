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
import {
  AUDITS_MIGRATION, AUDIT_COLUMNS, AUDIT_KINDS, ITEM_MAX, MAX_ITEMS, auditDraft, auditProblem, auditRow, earnedProblem, emptyAudit, readChecklist,
  type AuditDraft, type AuditKind, type AuditProblem, type AuditRow, type ChecklistDraft, type ChecklistItem,
} from '@/lib/auditLog';
import DatePicker from '@/components/DatePicker';
import { DuplicateNote, ENTRY_BOX, ENTRY_PAGE_SIZE, ENTRY_TH, EditButton, EnteredBy, EntryHeader, Field, FormButtons, FormMessages, ListFooter, useStaffAndOutlets } from '@/components/kpi/EntryParts';

const CARD = 'flex min-w-0 flex-col gap-3.5 rounded-xl border border-slate-200 bg-white p-6 shadow-sm';
const OUTLINE_BUTTON = 'min-h-[44px] rounded-[10px] border border-teal-700 bg-white px-[18px] text-sm font-extrabold text-teal-700 hover:bg-teal-50';

type Checklists = Partial<Record<AuditKind, ChecklistItem[]>>;

// The three audit checklists, typed in from paper: pick the kind, score each item (never above its points possible), save.
// Each company writes its own checklist items. Who typed an audit and when, and its totals, come from the database.
// Months are not locked yet, so every date up to today can be typed.
export default function AuditChecklistPage() {
  // useSearchParams needs a Suspense boundary, like the other pages that read the address.
  return (
    <Suspense fallback={null}>
      <Audits />
    </Suspense>
  );
}

function Audits() {
  usePageTitle('Audit checklist');
  const params = useSearchParams();
  const { system } = useCalendarSystem();
  const today = useMemo(nepalTodayIso, []);
  const { people, outlets, error: setupError } = useStaffAndOutlets();

  const [kind, setKind] = useState<AuditKind>('hygiene');
  const info = AUDIT_KINDS.find(k => k.kind === kind)!;

  // Null until read.
  const [checklists, setChecklists] = useState<Checklists | null>(null);
  const [checklistError, setChecklistError] = useState('');
  const [writing, setWriting] = useState(false);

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
      .select('kind, items')
      .then(({ data, error }) => {
        if (error) setChecklistError(loadProblem('the checklists', error, AUDITS_MIGRATION));
        setChecklists(Object.fromEntries(((data as { kind: AuditKind; items: ChecklistItem[] }[] | null) ?? []).map(c => [c.kind, c.items])));
      });
  }, []);

  useEffect(() => {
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
        error: error ? loadProblem('the audits', error, AUDITS_MIGRATION) : '',
      });
    })();
    return () => {
      live = false;
    };
  }, [kind, start, end, page, reloadKey]);

  const nameOf = (id: string) => people.find(p => p.id === id)?.name ?? '—';
  const outletName = (id: string | null) => outlets.find(o => o.id === id)?.name ?? '';
  const checklist = checklists?.[kind] ?? [];
  // A saved audit is corrected against the items it was scored on, not today's checklist.
  const lines = editing ? editing.lines.map(l => ({ item: l.item, possible: l.possible })) : checklist.map(c => ({ item: c.item, possible: c.points }));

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

  function pick(next: AuditKind) {
    setKind(next);
    reset({ ...emptyAudit(draft.date), outlet: draft.outlet });
    setWriting(false);
    setNotice('');
    setPage(0);
  }

  function edit(row: AuditRow) {
    reset(auditDraft(row));
    setEditing(row);
    setWriting(false);
    setNotice('');
    personRef.current?.focus();
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setNotice('');
    setFormError('');
    setDuplicate(null);
    const found = auditProblem(draft, lines, today, outlets.length > 0, info.person);
    setProblem(found);
    if (found) return;
    setSaving(true);
    const row = auditRow(kind, draft, lines);
    const { data, error } = editing
      ? await supabase.from('kpi_audits').update(row).eq('id', editing.id).select('id')
      : await supabase.from('kpi_audits').insert(row).select('id');
    setSaving(false);
    if (error) {
      if (error.code === '23505') setDuplicate(draft);
      else setFormError(isMissingTable(error) ? loadProblem('the audits', error, AUDITS_MIGRATION) : `Could not save: ${error.message}`);
      return;
    }
    if (!data?.length) {
      setFormError('Nothing was saved: you may not have permission to change this audit.');
      return;
    }
    setNotice(`Saved: ${nameOf(draft.person)} · ${formatAdDate(draft.date, system)}.`);
    // Ready for the next paper checklist: the day and the outlet stay.
    reset({ ...emptyAudit(draft.date), outlet: draft.outlet });
    setAnchor(parseMonthParam(draft.date) ?? todayAnchor());
    setPage(0);
    setReloadKey(k => k + 1);
    personRef.current?.focus();
  }

  const error = (field: 'date' | 'outlet' | 'person') => (problem?.field === field ? problem.message : '');
  const box = (wrong: boolean) => `${ENTRY_BOX} ${wrong ? 'border-critical' : 'border-slate-300'}`;
  // The outlet audit is one per outlet per day; the others one per person per day.
  const isDuplicate = (r: AuditRow) =>
    !!duplicate && r.audit_date === duplicate.date && (r.employee_id === duplicate.person || (kind === 'outlet' && !!duplicate.outlet && r.branch_id === duplicate.outlet));
  const rows = shown?.rows ?? [];
  const problemText = setupError || checklistError || shown?.error;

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

      <div role="group" aria-label="Checklist" className="flex flex-wrap gap-x-7 border-b border-slate-200">
        {AUDIT_KINDS.map(k => (
          <button
            key={k.kind}
            type="button"
            aria-pressed={k.kind === kind}
            onClick={() => k.kind !== kind && pick(k.kind)}
            className={`-mb-px min-h-[48px] border-b-[3px] px-0.5 text-sm ${
              k.kind === kind ? 'border-teal-700 font-extrabold text-teal-700' : 'border-transparent font-bold text-slate-600 hover:text-ink'
            }`}
          >
            {k.title}
          </button>
        ))}
      </div>

      {problemText && (
        <p role="alert" className="m-0 rounded-xl border border-critical/30 bg-critical-bg px-4 py-3 text-sm font-semibold text-critical-text">
          {problemText}
        </p>
      )}

      <div className="flex flex-wrap items-start gap-5">
        <div className="w-full min-w-0 flex-[3_1_520px]">
          {!checklists ? (
            <div className={CARD}>
              <p className="m-0 text-sm text-slate-600">Loading…</p>
            </div>
          ) : writing ? (
            <ChecklistEditor
              key={kind}
              kind={kind}
              heading={info.heading}
              items={checklist}
              onCancel={() => setWriting(false)}
              onSaved={items => {
                setChecklists(c => ({ ...c, [kind]: items }));
                setWriting(false);
                reset({ ...emptyAudit(draft.date), outlet: draft.outlet });
                setNotice('Checklist saved.');
              }}
            />
          ) : lines.length === 0 ? (
            <div className={CARD}>
              <h2 className="m-0 text-lg font-extrabold text-ink">No checklist yet</h2>
              <p className="m-0 text-sm text-slate-600">Add the items of your {info.heading} and the points possible for each.</p>
              {notice && (
                <p role="status" className="m-0 text-sm font-semibold text-emerald-800">
                  {notice}
                </p>
              )}
              <button type="button" disabled={!!checklistError} onClick={() => setWriting(true)} className={`${OUTLINE_BUTTON} self-start disabled:opacity-60`}>
                Set up checklist
              </button>
            </div>
          ) : (
            <form noValidate onSubmit={save} aria-labelledby="audit-form" className={CARD}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 id="audit-form" className="m-0 text-lg font-extrabold text-ink">
                  {editing ? `Edit ${info.heading}` : `New ${info.heading}`}
                </h2>
                {!editing && (
                  <button
                    type="button"
                    onClick={() => {
                      setWriting(true);
                      setNotice('');
                    }}
                    className={OUTLINE_BUTTON}
                  >
                    Edit checklist
                  </button>
                )}
              </div>
              {duplicate && <DuplicateNote what="audit" />}
              <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-3">
                {/* Not a <label>: the date box has its own name. */}
                <div className="flex min-w-0 flex-col gap-1.5 text-[13px] font-extrabold text-ink">
                  Date
                  <DatePicker value={draft.date} onChange={v => change('date', v)} ariaLabel="Date" className="min-h-[44px] font-medium" />
                  {error('date') && <span role="alert" className="font-bold text-critical-text">{error('date')}</span>}
                </div>
                {outlets.length > 0 && (
                  <Field title="Outlet" error={error('outlet')}>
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
                <Field title={info.person} error={error('person')}>
                  <select ref={personRef} value={draft.person} onChange={e => change('person', e.target.value)} aria-invalid={!!error('person')} className={`${box(!!error('person'))} pr-9`}>
                    <option value="">Choose…</option>
                    {people
                      .filter(p => p.status === 'active' || p.id === draft.person)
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
                save={editing ? 'Save changes' : 'Save audit'}
                saving={saving}
              />
            </form>
          )}
        </div>

        <section aria-labelledby="saved-audits" className="min-w-0 flex-[2_1_440px] overflow-hidden rounded-xl border border-slate-200 bg-white pt-5 shadow-sm">
          <h2 id="saved-audits" className="m-0 px-5 pb-3.5 text-lg font-extrabold text-ink">
            Saved audits
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[440px] border-collapse text-left">
              <thead>
                <tr className="border-y border-slate-200 bg-slate-50">
                  {['Date', info.person, 'Points', 'Entered by'].map(h => (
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
                    <td colSpan={5} className="px-5 py-10 text-center text-sm text-slate-600">
                      {!shown ? 'Loading…' : shown.error ? 'Could not be read.' : `No ${info.heading}s in ${label}.`}
                    </td>
                  </tr>
                ) : (
                  rows.map(r => (
                    <tr key={r.id} className={`border-b border-slate-100 text-[13px] text-slate-700 last:border-0 ${isDuplicate(r) ? 'bg-critical-bg' : ''}`}>
                      <td className="whitespace-nowrap py-3 pl-5 pr-3">{formatAdDate(r.audit_date, system)}</td>
                      <td className="px-3 py-3">
                        {nameOf(r.employee_id)}
                        {kind === 'outlet' && outletName(r.branch_id) && <span className="block text-xs text-slate-600">{outletName(r.branch_id)}</span>}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 font-extrabold tabular-nums text-ink">
                        {r.points_earned} of {r.points_possible}
                      </td>
                      <EnteredBy name={r.entered_by_name} at={r.created_at} />
                      <EditButton label={`Edit the ${info.heading} of ${nameOf(r.employee_id)} on ${formatAdDate(r.audit_date, system)}`} onClick={() => edit(r)} />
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

/** One kind's checklist: its items and the points possible for each, saved together. */
function ChecklistEditor({ kind, heading, items, onCancel, onSaved }: { kind: AuditKind; heading: string; items: ChecklistItem[]; onCancel: () => void; onSaved: (items: ChecklistItem[]) => void }) {
  const [rows, setRows] = useState<ChecklistDraft>(() => (items.length ? items.map(i => ({ item: i.item, points: String(i.points) })) : [{ item: '', points: '' }]));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const set = (i: number, field: 'item' | 'points', value: string) => {
    setRows(all => all.map((r, n) => (n === i ? { ...r, [field]: value } : r)));
    setError('');
  };

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    const read = readChecklist(rows);
    if (read.problem) {
      setError(read.problem);
      return;
    }
    setSaving(true);
    // The company is the database's to fill in; one row per company and kind.
    const { data, error: failed } = await supabase.from('kpi_checklists').upsert({ kind, items: read.items }, { onConflict: 'company_id,kind' }).select('kind');
    setSaving(false);
    if (failed) {
      setError(isMissingTable(failed) ? loadProblem('the checklists', failed, AUDITS_MIGRATION) : `Could not save: ${failed.message}`);
      return;
    }
    if (!data?.length) {
      setError('Nothing was saved: you may not have permission to change the checklist.');
      return;
    }
    onSaved(read.items);
  }

  return (
    <form noValidate onSubmit={save} aria-labelledby="checklist-form" className={CARD}>
      <h2 id="checklist-form" className="m-0 text-lg font-extrabold text-ink">
        Checklist for the {heading}
      </h2>
      <div className="flex flex-col gap-2.5">
        {rows.map((r, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2">
            <input value={r.item} onChange={e => set(i, 'item', e.target.value)} maxLength={ITEM_MAX} placeholder="Item" aria-label={`Item ${i + 1}`} className={`${ENTRY_BOX} flex-[1_1_220px] border-slate-300`} />
            <input value={r.points} onChange={e => set(i, 'points', e.target.value)} inputMode="numeric" placeholder="Points" aria-label={`Points possible for item ${i + 1}`} className={`${ENTRY_BOX} !w-24 border-slate-300`} />
            <button
              type="button"
              disabled={rows.length === 1}
              onClick={() => {
                setRows(all => all.filter((_, n) => n !== i));
                setError('');
              }}
              aria-label={`Remove item ${i + 1}`}
              className="min-h-[44px] px-2 text-[13px] font-bold text-critical-text hover:underline disabled:opacity-40"
            >
              Remove
            </button>
          </div>
        ))}
      </div>
      <button type="button" disabled={rows.length >= MAX_ITEMS} onClick={() => setRows(all => [...all, { item: '', points: '' }])} className={`${OUTLINE_BUTTON} self-start disabled:opacity-60`}>
        Add item
      </button>
      <FormMessages error={error} notice="" />
      <FormButtons cancel="Cancel" onCancel={onCancel} save="Save checklist" saving={saving} />
    </form>
  );
}
