import React, { useEffect } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useCalendarSystem } from '../lib/CalendarSystemContext';
import { formatAdDate } from '../lib/calendar';
import { BIRTHDAY_LOOKAHEAD_DAYS, BIRTHDAY_NOTIFY_DAYS, exitLabel, formatDayMonth } from '../lib/hrAlerts';
import { useSharedHrAlerts } from '../lib/HrAlertsProvider';
import { birthdayKey, contractKey, exitKey, overdueKey, useNotificationReads } from '../lib/NotificationReads';
import { usePendingApprovals } from '../lib/PendingApprovals';
import { colors } from '../theme';
import { Sheet } from './hr/HrKit';

const BIRTHDAYS_SHOWN = 8;
const OVERDUE_SHOWN = 8;

export type ApprovalSegment = 'gps' | 'correction' | 'leave';

/** How many things need the owner's attention and have not been marked as read — what the bell's badge shows.
 * (A resignation an employee handed in and HR has not started on needs a first move; the other exits are
 * listed, not counted.) */
export function useNotificationBadge() {
  return useNotificationReads().unread.total;
}

function contractLabel(daysLeft: number): string {
  if (daysLeft < 0) {
    const ago = -daysLeft;
    return `Ended ${ago} day${ago === 1 ? '' : 's'} ago`;
  }
  if (daysLeft === 0) return 'Ends today';
  if (daysLeft === 1) return 'Ends tomorrow';
  return `Ends in ${daysLeft} days`;
}

function birthdayLabel(daysAway: number): string {
  if (daysAway === 0) return 'Today';
  if (daysAway === 1) return 'Tomorrow';
  return `In ${daysAway} days`;
}

/** The bell's panel: approvals waiting, overdue tasks, resignations and exits under way, contracts
 * ending or already ended, and birthdays coming up. Tapping a row opens that approvals queue, the
 * Tasks screen or that employee (an exit opens on their Exit tab). */
