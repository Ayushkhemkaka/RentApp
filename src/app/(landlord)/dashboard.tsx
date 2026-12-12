import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { Button, Card, List, Text } from 'react-native-paper';

import { MonthTable } from '@/components/MonthTable';
import { Screen } from '@/components/Screen';
import { useAuth } from '@/features/auth/AuthProvider';
import { useIssues } from '@/features/issues/api';
import { useProperties } from '@/features/properties/api';
import { useMyTenancies } from '@/features/tenancies/api';
import { today } from '@/features/tenancies/components';
import { monthly } from '@/lib/analytics';
import { allocate } from '@/lib/ledger';
import { formatINR } from '@/lib/money';
import { propertyTypeLabel } from '@/lib/types';

export default function Dashboard() {
  const { profile } = useAuth();
  const { data: properties = [] } = useProperties(profile?.id);
  const { data: tenancies = [] } = useMyTenancies('landlord', profile?.id);
  const { data: issues = [] } = useIssues();

  const occupied = properties.filter((p) => p.status !== 'vacant').length;
  const occupancy = properties.length ? Math.round((occupied / properties.length) * 100) : 0;
  const live = tenancies.filter((t) => ['active', 'notice_given', 'settlement'].includes(t.status));

  const allCharges = tenancies.flatMap((t) => t.charges);
  const allPayments = tenancies.flatMap((t) => t.payments);
  const months = monthly(allCharges, allPayments, 6);
  const thisMonth = months[months.length - 1];

  const d = today();
  const overdue = live
    .map((t) => ({
      t,
      amount: allocate(t.charges, t.payments, d)
        .filter((c) => c.due_date < d)
        .reduce((s, c) => s + c.outstanding, 0),
    }))
    .filter((x) => x.amount > 0)
    .sort((a, b) => b.amount - a.amount);

  const openIssues = issues.filter((i) => !['resolved', 'closed'].includes(i.status));
  const resolved = issues.filter((i) => i.resolved_at);
  const avgDays = resolved.length
    ? resolved.reduce((s, i) => s + (Date.parse(i.resolved_at!) - Date.parse(i.created_at)), 0) / resolved.length / 86_400_000
    : null;

  // income by property type over the 6 months shown
  const byType = new Map<string, number>();
  for (const t of tenancies) {
    const prop = properties.find((p) => p.id === t.property_id);
    if (!prop) continue;
    const got = t.payments
      .filter((p) => p.status === 'confirmed' && p.paid_on.slice(0, 7) >= months[0].month)
      .reduce((s, p) => s + p.amount, 0);
    byType.set(prop.type, (byType.get(prop.type) ?? 0) + got);
  }

  return (
    <Screen edges={[]}>
      <Text variant="titleLarge">Namaste{profile?.name ? `, ${profile.name.split(' ')[0]}` : ''}</Text>
      <View style={styles.row}>
        <Stat label="Occupancy" value={`${occupancy}%`} sub={`${occupied} of ${properties.length}`} />
        <Stat label="Collected this month" value={formatINR(thisMonth.collected)} sub={`of ${formatINR(thisMonth.due)} due`} />
      </View>
      <View style={styles.row}>
        <Stat label="Overdue" value={formatINR(overdue.reduce((s, x) => s + x.amount, 0))} sub={`${overdue.length} tenants`} />
        <Stat
          label="Open issues"
          value={String(openIssues.length)}
          sub={avgDays != null ? `avg fix ${avgDays.toFixed(1)} days` : 'none resolved yet'}
        />
      </View>

      {properties.length === 0 ? (
        <Card mode="outlined">
          <Card.Content style={styles.gap}>
            <Text variant="titleMedium">Add your first property</Text>
            <Text variant="bodyMedium">Flats, shops, godowns, parking, land: anything you rent out.</Text>
          </Card.Content>
          <Card.Actions>
            <Button mode="contained" onPress={() => router.push('/properties/new')}>
              Add property
            </Button>
          </Card.Actions>
        </Card>
      ) : (
        <>
          <Card mode="outlined">
            <Card.Title title="Due vs collected" subtitle="Last 6 months, excluding deposits" />
            <Card.Content>
              <MonthTable rows={months} dueLabel="Due" paidLabel="Collected" />
            </Card.Content>
          </Card>

          {overdue.length > 0 && (
            <Card mode="outlined">
              <Card.Title title="Overdue by tenant" />
              {overdue.map(({ t, amount }) => (
                <List.Item
                  key={t.id}
                  title={t.tenant?.name ?? t.invite_contact}
                  description={t.properties.title}
                  right={() => <Text style={styles.overdue}>{formatINR(amount)}</Text>}
                  onPress={() => router.push(`/properties/tenancy/${t.id}`)}
                />
              ))}
            </Card>
          )}

          {byType.size > 0 && (
            <Card mode="outlined">
              <Card.Title title="Income by property type" subtitle="Last 6 months" />
              {[...byType.entries()]
                .sort((a, b) => b[1] - a[1])
                .map(([type, amt]) => (
                  <List.Item key={type} title={propertyTypeLabel(type)} right={() => <Text>{formatINR(amt)}</Text>} />
                ))}
            </Card>
          )}
        </>
      )}
    </Screen>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <Card mode="contained" style={styles.stat}>
      <Card.Content>
        <Text variant="labelMedium">{label}</Text>
        <Text variant="titleLarge" style={styles.value}>
          {value}
        </Text>
        {sub && <Text variant="bodySmall">{sub}</Text>}
      </Card.Content>
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 12 },
  stat: { flex: 1 },
  value: { fontWeight: '700', marginTop: 4 },
  gap: { gap: 4 },
  overdue: { color: '#8A2A17', alignSelf: 'center' },
});
