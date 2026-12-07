import React, { useEffect, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { supabase } from '../../lib/supabase';
import { buildMonth, formatAdDate, formatDateTime, monthDateRange, stepAnchor, todayAnchor } from '../../lib/calendar';
import { useCalendarSystem } from '../../lib/CalendarSystemContext';
import { nepalTodayIso } from '../../lib/shift';
import { otherCalendarSpan } from '../../lib/kpi';
import { isMissingTable, loadProblem } from '../../lib/kpiLoad';
import { inSentence, type FormSetup } from '../../lib/kpiForms';
import { wordsFor } from '../../lib/kpiSettings';
import {
  SESSIONS_MIGRATION, SESSION_COLUMNS, emptySession, sessionDraft, sessionProblem, sessionRow,
  type SessionDraft, type SessionProblem, type SessionRow,
} from '../../lib/sessionLog';
import DatePicker from '../DatePicker';
import { Button, Message, MonthStepper, Sheet, SLATE } from './KpiUi';
import { Field, PickerField } from './FormParts';
import { EditLink, EntryCard, ENTRY_PAGE_SIZE, ErrorLine, FormGate, FormMessages, LockedNote, Pager, TimeField, entryStyles as e, readTimes, useStaffAndOutlets } from './EntryKit';

// The session log (the company names it: "Visits", "Session log"...) typed in on the phone, the same as admin-web/app/(admin)/kpi-data/sessions: one row for each
// treatment. `outlet` is for the front desk: their own outlet's team and branch. The week off / roster check of the website is not made here (the database still
// refuses a person on approved leave).
export default function SessionsEntry({ outlet }: { outlet: boolean }) {
  return <FormGate form="sessions">{setup => <Sessions setup={setup} outlet={outlet} />}</FormGate>;
}

function Sessions({ setup, outlet }: { setup: FormSetup; outlet: boolean }) {
  const { system } = useCalendarSystem();
  const today = useMemo(nepalTodayIso, []);
  const { people, outlets, error: setupError, canPick } = useStaffAndOutlets(outlet);
  const { ask } = setup;
  const served = wordsFor(setup.people);
  const visit = inSentence(setup.visit);
  const listName = `the ${inSentence(setup.forms.sessions.name)}`;

  const [draft, setDraft] = useState<SessionDraft>(() => emptySession(today));
  const [editing, setEditing] = useState<SessionRow | null>(null);
  const [problem, setProblem] = useState<SessionProblem | null>(null);
  const [formError, setFormError] = useState('');
  const [duplicate, setDuplicate] = useState<SessionDraft | null>(null);
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const [formOpen, setFormOpen] = useState(false);

  const [anchor, setAnchor] = useState(() => todayAnchor());
  const [page, setPage] = useState(0);
  const [list, setList] = useState<{ key: string; rows: SessionRow[]; total: number; error: string } | null>(null);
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
        .from('kpi_sessions')
        .select(SESSION_COLUMNS, { count: 'exact' })
        .gte('session_date', start)
        .lte('session_date', end)
        .order('session_date', { ascending: false })
        .order('started_at', { ascending: false })
        .range(page * ENTRY_PAGE_SIZE, page * ENTRY_PAGE_SIZE + ENTRY_PAGE_SIZE - 1);
      if (!live) return;
      setList({ key: `${start}|${end}|${page}`, rows: (data as SessionRow[] | null) ?? [], total: count ?? 0, error: error ? loadProblem(listName, error, SESSIONS_MIGRATION) : '' });
    })();
    return () => {
      live = false;
    };
  }, [start, end, page, reloadKey, listName]);

  const nameOf = (id: string | null) => (id ? (people.find(p => p.id === id)?.name ?? '—') : '—');

  function change(next: Partial<SessionDraft>) {
    setDraft(d => ({ ...d, ...next }));
    setProblem(null);
    setDuplicate(null);
    setFormError('');
    setNotice('');
  }

  function reset(next: SessionDraft = emptySession(today)) {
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
    const timed = readTimes(draft, ['arrived', 'booked', 'started', 'ended']);
    const found = timed.bad ? { field: timed.bad.field, message: timed.bad.message } : sessionProblem(timed.draft, today, outlets.length > 0, setup);
    setProblem(found);
    if (found) return;
    const clean = timed.draft;
    setSaving(true);
    const row = sessionRow(clean, ask);
    const { data, error } = editing
      ? await supabase.from('kpi_sessions').update(row).eq('id', editing.id).select('id')
      : await supabase.from('kpi_sessions').insert(row).select('id');
    setSaving(false);
    if (error) {
      if (error.code === '23505') setDuplicate(clean);
      else setFormError(isMissingTable(error) ? loadProblem(listName, error, SESSIONS_MIGRATION) : `Could not save: ${error.message}`);
      return;
    }
    if (!data?.length) {
      setFormError(`Nothing was saved: you may not have permission to change this ${visit}.`);
      return;
    }
    setNotice(`Saved: ${nameOf(clean.therapist)} · ${formatAdDate(clean.date, system)} · ${clean.started}.`);
    // Ready for the next line of the paper log: the day, the branch and who received them usually stay.
    reset({ ...emptySession(clean.date), outlet: clean.outlet, frontDesk: clean.frontDesk });
    setFormOpen(false);
    setPage(0);
    setReloadKey(k => k + 1);
  }

  const error = (field: keyof SessionDraft) => (problem?.field === field ? problem.message : '');
  const rows = shown?.rows ?? [];
  const problemText = setupError || shown?.error;
  const clock = (value: string | null) => value?.slice(0, 5) ?? '—';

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
        label={`New ${visit}`}
        onPress={() => {
          reset({ ...emptySession(today), outlet: draft.outlet, frontDesk: draft.frontDesk });
          setNotice('');
          setFormOpen(true);
        }}
      />

      {formOpen && (
        <Sheet
          title={editing ? `Edit ${visit}` : `New ${visit}`}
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
              Duplicate: this {visit} is already saved.
            </Text>
          ) : null}
          <View style={{ gap: 6 }}>
            <Text style={{ fontSize: 13, fontWeight: '800', color: '#0f172a' }}>Date</Text>
            <DatePicker value={draft.date} onChange={v => v !== draft.date && change({ date: v })} />
            <ErrorLine text={error('date')} />
          </View>
          {outlets.length > 0 && (
            <>
              <PickerField label="Branch" value={draft.outlet} options={outlets.map(o => ({ id: o.id, label: o.name }))} onChange={v => change({ outlet: v })} placeholder="Choose…" />
              <ErrorLine text={error('outlet')} />
            </>
          )}
          <PickerField
            label={setup.worker}
            value={draft.therapist}
            options={people.filter(p => (p.status === 'active' && canPick(p.id)) || p.id === draft.therapist).map(p => ({ id: p.id, label: p.name }))}
            onChange={v => change({ therapist: v })}
            placeholder="Choose…"
          />
          <ErrorLine text={error('therapist')} />
          <Field label={`${served.One} reference`} value={draft.customerRef} onChange={v => change({ customerRef: v })} keyboard="number-pad" maxLength={8} error={!!error('customerRef')} />
          <ErrorLine text={error('customerRef')} />
          {ask.receiver && (
            <>
              <PickerField
                label={setup.receiver}
                value={draft.frontDesk}
                options={people.filter(p => (p.status === 'active' && canPick(p.id, true)) || p.id === draft.frontDesk).map(p => ({ id: p.id, label: p.name }))}
                onChange={v => change({ frontDesk: v })}
                placeholder="Choose…"
              />
              <ErrorLine text={error('frontDesk')} />
            </>
          )}
          {ask.arrived && <TimeField label={`${served.One} arrived`} value={draft.arrived} onChange={v => change({ arrived: v })} error={error('arrived')} />}
          {ask.booked && <TimeField label="Booked start (if booked)" value={draft.booked} onChange={v => change({ booked: v })} error={error('booked')} optional />}
          <TimeField label="Started" value={draft.started} onChange={v => change({ started: v })} error={error('started')} />
          <TimeField label="Ended" value={draft.ended} onChange={v => change({ ended: v })} error={error('ended')} />
          <FormMessages error={formError} notice="" />
          <LockedNote days={[draft.date]} outlet={outlet} />
        </Sheet>
      )}

      <EntryCard title={`Saved ${inSentence(setup.forms.sessions.name)}`}>
        {!shown ? <Text style={{ fontSize: 14, color: SLATE[600] }}>Loading…</Text> : null}
        {shown && rows.length === 0 ? <Text style={{ fontSize: 14, color: SLATE[600] }}>{shown.error ? 'Could not be read.' : `Nothing in ${label}.`}</Text> : null}
        {rows.map(r => (
          <View
            key={r.id}
            style={[e.row, duplicate && r.employee_id === duplicate.therapist && r.session_date === duplicate.date && r.started_at.slice(0, 5) === duplicate.started && e.rowBad]}
          >
            <Text style={e.date}>{formatAdDate(r.session_date, system)}</Text>
            <Text style={e.body}>
              {nameOf(r.employee_id)} · {served.One} {r.customer_ref}
            </Text>
            <Text style={e.sub}>
              {ask.arrived ? `Arrived ${clock(r.arrived_at)} · ` : ''}
              {ask.booked ? `Booked ${clock(r.booked_at)} · ` : ''}
              {clock(r.started_at)}–{clock(r.ended_at)}
            </Text>
            <Text style={e.sub}>
              Entered by {r.entered_by_name ?? '—'} · {formatDateTime(r.created_at, system)}
            </Text>
            <EditLink
              label={`Edit the ${visit} of ${formatAdDate(r.session_date, system)} at ${clock(r.started_at)}`}
              onPress={() => {
                reset(sessionDraft(r));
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
