/**
 * Üstünlük turu (stok): saf hesapların birim sınamaları.
 */
import { Prisma } from '@prisma/client';

import { costPreview, rebalanceSuggestions } from '../production/production';
import { scoreAlertDecision } from '../purchasing/purchasing-score';
import { suggest, SuggestionInput } from '../purchasing/purchasing';
import { needsRecount } from './stock-counts.service';
import { priceDeviations } from './stock-entries.service';
import { estimateRecallSales } from './stock-lots';

const d = (n: number) => new Prisma.Decimal(n);

const base = (over: Partial<SuggestionInput> = {}): SuggestionInput => ({
  stock: 12,
  incoming: 0,
  critical: 5,
  max: 20,
  daily: 0,
  recentDaily: 0,
  historyDays: 28,
  today: '2027-03-01',
  delivery: { first: '2027-03-02', next: '2027-03-05', fromSchedule: true },
  supplierName: 'Toptancı',
  unit: 'kg',
  wholeUnits: false,
  ...over,
});

describe('B20: sipariş önerisinde onaylı talep kalanı', () => {
  it('talep yokken öneri çıkmaz; sevk bekleyen talep stoktan düşülünce kritik öneri çıkar', () => {
    expect(suggest(base())).toBeNull();
    const s = suggest(base({ requested: 8, requestNos: ['ÜT-00001'] }))!;
    expect(s).not.toBeNull();
    expect(s.urgency).toBe('CRITICAL');
    expect(s.quantity).toBe(16);
    expect(s.why.join(' ')).toContain('Onaylı ürün taleplerinde 8 kg sevk bekliyor (ÜT-00001)');
  });

  it('talep stoğu kritik altına indirmiyorsa acil sayılmaz', () => {
    const s = suggest(base({ stock: 30, max: 40, requested: 2 }));
    expect(s === null || s.urgency !== 'CRITICAL').toBe(true);
  });
});

describe('B21: karne eşiği bildirimi', () => {
  it('yalnız eşiğin altına iniş anında bildirir', () => {
    expect(scoreAlertDecision(80, 90, false)).toEqual({ below: true, notify: true });
    expect(scoreAlertDecision(70, 90, true)).toEqual({ below: true, notify: false });
    expect(scoreAlertDecision(95, 90, true)).toEqual({ below: false, notify: false });
    expect(scoreAlertDecision(80, null, false)).toEqual({ below: false, notify: false });
    expect(scoreAlertDecision(null, 90, false)).toEqual({ below: false, notify: false });
  });
});

describe('C6: girişte fiyat sapması', () => {
  const line = (baseCost: number | null, lastCost: number | null) => ({ index: 0, productId: 'p', name: 'Un', unit: 'kg', baseCost: baseCost === null ? null : d(baseCost), lastCost: lastCost === null ? null : d(lastCost) });
  it('eşik ve üstü sapma iki yönde de yakalanır; son alış yoksa sorulmaz', () => {
    expect(priceDeviations([line(1200, 1000)], 20)).toEqual([expect.objectContaining({ line: 1, pct: 20, lastCost: 1000, newCost: 1200 })]);
    expect(priceDeviations([line(700, 1000)], 20)[0].pct).toBe(-30);
    expect(priceDeviations([line(1190, 1000)], 20)).toEqual([]);
    expect(priceDeviations([line(5000, null)], 20)).toEqual([]);
    expect(priceDeviations([line(5000, 1000)], null as unknown as number)).toEqual([]);
  });
});

describe('C7: ikinci sayım', () => {
  it('mutlak fark tutarı eşiğe ulaşınca ve ikinci sayım yoksa ister', () => {
    expect(needsRecount(-200_000, 100_000, null)).toBe(true);
    expect(needsRecount(100_000, 100_000, null)).toBe(true);
    expect(needsRecount(99_999, 100_000, null)).toBe(false);
    expect(needsRecount(-200_000, 100_000, new Date())).toBe(false);
    expect(needsRecount(-200_000, null, null)).toBe(false);
    expect(needsRecount(null, 100_000, null)).toBe(false);
  });
});

