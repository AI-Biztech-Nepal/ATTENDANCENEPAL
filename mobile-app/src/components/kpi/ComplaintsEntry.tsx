import React, { useEffect, useMemo, useState } from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { supabase } from '../../lib/supabase';
import { buildMonth, formatAdDate, formatDateTime, monthDateRange, stepAnchor, todayAnchor } from '../../lib/calendar';
import { useCalendarSystem } from '../../lib/CalendarSystemContext';
import { nepalTodayIso } from '../../lib/shift';
import { otherCalendarSpan } from '../../lib/kpi';
import { isMissingTable, loadProblem } from '../../lib/kpiLoad';
import { inSentence, type FormSetup } from '../../lib/kpiForms';
import {
  COMPLAINTS_MIGRATION, COMPLAINT_COLUMNS, COMPLAINT_MAX, complaintDraft, complaintPerson, complaintProblem, complaintRow, emptyComplaint, sameComplaint,
  type ComplaintDraft, type ComplaintProblem, type ComplaintRow,
} from '../../lib/complaintLog';
import DatePicker from '../DatePicker';
import { Button, Message, MonthStepper, Sheet, SLATE } from './KpiUi';
import { Field, PickerField } from './FormParts';
import { EditLink, EntryCard, ENTRY_PAGE_SIZE, ErrorLine, FormGate, FormMessages, LockedNote, Pager, entryStyles as e, useStaffAndOutlets } from './EntryKit';

// The complaints log typed in on the phone, the same as admin-web/app/(admin)/kpi-data/complaints: one row for each complaint (what, when it came in, who handled
// it, when it was resolved). Admin / HR for everyone; `outlet` for an outlet manager: their own outlets' team and branches.
export default function ComplaintsEntry({ outlet }: { outlet: boolean }) {
  return <FormGate form="complaints">{setup => <Complaints setup={setup} outlet={outlet} />}</FormGate>;
}

