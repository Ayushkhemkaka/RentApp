import { Stack } from 'expo-router';

export const unstable_settings = { anchor: 'index' };

export default function PropertiesStack() {
  return (
    <Stack>
      <Stack.Screen name="index" options={{ title: 'Properties' }} />
      <Stack.Screen name="new" options={{ title: 'Add property', presentation: 'modal' }} />
      <Stack.Screen name="[id]/index" options={{ title: 'Property' }} />
      <Stack.Screen name="[id]/edit" options={{ title: 'Edit property' }} />
      <Stack.Screen name="tenancy/[id]/index" options={{ title: 'Tenancy' }} />
      <Stack.Screen name="tenancy/[id]/terms" options={{ title: 'Rental terms' }} />
      <Stack.Screen name="tenancy/[id]/charge" options={{ title: 'Add entry', presentation: 'modal' }} />
      <Stack.Screen name="tenancy/[id]/settlement" options={{ title: 'Move-out settlement' }} />
      <Stack.Screen name="tenancy/[id]/agreement" options={{ title: 'Rent agreement' }} />
      <Stack.Screen name="tenancy/[id]/inspection" options={{ title: 'Inspection' }} />
      <Stack.Screen name="tenancy/[id]/documents" options={{ title: 'Documents' }} />
      <Stack.Screen name="tenancy/[id]/chat" options={{ title: 'Chat' }} />
      <Stack.Screen name="[id]/expenses" options={{ title: 'Expenses' }} />
      <Stack.Screen name="vendors" options={{ title: 'Vendors' }} />
    </Stack>
  );
}
