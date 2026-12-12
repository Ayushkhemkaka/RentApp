import { Stack } from 'expo-router';

export const unstable_settings = { anchor: 'index' };

export default function IssuesStack() {
  return (
    <Stack>
      <Stack.Screen name="index" options={{ title: 'Issues' }} />
      <Stack.Screen name="[id]" options={{ title: 'Issue' }} />
    </Stack>
  );
}
