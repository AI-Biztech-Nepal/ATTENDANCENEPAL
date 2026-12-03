import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors } from '../../theme';
import type { Figure } from '../../lib/useMonthFor';
import { Card, Message, SLATE } from './KpiUi';
import { useCalendarSystem } from '../../lib/CalendarSystemContext';
import { originText } from '../../lib/kpiUpdated';

export const STANDING: Record<NonNullable<Figure['standing']>, { text: string; bg: string; ink: string }> = {
  met: { text: 'Met', bg: '#ecfdf5', ink: '#065f46' },
  below: { text: 'Below target', bg: '#ffedd5', ink: '#9a3412' },
  above: { text: 'Above target', bg: '#ffedd5', ink: '#9a3412' },
  progress: { text: 'In progress', bg: '#f1f5f9', ink: '#334155' },
  nodata: { text: 'No data', bg: '#f1f5f9', ink: '#334155' },
};

/** The employee's month as it was published: a card for each KPI with the figure, what it came from, its target and how
 * it stood. Same as admin-web/components/kpi/PublishedFigures.tsx. */
export default function PublishedFigures({ figures, mine = true }: { figures: Figure[] | null; mine?: boolean }) {
  const { system } = useCalendarSystem();
  if (!figures?.length) return <Message title={mine ? 'You have no figures in this month.' : 'This person has no figures in this month.'} />;
  return (
    <View style={{ gap: 14 }}>
      {figures.map(f => (
        <Card key={f.kpi} eyebrow={f.group} name={f.name} footer={f.source ? originText(f.source, f.updated, system) : undefined}>
          <Text style={f.value == null ? s.none : s.figure}>{f.shown}</Text>
          {f.detail ? <Text style={s.detail}>{f.detail}</Text> : null}
          <View style={s.targetRow}>
            <Text style={f.target ? s.target : s.detail}>{f.target || 'No target'}</Text>
            {f.standing ? (
              <View style={[s.pill, { backgroundColor: STANDING[f.standing].bg }]}>
                <Text style={[s.pillText, { color: STANDING[f.standing].ink }]}>{STANDING[f.standing].text}</Text>
              </View>
            ) : null}
          </View>
        </Card>
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  figure: { fontSize: 32, fontWeight: '800', color: colors.ink },
  none: { fontSize: 18, fontWeight: '800', color: SLATE[600] },
  detail: { fontSize: 13, color: SLATE[600], marginTop: 3 },
  targetRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, borderTopWidth: 1, borderTopColor: colors.slate200, marginTop: 12, paddingTop: 12 },
  target: { fontSize: 13, fontWeight: '700', color: colors.ink },
  pill: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 },
  pillText: { fontSize: 12, fontWeight: '800' },
});
