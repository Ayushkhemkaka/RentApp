import * as ImagePicker from 'expo-image-picker';
import { useEffect, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { Chip, List, Text } from 'react-native-paper';

import { allocate, type ChargeStatus } from '@/lib/ledger';
import { formatINR } from '@/lib/money';

import { signedUrl, type ChargeRow, type PaymentRow, type Terms } from './api';

const STATUS_COLORS: Record<ChargeStatus | PaymentRow['status'], { bg: string; fg: string }> = {
  paid: { bg: '#D6EFE7', fg: '#14503F' },
  confirmed: { bg: '#D6EFE7', fg: '#14503F' },
  partial: { bg: '#FFF4D6', fg: '#7A5A00' },
  pending: { bg: '#E8EAF0', fg: '#3A4256' },
  overdue: { bg: '#FDE2DD', fg: '#8A2A17' },
  rejected: { bg: '#FDE2DD', fg: '#8A2A17' },
};

export function StatusPill({ status }: { status: keyof typeof STATUS_COLORS }) {
  const c = STATUS_COLORS[status];
  return (
    <Chip compact style={{ backgroundColor: c.bg }} textStyle={{ color: c.fg, textTransform: 'capitalize' }}>
      {status}
    </Chip>
  );
}

export function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function LedgerList({
  charges,
  payments,
  onPaymentPress,
}: {
  charges: ChargeRow[];
  payments: PaymentRow[];
  /** e.g. share a receipt; called only for confirmed payments */
  onPaymentPress?: (p: PaymentRow) => void;
}) {
  const rows = allocate(charges, payments, today()).reverse();
  const sortedPayments = [...payments].sort((a, b) => b.created_at.localeCompare(a.created_at));
  return (
    <View>
      <List.Subheader>Charges</List.Subheader>
      {rows.length === 0 && <Text style={styles.muted}>No charges yet.</Text>}
      {rows.map((c) => (
        <List.Item
          key={c.id}
          title={c.description || c.type}
          description={`Due ${c.due_date}${c.paid > 0 && c.outstanding > 0 ? ` · ${formatINR(c.outstanding)} left` : ''}`}
          right={() => (
            <View style={styles.right}>
              <Text variant="titleSmall">{formatINR(c.amount)}</Text>
              <StatusPill status={c.status} />
            </View>
          )}
        />
      ))}
      <List.Subheader>Payments</List.Subheader>
      {sortedPayments.length === 0 && <Text style={styles.muted}>No payments yet.</Text>}
      {sortedPayments.map((p) => (
        <List.Item
          key={p.id}
          title={`${p.method.toUpperCase()}${p.reference ? ` · ${p.reference}` : ''}`}
          description={`${p.paid_on}${p.note ? ` · ${p.note}` : ''}${onPaymentPress && p.status === 'confirmed' ? ' · tap for receipt' : ''}`}
          onPress={onPaymentPress && p.status === 'confirmed' ? () => onPaymentPress(p) : undefined}
          right={() => (
            <View style={styles.right}>
              <Text variant="titleSmall">{formatINR(p.amount)}</Text>
              <StatusPill status={p.status} />
            </View>
          )}
        />
      ))}
    </View>
  );
}

const UTIL: Record<string, string> = {
  actual: 'Actual bill, paid by tenant',
  fixed: 'Fixed monthly',
  per_unit: 'Per unit',
  included: 'Included in rent',
};

export function TermsSummary({ terms }: { terms: Terms }) {
  const util = (r: Terms['electricity_rule'] | Terms['water_rule']) =>
    UTIL[r.kind] + (r.amount ? ` (${formatINR(r.amount)}${r.kind === 'per_unit' ? '/unit' : ''})` : '');
  const items: [string, string][] = [
    ['Start date', terms.start_date ?? 'On acceptance'],
    ['Monthly rent', formatINR(terms.monthly_rent)],
    ['Due on', `Day ${terms.due_day} of each month`],
    ['Security deposit', formatINR(terms.security_deposit)],
    ['Maintenance', terms.maintenance ? `${formatINR(terms.maintenance)}/month` : 'None'],
    ['Electricity', util(terms.electricity_rule)],
    ['Water', util(terms.water_rule)],
    ['Late fee', terms.late_fee ? formatINR(terms.late_fee) : 'None'],
    ['Notice period', `${terms.notice_period_days} days`],
    ['Lock-in', terms.lock_in_months ? `${terms.lock_in_months} months` : 'None'],
    ['Yearly increase', `${terms.escalation_pct}%`],
  ];
  return (
    <View>
      {items.map(([k, v]) => (
        <View key={k} style={styles.termRow}>
          <Text variant="bodyMedium" style={styles.muted}>
            {k}
          </Text>
          <Text variant="bodyMedium" style={styles.termValue}>
            {v}
          </Text>
        </View>
      ))}
      {terms.custom_clauses.length > 0 && (
        <>
          <Text variant="titleSmall" style={styles.clauseHead}>
            Other clauses
          </Text>
          {terms.custom_clauses.map((c, i) => (
            <Text key={i} variant="bodyMedium">
              {i + 1}. {c}
            </Text>
          ))}
        </>
      )}
    </View>
  );
}

export async function pickImage(camera = false): Promise<string | null> {
  if (camera) {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) return null;
  }
  const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.6 };
  const res = camera ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
  return res.canceled ? null : res.assets[0].uri;
}

/** Shows an image from a private bucket through a short-lived signed URL. */
export function PrivateImage({ bucket, path, height = 200 }: { bucket: string; path: string; height?: number }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    signedUrl(bucket, path).then((u) => live && setUrl(u));
    return () => {
      live = false;
    };
  }, [bucket, path]);
  if (!url) return <View style={[styles.placeholder, { height }]} />;
  return <Image source={{ uri: url }} style={[styles.image, { height }]} resizeMode="contain" />;
}

const styles = StyleSheet.create({
  muted: { opacity: 0.65, paddingHorizontal: 16 },
  right: { alignItems: 'flex-end', gap: 4 },
  termRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6, gap: 12 },
  termValue: { flexShrink: 1, textAlign: 'right', fontWeight: '600' },
  clauseHead: { marginTop: 8 },
  placeholder: { backgroundColor: '#EEE', borderRadius: 8 },
  image: { width: '100%', borderRadius: 8, backgroundColor: '#F4F4F4' },
});