export default function NotificationsModal({
  visible,
  onClose,
  onOpenApprovals,
  onOpenEmployee,
  onOpenTasks,
}: {
  visible: boolean;
  onClose: () => void;
  onOpenApprovals: (segment: ApprovalSegment) => void;
  onOpenEmployee: (employeeId: string, tab?: 'exit') => void;
  onOpenTasks: () => void;
}) {
  const { system } = useCalendarSystem();
  const { counts } = usePendingApprovals();
  const { contracts: allContracts, birthdays: allBirthdays, exits: allExits } = useSharedHrAlerts();
  const { unread, isRead, queueUnread, markAllRead, overdue: allOverdue, refreshOverdue } = useNotificationReads();
  useEffect(() => {
    if (visible) refreshOverdue();
  }, [visible, refreshOverdue]);
  const badge = unread.total;

  // The panel lists only what has not been read, so "Mark all as read" empties it.
  const contracts = allContracts.filter(c => !isRead(contractKey(c)));
  const exits = allExits.filter(e => !isRead(exitKey(e)));
  const birthdays = allBirthdays.filter(b => !isRead(birthdayKey(b)));
  const overdue = allOverdue.filter(t => !isRead(overdueKey(t)));
  const approvals = [
    { label: 'GPS check-ins', segment: 'gps' as const, count: counts.gps, unread: queueUnread('gps') },
    { label: 'Missed-punch corrections', segment: 'correction' as const, count: counts.corrections, unread: queueUnread('corrections') },
    { label: 'Leave requests', segment: 'leave' as const, count: counts.leave, unread: queueUnread('leave') },
  ].filter(a => a.unread > 0);
  const approvalTotal = approvals.reduce((sum, a) => sum + a.count, 0);
  const nothing = approvals.length === 0 && overdue.length === 0 && contracts.length === 0 && exits.length === 0 && birthdays.length === 0;

  return (
    <Sheet visible={visible} title="Notifications" subtitle={badge > 0 ? `${badge} need attention` : undefined} onClose={onClose} closeLabel="Close">
      {!nothing && (
        <TouchableOpacity style={styles.markRead} onPress={markAllRead} accessibilityRole="button" accessibilityLabel="Mark all as read">
          <Text style={styles.markReadText}>Mark all as read</Text>
        </TouchableOpacity>
      )}

      {nothing && (
        <View style={styles.empty}>
          <Text style={styles.emptyTitle}>You're all caught up</Text>
          <Text style={styles.emptyText}>New approvals, overdue tasks, resignations, contracts ending and birthdays will show up here.</Text>
        </View>
      )}

      {approvals.length > 0 && (
        <Section title="Needs your approval" count={approvalTotal}>
          {approvals.map(a => (
            <Row key={a.segment} label={a.label} onPress={() => onOpenApprovals(a.segment)}>
              <View style={styles.countDot}>
                <Text style={styles.countDotText}>{a.count}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.rowTitle}>{a.label}</Text>
              </View>
              <Text style={styles.chevron}>›</Text>
            </Row>
          ))}
        </Section>
      )}

      {overdue.length > 0 && (
        <Section title="Overdue tasks" count={overdue.length}>
          {overdue.slice(0, OVERDUE_SHOWN).map(t => {
            const late = t.days === 0 ? 'Not done' : t.days === 1 ? '1 day overdue' : `${t.days} days overdue`;
            return (
              <Row key={t.id} label={`${t.title}, ${t.person}, ${late}`} onPress={onOpenTasks}>
                <View style={styles.initial}>
                  <Text style={styles.initialText}>{t.person.slice(0, 1).toUpperCase()}</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.rowTitle} numberOfLines={1}>
                    {t.title}
                  </Text>
                  <Text style={styles.rowSub} numberOfLines={1}>
                    {t.person}
                  </Text>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={[styles.pill, styles.pillBad]}>{late}</Text>
                  <Text style={styles.rowSub}>Due {formatAdDate(t.day, system)}</Text>
                </View>
              </Row>
            );
          })}
          {overdue.length > OVERDUE_SHOWN && <Text style={styles.more}>and {overdue.length - OVERDUE_SHOWN} more on the Tasks screen</Text>}
        </Section>
      )}

      {exits.length > 0 && (
        <Section title="Resignations & exits" count={exits.length}>
          {exits.map(e => {
            const label = exitLabel(e);
            const when = e.lastWorkingOn ? `Last day ${formatAdDate(e.lastWorkingOn, system)}` : e.handedInOn ? `Handed in ${formatAdDate(e.handedInOn, system)}` : '';
            return (
              <Row key={e.id} label={`${e.name}, ${label.text.toLowerCase()}`} onPress={() => onOpenEmployee(e.id, 'exit')}>
                <View style={styles.initial}>
                  <Text style={styles.initialText}>{e.name.slice(0, 1).toUpperCase()}</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.rowTitle} numberOfLines={1}>
                    {e.name}
                  </Text>
                  <Text style={styles.rowSub} numberOfLines={1}>
                    {e.designation ?? 'Employee'}
                  </Text>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={[styles.pill, styles[EXIT_PILLS[label.tone]]]}>{label.text}</Text>
                  {!!when && <Text style={styles.rowSub}>{when}</Text>}
                </View>
              </Row>
            );
          })}
        </Section>
      )}

      {contracts.length > 0 && (
        <Section title="Contracts ending" count={contracts.length}>
          {contracts.map(c => (
            <Row key={c.id} label={`${c.name}, contract ${contractLabel(c.daysLeft).toLowerCase()}`} onPress={() => onOpenEmployee(c.id)}>
              <View style={styles.initial}>
                <Text style={styles.initialText}>{c.name.slice(0, 1).toUpperCase()}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.rowTitle} numberOfLines={1}>
                  {c.name}
                </Text>
                <Text style={styles.rowSub} numberOfLines={1}>
                  {c.designation ?? 'Contract'}
                </Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={[styles.pill, c.daysLeft < 0 ? styles.pillBad : styles.pillWarn]}>{contractLabel(c.daysLeft)}</Text>
                <Text style={styles.rowSub}>{formatAdDate(c.endKey, system)}</Text>
              </View>
            </Row>
          ))}
        </Section>
      )}

      {birthdays.length > 0 && (
        <Section title={`Birthdays · next ${BIRTHDAY_LOOKAHEAD_DAYS} days`} count={birthdays.length}>
          {birthdays.slice(0, BIRTHDAYS_SHOWN).map(b => (
            <Row key={b.id} label={`${b.name}, birthday ${birthdayLabel(b.daysAway).toLowerCase()}`} onPress={() => onOpenEmployee(b.id)}>
              <View style={styles.initial}>
                <Text style={styles.initialText}>{b.name.slice(0, 1).toUpperCase()}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.rowTitle} numberOfLines={1}>
                  {b.name}
                </Text>
                <Text style={styles.rowSub}>Turns {b.turning}</Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={[styles.pill, b.daysAway <= BIRTHDAY_NOTIFY_DAYS ? styles.pillGood : styles.pillNeutral]}>{birthdayLabel(b.daysAway)}</Text>
                <Text style={styles.rowSub}>{formatDayMonth(b.dateKey, system)}</Text>
              </View>
            </Row>
          ))}
          {birthdays.length > BIRTHDAYS_SHOWN && (
            <Text style={styles.more}>
              and {birthdays.length - BIRTHDAYS_SHOWN} more in the next {BIRTHDAY_LOOKAHEAD_DAYS} days
            </Text>
          )}
        </Section>
      )}
    </Sheet>
  );
}

