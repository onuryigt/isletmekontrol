import {
  attribute,
  attributeJoins,
  attributionLabel,
  countsJoins,
  evaluateRewards,
  isSalesMetric,
  evaluateTiers,
  matcher,
  measuredItems,
  normalizeRewards,
  normalizeTiers,
  periodLabel,
  periodOf,
  pointsMeasure,
  previousPeriod,
  SaleFact,
  targetMeasure,
  Tier,
} from './bonus';

const t = (iso: string) => new Date(iso);
const sale = (branchId: string, at: string, total: number, items: [string, number][] = [], type: 'SALE' | 'RETURN' = 'SALE'): SaleFact => ({
  branchId,
  soldAt: t(at),
  type,
  total,
  items: items.map(([name, quantity]) => ({ name, code: null, quantity })),
});

describe('prim: dönem', () => {
  it('ay ve pazartesi başlayan hafta', () => {
    expect(periodOf('2027-02-14', 'MONTHLY')).toEqual({ start: '2027-02-01', end: '2027-02-28' });
    expect(periodOf('2027-01-06', 'WEEKLY')).toEqual({ start: '2027-01-04', end: '2027-01-10' });
    expect(periodOf('2027-01-10', 'WEEKLY')).toEqual({ start: '2027-01-04', end: '2027-01-10' });
    expect(previousPeriod({ start: '2027-01-01', end: '2027-01-31' }, 'MONTHLY')).toEqual({ start: '2026-12-01', end: '2026-12-31' });
    expect(previousPeriod({ start: '2027-01-04', end: '2027-01-10' }, 'WEEKLY', 2)).toEqual({ start: '2026-12-21', end: '2026-12-27' });
    expect(periodLabel({ start: '2027-02-01', end: '2027-02-28' }, 'MONTHLY')).toBe('Şubat 2027');
    expect(periodLabel({ start: '2026-12-28', end: '2027-01-03' }, 'WEEKLY')).toBe('28 Aralık–3 Ocak 2027');
  });
});

describe('prim: kademeler', () => {
  const tiers: Tier[] = [
    { min: 10_000, max: 20_000, rate: 1, fixed: 0 },
    { min: 20_000, max: 50_000, rate: 2, fixed: 250 },
  ];

  it('denetim: sıralar, üst üste binmeyi ve boş üst sınırı yakalar', () => {
    expect(normalizeTiers([tiers[1], tiers[0]]).tiers[0].min).toBe(10_000);
    expect(normalizeTiers([]).error).toMatch(/En az bir/);
    expect(normalizeTiers([{ min: 0, max: 100, rate: 1, fixed: 0 }, { min: 50, max: null, rate: 2, fixed: 0 }]).error).toMatch(/üst üste/);
    expect(normalizeTiers([{ min: 0, max: null, rate: 1, fixed: 0 }, { min: 50, max: null, rate: 2, fixed: 0 }]).error).toMatch(/yalnızca en sonda/);
    expect(normalizeTiers([{ min: 0, max: 10, rate: 0, fixed: 0 }]).error).toMatch(/oran ya da sabit/);
    expect(normalizeTiers([{ min: 10, max: 5, rate: 1, fixed: 0 }]).error).toMatch(/küçük/);
  });

  it('ciroda ulaşılan kademenin yüzdesi değerin tamamına uygulanır', () => {
    expect(evaluateTiers('REVENUE', tiers, 5_000)).toEqual({ tierIndex: -1, countedValue: 0, amount: 0, next: { index: 0, min: 10_000, remaining: 5_000 } });
    const r = evaluateTiers('REVENUE', tiers, 15_000);
    expect(r.amount).toBe(15_000_00 / 100); // %1 → 150 TL = 15.000 kuruş
    expect(r.next).toEqual({ index: 1, min: 20_000, remaining: 5_000 });
    // 2. kademe: %2 + 250 TL sabit
    expect(evaluateTiers('REVENUE', tiers, 30_000).amount).toBe(60_000 + 25_000);
    // Üst sınır aşılınca kesilir: 60.000 TL → 50.000 TL'nin %2'si
    const cap = evaluateTiers('REVENUE', tiers, 60_000);
    expect(cap.countedValue).toBe(50_000);
    expect(cap.amount).toBe(100_000 + 25_000);
    expect(cap.next).toBeNull();
  });

  it('adette birim başına TL', () => {
    const q: Tier[] = [{ min: 0, max: 50, rate: 2, fixed: 0 }, { min: 50, max: null, rate: 3, fixed: 0 }];
    expect(evaluateTiers('QUANTITY', q, 40).amount).toBe(8_000);
    expect(evaluateTiers('QUANTITY', q, 50).amount).toBe(15_000);
    expect(evaluateTiers('QUANTITY', q, 0).amount).toBe(0);
  });
});

