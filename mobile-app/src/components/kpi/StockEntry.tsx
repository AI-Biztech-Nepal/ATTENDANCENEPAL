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
  STOCKOUTS_MIGRATION, STOCKOUT_COLUMNS, STOCK_ITEM_MAX, emptyStockout, sameStockout, stockPerson, stockoutDraft, stockoutProblem, stockoutRow,
  type StockoutDraft, type StockoutProblem, type StockoutRow,
} from '../../lib/stockLog';
import DatePicker from '../DatePicker';
import { Button, Message, MonthStepper, Sheet, SLATE } from './KpiUi';
import { Field, PickerField } from './FormParts';
import { EditLink, EntryCard, ENTRY_PAGE_SIZE, ErrorLine, FormGate, FormMessages, LockedNote, Pager, entryStyles as e, useStaffAndOutlets } from './EntryKit';

// The stock log typed in on the phone, the same as admin-web/app/(admin)/kpi-data/stock: one row each time an item runs out, with who was responsible. The same
// item at the same branch on the same day is one stockout. `outlet` is for the attendant supervisor: their own outlet's team and branch.
export default function StockEntry({ outlet }: { outlet: boolean }) {
  return <FormGate form="stock">{setup => <Stockouts setup={setup} outlet={outlet} />}</FormGate>;
}

function Stockouts({ setup, outlet }: { setup: FormSetup; outlet: boolean }) {
  const { system } = useCalendarSystem();
  const today = useMemo(nepalTodayIso, []);
  const { people, outlets, error: setupError, canPick } = useStaffAndOutlets(outlet);
  const who = stockPerson(setup.type);
  const listName = `the ${inSentence(setup.forms.stock.name)}`;

  const [draft, setDraft] = useState<StockoutDraft>(() => emptyStockout(today));
  const [editing, setEditing] = useState<StockoutRow | null>(null);
  const [problem, setProblem] = useState<StockoutProblem | null>(null);
  const [formError, setFormError] = useState('');
  const [duplicate, setDuplicate] = useState<StockoutDraft | null>(null);
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const [formOpen, setFormOpen] = useState(false);

  const [anchor, setAnchor] = useState(() => todayAnchor());
  const [page, setPage] = useState(0);
  const [list, setList] = useState<{ key: string; rows: StockoutRow[]; total: number; error: string } | null>(null);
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
        .from('kpi_stockouts')
        .select(STOCKOUT_COLUMNS, { count: 'exact' })
        .gte('stock_date', start)
        .lte('stock_date', end)
        .order('stock_date', { ascending: false })
        .order('created_at', { ascending: false })
        .range(page * ENTRY_PAGE_SIZE, page * ENTRY_PAGE_SIZE + ENTRY_PAGE_SIZE - 1);
      if (!live) return;
      setList({ key: `${start}|${end}|${page}`, rows: (data as StockoutRow[] | null) ?? [], total: count ?? 0, error: error ? loadProblem(listName, error, STOCKOUTS_MIGRATION) : '' });
    })();
    return () => {
      live = false;
    };
  }, [start, end, page, reloadKey, listName]);

  const nameOf = (id: string) => people.find(p => p.id === id)?.name ?? '—';
  const branchName = (id: string | null) => outlets.find(o => o.id === id)?.name ?? '';

  function change(next: Partial<StockoutDraft>) {
    setDraft(d => ({ ...d, ...next }));
    setProblem(null);
    setDuplicate(null);
    setFormError('');
    setNotice('');
  }

  function reset(next: StockoutDraft = emptyStockout(today)) {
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
    const found = stockoutProblem(draft, today, outlets.length > 0);
    setProblem(found);
    if (found) return;
    setSaving(true);
    const row = stockoutRow(draft);
    const { data, error } = editing
      ? await supabase.from('kpi_stockouts').update(row).eq('id', editing.id).select('id')
      : await supabase.from('kpi_stockouts').insert(row).select('id');
    setSaving(false);
    if (error) {
      if (error.code === '23505') setDuplicate(draft);
      else setFormError(isMissingTable(error) ? loadProblem(listName, error, STOCKOUTS_MIGRATION) : `Could not save: ${error.message}`);
      return;
    }
    if (!data?.length) {
      setFormError('Nothing was saved: you may not have permission to change this stockout.');
      return;
    }
    setNotice(`Saved: ${row.item} · ${formatAdDate(draft.date, system)}.`);
    // Ready for the next line of the paper log: the day, the branch and the person usually stay.
    reset({ ...emptyStockout(draft.date), branch: draft.branch, person: draft.person });
    setFormOpen(false);
    setPage(0);
    setReloadKey(k => k + 1);
  }

  const error = (field: keyof StockoutDraft) => (problem?.field === field ? problem.message : '');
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
        label="New stockout"
        onPress={() => {
          reset({ ...emptyStockout(today), branch: draft.branch, person: draft.person });
          setNotice('');
          setFormOpen(true);
        }}
      />

      {formOpen && (
        <Sheet
          title={editing ? 'Edit stockout' : 'New stockout'}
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
              Duplicate: this stockout is already saved.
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
          <Field label="Item that ran out" value={draft.item} onChange={v => change({ item: v })} maxLength={STOCK_ITEM_MAX} error={!!error('item')} />
          <ErrorLine text={error('item')} />
          <PickerField
            label={who}
            value={draft.person}
            options={people.filter(p => (p.status === 'active' && canPick(p.id)) || p.id === draft.person).map(p => ({ id: p.id, label: p.name }))}
            onChange={v => change({ person: v })}
            placeholder="Choose…"
          />
          <ErrorLine text={error('person')} />
          <FormMessages error={formError} notice="" />
          <LockedNote days={[draft.date]} outlet={outlet} />
        </Sheet>
      )}

      <EntryCard title={`Saved ${inSentence(setup.forms.stock.name)}`}>
        {!shown ? <Text style={{ fontSize: 14, color: SLATE[600] }}>Loading…</Text> : null}
        {shown && rows.length === 0 ? <Text style={{ fontSize: 14, color: SLATE[600] }}>{shown.error ? 'Could not be read.' : `Nothing in ${label}.`}</Text> : null}
        {rows.map(r => (
          <View key={r.id} style={[e.row, duplicate && sameStockout(r, duplicate) && e.rowBad]}>
            <Text style={e.date}>{formatAdDate(r.stock_date, system)}</Text>
            <Text style={e.body}>
              {r.item} · {who}: {nameOf(r.employee_id)}
              {branchName(r.branch_id) ? ` · ${branchName(r.branch_id)}` : ''}
            </Text>
            <Text style={e.sub}>
              Entered by {r.entered_by_name ?? '—'} · {formatDateTime(r.created_at, system)}
            </Text>
            <EditLink
              label={`Edit the stockout of ${r.item} on ${formatAdDate(r.stock_date, system)}`}
              onPress={() => {
                reset(stockoutDraft(r));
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
