import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
import { useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Button, Chip, HelperText, IconButton, SegmentedButtons, Switch, Text, TextInput } from 'react-native-paper';

import { Screen } from '@/components/Screen';
import { paiseToRupeesInput, rupeesToPaise } from '@/lib/money';
import { PROPERTY_TYPES, type Property, type PropertyCategory, type PropertyType } from '@/lib/types';

import { photoUrl, type PropertyInput } from './api';

type Props = {
  initial?: Property;
  initialCoords?: { lat: number; lng: number } | null;
  submitLabel: string;
  busy: boolean;
  error?: string | null;
  onSubmit: (input: PropertyInput, newPhotos: string[]) => void;
  onDeletePhoto?: (photo: { id: string; storage_path: string }) => void;
};

const MAX_PHOTOS = 10;

export function PropertyForm({ initial, initialCoords, submitLabel, busy, error, onSubmit, onDeletePhoto }: Props) {
  const [title, setTitle] = useState(initial?.title ?? '');
  const [category, setCategory] = useState<PropertyCategory>(initial?.category ?? 'residential');
  const [type, setType] = useState<PropertyType>(initial?.type ?? '2bhk');
  const [address, setAddress] = useState(initial?.address ?? '');
  const [locality, setLocality] = useState(initial?.locality ?? '');
  const [city, setCity] = useState(initial?.city ?? '');
  const [state, setState] = useState(initial?.state ?? '');
  const [area, setArea] = useState(initial?.area != null ? String(initial.area) : '');
  const [areaUnit, setAreaUnit] = useState<'sqft' | 'acre'>(initial?.area_unit ?? 'sqft');
  const [furnishing, setFurnishing] = useState<Property['furnishing']>(initial?.furnishing ?? null);
  const [description, setDescription] = useState(initial?.description ?? '');
  const [rent, setRent] = useState(initial?.expected_rent != null ? paiseToRupeesInput(initial.expected_rent) : '');
  const [deposit, setDeposit] = useState(
    initial?.expected_deposit != null ? paiseToRupeesInput(initial.expected_deposit) : '',
  );
  const [listed, setListed] = useState(initial?.listed_publicly ?? false);
  const [coords, setCoords] = useState(initialCoords ?? null);
  const [newPhotos, setNewPhotos] = useState<string[]>([]);
  const [localError, setLocalError] = useState<string | null>(null);

  const existing = [...(initial?.property_photos ?? [])].sort((a, b) => a.sort_order - b.sort_order);
  const photoCount = existing.length + newPhotos.length;

  function changeCategory(c: PropertyCategory) {
    setCategory(c);
    setType(PROPERTY_TYPES[c][0][0]);
    if (c === 'agricultural') setAreaUnit('acre');
  }

  async function pickPhotos() {
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: true,
      selectionLimit: MAX_PHOTOS - photoCount,
      quality: 0.7,
    });
    if (!res.canceled) setNewPhotos((p) => [...p, ...res.assets.map((a) => a.uri)].slice(0, MAX_PHOTOS));
  }

  async function useCurrentLocation() {
    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status !== 'granted') {
      setLocalError('Location permission is needed to pin the property.');
      return;
    }
    const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
    setCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
    const [place] = await Location.reverseGeocodeAsync(pos.coords).catch(() => []);
    if (place) {
      if (!locality) setLocality(place.district ?? place.subregion ?? '');
      if (!city) setCity(place.city ?? '');
      if (!state) setState(place.region ?? '');
    }
  }

  function submit() {
    setLocalError(null);
    const rentP = rent ? rupeesToPaise(rent) : null;
    const depP = deposit ? rupeesToPaise(deposit) : null;
    if ((rent && rentP == null) || (deposit && depP == null)) {
      setLocalError('Enter amounts in rupees, e.g. 15000 or 15,000.50');
      return;
    }
    const areaN = area ? Number(area) : null;
    if (area && (!Number.isFinite(areaN) || areaN! <= 0)) {
      setLocalError('Area must be a positive number.');
      return;
    }
    if (listed && !coords) {
      setLocalError('Pin the location before listing publicly.');
      return;
    }
    onSubmit(
      {
        title: title.trim(),
        category,
        type,
        address: address.trim(),
        locality: locality.trim(),
        city: city.trim(),
        state: state.trim(),
        area: areaN,
        area_unit: areaUnit,
        furnishing: category === 'residential' ? furnishing : null,
        description: description.trim(),
        expected_rent: rentP,
        expected_deposit: depP,
        listed_publicly: listed,
        coords,
      },
      newPhotos,
    );
  }

  return (
    <Screen
      edges={['bottom']}
      footer={
        <Button mode="contained" onPress={submit} loading={busy} disabled={busy || !title.trim()}>
          {submitLabel}
        </Button>
      }
    >
      <TextInput label="Name (e.g. Flat 302, Shop 4)" mode="outlined" value={title} onChangeText={setTitle} />

      <Text variant="titleSmall">Category</Text>
      <SegmentedButtons
        value={category}
        onValueChange={(v) => changeCategory(v as PropertyCategory)}
        buttons={[
          { value: 'residential', label: 'Residential' },
          { value: 'commercial', label: 'Commercial' },
          { value: 'agricultural', label: 'Land' },
        ]}
      />
      <Text variant="titleSmall">Type</Text>
      <View style={styles.chips}>
        {PROPERTY_TYPES[category].map(([value, label]) => (
          <Chip key={value} selected={type === value} showSelectedOverlay onPress={() => setType(value)}>
            {label}
          </Chip>
        ))}
      </View>

      {category === 'residential' && (
        <>
          <Text variant="titleSmall">Furnishing</Text>
          <SegmentedButtons
            value={furnishing ?? ''}
            onValueChange={(v) => setFurnishing(v as Property['furnishing'])}
            buttons={[
              { value: 'unfurnished', label: 'None' },
              { value: 'semi', label: 'Semi' },
              { value: 'full', label: 'Full' },
            ]}
          />
        </>
      )}

      <View style={styles.row}>
        <TextInput
          label="Area"
          mode="outlined"
          value={area}
          onChangeText={setArea}
          keyboardType="decimal-pad"
          style={styles.flex}
        />
        <SegmentedButtons
          value={areaUnit}
          onValueChange={(v) => setAreaUnit(v as 'sqft' | 'acre')}
          style={styles.flex}
          buttons={[
            { value: 'sqft', label: 'sq ft' },
            { value: 'acre', label: 'acre' },
          ]}
        />
      </View>

      <View style={styles.row}>
        <TextInput
          label="Expected rent ₹/month"
          mode="outlined"
          value={rent}
          onChangeText={setRent}
          keyboardType="decimal-pad"
          style={styles.flex}
        />
        <TextInput
          label="Deposit ₹"
          mode="outlined"
          value={deposit}
          onChangeText={setDeposit}
          keyboardType="decimal-pad"
          style={styles.flex}
        />
      </View>

      <Text variant="titleSmall">Location</Text>
      <Button icon="crosshairs-gps" mode="outlined" onPress={useCurrentLocation}>
        {coords ? `Pinned (${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)}) — update` : 'Pin current location'}
      </Button>
      <TextInput label="Address" mode="outlined" value={address} onChangeText={setAddress} multiline />
      <View style={styles.row}>
        <TextInput label="Locality" mode="outlined" value={locality} onChangeText={setLocality} style={styles.flex} />
        <TextInput label="City" mode="outlined" value={city} onChangeText={setCity} style={styles.flex} />
      </View>
      <TextInput label="State" mode="outlined" value={state} onChangeText={setState} />

      <TextInput
        label="Description"
        mode="outlined"
        value={description}
        onChangeText={setDescription}
        multiline
        numberOfLines={3}
      />

      <Text variant="titleSmall">
        Photos ({photoCount}/{MAX_PHOTOS})
      </Text>
      <ScrollView horizontal contentContainerStyle={styles.photos}>
        {existing.map((p) => (
          <View key={p.id}>
            <Image source={{ uri: photoUrl(p.storage_path) }} style={styles.photo} />
            {onDeletePhoto && (
              <IconButton
                icon="close"
                size={16}
                mode="contained"
                style={styles.remove}
                onPress={() => onDeletePhoto(p)}
                accessibilityLabel="Remove photo"
              />
            )}
          </View>
        ))}
        {newPhotos.map((uri) => (
          <View key={uri}>
            <Image source={{ uri }} style={styles.photo} />
            <IconButton
              icon="close"
              size={16}
              mode="contained"
              style={styles.remove}
              onPress={() => setNewPhotos((ps) => ps.filter((x) => x !== uri))}
              accessibilityLabel="Remove photo"
            />
          </View>
        ))}
        {photoCount < MAX_PHOTOS && (
          <Pressable onPress={pickPhotos} style={[styles.photo, styles.add]} accessibilityLabel="Add photos">
            <Text variant="headlineMedium">+</Text>
          </Pressable>
        )}
      </ScrollView>

      <View style={[styles.row, styles.center]}>
        <View style={styles.flex}>
          <Text variant="titleSmall">Show in nearby search when vacant</Text>
          <Text variant="bodySmall">Only locality and city are shown, never the full address.</Text>
        </View>
        <Switch value={listed} onValueChange={setListed} />
      </View>

      <HelperText type="error" visible={!!(localError || error)}>
        {localError || error}
      </HelperText>
    </Screen>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  row: { flexDirection: 'row', gap: 12 },
  center: { alignItems: 'center' },
  flex: { flex: 1 },
  photos: { gap: 8 },
  photo: { width: 96, height: 96, borderRadius: 8 },
  add: { borderWidth: 1, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center' },
  remove: { position: 'absolute', top: -6, right: -6, margin: 0 },
});
