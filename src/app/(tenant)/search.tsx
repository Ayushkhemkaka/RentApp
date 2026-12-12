import { useMutation } from '@tanstack/react-query';
import * as Location from 'expo-location';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button, Card, HelperText, SegmentedButtons, Text, TextInput } from 'react-native-paper';

import { Screen } from '@/components/Screen';
import { formatINR, rupeesToPaise } from '@/lib/money';
import { supabase } from '@/lib/supabase';
import { propertyTypeLabel } from '@/lib/types';

type Result = {
  id: string;
  title: string;
  type: string;
  locality: string;
  city: string;
  expected_rent: number | null;
  distance_km: number;
};

export default function Search() {
  const [radius, setRadius] = useState('5');
  const [maxRent, setMaxRent] = useState('');
  const [error, setError] = useState<string | null>(null);

  const search = useMutation({
    mutationFn: async () => {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') throw new Error('Allow location access to search nearby.');
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      const { data, error: e } = await supabase.rpc('nearby_properties', {
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        radius_km: Number(radius),
        max_rent: maxRent ? rupeesToPaise(maxRent) : null,
      });
      if (e) throw e;
      return data as Result[];
    },
    onError: (e) => setError(e.message),
    onMutate: () => setError(null),
  });

  return (
    <Screen edges={[]}>
      <Text variant="titleMedium">Vacant places near you</Text>
      <SegmentedButtons
        value={radius}
        onValueChange={setRadius}
        buttons={['2', '5', '10', '25'].map((r) => ({ value: r, label: `${r} km` }))}
      />
      <TextInput
        label="Max rent ₹/month (optional)"
        mode="outlined"
        value={maxRent}
        onChangeText={setMaxRent}
        keyboardType="decimal-pad"
      />
      <Button mode="contained" icon="crosshairs-gps" onPress={() => search.mutate()} loading={search.isPending}>
        Search around me
      </Button>
      <HelperText type="error" visible={!!error}>
        {error}
      </HelperText>
      {search.data?.length === 0 && <Text style={styles.empty}>Nothing listed nearby yet.</Text>}
      {search.data?.map((r) => (
        <Card key={r.id} mode="outlined">
          <Card.Title
            title={r.title}
            subtitle={`${propertyTypeLabel(r.type)} · ${[r.locality, r.city].filter(Boolean).join(', ')}`}
          />
          <Card.Content>
            <View style={styles.row}>
              <Text variant="titleSmall">{r.expected_rent != null ? `${formatINR(r.expected_rent)}/mo` : '—'}</Text>
              <Text variant="bodySmall">{r.distance_km.toFixed(1)} km away</Text>
            </View>
          </Card.Content>
        </Card>
      ))}
    </Screen>
  );
}

const styles = StyleSheet.create({
  empty: { textAlign: 'center', opacity: 0.7, marginTop: 16 },
  row: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8 },
});
