import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { Button, Card, Checkbox, HelperText, Text } from 'react-native-paper';

import { Screen } from '@/components/Screen';
import { useAuth } from '@/features/auth/AuthProvider';
import { supabase } from '@/lib/supabase';
import type { Role } from '@/lib/types';

const OPTIONS: { role: Role; title: string; body: string }[] = [
  { role: 'landlord', title: 'I own property', body: 'List spaces, onboard tenants, track rent and repairs.' },
  { role: 'tenant', title: 'I rent a place', body: 'Pay rent, upload proof, raise issues, find a new place.' },
];

export default function ChooseRole() {
  const { session, refreshProfile, signOut } = useAuth();
  const [picked, setPicked] = useState<Role[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const toggle = (r: Role) => setPicked((p) => (p.includes(r) ? p.filter((x) => x !== r) : [...p, r]));

  async function save() {
    if (!session) return;
    setBusy(true);
    const { error: e } = await supabase
      .from('user_roles')
      .upsert(picked.map((role) => ({ user_id: session.user.id, role })), { ignoreDuplicates: true });
    if (e) setError(e.message);
    else await refreshProfile();
    setBusy(false);
  }

  return (
    <Screen>
      <Text variant="headlineMedium" style={styles.title}>
        How will you use Rent Tracker?
      </Text>
      <Text variant="bodyMedium">Pick one or both. You can switch later.</Text>
      {OPTIONS.map((o) => (
        <Card key={o.role} mode={picked.includes(o.role) ? 'contained' : 'outlined'} onPress={() => toggle(o.role)}>
          <Card.Title
            title={o.title}
            subtitle={o.body}
            subtitleNumberOfLines={2}
            right={() => <Checkbox status={picked.includes(o.role) ? 'checked' : 'unchecked'} />}
          />
        </Card>
      ))}
      <HelperText type="error" visible={!!error}>
        {error}
      </HelperText>
      <Button mode="contained" onPress={save} loading={busy} disabled={busy || picked.length === 0}>
        Continue
      </Button>
      <Button onPress={signOut}>Log out</Button>
    </Screen>
  );
}

const styles = StyleSheet.create({ title: { marginTop: 24, fontWeight: '700' } });
