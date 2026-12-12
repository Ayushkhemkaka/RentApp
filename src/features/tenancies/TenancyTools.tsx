import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button, Card, HelperText, IconButton, List, Text, TextInput } from 'react-native-paper';

import { useAuth } from '@/features/auth/AuthProvider';
import { htmlToPdf, sharePdf } from '@/lib/pdf';
import { supabase } from '@/lib/supabase';

import { policeFormHtml, receiptHtml } from '../agreements/templates';
import type { PaymentRow, Tenancy } from './api';

/** Links to the per-tenancy tools. `base` is the route prefix for this role. */
export function TenancyTools({ t, base }: { t: Tenancy; base: string }) {
  const police = useMutation({
    mutationFn: async () => sharePdf(await htmlToPdf(policeFormHtml(t, t.properties)), 'Tenant verification details'),
  });
  const started = t.status !== 'invited' && t.status !== 'kyc_pending';
  const go = (p: string) => router.push(`${base}/${t.id}/${p}` as Href);

  return (
    <Card mode="outlined">
      <List.Item title="Rent agreement" description="Generate, sign, share" left={(p) => <List.Icon {...p} icon="file-sign" />} onPress={() => go('agreement')} disabled={!started} />
      <List.Item title="Inspections" description="Move-in and move-out checklist" left={(p) => <List.Icon {...p} icon="clipboard-check-outline" />} onPress={() => go('inspection')} disabled={!started} />
      <List.Item title="Documents" description="Agreement, IDs, bills, NOC" left={(p) => <List.Icon {...p} icon="folder-lock-outline" />} onPress={() => go('documents')} />
      <List.Item title="Chat" left={(p) => <List.Icon {...p} icon="chat-outline" />} onPress={() => go('chat')} disabled={!t.tenant_id} />
      <List.Item
        title="Police verification details"
        description="PDF to attach to your state's form"
        left={(p) => <List.Icon {...p} icon="police-badge-outline" />}
        onPress={() => police.mutate()}
        disabled={!t.tenant_id}
      />
      {police.isError && <HelperText type="error">{police.error.message}</HelperText>}
    </Card>
  );
}

/** Share a PDF receipt for a confirmed payment. */
export async function shareReceipt(t: Tenancy, p: PaymentRow) {
  const html = receiptHtml({
    receiptNo: p.id.slice(0, 8).toUpperCase(),
    amount: p.amount,
    paidOn: p.paid_on,
    method: p.method,
    reference: p.reference,
    landlord: t.properties.landlord,
    tenant: t.tenant,
    property: t.properties.title,
  });
  await sharePdf(await htmlToPdf(html), 'Rent receipt');
}

/** Two-way rating once the tenancy is closed. */
export function RatingCard({ t }: { t: Tenancy }) {
  const { profile } = useAuth();
  const qc = useQueryClient();
  const isTenant = profile?.id === t.tenant_id;
  const ratee = isTenant ? t.properties.landlord_id : t.tenant_id;
  const [stars, setStars] = useState(0);
  const [comment, setComment] = useState('');

  const mine = useQuery({
    queryKey: ['rating', t.id, profile?.id],
    queryFn: async () => {
      const { data } = await supabase.from('ratings').select('stars, comment').eq('tenancy_id', t.id).eq('rater_id', profile!.id).maybeSingle();
      return data as { stars: number; comment: string | null } | null;
    },
  });
  const save = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.from('ratings').insert({ tenancy_id: t.id, rater_id: profile!.id, ratee_id: ratee, stars, comment: comment.trim() || null });
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['rating', t.id] }),
  });

  if (t.status !== 'closed' || !ratee || mine.isLoading) return null;
  if (mine.data) return <Text>You rated this {isTenant ? 'landlord' : 'tenant'} {mine.data.stars}★.</Text>;

  return (
    <Card mode="outlined">
      <Card.Title title={`Rate your ${isTenant ? 'landlord' : 'tenant'}`} subtitle="Helps others in the future marketplace" />
      <Card.Content>
        <View style={styles.row}>
          {[1, 2, 3, 4, 5].map((n) => (
            <IconButton key={n} icon={n <= stars ? 'star' : 'star-outline'} iconColor="#C98A00" onPress={() => setStars(n)} />
          ))}
        </View>
        <TextInput label="Comment (optional)" mode="outlined" value={comment} onChangeText={setComment} />
        <HelperText type="error" visible={save.isError}>
          {save.error?.message}
        </HelperText>
      </Card.Content>
      <Card.Actions>
        <Button mode="contained" disabled={!stars || save.isPending} onPress={() => save.mutate()}>
          Submit
        </Button>
      </Card.Actions>
    </Card>
  );
}

const styles = StyleSheet.create({ row: { flexDirection: 'row' } });
