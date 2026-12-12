import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { ActivityIndicator, Button, Card, HelperText, List, Text, TextInput } from 'react-native-paper';

import { MonthTable } from '@/components/MonthTable';
import { Screen } from '@/components/Screen';
import { useAuth } from '@/features/auth/AuthProvider';
import { currentTerms, STATUS_LABEL, useRpc, useTenancy } from '@/features/tenancies/api';
import { LedgerList, TermsSummary, today } from '@/features/tenancies/components';
import { SettlementCard } from '@/features/tenancies/SettlementCard';
import { RatingCard, shareReceipt, TenancyTools } from '@/features/tenancies/TenancyTools';
import { monthly } from '@/lib/analytics';
import { allocate, balance } from '@/lib/ledger';
import { formatINR } from '@/lib/money';

export default function TenantRental() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { profile } = useAuth();
  const { data: t, error } = useTenancy(id);
  const respond = useRpc<{ p_tenancy: string; p_accept: boolean; p_note?: string }>('respond_terms');
  const confirmSettlement = useRpc<{ p_tenancy: string }>('confirm_settlement');
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState('');

  if (error) return <Text style={styles.msg}>{error.message}</Text>;
  if (!t) return <ActivityIndicator style={styles.msg} />;

  const terms = currentTerms(t);
  const live = ['active', 'notice_given', 'settlement'].includes(t.status);
  const owed = balance(t.charges, t.payments);
  const landlord = t.properties.landlord;

  return (
    <Screen edges={['bottom']}>
      <Stack.Screen options={{ title: t.properties.title }} />
      <Text variant="bodyMedium">
        {STATUS_LABEL[t.status]}
        {landlord ? ` · Landlord: ${landlord.name}${landlord.phone ? ` (${landlord.phone})` : ''}` : ''}
      </Text>

      {t.status === 'kyc_pending' && (
        <Card mode="contained">
          <Card.Title title="Verify your identity" subtitle={profile?.kyc_status === 'pending' ? 'Submitted, waiting for review' : 'Takes 2 minutes'} />
          <Card.Content>
            {profile?.kyc_status === 'rejected' && <Text>Your last submission was rejected. Please try again.</Text>}
          </Card.Content>
          {profile?.kyc_status !== 'pending' && (
            <Card.Actions>
              <Button mode="contained" onPress={() => router.push('/rental/kyc')}>
                Start
              </Button>
            </Card.Actions>
          )}
        </Card>
      )}

      {t.status === 'terms_draft' && <Text>Your landlord is preparing the rental terms.</Text>}

      {t.status === 'awaiting_acceptance' && terms && (
        <Card mode="outlined">
          <Card.Title title="Review the rental terms" subtitle={`Version ${terms.version}`} />
          <Card.Content style={styles.gap}>
            <TermsSummary terms={terms} />
            {asking && (
              <TextInput label="What should change?" mode="outlined" value={note} onChangeText={setNote} multiline />
            )}
            <HelperText type="error" visible={respond.isError}>
              {respond.error?.message}
            </HelperText>
          </Card.Content>
          <Card.Actions>
            {asking ? (
              <>
                <Button onPress={() => setAsking(false)}>Back</Button>
                <Button
                  mode="contained"
                  disabled={!note.trim() || respond.isPending}
                  onPress={() => respond.mutate({ p_tenancy: t.id, p_accept: false, p_note: note.trim() })}
                >
                  Send request
                </Button>
              </>
            ) : (
              <>
                <Button onPress={() => setAsking(true)}>Ask for changes</Button>
                <Button
                  mode="contained"
                  loading={respond.isPending}
                  onPress={() => respond.mutate({ p_tenancy: t.id, p_accept: true })}
                >
                  Accept terms
                </Button>
              </>
            )}
          </Card.Actions>
        </Card>
      )}

      {t.status === 'settlement' && t.settlements && (
        <>
          <SettlementCard s={t.settlements} />
          <Text variant="bodySmall">Confirming closes the rental. Raise an issue first if you disagree.</Text>
          <HelperText type="error" visible={confirmSettlement.isError}>
            {confirmSettlement.error?.message}
          </HelperText>
          <Button mode="contained" loading={confirmSettlement.isPending} onPress={() => confirmSettlement.mutate({ p_tenancy: t.id })}>
            Confirm settlement
          </Button>
        </>
      )}
      {t.status === 'closed' && t.settlements && <SettlementCard s={t.settlements} />}

      {live && (
        <>
          <Card mode="contained">
            <Card.Content style={styles.gap}>
              <Text variant="labelMedium">{owed > 0 ? 'Balance due' : 'All paid up'}</Text>
              <Text variant="headlineMedium" style={styles.bold}>
                {formatINR(Math.max(owed, 0))}
              </Text>
            </Card.Content>
            <Card.Actions>
              <Button mode="contained" icon="cash-fast" onPress={() => router.push(`/rental/${t.id}/pay`)}>
                Pay or upload proof
              </Button>
            </Card.Actions>
          </Card>
          <View style={styles.row}>
            <Button mode="outlined" icon="wrench-outline" style={styles.flex} onPress={() => router.push(`/my-issues/new?tenancy=${t.id}`)}>
              Raise issue
            </Button>
            {t.status === 'active' && (
              <Button mode="outlined" icon="exit-run" style={styles.flex} onPress={() => router.push(`/rental/${t.id}/notice`)}>
                Give notice
              </Button>
            )}
          </View>
          {t.move_out_notices && (
            <Text variant="bodyMedium">
              Notice given {t.move_out_notices.given_on}; moving out {t.move_out_notices.intended_vacate_date}.
              {t.move_out_notices.notice_short_by_days > 0
                ? ` ${t.move_out_notices.notice_short_by_days} days short of the notice period.`
                : ''}
            </Text>
          )}
          <Insights tenancy={t} />
        </>
      )}

      {terms && live && (
        <List.Accordion title="Agreed terms" left={(p) => <List.Icon {...p} icon="file-document-outline" />}>
          <View style={styles.pad}>
            <TermsSummary terms={terms} />
          </View>
        </List.Accordion>
      )}
      <TenancyTools t={t} base="/rental" />
      <RatingCard t={t} />
      {(live || t.status === 'closed') && (
        <LedgerList charges={t.charges} payments={t.payments} onPaymentPress={(p) => shareReceipt(t, p)} />
      )}
    </Screen>
  );
}