describe('prim: satışın kişilere yazılması', () => {
  const sales = [
    sale('A', '2027-01-05T09:00:00Z', 10_000, [['Latte', 2], ['Kek', 1]]),
    sale('A', '2027-01-05T13:00:00Z', 6_000, [['Latte', 1]]),
    sale('A', '2027-01-05T20:00:00Z', 4_000, [['Kek', 3]]),
    sale('A', '2027-01-05T13:30:00Z', 1_000, [['Latte', 1]], 'RETURN'),
    sale('B', '2027-01-05T13:00:00Z', 9_000, [['Latte', 5]]),
  ];
  const shifts = [
    { membershipId: 'ali', branchId: 'A', from: t('2027-01-05T08:00:00Z'), to: t('2027-01-05T16:00:00Z') },
    { membershipId: 'ayse', branchId: 'A', from: t('2027-01-05T12:00:00Z'), to: t('2027-01-05T19:00:00Z') },
    { membershipId: 'ayse', branchId: 'B', from: t('2027-01-05T19:00:00Z'), to: t('2027-01-05T21:00:00Z') },
  ];
  const branchMembers = new Map([['A', ['ali', 'ayse']], ['B', ['cem']]]);

  it('SHIFT: mesaidekilere eşit bölünür, iade düşülür, kimse yoksa yazılamaz', () => {
    const r = attribute(sales, targetMeasure('REVENUE', []), { mode: 'SHIFT', eligible: new Set(['ali', 'ayse', 'cem']), shifts, branchMembers });
    // ali: 10.000 + 6.000/2 − 1.000/2 = 12.500; ayse: 3.000 − 500 = 2.500
    expect(r.byMember.get('ali')).toBe(12_500);
    expect(r.byMember.get('ayse')).toBe(2_500);
    // 20:00 A'da kimse yok, B'de 13:00'te kimse yok
    expect(r.unattributed).toBe(4_000 + 9_000);
    expect(r.total).toBe(28_000);
  });

  it('SHIFT: uygun olmayan kişinin payı başkasına geçmez, o da mesaide sayılmaz', () => {
    const r = attribute(sales, targetMeasure('REVENUE', []), { mode: 'SHIFT', eligible: new Set(['ayse']), shifts, branchMembers });
    expect(r.byMember.get('ali')).toBeUndefined();
    expect(r.byMember.get('ayse')).toBe(5_000);
  });

  it('BRANCH: şube toplamı herkese', () => {
    const r = attribute(sales, targetMeasure('RECEIPTS', []), { mode: 'BRANCH', eligible: new Set(['ali', 'ayse', 'cem']), shifts: [], branchMembers });
    expect(r.byMember.get('ali')).toBe(3);
    expect(r.byMember.get('ayse')).toBe(3);
    expect(r.byMember.get('cem')).toBe(1);
  });

  it('adet ve puan: ürün eşleşmesi büyük/küçük harf duyarsız', () => {
    expect(matcher(['LATTE'])({ name: 'latte', code: null, quantity: 1 })).toBe(true);
    expect(matcher(['ılık süt'])({ name: 'ILIK SÜT', code: null, quantity: 1 })).toBe(true);
    expect(matcher(['k-12'])({ name: 'Kek', code: 'K-12', quantity: 1 })).toBe(true);
    const q = attribute(sales, targetMeasure('QUANTITY', ['latte']), { mode: 'BRANCH', eligible: new Set(['ali']), shifts: [], branchMembers });
    expect(q.byMember.get('ali')).toBe(2 + 1 - 1);
    const p = attribute(sales, pointsMeasure([{ match: ['kek'], points: 2 }, { match: ['latte'], points: 1 }]), {
      mode: 'BRANCH',
      eligible: new Set(['ali']),
      shifts: [],
      branchMembers,
    });
    expect(p.byMember.get('ali')).toBe(1 * 2 + 2 * 1 + 1 + 3 * 2 - 1);
  });
});

describe('prim: ödül eşikleri', () => {
  it('sıralar, aynı eşiği reddeder, kazanılanı ve sıradakini verir', () => {
    expect(normalizeRewards([{ points: 100, label: 'a' }, { points: 100, label: 'b' }]).error).toMatch(/iki ödül/);
    const { rewards } = normalizeRewards([{ points: 200, label: ' Yemek ' }, { points: 50, label: 'Kahve' }]);
    expect(rewards).toEqual([{ points: 50, label: 'Kahve' }, { points: 200, label: 'Yemek' }]);
    expect(evaluateRewards(rewards, 75)).toEqual({ earned: [{ points: 50, label: 'Kahve' }], next: { points: 200, label: 'Yemek', remaining: 125 } });
  });
});

