import { supabase } from './supabase';

// Uses the localStorage polyfill installed by ./supabase (expo-sqlite).
const KEY = 'offline-queue-v1';

export type QueuedPayment = {
  kind: 'landlord_payment';
  args: { p_tenancy: string; p_amount: number; p_method: string; p_reference: string | null; p_client_id: string };
  queuedAt: string;
};

function read(): QueuedPayment[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]');
  } catch {
    return [];
  }
}

function write(items: QueuedPayment[]) {
  localStorage.setItem(KEY, JSON.stringify(items));
}

export function pendingCount(): number {
  return read().length;
}

export function enqueue(item: QueuedPayment) {
  const items = read();
  // the client id makes a replay idempotent; don't queue the same entry twice either
  if (!items.some((i) => i.args.p_client_id === item.args.p_client_id)) write([...items, item]);
}

/** Network failures (no response) are worth retrying; server errors are not. */
export function isNetworkError(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e);
  return /network request failed|failed to fetch|fetch failed|timeout/i.test(msg);
}

/** Replay queued entries in order. Returns how many were sent. */
export async function flush(): Promise<number> {
  const items = read();
  if (!items.length) return 0;
  let sent = 0;
  const keep: QueuedPayment[] = [];
  for (const item of items) {
    try {
      const { error } = await supabase.rpc('record_landlord_payment', item.args);
      if (error) throw error;
      sent++;
    } catch (e) {
      if (isNetworkError(e)) keep.push(item); // still offline: try later
      // other errors (e.g. tenancy closed) are dropped so the queue can't get stuck
    }
  }
  write(keep);
  return sent;
}
