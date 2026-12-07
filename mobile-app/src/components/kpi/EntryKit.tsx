import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { supabase } from '../../lib/supabase';
import { formatAdDate } from '../../lib/calendar';
import { useCalendarSystem } from '../../lib/CalendarSystemContext';
import { lockedMonth } from '../../lib/kpiPublish';
import { useKpiMonths } from '../../lib/useKpiMonths';
import { loadOutletBranches, useOutletLockedMonths } from '../../lib/outlet';
import type { FormId, FormSetup } from '../../lib/kpiForms';
import { useFormSetup } from '../../lib/useFormSetup';
import type { Employee } from '../../types';
import { colors } from '../../theme';
import { Message, SLATE } from './KpiUi';
import { Field } from './FormParts';

// The pieces the typed-in forms (audits, complaints) share on the phone: the same ones as admin-web/components/kpi/EntryParts.tsx. Admin / HR
// type for everyone and every branch; an outlet manager (`outlet`) for their own outlets' team and branches only.

export const ENTRY_PAGE_SIZE = 10;

/** Everyone in the company and its branches, for the pickers; for an outlet manager the team and their outlets.
 * `canPick(id)` leaves the signed-in person out: nobody but the Admin may type KPI rows about themselves (20261207200000,
 * 20261207220000). `canPick(id, true)` keeps a front desk in, where they may still be: the receiver of a visit, the handler of an enquiry. */
export function useStaffAndOutlets(outlet: boolean) {
  const [people, setPeople] = useState<Employee[]>([]);
  const [outlets, setOutlets] = useState<{ id: string; name: string }[]>([]);
  const [error, setError] = useState('');
  const [self, setSelf] = useState({ me: '', desk: false });
  useEffect(() => {
    (async () => {
      const staff = outlet ? await supabase.rpc('outlet_team') : await supabase.from('employees').select('id, name, department, gender, status').order('name');
      const branches = outlet ? await loadOutletBranches() : (await supabase.from('branches').select('id, name').order('name')).data;
      if (staff.error) setError(`Could not load the employees: ${staff.error.message}`);
      setPeople((staff.data ?? []) as unknown as Employee[]);
      setOutlets(branches ?? []);
      setSelf(await fetchKpiSelf());
    })();
  }, [outlet]);
  const canPick = (id: string, deskMay = false) => id !== self.me || (deskMay && self.desk);
  return { people, outlets, error, canPick };
}

async function fetchKpiSelf(): Promise<{ me: string; desk: boolean }> {
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return { me: '', desk: false };
  const p = (await supabase.from('profiles').select('role, employee_id').eq('id', auth.user.id).single()).data as { role?: string; employee_id?: string | null } | null;
  if (!p?.employee_id || p.role === 'admin') return { me: '', desk: false };
  return { me: p.employee_id, desk: p.role === 'employee' && (await supabase.rpc('my_staff_role')).data === 'front_desk' };
}

/** Shows a form only to a company that switched it on, and hands over that company's setup. */
export function FormGate({ form, children }: { form: FormId; children: (setup: FormSetup) => React.ReactNode }) {
  const { loading, setup, error } = useFormSetup();
  if (loading) return <Text style={{ fontSize: 14, color: SLATE[600] }}>Loading…</Text>;
  if (error) return <Message title={error} />;
  if (!setup?.forms[form].on) return <Message title="This form is not switched on." />;
  return <>{children(setup)}</>;
}

/** A time typed as HH:MM ("9:30" is read as 09:30), or null when it is not a time. The phone has no time box like the website's. */
export function readTime(text: string): string | null {
  const m = /^([0-9]{1,2}):([0-9]{2})$/.exec(text.trim());
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  return `${m[1].padStart(2, '0')}:${m[2]}`;
}

/** The draft with each named time box read as HH:MM (an empty one stays empty), or the first one that is not a time. */
export function readTimes<D extends Record<string, string>>(draft: D, fields: (keyof D & string)[]): { draft: D; bad: { field: keyof D & string; message: string } | null } {
  const next: Record<string, string> = { ...draft };
  for (const field of fields) {
    if (!draft[field].trim()) continue;
    const t = readTime(draft[field]);
    if (!t) return { draft, bad: { field, message: 'Type the time as HH:MM, like 09:30.' } };
    next[field] = t;
  }
  return { draft: next as D, bad: null };
}

/** A box for a time of day, typed as HH:MM. */
export function TimeField({ label, value, onChange, error, optional }: { label: string; value: string; onChange: (v: string) => void; error: string; optional?: boolean }) {
  return (
    <>
      <Field label={label} value={value} onChange={onChange} placeholder="HH:MM" keyboard="numbers-and-punctuation" maxLength={5} error={!!error} optional={optional} />
      <ErrorLine text={error} />
    </>
  );
}

/** What went wrong, or what was just saved, above a form's buttons. */
export function FormMessages({ error, notice }: { error: string; notice: string }) {
  return (
    <>
      {error ? (
        <Text accessibilityRole="alert" style={s.error}>
          {error}
        </Text>
      ) : null}
      {notice ? (
        <Text accessibilityRole="alert" style={s.notice}>
          {notice}
        </Text>
      ) : null}
    </>
  );
}

