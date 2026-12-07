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
import { ENQUIRIES_MIGRATION, ENQUIRY_COLUMNS, emptyEnquiry, enquiryDraft, enquiryProblem, enquiryRow, type EnquiryDraft, type EnquiryProblem, type EnquiryRow, type Outcome } from '@/lib/enquiryLog';
import DatePicker from '@/components/DatePicker';
import { DuplicateNote, ENTRY_BOX, ENTRY_PAGE_SIZE, ENTRY_TH, EditButton, EnteredBy, EntryHeader, Field, FormButtons, FormGate, FormMessages, ListFooter, useStaffAndOutlets } from '@/components/kpi/EntryParts';

// One enquiry per row: when it came in, who handled it, when it was answered (it can be added later with Edit) and whether
// it led to a visit. The reply is never before the enquiry; who typed a row comes from the database.
export default function EnquiryLogPage() {
  // useSearchParams needs a Suspense boundary, like the other pages that read the address.
  return (
    <Suspense fallback={null}>
      <FormGate form="enquiries">{setup => <Enquiries setup={setup} />}</FormGate>
    </Suspense>
  );
}

function Enquiries({ setup }: { setup: FormSetup }) {
  const title = setup.forms.enquiries.name;
  usePageTitle(title);
  const params = useSearchParams();
  const { system } = useCalendarSystem();
  const today = useMemo(nepalTodayIso, []);
  const { people, outlets, error: setupError, canPick } = useStaffAndOutlets();
  const led = `Led to a ${inSentence(setup.visit)}?`;
  const listName = `the ${inSentence(title)}`;
  const outcomes: { value: Outcome; title: string }[] = [
    { value: 'yes', title: 'Yes' },
    { value: 'no', title: 'No' },
    { value: '', title: 'Not known yet' },
  ];

  const [draft, setDraft] = useState<EnquiryDraft>(() => emptyEnquiry(today));
  const [editing, setEditing] = useState<EnquiryRow | null>(null);
  const [problem, setProblem] = useState<EnquiryProblem | null>(null);
  const [formError, setFormError] = useState('');
  const [duplicate, setDuplicate] = useState<EnquiryDraft | null>(null);
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const timeRef = useRef<HTMLInputElement>(null);

  const [anchor, setAnchor] = useState(() => parseMonthParam(params.get('date')) ?? todayAnchor());
  const [page, setPage] = useState(0);
  const [list, setList] = useState<{ key: string; rows: EnquiryRow[]; total: number; error: string } | null>(null);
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
        .from('kpi_enquiries')
        .select(ENQUIRY_COLUMNS, { count: 'exact' })
        .gte('received_on', start)
        .lte('received_on', end)
        .order('received_on', { ascending: false })
        .order('received_at', { ascending: false })
        .range(page * ENTRY_PAGE_SIZE, page * ENTRY_PAGE_SIZE + ENTRY_PAGE_SIZE - 1);
      if (!live) return;
      setList({
        key: `${start}|${end}|${page}`,
        rows: (data as EnquiryRow[] | null) ?? [],
        total: count ?? 0,
        error: error ? loadProblem(listName, error, ENQUIRIES_MIGRATION) : '',
      });
    })();
    return () => {
      live = false;
    };
  }, [start, end, page, reloadKey, listName]);

  const nameOf = (id: string) => people.find(p => p.id === id)?.name ?? '—';
  const when = (day: string, time: string) => `${formatAdDate(day, system)} · ${time.slice(0, 5)}`;

  function change(next: Partial<EnquiryDraft>) {
    setDraft(d => ({ ...d, ...next }));
    setProblem(null);
    setDuplicate(null);
    setFormError('');
    setNotice('');
  }

  function reset(next: EnquiryDraft = emptyEnquiry(today)) {
    setDraft(next);
    setEditing(null);
    setProblem(null);
    setDuplicate(null);
    setFormError('');
  }

  function edit(row: EnquiryRow) {
    reset(enquiryDraft(row));
    setEditing(row);
    setNotice('');
    timeRef.current?.focus();
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setNotice('');
    setFormError('');
    setDuplicate(null);
    const found = enquiryProblem(draft, today, outlets.length > 0, inSentence(setup.receiver));
    setProblem(found);
    if (found) return;
    setSaving(true);
    const row = enquiryRow(draft);
    const { data, error } = editing
      ? await supabase.from('kpi_enquiries').update(row).eq('id', editing.id).select('id')
      : await supabase.from('kpi_enquiries').insert(row).select('id');
    setSaving(false);
    if (error) {
      if (error.code === '23505') setDuplicate(draft);
      else setFormError(isMissingTable(error) ? loadProblem(listName, error, ENQUIRIES_MIGRATION) : `Could not save: ${error.message}`);
      return;
    }
    if (!data?.length) {
      setFormError('Nothing was saved: you may not have permission to change this enquiry.');
      return;
    }
    setNotice(`Saved: ${nameOf(draft.person)} · ${when(draft.received, draft.receivedAt)}.`);
    // Ready for the next line of the paper log: the day, the branch and who handled it usually stay.
    reset({ ...emptyEnquiry(draft.received), branch: draft.branch, person: draft.person });
    setAnchor(parseMonthParam(draft.received) ?? todayAnchor());
    setPage(0);
    setReloadKey(k => k + 1);
    timeRef.current?.focus();
  }

  const error = (field: keyof EnquiryDraft) => (problem?.field === field ? problem.message : '');
  const box = (field: keyof EnquiryDraft) => `${ENTRY_BOX} ${error(field) ? 'border-critical' : 'border-slate-300'}`;
  const isDuplicate = (r: EnquiryRow) =>
    !!duplicate && r.employee_id === duplicate.person && r.received_on === duplicate.received && r.received_at.slice(0, 5) === duplicate.receivedAt;
  const rows = shown?.rows ?? [];
  const headings = ['Received', setup.receiver, 'Replied', led, 'Entered by'];

  // Not a <label>: the date box has its own name.
  const day = (field: 'received' | 'replied', name: string) => (
    <div className="flex min-w-0 flex-col gap-1.5 text-[13px] font-extrabold text-ink">
      {name}
      <DatePicker value={draft[field]} onChange={v => v !== draft[field] && change({ [field]: v })} ariaLabel={name} className="min-h-[44px] font-medium" />
      {error(field) && <span role="alert" className="font-bold text-critical-text">{error(field)}</span>}
    </div>
  );
  const time = (field: 'receivedAt' | 'repliedAt', name: string) => (
    <Field title={name} error={error(field)}>
      <input ref={field === 'receivedAt' ? timeRef : undefined} type="time" value={draft[field]} onChange={e => change({ [field]: e.target.value })} aria-invalid={!!error(field)} className={box(field)} />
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
        <form noValidate onSubmit={save} aria-labelledby="enquiry-form" className="flex w-full min-w-0 max-w-[440px] flex-[1_1_360px] flex-col gap-3.5 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 id="enquiry-form" className="m-0 text-lg font-extrabold text-ink">
            {editing ? 'Edit enquiry' : 'New enquiry'}
          </h2>
          {duplicate && <DuplicateNote what="enquiry" />}
          <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2">
            {day('received', 'Received on')}
            {time('receivedAt', 'Received at')}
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
            <Field title={setup.receiver} error={error('person')}>
              <select value={draft.person} onChange={e => change({ person: e.target.value })} aria-invalid={!!error('person')} className={`${box('person')} pr-9`}>
                <option value="">Choose…</option>
                {people
                  .filter(p => (p.status === 'active' && canPick(p.id, true)) || p.id === draft.person)
                  .map(p => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
              </select>
            </Field>
          </div>
          {/* The reply, once there is one. */}
          <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2">
            {day('replied', 'Replied on')}
            {time('repliedAt', 'Replied at')}
          </div>
          <fieldset className="m-0 flex flex-wrap gap-x-6 border-0 p-0">
            <legend className="mb-1 p-0 text-[13px] font-extrabold text-ink">{led}</legend>
            {outcomes.map(o => (
              <label key={o.title} className="flex min-h-[44px] items-center gap-2.5 text-sm text-ink">
                <input type="radio" name="outcome" checked={draft.outcome === o.value} onChange={() => change({ outcome: o.value })} className="h-[18px] w-[18px] accent-teal-700" />
                {o.title}
              </label>
            ))}
          </fieldset>
          <FormMessages error={formError} notice={notice} />
          <FormButtons
            cancel={editing ? 'Cancel' : 'Clear'}
            onCancel={() => {
              reset();
              setNotice('');
            }}
            save={editing ? 'Save changes' : 'Save'}
            days={[draft.received]}
            saving={saving}
          />
        </form>

        <section aria-labelledby="saved-enquiries" className="min-w-0 flex-[3_1_560px] overflow-hidden rounded-xl border border-slate-200 bg-white pt-5 shadow-sm">
          <h2 id="saved-enquiries" className="m-0 px-5 pb-3.5 text-lg font-extrabold text-ink">
            Saved enquiries
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[700px] border-collapse text-left">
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
                      {!shown ? 'Loading…' : shown.error ? 'Could not be read.' : `No enquiries in ${label}.`}
                    </td>
                  </tr>
                ) : (
                  rows.map(r => (
                    <tr key={r.id} className={`border-b border-slate-100 text-[13px] text-slate-700 last:border-0 ${isDuplicate(r) ? 'bg-critical-bg' : ''}`}>
                      <td className="whitespace-nowrap py-3 pl-5 pr-3">{when(r.received_on, r.received_at)}</td>
                      <td className="px-3 py-3">{nameOf(r.employee_id)}</td>
                      <td className="whitespace-nowrap px-3 py-3">
                        {r.replied_on && r.replied_at ? when(r.replied_on, r.replied_at) : <span className="font-semibold text-warning-text">Not replied yet</span>}
                      </td>
                      <td className="px-3 py-3 font-extrabold text-ink">{r.booked == null ? '—' : r.booked ? 'Yes' : 'No'}</td>
                      <EnteredBy name={r.entered_by_name} at={r.created_at} />
                      <EditButton label={`Edit the enquiry of ${when(r.received_on, r.received_at)} handled by ${nameOf(r.employee_id)}`} onClick={() => edit(r)} />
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
