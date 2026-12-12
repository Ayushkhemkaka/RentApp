import { monthly } from '../analytics';

describe('monthly', () => {
  it('buckets due charges and confirmed payments by month, skipping deposits', () => {
    const rows = monthly(
      [
        { type: 'deposit', amount: 50_000, due_date: '2026-11-01' },
        { type: 'rent', amount: 20_000, due_date: '2026-11-05' },
        { type: 'rent', amount: 20_000, due_date: '2026-12-05' },
      ],
      [
        { amount: 70_000, status: 'confirmed', paid_on: '2026-11-03' },
        { amount: 20_000, status: 'pending', paid_on: '2026-12-04' },
      ],
      2,
      new Date(2026, 11, 13),
    );
    expect(rows).toEqual([
      { month: '2026-11', due: 20_000, collected: 70_000 },
      { month: '2026-12', due: 20_000, collected: 0 },
    ]);
  });
});
