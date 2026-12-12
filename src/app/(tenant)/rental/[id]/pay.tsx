import { useMutation, useQueryClient } from '@tanstack/react-query';
import { randomUUID } from 'expo-crypto';
import * as Linking from 'expo-linking';
import { router, useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { Image, StyleSheet } from 'react-native';
import { ActivityIndicator, Button, Divider, HelperText, SegmentedButtons, Text, TextInput } from 'react-native-paper';

import { Screen } from '@/components/Screen';
import { uploadPrivate, useTenancy } from '@/features/tenancies/api';
import { pickImage, today } from '@/features/tenancies/components';
import { balance } from '@/lib/ledger';
import { formatINR, paiseToRupeesInput, rupeesToPaise } from '@/lib/money';
import { supabase } from '@/lib/supabase';
import { upiPayLink } from '@/lib/upi';

export default function Pay() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data: t } = useTenancy(id);
  if (!t) return <ActivityIndicator style={styles.loader} />;
  return <PayForm tenancy={t} />;
}

function PayForm({ tenancy: t }: { tenancy: NonNullable<ReturnType<typeof useTenancy>['data']> }) {
  const qc = useQueryClient();
  const owed = Math.max(balance(t.charges, t.payments), 0);
  const [amount, setAmount] = useState(owed ? paiseToRupeesInput(owed) : '');
  const [method, setMethod] = useState<'upi' | 'bank' | 'cash'>('upi');
  const [reference, setReference] = useState('');
  const [shot, setShot] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [clientId] = useState(() => randomUUID());
  const landlord = t.properties.landlord;
  const paise = rupeesToPaise(amount);

  const submit = useMutation({
    mutationFn: async () => {
      const screenshot_path = shot ? await uploadPrivate('payments', t.id, shot) : null;
      const { error } = await supabase.from('payments').insert({
        client_id: clientId,
        tenancy_id: t.id,
        amount: paise,
        method,
        paid_on: today(),
        reference: reference.trim() || null,
        screenshot_path,
      });
      if (error && error.code !== '23505') throw error; // 23505 = already saved on an earlier try
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['tenancy', t.id] });
      qc.invalidateQueries({ queryKey: ['my-tenancies'] });
      router.back();
    },
  });

  // Razorpay payment link; the webhook confirms it, no landlord review needed.
  const online = useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.functions.invoke('razorpay-link', { body: { tenancy_id: t.id, amount: paise } });
      if (error) {
        const body = await (error as { context?: Response }).context?.json?.().catch(() => null);
        throw new Error(body?.error ?? 'Online payment is not available right now. Use UPI or upload proof.');
      }
      await WebBrowser.openBrowserAsync(data.url);
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ['tenancy', t.id] });
      qc.invalidateQueries({ queryKey: ['my-tenancies'] });
    },
  });

  async function openUpi() {
    if (!landlord?.upi_vpa || !paise) return;
    const url = upiPayLink({ vpa: landlord.upi_vpa, payeeName: landlord.name, amount: paise, note: `Rent ${t.properties.title}` });
    try {
      await Linking.openURL(url);
    } catch {
      setErr('No UPI app found on this phone.');
    }
  }

  function send() {
    setErr(null);
    if (!paise) return setErr('Enter the amount you paid.');
    if (method !== 'cash' && !reference.trim() && !shot) return setErr('Add the UTR / reference number or a screenshot.');
    submit.mutate();
  }

  return (
    <Screen
      edges={['bottom']}
      footer={
        <Button mode="contained" onPress={send} loading={submit.isPending} disabled={submit.isPending}>
          Send to landlord for confirmation
        </Button>
      }
    >
      <Text variant="bodyMedium">Balance due: {formatINR(owed)}</Text>
      <TextInput label="Amount ₹" mode="outlined" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" />

      {landlord?.upi_vpa ? (
        <>
          <Button mode="contained-tonal" icon="qrcode" onPress={openUpi} disabled={!paise}>
            Pay {paise ? formatINR(paise) : ''} with any UPI app
          </Button>
          <Text variant="bodySmall">Paying to {landlord.upi_vpa}. Come back here after paying and add the reference below.</Text>
        </>
      ) : (
        <Text variant="bodySmall">Your landlord has not added a UPI ID yet. Pay them directly, then record it here.</Text>
      )}
      <Button mode="outlined" icon="credit-card-outline" onPress={() => online.mutate()} loading={online.isPending} disabled={!paise || online.isPending}>
        Pay online (card / UPI / netbanking)
      </Button>
      <Divider />
      <Text variant="titleSmall">Already paid? How did you pay?</Text>
      <SegmentedButtons
        value={method}
        onValueChange={(v) => setMethod(v as typeof method)}
        buttons={[
          { value: 'upi', label: 'UPI' },
          { value: 'bank', label: 'Bank transfer' },
          { value: 'cash', label: 'Cash' },
        ]}
      />
      <TextInput label="UTR / reference number" mode="outlined" value={reference} onChangeText={setReference} autoCapitalize="characters" />
      <Button mode="outlined" icon="image-plus" onPress={async () => setShot((await pickImage()) ?? shot)}>
        {shot ? 'Change screenshot' : 'Attach payment screenshot'}
      </Button>
      {shot && <Image source={{ uri: shot }} style={styles.preview} resizeMode="contain" />}
      <HelperText type="error" visible={!!(err || submit.error || online.error)}>
        {err || submit.error?.message || online.error?.message}
      </HelperText>
    </Screen>
  );
}

const styles = StyleSheet.create({
  loader: { marginTop: 48 },
  preview: { width: '100%', height: 220, borderRadius: 8 },
});
