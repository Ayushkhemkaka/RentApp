import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { ActivityIndicator, Button, Card, HelperText, Text, TextInput } from 'react-native-paper';

import { Screen } from '@/components/Screen';
import { useRpc, useTenancy } from '@/features/tenancies/api';
import { SettlementCard } from '@/features/tenancies/SettlementCard';
import { rupeesToPaise } from '@/lib/money';

export default function SettlementScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data: t } = useTenancy(id);
  const propose = useRpc<{ p_tenancy: string; p_damages: number; p_note: string | null }>('propose_settlement');
  const [damages, setDamages] = useState('');
  const [note, setNote] = useState('');
  const [err, setErr] = useState<string | null>(null);

  if (!t) return <ActivityIndicator style={styles.loader} />;
  const closed = t.status === 'closed';

  function submit() {
    const d = damages.trim() ? rupeesToPaise(damages) : 0;
    if (d == null) return setErr('Enter damages in rupees.');
    setErr(null);
    propose.mutate({ p_tenancy: t!.id, p_damages: d, p_note: note.trim() || null });
  }

  return (
    <Screen edges={['bottom']}>
      {t.settlements && <SettlementCard s={t.settlements} />}
      {t.settlements && !closed && (
        <Text variant="bodyMedium">
          {t.settlements.tenant_confirmed_at ? 'Tenant confirmed.' : 'Waiting for the tenant to confirm. They see this in the app.'}
        </Text>
      )}
      {!closed && (
        <Card mode="outlined">
          <Card.Title
            title={t.settlements ? 'Revise settlement' : 'Prepare settlement'}
            subtitle="Unpaid dues and notice shortfall are calculated for you"
            subtitleNumberOfLines={2}
          />
          <Card.Content style={styles.gap}>
            <TextInput label="Damage deductions ₹" mode="outlined" value={damages} onChangeText={setDamages} keyboardType="decimal-pad" />
            <TextInput label="What was damaged" mode="outlined" value={note} onChangeText={setNote} multiline />
            <HelperText type="error" visible={!!(err || propose.error)}>
              {err || propose.error?.message}
            </HelperText>
          </Card.Content>
          <Card.Actions>
            <Button mode="contained" onPress={submit} loading={propose.isPending}>
              {t.settlements ? 'Send revised settlement' : 'Send to tenant'}
            </Button>
          </Card.Actions>
        </Card>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({ loader: { marginTop: 48 }, gap: { gap: 8 } });
