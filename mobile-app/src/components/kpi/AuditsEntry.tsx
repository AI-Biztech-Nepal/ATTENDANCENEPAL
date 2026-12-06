import React, { useEffect, useMemo, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { supabase } from '../../lib/supabase';
import { buildMonth, formatAdDate, formatDateTime, monthDateRange, stepAnchor, todayAnchor } from '../../lib/calendar';
import { useCalendarSystem } from '../../lib/CalendarSystemContext';
import { nepalTodayIso } from '../../lib/shift';
import { otherCalendarSpan } from '../../lib/kpi';
import { isMissingTable, loadProblem } from '../../lib/kpiLoad';
import { SETUP_MIGRATION, type FormSetup } from '../../lib/kpiForms';
import {
  AUDITS_MIGRATION, AUDIT_COLUMNS, CHECKLIST_COLUMNS, auditDraft, auditProblem, auditRow, earnedProblem, emptyAudit,
  type AuditDraft, type AuditProblem, type AuditRow, type Checklist,
} from '../../lib/auditLog';
import { useMyEmployeeId } from '../../lib/useMyKpi';
import { colors } from '../../theme';
import DatePicker from '../DatePicker';
import { Button, Message, MonthStepper, Segmented, Sheet, SLATE } from './KpiUi';
import { PickerField } from './FormParts';
import { EditLink, EntryCard, ENTRY_PAGE_SIZE, ErrorLine, FormGate, FormMessages, LockedNote, Pager, entryStyles as e, useStaffAndOutlets } from './EntryKit';

// The company's own checklists typed in on the phone, the same as admin-web/app/(admin)/kpi-data/audits: pick a checklist, then for each check say who,
// where and when, and score each item (never above its points possible). Admin / HR for everyone; `outlet` for an outlet manager: their own outlets'
// team and branches, never a check about themselves. The checklists themselves are made and changed on the website.
export default function AuditsEntry({ outlet }: { outlet: boolean }) {
  return <FormGate form="audits">{setup => <Checklists setup={setup} outlet={outlet} />}</FormGate>;
}

function Checklists({ outlet }: { setup: FormSetup; outlet: boolean }) {
  const { system } = useCalendarSystem();
  const today = useMemo(nepalTodayIso, []);
  const { people, outlets, error: setupError } = useStaffAndOutlets(outlet);
  const me = useMyEmployeeId();

  // Null until read.
  const [checklists, setChecklists] = useState<Checklist[] | null>(null);
  const [checklistError, setChecklistError] = useState('');
  const [chosen, setChosen] = useState('');
  const current = checklists?.find(c => c.kind === chosen) ?? checklists?.[0] ?? null;
  const kind = current?.kind ?? '';

  const [draft, setDraft] = useState<AuditDraft>(() => emptyAudit(today));
  const [editing, setEditing] = useState<AuditRow | null>(null);
  const [problem, setProblem] = useState<AuditProblem | null>(null);
  const [formError, setFormError] = useState('');
  const [duplicate, setDuplicate] = useState<AuditDraft | null>(null);
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  // The form is a pop-up: a new check, or the one being corrected.
  const [formOpen, setFormOpen] = useState(false);

  const [anchor, setAnchor] = useState(() => todayAnchor());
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
      setList({ key: `${kind}|${start}|${end}|${page}`, rows: (data as AuditRow[] | null) ?? [], total: count ?? 0, error: error ? loadProblem('the checks', error, AUDITS_MIGRATION) : '' });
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

  async function save() {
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
    setFormOpen(false);
    setPage(0);
    setReloadKey(k => k + 1);
  }

  const error = (field: 'date' | 'outlet' | 'person') => (problem?.field === field ? problem.message : '');
  // Once a day for each branch, or for each person, as the checklist says.
  const isDuplicate = (r: AuditRow) =>
    !!duplicate && r.audit_date === duplicate.date && (current?.once_per === 'branch' ? !!duplicate.outlet && r.branch_id === duplicate.outlet : r.employee_id === duplicate.person);
  const rows = shown?.rows ?? [];
  const problemText = setupError || checklistError || shown?.error;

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

      {!checklists ? (
        <Text style={{ fontSize: 14, color: SLATE[600] }}>Loading…</Text>
      ) : !current ? (
        <Message title="No checklists yet" text={outlet ? 'Your Admin sets the checklists up.' : 'Make a checklist on the website first.'} />
      ) : (
        <>
          {checklists.length > 1 && (
            <Segmented
              label="Your checklists"
              value={kind}
              options={checklists.map(c => ({ id: c.kind, label: c.name }))}
              onChange={next => {
                setChosen(next);
                reset({ ...emptyAudit(draft.date), outlet: draft.outlet });
                setNotice('');
                setPage(0);
              }}
            />
          )}
          <FormMessages error="" notice={notice} />
          <Button
            label={`New ${current.name}`}
            onPress={() => {
              reset({ ...emptyAudit(today), outlet: draft.outlet });
              setNotice('');
              setFormOpen(true);
            }}
          />

          {formOpen && (
            <Sheet
              title={editing ? `Edit ${current.name}` : current.name}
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
                  Duplicate: this check is already saved.
                </Text>
              ) : null}
              <View style={{ gap: 6 }}>
                <Text style={{ fontSize: 13, fontWeight: '800', color: colors.ink }}>Date</Text>
                <DatePicker value={draft.date} onChange={v => v !== draft.date && change('date', v)} />
                <ErrorLine text={error('date')} />
              </View>
              {outlets.length > 0 && (
                <>
                  <PickerField label="Branch" value={draft.outlet} options={outlets.map(o => ({ id: o.id, label: o.name }))} onChange={v => change('outlet', v)} placeholder="Choose…" />
                  <ErrorLine text={error('outlet')} />
                </>
              )}
              <PickerField
                label={who}
                value={draft.person}
                // A manager does not write down a check about themselves.
                options={people.filter(p => (p.status === 'active' || p.id === draft.person) && !(outlet && p.id === me)).map(p => ({ id: p.id, label: p.name }))}
                onChange={v => change('person', v)}
                placeholder="Choose…"
              />
              <ErrorLine text={error('person')} />
              {lines.map((l, i) => {
                const text = draft.earned[i] ?? '';
                // Too many points shows as it is typed; an empty box only once Save is pressed.
                const wrong = problem?.field === i ? problem.message : earnedProblem(text, l.possible);
                return (
                  <View key={i} style={{ gap: 6 }}>
                    <Text style={{ fontSize: 14, color: colors.ink }}>
                      {l.item} <Text style={{ fontWeight: '800' }}>(out of {l.possible})</Text>
                    </Text>
                    <TextInput
                      accessibilityLabel={`Points earned for ${l.item}`}
                      value={text}
                      onChangeText={v => score(i, v)}
                      keyboardType="number-pad"
                      placeholder="Points earned"
                      placeholderTextColor={colors.slate400}
                      style={{ minHeight: 44, borderWidth: 1, borderColor: wrong ? colors.critical : SLATE[300], borderRadius: 10, paddingHorizontal: 12, fontSize: 15, color: colors.ink, backgroundColor: colors.white }}
                    />
                    <ErrorLine text={wrong} />
                  </View>
                );
              })}
              <FormMessages error={formError} notice="" />
              <LockedNote days={[draft.date]} outlet={outlet} />
            </Sheet>
          )}

          <EntryCard title="Saved checks">
            {!shown ? <Text style={{ fontSize: 14, color: SLATE[600] }}>Loading…</Text> : null}
            {shown && rows.length === 0 ? <Text style={{ fontSize: 14, color: SLATE[600] }}>{shown.error ? 'Could not be read.' : `No checks in ${label}.`}</Text> : null}
            {rows.map(r => (
              <View key={r.id} style={[e.row, isDuplicate(r) && e.rowBad]}>
                <Text style={e.date}>
                  {formatAdDate(r.audit_date, system)} · {nameOf(r.employee_id)}
                </Text>
                {current.once_per === 'branch' && branchName(r.branch_id) ? <Text style={e.sub}>{branchName(r.branch_id)}</Text> : null}
                <Text style={e.body}>
                  {r.points_earned} of {r.points_possible} points
                </Text>
                <Text style={e.sub}>
                  Entered by {r.entered_by_name ?? '—'} · {formatDateTime(r.created_at, system)}
                </Text>
                <EditLink
                  label={`Edit the check of ${nameOf(r.employee_id)} on ${formatAdDate(r.audit_date, system)}`}
                  onPress={() => {
                    reset(auditDraft(r));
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
      )}
    </>
  );
}