/** The chip colour for each tone exitLabel() can return. */
const EXIT_PILLS = { bad: 'pillBad', warn: 'pillWarn', info: 'pillInfo', neutral: 'pillNeutral' } as const;

function Section({ title, count, children }: { title: string; count: number; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      <View style={styles.sectionHead}>
        <Text style={styles.sectionTitle}>{title.toUpperCase()}</Text>
        <Text style={styles.sectionCount}>{count}</Text>
      </View>
      {children}
    </View>
  );
}

function Row({ label, onPress, children }: { label: string; onPress: () => void; children: React.ReactNode }) {
  return (
    <TouchableOpacity style={styles.row} onPress={onPress} accessibilityRole="button" accessibilityLabel={label}>
      {children}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  markRead: { alignSelf: 'flex-end', paddingVertical: 4, paddingHorizontal: 2 },
  markReadText: { fontSize: 13, fontWeight: '800', color: colors.accent },
  empty: { alignItems: 'center', paddingVertical: 28 },
  emptyTitle: { fontSize: 14, fontWeight: '700', color: colors.ink },
  emptyText: { fontSize: 12, color: colors.slate500, marginTop: 4, textAlign: 'center' },
  section: { marginTop: 12 },
  sectionHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 },
  sectionTitle: { fontSize: 11, fontWeight: '800', letterSpacing: 0.6, color: colors.slate500 },
  sectionCount: { fontSize: 11, fontWeight: '800', color: colors.slate500, backgroundColor: colors.slate100, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 2, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
  rowTitle: { fontSize: 14, fontWeight: '600', color: colors.ink },
  rowSub: { fontSize: 11, color: colors.slate500, marginTop: 1 },
  chevron: { fontSize: 20, color: colors.slate400 },
  countDot: { height: 32, width: 32, borderRadius: 16, backgroundColor: colors.warningBg, alignItems: 'center', justifyContent: 'center' },
  countDotText: { fontSize: 13, fontWeight: '800', color: colors.warningText },
  initial: { height: 32, width: 32, borderRadius: 16, backgroundColor: colors.accentLight, alignItems: 'center', justifyContent: 'center' },
  initialText: { fontSize: 13, fontWeight: '800', color: colors.accent },
  pill: { fontSize: 11, fontWeight: '800', borderRadius: 10, paddingHorizontal: 8, paddingVertical: 2, overflow: 'hidden' },
  pillBad: { backgroundColor: colors.criticalBg, color: colors.criticalText },
  pillWarn: { backgroundColor: colors.warningBg, color: colors.warningText },
  pillGood: { backgroundColor: colors.goodBg, color: colors.goodText },
  pillNeutral: { backgroundColor: colors.slate100, color: colors.slate500 },
  pillInfo: { backgroundColor: colors.infoBg, color: colors.infoText },
  more: { fontSize: 12, color: colors.slate500, paddingTop: 6 },
});
