import React, { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { supabase } from '../../lib/supabase';
import { buildMonth, formatAdDate, monthDateRange, stepAnchor, todayAnchor } from '../../lib/calendar';
import { useCalendarSystem } from '../../lib/CalendarSystemContext';
import { nepalTodayIso } from '../../lib/shift';
import { otherCalendarSpan } from '../../lib/kpi';
import { isMissingTable, loadProblem } from '../../lib/kpiLoad';
import { inSentence, type FormSetup } from '../../lib/kpiForms';
import {
  FIGURES, REVENUE_COLUMNS, REVENUE_MIGRATION, figuresChanged, figuresOf, figuresProblem, figuresRow, revenueLines, revenueShares,
  type Figure, type Figures, type RevenueLine, type RevenueRow,
} from '../../lib/revenueLog';
import { colors } from '../../theme';
import { Button, Message, MonthStepper, SLATE } from './KpiUi';
import { Field } from './FormParts';
import { confirmAsync } from '../hr/HrKit';
import { EntryCard, ErrorLine, FormGate, FormMessages, LockedNote, entryStyles as e } from './EntryKit';

// The month's revenue, budget and cost, one card for each branch (or one for the whole company), saved together, the same as
// admin-web/app/(admin)/kpi-data/revenue. A month is the Nepali or English month on screen; days the other calendar's month already covers cannot be entered twice.
// Each saved entry has a Remove button (asks first), as on the website.
export default function RevenueEntry({ outlet }: { outlet: boolean }) {
  return <FormGate form="revenue">{setup => <Revenue setup={setup} outlet={outlet} />}</FormGate>;
}

const money = (value: number | string | null) => (value == null ? '—' : Number(value).toLocaleString(undefined, { maximumFractionDigits: 2 }));
const percent = (value: number | null) => (value == null ? '—' : `${value}%`);

function Revenue({ setup, outlet }: { setup: FormSetup; outlet: boolean }) {
  const { system } = useCalendarSystem();
  const today = useMemo(nepalTodayIso, []);
  const listName = `the ${inSentence(setup.forms.revenue.name)}`;

  // Null until read: a company with branches must not be shown the whole-company line while they load.
  const [branches, setBranches] = useState<{ id: string; name: string }[] | null>(null);
  const [anchor, setAnchor] = useState(() => todayAnchor());
  const [list, setList] = useState<{ key: string; rows: RevenueRow[]; error: string } | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [drafts, setDrafts] = useState<Record<string, Figures>>({});
  const [problems, setProblems] = useState<Record<string, { field: Figure; message: string }>>({});
  const [branchError, setBranchError] = useState('');
  const [formError, setFormError] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);

  const { start, end } = useMemo(() => monthDateRange(system, anchor), [system, anchor]);
  const label = useMemo(() => buildMonth(system, anchor).label, [system, anchor]);
  const otherSpan = useMemo(() => otherCalendarSpan(system, start, end), [system, start, end]);
  const listKey = `${start}|${end}`;
  const shown = list?.key === listKey ? list : null;
  const notBegun = start > today;

  useEffect(() => {
    supabase
      .from('branches')
      .select('id, name')
      .order('name')
      .then(({ data, error }) => {
        if (error) setBranchError(`Could not load the branches: ${error.message}`);
        else setBranches(data ?? []);
      });
  }, []);

  useEffect(() => {
    let live = true;
    // Every entry that touches these days, whichever calendar it was typed in.
    supabase
      .from('kpi_revenue')
      .select(REVENUE_COLUMNS)
      .lte('period_start', end)
      .gte('period_end', start)
      .order('period_start', { ascending: true })
      .then(({ data, error }) => {
        if (live) setList({ key: `${start}|${end}`, rows: (data as RevenueRow[] | null) ?? [], error: error ? loadProblem(listName, error, REVENUE_MIGRATION) : '' });
      });
    return () => {
      live = false;
    };
  }, [start, end, reloadKey, listName]);

  // Switching the month shows other figures: what was typed belongs to the one left behind.
  useEffect(() => {
    setDrafts({});
    setProblems({});
    setFormError('');
    setNotice('');
  }, [listKey]);

  const lines = shown && !shown.error && branches ? revenueLines(branches, shown.rows, start, end) : null;
  const changed = (lines ?? []).filter(l => drafts[l.branch] && !l.overlapping.length && figuresChanged(drafts[l.branch], l.saved));
  const loadError = shown?.error || branchError;

  function type(branch: string, saved: RevenueRow | null, field: Figure, value: string) {
    setDrafts(d => ({ ...d, [branch]: { ...(d[branch] ?? figuresOf(saved)), [field]: value } }));
    setProblems(p => {
      const next = { ...p };
      delete next[branch];
      return next;
    });
    setFormError('');
    setNotice('');
  }

  async function save() {
    if (saving || !lines) return;
    setNotice('');
    setFormError('');
    const wrong = Object.fromEntries(changed.map(l => [l.branch, figuresProblem(drafts[l.branch], notBegun)]).filter(([, p]) => p)) as typeof problems;
    setProblems(wrong);
    if (Object.keys(wrong).length) return;
    if (!changed.length) {
      setFormError('Nothing has been changed.');
      return;
    }
    setSaving(true);
    const failed: string[] = [];
    const done: string[] = [];
    const taken: string[] = [];
    for (const line of changed) {
      const figures = figuresRow(drafts[line.branch]);
      const { data, error } = line.saved
        ? await supabase.from('kpi_revenue').update(figures).eq('id', line.saved.id).select(REVENUE_COLUMNS)
        : await supabase.from('kpi_revenue').insert({ ...figures, branch_id: line.branch || null, period_start: start, period_end: end }).select(REVENUE_COLUMNS);
      const row = (data as RevenueRow[] | null)?.[0];
      if (!error && row) {
        done.push(line.branch);
      } else {
        // Someone else got there first: drop what was typed, so their figures show instead of looking replaced.
        if (error?.code === '23505') taken.push(line.branch);
        const why = !error
          ? 'you may not have permission'
          : error.code === '23505'
            ? 'figures for these days are already saved'
            : isMissingTable(error)
              ? loadProblem(listName, error, REVENUE_MIGRATION)
              : error.message;
        failed.push(`${line.name}: ${why}`);
      }
    }
    setSaving(false);
    // What was saved now comes from the database; what failed for another reason stays in its boxes.
    setDrafts(d => Object.fromEntries(Object.entries(d).filter(([branch]) => !done.includes(branch) && !taken.includes(branch))));
    if (failed.length) setFormError(`Not saved. ${failed.join('; ')}.`);
    if (done.length) setNotice(`Saved ${done.length} of ${changed.length} for ${label}.`);
    setReloadKey(k => k + 1);
  }

  // Asks first, then deletes the entry the way the website does and drops it from the list at once.
  async function remove(line: RevenueLine, row: RevenueRow) {
    const period = `${formatAdDate(row.period_start, system)} to ${formatAdDate(row.period_end, system)}`;
    if (!(await confirmAsync('Remove these figures?', `The figures of ${line.name} for ${period} will be removed.`, 'Remove', true))) return;
    setNotice('');
    setFormError('');
    const { data, error } = await supabase.from('kpi_revenue').delete().eq('id', row.id).select('id');
    if (error || !data?.length) {
      setFormError(error ? `Could not remove: ${error.message}` : 'Nothing was removed: you may not have permission.');
      return;
    }
    setList(l => (l?.key === listKey ? { ...l, rows: l.rows.filter(r => r.id !== row.id) } : l));
    // Changes typed over the removed entry go with it.
    if (line.saved) setDrafts(d => Object.fromEntries(Object.entries(d).filter(([branch]) => branch !== line.branch)));
    setNotice(`Removed the figures of ${line.name}.`);
    setReloadKey(k => k + 1);
  }

  const removeLink = (line: RevenueLine, row: RevenueRow) => (
    <TouchableOpacity accessibilityRole="button" accessibilityLabel={`Remove the figures of ${line.name} from ${formatAdDate(row.period_start, system)}`} onPress={() => remove(line, row)} style={s.remove}>
      <Text style={s.removeText}>Remove</Text>
    </TouchableOpacity>
  );

  return (
    <>
      <MonthStepper label={label} subtitle={otherSpan} onPrevious={() => setAnchor(a => stepAnchor(system, a, -1))} onNext={() => setAnchor(a => stepAnchor(system, a, 1))} />
      {loadError ? <Message title={loadError} /> : null}
      {!lines && !loadError ? <Text style={{ fontSize: 14, color: SLATE[600] }}>Loading…</Text> : null}
      {lines && lines.length === 0 ? <Message title="There are no branches yet." /> : null}
      {lines?.map(line => {
        const draft = drafts[line.branch] ?? figuresOf(line.saved);
        const problem = problems[line.branch];
        const covered = line.overlapping.length > 0;
        return (
          <EntryCard key={line.branch} title={line.name}>
            {covered ? (
              <>
                <Text style={s.covered}>Figures already cover these days, so nothing can be typed for them here:</Text>
                {line.overlapping.map(r => (
                  <View key={r.id}>
                    <Text style={e.sub}>
                      {formatAdDate(r.period_start, system)} to {formatAdDate(r.period_end, system)}: revenue {money(r.revenue)} · budget {money(r.budget)} · cost {money(r.cost)}
                    </Text>
                    {removeLink(line, r)}
                  </View>
                ))}
              </>
            ) : (
              <>
                {FIGURES.map(f => (
                  <View key={f.field}>
                    <Field
                      label={`${line.name} ${f.title.toLowerCase()}`}
                      value={draft[f.field]}
                      onChange={v => type(line.branch, line.saved, f.field, v)}
                      keyboard="decimal-pad"
                      maxLength={16}
                      error={problem?.field === f.field}
                    />
                    <ErrorLine text={problem?.field === f.field ? problem.message : ''} />
                  </View>
                ))}
                {line.saved ? (
                  <View>
                    <Text style={e.sub}>Revenue against budget {percent(revenueShares(line.saved).vsBudget)}</Text>
                    <Text style={e.sub}>Cost share of revenue {percent(revenueShares(line.saved).costShare)}</Text>
                    <Text style={e.sub}>Entered by {line.saved.entered_by_name ?? '—'}</Text>
                    {removeLink(line, line.saved)}
                  </View>
                ) : (
                  <Text style={e.sub}>Nothing saved yet.</Text>
                )}
              </>
            )}
          </EntryCard>
        );
      })}
      <FormMessages error={formError} notice={notice} />
      <LockedNote days={[start]} outlet={outlet} />
      {lines && lines.length > 0 ? <Button label={saving ? 'Saving…' : `Save ${label}`} onPress={save} busy={saving} /> : null}
    </>
  );
}

const s = StyleSheet.create({
  covered: { fontSize: 13, fontWeight: '700', color: colors.warningText },
  remove: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' },
  removeText: { fontSize: 13, fontWeight: '800', color: colors.criticalText },
});
