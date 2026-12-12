import { useMutation, useQueryClient } from '@tanstack/react-query';
import * as Linking from 'expo-linking';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button, Chip, HelperText, IconButton, List, Text, TextInput } from 'react-native-paper';

import { Screen } from '@/components/Screen';
import { useAuth } from '@/features/auth/AuthProvider';
import { ISSUE_CATEGORIES } from '@/features/issues/api';
import { useVendors } from '@/features/properties/owner';
import { supabase } from '@/lib/supabase';

export default function Vendors() {
  const { profile } = useAuth();
  const qc = useQueryClient();
  const { data = [] } = useVendors();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [category, setCategory] = useState('plumbing');

  const add = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.from('vendors').insert({ owner_id: profile!.id, name: name.trim(), phone: phone.trim(), category });
      if (error) throw error;
    },
    onSuccess: () => {
      setName('');
      setPhone('');
      qc.invalidateQueries({ queryKey: ['vendors'] });
    },
  });
  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('vendors').delete().eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['vendors'] }),
  });

  return (
    <Screen edges={['bottom']}>
      <Text variant="bodyMedium">Save your plumbers, electricians and others. They show up on matching issues.</Text>
      <View style={styles.chips}>
        {ISSUE_CATEGORIES.map(([v, l]) => (
          <Chip key={v} compact selected={category === v} showSelectedOverlay onPress={() => setCategory(v)}>
            {l}
          </Chip>
        ))}
      </View>
      <View style={styles.row}>
        <TextInput label="Name" mode="outlined" value={name} onChangeText={setName} style={styles.flex} />
        <TextInput label="Phone" mode="outlined" value={phone} onChangeText={setPhone} keyboardType="phone-pad" style={styles.flex} />
      </View>
      <Button mode="contained" disabled={!name.trim() || phone.trim().length < 6} onPress={() => add.mutate()} loading={add.isPending}>
        Save vendor
      </Button>
      <HelperText type="error" visible={!!(add.error || remove.error)}>
        {add.error?.message || remove.error?.message}
      </HelperText>
      {data.map((v) => (
        <List.Item
          key={v.id}
          title={v.name}
          description={`${v.category} · ${v.phone}`}
          left={(p) => <List.Icon {...p} icon="account-hard-hat-outline" />}
          onPress={() => Linking.openURL(`tel:${v.phone}`)}
          right={() => <IconButton icon="delete-outline" onPress={() => remove.mutate(v.id)} />}
        />
      ))}
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 12 },
  flex: { flex: 1 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
});
