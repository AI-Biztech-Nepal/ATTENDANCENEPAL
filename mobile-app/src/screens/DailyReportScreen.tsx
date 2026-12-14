import React, { useCallback, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { supabase } from '../lib/supabase';
import { colors } from '../theme';
import { formatAdDate } from '../lib/calendar';
import { useCalendarSystem } from '../lib/CalendarSystemContext';
import { nepalDateKey } from '../lib/shift';
import { DUTIES, dutiesFor, readAnswers } from '../lib/dailyReport';
import { usePending } from '../lib/pending';

type Org = { id: string; org_role: string; services: Record<string, string | undefined> };
type Report = { user_id: string; answers: Record<string, string> };
type Member = { user_id: string; full_name: string | null; email: string; status: string };
type Me = { userId: string; org: Org; access: Record<string, string> };

const core = () => supabase.schema('core' as never);
const dayBefore = (key: string, days: number) => new Date(Date.parse(`${key}T00:00:00Z`) - days * 86400000).toISOString().slice(0, 10);

/** Who is signed in, the business they are working in, and what was switched off for them. */
export async function whoAmI(): Promise<Me> {
  const { data, error } = await core().rpc('my_context');
  if (error) throw error;
  const ctx = data as unknown as { user_id: string; active_org_id: string | null; orgs: Org[] } | null;
  const org = ctx?.orgs.find(o => o.id === ctx.active_org_id) ?? ctx?.orgs[0];
  if (!ctx || !org?.services.task) throw new Error('Your account does not have the Task app.');
  let access: Record<string, string> = {};
  if (org.org_role !== 'owner') {
    const r = await core().from('member_access').select('access').eq('org_id', org.id).eq('user_id', ctx.user_id).maybeSingle();
    // Never guess when a restriction cannot be read.
    if (r.error && !['PGRST205', '42P01'].includes(r.error.code)) throw r.error;
    access = ((r.data as { access?: Record<string, string> } | null)?.access) ?? {};
  }
  if (access['task.duties'] === 'none') throw new Error('The Daily Task Report is switched off for you.');
  return { userId: ctx.user_id, org, access };
}

/** What each person did today: your own counts and details, and for the owner and admins, everyone's for any day. */
export default function DailyReportScreen() {
  const { system } = useCalendarSystem();
  const today = nepalDateKey(new Date().toISOString());
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState<Report | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [back, setBack] = useState(0);
  const [team, setTeam] = useState<{ sent: Report[]; members: Member[] } | null>(null);
  const day = dayBefore(today, back);

  // Own report: read when the screen opens, never over what is being typed.
  useFocusEffect(
    useCallback(() => {
      let live = true;
      (async () => {
        const who = await whoAmI();
        const r = await core().from('task_reports').select('user_id, answers').eq('org_id', who.org.id).eq('user_id', who.userId).eq('report_date', today).maybeSingle();
        if (r.error) throw r.error;
        if (!live) return;
        const own = r.data as unknown as Report | null;
        setMe(who);
        setSaved(own);
        setCounts(Object.fromEntries(DUTIES.map(d => [d.key, Number(own?.answers[d.key]) || 0])));
        setNote(own?.answers.note ?? '');
        setError('');
        setMessage('');
      })().catch(e => live && setError(e.message));
      return () => {
        live = false;
      };
    }, [today]),
  );

  const admin = !!me && me.org.org_role !== 'member';
  useFocusEffect(
    useCallback(() => {
      if (!me || !admin) return;
      let live = true;
      setTeam(null);
      Promise.all([
        core().from('task_reports').select('user_id, answers').eq('org_id', me.org.id).eq('report_date', day),
        core().rpc('org_members', { p_org: me.org.id }),
      ]).then(([r, m]) => {
        if (!live) return;
        const failed = r.error ?? m.error;
        if (failed) return setError(failed.message);
        setTeam({ sent: (r.data ?? []) as unknown as Report[], members: ((m.data ?? []) as unknown as Member[]).filter(x => x.status === 'active') });
      });
      return () => {
        live = false;
      };
    }, [me, admin, day, saved]),
  );

  const { refresh } = usePending();

  async function send() {
    if (!me) return;
    const answers = readAnswers(counts, note);
    if (!Object.keys(answers).length) return setMessage('Add at least one duty or some details.');
    setBusy(true);
    const { error: failed } = await core()
      .from('task_reports')
      .upsert({ org_id: me.org.id, user_id: me.userId, report_date: nepalDateKey(new Date().toISOString()), form: 'daily', answers, updated_at: new Date().toISOString() } as never);
    setBusy(false);
    if (failed) return setMessage('Your report could not be saved.');
    setSaved({ user_id: me.userId, answers });
    setMessage('Report saved.');
    refresh();
  }

  if (!me) {
    return <View style={styles.center}>{error ? <Text style={styles.error}>{error}</Text> : <ActivityIndicator size="large" color={colors.accent} />}</View>;
  }

  const duties = DUTIES.filter(d => dutiesFor(me.org.services, me.access).includes(d) || saved?.answers[d.key]);
  const step = (key: string, by: number) => setCounts(c => ({ ...c, [key]: Math.max(0, (c[key] ?? 0) + by) }));
  const name = (id: string) => {
    const m = team?.members.find(x => x.user_id === id);
    return m?.full_name || m?.email || 'Former member';
  };
  const done = (a: Record<string, string>) => DUTIES.filter(d => a[d.key]).map(d => `${d.label} ${a[d.key]}`).join(' · ');
  const missing = team?.members.filter(m => !team.sent.some(r => r.user_id === m.user_id)) ?? [];

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
      <ScrollView style={styles.screen} contentContainerStyle={{ padding: 16, paddingBottom: 32 }} keyboardShouldPersistTaps="handled">
        {error ? <Text style={styles.error}>{error}</Text> : null}
        <Text style={styles.heading} accessibilityRole="header">
          My day · {formatAdDate(today, system)}
          {saved ? <Text style={styles.sent}>  ✓ sent</Text> : null}
        </Text>
        <View style={styles.card}>
          {duties.map(d => (
            <View key={d.key} style={styles.row}>
              <Text style={styles.label}>{d.label}</Text>
              <TouchableOpacity style={styles.step} onPress={() => step(d.key, -1)} accessibilityRole="button" accessibilityLabel={`One less: ${d.label}`}>
                <Text style={styles.stepText}>−</Text>
              </TouchableOpacity>
              <Text style={[styles.value, !counts[d.key] && { color: colors.slate400 }]}>{counts[d.key] ?? 0}</Text>
              <TouchableOpacity style={[styles.step, styles.plus]} onPress={() => step(d.key, 1)} accessibilityRole="button" accessibilityLabel={`One more: ${d.label}`}>
                <Text style={[styles.stepText, { color: colors.white }]}>+</Text>
              </TouchableOpacity>
            </View>
          ))}
          <TextInput style={styles.input} value={note} onChangeText={setNote} multiline maxLength={1000} placeholder="Details (optional)" placeholderTextColor={colors.slate400} accessibilityLabel="Details (optional)" />
          {message ? <Text style={styles.message}>{message}</Text> : null}
          <TouchableOpacity style={[styles.send, busy && { opacity: 0.6 }]} onPress={send} disabled={busy} accessibilityRole="button">
            <Text style={styles.sendText}>{busy ? 'Sending…' : saved ? 'Update report' : 'Send report'}</Text>
          </TouchableOpacity>
        </View>

        {admin ? (
          <>
            <View style={styles.dayBar}>
              <TouchableOpacity style={styles.step} onPress={() => setBack(b => b + 1)} accessibilityRole="button" accessibilityLabel="Previous day">
                <Text style={styles.stepText}>‹</Text>
              </TouchableOpacity>
              <Text style={styles.dayText}>
                Team · {formatAdDate(day, system)}
                {team ? `  (${team.sent.length} of ${team.members.length} sent)` : ''}
              </Text>
              <TouchableOpacity style={[styles.step, !back && { opacity: 0.3 }]} onPress={() => setBack(b => b - 1)} disabled={!back} accessibilityRole="button" accessibilityLabel="Next day">
                <Text style={styles.stepText}>›</Text>
              </TouchableOpacity>
            </View>
            {!team ? <ActivityIndicator color={colors.accent} /> : null}
            {team?.sent.map(r => (
              <View key={r.user_id} style={styles.card}>
                <Text style={styles.person}>{name(r.user_id)}</Text>
                {done(r.answers) ? <Text style={styles.counts}>{done(r.answers)}</Text> : null}
                {r.answers.note ? <Text style={styles.note}>{r.answers.note}</Text> : null}
              </View>
            ))}
            {missing.length ? <Text style={styles.note}>Not sent: {missing.map(m => m.full_name || m.email).join(', ')}</Text> : null}
          </>
        ) : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.slate50 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.slate50, padding: 24 },
  error: { color: colors.criticalText, fontSize: 13, backgroundColor: colors.criticalBg, borderRadius: 8, padding: 10, marginBottom: 12 },
  heading: { fontSize: 16, fontWeight: '800', color: colors.ink, marginBottom: 10 },
  sent: { fontSize: 13, color: colors.goodText },
  card: { backgroundColor: colors.white, borderRadius: 12, borderWidth: 1, borderColor: colors.slate200, padding: 14, marginBottom: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 5 },
  label: { flex: 1, fontSize: 14, fontWeight: '600', color: colors.ink },
  step: { width: 40, height: 40, borderRadius: 10, borderWidth: 1, borderColor: colors.slate200, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center' },
  plus: { backgroundColor: colors.accent, borderColor: colors.accent },
  stepText: { fontSize: 20, fontWeight: '700', color: colors.ink },
  value: { minWidth: 28, textAlign: 'center', fontSize: 16, fontWeight: '800', color: colors.ink },
  input: { borderWidth: 1, borderColor: colors.slate200, borderRadius: 8, padding: 10, minHeight: 64, marginTop: 10, color: colors.ink, textAlignVertical: 'top' },
  message: { fontSize: 13, color: colors.slate500, marginTop: 8 },
  send: { backgroundColor: colors.accent, borderRadius: 10, paddingVertical: 12, alignItems: 'center', marginTop: 10 },
  sendText: { color: colors.white, fontWeight: '800', fontSize: 14 },
  dayBar: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 14, marginBottom: 10 },
  dayText: { flex: 1, textAlign: 'center', fontSize: 14, fontWeight: '800', color: colors.ink },
  person: { fontSize: 15, fontWeight: '700', color: colors.ink },
  counts: { fontSize: 13, fontWeight: '600', color: colors.accent, marginTop: 4 },
  note: { fontSize: 13, color: colors.slate500, marginTop: 4 },
});
