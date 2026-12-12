import { useQuery } from '@tanstack/react-query';
import { StyleSheet } from 'react-native';
import { ActivityIndicator, Card, Text } from 'react-native-paper';

import { Screen } from '@/components/Screen';
import { useAuth } from '@/features/auth/AuthProvider';
import { allocate, balance } from '@/lib/ledger';
import { formatINR } from '@/lib/money';
import { supabase } from '@/lib/supabase';

type TenancyRow = {
  id: string;
  status: string;
  properties: { title: string; locality: string; city: string } | null;
  charges: { id: string; type: string; amount: number; due_date: string }[];
  payments: { id: string; amount: number; status: 'pending' | 'confirmed' | 'rejected' }[];
};

export default function TenantHome() {
  const { profile } = useAuth();
  const { data, isLoading, error } = useQuery({
    queryKey: ['my-tenancies', profile?.id],
    enabled: !!profile,
    queryFn: async () => {
      const { data: rows, error: e } = await supabase
        .from('tenancies')
        .select('id, status, properties(title, locality, city), charges(id, type, amount, due_date), payments(id, amount, status)')
        .eq('tenant_id', profile!.id)
        .neq('status', 'closed');
      if (e) throw e;
      return rows as unknown as TenancyRow[];
    },
  });

  if (isLoading) return <ActivityIndicator style={styles.loader} />;
  const today = new Date().toISOString().slice(0, 10);

  return (
    <Screen edges={[]}>
      <Text variant="titleLarge">Namaste{profile?.name ? `, ${profile.name.split(' ')[0]}` : ''}</Text>
      {error && <Text>{error.message}</Text>}
      {!data?.length && (
        <Card mode="outlined">
          <Card.Content style={styles.gap}>
            <Text variant="titleMedium">No active rental yet</Text>
            <Text variant="bodyMedium">
              When your landlord invites you with this email or phone, the rental shows up here. Meanwhile, look for a
              place in the Find tab.
            </Text>
          </Card.Content>
        </Card>
      )}
      {data?.map((t) => {
        const owed = balance(t.charges, t.payments);
        const next = allocate(t.charges, t.payments, today).find((c) => c.outstanding > 0);
        return (
          <Card key={t.id} mode="contained">
            <Card.Title
              title={t.properties?.title ?? 'Rental'}
              subtitle={[t.properties?.locality, t.properties?.city].filter(Boolean).join(', ')}
            />
            <Card.Content style={styles.gap}>
              <Text variant="labelMedium">{owed > 0 ? 'Balance due' : 'All paid up'}</Text>
              <Text variant="headlineMedium" style={styles.bold}>
                {formatINR(Math.max(owed, 0))}
              </Text>
              {next && (
                <Text variant="bodyMedium">
                  Next: {formatINR(next.outstanding)} {next.type} — due {next.due_date}
                  {next.status === 'overdue' ? ' (overdue)' : ''}
                </Text>
              )}
            </Card.Content>
          </Card>
        );
      })}
    </Screen>
  );
}

const styles = StyleSheet.create({
  loader: { marginTop: 48 },
  gap: { gap: 4 },
  bold: { fontWeight: '700' },
});
