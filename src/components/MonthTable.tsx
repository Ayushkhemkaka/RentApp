import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';

import { monthLabel, type MonthRow } from '@/lib/analytics';
import { formatINR } from '@/lib/money';

/** Month-by-month figures as a compact table. */
export function MonthTable({ rows, dueLabel, paidLabel }: { rows: MonthRow[]; dueLabel: string; paidLabel: string }) {
  return (
    <View>
      <View style={styles.row}>
        <Text variant="labelMedium" style={styles.month}>
          Month
        </Text>
        <Text variant="labelMedium" style={styles.num}>
          {dueLabel}
        </Text>
        <Text variant="labelMedium" style={styles.num}>
          {paidLabel}
        </Text>
      </View>
      {rows.map((r) => (
        <View key={r.month} style={styles.row}>
          <Text style={styles.month}>{monthLabel(r.month)}</Text>
          <Text style={styles.num}>{formatINR(r.due)}</Text>
          <Text style={[styles.num, r.collected < r.due ? styles.short : null]}>{formatINR(r.collected)}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', paddingVertical: 4 },
  month: { width: 56 },
  num: { flex: 1, textAlign: 'right', fontVariant: ['tabular-nums'] },
  short: { color: '#8A2A17' },
});
