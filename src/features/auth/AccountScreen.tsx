import { router } from 'expo-router';
import { useState } from 'react';
import { Button, Divider, HelperText, List, SegmentedButtons, Text, TextInput } from 'react-native-paper';

import { Screen } from '@/components/Screen';
import { supabase } from '@/lib/supabase';
import type { Role } from '@/lib/types';

import { Inbox } from '../notifications/Inbox';
import { useAuth } from './AuthProvider';

const KYC_LABEL = { none: 'Not verified', pending: 'Verification pending', verified: 'Verified', rejected: 'Rejected' };

export function AccountScreen() {
  const { profile, activeRole, setActiveRole, refreshProfile, signOut } = useAuth();
  const [name, setName] = useState(profile?.name ?? '');
  const [phone, setPhone] = useState(profile?.phone ?? '');
  const [upi, setUpi] = useState(profile?.upi_vpa ?? '');
  const [msg, setMsg] = useState<{ type: 'error' | 'info'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  if (!profile) return null;
  const roles = profile.roles;

  async function save() {
    const vpa = upi.trim();
    if (vpa && !/^[\w.-]{2,}@[a-zA-Z]{2,}$/.test(vpa)) {
      setMsg({ type: 'error', text: 'UPI ID looks wrong, e.g. name@okhdfcbank' });
      return;
    }
    setBusy(true);
    const { error } = await supabase
      .from('profiles')
      .update({ name: name.trim(), phone: phone.trim() || null, upi_vpa: vpa || null })
      .eq('id', profile!.id);
    setBusy(false);
    if (error) setMsg({ type: 'error', text: error.message });
    else {
      setMsg({ type: 'info', text: 'Saved' });
      refreshProfile();
    }
  }

  async function addRole(r: Role) {
    const { error } = await supabase
      .from('profiles')
      .update({ roles: [...roles, r] })
      .eq('id', profile!.id);
    if (error) setMsg({ type: 'error', text: error.message });
    else await refreshProfile();
  }

  const otherRole: Role = activeRole === 'landlord' ? 'tenant' : 'landlord';

  return (
    <Screen edges={[]}>
      <Text variant="titleMedium">Profile</Text>
      <TextInput label="Name" mode="outlined" value={name} onChangeText={setName} />
      <TextInput label="Phone" mode="outlined" value={phone} onChangeText={setPhone} keyboardType="phone-pad" />
      {activeRole === 'landlord' && (
        <TextInput
          label="UPI ID for receiving rent"
          mode="outlined"
          value={upi}
          onChangeText={setUpi}
          autoCapitalize="none"
        />
      )}
      <HelperText type={msg?.type ?? 'info'} visible={!!msg}>
        {msg?.text}
      </HelperText>
      <Button mode="contained" onPress={save} loading={busy} disabled={busy}>
        Save
      </Button>
      <Divider />
      <List.Item
        title="Identity verification"
        description={KYC_LABEL[profile.kyc_status]}
        left={(p) => <List.Icon {...p} icon="shield-account-outline" />}
      />
      <List.Item title="Email" description={profile.email} left={(p) => <List.Icon {...p} icon="email-outline" />} />
      {activeRole === 'landlord' && (
        <List.Item
          title="Vendors"
          description="Plumbers, electricians and more"
          left={(p) => <List.Icon {...p} icon="account-hard-hat-outline" />}
          onPress={() => router.push('/properties/vendors')}
        />
      )}
      <Divider />
      <Text variant="titleMedium">Notifications</Text>
      <Inbox />
      <Divider />
      {roles.length > 1 ? (
        <>
          <Text variant="titleSmall">Using the app as</Text>
          <SegmentedButtons
            value={activeRole ?? roles[0]}
            onValueChange={(v) => setActiveRole(v as Role)}
            buttons={[
              { value: 'landlord', label: 'Landlord' },
              { value: 'tenant', label: 'Tenant' },
            ]}
          />
        </>
      ) : (
        <Button mode="outlined" onPress={() => addRole(otherRole)}>
          Also use as {otherRole}
        </Button>
      )}
      <Button onPress={signOut} textColor="#B3261E">
        Log out
      </Button>
    </Screen>
  );
}
