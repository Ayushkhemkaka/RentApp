import { router, useLocalSearchParams } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { Alert, StyleSheet, View } from 'react-native';
import { ActivityIndicator, Button, Card, HelperText, Text } from 'react-native-paper';

import { Screen } from '@/components/Screen';
import {
  currentTerms,
  STATUS_LABEL,
  useRpc,
  useTenancy,
} from '@/features/tenancies/api';
import { LedgerList, PrivateImage, TermsSummary } from '@/features/tenancies/components';
import { RatingCard, shareReceipt, TenancyTools } from '@/features/tenancies/TenancyTools';
import { balance } from '@/lib/ledger';
import { formatINR } from '@/lib/money';
import { supabase } from '@/lib/supabase';

export default function LandlordTenancy() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data: t, error } = useTenancy(id);
  const reviewKyc = useRpc<{ p_tenancy: string; p_approve: boolean }>('review_kyc');
  const cancel = useRpc<{ p_tenancy: string }>('cancel_invite');

  const kyc = useQuery({
    queryKey: ['kyc', t?.tenant_id],
    enabled: t?.status === 'kyc_pending' && !!t.tenant_id,
    queryFn: async () => {
      const { data } = await supabase
        .from('kyc_submissions')
        .select('id_type, masked_id, id_doc_path, selfie_path, created_at')
        .eq('user_id', t!.tenant_id!)
        .eq('status', 'pending')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      return data as { id_type: string; masked_id: string; id_doc_path: string; selfie_path: string } | null;
    },
  });

  if (error) return <Text style={styles.msg}>{error.message}</Text>;
  if (!t) return <ActivityIndicator style={styles.msg} />;

  const terms = currentTerms(t);
  const owed = balance(t.charges, t.payments);
  const live = ['active', 'notice_given', 'settlement'].includes(t.status);

  function confirmCancel() {
    Alert.alert('Cancel this invite?', 'The tenant will no longer see it.', [
      { text: 'Keep' },
      { text: 'Cancel invite', style: 'destructive', onPress: () => cancel.mutate({ p_tenancy: t!.id }, { onSuccess: () => router.back() }) },
    ]);
  }

  return (
    <Screen edges={['bottom']}>
      <Card mode="contained">
        <Card.Title
          title={t.tenant?.name || t.invite_contact}
          subtitle={`${t.properties.title} · ${STATUS_LABEL[t.status]}`}
        />
        <Card.Content style={styles.gap}>
          {t.tenant && (
            <Text variant="bodyMedium">
              {[t.tenant.phone, t.tenant.email].filter(Boolean).join(' · ')}
              {t.tenant.kyc_status === 'verified' ? `  ✓ ID verified (${t.tenant.masked_id ?? ''})` : ''}
            </Text>
          )}
          {live && (
            <Text variant="headlineSmall" style={styles.bold}>
              {owed > 0 ? `${formatINR(owed)} due` : 'All paid up'}
            </Text>
          )}
        </Card.Content>
      </Card>

      {t.status === 'invited' && (
        <>
          <Text variant="bodyMedium">
            Waiting for {t.invite_contact} to sign up and accept the invite in the app.
          </Text>
          <Button onPress={confirmCancel}>Cancel invite</Button>
        </>
      )}

      {t.status === 'kyc_pending' && (
        <Card mode="outlined">
          <Card.Title title="Identity check" />
          <Card.Content style={styles.gap}>
            {!kyc.data ? (
              <Text>Waiting for the tenant to upload their ID and selfie.</Text>
            ) : (
              <>
                <Text>
                  {kyc.data.id_type.toUpperCase()} · {kyc.data.masked_id}
                </Text>
                <Text variant="labelMedium">ID document</Text>
                <PrivateImage bucket="kyc" path={kyc.data.id_doc_path} />
                <Text variant="labelMedium">Selfie</Text>
                <PrivateImage bucket="kyc" path={kyc.data.selfie_path} />
              </>
            )}
            <HelperText type="error" visible={reviewKyc.isError}>
              {reviewKyc.error?.message}
            </HelperText>
          </Card.Content>
          {kyc.data && (
            <Card.Actions>
              <Button onPress={() => reviewKyc.mutate({ p_tenancy: t.id, p_approve: false })}>Reject</Button>
              <Button mode="contained" onPress={() => reviewKyc.mutate({ p_tenancy: t.id, p_approve: true })}>
                Approve
              </Button>
            </Card.Actions>
          )}
        </Card>
      )}

      {(t.status === 'terms_draft' || t.status === 'awaiting_acceptance') && (
        <>
          {terms?.change_request && t.status === 'terms_draft' && (
            <Card mode="outlined">
              <Card.Title title="Tenant asked for changes" />
              <Card.Content>
                <Text>{terms.change_request}</Text>
              </Card.Content>
            </Card>
          )}
          {t.status === 'awaiting_acceptance' && <Text>Terms sent. Waiting for the tenant to accept.</Text>}
          <Button mode="contained" onPress={() => router.push(`/properties/tenancy/${t.id}/terms`)}>
            {terms ? 'Edit and resend terms' : 'Set rental terms'}
          </Button>
          <Button onPress={confirmCancel}>Cancel tenancy</Button>
        </>
      )}

      {terms && live && (
        <Card mode="outlined">
          <Card.Title title={`Agreed terms (v${terms.version})`} />
          <Card.Content>
            <TermsSummary terms={terms} />
          </Card.Content>
        </Card>
      )}

      {live && (
        <>
          <View style={styles.row}>
            <Button
              mode="contained"
              icon="plus"
              style={styles.flex}
              onPress={() => router.push(`/properties/tenancy/${t.id}/charge?mode=charge`)}
            >
              Add charge
            </Button>
            <Button
              mode="contained-tonal"
              icon="cash"
              style={styles.flex}
              onPress={() => router.push(`/properties/tenancy/${t.id}/charge?mode=payment`)}
            >
              Record payment
            </Button>
          </View>
          {t.move_out_notices && (
            <Card mode="outlined">
              <Card.Title title="Move-out notice" />
              <Card.Content style={styles.gap}>
                <Text>
                  Given {t.move_out_notices.given_on}, leaving {t.move_out_notices.intended_vacate_date}
                </Text>
                {t.move_out_notices.notice_short_by_days > 0 && (
                  <Text>Short of the notice period by {t.move_out_notices.notice_short_by_days} days</Text>
                )}
                {t.move_out_notices.reason && <Text>Reason: {t.move_out_notices.reason}</Text>}
              </Card.Content>
              <Card.Actions>
                <Button mode="contained" onPress={() => router.push(`/properties/tenancy/${t.id}/settlement`)}>
                  {t.settlements ? 'View settlement' : 'Prepare settlement'}
                </Button>
              </Card.Actions>
            </Card>
          )}
        </>
      )}

      {t.tenant_id && <TenancyTools t={t} base="/properties/tenancy" />}
      <RatingCard t={t} />
      {(live || t.status === 'closed') && (
        <LedgerList charges={t.charges} payments={t.payments} onPaymentPress={(p) => shareReceipt(t, p)} />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  msg: { marginTop: 48, textAlign: 'center' },
  gap: { gap: 6 },
  bold: { fontWeight: '700' },
  row: { flexDirection: 'row', gap: 12 },
  flex: { flex: 1 },
});