describe('prim: hedef türleri (38. aşama)', () => {
  const s: SaleFact = {
    branchId: 'b1',
    soldAt: t('2027-01-05T10:00:00Z'),
    type: 'SALE',
    total: 100_000,
    staffId: 'g1',
    items: [
      { name: 'Latte', code: 'L1', quantity: 3, total: 30_000, categories: ['İçecek'], staffId: 'g1' },
      { name: 'Tost', code: null, quantity: 2, total: 70_000, categories: ['Yemek', 'Sıcak'], staffId: 'g2' },
    ],
    payments: [
      { method: 'CASH', amount: 40_000 },
      { method: 'CARD', amount: 60_000 },
    ],
  };
  const back: SaleFact = { ...s, type: 'RETURN', total: 10_000, items: [{ name: 'Latte', code: 'L1', quantity: 1, total: 10_000, categories: ['İçecek'] }], payments: [{ method: 'CASH', amount: 10_000 }] };

  it('ürün ve kategori: yalnızca eşleşen kalemler; iade eksi', () => {
    expect(targetMeasure('QUANTITY', ['latte'], { scope: 'PRODUCT' })(s)).toBe(3);
    expect(targetMeasure('REVENUE', ['l1'], { scope: 'PRODUCT' })(s)).toBe(30_000);
    expect(targetMeasure('REVENUE', ['Latte'], { scope: 'PRODUCT' })(back)).toBe(-10_000);
    expect(targetMeasure('RECEIPTS', ['Tost'], { scope: 'PRODUCT' })(s)).toBe(1);
    expect(targetMeasure('RECEIPTS', ['Ayran'], { scope: 'PRODUCT' })(s)).toBe(0);
    expect(targetMeasure('QUANTITY', [], { scope: 'CATEGORY', categoryMatch: ['içecek'] })(s)).toBe(3);
    expect(targetMeasure('REVENUE', [], { scope: 'CATEGORY', categoryMatch: ['SICAK'] })(s)).toBe(70_000);
    expect(targetMeasure('QUANTITY', [], { scope: 'CATEGORY', categoryMatch: ['Tatlı'] })(s)).toBe(0);
    // Tür verilmezse eski davranış: ciroda fiş toplamı, adette ürün eşleşmesi.
    expect(targetMeasure('REVENUE', ['Latte'])(s)).toBe(100_000);
    expect(targetMeasure('QUANTITY', ['Latte'])(s)).toBe(3);
  });

  it('ödeme tipi: seçilen tiplerle ödenen tutar ve fiş; garsonlara bölünürken ödeme de bölünür', () => {
    expect(targetMeasure('REVENUE', [], { scope: 'PAYMENT', paymentMethods: ['CASH'] })(s)).toBe(40_000);
    expect(targetMeasure('REVENUE', [], { scope: 'PAYMENT', paymentMethods: ['CASH', 'CARD'] })(s)).toBe(100_000);
    expect(targetMeasure('REVENUE', [], { scope: 'PAYMENT', paymentMethods: ['CASH'] })(back)).toBe(-10_000);
    expect(targetMeasure('RECEIPTS', [], { scope: 'PAYMENT', paymentMethods: ['MEAL_CARD'] })(s)).toBe(0);
    expect(targetMeasure('RECEIPTS', [], { scope: 'PAYMENT', paymentMethods: ['CARD'] })(s)).toBe(1);
    const r = attribute([s], targetMeasure('REVENUE', [], { scope: 'PAYMENT', paymentMethods: ['CASH'] }), {
      mode: 'SHIFT',
      eligible: new Set(['g1', 'g2']),
      shifts: [],
      branchMembers: new Map(),
    });
    expect(r.byMember.get('g1')).toBeCloseTo(12_000);
    expect(r.byMember.get('g2')).toBeCloseTo(28_000);
    expect(r.unattributed).toBe(0);
  });

  it('tarih aralığı etiketi', () => {
    expect(periodLabel({ start: '2026-12-20', end: '2027-01-15' }, 'CUSTOM')).toBe('20 Aralık 2026 – 15 Ocak 2027');
    expect(periodLabel({ start: '2027-01-15', end: '2027-01-15' }, 'CUSTOM')).toBe('15 Ocak 2027');
  });

  it('yeni sadakat üyesi: kaydedene yazılır; kaydedeni bilinmeyen ya da plan dışı kişinin üyesi yazılamaz', () => {
    const r = attributeJoins([{ createdById: 'a' }, { createdById: 'a' }, { createdById: 'b' }, { createdById: null }, { createdById: 'disari' }], new Set(['a', 'b']));
    expect(r.byMember.get('a')).toBe(2);
    expect(r.byMember.get('b')).toBe(1);
    expect(r.unattributed).toBe(2);
    expect(r.total).toBe(5);
  });

  it('yeni sadakat üyesi kademesi: üye başına TL ve sabit prim', () => {
    const tiers: Tier[] = [
      { min: 0, max: 9, rate: 5, fixed: 0 },
      { min: 10, max: null, rate: 10, fixed: 100 },
    ];
    expect(evaluateTiers('LOYALTY_MEMBERS', tiers, 4)).toMatchObject({ tierIndex: 0, amount: 2_000, next: { index: 1, min: 10, remaining: 6 } });
    expect(evaluateTiers('LOYALTY_MEMBERS', tiers, 12)).toMatchObject({ tierIndex: 1, amount: 12_000 + 10_000, next: null });
  });

  it('atıf açıklaması: üye hedefinde kaydeden kişi', () => {
    expect(attributionLabel('TARGET', 'LOYALTY_MEMBERS', 'SHIFT')).toBe('Üyeyi kaydeden kişiye yazılır');
    expect(attributionLabel('TARGET', 'REVENUE', 'BRANCH')).toContain('Şubenin toplamı');
  });

  it('yeni üye şube toplamında açıldığı şubedeki herkese sayılır; şubesi bilinmeyen yazılamayan kalır', () => {
    const branchMembers = new Map([['s1', ['a', 'b']], ['s2', ['c']]]);
    const r = attributeJoins(
      [{ createdById: 'a', branchId: 's1' }, { createdById: null, branchId: 's1' }, { createdById: 'c', branchId: null }, { createdById: 'x', branchId: 's2' }],
      new Set(['a', 'b']),
      { mode: 'BRANCH', branchMembers },
    );
    expect(r.byMember.get('a')).toBe(2);
    expect(r.byMember.get('b')).toBe(2);
    expect(r.byMember.has('c')).toBe(false);
    // Şubesi bilinmeyen 1, şubesinde uygun kimse olmayan 1.
    expect(r.unattributed).toBe(2);
    expect(attributionLabel('TARGET', 'LOYALTY_MEMBERS', 'BRANCH')).toMatch(/açıldığı şubenin/);
  });
});

