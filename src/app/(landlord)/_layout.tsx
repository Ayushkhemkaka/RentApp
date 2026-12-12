import { Tabs } from 'expo-router';
import { useTheme } from 'react-native-paper';

import { tabIcon } from '@/components/tabIcon';
import { useAuth } from '@/features/auth/AuthProvider';
import { useMyTenancies } from '@/features/tenancies/api';

export const unstable_settings = { anchor: 'dashboard' };

export default function LandlordTabs() {
  const { colors } = useTheme();
  const { profile } = useAuth();
  const { data = [] } = useMyTenancies('landlord', profile?.id);
  const pending =
    data.reduce((n, t) => n + t.payments.filter((p) => p.status === 'pending').length, 0) +
    data.filter((t) => t.status === 'kyc_pending').length;

  return (
    <Tabs screenOptions={{ tabBarActiveTintColor: colors.primary }}>
      <Tabs.Screen name="dashboard" options={{ title: 'Dashboard', tabBarIcon: tabIcon('view-dashboard-outline') }} />
      <Tabs.Screen
        name="properties"
        options={{ title: 'Properties', headerShown: false, tabBarIcon: tabIcon('home-city-outline') }}
      />
      <Tabs.Screen
        name="approvals"
        options={{
          title: 'Approvals',
          tabBarIcon: tabIcon('check-decagram-outline'),
          tabBarBadge: pending > 0 ? pending : undefined,
        }}
      />
      <Tabs.Screen name="issues" options={{ title: 'Issues', headerShown: false, tabBarIcon: tabIcon('wrench-outline') }} />
      <Tabs.Screen name="more" options={{ title: 'More', tabBarIcon: tabIcon('dots-horizontal') }} />
    </Tabs>
  );
}
