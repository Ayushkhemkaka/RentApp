import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { randomUUID } from 'expo-crypto';

import { supabase } from '@/lib/supabase';

export type TenancyStatus =
  | 'invited'
  | 'kyc_pending'
  | 'terms_draft'
  | 'awaiting_acceptance'
  | 'active'
  | 'notice_given'
  | 'settlement'
  | 'closed';

export const STATUS_LABEL: Record<TenancyStatus, string> = {
  invited: 'Invite sent',
  kyc_pending: 'Identity check',
  terms_draft: 'Terms being drafted',
  awaiting_acceptance: 'Waiting for tenant to accept',
  active: 'Active',
  notice_given: 'Notice given',
  settlement: 'Settlement',
  closed: 'Closed',
};

export type Terms = {
  id: string;
  version: number;
  start_date: string | null;
  monthly_rent: number;
  due_day: number;
  security_deposit: number;
  maintenance: number;
  electricity_rule: { kind: 'actual' | 'fixed' | 'per_unit'; amount?: number };
  water_rule: { kind: 'actual' | 'fixed' | 'included'; amount?: number };
  late_fee: number;
  notice_period_days: number;
  lock_in_months: number;
  escalation_pct: number;
  custom_clauses: string[];
  accepted_by_tenant_at: string | null;
  change_request: string | null;
};

export type ChargeRow = {
  id: string;
  type: string;
  amount: number;
  due_date: string;
  period: string | null;
  description: string;
};

export type PaymentRow = {
  id: string;
  amount: number;
  method: 'razorpay' | 'upi' | 'cash' | 'bank';
  paid_on: string;
  reference: string | null;
  screenshot_path: string | null;
  status: 'pending' | 'confirmed' | 'rejected';
  note: string | null;
  created_at: string;
};

export type Party = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  upi_vpa: string | null;
  kyc_status: string;
  masked_id: string | null;
};

export type Tenancy = {
  id: string;
  property_id: string;
  tenant_id: string | null;
  invite_contact: string;
  status: TenancyStatus;
  start_date: string | null;
  end_date: string | null;
  terms_version: number;
  properties: {
    id: string;
    title: string;
    address: string;
    locality: string;
    city: string;
    state: string;
    type: string;
    category: string;
    area: number | null;
    area_unit: string;
    landlord_id: string;
    landlord: Party | null;
  };
  tenant: Party | null;
  tenancy_terms: Terms[];
  charges: ChargeRow[];
  payments: PaymentRow[];
  move_out_notices: { given_on: string; intended_vacate_date: string; notice_short_by_days: number; reason: string | null } | null;
  settlements: {
    deposit_held: number;
    unpaid_dues: number;
    damages: number;
    damages_note: string | null;
    notice_shortfall: number;
    refund: number;
    landlord_confirmed_at: string | null;
    tenant_confirmed_at: string | null;
  } | null;
};

const PARTY = 'id, name, phone, email, upi_vpa, kyc_status, masked_id';
// Computed fields (terms_version, electricity_rule, notice_short_by_days, refund, ...) are derived
// in the database and must be named explicitly; `*` returns stored columns only.
const TENANCY_SELECT = `*, terms_version,
  properties(id, title, address, locality, city, state, type, category, area, area_unit, landlord_id,
    landlord:profiles!properties_landlord_id_fkey(${PARTY})),
  tenant:profiles!tenancies_tenant_id_fkey(${PARTY}),
  tenancy_terms(*, electricity_rule, water_rule, custom_clauses), charges(*), payments(*),
  move_out_notices(*, notice_short_by_days), settlements(*, notice_shortfall, refund)`;

export function currentTerms(t: Tenancy): Terms | undefined {
  return t.tenancy_terms.find((x) => x.version === t.terms_version);
}

export function useTenancy(id: string | undefined) {
  return useQuery({
    queryKey: ['tenancy', id],
    enabled: !!id,
    queryFn: async () => {
      const { data, error } = await supabase.from('tenancies').select(TENANCY_SELECT).eq('id', id!).single();
      if (error) throw error;
      return data as unknown as Tenancy;
    },
  });
}

export function usePropertyTenancies(propertyId: string | undefined) {
  return useQuery({
    queryKey: ['property-tenancies', propertyId],
    enabled: !!propertyId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('tenancies')
        .select('id, status, invite_contact, start_date, end_date, tenant:profiles!tenancies_tenant_id_fkey(name)')
        .eq('property_id', propertyId!)
        .order('created_at', { ascending: false });
      if (error) throw error;
      return data as unknown as {
        id: string;
        status: TenancyStatus;
        invite_contact: string;
        start_date: string | null;
        end_date: string | null;
        tenant: { name: string } | null;
      }[];
    },
  });
}

/** Every tenancy the user is a party to, with ledger rows, for dashboards and analytics. */
export function useMyTenancies(role: 'landlord' | 'tenant', userId: string | undefined) {
  return useQuery({
    queryKey: ['my-tenancies', role, userId],
    enabled: !!userId,
    queryFn: async () => {
      // !inner makes the embedded landlord filter drop non-matching tenancies
      const select = role === 'landlord' ? TENANCY_SELECT.replace('properties(', 'properties!inner(') : TENANCY_SELECT;
      let q = supabase.from('tenancies').select(select).order('created_at', { ascending: false });
      q = role === 'tenant' ? q.eq('tenant_id', userId!) : q.eq('properties.landlord_id', userId!);
      const { data, error } = await q;
      if (error) throw error;
      return data as unknown as Tenancy[];
    },
  });
}

export function useMyInvites(userId: string | undefined) {
  return useQuery({
    queryKey: ['invites', userId],
    enabled: !!userId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('tenancies')
        .select('id, invite_contact, properties(title, locality, city)')
        .is('tenant_id', null)
        .eq('status', 'invited');
      if (error) throw error;
      return data as unknown as { id: string; properties: { title: string; locality: string; city: string } | null }[];
    },
  });
}

/** Wrap an RPC call as a mutation that refreshes tenancy data afterwards. */
export function useRpc<A extends Record<string, unknown>, R = unknown>(fn: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: A) => {
      const { data, error } = await supabase.rpc(fn, args);
      if (error) throw error;
      return data as R;
    },
    onSuccess: () => {
      for (const key of ['tenancy', 'property-tenancies', 'my-tenancies', 'invites', 'property', 'properties', 'approvals', 'profile', 'issues', 'issue']) {
        qc.invalidateQueries({ queryKey: [key] });
      }
    },
  });
}

/** Upload a local file to a private bucket; returns the storage path. */
export async function uploadPrivate(bucket: string, folder: string, uri: string): Promise<string> {
  const ext = uri.split('.').pop()?.split('?')[0]?.toLowerCase() || 'jpg';
  const path = `${folder}/${randomUUID()}.${ext}`;
  const body = await (await fetch(uri)).arrayBuffer();
  const types: Record<string, string> = { png: 'image/png', pdf: 'application/pdf', webp: 'image/webp', heic: 'image/heic' };
  const { error } = await supabase.storage.from(bucket).upload(path, body, { contentType: types[ext] ?? 'image/jpeg' });
  if (error) throw error;
  return path;
}

export async function signedUrl(bucket: string, path: string): Promise<string | null> {
  const { data } = await supabase.storage.from(bucket).createSignedUrl(path, 600);
  return data?.signedUrl ?? null;
}
