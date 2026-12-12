import { useMutation } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { Button, Checkbox, HelperText, SegmentedButtons, Text, TextInput } from 'react-native-paper';

import { Screen } from '@/components/Screen';
import { useAuth } from '@/features/auth/AuthProvider';
import { uploadPrivate } from '@/features/tenancies/api';
import { pickImage } from '@/features/tenancies/components';
import { supabase } from '@/lib/supabase';

export default function Kyc() {
  const { profile, refreshProfile } = useAuth();
  const [idType, setIdType] = useState<'aadhaar' | 'pan' | 'passport' | 'dl'>('aadhaar');
  const [last4, setLast4] = useState('');
  const [doc, setDoc] = useState<string | null>(null);
  const [selfie, setSelfie] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);

  const submit = useMutation({
    mutationFn: async () => {
      const folder = profile!.id;
      const [docPath, selfiePath] = await Promise.all([uploadPrivate('kyc', folder, doc!), uploadPrivate('kyc', folder, selfie!)]);
      const { error } = await supabase.rpc('submit_kyc', {
        p_id_type: idType,
        p_last4: last4,
        p_id_doc: docPath,
        p_selfie: selfiePath,
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      await refreshProfile();
      router.back();
    },
  });

  if (profile?.kyc_status === 'pending') {
    return (
      <Screen edges={['bottom']}>
        <Text variant="titleMedium">Submitted</Text>
        <Text>Your landlord is reviewing your ID. You will be able to see the rental terms once they approve.</Text>
      </Screen>
    );
  }

  return (
    <Screen
      edges={['bottom']}
      footer={
        <Button
          mode="contained"
          onPress={() => submit.mutate()}
          loading={submit.isPending}
          disabled={submit.isPending || !doc || !selfie || !/^\d{4}$/.test(last4) || !consent}
        >
          Submit for verification
        </Button>
      }
    >
      <Text variant="bodyMedium">
        Your landlord needs to confirm who you are. You only do this once: verified tenants skip it next time.
      </Text>
      <SegmentedButtons
        value={idType}
        onValueChange={(v) => setIdType(v as typeof idType)}
        buttons={[
          { value: 'aadhaar', label: 'Aadhaar' },
          { value: 'pan', label: 'PAN' },
          { value: 'passport', label: 'Passport' },
          { value: 'dl', label: 'DL' },
        ]}
      />
      <TextInput
        label="Last 4 digits of the ID number"
        mode="outlined"
        value={last4}
        onChangeText={(v) => setLast4(v.replace(/\D/g, '').slice(0, 4))}
        keyboardType="number-pad"
        maxLength={4}
      />
      <Text variant="bodySmall">We never store your full ID number.</Text>
      <View style={styles.row}>
        <View style={styles.flex}>
          <Button mode="outlined" icon="card-account-details-outline" onPress={async () => setDoc((await pickImage()) ?? doc)}>
            ID photo
          </Button>
          {doc && <Image source={{ uri: doc }} style={styles.preview} />}
        </View>
        <View style={styles.flex}>
          <Button mode="outlined" icon="camera-front" onPress={async () => setSelfie((await pickImage(true)) ?? selfie)}>
            Selfie
          </Button>
          {selfie && <Image source={{ uri: selfie }} style={styles.preview} />}
        </View>
      </View>
      <View style={[styles.row, styles.center]}>
        <Checkbox status={consent ? 'checked' : 'unchecked'} onPress={() => setConsent(!consent)} />
        <Text style={styles.flex} onPress={() => setConsent(!consent)}>
          I agree to share this ID and selfie with my landlord for verification. I can ask for my data to be deleted.
        </Text>
      </View>
      <HelperText type="error" visible={submit.isError}>
        {submit.error?.message}
      </HelperText>
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 12 },
  center: { alignItems: 'center' },
  flex: { flex: 1, gap: 8 },
  preview: { width: '100%', height: 120, borderRadius: 8 },
});
