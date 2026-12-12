import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { MD3LightTheme, PaperProvider } from 'react-native-paper';

import { AuthProvider, useAuth } from '@/features/auth/AuthProvider';
import { registerForPush } from '@/features/notifications/push';
import { flush } from '@/lib/offlineQueue';

SplashScreen.preventAutoHideAsync();

export const unstable_settings = { anchor: 'index' };

const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } });

const theme = {
  ...MD3LightTheme,
  colors: { ...MD3LightTheme.colors, primary: '#1F6F5C', secondaryContainer: '#D6EFE7' },
};

function RootNavigator() {
  const { loading, session, profile, activeRole } = useAuth();

  useEffect(() => {
    if (!loading) SplashScreen.hideAsync();
  }, [loading]);

  const userId = session?.user.id;
  useEffect(() => {
    if (!userId) return;
    registerForPush(userId).catch(() => {});
    const sync = () =>
      flush()
        .then((n) => {
          if (n > 0) queryClient.invalidateQueries();
        })
        .catch(() => {});
    sync();
    const sub = AppState.addEventListener('change', (s) => s === 'active' && sync());
    return () => sub.remove();
  }, [userId]);

  if (loading) return null;

  const signedIn = !!session;
  const hasRole = (profile?.roles.length ?? 0) > 0;

  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="index" />
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="(auth)" />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && !hasRole}>
        <Stack.Screen name="role" />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && activeRole === 'landlord'}>
        <Stack.Screen name="(landlord)" />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && activeRole === 'tenant'}>
        <Stack.Screen name="(tenant)" />
      </Stack.Protected>
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <QueryClientProvider client={queryClient}>
      <PaperProvider theme={theme}>
        <AuthProvider>
          <StatusBar style="dark" />
          <RootNavigator />
        </AuthProvider>
      </PaperProvider>
    </QueryClientProvider>
  );
}
