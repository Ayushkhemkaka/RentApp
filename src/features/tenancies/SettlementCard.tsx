import { StyleSheet, View } from 'react-native';
import { Card, Divider, Text } from 'react-native-paper';

import { formatINR } from '@/lib/money';

import type { Tenancy } from './api';

export function SettlementCard({ s }: { s: NonNullable<Tenancy['settlements']> }) {
  const rows: [string, number][] = [
    ['Deposit held', s.deposit_held],
    ['Unpaid dues', -s.unpaid_dues],
    ['Damages', -s.damages],
    ['Notice shortfall', -s.notice_shortfall],
  ];
  return (
    <Card mode="contained">
      <Card.Title title="Settlement statement" />
      <Card.Content style={styles.gap}>
        {rows.map(([k, v]) => (
          <View key={k} style={styles.row}>
            <Text>{k}</Text>
            <Text>{v < 0 ? `− ${formatINR(-v)}` : formatINR(v)}</Text>
          </View>
        ))}
        {s.damages_note && <Text variant="bodySmall">Damages: {s.damages_note}</Text>}
        <Divider />
        <View style={styles.row}>
          <Text variant="titleMedium">{s.refund >= 0 ? 'Refund to tenant' : 'Tenant still owes'}</Text>
          <Text variant="titleMedium" style={styles.bold}>
            {formatINR(Math.abs(s.refund))}
          </Text>
        </View>
      </Card.Content>
    </Card>
  );
}

const styles = StyleSheet.create({
  gap: { gap: 6 },
  row: { flexDirection: 'row', justifyContent: 'space-between' },
  bold: { fontWeight: '700' },
});
