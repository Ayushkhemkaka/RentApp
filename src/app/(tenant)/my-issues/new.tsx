import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Image, ScrollView, StyleSheet, View } from 'react-native';
import { Button, Chip, HelperText, SegmentedButtons, Text, TextInput } from 'react-native-paper';

import { Screen } from '@/components/Screen';
import { useAuth } from '@/features/auth/AuthProvider';
import { ISSUE_CATEGORIES, useRaiseIssue } from '@/features/issues/api';
import { useMyTenancies } from '@/features/tenancies/api';
import { pickImage } from '@/features/tenancies/components';

export default function NewIssue() {
  const params = useLocalSearchParams<{ tenancy?: string }>();
  const { profile } = useAuth();
  const { data: tenancies = [] } = useMyTenancies('tenant', profile?.id);
  const live = tenancies.filter((t) => ['active', 'notice_given', 'settlement'].includes(t.status));
  const raise = useRaiseIssue(profile!.id);

  const [tenancyId, setTenancyId] = useState<string | undefined>(params.tenancy);
  const [category, setCategory] = useState('plumbing');
  const [priority, setPriority] = useState('normal');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [photos, setPhotos] = useState<string[]>([]);
  const chosen = tenancyId ?? (live.length === 1 ? live[0].id : undefined);

  if (live.length === 0) {
    return (
      <Screen edges={['bottom']}>
        <Text>You can raise issues once you have an active rental.</Text>
      </Screen>
    );
  }

  return (
    <Screen
      edges={['bottom']}
      footer={
        <Button
          mode="contained"
          loading={raise.isPending}
          disabled={raise.isPending || !chosen || !title.trim()}
          onPress={() =>
            raise.mutate(
              { tenancyId: chosen!, category, priority, title: title.trim(), description: description.trim(), photos },
              { onSuccess: (id) => router.replace(`/my-issues/${id}`) },
            )
          }
        >
          Send to landlord
        </Button>
      }
    >
      {live.length > 1 && (
        <View style={styles.chips}>
          {live.map((t) => (
            <Chip key={t.id} selected={chosen === t.id} showSelectedOverlay onPress={() => setTenancyId(t.id)}>
              {t.properties.title}
            </Chip>
          ))}
        </View>
      )}
      <Text variant="titleSmall">What kind of problem?</Text>
      <View style={styles.chips}>
        {ISSUE_CATEGORIES.map(([v, label]) => (
          <Chip key={v} selected={category === v} showSelectedOverlay onPress={() => setCategory(v)}>
            {label}
          </Chip>
        ))}
      </View>
      <SegmentedButtons
        value={priority}
        onValueChange={setPriority}
        buttons={[
          { value: 'low', label: 'Can wait' },
          { value: 'normal', label: 'Normal' },
          { value: 'urgent', label: 'Urgent' },
        ]}
      />
      <TextInput label="Short title, e.g. Kitchen tap leaking" mode="outlined" value={title} onChangeText={setTitle} />
      <TextInput label="Details" mode="outlined" value={description} onChangeText={setDescription} multiline numberOfLines={4} />
      <Button mode="outlined" icon="camera-plus-outline" onPress={async () => {
        const uri = await pickImage();
        if (uri) setPhotos((p) => [...p, uri]);
      }}>
        Add photo
      </Button>
      {photos.length > 0 && (
        <ScrollView horizontal contentContainerStyle={styles.photos}>
          {photos.map((p) => (
            <Image key={p} source={{ uri: p }} style={styles.photo} />
          ))}
        </ScrollView>
      )}
      <HelperText type="error" visible={raise.isError}>
        {raise.error?.message}
      </HelperText>
    </Screen>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  photos: { gap: 8 },
  photo: { width: 88, height: 88, borderRadius: 8 },
});
