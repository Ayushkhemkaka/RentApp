import { router } from 'expo-router';
import { StyleSheet } from 'react-native';
import { ActivityIndicator, Button, Card, HelperText, Text } from 'react-native-paper';

import { Screen } from '@/components/Screen';
import { useAuth } from '@/features/auth/AuthProvider';
import { STATUS_LABEL, useMyInvites, useMyTenancies, useRpc } from '@/features/tenancies/api';
import { today } from '@/features/tenancies/components';
import { allocate, balance } from '@/lib/ledger';
import { formatINR } from '@/lib/money';

export default function TenantHome() {
  const { profile } = useAuth();
  const { data: tenancies, isLoading, error } = useMyTenancies('tenant', profile?.id);
  const { data: invites = [] } = useMyInvites(profile?.id);
  const accept = useRpc<{ p_tenancy: string }, { id: string }>('accept_invite');

  if (isLoading) return <ActivityIndicator style={styles.loader} />;
  const open = (tenancies ?? []).filter((t) => t.status !== 'closed');
  const past = (tenancies ?? []).filter((t) => t.status === 'closed');
  const d = today();

  return (
    <Screen edges={[]}>
      <Text variant="titleLarge">Namaste{profile?.name ? `, ${profile.name.split(' ')[0]}` : ''}</Text>
      {error && <Text>{error.message}</Text>}

      {invites.map((inv) => (
        <Card key={inv.id} mode="contained">
          <Card.Title title="You're invited" subtitle={`${inv.properties?.title ?? 'A property'} · ${inv.properties?.locality ?? ''}`} />
          <Card.Content>
            <Text variant="bodyMedium">Your landlord added you as the tenant. Accept to continue.</Text>
          </Card.Content>
          <Card.Actions>
            <Button
              mode="contained"
              loading={accept.isPending}
              onPress={() => accept.mutate({ p_tenancy: inv.id }, { onSuccess: (t) => router.push(`/rental/${t.id}`) })}
            >
              Accept invite
            </Button>
          </Card.Actions>
        </Card>
      ))}
      <HelperText type="error" visible={accept.isError}>
        {accept.error?.message}
      </HelperText>

      {open.length === 0 && invites.length === 0 && (
        <Card mode="outlined">
          <Card.Content style={styles.gap}>
            <Text variant="titleMedium">No active rental yet</Text>
            <Text variant="bodyMedium">
              When your landlord invites {profile?.email ?? 'you'}, the invite shows up here. You can also add your phone
              number in Account. Meanwhile, look for a place in the Find tab.
            </Text>
          </Card.Content>
        </Card>
      )}

      {open.map((t) => {
        const owed = balance(t.charges, t.payments);
        const next = allocate(t.charges, t.payments, d).find((c) => c.outstanding > 0);
        const live = ['active', 'notice_given', 'settlement'].includes(t.status);
        return (
          <Card key={t.id} mode="contained" onPress={() => router.push(`/rental/${t.id}`)}>
            <Card.Title
              title={t.properties.title}
              subtitle={[t.properties.locality, t.properties.city].filter(Boolean).join(', ')}
            />
            <Card.Content style={styles.gap}>
              {live ? (
                <>
                  <Text variant="labelMedium">{owed > 0 ? 'Balance due' : 'All paid up'}</Text>
                  <Text variant="headlineMedium" style={styles.bold}>
                    {formatINR(Math.max(owed, 0))}
                  </Text>
                  {next && (
                    <Text variant="bodyMedium">
                      Next: {formatINR(next.outstanding)} {next.description || next.type}, due {next.due_date}
                      {next.status === 'overdue' ? ' (overdue)' : ''}
                    </Text>
                  )}
                </>
              ) : (
                <Text variant="bodyMedium">{STATUS_LABEL[t.status]}: tap to continue</Text>
              )}
            </Card.Content>
            {live && owed > 0 && (
              <Card.Actions>
                <Button mode="contained" onPress={() => router.push(`/rental/${t.id}/pay`)}>
                  Pay now
                </Button>
              </Card.Actions>
            )}
          </Card>
        );
      })}

      {past.length > 0 && <Text variant="titleSmall">Past rentals</Text>}
      {past.map((t) => (
        <Card key={t.id} mode="outlined" onPress={() => router.push(`/rental/${t.id}`)}>
          <Card.Title title={t.properties.title} subtitle={`${t.start_date ?? ''} to ${t.end_date ?? ''}`} />
        </Card>
      ))}
    </Screen>
  );
}

const styles = StyleSheet.create({
  loader: { marginTop: 48 },
  gap: { gap: 4 },
  bold: { fontWeight: '700' },
});
