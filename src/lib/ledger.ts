import type { Paise } from './money';

export type Charge = {
  id: string;
  type: string;
  amount: Paise;
  due_date: string; // yyyy-mm-dd
  period?: string | null;
};

export type Payment = {
  id: string;
  amount: Paise;
  status: 'pending' | 'confirmed' | 'rejected';
};

export type ChargeStatus = 'paid' | 'partial' | 'pending' | 'overdue';

export type AllocatedCharge<T extends Charge = Charge> = T & {
  paid: Paise;
  outstanding: Paise;
  status: ChargeStatus;
};

export function confirmedTotal(payments: Payment[]): Paise {
  return payments.reduce((s, p) => (p.status === 'confirmed' ? s + p.amount : s), 0);
}

/** Positive = tenant owes; negative = advance credit. */
export function balance(charges: Charge[], payments: Payment[]): Paise {
  const due = charges.reduce((s, c) => s + c.amount, 0);
  return due - confirmedTotal(payments);
}

/** Allocate confirmed payments to the oldest charges first (FIFO). */
export function allocate<T extends Charge>(charges: T[], payments: Payment[], today: string): AllocatedCharge<T>[] {
  let pool = confirmedTotal(payments);
  const ordered = [...charges].sort(
    (a, b) => a.due_date.localeCompare(b.due_date) || a.id.localeCompare(b.id),
  );
  return ordered.map((c) => {
    const paid = Math.min(pool, c.amount);
    pool -= paid;
    const outstanding = c.amount - paid;
    let status: ChargeStatus;
    if (outstanding === 0) status = 'paid';
    else if (paid > 0) status = 'partial';
    else status = c.due_date < today ? 'overdue' : 'pending';
    // partial past due is still reported as partial; callers can check due_date
    return { ...c, paid, outstanding, status };
  });
}

/** Days the tenant falls short of the notice period (0 if enough notice). */
export function noticeShortfallDays(givenOn: string, vacateOn: string, noticePeriodDays: number): number {
  const days = Math.round((Date.parse(vacateOn) - Date.parse(givenOn)) / 86_400_000);
  return Math.max(0, noticePeriodDays - days);
}

export type Settlement = {
  depositHeld: Paise;
  unpaidDues: Paise;
  damages: Paise;
  noticeShortfall: Paise;
  refund: Paise; // negative = tenant still owes
};

/** deposit − unpaid dues − damages − notice shortfall (rent/30 × days). */
export function settle(opts: {
  depositHeld: Paise;
  unpaidDues: Paise;
  damages: Paise;
  monthlyRent: Paise;
  shortfallDays: number;
}): Settlement {
  const noticeShortfall = Math.round((opts.monthlyRent / 30) * opts.shortfallDays);
  const unpaidDues = Math.max(0, opts.unpaidDues);
  return {
    depositHeld: opts.depositHeld,
    unpaidDues,
    damages: opts.damages,
    noticeShortfall,
    refund: opts.depositHeld - unpaidDues - opts.damages - noticeShortfall,
  };
}
