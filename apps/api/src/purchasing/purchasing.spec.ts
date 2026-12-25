import { addDays, compareInvoice, isoWeekday, nextDeliveries, orderNo, requestNo, scorecard, statusAfterReceipt, suggest, SuggestionInput } from './purchasing';

const base = (over: Partial<SuggestionInput> = {}): SuggestionInput => ({
  stock: 4,
  incoming: 0,
  critical: 5,
  max: null,
  daily: 2,
  recentDaily: 2,
  historyDays: 28,
  today: '2027-03-01',
  delivery: { first: '2027-03-02', next: '2027-03-05', fromSchedule: true },
  supplierName: 'Toptancı',
  unit: 'kg',
  wholeUnits: false,
  ...over,
});

describe('teslim takvimi', () => {
  it('takvim yoksa ertesi gün ve kapsama günü sonrası', () => {
    expect(nextDeliveries('2027-03-01', null, 7)).toEqual({ first: '2027-03-02', next: '2027-03-09', fromSchedule: false });
  });

  it('teslim günlerine ve hazırlık süresine göre ilk ve sonraki teslim', () => {
    const today = '2027-03-01';
    const wd = isoWeekday(today);
    const tue = ((wd % 7) + 1) as number; // yarının haftanın günü
    const r = nextDeliveries(today, { weekdays: [tue, ((tue + 2) % 7) + 1], leadDays: 1 }, 7);
    expect(r.fromSchedule).toBe(true);
    expect(r.first).toBe(addDays(today, 1));
    expect(r.next).toBe(addDays(today, 4));
  });

  it('hazırlık süresi teslim gününü sonraki haftaya iter', () => {
    const today = '2027-03-01';
    const r = nextDeliveries(today, { weekdays: [isoWeekday(today)], leadDays: 2 }, 7);
    expect(r.first).toBe(addDays(today, 7));
    expect(r.next).toBe(addDays(today, 14));
  });
});

describe('sipariş önerisi', () => {
  it('kritik altında: hedef kritik + sonraki teslime kadar tüketim, gerekçeli', () => {
    const s = suggest(base())!;
    // Teslimde kalan 4 - 2*1 = 2; hedef 5 + 2*3 = 11; öneri 9
    expect(s.projected).toBe(2);
    expect(s.target).toBe(11);
    expect(s.quantity).toBe(9);
    expect(s.urgency).toBe('CRITICAL');
    expect(s.why.join(' ')).toContain('günlük ortalama 2 kg');
    expect(s.why.join(' ')).toContain('Hedef: kritik seviye + 3 günlük tüketim = 11 kg');
  });

  it('azami seviye varsa hedef odur; yoldaki sipariş hesaba katılır', () => {
    const s = suggest(base({ max: 20, incoming: 3 }))!;
    expect(s.projected).toBe(5);
    expect(s.quantity).toBe(15);
    expect(s.why.some((w) => w.includes('yolda'))).toBe(true);
  });

  it('yeterli stokta öneri yok', () => {
    expect(suggest(base({ stock: 50 }))).toBeNull();
  });

  it('seviye ve tüketim yoksa öneri yok', () => {
    expect(suggest(base({ critical: null, daily: 0, recentDaily: 0 }))).toBeNull();
  });

  it('adetli üründe tam sayıya yukarı yuvarlar', () => {
    const s = suggest(base({ daily: 1.3, recentDaily: 1.3, wholeUnits: true, unit: 'ad' }))!;
    expect(Number.isInteger(s.quantity)).toBe(true);
  });

  it('tüketim sapmasını, eksi stoku ve eksik tedarikçiyi uyarır', () => {
    const s = suggest(base({ stock: -1, recentDaily: 4, supplierName: null }))!;
    expect(s.deviations.join(' ')).toContain('%100 üstünde');
    expect(s.deviations.join(' ')).toContain('eksiye');
    expect(s.deviations.join(' ')).toContain('tedarikçi bulunamadı');
  });

  it('takvim girilmemişse varsayımı açıkça yazar', () => {
    const s = suggest(base({ delivery: { first: '2027-03-02', next: '2027-03-09', fromSchedule: false } }))!;
    expect(s.why.join(' ')).toContain('Teslim takvimi girilmemiş');
  });
});

