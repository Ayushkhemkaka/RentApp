import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { ActivityIndicator, Button, Card, Chip, HelperText, IconButton, SegmentedButtons, Text, TextInput } from 'react-native-paper';

import { Screen } from '@/components/Screen';
import { useAuth } from '@/features/auth/AuthProvider';
import { supabase } from '@/lib/supabase';

import { uploadPrivate, useTenancy } from '../tenancies/api';
import { pickImage, PrivateImage } from '../tenancies/components';

type Condition = 'good' | 'fair' | 'damaged' | 'missing';
type Item = { id: string; room: string; item: string; condition: Condition; note: string | null; photo_path: string | null; sort_order: number };
type Inspection = { id: string; kind: 'move_in' | 'move_out'; landlord_signed_at: string | null; tenant_signed_at: string | null; inspection_items: Item[] };

const STARTER: Record<string, string[]> = {
  residential: ['Living room: walls & paint', 'Living room: fans & lights', 'Kitchen: sink & taps', 'Kitchen: cabinets', 'Bedroom: wardrobe', 'Bathroom: fittings', 'Doors & locks', 'Windows'],
  commercial: ['Shutter / main door', 'Flooring', 'Walls & paint', 'Electrical points', 'Lights & fans', 'Washroom'],
  agricultural: ['Boundary / fencing', 'Gate', 'Water source / borewell', 'Structures'],
};

const COLOR: Record<Condition, string> = { good: '#D6EFE7', fair: '#FFF4D6', damaged: '#FDE2DD', missing: '#FDE2DD' };

export function InspectionScreen({ tenancyId }: { tenancyId: string }) {
  const { data: t } = useTenancy(tenancyId);
  const [kind, setKind] = useState<'move_in' | 'move_out'>('move_in');
  const qc = useQueryClient();
  const key = ['inspections', tenancyId];
  const { data, isLoading } = useQuery({
    queryKey: key,
    queryFn: async () => {
      const { data: rows, error } = await supabase.from('inspections').select('*, inspection_items(*)').eq('tenancy_id', tenancyId);
      if (error) throw error;
      return rows as Inspection[];
    },
  });
  const refresh = () => qc.invalidateQueries({ queryKey: key });

  const start = useMutation({
    mutationFn: async () => {
      const { data: ins, error } = await supabase.from('inspections').insert({ tenancy_id: tenancyId, kind }).select('id').single();
      if (error) throw error;
      // move-out copies the move-in checklist so each item can be compared
      const moveIn = data?.find((i) => i.kind === 'move_in');
      const seed =
        kind === 'move_out' && moveIn
          ? moveIn.inspection_items.map((i) => ({ room: i.room, item: i.item }))
          : (STARTER[t?.properties.category ?? 'residential'] ?? STARTER.residential).map((s) => {
              const [room, item] = s.includes(': ') ? s.split(': ') : ['General', s];
              return { room, item };
            });
      const { error: e2 } = await supabase
        .from('inspection_items')
        .insert(seed.map((s, i) => ({ ...s, inspection_id: ins.id, condition: 'good', sort_order: i })));
      if (e2) throw e2;
    },
    onSuccess: refresh,
  });

  if (isLoading || !t) return <ActivityIndicator style={styles.loader} />;
  const current = data?.find((i) => i.kind === kind);
  const moveIn = data?.find((i) => i.kind === 'move_in');

  return (
    <Screen edges={['bottom']}>
      <SegmentedButtons
        value={kind}
        onValueChange={(v) => setKind(v as typeof kind)}
        buttons={[
          { value: 'move_in', label: 'Move-in' },
          { value: 'move_out', label: 'Move-out' },
        ]}
      />
      {!current ? (
        <>
          <Text>
            {kind === 'move_in'
              ? 'Record the condition of each room and fixture with photos. Both of you sign it; it is used at move-out.'
              : 'Check each item from the move-in list. Differences support deposit deductions.'}
          </Text>
          <HelperText type="error" visible={start.isError}>
            {start.error?.message}
          </HelperText>
          <Button mode="contained" onPress={() => start.mutate()} loading={start.isPending}>
            Start {kind === 'move_in' ? 'move-in' : 'move-out'} inspection
          </Button>
        </>
      ) : (
        <Checklist ins={current} compareTo={kind === 'move_out' ? moveIn : undefined} tenancyId={tenancyId} tenantId={t.tenant_id} onChange={refresh} />
      )}
    </Screen>
  );
}

