import { useMutation, useQueryClient } from '@tanstack/react-query';
import { randomUUID } from 'expo-crypto';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert } from 'react-native';
import { Button, HelperText, SegmentedButtons, Text, TextInput } from 'react-native-paper';

import { Screen } from '@/components/Screen';
import { useRpc } from '@/features/tenancies/api';
import { today } from '@/features/tenancies/components';
import { rupeesToPaise } from '@/lib/money';
import { enqueue, isNetworkError } from '@/lib/offlineQueue';
import { supabase } from '@/lib/supabase';

const CHARGE_TYPES = [
  ['electricity', 'Electricity'],
  ['water', 'Water'],
  ['maintenance', 'Maintenance'],
  ['late_fee', 'Late fee'],
  ['damage', 'Damage'],
  ['other', 'Other'],
] as const;

export default function AddEntry() {
  const { id, mode } = useLocalSearchParams<{ id: string; mode: 'charge' | 'payment' }>();
  const qc = useQueryClient();
  const [type, setType] = useState<string>('electricity');
  const [method, setMethod] = useState<'cash' | 'bank' | 'upi'>('cash');
  const [amount, setAmount] = useState('');
  const [dueDate, setDueDate] = useState(today());
  const [note, setNote] = useState('');
  const [units, setUnits] = useState('');
  const [rate, setRate] = useState('');
  const [err, setErr] = useState<string | null>(null);
  // generated once so a retry after a network error cannot record the payment twice
  const [clientId] = useState(() => randomUUID());

  const addCharge = useMutation({
    mutationFn: async (row: { type: string; amount: number; due_date: string; description: string }) => {
      const { error } = await supabase.from('charges').insert({ ...row, tenancy_id: id });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['tenancy', id] });
      qc.invalidateQueries({ queryKey: ['my-tenancies'] });
      router.back();
    },
  });
  const recordPayment = useRpc<{
    p_tenancy: string;
    p_amount: number;
    p_method: string;
    p_reference: string | null;
    p_client_id: string;
  }>('record_landlord_payment');

  // electricity by meter: units × rate
  const metered = mode === 'charge' && type === 'electricity' && units && rate;
  const computed = metered ? Math.round(Number(units) * (rupeesToPaise(rate) ?? NaN)) : null;

  function submit() {
    setErr(null);
    const paise = computed ?? rupeesToPaise(amount);
    if (!paise || !Number.isFinite(paise) || paise <= 0) return setErr('Enter a valid amount.');
    if (mode === 'payment') {
      const args = { p_tenancy: id, p_amount: paise, p_method: method, p_reference: note.trim() || null, p_client_id: clientId };
      recordPayment.mutate(args, {
        onSuccess: () => router.back(),
        onError: (e) => {
          // offline: keep it on the phone and sync when back online
          if (isNetworkError(e)) {
            enqueue({ kind: 'landlord_payment', args, queuedAt: new Date().toISOString() });
            Alert.alert('Saved offline', 'No connection. The payment will sync automatically when you are back online.');
            router.back();
          }
        },
      });
    } else {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) return setErr('Due date format is YYYY-MM-DD.');
      const label = CHARGE_TYPES.find(([v]) => v === type)?.[1] ?? type;
      addCharge.mutate({
        type,
        amount: paise,
        due_date: dueDate,
        description: note.trim() || (metered ? `${label}: ${units} units × ₹${rate}` : label),
      });
    }
  }

  const busy = addCharge.isPending || recordPayment.isPending;
  const error = err || addCharge.error?.message || recordPayment.error?.message;

  return (
    <Screen
      edges={['bottom']}
      footer={
        <Button mode="contained" onPress={submit} loading={busy} disabled={busy}>
          {mode === 'payment' ? 'Record payment' : 'Add charge'}
        </Button>
      }
    >
      {mode === 'payment' ? (
        <>
          <Text variant="bodyMedium">Payments you record are confirmed straight away.</Text>
          <SegmentedButtons
            value={method}
            onValueChange={(v) => setMethod(v as typeof method)}
            buttons={[
              { value: 'cash', label: 'Cash' },
              { value: 'bank', label: 'Bank' },
              { value: 'upi', label: 'UPI' },
            ]}
          />
        </>
      ) : (
        <SegmentedButtons
          value={type}
          onValueChange={setType}
          density="small"
          buttons={CHARGE_TYPES.slice(0, 3).map(([value, label]) => ({ value, label }))}
        />
      )}
      {mode !== 'payment' && (
        <SegmentedButtons
          value={type}
          onValueChange={setType}
          density="small"
          buttons={CHARGE_TYPES.slice(3).map(([value, label]) => ({ value, label }))}
        />
      )}
      {mode !== 'payment' && type === 'electricity' && (
        <>
          <Text variant="bodySmall">Enter meter units and rate, or just the bill amount.</Text>
          <TextInput label="Units used" mode="outlined" value={units} onChangeText={setUnits} keyboardType="decimal-pad" />
          <TextInput label="₹ per unit" mode="outlined" value={rate} onChangeText={setRate} keyboardType="decimal-pad" />
        </>
      )}
      <TextInput
        label={computed != null ? `Amount: ₹${(computed / 100).toFixed(2)}` : 'Amount ₹'}
        mode="outlined"
        value={amount}
        onChangeText={setAmount}
        keyboardType="decimal-pad"
        disabled={computed != null}
      />
      {mode !== 'payment' && (
        <TextInput label="Due date (YYYY-MM-DD)" mode="outlined" value={dueDate} onChangeText={setDueDate} />
      )}
      <TextInput
        label={mode === 'payment' ? 'Reference / note' : 'Description'}
        mode="outlined"
        value={note}
        onChangeText={setNote}
      />
      <HelperText type="error" visible={!!error}>
        {error}
      </HelperText>
    </Screen>
  );
}
