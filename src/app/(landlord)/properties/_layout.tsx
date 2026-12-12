import { Stack } from 'expo-router';

export const unstable_settings = { anchor: 'index' };

export default function PropertiesStack() {
  return (
    <Stack>
      <Stack.Screen name="index" options={{ title: 'Properties' }} />
      <Stack.Screen name="new" options={{ title: 'Add property', presentation: 'modal' }} />
      <Stack.Screen name="[id]/index" options={{ title: 'Property' }} />
      <Stack.Screen name="[id]/edit" options={{ title: 'Edit property' }} />
    </Stack>
  );
}
