import { Link } from 'expo-router';
import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { Button, Divider, HelperText, Text, TextInput } from 'react-native-paper';

import { Screen } from '@/components/Screen';
import { signInWithGoogle } from '@/features/auth/google';
import { isSupabaseConfigured, supabase } from '@/lib/supabase';

export default function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function emailLogin() {
    setBusy(true);
    setError(null);
    const { error: e } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    if (e) setError(e.message);
  }

  async function google() {
    setBusy(true);
    setError(await signInWithGoogle());
    setBusy(false);
  }

  return (
    <Screen>
      <Text variant="displaySmall" style={styles.title}>
        Rent Tracker
      </Text>
      <Text variant="bodyLarge" style={styles.subtitle}>
        Rent, deposits, bills and repairs in one place.
      </Text>

      {!isSupabaseConfigured && (
        <HelperText type="error" visible>
          Supabase is not configured. Add EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY to
          .env.local.
        </HelperText>
      )}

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
        label="Password"
        mode="outlined"
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoComplete="password"
      />
      <HelperText type="error" visible={!!error}>
        {error}
      </HelperText>
      <Button mode="contained" onPress={emailLogin} loading={busy} disabled={busy || !email || !password}>
        Log in
      </Button>
      <Divider style={styles.divider} />
      <Button mode="outlined" icon="google" onPress={google} disabled={busy}>
        Continue with Google
      </Button>
      <Link href="/signup" asChild>
        <Button mode="text">New here? Create an account</Button>
      </Link>
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { marginTop: 48, fontWeight: '700' },
  subtitle: { marginBottom: 24, opacity: 0.7 },
  divider: { marginVertical: 8 },
});
