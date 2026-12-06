import React, { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { supabase } from '../../lib/supabase';
import { formatAdDate } from '../../lib/calendar';
import { useCalendarSystem } from '../../lib/CalendarSystemContext';
import { useOutletTeam } from '../../lib/outlet';
import type { Task } from '../../types';
import { colors } from '../../theme';
import { Button, Message, SLATE } from '../kpi/KpiUi';
import { Field } from '../kpi/FormParts';
import { ErrorLine, FormMessages } from '../kpi/EntryKit';

/** The tasks of the supervisor's outlet that staff have submitted for a check: Verify, or Send back with the reason. Both go through review_signoff_task(), which only
 * lets through a submitted task of someone at the outlet who is not the supervisor. Same as admin-web/components/supervise/SignOffList.tsx. */
export default function SignOffList() {
  const { system } = useCalendarSystem();
  const { team } = useOutletTeam();
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [sending, setSending] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data, error: readError } = await supabase.from('tasks').select('*').eq('needs_signoff', true).eq('status', 'submitted').order('submitted_at', { ascending: true });
    setLoadError(readError ? `Could not load the tasks: ${readError.message}` : '');
    setTasks((data as Task[] | null) ?? []);
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const nameOf = (id: string) => team.find(p => p.id === id)?.name ?? 'Someone';

  async function review(task: Task, verdict: 'verified' | 'sent_back') {
    if (busy) return;
    if (verdict === 'sent_back' && !reason.trim()) {
      setError('Write why the task is sent back.');
      return;
    }
    setBusy(true);
    setError('');
    const { error: rpcError } = await supabase.rpc('review_signoff_task', { p_task: task.id, p_verdict: verdict, p_note: verdict === 'sent_back' ? reason.trim() : null });
    setBusy(false);
    if (rpcError) {
      setError(rpcError.message);
      return;
    }
    setNotice(`${verdict === 'verified' ? 'Verified' : 'Sent back'}: ${task.title} (${nameOf(task.assigned_to)}).`);
    setSending(null);
    setReason('');
    load();
  }

  return (
    <>
      {loadError ? <Message title={loadError} /> : null}
      <FormMessages error="" notice={notice} />
      {!tasks ? <Text style={{ fontSize: 14, color: SLATE[600] }}>Loading…</Text> : null}
      {tasks && tasks.length === 0 && !loadError ? <Message title="Nothing is waiting for a check." /> : null}
      <View style={{ gap: 10 }}>
        {tasks?.map(t => (
          <View key={t.id} style={s.card}>
            <Text style={s.title}>{t.title}</Text>
            <Text style={s.sub}>
              {nameOf(t.assigned_to)}
              {t.due_date ? ` · ${formatAdDate(t.due_date, system)}` : ''}
              {t.start_time && t.end_time ? ` · ${t.start_time.slice(0, 5)}–${t.end_time.slice(0, 5)}` : ''}
            </Text>
            {t.description ? <Text style={s.body}>{t.description}</Text> : null}
            {sending === t.id ? (
              <>
                <Field label="Why is it sent back?" value={reason} onChange={setReason} multiline maxLength={500} error={!!error} />
                <ErrorLine text={error} />
                <View style={s.buttons}>
                  <View style={{ flex: 1 }}>
                    <Button kind="outline" label="Cancel" onPress={() => { setSending(null); setReason(''); setError(''); }} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Button label={`Send back ${t.title}`} onPress={() => review(t, 'sent_back')} busy={busy} />
                  </View>
                </View>
              </>
            ) : (
              <View style={s.buttons}>
                <View style={{ flex: 1 }}>
                  <Button label={`Verify ${t.title}`} onPress={() => review(t, 'verified')} busy={busy} />
                </View>
                <View style={{ flex: 1 }}>
                  <Button kind="outline" label={`Send back… ${t.title}`} onPress={() => { setSending(t.id); setReason(''); setError(''); setNotice(''); }} disabled={busy} />
                </View>
              </View>
            )}
            {error && sending === null ? <ErrorLine text={error} /> : null}
          </View>
        ))}
      </View>
    </>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: colors.white, borderRadius: 14, borderWidth: 1, borderColor: colors.slate200, padding: 14, gap: 8 },
  title: { fontSize: 15, fontWeight: '800', color: colors.ink },
  sub: { fontSize: 12, color: SLATE[600] },
  body: { fontSize: 13, color: SLATE[700] },
  buttons: { flexDirection: 'row', gap: 10 },
});
