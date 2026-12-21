import { alertsFor } from './franchise-daily';
import { billNumber, computeBill, type FeeItemInput, monthBounds, overlap, royaltySegments, splitAmount } from './franchise-fees';

const item = (p: Partial<FeeItemInput>): FeeItemInput => ({ id: p.id ?? 'i', kind: 'ROYALTY', name: 'Royalty', basis: 'PERCENT_NET', rateBp: 500, amount: null, minAmount: null, validFrom: '2027-01-01', validTo: null, ...p });

/** Mart 2027: her gün 1.000 TL net ciro. */
const march = new Map(Array.from({ length: 31 }, (_, i) => [`2027-03-${String(i + 1).padStart(2, '0')}`, 100_000]));

describe('şube ücret çizelgesi hesabı', () => {
  it('ay sınırları ve artık yıl', () => {
    expect(monthBounds('2027-03')).toEqual({ start: '2027-03-01', end: '2027-03-31' });
    expect(monthBounds('2028-02')).toEqual({ start: '2028-02-01', end: '2028-02-29' });
    expect(monthBounds('2027-12')).toEqual({ start: '2027-12-01', end: '2027-12-31' });
    expect(() => monthBounds('2027-13')).toThrow();
  });

  it('geçerlilik aralığı dönemle kesişir', () => {
    expect(overlap({ validFrom: '2027-03-16', validTo: null }, '2027-03-01', '2027-03-31')).toEqual({ from: '2027-03-16', to: '2027-03-31', days: 16 });
    expect(overlap({ validFrom: '2027-01-01', validTo: '2027-02-28' }, '2027-03-01', '2027-03-31')).toBeNull();
  });

  it('ay ortasında oran değişince iki satır: her oran kendi günlerinin cirosuna', () => {
    const r = computeBill(
      [item({ id: 'eski', rateBp: 500, validTo: '2027-03-15' }), item({ id: 'yeni', rateBp: 600, validFrom: '2027-03-16' })],
      '2027-03-01',
      '2027-03-31',
      march,
      null,
    );
    expect(r.lines.map((l) => [l.itemId, l.days, l.base, l.amount])).toEqual([
      ['eski', 15, 1_500_000, 75_000],
      ['yeni', 16, 1_600_000, 96_000],
    ]);
    expect(r.total).toBe(171_000);
    expect(r.netRevenue).toBe(3_100_000);
  });

  it('royalty oranı boşsa şubenin royalty oranı; o da yoksa sıfır ve not', () => {
    expect(computeBill([item({ rateBp: null })], '2027-03-01', '2027-03-31', march, 400).lines[0]).toMatchObject({ rateBp: 400, amount: 124_000, note: 'Oran şubenin royalty oranından' });
    expect(computeBill([item({ rateBp: null })], '2027-03-01', '2027-03-31', march, null).lines[0]).toMatchObject({ amount: 0, note: 'Oran tanımsız: tutar hesaplanmadı' });
  });

  it('asgari tutar: hesaplanan pay altında kalırsa taban yazılır, kısmi dönemde gün oranında', () => {
    const full = computeBill([item({ rateBp: 100, minAmount: 5_000_000 })], '2027-03-01', '2027-03-31', march, null).lines[0];
    expect(full.amount).toBe(5_000_000);
    expect(full.note).toContain('Asgari tutar uygulandı');
    const half = computeBill([item({ rateBp: 100, minAmount: 3_100_000, validFrom: '2027-03-17' })], '2027-03-01', '2027-03-31', march, null).lines[0];
    expect(half.amount).toBe(1_500_000);
  });

  it('sabit kalem gün oranında; hizmet ve pazarlama sıralı', () => {
    const r = computeBill(
      [item({ id: 'p', kind: 'MARKETING', name: 'Pazarlama', rateBp: 200 }), item({ id: 'h', kind: 'SERVICE', name: 'Yazılım', basis: 'FIXED', rateBp: null, amount: 310_000, validFrom: '2027-03-22' })],
      '2027-03-01',
      '2027-03-31',
      march,
      null,
    );
    expect(r.lines.map((l) => [l.kind, l.amount])).toEqual([
      ['SERVICE', 100_000],
      ['MARKETING', 62_000],
    ]);
  });

  it('ortak gider bölüşümü toplamı korur', () => {
    expect(splitAmount(100, [{ id: 'a', weight: 1 }, { id: 'b', weight: 1 }, { id: 'c', weight: 1 }])).toEqual([
      { id: 'a', amount: 34 },
      { id: 'b', amount: 33 },
      { id: 'c', amount: 33 },
    ]);
    const byRevenue = splitAmount(1_000, [{ id: 'a', weight: 300 }, { id: 'b', weight: 700 }]);
    expect(byRevenue).toEqual([{ id: 'a', amount: 300 }, { id: 'b', amount: 700 }]);
    expect(splitAmount(1_001, [{ id: 'a', weight: 1 }, { id: 'b', weight: 2 }]).reduce((s, r) => s + r.amount, 0)).toBe(1_001);
  });

  it('fatura numarası', () => {
    expect(billNumber('2027-03-01', 7)).toBe('MRK-202703-0007');
  });
});

describe('franchise günlük rapor uyarıları', () => {
  const fig = { net: 0, receipts: 0, discount: 0, treat: 0, cancelledCount: 0, cancelledTotal: 0, returnCount: 0, returnTotal: 0 };
  it('satış yok, sert düşüş, yüksek iptal', () => {
    expect(alertsFor(fig, 50_000)).toEqual(['Satış yok']);
    expect(alertsFor({ ...fig, net: 60_000, receipts: 10 }, 100_000)).toEqual(['Ciro geçen haftanın %40 altında']);
    expect(alertsFor({ ...fig, net: 100_000, receipts: 20, cancelledCount: 3 }, 100_000)).toEqual(['İptal oranı yüksek (3 fiş)']);
    expect(alertsFor({ ...fig, net: 100_000, receipts: 40, cancelledCount: 3 }, 90_000)).toEqual([]);
  });

  it('tarihli şube royalty oranı: oran değiştiği gün satır bölünür, ilk orandan önceki günler oransız', () => {
    expect(royaltySegments([{ validFrom: '2027-01-10', rateBp: 500 }, { validFrom: '2000-01-01', rateBp: 400 }], '2027-01-01', '2027-01-31')).toEqual([
      { from: '2027-01-01', to: '2027-01-09', bp: 400 },
      { from: '2027-01-10', to: '2027-01-31', bp: 500 },
    ]);
    expect(royaltySegments([{ validFrom: '2027-01-20', rateBp: 500 }], '2027-01-01', '2027-01-31')).toEqual([
      { from: '2027-01-01', to: '2027-01-19', bp: null },
      { from: '2027-01-20', to: '2027-01-31', bp: 500 },
    ]);
    const daily = new Map(Array.from({ length: 31 }, (_, i) => [`2027-01-${String(i + 1).padStart(2, '0')}`, 10_000] as [string, number]));
    const r = computeBill([{ id: 'r', kind: 'ROYALTY', name: 'Royalty', basis: 'PERCENT_NET', rateBp: null, amount: null, minAmount: null, validFrom: '2026-01-01', validTo: null }], '2027-01-01', '2027-01-31', daily, [
      { validFrom: '2000-01-01', rateBp: 400 },
      { validFrom: '2027-01-10', rateBp: 500 },
    ]);
    expect(r.lines.map((l) => [l.days, l.rateBp, l.amount])).toEqual([
      [9, 400, 3_600],
      [22, 500, 11_000],
    ]);
  });
});
