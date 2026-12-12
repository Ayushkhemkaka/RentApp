import { router, useLocalSearchParams } from 'expo-router';
import { StyleSheet } from 'react-native';
import { ActivityIndicator } from 'react-native-paper';

import { useAuth } from '@/features/auth/AuthProvider';
import { useDeletePhoto, useProperty, useSaveProperty } from '@/features/properties/api';
import { PropertyForm } from '@/features/properties/PropertyForm';

export default function EditProperty() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { profile } = useAuth();
  const { data } = useProperty(id);
  const save = useSaveProperty(profile!.id);
  const deletePhoto = useDeletePhoto();

  if (!data) return <ActivityIndicator style={styles.loader} />;

  return (
    <PropertyForm
      initial={data}
      initialCoords={data.lat != null && data.lng != null ? { lat: data.lat, lng: data.lng } : null}
      submitLabel="Save changes"
      busy={save.isPending}
      error={save.error?.message ?? deletePhoto.error?.message}
      onDeletePhoto={(p) => deletePhoto.mutate({ ...p, propertyId: id })}
      onSubmit={(input, newPhotos) =>
        save.mutate(
          { id, input, newPhotos, existingCount: data.property_photos?.length ?? 0 },
          { onSuccess: () => router.back() },
        )
      }
    />
  );
}

const styles = StyleSheet.create({ loader: { marginTop: 48 } });
