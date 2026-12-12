import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { ActivityIndicator, Button, Card, HelperText, Text } from 'react-native-paper';

import { Screen } from '@/components/Screen';
import { useAuth } from '@/features/auth/AuthProvider';
import { useMyTenancies, useRpc } from '@/features/tenancies/api';
import { PrivateImage } from '@/features/tenancies/components';
import { formatINR } from '@/lib/money';

export default function Approvals() {
  const { profile } = useAuth();
  const { data, isLoading, refetch } = useMyTenancies('landlord', profile?.id);
  const review = useRpc<{ payment_id: string; approve: boolean }>('confirm_payment');

  if (isLoading) return <ActivityIndicator style={styles.loader} />;
  const tenancies = data ?? [];
  const payments = tenancies.flatMap((t) =>
    t.payments.filter((p) => p.status === 'pending').map((p) => ({ ...p, tenancy: t })),
  );
  const kyc = tenancies.filter((t) => t.status === 'kyc_pending');
  const changeRequests = tenancies.filter((t) => t.status === 'terms_draft');

  const decide = (id: string, approve: boolean) => review.mutate({ payment_id: id, approve }, { onSuccess: () => refetch() });

  return (
    <Screen edges={[]}>
      {payments.length + kyc.length + changeRequests.length === 0 && (
        <Text style={styles.empty}>Nothing waiting for you. 🎉</Text>
      )}
      <HelperText type="error" visible={review.isError}>
        {review.error?.message}
      </HelperText>
      {payments.length > 0 && <Text variant="titleMedium">Payments to review ({payments.length})</Text>}
      {payments.map((p) => (
        <Card key={p.id} mode="outlined">
          <Card.Title
            title={`${formatINR(p.amount)} · ${p.method.toUpperCase()}`}
            subtitle={`${p.tenancy.tenant?.name ?? ''} · ${p.tenancy.properties.title} · ${p.paid_on}`}
          />
          <Card.Content style={styles.gap}>
            {p.reference && <Text>Reference: {p.reference}</Text>}
            {p.screenshot_path && <PrivateImage bucket="payments" path={p.screenshot_path} height={260} />}
          </Card.Content>
          <Card.Actions>
            <Button onPress={() => decide(p.id, false)} disabled={review.isPending}>
              Reject
            </Button>
            <Button mode="contained" onPress={() => decide(p.id, true)} disabled={review.isPending}>
              Confirm received
            </Button>
          </Card.Actions>
        </Card>
      ))}
      {kyc.length + changeRequests.length > 0 && <Text variant="titleMedium">Tenants</Text>}
      {[...kyc, ...changeRequests].map((t) => (
        <Card key={t.id} mode="outlined" onPress={() => router.push(`/properties/tenancy/${t.id}`)}>
          <Card.Title
            title={t.tenant?.name || t.invite_contact}
            subtitle={`${t.properties.title} · ${t.status === 'kyc_pending' ? 'Identity check' : 'Terms to set'}`}
          />
        </Card>
      ))}
      <View style={styles.pad} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  loader: { marginTop: 48 },
  empty: { textAlign: 'center', marginTop: 48, opacity: 0.7 },
  gap: { gap: 8 },
  pad: { height: 24 },
});
