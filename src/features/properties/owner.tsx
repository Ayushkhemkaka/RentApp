import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button, Chip, HelperText, IconButton, List, Text, TextInput } from 'react-native-paper';

import { Screen } from '@/components/Screen';
import { today } from '@/features/tenancies/components';
import { formatINR, rupeesToPaise } from '@/lib/money';
import { supabase } from '@/lib/supabase';

// ---------- co-managers ----------
type Member = { user_id: string; profiles: { name: string; email: string | null } | null };

export function ManagersSection({ propertyId }: { propertyId: string }) {
  const qc = useQueryClient();
  const key = ['members', propertyId];
  const [email, setEmail] = useState('');
  const { data = [] } = useQuery({
    queryKey: key,
    queryFn: async () => {
      const { data: rows, error } = await supabase
        .from('property_members')
        .select('user_id, profiles(name, email)')
        .eq('property_id', propertyId);
      if (error) throw error;
      return rows as unknown as Member[];
    },
  });
  const add = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc('add_manager', { p_property: propertyId, p_email: email.trim() });
      if (error) throw error;
    },
    onSuccess: () => {
      setEmail('');
      qc.invalidateQueries({ queryKey: key });
    },
  });
  const remove = useMutation({
    mutationFn: async (userId: string) => {
      const { error } = await supabase.from('property_members').delete().eq('property_id', propertyId).eq('user_id', userId);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: key }),
  });

  return (
    <View style={styles.gap}>
      <Text variant="titleMedium">Co-managers</Text>
      <Text variant="bodySmall">Managers can confirm payments, record cash, add charges and handle issues. They cannot change terms or settlements.</Text>
      {data.map((m) => (
        <List.Item
          key={m.user_id}
          title={m.profiles?.name || m.profiles?.email || 'Manager'}
          description={m.profiles?.email}
          left={(p) => <List.Icon {...p} icon="account-tie-outline" />}
          right={() => <IconButton icon="close" onPress={() => remove.mutate(m.user_id)} />}
        />
      ))}
      <View style={[styles.row, styles.center]}>
        <TextInput dense mode="outlined" label="Manager's account email" value={email} onChangeText={setEmail} autoCapitalize="none" style={styles.flex} />
        <IconButton icon="plus" mode="contained" disabled={!email.includes('@') || add.isPending} onPress={() => add.mutate()} />
      </View>
      <HelperText type="error" visible={!!(add.error || remove.error)}>
        {add.error?.message || remove.error?.message}
      </HelperText>
    </View>
  );
}

// ---------- expenses ----------
export const EXPENSE_CATEGORIES = [
  ['repair', 'Repair'],
  ['property_tax', 'Property tax'],
  ['society_fee', 'Society fee'],
  ['insurance', 'Insurance'],
  ['utility', 'Utility'],
  ['brokerage', 'Brokerage'],
  ['other', 'Other'],
] as const;

export type Expense = { id: string; property_id: string; category: string; amount: number; spent_on: string; note: string | null };

export function useExpenses(propertyId?: string) {
  return useQuery({
    queryKey: ['expenses', propertyId ?? 'all'],
    queryFn: async () => {
      let q = supabase.from('expenses').select('*').order('spent_on', { ascending: false });
      if (propertyId) q = q.eq('property_id', propertyId);
      const { data, error } = await q;
      if (error) throw error;
      return data as Expense[];
    },
  });
}

/** Indian financial year (Apr–Mar) containing `date`. */
export function financialYear(date: string): string {
  const [y, m] = date.split('-').map(Number);
  const start = m >= 4 ? y : y - 1;
  return `FY ${start}-${String(start + 1).slice(2)}`;
}

export function ExpensesScreen({ propertyId }: { propertyId: string }) {
  const qc = useQueryClient();
  const { data = [] } = useExpenses(propertyId);
  const [category, setCategory] = useState<string>('repair');
  const [amount, setAmount] = useState('');
  const [spentOn, setSpentOn] = useState(today());
  const [note, setNote] = useState('');

  const add = useMutation({
    mutationFn: async () => {
      const paise = rupeesToPaise(amount);
      if (!paise) throw new Error('Enter a valid amount');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(spentOn)) throw new Error('Date format is YYYY-MM-DD');
      const { error } = await supabase.from('expenses').insert({ property_id: propertyId, category, amount: paise, spent_on: spentOn, note: note.trim() || null });
      if (error) throw error;
    },
    onSuccess: () => {
      setAmount('');
      setNote('');
      qc.invalidateQueries({ queryKey: ['expenses'] });
    },
  });
  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('expenses').delete().eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['expenses'] }),
  });

  const byYear = new Map<string, number>();
  for (const e of data) byYear.set(financialYear(e.spent_on), (byYear.get(financialYear(e.spent_on)) ?? 0) + e.amount);

  return (
    <Screen edges={['bottom']}>
      <View style={styles.chips}>
        {EXPENSE_CATEGORIES.map(([v, l]) => (
          <Chip key={v} compact selected={category === v} showSelectedOverlay onPress={() => setCategory(v)}>
            {l}
          </Chip>
        ))}
      </View>
      <View style={styles.row}>
        <TextInput label="Amount ₹" mode="outlined" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" style={styles.flex} />
        <TextInput label="Date" mode="outlined" value={spentOn} onChangeText={setSpentOn} style={styles.flex} />
      </View>
      <TextInput label="Note" mode="outlined" value={note} onChangeText={setNote} />
      <Button mode="contained" onPress={() => add.mutate()} loading={add.isPending} disabled={!amount}>
        Add expense
      </Button>
      <HelperText type="error" visible={!!(add.error || remove.error)}>
        {add.error?.message || remove.error?.message}
      </HelperText>
      {[...byYear.entries()].map(([fy, v]) => (
        <Text key={fy} variant="titleSmall">
          {fy}: {formatINR(v)}
        </Text>
      ))}
      {data.map((e) => (
        <List.Item
          key={e.id}
          title={`${formatINR(e.amount)} · ${EXPENSE_CATEGORIES.find(([v]) => v === e.category)?.[1] ?? e.category}`}
          description={`${e.spent_on}${e.note ? ` · ${e.note}` : ''}`}
          right={() => <IconButton icon="delete-outline" onPress={() => remove.mutate(e.id)} />}
        />
      ))}
    </Screen>
  );
}

// ---------- vendors ----------
export type Vendor = { id: string; name: string; phone: string; category: string; note: string | null };

export function useVendors(enabled = true) {
  return useQuery({
    queryKey: ['vendors'],
    enabled,
    queryFn: async () => {
      const { data, error } = await supabase.from('vendors').select('*').order('name');
      if (error) throw error;
      return data as Vendor[];
    },
  });
}

const styles = StyleSheet.create({
  gap: { gap: 6 },
  row: { flexDirection: 'row', gap: 12 },
  center: { alignItems: 'center' },
  flex: { flex: 1 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
});
