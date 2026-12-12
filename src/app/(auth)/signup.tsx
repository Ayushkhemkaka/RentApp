import { useState } from 'react';
import { Button, HelperText, Text, TextInput } from 'react-native-paper';

import { Screen } from '@/components/Screen';
import { supabase } from '@/lib/supabase';

export default function Signup() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    setError(null);
    const { data, error: e } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: { data: { name: name.trim() } },
    });
    setBusy(false);
    if (e) setError(e.message);
    else if (!data.session) setInfo('Check your email to confirm your account, then log in.');
  }

  return (
    <Screen edges={[]}>
      <TextInput label="Full name" mode="outlined" value={name} onChangeText={setName} autoComplete="name" />
      <TextInput
        label="Email"
        mode="outlined"
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        keyboardType="email-address"
        autoComplete="email"
      />
      <TextInput
        label="Password (min 8 characters)"
        mode="outlined"
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoComplete="new-password"
      />
      <HelperText type="error" visible={!!error}>
        {error}
      </HelperText>
      {info && <Text variant="bodyMedium">{info}</Text>}
      <Button
        mode="contained"
        onPress={submit}
        loading={busy}
        disabled={busy || !name.trim() || !email || password.length < 8}
      >
        Create account
      </Button>
    </Screen>
  );
}
