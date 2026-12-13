import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CryptoDigestAlgorithm, digest } from 'expo-crypto';
import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { ActivityIndicator, Button, Card, HelperText, Text, TextInput } from 'react-native-paper';

import { Screen } from '@/components/Screen';
import { useAuth } from '@/features/auth/AuthProvider';
import { htmlToPdf, sha256OfFile, sharePdf } from '@/lib/pdf';
import { supabase } from '@/lib/supabase';

import { currentTerms, signedUrl, uploadPrivate, useTenancy, type Tenancy } from '../tenancies/api';
import { agreementHtml, defaultEnd, monthsBetween, TEMPLATE_VERSION } from './templates';

type Agreement = {
  id: string;
  terms_version: number;
  pdf_path: string;
  sha256: string;
  starts_on: string;
  ends_on: string;
  witnesses: { name: string; address: string }[];
  landlord_signed_at: string | null;
  landlord_signature: string | null;
  tenant_signed_at: string | null;
  tenant_signature: string | null;
  status: 'draft' | 'signed' | 'expired';
};

async function hashRemote(path: string): Promise<string> {
  const url = await signedUrl('agreements', path);
  if (!url) throw new Error('Could not load the agreement');
  const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
  const hash = await digest(CryptoDigestAlgorithm.SHA256, bytes);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function AgreementScreen({ tenancyId }: { tenancyId: string }) {
  const { data: t } = useTenancy(tenancyId);
  const { profile } = useAuth();
  const qc = useQueryClient();
  const list = useQuery({
    queryKey: ['agreements', tenancyId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('agreements')
        // status, witnesses, terms_version and tenancy_id are computed fields
        .select('*, status, witnesses, terms_version, tenancy_id')
        .eq('tenancy_id', tenancyId)
        .order('created_at', { ascending: false });
      if (error) throw error;
      return data as Agreement[];
    },
  });

  if (!t || list.isLoading) return <ActivityIndicator style={styles.loader} />;
  const isTenant = t.tenant_id === profile?.id;
  const isOwner = t.properties.landlord_id === profile?.id;
  const latest = list.data?.[0];
  const needsNew = !latest || latest.terms_version !== t.terms_version || latest.status === 'expired';
  const refresh = () => qc.invalidateQueries({ queryKey: ['agreements', tenancyId] });

  return (
    <Screen edges={['bottom']}>
      {latest && <AgreementCard a={latest} t={t} isTenant={isTenant} isOwner={isOwner} onChange={refresh} />}
      {isOwner && needsNew && ['active', 'notice_given'].includes(t.status) && <CreateForm t={t} onCreated={refresh} />}
      {!latest && !isOwner && <Text>Your landlord has not prepared the agreement yet.</Text>}
      {(list.data?.length ?? 0) > 1 && (
        <Text variant="bodySmall">{list.data!.length - 1} earlier version(s) kept in the document vault.</Text>
      )}
    </Screen>
  );
}

function CreateForm({ t, onCreated }: { t: Tenancy; onCreated: () => void }) {
  const terms = currentTerms(t)!;
  const start = terms.start_date ?? t.start_date ?? new Date().toISOString().slice(0, 10);
  const [endsOn, setEndsOn] = useState(defaultEnd(start));
  const [w, setW] = useState([
    { name: '', address: '' },
    { name: '', address: '' },
  ]);

  const months = /^\d{4}-\d{2}-\d{2}$/.test(endsOn) ? monthsBetween(start, endsOn) : 0;
  const create = useMutation({
    mutationFn: async () => {
      const html = agreementHtml({ tenancy: t, terms, property: t.properties, startsOn: start, endsOn, witnesses: w });
      const uri = await htmlToPdf(html);
      const sha256 = await sha256OfFile(uri);
      const path = await uploadPrivate('agreements', t.id, uri);
      const { error } = await supabase.rpc('create_agreement', {
        p_tenancy: t.id,
        p_template: TEMPLATE_VERSION,
        p_pdf: path,
        p_sha256: sha256,
        p_starts: start,
        p_ends: endsOn,
        p_witnesses: w,
      });
      if (error) throw error;
      await supabase.from('documents').insert({ tenancy_id: t.id, kind: 'agreement', title: `Agreement v${t.terms_version}`, storage_path: path });
    },
    onSuccess: onCreated,
  });

  const valid = months > 0 && w.every((x) => x.name.trim().length > 2);

  return (
    <Card mode="outlined">
      <Card.Title title="Generate rent agreement" subtitle={`From the accepted terms (v${terms.version}), starting ${start}`} subtitleNumberOfLines={2} />
      <Card.Content style={styles.gap}>
        <TextInput label="End date (YYYY-MM-DD)" mode="outlined" value={endsOn} onChangeText={setEndsOn} />
        {months > 11 && (
          <Text style={styles.warn}>
            {months} months: leases over 11 months must be registered and need stamp duty as per your state.
          </Text>
        )}
        {w.map((x, i) => (
          <View key={i} style={styles.gap}>
            <Text variant="titleSmall">Witness {i + 1}</Text>
            <TextInput label="Name" mode="outlined" dense value={x.name} onChangeText={(v) => setW(w.map((y, j) => (j === i ? { ...y, name: v } : y)))} />
            <TextInput label="Address" mode="outlined" dense value={x.address} onChangeText={(v) => setW(w.map((y, j) => (j === i ? { ...y, address: v } : y)))} />
          </View>
        ))}
        <Text variant="bodySmall">The template is generic. Have a lawyer review it for your state before relying on it.</Text>
        <HelperText type="error" visible={create.isError}>
          {create.error?.message}
        </HelperText>
      </Card.Content>
      <Card.Actions>
        <Button mode="contained" disabled={!valid || create.isPending} loading={create.isPending} onPress={() => create.mutate()}>
          Generate PDF
        </Button>
      </Card.Actions>
    </Card>
  );
}

function AgreementCard({ a, t, isTenant, isOwner, onChange }: { a: Agreement; t: Tenancy; isTenant: boolean; isOwner: boolean; onChange: () => void }) {
  const [name, setName] = useState('');
  const mySig = isTenant ? a.tenant_signed_at : isOwner ? a.landlord_signed_at : 'n/a';
  const terms = t.tenancy_terms.find((x) => x.version === a.terms_version);

  const sign = useMutation({
    mutationFn: async () => {
      // hash the stored file so both parties sign exactly the same document
      const sha = await hashRemote(a.pdf_path);
      const { error } = await supabase.rpc('sign_agreement', { p_agreement: a.id, p_name: name.trim(), p_sha256: sha });
      if (error) throw error;
    },
    onSuccess: onChange,
  });

  const open = useMutation({
    mutationFn: async () => {
      const url = await signedUrl('agreements', a.pdf_path);
      if (url) await WebBrowser.openBrowserAsync(url);
    },
  });

  const signedCopy = useMutation({
    mutationFn: async () => {
      if (!terms) throw new Error('Terms not found');
      const html = agreementHtml({
        tenancy: t,
        terms,
        property: t.properties,
        startsOn: a.starts_on,
        endsOn: a.ends_on,
        witnesses: a.witnesses,
        signatures: {
          landlord: a.landlord_signed_at ? { name: a.landlord_signature!, at: a.landlord_signed_at } : null,
          tenant: a.tenant_signed_at ? { name: a.tenant_signature!, at: a.tenant_signed_at } : null,
        },
      });
      await sharePdf(await htmlToPdf(html), 'Signed agreement');
    },
  });

  return (
    <Card mode="contained">
      <Card.Title
        title={`Agreement · ${a.status === 'signed' ? 'Signed' : a.status === 'expired' ? 'Replaced' : 'Awaiting signatures'}`}
        subtitle={`${a.starts_on} to ${a.ends_on} · terms v${a.terms_version}`}
      />
      <Card.Content style={styles.gap}>
        <Text>Landlord: {a.landlord_signed_at ? `signed by ${a.landlord_signature} on ${a.landlord_signed_at.slice(0, 10)}` : 'not signed'}</Text>
        <Text>Tenant: {a.tenant_signed_at ? `signed by ${a.tenant_signature} on ${a.tenant_signed_at.slice(0, 10)}` : 'not signed'}</Text>
        <Text variant="bodySmall" selectable>
          SHA-256 {a.sha256.slice(0, 16)}…
        </Text>
        {a.status === 'draft' && !mySig && (
          <>
            <Text variant="bodyMedium">Read the agreement, then type your full name to sign it.</Text>
            <TextInput label="Your full name" mode="outlined" value={name} onChangeText={setName} />
          </>
        )}
        <HelperText type="error" visible={!!(sign.error || open.error || signedCopy.error)}>
          {sign.error?.message || open.error?.message || signedCopy.error?.message}
        </HelperText>
      </Card.Content>
      <Card.Actions>
        <Button onPress={() => open.mutate()}>Read PDF</Button>
        {a.status === 'signed' && <Button onPress={() => signedCopy.mutate()} loading={signedCopy.isPending}>Share signed copy</Button>}
        {a.status === 'draft' && !mySig && (
          <Button mode="contained" disabled={name.trim().length < 3 || sign.isPending} loading={sign.isPending} onPress={() => sign.mutate()}>
            Sign
          </Button>
        )}
      </Card.Actions>
    </Card>
  );
}

const styles = StyleSheet.create({
  loader: { marginTop: 48 },
  gap: { gap: 8 },
  warn: { color: '#8A2A17' },
});
