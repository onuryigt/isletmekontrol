import { dec } from '../stock/stock';
import { allowedActions, batchesFor, capacityOf, costOf, daysBetween, loadOf, MAX_STEPS, minutesFor, normalizeSteps, openSteps, productionLotNo, requirementOf, routeMinutes, snapshotOf, stepActions, stepMinutes, unitCostOf } from './production';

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

describe('üretim rotası (adımlar)', () => {
  const steps = normalizeSteps([
    { name: ' Hamur ', lineId: 'hamur-hatti', minutes: 30, setupMinutes: 15 },
    { name: 'Pişirme', lineId: 'firin', minutes: 45 },
    { name: 'Soğutma', lineId: null, minutes: 20 },
  ]);

  it('adımlar 1den sıralı numaralanır, ad temizlenir', () => {
    expect(steps.map((s) => [s.stepNo, s.name, s.setupMinutes])).toEqual([
      [1, 'Hamur', 15],
      [2, 'Pişirme', 0],
      [3, 'Soğutma', 0],
    ]);
    expect(() => normalizeSteps([{ name: '  ', minutes: 5 }])).toThrow('1. adımın adı boş');
    expect(() => normalizeSteps(Array.from({ length: MAX_STEPS + 1 }, () => ({ name: 'a', minutes: 1 })))).toThrow();
  });

  it('adım süresi sefer × dakika + hazırlık; rota toplamı adımlardan', () => {
    expect(stepMinutes(steps[0], 3)).toBe(105);
    expect(stepMinutes(steps[0], 0)).toBe(0);
    // 12 / 5 → 3 sefer: 3×30+15 + 3×45 + 3×20 = 300
    expect(routeMinutes(dec(12), dec(5), steps, 999)).toBe(300);
    // Adımsız reçetede tek sefer süresi kullanılır.
    expect(routeMinutes(dec(12), dec(5), [], 40)).toBe(120);
    expect(routeMinutes(dec(12), dec(5), [], null)).toBeNull();
  });

  it('kapasite adımların hatlarına dağılır; şube dışı ya da boş hat kalemin hattına düşer', () => {
    const load = loadOf({ lineId: 'genel', quantity: dec(12) }, { yieldQuantity: dec(5), batchMinutes: null, steps }, new Set(['hamur-hatti', 'genel']));
    const by = Object.fromEntries(load.map((l) => [l.lineId, l.minutes]));
    // firin bu şubede değil → genel; soğutma hatsız → genel.
    expect(by).toEqual({ 'hamur-hatti': 105, genel: 135 + 60 });
    const rows = capacityOf(load.map((l) => ({ ...l, day: '2027-03-01' })), [
      { id: 'hamur-hatti', dailyMinutes: 100 },
      { id: 'genel', dailyMinutes: 480 },
    ]);
    expect(rows.find((r) => r.lineId === 'hamur-hatti')!.over).toBe(true);
    expect(rows.find((r) => r.lineId === 'genel')!.over).toBe(false);
    // Adımsız reçete: bütün süre kalemin hattına.
    expect(loadOf({ lineId: 'genel', quantity: dec(10) }, { yieldQuantity: dec(5), batchMinutes: 40, steps: [] }, new Set())).toEqual([{ lineId: 'genel', minutes: 80 }]);
  });

  it('adımlar sırayla ilerler, aynı anda tek adım, iş emri üretimde olmalı', () => {
    const s = (a: string, b: string, c: string) => [
      { stepNo: 1, status: a },
      { stepNo: 2, status: b },
      { stepNo: 3, status: c },
    ];
    expect(stepActions(s('PENDING', 'PENDING', 'PENDING'), 1, 'IN_PROGRESS')).toEqual(['start', 'skip']);
    expect(stepActions(s('PENDING', 'PENDING', 'PENDING'), 2, 'IN_PROGRESS')).toEqual([]);
    expect(stepActions(s('IN_PROGRESS', 'PENDING', 'PENDING'), 1, 'IN_PROGRESS')).toEqual(['done', 'skip']);
    expect(stepActions(s('IN_PROGRESS', 'PENDING', 'PENDING'), 2, 'IN_PROGRESS')).toEqual([]);
    expect(stepActions(s('DONE', 'SKIPPED', 'PENDING'), 3, 'IN_PROGRESS')).toEqual(['start', 'skip']);
    expect(stepActions(s('DONE', 'PENDING', 'PENDING'), 2, 'PAUSED')).toEqual([]);
    expect(stepActions(s('DONE', 'PENDING', 'PENDING'), 1, 'IN_PROGRESS')).toEqual([]);
    expect(openSteps(s('DONE', 'SKIPPED', 'IN_PROGRESS'))).toBe(1);
  });
});
