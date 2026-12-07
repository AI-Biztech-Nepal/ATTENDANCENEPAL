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
  ENQUIRIES_MIGRATION, ENQUIRY_COLUMNS, emptyEnquiry, enquiryDraft, enquiryProblem, enquiryRow,
  type EnquiryDraft, type EnquiryProblem, type EnquiryRow, type Outcome,
} from '../../lib/enquiryLog';
import DatePicker from '../DatePicker';
import { Button, Message, MonthStepper, Sheet, SLATE } from './KpiUi';
import { PickerField } from './FormParts';
import { EditLink, EntryCard, ENTRY_PAGE_SIZE, ErrorLine, FormGate, FormMessages, LockedNote, Pager, TimeField, entryStyles as e, readTimes, useStaffAndOutlets } from './EntryKit';
import { colors } from '../../theme';

// The enquiry log typed in on the phone, the same as admin-web/app/(admin)/kpi-data/enquiries: when an enquiry came in, who handled it, when it was answered and
// whether it led to a visit. `outlet` is for the front desk: their own outlet's team and branch.
export default function EnquiriesEntry({ outlet }: { outlet: boolean }) {
  return <FormGate form="enquiries">{setup => <Enquiries setup={setup} outlet={outlet} />}</FormGate>;
}

function Enquiries({ setup, outlet }: { setup: FormSetup; outlet: boolean }) {
  const { system } = useCalendarSystem();
  const today = useMemo(nepalTodayIso, []);
  const { people, outlets, error: setupError, canPick } = useStaffAndOutlets(outlet);
  const listName = `the ${inSentence(setup.forms.enquiries.name)}`;
  const led = `Led to a ${inSentence(setup.visit)}?`;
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
  const [formOpen, setFormOpen] = useState(false);

  const [anchor, setAnchor] = useState(() => todayAnchor());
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
      setList({ key: `${start}|${end}|${page}`, rows: (data as EnquiryRow[] | null) ?? [], total: count ?? 0, error: error ? loadProblem(listName, error, ENQUIRIES_MIGRATION) : '' });
    })();
    return () => {
      live = false;
    };
  }, [start, end, page, reloadKey, listName]);

  const nameOf = (id: string) => people.find(p => p.id === id)?.name ?? '—';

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

  async function save() {
    if (saving) return;
    setNotice('');
    setFormError('');
    setDuplicate(null);
    const timed = readTimes(draft, ['receivedAt', 'repliedAt']);
    const found = timed.bad ? { field: timed.bad.field, message: timed.bad.message } : enquiryProblem(timed.draft, today, outlets.length > 0, inSentence(setup.receiver));
    setProblem(found);
    if (found) return;
    const clean = timed.draft;
    setSaving(true);
    const row = enquiryRow(clean);
    const { data, error } = editing
      ? await supabase.from('kpi_enquiries').update(row).eq('id', editing.id).select('id')
      : await supabase.from('kpi_enquiries').insert(row).select('id');
    setSaving(false);
    if (error) {
      if (error.code === '23505') setDuplicate(clean);
      else setFormError(isMissingTable(error) ? loadProblem(listName, error, ENQUIRIES_MIGRATION) : `Could not save: ${error.message}`);
      return;
    }
    if (!data?.length) {
      setFormError('Nothing was saved: you may not have permission to change this enquiry.');
      return;
    }
    setNotice(`Saved: ${nameOf(clean.person)} · ${formatAdDate(clean.received, system)} · ${clean.receivedAt}.`);
    // Ready for the next line of the paper log: the day, the branch and who handled it usually stay.
    reset({ ...emptyEnquiry(clean.received), branch: clean.branch, person: clean.person });
    setFormOpen(false);
    setPage(0);
    setReloadKey(k => k + 1);
  }

  const error = (field: keyof EnquiryDraft) => (problem?.field === field ? problem.message : '');
  const rows = shown?.rows ?? [];
  const problemText = setupError || shown?.error;
  const clock = (value: string | null) => value?.slice(0, 5) ?? '';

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
        label="New enquiry"
        onPress={() => {
          reset({ ...emptyEnquiry(today), branch: draft.branch, person: draft.person });
          setNotice('');
          setFormOpen(true);
        }}
      />

      {formOpen && (
        <Sheet
          title={editing ? 'Edit enquiry' : 'New enquiry'}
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
              Duplicate: this enquiry is already saved.
            </Text>
          ) : null}
          <View style={{ gap: 6 }}>
            <Text style={{ fontSize: 13, fontWeight: '800', color: '#0f172a' }}>Received on</Text>
            <DatePicker value={draft.received} onChange={v => v !== draft.received && change({ received: v })} />
            <ErrorLine text={error('received')} />
          </View>
          <TimeField label="Received at" value={draft.receivedAt} onChange={v => change({ receivedAt: v })} error={error('receivedAt')} />
          {outlets.length > 0 && (
            <>
              <PickerField label="Branch" value={draft.branch} options={outlets.map(o => ({ id: o.id, label: o.name }))} onChange={v => change({ branch: v })} placeholder="Choose…" />
              <ErrorLine text={error('branch')} />
            </>
          )}
          <PickerField
            label={setup.receiver}
            value={draft.person}
            options={people.filter(p => (p.status === 'active' && canPick(p.id, true)) || p.id === draft.person).map(p => ({ id: p.id, label: p.name }))}
            onChange={v => change({ person: v })}
            placeholder="Choose…"
          />
          <ErrorLine text={error('person')} />
          {/* The reply, once there is one. */}
          <View style={{ gap: 6 }}>
            <Text style={{ fontSize: 13, fontWeight: '800', color: '#0f172a' }}>Replied on</Text>
            <DatePicker value={draft.replied} onChange={v => v !== draft.replied && change({ replied: v })} placeholder="Not replied yet" />
            {draft.replied ? (
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="Clear the reply" onPress={() => change({ replied: '', repliedAt: '' })} style={e.clear}>
                <Text style={e.clearText}>Clear the reply</Text>
              </TouchableOpacity>
            ) : null}
            <ErrorLine text={error('replied')} />
          </View>
          <TimeField label="Replied at" value={draft.repliedAt} onChange={v => change({ repliedAt: v })} error={error('repliedAt')} optional />
          <View style={{ gap: 6 }}>
            <Text style={{ fontSize: 13, fontWeight: '800', color: '#0f172a' }}>{led}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {outcomes.map(o => {
                const on = draft.outcome === o.value;
                return (
                  <TouchableOpacity
                    key={o.title}
                    accessibilityRole="button"
                    accessibilityLabel={`${led} ${o.title}`}
                    accessibilityState={{ selected: on }}
                    onPress={() => change({ outcome: o.value })}
                    style={{ minHeight: 44, paddingHorizontal: 16, borderRadius: 22, borderWidth: 1, borderColor: on ? colors.accent : SLATE[300], backgroundColor: on ? colors.accent : colors.white, justifyContent: 'center' }}
                  >
                    <Text style={{ fontSize: 14, fontWeight: '700', color: on ? colors.white : colors.ink }}>{o.title}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
          <FormMessages error={formError} notice="" />
          <LockedNote days={[draft.received]} outlet={outlet} />
        </Sheet>
      )}

      <EntryCard title={`Saved ${inSentence(setup.forms.enquiries.name)}`}>
        {!shown ? <Text style={{ fontSize: 14, color: SLATE[600] }}>Loading…</Text> : null}
        {shown && rows.length === 0 ? <Text style={{ fontSize: 14, color: SLATE[600] }}>{shown.error ? 'Could not be read.' : `Nothing in ${label}.`}</Text> : null}
        {rows.map(r => (
          <View
            key={r.id}
            style={[e.row, duplicate && r.employee_id === duplicate.person && r.received_on === duplicate.received && r.received_at.slice(0, 5) === duplicate.receivedAt && e.rowBad]}
          >
            <Text style={e.date}>
              {formatAdDate(r.received_on, system)} · {clock(r.received_at)}
            </Text>
            <Text style={e.body}>
              {setup.receiver}: {nameOf(r.employee_id)}
            </Text>
            <Text style={e.sub}>
              {r.replied_on && r.replied_at ? `Replied ${formatAdDate(r.replied_on, system)} · ${clock(r.replied_at)}` : 'Not replied yet'} · {led.replace('?', '')}:{' '}
              {r.booked == null ? 'not known yet' : r.booked ? 'yes' : 'no'}
            </Text>
            <Text style={e.sub}>
              Entered by {r.entered_by_name ?? '—'} · {formatDateTime(r.created_at, system)}
            </Text>
            <EditLink
              label={`Edit the enquiry of ${formatAdDate(r.received_on, system)} at ${clock(r.received_at)}`}
              onPress={() => {
                reset(enquiryDraft(r));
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
