import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Image, ScrollView, StyleSheet, View } from 'react-native';
import { ActivityIndicator, Button, Divider, HelperText, List, Text, TextInput } from 'react-native-paper';

import { Screen } from '@/components/Screen';
import { useAuth } from '@/features/auth/AuthProvider';
import { photoUrl, useProperty } from '@/features/properties/api';
import { ManagersSection } from '@/features/properties/owner';
import { StatusChip } from '@/features/properties/StatusChip';
import { STATUS_LABEL, usePropertyTenancies, useRpc } from '@/features/tenancies/api';
import { formatINR } from '@/lib/money';
import { propertyTypeLabel } from '@/lib/types';

const FURNISHING = { unfurnished: 'Unfurnished', semi: 'Semi-furnished', full: 'Fully furnished' } as const;

export default function PropertyDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { profile } = useAuth();
  const { data: p, error } = useProperty(id);
  const { data: tenancies = [] } = usePropertyTenancies(id);
  const invite = useRpc<{ p_property: string; p_contact: string }>('invite_tenant');
  const [contact, setContact] = useState('');

  if (error) return <Text style={styles.msg}>{error.message}</Text>;
  if (!p) return <ActivityIndicator style={styles.msg} />;

  const isOwner = p.landlord_id === profile?.id;
  const photos = [...(p.property_photos ?? [])].sort((a, b) => a.sort_order - b.sort_order);

  return (
    <Screen edges={['bottom']}>
      <Stack.Screen
        options={{
          title: p.title,
          headerRight: () =>
            isOwner && (
            <Button compact onPress={() => router.push(`/properties/${p.id}/edit`)}>
              Edit
            </Button>
          ),
        }}
      />
      {photos.length > 0 && (
        <ScrollView horizontal contentContainerStyle={styles.photos} showsHorizontalScrollIndicator={false}>
          {photos.map((ph) => (
            <Image key={ph.id} source={{ uri: photoUrl(ph.storage_path) }} style={styles.photo} />
          ))}
        </ScrollView>
      )}
      <View style={styles.header}>
        <Text variant="titleLarge" style={styles.flex}>
          {p.title}
        </Text>
        <StatusChip status={p.status} />
      </View>
      <Text variant="bodyMedium">
        {propertyTypeLabel(p.type)}
        {p.furnishing ? ` · ${FURNISHING[p.furnishing]}` : ''}
        {p.area ? ` · ${p.area} ${p.area_unit === 'sqft' ? 'sq ft' : 'acre'}` : ''}
      </Text>

      <List.Section>
        <List.Item
          title="Expected rent"
          description={p.expected_rent != null ? `${formatINR(p.expected_rent)} / month` : 'Not set'}
          left={(props) => <List.Icon {...props} icon="cash" />}
        />
        <List.Item
          title="Expected deposit"
          description={p.expected_deposit != null ? formatINR(p.expected_deposit) : 'Not set'}
          left={(props) => <List.Icon {...props} icon="safe" />}
        />
        <List.Item
          title="Address"
          description={[p.address, p.locality, p.city, p.state].filter(Boolean).join(', ') || 'Not set'}
          descriptionNumberOfLines={4}
          left={(props) => <List.Icon {...props} icon="map-marker-outline" />}
        />
        <List.Item
          title="Nearby search"
          description={p.listed_publicly ? 'Listed while vacant' : 'Not listed'}
          left={(props) => <List.Icon {...props} icon="magnify" />}
        />
      </List.Section>
      {p.description ? <Text variant="bodyMedium">{p.description}</Text> : null}
      {isOwner && (
        <List.Item
          title="Expenses"
          description="Repairs, tax, society fees: for net income and ITR"
          left={(props) => <List.Icon {...props} icon="receipt-text-outline" />}
          right={(props) => <List.Icon {...props} icon="chevron-right" />}
          onPress={() => router.push(`/properties/${p.id}/expenses`)}
        />
      )}
      <Divider />
      <Text variant="titleMedium">Tenancies</Text>
      {tenancies.length === 0 && <Text variant="bodyMedium">No tenant yet.</Text>}
      {tenancies.map((t) => (
        <List.Item
          key={t.id}
          title={t.tenant?.name || t.invite_contact}
          description={`${STATUS_LABEL[t.status]}${t.start_date ? ` · from ${t.start_date}` : ''}${t.end_date ? ` to ${t.end_date}` : ''}`}
          left={(props) => <List.Icon {...props} icon="account-key-outline" />}
          right={(props) => <List.Icon {...props} icon="chevron-right" />}
          onPress={() => router.push(`/properties/tenancy/${t.id}`)}
        />
      ))}
      {p.status === 'vacant' && !tenancies.some((t) => t.status !== 'closed') && (
        <>
          <Text variant="bodyMedium">
            Invite a tenant by the email or phone they will sign up with. Verified tenants skip the identity check.
          </Text>
          <TextInput
            label="Tenant email or phone"
            mode="outlined"
            value={contact}
            onChangeText={setContact}
            autoCapitalize="none"
          />
          <HelperText type="error" visible={invite.isError}>
            {invite.error?.message}
          </HelperText>
          <Button
            mode="contained"
            icon="account-plus-outline"
            loading={invite.isPending}
            disabled={invite.isPending || contact.trim().length < 5}
            onPress={() =>
              invite.mutate({ p_property: p.id, p_contact: contact.trim() }, { onSuccess: () => setContact('') })
            }
          >
            Send invite
          </Button>
        </>
      )}
      {isOwner && (
        <>
          <Divider />
          <ManagersSection propertyId={p.id} />
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  msg: { marginTop: 48, textAlign: 'center' },
  photos: { gap: 8 },
  photo: { width: 260, height: 180, borderRadius: 12 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  flex: { flex: 1 },
});
