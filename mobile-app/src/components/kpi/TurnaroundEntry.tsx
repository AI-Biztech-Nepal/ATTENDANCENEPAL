import React, { useEffect, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { supabase } from '../../lib/supabase';
import { buildMonth, formatAdDate, formatDateTime, monthDateRange, stepAnchor, todayAnchor } from '../../lib/calendar';
import { useCalendarSystem } from '../../lib/CalendarSystemContext';
import { nepalTodayIso } from '../../lib/shift';
import { otherCalendarSpan } from '../../lib/kpi';
import { isMissingTable, loadProblem } from '../../lib/kpiLoad';
import { inSentence, type FormSetup } from '../../lib/kpiForms';
import {
  SPACE_MAX, TURNAROUNDS_MIGRATION, TURNAROUND_COLUMNS, emptyTurnaround, turnaroundDraft, turnaroundProblem, turnaroundRow, turnaroundWords,
  type TurnaroundDraft, type TurnaroundProblem, type TurnaroundRow,
} from '../../lib/turnaroundLog';
import DatePicker from '../DatePicker';
import { Button, Message, MonthStepper, Sheet, SLATE } from './KpiUi';
import { Field, PickerField } from './FormParts';
import { EditLink, EntryCard, ENTRY_PAGE_SIZE, ErrorLine, FormGate, FormMessages, LockedNote, Pager, TimeField, entryStyles as e, readTimes, useStaffAndOutlets } from './EntryKit';

// The turnaround log typed in on the phone, the same as admin-web/app/(admin)/kpi-data/turnaround: one row each time a room or space is got ready again, with who
// did it, when it was left and when it was ready. `outlet` is for the attendant supervisor: their own outlet's team and branch.
export default function TurnaroundEntry({ outlet }: { outlet: boolean }) {
  return <FormGate form="turnaround">{setup => <Turnarounds setup={setup} outlet={outlet} />}</FormGate>;
}

function Turnarounds({ setup, outlet }: { setup: FormSetup; outlet: boolean }) {
  const { system } = useCalendarSystem();
  const today = useMemo(nepalTodayIso, []);
  const { people, outlets, error: setupError, canPick } = useStaffAndOutlets(outlet);
  const words = turnaroundWords(setup.type, setup.people);
  const listName = `the ${inSentence(setup.forms.turnaround.name)}`;

  const [draft, setDraft] = useState<TurnaroundDraft>(() => emptyTurnaround(today));
  const [editing, setEditing] = useState<TurnaroundRow | null>(null);
  const [problem, setProblem] = useState<TurnaroundProblem | null>(null);
  const [formError, setFormError] = useState('');
  const [duplicate, setDuplicate] = useState<TurnaroundDraft | null>(null);
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const [formOpen, setFormOpen] = useState(false);

  const [anchor, setAnchor] = useState(() => todayAnchor());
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
      setList({ key: `${start}|${end}|${page}`, rows: (data as TurnaroundRow[] | null) ?? [], total: count ?? 0, error: error ? loadProblem(listName, error, TURNAROUNDS_MIGRATION) : '' });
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

  async function save() {
    if (saving) return;
    setNotice('');
    setFormError('');
    setDuplicate(null);
    const timed = readTimes(draft, ['left', 'ready']);
    const found = timed.bad ? { field: timed.bad.field, message: timed.bad.message } : turnaroundProblem(timed.draft, today, outlets.length > 0, words);
    setProblem(found);
    if (found) return;
    const clean = timed.draft;
    setSaving(true);
    const row = turnaroundRow(clean);
    const { data, error } = editing
      ? await supabase.from('kpi_turnarounds').update(row).eq('id', editing.id).select('id')
      : await supabase.from('kpi_turnarounds').insert(row).select('id');
    setSaving(false);
    if (error) {
      if (error.code === '23505') setDuplicate(clean);
      else setFormError(isMissingTable(error) ? loadProblem(listName, error, TURNAROUNDS_MIGRATION) : `Could not save: ${error.message}`);
      return;
    }
    if (!data?.length) {
      setFormError('Nothing was saved: you may not have permission to change this turnaround.');
      return;
    }
    setNotice(`Saved: ${row.space} · ${formatAdDate(clean.date, system)} · ${clean.left} to ${clean.ready}.`);
    // Ready for the next line of the paper log: the day, the branch and the person usually stay.
    reset({ ...emptyTurnaround(clean.date), branch: clean.branch, person: clean.person });
    setFormOpen(false);
    setPage(0);
    setReloadKey(k => k + 1);
  }

  const error = (field: keyof TurnaroundDraft) => (problem?.field === field ? problem.message : '');
  const rows = shown?.rows ?? [];
  const problemText = setupError || shown?.error;
  const isDuplicate = (r: TurnaroundRow) =>
    !!duplicate &&
    r.employee_id === duplicate.person &&
    r.turn_date === duplicate.date &&
    r.left_at.slice(0, 5) === duplicate.left &&
    r.space.trim().toLowerCase() === duplicate.space.trim().toLowerCase();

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
        label="New turnaround"
        onPress={() => {
          reset({ ...emptyTurnaround(today), branch: draft.branch, person: draft.person });
          setNotice('');
          setFormOpen(true);
        }}
      />

      {formOpen && (
        <Sheet
          title={editing ? 'Edit turnaround' : 'New turnaround'}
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
              Duplicate: this turnaround is already saved.
            </Text>
          ) : null}
          <View style={{ gap: 6 }}>
            <Text style={{ fontSize: 13, fontWeight: '800', color: '#0f172a' }}>Date</Text>
            <DatePicker value={draft.date} onChange={v => v !== draft.date && change({ date: v })} />
            <ErrorLine text={error('date')} />
          </View>
          {outlets.length > 0 && (
            <>
              <PickerField label="Branch" value={draft.branch} options={outlets.map(o => ({ id: o.id, label: o.name }))} onChange={v => change({ branch: v })} placeholder="Choose…" />
              <ErrorLine text={error('branch')} />
            </>
          )}
          <Field label={words.space} value={draft.space} onChange={v => change({ space: v })} maxLength={SPACE_MAX} error={!!error('space')} />
          <ErrorLine text={error('space')} />
          <PickerField
            label={words.person}
            value={draft.person}
            options={people.filter(p => (p.status === 'active' && canPick(p.id)) || p.id === draft.person).map(p => ({ id: p.id, label: p.name }))}
            onChange={v => change({ person: v })}
            placeholder="Choose…"
          />
          <ErrorLine text={error('person')} />
          <TimeField label={words.left} value={draft.left} onChange={v => change({ left: v })} error={error('left')} />
          <TimeField label="Ready at" value={draft.ready} onChange={v => change({ ready: v })} error={error('ready')} />
          <FormMessages error={formError} notice="" />
          <LockedNote days={[draft.date]} outlet={outlet} />
        </Sheet>
      )}

      <EntryCard title={`Saved ${inSentence(setup.forms.turnaround.name)}`}>
        {!shown ? <Text style={{ fontSize: 14, color: SLATE[600] }}>Loading…</Text> : null}
        {shown && rows.length === 0 ? <Text style={{ fontSize: 14, color: SLATE[600] }}>{shown.error ? 'Could not be read.' : `Nothing in ${label}.`}</Text> : null}
        {rows.map(r => (
          <View key={r.id} style={[e.row, isDuplicate(r) && e.rowBad]}>
            <Text style={e.date}>
              {formatAdDate(r.turn_date, system)} · {r.left_at.slice(0, 5)} to {r.ready_at.slice(0, 5)}
            </Text>
            <Text style={e.body}>
              {r.space} · {nameOf(r.employee_id)}
            </Text>
            <Text style={e.sub}>
              Entered by {r.entered_by_name ?? '—'} · {formatDateTime(r.created_at, system)}
            </Text>
            <EditLink
              label={`Edit the turnaround of ${r.space} on ${formatAdDate(r.turn_date, system)} at ${r.left_at.slice(0, 5)}`}
              onPress={() => {
                reset(turnaroundDraft(r));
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
