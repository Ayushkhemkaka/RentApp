import { Stack } from 'expo-router';

export const unstable_settings = { anchor: 'index' };

export default function MyIssuesStack() {
  return (
    <Stack>
      <Stack.Screen name="index" options={{ title: 'Issues' }} />
      <Stack.Screen name="new" options={{ title: 'Raise an issue', presentation: 'modal' }} />
      <Stack.Screen name="[id]" options={{ title: 'Issue' }} />
    </Stack>
  );
}
