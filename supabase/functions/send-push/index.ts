// Drains the notifications queue to the Expo push service. Called every minute by pg_cron.
import { createClient } from 'npm:@supabase/supabase-js@2';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

Deno.serve(async (req) => {
  const auth = req.headers.get('Authorization') ?? '';
  if (auth !== `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}`) return new Response('forbidden', { status: 403 });

  const { data: rows, error } = await admin
    .from('notifications')
    .select('id, title, body, data, profiles!inner(push_token)')
    .is('sent_at', null)
    .order('created_at')
    .limit(100);
  if (error) return new Response(error.message, { status: 500 });

  const withToken = (rows ?? []).filter((r: any) => r.profiles?.push_token);
  if (withToken.length) {
    const res = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(
        withToken.map((r: any) => ({
          to: r.profiles.push_token,
          title: r.title,
          body: r.body,
          data: r.data,
          sound: 'default',
          channelId: 'default',
        })),
      ),
    });
    if (!res.ok) return new Response(await res.text(), { status: 502 });
  }
  // Mark everything fetched as sent; rows without a token stay visible in the in-app inbox.
  const ids = (rows ?? []).map((r: any) => r.id);
  if (ids.length) await admin.from('notifications').update({ sent_at: new Date().toISOString() }).in('id', ids);
  return Response.json({ sent: withToken.length, processed: ids.length });
});
