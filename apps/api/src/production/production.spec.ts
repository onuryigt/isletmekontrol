import { canMakeWith } from './material-shortage';
import { dec } from '../stock/stock';
import { allowedActions, batchesFor, capacityOf, costOf, daysBetween, loadOf, MAX_STEPS, minutesFor, normalizeSteps, openSteps, productionLotNo, requirementOf, routeMinutes, snapshotOf, stepActions, stepDiff, stepMinutes, unitCostOf, workedMinutes } from './production';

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

describe('adım süresi ve rota farkı', () => {
  const t = (m: number) => new Date(Date.UTC(2027, 2, 1, 8, m));

  it('iş emrinin durduğu aralıklar adımın süresinden düşülür', () => {
    // 08:00–09:00 adım; 08:10 durdu, 08:30 devam; 08:50 durdu, bitişe kadar açık.
    const ev = [
      { type: 'STOP', at: t(10) },
      { type: 'START', at: t(30) },
      { type: 'RECORD', at: t(35) },
      { type: 'STOP', at: t(50) },
    ];
    expect(workedMinutes(t(0), t(60), ev)).toEqual({ worked: 30, paused: 30 });
    // Adımdan önceki duraklama sayılmaz; adımın içine taşan kısmı sayılır.
    expect(workedMinutes(t(20), t(60), [{ type: 'STOP', at: t(5) }, { type: 'START', at: t(25) }])).toEqual({ worked: 35, paused: 5 });
    expect(workedMinutes(t(0), t(45), [])).toEqual({ worked: 45, paused: 0 });
    // Bitiş başlangıçtan önceyse sıfır.
    expect(workedMinutes(t(10), t(5), [])).toEqual({ worked: 0, paused: 0 });
  });

  it('rota farkı: eklenen, silinen, değişen; aynı kalan yazılmaz', () => {
    const before = normalizeSteps([
      { name: 'Yoğurma', lineId: 'h', minutes: 30, setupMinutes: 10 },
      { name: 'Pişirme', lineId: 'f', minutes: 40 },
      { name: 'Paketleme', minutes: 5 },
    ]);
    const after = normalizeSteps([
      { name: 'Yoğurma', lineId: 'h', minutes: 30, setupMinutes: 10 },
      { name: 'Dinlendirme', minutes: 60 },
      { name: 'pişirme', lineId: null, minutes: 35 },
    ]);
    const name = (id: string | null) => (id === 'h' ? 'Hamur' : id === 'f' ? 'Fırın' : 'yok');
    expect(stepDiff(before, after, name)).toEqual([
      { kind: 'added', name: 'Dinlendirme', details: ['2. sıra', '60 dk', 'hat yok'] },
      { kind: 'changed', name: 'pişirme', details: ['sıra 2 → 3', 'süre 40 → 35 dk', 'hat Fırın → yok', 'ad "Pişirme" → "pişirme"'] },
      { kind: 'removed', name: 'Paketleme', details: ['3. sıradaydı'] },
    ]);
    expect(stepDiff(before, before, name)).toEqual([]);
  });
});

describe('eldekiyle en çok üretim', () => {
  const d = (n: number) => dec(n);
  it('en dar malzeme belirler, aşağı yuvarlanır; hiç yoksa ya da eksideyse 0', () => {
    const most = (items: Parameters<typeof canMakeWith>[1], whole: boolean) => {
      const r = canMakeWith(d(10), items, whole);
      return [Number(r.quantity), r.limitedBy];
    };
    const items = [{ productId: 'un', need: d(3), have: d(1) }, { productId: 'su', need: d(1), have: d(5) }];
    expect(most(items, false)).toEqual([3.3333, 'un']);
    expect(most(items, true)).toEqual([3, 'un']);
    expect(most([{ productId: 'un', need: d(3), have: d(-2) }], false)).toEqual([0, 'un']);
    expect(most([{ productId: 'un', need: d(0), have: d(0) }], false)).toEqual([10, null]);
  });

  it('ihtiyacın yuvarlanması bir adet eksik göstermez; gerçekten yetmeyen adet yazılmaz', () => {
    // Kiloda 3 adet: 50 adet 16,6667 kg, 10 kg ile tam 30 adet.
    const most = (have: number) => Number(canMakeWith(d(50), [{ productId: 'un', need: d(16.6667), have: d(have) }], true).quantity);
    expect([most(10), most(9.9999), most(9.7)]).toEqual([30, 29, 29]);
    // Reçetenin gerçek ihtiyacı biliniyorsa onunla sınanır: 25 adet 8,3333 kg ister, 8,33335 değil.
    const exact = (have: number) => Number(canMakeWith(d(50), [{ productId: 'un', need: d(50 / 3).toDecimalPlaces(4), have: d(have) }], true, (n) => new Map([['un', n.div(3).toDecimalPlaces(4)]])).quantity);
    expect([exact(8.3333), exact(8.3332), exact(10)]).toEqual([25, 24, 30]);
  });
});
