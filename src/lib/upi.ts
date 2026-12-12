import type { Paise } from './money';

/** Build a upi://pay link that any UPI app can open. */
export function upiPayLink(opts: { vpa: string; payeeName: string; amount: Paise; note: string }): string {
  const params = new URLSearchParams({
    pa: opts.vpa,
    pn: opts.payeeName,
    am: (opts.amount / 100).toFixed(2),
    cu: 'INR',
    tn: opts.note.slice(0, 50),
  });
  return `upi://pay?${params.toString()}`;
}
