import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { AppState, StyleSheet, Text, TouchableOpacity } from 'react-native';
import { supabase } from './supabase';
import { useAuth } from './AuthContext';
import { nepalDateKey } from './shift';
import { isOverdue, withTimeStatus } from './taskClock';
import { whoAmI } from '../screens/DailyReportScreen';
import { colors } from '../theme';
import type { Task } from '../types';

/** What is left to do: my overdue tasks, and today's daily report while it is not sent. */
type Pending = { overdue: number; report: number; total: number; refresh: () => void };
const none = { overdue: 0, report: 0, total: 0, refresh: () => {} };
const PendingContext = createContext<Pending>(none);
export const usePending = () => useContext(PendingContext);

// Anything that cannot be read is not reported as missing.
async function overdueCount(userId: string, today: string) {
  const { data: profile } = await supabase.from('profiles').select('employee_id').eq('id', userId).maybeSingle();
  if (!profile?.employee_id) return 0;
  const { data } = await supabase.from('tasks').select('*').eq('assigned_to', profile.employee_id);
  return ((data ?? []) as Task[]).filter(t => isOverdue(withTimeStatus(t, Date.now()), today)).length;
}

async function reportDue(today: string) {
  const me = await whoAmI();
  // The owner reads the reports and is not asked for one.
  if (me.org.org_role === 'owner') return 0;
  const r = await supabase.schema('core' as never).from('task_reports').select('report_date').eq('org_id', me.org.id).eq('user_id', me.userId).eq('report_date', today).maybeSingle();
  return !r.error && !r.data ? 1 : 0;
}

export function PendingProvider({ children }: { children: React.ReactNode }) {
  const { session } = useAuth();
  const userId = session?.user.id;
  const [counts, setCounts] = useState({ overdue: 0, report: 0 });

  const refresh = useCallback(() => {
    if (!userId) return setCounts({ overdue: 0, report: 0 });
    const today = nepalDateKey(new Date().toISOString());
    Promise.all([overdueCount(userId, today).catch(() => 0), reportDue(today).catch(() => 0)]).then(([overdue, report]) => setCounts({ overdue, report }));
  }, [userId]);

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 60000);
    const sub = AppState.addEventListener('change', s => s === 'active' && refresh());
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [refresh]);

  return <PendingContext.Provider value={{ ...counts, total: counts.overdue + counts.report, refresh }}>{children}</PendingContext.Provider>;
}

/** The red strip above the tab bar, on every tab, until nothing is left to do. */
export function PendingStrip({ onPress }: { onPress: (to: 'Tasks' | 'DailyReport') => void }) {
  const { overdue, report, total } = usePending();
  if (!total) return null;
  const text = [overdue ? `${overdue} overdue ${overdue === 1 ? 'task' : 'tasks'}` : '', report ? 'daily report not sent' : ''].filter(Boolean).join(' · ');
  return (
    <TouchableOpacity style={styles.strip} onPress={() => onPress(overdue ? 'Tasks' : 'DailyReport')} accessibilityRole="button" accessibilityLabel={`Pending: ${text}`}>
      <Text style={styles.text}>Pending: {text} ›</Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  strip: { backgroundColor: colors.criticalText, paddingVertical: 10, paddingHorizontal: 16 },
  text: { color: colors.white, fontWeight: '800', fontSize: 13, textAlign: 'center' },
});
