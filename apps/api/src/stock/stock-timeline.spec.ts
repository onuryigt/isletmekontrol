import { bucketOf, buildTimeline, consumptionOf, daysBetween, MAX_PERIODS, periodsOf, periodStart } from './stock-timeline';

describe('stok zaman çizelgesi', () => {
  it('dönem başı: hafta pazartesi, ay ayın biri', () => {
    expect(periodStart('2026-12-17', 'day')).toBe('2026-12-17');
    expect(periodStart('2026-12-17', 'week')).toBe('2026-12-14'); // perşembe → pazartesi
    expect(periodStart('2026-12-14', 'week')).toBe('2026-12-14');
    expect(periodStart('2026-12-20', 'week')).toBe('2026-12-14'); // pazar
    expect(periodStart('2026-12-17', 'month')).toBe('2026-12-01');
  });

  it('dönemler aralığın uçlarıyla kırpılır; sınır aşılırsa null', () => {
    expect(periodsOf('2026-12-16', '2026-12-29', 'week')).toEqual([
      { key: '2026-12-14', from: '2026-12-16', to: '2026-12-20' },
      { key: '2026-12-21', from: '2026-12-21', to: '2026-12-27' },
      { key: '2026-12-28', from: '2026-12-28', to: '2026-12-29' },
    ]);
    expect(periodsOf('2026-01-31', '2026-03-02', 'month')!.map((p) => [p.from, p.to])).toEqual([
      ['2026-01-31', '2026-01-31'],
      ['2026-02-01', '2026-02-28'],
      ['2026-03-01', '2026-03-02'],
    ]);
    expect(periodsOf('2025-01-01', '2026-02-04', 'day')).toHaveLength(400);
    expect(periodsOf('2025-01-01', '2026-02-05', 'day')).toBeNull();
    expect(MAX_PERIODS).toBe(400);
    expect(daysBetween('2026-12-01', '2026-12-31')).toBe(31);
  });

  it('sınıflama: iptaller kendi kovasını azaltır, işaretli türler işarete göre ayrılır', () => {
    expect(bucketOf('PURCHASE_REVERSAL', -5)).toMatchObject({ side: 'in', key: 'purchase' });
    expect(bucketOf('SALE_REVERSAL', 2)).toMatchObject({ side: 'out', key: 'sale' });
    expect(bucketOf('WASTE_REVERSAL', 2)).toMatchObject({ side: 'out', key: 'waste' });
    expect(bucketOf('COUNT_CORRECTION', 3)).toMatchObject({ side: 'in', key: 'countSurplus' });
    expect(bucketOf('COUNT_CORRECTION', -3)).toMatchObject({ side: 'out', key: 'countLoss' });
    expect(bucketOf('TRANSFER_REVERSAL', 4)).toMatchObject({ side: 'out', key: 'transfer' });
    expect(bucketOf('TRANSFER_REVERSAL', -4)).toMatchObject({ side: 'in', key: 'transfer' });
    expect(bucketOf('ADJUSTMENT', -1)).toMatchObject({ side: 'out', key: 'adjustment' });
    expect(bucketOf('RESET', 1)).toMatchObject({ side: 'in', key: 'adjustment' });
    expect(bucketOf('OPENING', 10)).toMatchObject({ side: 'in', key: 'initial' });
  });

  it('dönem toplamları, bakiye, tüketim ve ortalama günlük tüketim', () => {
    const t = buildTimeline({
      from: '2026-12-14',
      to: '2026-12-27',
      granularity: 'week',
      opening: 100,
      seesCost: true,
      sums: [
        { day: '2026-12-14', type: 'PURCHASE', quantity: 50, value: 500 },
        { day: '2026-12-15', type: 'SALE', quantity: -20, value: -200 },
        { day: '2026-12-15', type: 'SALE_REVERSAL', quantity: 2, value: 20 },
        { day: '2026-12-16', type: 'WASTE', quantity: -3, value: -30 },
        { day: '2026-12-22', type: 'COUNT_CORRECTION', quantity: -4, value: -40 },
        { day: '2026-12-22', type: 'COUNT_CORRECTION', quantity: 1, value: 10 },
        { day: '2026-12-23', type: 'TRANSFER_OUT', quantity: -10, value: -100 },
        { day: '2026-12-24', type: 'ADJUSTMENT', quantity: 5, value: 0 },
        // Aralık dışı: sayılmaz.
        { day: '2026-12-28', type: 'PURCHASE', quantity: 999, value: 9990 },
      ],
    })!;
    expect(t.periods).toHaveLength(2);
    const [w1, w2] = t.periods;
    expect(w1.in.purchase).toBe(50);
    expect(w1.out).toMatchObject({ sale: 18, waste: 3 });
    expect(w1).toMatchObject({ totalIn: 50, totalOut: 21, consumption: 21, balance: 129 });
    expect(w1.value).toMatchObject({ purchase: 500, consumption: 210, waste: 30 });
    expect(w2.in).toMatchObject({ countSurplus: 1, adjustment: 5 });
    expect(w2.out).toMatchObject({ countLoss: 4, transfer: 10 });
    // Tüketim raporuyla aynı: satış + zayi + sayım düzeltmesi (fazla düşülür) = 4 − 1.
    expect(w2).toMatchObject({ totalIn: 6, totalOut: 14, consumption: 3, balance: 121 });
    expect(t.closing).toBe(121);
    expect(t.totals).toMatchObject({ totalIn: 56, totalOut: 35, consumption: 24 });
    expect(t.totals.avgDailyConsumption).toBeCloseTo(24 / 14, 4);
    expect(consumptionOf({ in: t.totals.in, out: t.totals.out })).toBe(24);
  });

  it('maliyet görmeyene tutar dönmez; hareketsiz dönemler sıfırla gelir', () => {
    const t = buildTimeline({ from: '2026-12-01', to: '2026-12-03', granularity: 'day', opening: 7, seesCost: false, sums: [] })!;
    expect(t.periods.map((p) => p.balance)).toEqual([7, 7, 7]);
    expect(t.periods.every((p) => p.value === null && p.totalIn === 0 && p.totalOut === 0)).toBe(true);
    expect(t.totals.value).toBeNull();
    expect(t.totals.avgDailyConsumption).toBe(0);
  });
});
