import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { ActivityIndicator, Button, Card, HelperText, Text, TextInput } from 'react-native-paper';

import { Screen } from '@/components/Screen';
import { currentTerms, useRpc, useTenancy } from '@/features/tenancies/api';
import { today } from '@/features/tenancies/components';
import { noticeShortfallDays } from '@/lib/ledger';
import { formatINR } from '@/lib/money';

export default function GiveNotice() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data: t } = useTenancy(id);
  const give = useRpc<{ p_tenancy: string; p_vacate: string; p_reason: string | null }>('give_notice');
  const [vacate, setVacate] = useState('');
  const [reason, setReason] = useState('');

  if (!t) return <ActivityIndicator style={styles.loader} />;
  const terms = currentTerms(t);
  const period = terms?.notice_period_days ?? 30;
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(vacate) && !Number.isNaN(Date.parse(vacate)) && vacate >= today();
  const short = valid ? noticeShortfallDays(today(), vacate, period) : 0;
  const shortCost = terms ? Math.round((terms.monthly_rent / 30) * short) : 0;

  return (
    <Screen
      edges={['bottom']}
      footer={
        <Button
          mode="contained"
          disabled={!valid || give.isPending}
          loading={give.isPending}
          onPress={() =>
            give.mutate(
              { p_tenancy: t.id, p_vacate: vacate, p_reason: reason.trim() || null },
              { onSuccess: () => router.back() },
            )
          }
        >
          Send notice
        </Button>
      }
    >
      <Text variant="bodyMedium">Your agreement has a {period}-day notice period.</Text>
      <TextInput label="Move-out date (YYYY-MM-DD)" mode="outlined" value={vacate} onChangeText={setVacate} />
      <TextInput label="Reason (optional)" mode="outlined" value={reason} onChangeText={setReason} multiline />
      {valid && short > 0 && (
        <Card mode="contained">
          <Card.Content>
            <Text>
              This is {short} days short of the notice period. About {formatINR(shortCost)} may be deducted from your
              deposit.
            </Text>
          </Card.Content>
        </Card>
      )}
      <HelperText type="error" visible={give.isError}>
        {give.error?.message}
      </HelperText>
    </Screen>
  );
}

const styles = StyleSheet.create({ loader: { marginTop: 48 } });