describe('abonelik/üyelik satışı ölçütü (kapatma turu, P14)', () => {
  it('abonelik ürünlerinin adedini sayar, iadeyi düşer; liste boşsa satıştan sayım yok', () => {
    const m = targetMeasure('SUBSCRIPTIONS', ['Aylık kahve aboneliği', 'ABN10']);
    expect(m(sale('b1', '2027-03-01T10:00:00Z', 900, [['Aylık kahve aboneliği', 2], ['Latte', 5]]))).toBe(2);
    expect(m(sale('b1', '2027-03-01T10:00:00Z', 450, [['Aylık kahve aboneliği', 1]], 'RETURN'))).toBe(-1);
    expect(targetMeasure('SUBSCRIPTIONS', [])(sale('b1', '2027-03-01T10:00:00Z', 900, [['Aylık kahve aboneliği', 2]]))).toBe(0);
  });

  it('satış verisi yalnız ürün listesi varsa gerekir; yeni üyeler her zaman sayılır', () => {
    expect(isSalesMetric('SUBSCRIPTIONS', [])).toBe(false);
    expect(isSalesMetric('SUBSCRIPTIONS', ['abonelik'])).toBe(true);
    expect(isSalesMetric('LOYALTY_MEMBERS')).toBe(false);
    expect(isSalesMetric('REVENUE')).toBe(true);
    expect(countsJoins('SUBSCRIPTIONS')).toBe(true);
    expect(countsJoins('LOYALTY_MEMBERS')).toBe(true);
    expect(countsJoins('QUANTITY')).toBe(false);
    expect(attributionLabel('TARGET', 'SUBSCRIPTIONS', 'SHIFT')).toMatch(/satana, üyeyi kaydeden/);
  });
});

