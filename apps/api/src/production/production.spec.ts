import { dec } from '../stock/stock';
import { allowedActions, batchesFor, capacityOf, costOf, daysBetween, minutesFor, productionLotNo, requirementOf, snapshotOf, unitCostOf } from './production';

describe('üretim hesapları', () => {
  const snap = snapshotOf(dec(5), [
    { productId: 'un', baseQuantity: dec(1000) },
    { productId: 'seker', baseQuantity: dec(200) },
    { productId: 'un', baseQuantity: dec(250) },
  ]);

  it('malzeme ihtiyacı verime göre oranlanır, aynı ürün toplanır', () => {
    const req = requirementOf(snap, dec(12));
    expect(Number(req.get('un'))).toBe(3000);
    expect(Number(req.get('seker'))).toBe(480);
  });

  it('sefer sayısı yukarı yuvarlanır; süre sefer × dakika', () => {
    expect(batchesFor(dec(12), dec(5))).toBe(3);
    expect(batchesFor(dec(10), dec(5))).toBe(2);
    expect(minutesFor(dec(12), dec(5), 40)).toBe(120);
    expect(minutesFor(dec(12), dec(5), null)).toBeNull();
  });

  it('maliyet bilinmeyen malzemeyi eksik olarak işaretler', () => {
    const req = requirementOf(snap, dec(5));
    const full = costOf(req, (id) => (id === 'un' ? dec(0.05) : dec(0.1)));
    expect(Number(full.total)).toBeCloseTo(1250 * 0.05 + 200 * 0.1, 6);
    expect(full.incomplete).toBe(false);
    const part = costOf(req, (id) => (id === 'un' ? dec(0.05) : null));
    expect(part).toMatchObject({ incomplete: true, missing: ['seker'] });
    expect(Number(unitCostOf(full.total, dec(5)))).toBeCloseTo(16.5, 6);
    expect(unitCostOf(full.total, dec(0))).toBeNull();
  });

  it('durum geçişleri: kayıtlı iş emri iptal edilmez, geri alınır', () => {
    expect(allowedActions('PLANNED', false)).toEqual(['start', 'cancel']);
    expect(allowedActions('IN_PROGRESS', false)).toContain('cancel');
    expect(allowedActions('IN_PROGRESS', true)).not.toContain('cancel');
    expect(allowedActions('IN_PROGRESS', true)).toContain('reverse');
    expect(allowedActions('PAUSED', true)).toEqual(['start', 'complete', 'reverse']);
    expect(allowedActions('COMPLETED', true)).toEqual(['reverse']);
    expect(allowedActions('REVERSED', true)).toEqual([]);
    expect(allowedActions('CANCELLED', false)).toEqual([]);
  });

  it('hat × gün kapasitesi aşımı ve süresiz reçeteler', () => {
    const rows = capacityOf(
      [
        { lineId: 'a', day: '2027-01-02', minutes: 300 },
        { lineId: 'a', day: '2027-01-02', minutes: 200 },
        { lineId: 'a', day: '2027-01-03', minutes: null },
        { lineId: null, day: '2027-01-02', minutes: 999 },
      ],
      [{ id: 'a', dailyMinutes: 480 }],
    );
    expect(rows).toEqual([
      expect.objectContaining({ lineId: 'a', day: '2027-01-02', required: 500, available: 480, load: 104, over: true, unknown: 0 }),
      expect.objectContaining({ lineId: 'a', day: '2027-01-03', required: 0, over: false, unknown: 1 }),
    ]);
  });

  it('plan günleri ve üretim parti numarası', () => {
    expect(daysBetween('2027-01-30', '2027-02-02')).toEqual(['2027-01-30', '2027-01-31', '2027-02-01', '2027-02-02']);
    expect(productionLotNo(new Date('2027-03-04T00:00:00Z'), 17)).toBe('U20270304-17');
  });
});
