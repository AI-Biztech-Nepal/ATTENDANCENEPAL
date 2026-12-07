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
  DESCRIPTION_MAX, INCIDENTS_MIGRATION, INCIDENT_COLUMNS, emptyIncident, incidentDraft, incidentProblem, incidentRow, safetyPerson, sameIncident,
  type IncidentDraft, type IncidentProblem, type IncidentRow,
} from '../../lib/safetyLog';
import DatePicker from '../DatePicker';
import { Button, Message, MonthStepper, Sheet, SLATE } from './KpiUi';
import { Field, PickerField } from './FormParts';
import { EditLink, EntryCard, ENTRY_PAGE_SIZE, ErrorLine, FormGate, FormMessages, LockedNote, Pager, entryStyles as e, useStaffAndOutlets } from './EntryKit';

// The safety log typed in on the phone, the same as admin-web/app/(admin)/kpi-data/safety: one row for each safety incident, what happened and, when someone was,
// who was responsible. `outlet` is for the attendant supervisor: their own outlet's team and branch.
export default function SafetyEntry({ outlet }: { outlet: boolean }) {
  return <FormGate form="safety">{setup => <Incidents setup={setup} outlet={outlet} />}</FormGate>;
}

function Incidents({ setup, outlet }: { setup: FormSetup; outlet: boolean }) {
  const { system } = useCalendarSystem();
  const today = useMemo(nepalTodayIso, []);
  const { people, outlets, error: setupError, canPick } = useStaffAndOutlets(outlet);
  const who = safetyPerson(setup.type);
  const listName = `the ${inSentence(setup.forms.safety.name)}`;

  const [draft, setDraft] = useState<IncidentDraft>(() => emptyIncident(today));
  const [editing, setEditing] = useState<IncidentRow | null>(null);
  const [problem, setProblem] = useState<IncidentProblem | null>(null);
  const [formError, setFormError] = useState('');
  const [duplicate, setDuplicate] = useState<IncidentDraft | null>(null);
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const [formOpen, setFormOpen] = useState(false);

  const [anchor, setAnchor] = useState(() => todayAnchor());
  const [page, setPage] = useState(0);
  const [list, setList] = useState<{ key: string; rows: IncidentRow[]; total: number; error: string } | null>(null);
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
        .from('kpi_incidents')
        .select(INCIDENT_COLUMNS, { count: 'exact' })
        .gte('incident_date', start)
        .lte('incident_date', end)
        .order('incident_date', { ascending: false })
        .order('created_at', { ascending: false })
        .range(page * ENTRY_PAGE_SIZE, page * ENTRY_PAGE_SIZE + ENTRY_PAGE_SIZE - 1);
      if (!live) return;
      setList({ key: `${start}|${end}|${page}`, rows: (data as IncidentRow[] | null) ?? [], total: count ?? 0, error: error ? loadProblem(listName, error, INCIDENTS_MIGRATION) : '' });
    })();
    return () => {
      live = false;
    };
  }, [start, end, page, reloadKey, listName]);

  const nameOf = (id: string | null) => (id ? (people.find(p => p.id === id)?.name ?? '—') : 'No one');
  const branchName = (id: string | null) => outlets.find(o => o.id === id)?.name ?? '';

  function change(next: Partial<IncidentDraft>) {
    setDraft(d => ({ ...d, ...next }));
    setProblem(null);
    setDuplicate(null);
    setFormError('');
    setNotice('');
  }

  function reset(next: IncidentDraft = emptyIncident(today)) {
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
    const found = incidentProblem(draft, today, outlets.length > 0);
    setProblem(found);
    if (found) return;
    setSaving(true);
    const row = incidentRow(draft);
    const { data, error } = editing
      ? await supabase.from('kpi_incidents').update(row).eq('id', editing.id).select('id')
      : await supabase.from('kpi_incidents').insert(row).select('id');
    setSaving(false);
    if (error) {
      if (error.code === '23505') setDuplicate(draft);
      else setFormError(isMissingTable(error) ? loadProblem(listName, error, INCIDENTS_MIGRATION) : `Could not save: ${error.message}`);
      return;
    }
    if (!data?.length) {
      setFormError('Nothing was saved: you may not have permission to change this incident.');
      return;
    }
    setNotice(`Saved: incident of ${formatAdDate(draft.date, system)}.`);
    // Ready for the next line of the paper log: the day and the branch usually stay; who was responsible does not.
    reset({ ...emptyIncident(draft.date), branch: draft.branch });
    setFormOpen(false);
    setPage(0);
    setReloadKey(k => k + 1);
  }

  const error = (field: keyof IncidentDraft) => (problem?.field === field ? problem.message : '');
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
        label="New incident"
        onPress={() => {
          reset({ ...emptyIncident(today), branch: draft.branch });
          setNotice('');
          setFormOpen(true);
        }}
      />

      {formOpen && (
        <Sheet
          title={editing ? 'Edit incident' : 'New incident'}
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
              Duplicate: this incident is already saved.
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
          <Field label="What happened" value={draft.what} onChange={v => change({ what: v })} multiline maxLength={DESCRIPTION_MAX} error={!!error('what')} />
          <ErrorLine text={error('what')} />
          <PickerField
            label={who}
            value={draft.person}
            options={[{ id: '', label: 'No one' }, ...people.filter(p => (p.status === 'active' && canPick(p.id)) || p.id === draft.person).map(p => ({ id: p.id, label: p.name }))]}
            onChange={v => change({ person: v })}
            placeholder="No one"
          />
          <FormMessages error={formError} notice="" />
          <LockedNote days={[draft.date]} outlet={outlet} />
        </Sheet>
      )}

      <EntryCard title={`Saved ${inSentence(setup.forms.safety.name)}`}>
        {!shown ? <Text style={{ fontSize: 14, color: SLATE[600] }}>Loading…</Text> : null}
        {shown && rows.length === 0 ? <Text style={{ fontSize: 14, color: SLATE[600] }}>{shown.error ? 'Could not be read.' : `Nothing in ${label}.`}</Text> : null}
        {rows.map(r => (
          <View key={r.id} style={[e.row, duplicate && sameIncident(r, duplicate) && e.rowBad]}>
            <Text style={e.date}>
              {formatAdDate(r.incident_date, system)}
              {branchName(r.branch_id) ? ` · ${branchName(r.branch_id)}` : ''}
            </Text>
            <Text style={e.body}>{r.description}</Text>
            <Text style={e.sub}>
              {who}: {nameOf(r.employee_id)} · Entered by {r.entered_by_name ?? '—'} · {formatDateTime(r.created_at, system)}
            </Text>
            <EditLink
              label={`Edit the incident of ${formatAdDate(r.incident_date, system)}: ${r.description.slice(0, 40)}`}
              onPress={() => {
                reset(incidentDraft(r));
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