describe('prim: fişlerin okunma sırası sonucu değiştirmez', () => {
  it('yarım kuruşta kalan pay her sırada aynı yuvarlanır', () => {
    const shifts = ['a', 'b'].map((membershipId) => ({ membershipId, branchId: 'x', from: new Date(0), to: new Date(9e12) }));
    const sale = (quantity: number): SaleFact => ({ branchId: 'x', soldAt: new Date(1e12), type: 'SALE', total: 0, items: [{ name: 'Et', code: null, quantity }] });
    const list = [0.1, 0.2, 0.3, 1.001, 0.7, 2.334, 0.045, 0.021].map(sale);
    const run = (s: SaleFact[]) => attribute(s, targetMeasure('QUANTITY', []), { mode: 'SHIFT', eligible: new Set(['a', 'b']), shifts, branchMembers: new Map() });
    const seen = new Set<string>();
    for (let k = 0; k < list.length; k++) for (const s of [[...list.slice(k), ...list.slice(0, k)], [...list.slice(k), ...list.slice(0, k)].reverse()]) {
      const r = run(s);
      seen.add(`${r.byMember.get('a')} ${r.total}`);
    }
    expect([...seen]).toEqual(['2.3505 4.701']);
  });
});

describe('prim: yalnız gereken kalemler okunur', () => {
  // Eşleşmeyen kalemler çıkarılınca (garsonlara bölünen fiş bütün kalır) kişilerin payı değişmez.
  const staff = ['a', 'b', 'c'];
  const sales: SaleFact[] = Array.from({ length: 400 }, (_, n) => {
    const own = n % 4 === 0 ? null : staff[n % 3];
    return {
      branchId: 'x',
      soldAt: new Date(Date.UTC(2027, 0, 1 + (n % 5), n % 24)),
      type: n % 17 === 0 ? 'RETURN' : 'SALE',
      total: 1_000 + ((n * 7919) % 50_000),
      staffId: own,
      items: Array.from({ length: 1 + (n % 4) }, (_, k) => ({
        name: `Ürün ${(n * (k + 1)) % 9}`, code: k ? null : `K${n % 5}`, quantity: k === 2 ? 0.75 : 1 + (n % 3), total: (n * 31 * (k + 1)) % 9_000,
        staffId: n % 6 === 0 && k === 1 ? staff[(n / 6) % 3] : own, categories: [`Kat ${(n + k) % 4}`],
      })),
      payments: [{ method: n % 2 ? 'CASH' : 'CARD', amount: 500 + n }, { method: 'CASH', amount: n }],
    };
  });
  const shifts = staff.map((membershipId, i) => ({ membershipId, branchId: 'x', from: new Date(Date.UTC(2027, 0, 1, i * 5)), to: new Date(Date.UTC(2027, 0, 4, 12 + i)) }));
  const rules = [{ match: ['ürün 3', 'K2'], points: 1.5 }, { match: ['Ürün 4'], points: 2 }];
  const plan = (metric: string, scope = 'ALL', kind = 'TARGET') => ({ kind, metric, scope, productMatch: ['ÜRÜN 3', 'k2'], categoryMatch: ['kat 1'], paymentMethods: ['CASH'] }) as never;
  const cases: [string, any][] = [
    ...['REVENUE', 'RECEIPTS', 'QUANTITY', 'SUBSCRIPTIONS'].flatMap((m) => ['ALL', 'PRODUCT', 'CATEGORY'].map((s): [string, any] => [`${m} ${s}`, plan(m, s)])),
    ['REVENUE PAYMENT', plan('REVENUE', 'PAYMENT')], ['RECEIPTS PAYMENT', plan('RECEIPTS', 'PAYMENT')], ['PUAN', plan('REVENUE', 'ALL', 'POINTS')],
  ];
  it.each(cases)('%s', (_, p) => {
    const wanted = measuredItems(p, rules);
    const slim = sales.map((s) => {
      const split = s.items.some((i) => i.staffId && i.staffId !== s.staffId);
      return { ...s, items: s.items.filter((i) => split || !!wanted?.(i)), payments: s.payments!.filter((x) => p.paymentMethods.includes(x.method)) };
    });
    const measure = p.kind === 'POINTS' ? pointsMeasure(rules) : targetMeasure(p.metric, p.productMatch, p);
    const run = (list: SaleFact[], mode: 'SHIFT' | 'BRANCH') => {
      const r = attribute(list, measure, { mode, eligible: new Set(['a', 'b']), shifts, branchMembers: new Map([['x', ['a', 'b']]]) });
      return { a: r.byMember.get('a') ?? 0, b: r.byMember.get('b') ?? 0, u: r.unattributed };
    };
    for (const mode of ['SHIFT', 'BRANCH'] as const) {
      const full = run(sales, mode);
      const lean = run(slim, mode);
      for (const k of ['a', 'b', 'u'] as const) expect(lean[k]).toBeCloseTo(full[k], 6);
    }
    expect(slim.reduce((n, s) => n + s.items.length, 0)).toBeLessThan(sales.reduce((n, s) => n + s.items.length, 0));
  });
});
