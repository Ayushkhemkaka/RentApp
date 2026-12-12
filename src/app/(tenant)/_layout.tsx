import { Tabs } from 'expo-router';
import { useTheme } from 'react-native-paper';

import { tabIcon } from '@/components/tabIcon';

export const unstable_settings = { anchor: 'home' };

export default function TenantTabs() {
  const { colors } = useTheme();
  return (
    <Tabs screenOptions={{ tabBarActiveTintColor: colors.primary }}>
      <Tabs.Screen name="home" options={{ title: 'Home', tabBarIcon: tabIcon('home-outline') }} />
      <Tabs.Screen name="search" options={{ title: 'Find a place', tabBarIcon: tabIcon('map-search-outline') }} />
      <Tabs.Screen name="account" options={{ title: 'Account', tabBarIcon: tabIcon('account-outline') }} />
    </Tabs>
  );
}
