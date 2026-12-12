import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, type Href } from 'expo-router';
import { List, Text } from 'react-native-paper';

import { useAuth } from '@/features/auth/AuthProvider';
import { supabase } from '@/lib/supabase';

type Note = { id: string; title: string; body: string; data: { tenancy?: string; issue?: string; chat?: string }; read_at: string | null; created_at: string };

/** Latest in-app notifications (also delivered by push when a token is registered). */
export function Inbox() {
  const { activeRole } = useAuth();
  const qc = useQueryClient();
  const { data = [] } = useQuery({
    queryKey: ['notifications'],
    queryFn: async () => {
      const { data: rows, error } = await supabase.from('notifications').select('*').order('created_at', { ascending: false }).limit(20);
      if (error) throw error;
      return rows as Note[];
    },
  });
  const markRead = useMutation({
    mutationFn: async (id: string) => {
      await supabase.from('notifications').update({ read_at: new Date().toISOString() }).eq('id', id);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }),
  });

  function open(n: Note) {
    if (!n.read_at) markRead.mutate(n.id);
    const landlord = activeRole === 'landlord';
    if (n.data.issue) router.push((landlord ? `/issues/${n.data.issue}` : `/my-issues/${n.data.issue}`) as Href);
    else if (n.data.chat) router.push((landlord ? `/properties/tenancy/${n.data.chat}/chat` : `/rental/${n.data.chat}/chat`) as Href);
    else if (n.data.tenancy) router.push((landlord ? `/properties/tenancy/${n.data.tenancy}` : `/rental/${n.data.tenancy}`) as Href);
  }

  if (data.length === 0) return <Text variant="bodySmall">No notifications yet.</Text>;
  return (
    <>
      {data.map((n) => (
        <List.Item
          key={n.id}
          title={n.title}
          description={`${n.body}\n${new Date(n.created_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}`}
          descriptionNumberOfLines={3}
          titleStyle={n.read_at ? undefined : { fontWeight: '700' }}
          left={(p) => <List.Icon {...p} icon={n.read_at ? 'bell-outline' : 'bell-ring-outline'} />}
          onPress={() => open(n)}
        />
      ))}
    </>
  );
}
