import { Redirect } from 'expo-router';

import { useAuth } from '@/features/auth/AuthProvider';

/** Entry point: send each user to the right area. */
export default function Index() {
  const { session, profile, activeRole } = useAuth();
  if (!session) return <Redirect href="/login" />;
  if (!profile?.roles.length) return <Redirect href="/role" />;
  return <Redirect href={activeRole === 'tenant' ? '/rental' : '/dashboard'} />;
}
