import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Alert, Image, ScrollView, StyleSheet, View } from 'react-native';
import { ActivityIndicator, Button, Divider, List, Text } from 'react-native-paper';

import { Screen } from '@/components/Screen';
import { photoUrl, useProperty } from '@/features/properties/api';
import { StatusChip } from '@/features/properties/StatusChip';
import { formatINR } from '@/lib/money';
import { propertyTypeLabel } from '@/lib/types';

const FURNISHING = { unfurnished: 'Unfurnished', semi: 'Semi-furnished', full: 'Fully furnished' } as const;

export default function PropertyDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data: p, error } = useProperty(id);

  if (error) return <Text style={styles.msg}>{error.message}</Text>;
  if (!p) return <ActivityIndicator style={styles.msg} />;

  const photos = [...(p.property_photos ?? [])].sort((a, b) => a.sort_order - b.sort_order);

  return (
    <Screen edges={['bottom']}>
      <Stack.Screen
        options={{
          title: p.title,
          headerRight: () => (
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
      <Divider />
      {p.status === 'vacant' && (
        <Button
          mode="contained"
          icon="account-plus-outline"
          onPress={() => Alert.alert('Coming next', 'Tenant invites and KYC are the next build step.')}
        >
          Invite a tenant
        </Button>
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
