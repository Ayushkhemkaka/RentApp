import { Stack } from 'expo-router';

export const unstable_settings = { anchor: 'index' };

export default function RentalStack() {
  return (
    <Stack>
      <Stack.Screen name="index" options={{ title: 'Home' }} />
      <Stack.Screen name="kyc" options={{ title: 'Verify your identity' }} />
      <Stack.Screen name="[id]/index" options={{ title: 'My rental' }} />
      <Stack.Screen name="[id]/pay" options={{ title: 'Pay', presentation: 'modal' }} />
      <Stack.Screen name="[id]/notice" options={{ title: 'Give notice' }} />
    </Stack>
  );
}