function Insights({ tenancy: t }: { tenancy: NonNullable<ReturnType<typeof useTenancy>['data']> }) {
  const rows = allocate(t.charges, t.payments, today());
  const dueSoFar = rows.filter((c) => c.due_date <= today() && c.type !== 'deposit');
  const onTime = dueSoFar.filter((c) => c.status === 'paid').length;
  const depositHeld = rows.filter((c) => c.type === 'deposit').reduce((s, c) => s + c.paid, 0);
  const byType = new Map<string, number>();
  for (const c of t.charges) byType.set(c.type, (byType.get(c.type) ?? 0) + c.amount);

  return (
    <Card mode="outlined">
      <Card.Title title="Your payments" />
      <Card.Content style={styles.gap}>
        <View style={styles.row}>
          <Text style={styles.flex}>Deposit held by landlord</Text>
          <Text style={styles.bold}>{formatINR(depositHeld)}</Text>
        </View>
        <View style={styles.row}>
          <Text style={styles.flex}>Charges fully paid</Text>
          <Text style={styles.bold}>
            {onTime} of {dueSoFar.length}
          </Text>
        </View>
        {[...byType.entries()].map(([k, v]) => (
          <View key={k} style={styles.row}>
            <Text style={[styles.flex, styles.cap]}>{k.replace('_', ' ')} (total)</Text>
            <Text>{formatINR(v)}</Text>
          </View>
        ))}
        <MonthTable rows={monthly(t.charges, t.payments, 6)} dueLabel="Due" paidLabel="Paid" />
      </Card.Content>
    </Card>
  );
}

const styles = StyleSheet.create({
  msg: { marginTop: 48, textAlign: 'center' },
  gap: { gap: 6 },
  bold: { fontWeight: '700' },
  row: { flexDirection: 'row', gap: 12 },
  flex: { flex: 1 },
  pad: { paddingHorizontal: 16 },
  cap: { textTransform: 'capitalize' },
});