function Complaints({ setup, outlet }: { setup: FormSetup; outlet: boolean }) {
  const { system } = useCalendarSystem();
  const today = useMemo(nepalTodayIso, []);
  const { people, outlets, error: setupError, canPick } = useStaffAndOutlets(outlet);
  const who = complaintPerson(setup.type);
  const listName = `the ${inSentence(setup.forms.complaints.name)}`;

  const [draft, setDraft] = useState<ComplaintDraft>(() => emptyComplaint(today));
  const [editing, setEditing] = useState<ComplaintRow | null>(null);
  const [problem, setProblem] = useState<ComplaintProblem | null>(null);
  const [formError, setFormError] = useState('');
  const [duplicate, setDuplicate] = useState<ComplaintDraft | null>(null);
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  // The form is a pop-up: a new complaint, or the one being corrected.
  const [formOpen, setFormOpen] = useState(false);

  const [anchor, setAnchor] = useState(() => todayAnchor());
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
      setList({ key: `${start}|${end}|${page}`, rows: (data as ComplaintRow[] | null) ?? [], total: count ?? 0, error: error ? loadProblem(listName, error, COMPLAINTS_MIGRATION) : '' });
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

  async function save() {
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
    setFormOpen(false);
    setPage(0);
    setReloadKey(k => k + 1);
  }

  const error = (field: keyof ComplaintDraft) => (problem?.field === field ? problem.message : '');
  const rows = shown?.rows ?? [];
  const problemText = setupError || shown?.error;

  return (
    <>
      <MonthStepper
        label={label}
        subtitle={otherSpan}
        onPrevious={() => {
          setAnchor(a => stepAnchor(system, a, -1));
          setPage(0);
        }}
        onNext={() => {
          setAnchor(a => stepAnchor(system, a, 1));
          setPage(0);
        }}
      />
      {problemText ? <Message title={problemText} /> : null}

      <FormMessages error="" notice={notice} />
      <Button
        label='New complaint'
        onPress={() => {
          reset({ ...emptyComplaint(today), branch: draft.branch });
          setNotice('');
          setFormOpen(true);
        }}
      />

      {formOpen && (
        <Sheet
          title={editing ? 'Edit complaint' : 'New complaint'}
          onClose={() => {
            reset();
            setFormOpen(false);
          }}
          footer={
            <View style={e.buttons}>
              <View style={{ flex: 1 }}>
                <Button kind="outline" label={editing ? 'Cancel' : 'Clear'} onPress={() => (editing ? (reset(), setFormOpen(false)) : reset())} />
              </View>
              <View style={{ flex: 1 }}>
                <Button label={saving ? 'Saving…' : editing ? 'Save changes' : 'Save'} onPress={save} busy={saving} />
              </View>
            </View>
          }
        >
          {duplicate ? (
            <Text accessibilityRole="alert" style={e.alert}>
              Duplicate: this complaint is already saved.
            </Text>
          ) : null}
          <View style={{ gap: 6 }}>
            <Text style={{ fontSize: 13, fontWeight: '800', color: '#0f172a' }}>Received on</Text>
            <DatePicker value={draft.received} onChange={v => v !== draft.received && change({ received: v })} />
            <ErrorLine text={error('received')} />
          </View>
          {outlets.length > 0 && (
            <>
              <PickerField label="Branch" value={draft.branch} options={outlets.map(o => ({ id: o.id, label: o.name }))} onChange={v => change({ branch: v })} placeholder="Choose…" />
              <ErrorLine text={error('branch')} />
            </>
          )}
          <Field label="Complaint" value={draft.what} onChange={v => change({ what: v })} multiline maxLength={COMPLAINT_MAX} error={!!error('what')} />
          <ErrorLine text={error('what')} />
          {/* Filled in once someone takes it on and sorts it out. */}
          <PickerField
            label={who}
            value={draft.person}
            options={[{ id: '', label: 'Not assigned yet' }, ...people.filter(p => (p.status === 'active' && canPick(p.id)) || p.id === draft.person).map(p => ({ id: p.id, label: p.name }))]}
            onChange={v => change({ person: v })}
          />
          <ErrorLine text={error('person')} />
          <View style={{ gap: 6 }}>
            <Text style={{ fontSize: 13, fontWeight: '800', color: '#0f172a' }}>Resolved on</Text>
            <DatePicker value={draft.resolved} onChange={v => v !== draft.resolved && change({ resolved: v })} placeholder="Not resolved yet" />
            {draft.resolved ? (
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="Clear the resolved day" onPress={() => change({ resolved: '' })} style={e.clear}>
                <Text style={e.clearText}>Clear the resolved day</Text>
              </TouchableOpacity>
            ) : null}
            <ErrorLine text={error('resolved')} />
          </View>
          <FormMessages error={formError} notice="" />
          <LockedNote days={[draft.received, draft.resolved]} outlet={outlet} />
        </Sheet>
      )}

      <EntryCard title="Saved complaints">
        {!shown ? <Text style={{ fontSize: 14, color: SLATE[600] }}>Loading…</Text> : null}
        {shown && rows.length === 0 ? <Text style={{ fontSize: 14, color: SLATE[600] }}>{shown.error ? 'Could not be read.' : `No complaints in ${label}.`}</Text> : null}
        {rows.map(r => (
          <View key={r.id} style={[e.row, duplicate && sameComplaint(r, duplicate) && e.rowBad]}>
            <Text style={e.date}>{formatAdDate(r.received_on, system)}</Text>
            <Text style={e.body}>{r.description}</Text>
            {branchName(r.branch_id) ? <Text style={e.sub}>{branchName(r.branch_id)}</Text> : null}
            <Text style={e.sub}>
              {who}: {nameOf(r.employee_id)} · {r.resolved_on ? `Resolved ${formatAdDate(r.resolved_on, system)}` : 'Not resolved yet'}
            </Text>
            <Text style={e.sub}>
              Entered by {r.entered_by_name ?? '—'} · {formatDateTime(r.created_at, system)}
            </Text>
            <EditLink
              label={`Edit the complaint of ${formatAdDate(r.received_on, system)}: ${r.description.slice(0, 40)}`}
              onPress={() => {
                reset(complaintDraft(r));
                setEditing(r);
                setNotice('');
                setFormOpen(true);
              }}
            />
          </View>
        ))}
        <Pager page={page} shown={rows.length} total={shown?.total ?? 0} onPage={setPage} />
      </EntryCard>
    </>
  );
}
