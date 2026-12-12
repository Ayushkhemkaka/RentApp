import { Tabs } from 'expo-router';
import { useTheme } from 'react-native-paper';

import { tabIcon } from '@/components/tabIcon';

export const unstable_settings = { anchor: 'dashboard' };

export default function LandlordTabs() {
  const { colors } = useTheme();
  return (
    <Tabs screenOptions={{ tabBarActiveTintColor: colors.primary }}>
      <Tabs.Screen name="dashboard" options={{ title: 'Dashboard', tabBarIcon: tabIcon('view-dashboard-outline') }} />
      <Tabs.Screen
        name="properties"
        options={{ title: 'Properties', headerShown: false, tabBarIcon: tabIcon('home-city-outline') }}
      />
      <Tabs.Screen name="more" options={{ title: 'More', tabBarIcon: tabIcon('dots-horizontal') }} />
    </Tabs>
  );
}