function Checklist({
  ins,
  compareTo,
  tenancyId,
  tenantId,
  onChange,
}: {
  ins: Inspection;
  compareTo?: Inspection;
  tenancyId: string;
  tenantId: string | null;
  onChange: () => void;
}) {
  const { profile } = useAuth();
  const locked = !!(ins.landlord_signed_at || ins.tenant_signed_at);
  const items = [...ins.inspection_items].sort((a, b) => a.sort_order - b.sort_order);
  const [room, setRoom] = useState('');
  const [item, setItem] = useState('');
  const isTenant = profile?.id === tenantId;
  const iSigned = isTenant ? ins.tenant_signed_at : ins.landlord_signed_at;

  const update = useMutation({
    mutationFn: async (args: { id: string; patch: Partial<Item> }) => {
      const { error } = await supabase.from('inspection_items').update(args.patch).eq('id', args.id);
      if (error) throw error;
    },
    onSuccess: onChange,
  });
  const add = useMutation({
    mutationFn: async () => {
      const { error } = await supabase
        .from('inspection_items')
        .insert({ inspection_id: ins.id, room: room.trim() || 'General', item: item.trim(), condition: 'good', sort_order: items.length });
      if (error) throw error;
    },
    onSuccess: () => {
      setItem('');
      onChange();
    },
  });
  const sign = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc('sign_inspection', { p_inspection: ins.id });
      if (error) throw error;
    },
    onSuccess: onChange,
  });

  async function photo(it: Item) {
    const uri = await pickImage(true);
    if (!uri) return;
    const path = await uploadPrivate('issues', tenancyId, uri);
    update.mutate({ id: it.id, patch: { photo_path: path } });
  }

  const changed = compareTo
    ? items.filter((i) => {
        const before = compareTo.inspection_items.find((b) => b.room === i.room && b.item === i.item);
        return before && before.condition !== i.condition;
      }).length
    : 0;

  return (
    <View style={styles.gap}>
      <Text variant="bodyMedium">
        Landlord {ins.landlord_signed_at ? `signed ${ins.landlord_signed_at.slice(0, 10)}` : 'not signed'} · Tenant{' '}
        {ins.tenant_signed_at ? `signed ${ins.tenant_signed_at.slice(0, 10)}` : 'not signed'}
      </Text>
      {compareTo && <Text variant="titleSmall">{changed} item(s) changed since move-in</Text>}
      {items.map((it) => {
        const before = compareTo?.inspection_items.find((b) => b.room === it.room && b.item === it.item);
        return (
          <Card key={it.id} mode="outlined" style={{ backgroundColor: it.condition === 'good' ? undefined : COLOR[it.condition] }}>
            <Card.Title
              title={it.item}
              subtitle={`${it.room}${before ? ` · move-in: ${before.condition}` : ''}`}
              right={() => (!locked ? <IconButton icon="camera-outline" onPress={() => photo(it)} /> : null)}
            />
            <Card.Content style={styles.gap}>
              <View style={styles.row}>
                {(['good', 'fair', 'damaged', 'missing'] as Condition[]).map((c) => (
                  <Chip
                    key={c}
                    compact
                    selected={it.condition === c}
                    showSelectedOverlay
                    disabled={locked}
                    onPress={() => update.mutate({ id: it.id, patch: { condition: c } })}
                  >
                    {c}
                  </Chip>
                ))}
              </View>
              {!locked ? (
                <TextInput
                  dense
                  mode="outlined"
                  placeholder="Note"
                  defaultValue={it.note ?? ''}
                  onEndEditing={(e) => e.nativeEvent.text !== (it.note ?? '') && update.mutate({ id: it.id, patch: { note: e.nativeEvent.text } })}
                />
              ) : it.note ? (
                <Text>{it.note}</Text>
              ) : null}
              {it.photo_path && <PrivateImage bucket="issues" path={it.photo_path} height={160} />}
            </Card.Content>
          </Card>
        );
      })}
      {!locked && (
        <View style={styles.row}>
          <TextInput dense mode="outlined" label="Room" value={room} onChangeText={setRoom} style={styles.flex} />
          <TextInput dense mode="outlined" label="Item" value={item} onChangeText={setItem} style={styles.flex} />
          <IconButton icon="plus" mode="contained" disabled={!item.trim()} onPress={() => add.mutate()} />
        </View>
      )}
      <HelperText type="error" visible={!!(update.error || add.error || sign.error)}>
        {update.error?.message || add.error?.message || sign.error?.message}
      </HelperText>
      {!iSigned && (
        <Button mode="contained" onPress={() => sign.mutate()} loading={sign.isPending}>
          {locked ? 'Countersign' : 'Sign checklist (locks it)'}
        </Button>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  loader: { marginTop: 48 },
  gap: { gap: 8 },
  row: { flexDirection: 'row', gap: 6, flexWrap: 'wrap', alignItems: 'center' },
  flex: { flex: 1 },
});
