import { Tabs } from 'expo-router';
import { useTheme } from 'react-native-paper';

import { tabIcon } from '@/components/tabIcon';

export const unstable_settings = { anchor: 'rental' };

export default function TenantTabs() {
  const { colors } = useTheme();
  return (
    <Tabs screenOptions={{ tabBarActiveTintColor: colors.primary }}>
      <Tabs.Screen name="rental" options={{ title: 'Home', headerShown: false, tabBarIcon: tabIcon('home-outline') }} />
      <Tabs.Screen name="my-issues" options={{ title: 'Issues', headerShown: false, tabBarIcon: tabIcon('wrench-outline') }} />
      <Tabs.Screen name="search" options={{ title: 'Find a place', tabBarIcon: tabIcon('map-search-outline') }} />
      <Tabs.Screen name="account" options={{ title: 'Account', tabBarIcon: tabIcon('account-outline') }} />
    </Tabs>
  );
}
