import { allocate, balance, noticeShortfallDays, settle } from '../ledger';
import { rupeesToPaise } from '../money';

const charges = [
  { id: 'dep', type: 'deposit', amount: 50_000_00, due_date: '2026-01-01' },
  { id: 'jan', type: 'rent', amount: 20_000_00, due_date: '2026-01-05' },
  { id: 'feb', type: 'rent', amount: 20_000_00, due_date: '2026-02-05' },
];

describe('ledger', () => {
  it('ignores pending and rejected payments in the balance', () => {
    const payments = [
      { id: 'a', amount: 50_000_00, status: 'confirmed' as const },
      { id: 'b', amount: 20_000_00, status: 'rejected' as const },
      { id: 'c', amount: 5_000_00, status: 'pending' as const },
    ];
    expect(balance(charges, payments)).toBe(40_000_00);
  });

  it('allocates oldest first and marks partial and overdue', () => {
    const payments = [{ id: 'a', amount: 60_000_00, status: 'confirmed' as const }];
    const rows = allocate(charges, payments, '2026-02-10');
    expect(rows.map((r) => r.status)).toEqual(['paid', 'partial', 'overdue']);
    expect(rows[1].outstanding).toBe(10_000_00);
  });

  it('marks future unpaid charges as pending', () => {
    const rows = allocate(charges, [], '2026-01-03');
    expect(rows.map((r) => r.status)).toEqual(['overdue', 'pending', 'pending']);
  });

  it('computes notice shortfall', () => {
    expect(noticeShortfallDays('2026-03-01', '2026-03-21', 30)).toBe(10);
    expect(noticeShortfallDays('2026-03-01', '2026-04-15', 30)).toBe(0);
  });

  it('settles deposit minus dues, damages and shortfall', () => {
    const s = settle({
      depositHeld: 50_000_00,
      unpaidDues: 5_000_00,
      damages: 2_000_00,
      monthlyRent: 30_000_00,
      shortfallDays: 10,
    });
    expect(s.noticeShortfall).toBe(10_000_00);
    expect(s.refund).toBe(33_000_00);
  });
});

describe('money', () => {
  it('parses rupee input into paise', () => {
    expect(rupeesToPaise('12,500.5')).toBe(1_250_050);
    expect(rupeesToPaise('abc')).toBeNull();
  });
});
