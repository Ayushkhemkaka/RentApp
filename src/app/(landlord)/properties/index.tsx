import { router } from 'expo-router';
import { FlatList, StyleSheet, View } from 'react-native';
import { ActivityIndicator, Card, Chip, FAB, Text } from 'react-native-paper';

import { useAuth } from '@/features/auth/AuthProvider';
import { photoUrl, useProperties } from '@/features/properties/api';
import { StatusChip } from '@/features/properties/StatusChip';
import { formatINR } from '@/lib/money';
import { propertyTypeLabel } from '@/lib/types';

export default function PropertiesList() {
  const { profile } = useAuth();
  const { data, isLoading, refetch, isRefetching, error } = useProperties(profile?.id);

  if (isLoading) return <ActivityIndicator style={styles.loader} />;

  return (
    <View style={styles.fill}>
      <FlatList
        data={data}
        keyExtractor={(p) => p.id}
        contentContainerStyle={styles.list}
        onRefresh={refetch}
        refreshing={isRefetching}
        ListEmptyComponent={
          <Text style={styles.empty}>{error ? error.message : 'No properties yet. Tap + to add one.'}</Text>
        }
        renderItem={({ item }) => {
          const cover = [...(item.property_photos ?? [])].sort((a, b) => a.sort_order - b.sort_order)[0];
          return (
            <Card mode="outlined" onPress={() => router.push(`/properties/${item.id}`)}>
              {cover && <Card.Cover source={{ uri: photoUrl(cover.storage_path) }} style={styles.cover} />}
              <Card.Title
                title={item.title}
                subtitle={[propertyTypeLabel(item.type), item.locality, item.city].filter(Boolean).join(' · ')}
                right={() => <StatusChip status={item.status} />}
                rightStyle={styles.right}
              />
              {item.expected_rent != null && (
                <Card.Content>
                  <Chip compact icon="cash" style={styles.rent}>
                    {formatINR(item.expected_rent)}/month
                  </Chip>
                </Card.Content>
              )}
            </Card>
          );
        }}
      />
      <FAB icon="plus" label="Add" style={styles.fab} onPress={() => router.push('/properties/new')} />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  loader: { marginTop: 48 },
  list: { padding: 16, gap: 12, paddingBottom: 96 },
  empty: { textAlign: 'center', marginTop: 48, opacity: 0.7 },
  cover: { height: 140 },
  right: { marginRight: 12 },
  rent: { alignSelf: 'flex-start', marginBottom: 8 },
  fab: { position: 'absolute', right: 16, bottom: 16 },
});
