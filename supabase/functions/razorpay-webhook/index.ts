// Razorpay webhook: verifies the HMAC signature, then confirms the matching payment.
// Secret: RAZORPAY_WEBHOOK_SECRET. Subscribe to the payment_link.paid event. Deploy with --no-verify-jwt.
import { createClient } from 'npm:@supabase/supabase-js@2';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

async function hmacHex(secret: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req) => {
  const body = await req.text();
  const expected = await hmacHex(Deno.env.get('RAZORPAY_WEBHOOK_SECRET')!, body);
  if (!safeEqual(expected, req.headers.get('x-razorpay-signature') ?? '')) return new Response('bad signature', { status: 401 });

  const event = JSON.parse(body);
  if (event.event !== 'payment_link.paid') return new Response('ignored');

  const link = event.payload.payment_link.entity;
  const pay = event.payload.payment.entity;
  const paymentId = link.notes?.payment_id ?? link.reference_id;

  const { data: row } = await admin.from('payments').select('id, amount, status').eq('id', paymentId).single();
  if (!row) return new Response('unknown payment', { status: 404 });
  if (row.status === 'confirmed') return new Response('ok'); // retries are idempotent
  if (pay.amount !== row.amount) return new Response('amount mismatch', { status: 400 });

  const { error } = await admin
    .from('payments')
    .update({ status: 'confirmed', razorpay_payment_id: pay.id, reference: pay.id, note: 'Paid online' })
    .eq('id', paymentId)
    .eq('status', 'pending');
  if (error) return new Response(error.message, { status: 500 });
  return new Response('ok');
});
