import type { Session } from '@supabase/supabase-js';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

import { supabase } from '@/lib/supabase';
import type { Profile, Role } from '@/lib/types';

type AuthState = {
  loading: boolean;
  session: Session | null;
  profile: Profile | null;
  activeRole: Role | null;
  setActiveRole: (r: Role) => void;
  refreshProfile: () => Promise<void>;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  // undefined = not loaded yet
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [chosenRole, setChosenRole] = useState<Role | null>(null);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  const userId = session?.user.id;

  const profileQuery = useQuery({
    queryKey: ['profile', userId],
    enabled: !!userId,
    queryFn: async () => {
      // roles, email and kyc_status are computed fields (derived, not stored)
      const { data, error } = await supabase
        .from('profiles')
        .select('*, roles, email, kyc_status, masked_id')
        .eq('id', userId!)
        .maybeSingle();
      if (error) throw error;
      return (data as Profile | null) ?? null;
    },
  });

  const profile = profileQuery.data ?? null;
  const roles = profile?.roles ?? [];
  // keep the chosen role while it is valid, else fall back to the first one
  const activeRole = chosenRole && roles.includes(chosenRole) ? chosenRole : (roles[0] ?? null);

  const refreshProfile = useCallback(async () => {
    await qc.invalidateQueries({ queryKey: ['profile', userId] });
  }, [qc, userId]);

  const signOut = useCallback(async () => {
    await supabase.auth.signOut();
    qc.clear();
  }, [qc]);

  const value = useMemo<AuthState>(
    () => ({
      loading: session === undefined || (!!userId && profileQuery.isPending),
      session: session ?? null,
      profile,
      activeRole,
      setActiveRole: setChosenRole,
      refreshProfile,
      signOut,
    }),
    [session, userId, profileQuery.isPending, profile, activeRole, refreshProfile, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
