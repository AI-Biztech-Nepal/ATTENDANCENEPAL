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
  COMPLAINTS_MIGRATION, COMPLAINT_COLUMNS, COMPLAINT_MAX, complaintDraft, complaintPerson, complaintProblem, complaintRow, emptyComplaint, sameComplaint,
  type ComplaintDraft, type ComplaintProblem, type ComplaintRow,
} from '@/lib/complaintLog';
import DatePicker from '@/components/DatePicker';
import { DuplicateNote, ENTRY_BOX, ENTRY_PAGE_SIZE, ENTRY_TH, EditButton, EnteredBy, EntryHeader, Field, FormButtons, FormGate, FormMessages, ListFooter, useStaffAndOutlets } from '@/components/kpi/EntryParts';

// One row for each complaint: what it was, when it came in, who handled it and when it was resolved (added later with
// Edit; never before it came in). Who typed a row comes from the database.
export default function ComplaintsLogPage() {
  // useSearchParams needs a Suspense boundary, like the other pages that read the address.
  return (
    <Suspense fallback={null}>
      <FormGate form="complaints">{setup => <Complaints setup={setup} />}</FormGate>
    </Suspense>
  );
}

function Complaints({ setup }: { setup: FormSetup }) {
  const title = setup.forms.complaints.name;
  usePageTitle(title);
  const params = useSearchParams();
  const { system } = useCalendarSystem();
  const today = useMemo(nepalTodayIso, []);
  const { people, outlets, error: setupError, canPick } = useStaffAndOutlets();
  const who = complaintPerson(setup.type);
  const listName = `the ${inSentence(title)}`;

  const [draft, setDraft] = useState<ComplaintDraft>(() => emptyComplaint(today));
  const [editing, setEditing] = useState<ComplaintRow | null>(null);
  const [problem, setProblem] = useState<ComplaintProblem | null>(null);
  const [formError, setFormError] = useState('');
  const [duplicate, setDuplicate] = useState<ComplaintDraft | null>(null);
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const whatRef = useRef<HTMLTextAreaElement>(null);

  const [anchor, setAnchor] = useState(() => parseMonthParam(params.get('date')) ?? todayAnchor());
  const [page, setPage] = useState(0);
  const [list, setList] = useState<{ key: string; rows: ComplaintRow[]; total: number; error: string } | null>(null);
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
        .from('kpi_complaints')
        .select(COMPLAINT_COLUMNS, { count: 'exact' })
        .gte('received_on', start)
        .lte('received_on', end)
        .order('received_on', { ascending: false })
        .order('created_at', { ascending: false })
        .range(page * ENTRY_PAGE_SIZE, page * ENTRY_PAGE_SIZE + ENTRY_PAGE_SIZE - 1);
      if (!live) return;
      setList({
        key: `${start}|${end}|${page}`,
        rows: (data as ComplaintRow[] | null) ?? [],
        total: count ?? 0,
        error: error ? loadProblem(listName, error, COMPLAINTS_MIGRATION) : '',
      });
    })();
    return () => {
      live = false;
    };
  }, [start, end, page, reloadKey, listName]);

  const nameOf = (id: string | null) => (id ? (people.find(p => p.id === id)?.name ?? '—') : '—');
  const branchName = (id: string | null) => outlets.find(o => o.id === id)?.name ?? '';

  function change(next: Partial<ComplaintDraft>) {
    setDraft(d => ({ ...d, ...next }));
    setProblem(null);
    setDuplicate(null);
    setFormError('');
    setNotice('');
  }

  function reset(next: ComplaintDraft = emptyComplaint(today)) {
    setDraft(next);
    setEditing(null);
    setProblem(null);
    setDuplicate(null);
    setFormError('');
  }

  function edit(row: ComplaintRow) {
    reset(complaintDraft(row));
    setEditing(row);
    setNotice('');
    whatRef.current?.focus();
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setNotice('');
    setFormError('');
    setDuplicate(null);
    const found = complaintProblem(draft, today, outlets.length > 0, editing);
    setProblem(found);
    if (found) return;
    setSaving(true);
    const row = complaintRow(draft);
    const { data, error } = editing
      ? await supabase.from('kpi_complaints').update(row).eq('id', editing.id).select('id')
      : await supabase.from('kpi_complaints').insert(row).select('id');
    setSaving(false);
    if (error) {
      if (error.code === '23505') setDuplicate(draft);
      else setFormError(isMissingTable(error) ? loadProblem(listName, error, COMPLAINTS_MIGRATION) : `Could not save: ${error.message}`);
      return;
    }
    if (!data?.length) {
      setFormError('Nothing was saved: you may not have permission to change this complaint.');
      return;
    }
    setNotice(`Saved: complaint of ${formatAdDate(draft.received, system)}.`);
    // Ready for the next line of the paper log: the day and the branch usually stay.
    reset({ ...emptyComplaint(draft.received), branch: draft.branch });
    setAnchor(parseMonthParam(draft.received) ?? todayAnchor());
    setPage(0);
    setReloadKey(k => k + 1);
    whatRef.current?.focus();
  }

  const error = (field: keyof ComplaintDraft) => (problem?.field === field ? problem.message : '');
  const box = (field: keyof ComplaintDraft) => `${ENTRY_BOX} ${error(field) ? 'border-critical' : 'border-slate-300'}`;
  const rows = shown?.rows ?? [];
  const headings = ['Received', 'Complaint', who, 'Resolved', 'Entered by'];

  // Not a <label>: the date box has its own name.
  const day = (field: 'received' | 'resolved', name: string) => (
    <div className="flex min-w-0 flex-col gap-1.5 text-[13px] font-extrabold text-ink">
      {name}
      <DatePicker value={draft[field]} onChange={v => v !== draft[field] && change({ [field]: v })} ariaLabel={name} className="min-h-[44px] font-medium" />
      {error(field) && <span role="alert" className="font-bold text-critical-text">{error(field)}</span>}
    </div>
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
        <form noValidate onSubmit={save} aria-labelledby="complaint-form" className="flex w-full min-w-0 max-w-[440px] flex-[1_1_360px] flex-col gap-3.5 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 id="complaint-form" className="m-0 text-lg font-extrabold text-ink">
            {editing ? 'Edit complaint' : 'New complaint'}
          </h2>
          {duplicate && <DuplicateNote what="complaint" />}
          <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2">
            {day('received', 'Received on')}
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
          </div>
          <Field title="Complaint" error={error('what')}>
            <textarea
              ref={whatRef}
              rows={4}
              value={draft.what}
              onChange={e => change({ what: e.target.value })}
              maxLength={COMPLAINT_MAX}
              aria-invalid={!!error('what')}
              className={`${box('what')} !h-auto py-2.5`}
            />
          </Field>
          {/* Filled in once someone takes it on and sorts it out. */}
          <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2">
            <Field title={who} error={error('person')}>
              <select value={draft.person} onChange={e => change({ person: e.target.value })} aria-invalid={!!error('person')} className={`${box('person')} pr-9`}>
                <option value="">Not assigned yet</option>
                {people
                  .filter(p => (p.status === 'active' && canPick(p.id)) || p.id === draft.person)
                  .map(p => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
              </select>
            </Field>
            {day('resolved', 'Resolved on')}
          </div>
          <FormMessages error={formError} notice={notice} />
          <FormButtons
            cancel={editing ? 'Cancel' : 'Clear'}
            onCancel={() => {
              reset();
              setNotice('');
            }}
            save={editing ? 'Save changes' : 'Save'}
            days={[draft.received, draft.resolved]}
            saving={saving}
          />
        </form>

        <section aria-labelledby="saved-complaints" className="min-w-0 flex-[3_1_560px] overflow-hidden rounded-xl border border-slate-200 bg-white pt-5 shadow-sm">
          <h2 id="saved-complaints" className="m-0 px-5 pb-3.5 text-lg font-extrabold text-ink">
            Saved complaints
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] border-collapse text-left">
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
                      {!shown ? 'Loading…' : shown.error ? 'Could not be read.' : `No complaints in ${label}.`}
                    </td>
                  </tr>
                ) : (
                  rows.map(r => (
                    <tr key={r.id} className={`border-b border-slate-100 align-top text-[13px] text-slate-700 last:border-0 ${duplicate && sameComplaint(r, duplicate) ? 'bg-critical-bg' : ''}`}>
                      <td className="whitespace-nowrap py-3 pl-5 pr-3">{formatAdDate(r.received_on, system)}</td>
                      <td className="max-w-[260px] whitespace-pre-line break-words px-3 py-3 text-ink">
                        {r.description}
                        {branchName(r.branch_id) && <span className="block text-xs text-slate-600">{branchName(r.branch_id)}</span>}
                      </td>
                      <td className="px-3 py-3">{nameOf(r.employee_id)}</td>
                      <td className="whitespace-nowrap px-3 py-3">
                        {r.resolved_on ? formatAdDate(r.resolved_on, system) : <span className="font-semibold text-warning-text">Not resolved yet</span>}
                      </td>
                      <EnteredBy name={r.entered_by_name} at={r.created_at} />
                      <EditButton label={`Edit the complaint of ${formatAdDate(r.received_on, system)}: ${r.description.slice(0, 40)}`} onClick={() => edit(r)} />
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
