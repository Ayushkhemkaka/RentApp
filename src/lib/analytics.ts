import type { Paise } from './money';

type C = { type: string; amount: Paise; due_date: string };
type P = { amount: Paise; status: string; paid_on: string };

export type MonthRow = { month: string; due: Paise; collected: Paise };

/** Last `n` calendar months (oldest first) of charges due vs confirmed payments received. */
export function monthly(charges: C[], payments: P[], n: number, now = new Date()): MonthRow[] {
  const months: MonthRow[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    months.push({ month: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, due: 0, collected: 0 });
  }
  const idx = new Map(months.map((m, i) => [m.month, i]));
  for (const c of charges) {
    if (c.type === 'deposit') continue;
    const i = idx.get(c.due_date.slice(0, 7));
    if (i != null) months[i].due += c.amount;
  }
  for (const p of payments) {
    if (p.status !== 'confirmed') continue;
    const i = idx.get(p.paid_on.slice(0, 7));
    if (i != null) months[i].collected += p.amount;
  }
  return months;
}

export function monthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleString('en-IN', { month: 'short' });
}
