import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { ActivityIndicator, Button, Chip, HelperText, List, Text, TextInput } from 'react-native-paper';

import { Screen } from '@/components/Screen';
import { useAuth } from '@/features/auth/AuthProvider';
import { supabase } from '@/lib/supabase';

import { signedUrl, uploadPrivate } from '../tenancies/api';
import { pickImage } from '../tenancies/components';

const KINDS = [
  ['agreement', 'Agreement'],
  ['id', 'ID proof'],
  ['police_verification', 'Police verification'],
  ['bill', 'Bill'],
  ['noc', 'NOC'],
  ['receipt', 'Receipt'],
  ['other', 'Other'],
] as const;

type Doc = { id: string; kind: string; title: string; storage_path: string; uploaded_by: string; created_at: string };

export function DocumentsScreen({ tenancyId }: { tenancyId: string }) {
  const { profile } = useAuth();
  const qc = useQueryClient();
  const key = ['documents', tenancyId];
  const [kind, setKind] = useState<string>('bill');
  const [title, setTitle] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: key,
    queryFn: async () => {
      const { data: rows, error } = await supabase.from('documents').select('*').eq('tenancy_id', tenancyId).order('created_at', { ascending: false });
      if (error) throw error;
      return rows as Doc[];
    },
  });

  const upload = useMutation({
    mutationFn: async () => {
      const uri = await pickImage();
      if (!uri) return;
      const path = await uploadPrivate('documents', tenancyId, uri);
      const { error } = await supabase.from('documents').insert({ tenancy_id: tenancyId, kind, title: title.trim(), storage_path: path, uploaded_by: profile!.id });
      if (error) throw error;
      setTitle('');
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: key }),
  });

  const remove = useMutation({
    mutationFn: async (d: Doc) => {
      const { error } = await supabase.from('documents').delete().eq('id', d.id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: key }),
  });

  async function open(d: Doc) {
    // agreements live in their own bucket
    const url = (await signedUrl(d.kind === 'agreement' ? 'agreements' : 'documents', d.storage_path)) ?? (await signedUrl('documents', d.storage_path));
    if (url) await WebBrowser.openBrowserAsync(url);
  }

  if (isLoading) return <ActivityIndicator style={styles.loader} />;

  return (
    <Screen edges={['bottom']}>
      <Text variant="titleMedium">Add a document</Text>
      <View style={styles.chips}>
        {KINDS.filter(([k]) => k !== 'agreement').map(([k, l]) => (
          <Chip key={k} compact selected={kind === k} showSelectedOverlay onPress={() => setKind(k)}>
            {l}
          </Chip>
        ))}
      </View>
      <TextInput label="Title, e.g. Electricity bill March" mode="outlined" value={title} onChangeText={setTitle} />
      <Button mode="contained" icon="upload" disabled={!title.trim() || upload.isPending} loading={upload.isPending} onPress={() => upload.mutate()}>
        Choose photo / scan
      </Button>
      <HelperText type="error" visible={!!(upload.error || remove.error)}>
        {upload.error?.message || remove.error?.message}
      </HelperText>
      <Text variant="titleMedium">Vault</Text>
      {data?.length === 0 && <Text>No documents yet.</Text>}
      {data?.map((d) => (
        <List.Item
          key={d.id}
          title={d.title}
          description={`${KINDS.find(([k]) => k === d.kind)?.[1] ?? d.kind} · ${d.created_at.slice(0, 10)}`}
          left={(p) => <List.Icon {...p} icon={d.kind === 'agreement' ? 'file-sign' : 'file-document-outline'} />}
          right={(p) => (d.uploaded_by === profile?.id && d.kind !== 'agreement' ? <List.Icon {...p} icon="delete-outline" /> : null)}
          onPress={() => open(d)}
          onLongPress={() => d.uploaded_by === profile?.id && d.kind !== 'agreement' && remove.mutate(d)}
        />
      ))}
      <Text variant="bodySmall">Tap to open. Long-press your own uploads to delete.</Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  loader: { marginTop: 48 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
});