/** What is wrong with a box, under it. */
export function ErrorLine({ text }: { text: string }) {
  return text ? (
    <Text accessibilityRole="alert" style={s.fieldError}>
      {text}
    </Text>
  ) : null;
}

/** Shown when one of an entry's days is in a published month: what is typed counts once that month is reopened. */
export function LockedNote({ days, outlet }: { days: string[]; outlet: boolean }) {
  const { months: adminMonths } = useKpiMonths();
  const managerMonths = useOutletLockedMonths(outlet);
  // An outlet manager cannot read the months table, so theirs come through outlet_locked_months().
  const months = outlet ? managerMonths : adminMonths;
  const { system } = useCalendarSystem();
  const month = days.map(day => (day ? lockedMonth(months, day) : null)).find(Boolean);
  if (!month) return null;
  return (
    <Text accessibilityRole="alert" style={s.locked}>
      {formatAdDate(month.period_start, system)} to {formatAdDate(month.period_end, system)} is published. This entry will wait until the month is reopened.
    </Text>
  );
}

/** "1–10 of 38" with Previous and Next. */
export function Pager({ page, shown, total, onPage }: { page: number; shown: number; total: number; onPage: (page: number) => void }) {
  const lastPage = Math.max(0, Math.ceil(total / ENTRY_PAGE_SIZE) - 1);
  if (total <= ENTRY_PAGE_SIZE) return null;
  return (
    <View style={s.pager}>
      <Text style={s.pagerText}>{shown > 0 ? `${page * ENTRY_PAGE_SIZE + 1}–${page * ENTRY_PAGE_SIZE + shown} of ${total}` : ''}</Text>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {[
          { text: 'Previous', off: page === 0, to: page - 1 },
          { text: 'Next', off: page >= lastPage, to: page + 1 },
        ].map(b => (
          <TouchableOpacity key={b.text} accessibilityRole="button" accessibilityLabel={`${b.text} page`} disabled={b.off} onPress={() => onPage(b.to)} style={[s.pagerBtn, b.off && { opacity: 0.5 }]}>
            <Text style={s.pagerBtnText}>{b.text}</Text>
          </TouchableOpacity>
        ))}
      </View>
    </View>
  );
}

/** A white card, like the website's form and list boxes. */
export function EntryCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={s.card}>
      <Text style={s.cardTitle} accessibilityRole="header">
        {title}
      </Text>
      {children}
    </View>
  );
}

/** The small outlined Edit button of a saved row. */
export function EditLink({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <TouchableOpacity accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={s.edit}>
      <Text style={s.editText}>Edit</Text>
    </TouchableOpacity>
  );
}

export const entryStyles = StyleSheet.create({
  row: { borderTopWidth: 1, borderTopColor: colors.slate100, paddingTop: 12, gap: 3 },
  rowBad: { backgroundColor: colors.criticalBg, borderRadius: 8, padding: 8 },
  date: { fontSize: 13, fontWeight: '800', color: colors.ink },
  body: { fontSize: 14, color: colors.ink },
  sub: { fontSize: 12, color: SLATE[600] },
  alert: { fontSize: 13, fontWeight: '800', color: colors.criticalText, backgroundColor: colors.criticalBg, borderRadius: 8, padding: 10 },
  buttons: { flexDirection: 'row', gap: 10 },
  clear: { alignSelf: 'flex-start', paddingVertical: 8 },
  clearText: { fontSize: 13, fontWeight: '800', color: colors.accent },
});

const s = StyleSheet.create({
  error: { fontSize: 14, fontWeight: '700', color: colors.criticalText },
  notice: { fontSize: 13, fontWeight: '700', color: '#065f46', backgroundColor: '#ecfdf5', borderRadius: 8, padding: 10 },
  fieldError: { fontSize: 12, fontWeight: '800', color: colors.criticalText, marginTop: -6 },
  locked: { fontSize: 13, fontWeight: '800', color: colors.warningText, backgroundColor: colors.warningBg, borderRadius: 8, padding: 10 },
  pager: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderTopWidth: 1, borderTopColor: colors.slate100, paddingTop: 12 },
  pagerText: { fontSize: 13, color: SLATE[600] },
  pagerBtn: { minHeight: 40, paddingHorizontal: 14, borderRadius: 8, borderWidth: 1, borderColor: SLATE[300], alignItems: 'center', justifyContent: 'center', backgroundColor: colors.white },
  pagerBtnText: { fontSize: 13, fontWeight: '700', color: colors.ink },
  card: { backgroundColor: colors.white, borderRadius: 14, borderWidth: 1, borderColor: colors.slate200, padding: 16, gap: 12 },
  cardTitle: { fontSize: 17, fontWeight: '800', color: colors.ink },
  edit: { alignSelf: 'flex-start', minHeight: 40, minWidth: 48, justifyContent: 'center' },
  editText: { fontSize: 13, fontWeight: '800', color: colors.accent },
});