describe('D3: geri çağırmanın satış etkisi', () => {
  it('fişteki payla porsiyon tahmini; reçetesiz satış ayrı sayılır', () => {
    const r = estimateRecallSales(
      [
        { saleId: 's1', day: '2027-03-01', lotQuantity: 1, productQuantity: 1.5, lines: [{ name: 'Latte', quantity: 3, recipeId: 'r-latte' }, { name: 'Su', quantity: 1, recipeId: 'r-su' }] },
        { saleId: 's2', day: '2027-03-03', lotQuantity: 0.5, productQuantity: 0.5, lines: [{ name: 'Latte', quantity: 1, recipeId: 'r-latte' }] },
        { saleId: 's3', day: '2027-03-02', lotQuantity: 0.2, productQuantity: 0.2, lines: [{ name: 'Elle', quantity: 1, recipeId: null }] },
        { saleId: 's4', day: '2027-03-04', lotQuantity: 0, productQuantity: 1, lines: [] },
      ],
      new Set(['r-latte']),
    );
    expect(r).toMatchObject({ saleCount: 3, soldQuantity: 1.7, portions: 3, items: [{ name: 'Latte', portions: 3 }], unmatchedQuantity: 0.2, firstDay: '2027-03-01', lastDay: '2027-03-03' });
  });

  it('satış yoksa boş özet', () => {
    expect(estimateRecallSales([], new Set())).toMatchObject({ saleCount: 0, portions: 0, items: [], firstDay: null });
  });
});

describe('D4: sürüm maliyet önizlemesi', () => {
  it('fark, yüzde ve not zorunluluğu', () => {
    expect(costPreview(1000, 2000, false)).toMatchObject({ diff: 1000, pct: 100, noteRequired: true });
    expect(costPreview(1000, 1050, false)).toMatchObject({ pct: 5, noteRequired: false });
    expect(costPreview(1000, 1100, false)).toMatchObject({ pct: 10, noteRequired: true });
    expect(costPreview(1000, 500, false)).toMatchObject({ pct: -50, noteRequired: false });
    expect(costPreview(null, 500, true)).toMatchObject({ diff: null, pct: null, noteRequired: false, incomplete: true });
  });
});

describe('D7: hat kaydırma önerisi', () => {
  const lines = [
    { id: 'l1', dailyMinutes: 100 },
    { id: 'l2', dailyMinutes: 100 },
    { id: 'l3', dailyMinutes: 50 },
  ];
  it('aşan hattan en çok boş yeri olan hatta sığan kalem kaydırılır; aşım kapanınca durur', () => {
    const items = [
      { id: 'a', name: 'Hamur', day: '2027-03-01', lineId: 'l1', movableMinutes: 60 },
      { id: 'b', name: 'Börek', day: '2027-03-01', lineId: 'l1', movableMinutes: 60 },
      { id: 'c', name: 'Poğaça', day: '2027-03-01', lineId: 'l1', movableMinutes: 20 },
    ];
    const capacity = [
      { lineId: 'l1', day: '2027-03-01', required: 140 },
      { lineId: 'l2', day: '2027-03-01', required: 10 },
    ];
    const out = rebalanceSuggestions(items, capacity, lines);
    // Eşit dakikada ada göre sıralanır: Börek önce denenir.
    expect(out).toEqual([{ itemId: 'b', name: 'Börek', day: '2027-03-01', fromLineId: 'l1', toLineId: 'l2', minutes: 60, freeAfter: 30 }]);
  });

  it('hiçbir hatta sığmıyorsa öneri yok; aşım yoksa öneri yok', () => {
    const items = [{ id: 'a', name: 'Hamur', day: '2027-03-01', lineId: 'l1', movableMinutes: 120 }];
    expect(rebalanceSuggestions(items, [{ lineId: 'l1', day: '2027-03-01', required: 150 }], lines)).toEqual([]);
    expect(rebalanceSuggestions(items, [{ lineId: 'l1', day: '2027-03-01', required: 90 }], lines)).toEqual([]);
  });
});
