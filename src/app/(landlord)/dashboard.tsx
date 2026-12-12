import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { Button, Card, Text } from 'react-native-paper';

import { Screen } from '@/components/Screen';
import { useAuth } from '@/features/auth/AuthProvider';
import { useProperties } from '@/features/properties/api';
import { formatINR } from '@/lib/money';

export default function Dashboard() {
  const { profile } = useAuth();
  const { data: properties = [] } = useProperties(profile?.id);

  const occupied = properties.filter((p) => p.status !== 'vacant').length;
  const occupancy = properties.length ? Math.round((occupied / properties.length) * 100) : 0;
  const expected = properties
    .filter((p) => p.status !== 'vacant')
    .reduce((s, p) => s + (p.expected_rent ?? 0), 0);

  return (
    <Screen edges={[]}>
      <Text variant="titleLarge">Namaste{profile?.name ? `, ${profile.name.split(' ')[0]}` : ''}</Text>
      <View style={styles.row}>
        <Stat label="Properties" value={String(properties.length)} />
        <Stat label="Occupancy" value={`${occupancy}%`} />
      </View>
      <View style={styles.row}>
        <Stat label="Vacant" value={String(properties.length - occupied)} />
        <Stat label="Monthly rent (occupied)" value={formatINR(expected)} />
      </View>
      {properties.length === 0 && (
        <Card mode="outlined">
          <Card.Content style={styles.empty}>
            <Text variant="titleMedium">Add your first property</Text>
            <Text variant="bodyMedium">Flats, shops, godowns, parking, land — anything you rent out.</Text>
          </Card.Content>
          <Card.Actions>
            <Button mode="contained" onPress={() => router.push('/properties/new')}>
              Add property
            </Button>
          </Card.Actions>
        </Card>
      )}
    </Screen>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <Card mode="contained" style={styles.stat}>
      <Card.Content>
        <Text variant="labelMedium">{label}</Text>
        <Text variant="headlineSmall" style={styles.value}>
          {value}
        </Text>
      </Card.Content>
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 12 },
  stat: { flex: 1 },
  value: { fontWeight: '700', marginTop: 4 },
  empty: { gap: 4 },
});
