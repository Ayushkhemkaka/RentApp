import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { FlatList, KeyboardAvoidingView, Platform, StyleSheet, View } from 'react-native';
import { ActivityIndicator, IconButton, Text, TextInput, useTheme } from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useAuth } from '@/features/auth/AuthProvider';
import { supabase } from '@/lib/supabase';

type Message = { id: string; sender_id: string; body: string; created_at: string };

export function ChatScreen({ tenancyId }: { tenancyId: string }) {
  const { profile } = useAuth();
  const { colors } = useTheme();
  const qc = useQueryClient();
  const key = ['messages', tenancyId];
  const [text, setText] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: key,
    queryFn: async () => {
      const { data: rows, error } = await supabase
        .from('messages')
        .select('id, sender_id, body, created_at')
        .eq('tenancy_id', tenancyId)
        .order('created_at', { ascending: false })
        .limit(200);
      if (error) throw error;
      return rows as Message[];
    },
  });

  // live updates
  useEffect(() => {
    const channel = supabase
      .channel(`chat-${tenancyId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: `tenancy_id=eq.${tenancyId}` }, (payload) => {
        qc.setQueryData<Message[]>(['messages', tenancyId], (old = []) =>
          old.some((m) => m.id === (payload.new as Message).id) ? old : [payload.new as Message, ...old],
        );
      })
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [tenancyId, qc]);

  const send = useMutation({
    mutationFn: async (body: string) => {
      const { data: row, error } = await supabase
        .from('messages')
        .insert({ tenancy_id: tenancyId, sender_id: profile!.id, body })
        .select('id, sender_id, body, created_at')
        .single();
      if (error) throw error;
      return row as Message;
    },
    onSuccess: (m) => {
      setText('');
      qc.setQueryData<Message[]>(key, (old = []) => (old.some((x) => x.id === m.id) ? old : [m, ...old]));
    },
  });

  if (isLoading) return <ActivityIndicator style={styles.loader} />;

  return (
    <SafeAreaView style={styles.fill} edges={['bottom']}>
      <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={90}>
        <FlatList
          inverted
          data={data}
          keyExtractor={(m) => m.id}
          contentContainerStyle={styles.list}
          ListEmptyComponent={<Text style={styles.empty}>Say hello. Use Issues for repairs so they are tracked.</Text>}
          renderItem={({ item }) => {
            const mine = item.sender_id === profile?.id;
            return (
              <View style={[styles.bubble, mine ? [styles.mine, { backgroundColor: colors.primaryContainer }] : { backgroundColor: colors.surfaceVariant }]}>
                <Text>{item.body}</Text>
                <Text variant="labelSmall" style={styles.time}>
                  {new Date(item.created_at).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' })}
                </Text>
              </View>
            );
          }}
        />
        <View style={styles.composer}>
          <TextInput mode="outlined" dense placeholder="Message" value={text} onChangeText={setText} style={styles.fill} multiline />
          <IconButton icon="send" mode="contained" disabled={!text.trim() || send.isPending} onPress={() => send.mutate(text.trim())} />
        </View>
        {send.isError && <Text style={styles.err}>{send.error.message}</Text>}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  loader: { marginTop: 48 },
  list: { padding: 12, gap: 8 },
  empty: { textAlign: 'center', opacity: 0.6, transform: [{ scaleY: -1 }] },
  bubble: { maxWidth: '80%', padding: 10, borderRadius: 12, alignSelf: 'flex-start' },
  mine: { alignSelf: 'flex-end' },
  time: { opacity: 0.6, marginTop: 2 },
  composer: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingBottom: 8 },
  err: { color: '#B3261E', paddingHorizontal: 12 },
});
