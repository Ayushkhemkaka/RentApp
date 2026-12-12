import { router } from 'expo-router';

import { useAuth } from '@/features/auth/AuthProvider';
import { useSaveProperty } from '@/features/properties/api';
import { PropertyForm } from '@/features/properties/PropertyForm';

export default function NewProperty() {
  const { profile } = useAuth();
  const save = useSaveProperty(profile!.id);

  return (
    <PropertyForm
      submitLabel="Save property"
      busy={save.isPending}
      error={save.error?.message}
      onSubmit={(input, newPhotos) =>
        save.mutate(
          { input, newPhotos, existingCount: 0 },
          { onSuccess: (id) => router.replace(`/properties/${id}`) },
        )
      }
    />
  );
}
