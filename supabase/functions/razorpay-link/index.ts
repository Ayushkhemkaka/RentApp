// Creates a Razorpay Payment Link for the tenant's outstanding balance (or a chosen amount).
// Secrets: RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET. The webhook (razorpay-webhook) confirms the payment.
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, content-type, apikey, x-client-info',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  const keyId = Deno.env.get('RAZORPAY_KEY_ID');
  const secret = Deno.env.get('RAZORPAY_KEY_SECRET');
  if (!keyId || !secret) return Response.json({ error: 'Online payments are not set up yet' }, { status: 501, headers: cors });

  // Act as the caller so RLS decides whether they may see this tenancy.
  const user = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
  });
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

  const { tenancy_id, amount } = await req.json();
  const { data: auth } = await user.auth.getUser();
  const { data: t } = await user
    .from('tenancies')
    .select('id, tenant_id, status, properties(title)')
    .eq('id', tenancy_id)
    .single();
  if (!auth.user || !t || t.tenant_id !== auth.user.id) return Response.json({ error: 'not allowed' }, { status: 403, headers: cors });
  if (!Number.isInteger(amount) || amount < 100) return Response.json({ error: 'invalid amount' }, { status: 400, headers: cors });

  const { data: payment, error } = await admin
    .from('payments')
    .insert({ tenancy_id, amount, method: 'razorpay', status: 'pending' })
    .select('id')
    .single();
  if (error) return Response.json({ error: error.message }, { status: 500, headers: cors });

  const res = await fetch('https://api.razorpay.com/v1/payment_links', {
    method: 'POST',
    headers: { Authorization: `Basic ${btoa(`${keyId}:${secret}`)}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      amount,
      currency: 'INR',
      description: `Rent - ${(t as any).properties?.title ?? 'property'}`,
      reference_id: payment.id,
      notes: { payment_id: payment.id, tenancy_id },
      callback_url: 'renttracker://rental',
      callback_method: 'get',
    }),
  });
  const link = await res.json();
  if (!res.ok) {
    await admin.from('payments').update({ status: 'rejected', note: 'Could not create payment link' }).eq('id', payment.id);
    return Response.json({ error: link?.error?.description ?? 'Razorpay error' }, { status: 502, headers: cors });
  }
  await admin.from('payments').update({ razorpay_link_id: link.id }).eq('id', payment.id);
  return Response.json({ url: link.short_url, payment_id: payment.id }, { headers: cors });
});