describe('fatura karşılaştırması', () => {
  const order = [
    { productId: 'a', name: 'Un', unit: 'kg', ordered: 10, received: 8, orderPrice: 2000 },
    { productId: 'b', name: 'Şeker', unit: 'kg', ordered: 5, received: 5, orderPrice: 3000 },
  ];

  it('teslim varsa faturayı teslim alınana göre karşılaştırır, fiyat toleransı uygular', () => {
    const r = compareInvoice(
      order,
      [
        { productId: 'a', name: 'Un', quantity: 10, unitPrice: 2000 },
        { productId: 'b', name: 'Şeker', quantity: 5, unitPrice: 3100 },
      ],
      20,
      true,
    );
    const un = r.rows.find((x) => x.productId === 'a')!;
    const seker = r.rows.find((x) => x.productId === 'b')!;
    expect(un.quantityDiff).toBe(2);
    expect(un.flags).toEqual(['QTY']);
    expect(seker.priceDiffPermille).toBe(33);
    expect(seker.flags).toEqual(['PRICE']);
    expect(r.quantityDiff).toBe(true);
    expect(r.priceDiff).toBe(true);
    expect(r.coverage).toBe(1);
  });

  it('tolerans içindeki fiyat farkı ve tam miktar fark sayılmaz', () => {
    const r = compareInvoice(order.slice(1), [{ productId: 'b', name: 'Şeker', quantity: 5, unitPrice: 3050 }], 20, true);
    expect(r.quantityDiff).toBe(false);
    expect(r.priceDiff).toBe(false);
  });

  it('siparişte olmayan ve faturada olmayan kalemleri işaretler', () => {
    const r = compareInvoice(order, [{ productId: 'c', name: 'Tuz', quantity: 1, unitPrice: 500 }, { productId: null, name: 'Nakliye', quantity: 1, unitPrice: 10000 }], 20, false);
    expect(r.rows.filter((x) => x.flags.includes('NOT_INVOICED'))).toHaveLength(2);
    expect(r.rows.filter((x) => x.flags.includes('NOT_ORDERED'))).toHaveLength(2);
    expect(r.coverage).toBe(0);
  });
});

describe('tedarikçi karnesi', () => {
  it('zamanında teslim, karşılama, eksik teslim ve fiyat sapması', () => {
    const c = scorecard([
      { orderDate: '2027-03-01', expectedDate: '2027-03-03', firstReceipt: '2027-03-03', done: true, lines: [{ ordered: 10, received: 10 }], priceDeviations: [0] },
      { orderDate: '2027-03-05', expectedDate: '2027-03-06', firstReceipt: '2027-03-08', done: true, lines: [{ ordered: 10, received: 6 }], priceDeviations: [100] },
    ]);
    expect(c.onTime).toBe(1);
    expect(c.late).toBe(1);
    expect(c.onTimeRate).toBe(0.5);
    expect(c.fillRate).toBe(0.8);
    expect(c.shortOrders).toBe(1);
    expect(c.avgPriceDeviationPermille).toBe(50);
    expect(c.avgLeadDays).toBe(2.5);
    // 0.5*0.4 + 0.8*0.4 + 0.5*0.2 = 0.62
    expect(c.score).toBe(62);
    expect(c.grade).toBe('C');
  });

  it('veri yoksa puan yok', () => {
    expect(scorecard([]).score).toBeNull();
  });

  it('geri çevrilen mal oranı ve puanı etkiler; yerine gelmeyen mal iki kez düşülmez', () => {
    const order = (received: number, rejected: number) => ({ orderDate: '2027-03-01', expectedDate: '2027-03-03', firstReceipt: '2027-03-03', done: true, lines: [{ ordered: 10, received, rejected }], rejectedLines: rejected ? 1 : 0, priceDeviations: [] });
    expect(scorecard([order(10, 0)])).toMatchObject({ rejectRate: 0, rejectedLines: 0, score: 100 });
    // Yerine gelmedi: karşılama 0.8, ret 0.2; tek kez düşer.
    expect(scorecard([order(8, 2)])).toMatchObject({ fillRate: 0.8, rejectRate: 0.2, rejectedLines: 1, score: 92 });
    // Yerine geldi: karşılama tam ama bozuk mal gönderdiği puanda görünür.
    expect(scorecard([order(10, 10)])).toMatchObject({ fillRate: 1, rejectRate: 0.5, score: 80 });
    // Kabul edilir hiç mal getirmemiş tedarikçi zamanında getirmiş sayılmaz.
    expect(scorecard([{ ...order(0, 10), firstReceipt: null }])).toMatchObject({ onTimeRate: null, rejectRate: 1, score: 20, grade: 'D' });
  });
});

describe('teslim sonrası durum ve numaralar', () => {
  it('kısmi, tam ve hiç teslim', () => {
    expect(statusAfterReceipt([{ quantity: 10, received: 4 }], 'SENT')).toBe('PARTIAL');
    expect(statusAfterReceipt([{ quantity: 10, received: 10 }, { quantity: 2, received: 3 }], 'SENT')).toBe('RECEIVED');
    expect(statusAfterReceipt([{ quantity: 10, received: 0 }], 'APPROVED')).toBe('APPROVED');
  });

  it('numara biçimi', () => {
    expect(orderNo(12)).toBe('S-00012');
    expect(requestNo(3)).toBe('T-00003');
  });
});
