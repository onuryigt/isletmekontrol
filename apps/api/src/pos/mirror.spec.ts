import { uncollectedShares, openShares, saleItemsByLine, taxLabelOf, ticketToSale } from './mirror';
import { vatOf } from './money';
import { priceTicket } from './pricing';
import { allocateOpen } from './split';

const opened = new Date('2026-12-13T09:00:00Z');
const closed = new Date('2026-12-13T09:02:00Z');
const ticket = {
  id: 't-1',
  number: 42,
  branchId: 'b-1',
  status: 'PAID' as const,
  orderType: 'TAKEAWAY',
  openedAt: opened,
  closedAt: closed,
  openedByMembershipId: 'm-1',
  openedByName: 'Ayşe Kasa',
  closedByName: 'Ayşe Kasa',
  customerRef: null,
};
const line = (over: Partial<Parameters<typeof ticketToSale>[1][number]> = {}) => ({
  name: 'Latte',
  code: 'LAT',
  productKey: 'c:lat',
  categoryName: 'Kahveler',
  taxRateBp: 1000,
  unitPrice: 9000,
  quantity: 2,
  addedByMembershipId: 'm-1',
  addedByName: 'Ayşe Kasa',
  removedAt: null,
  ...over,
});

describe('adisyon → satış kaydı', () => {
  it('kapanmış adisyon tamamlanmış satış olur; kaldırılan kalem satıra girmez', () => {
    const s = ticketToSale(ticket, [line(), line({ name: 'Su', productKey: 'n:su', code: null, unitPrice: 1500, quantity: 1, taxRateBp: 2000, removedAt: closed })], [
      { kind: 'CASH', name: 'Nakit', amount: 18_000, takenByMembershipId: 'm-1', takenByName: 'Ayşe Kasa', createdAt: closed },
    ], 'Kasa 1');
    expect(s).toMatchObject({
      externalId: 't-1',
      receiptNo: '42',
      status: 'COMPLETED',
      type: 'SALE',
      soldAt: closed,
      total: 18_000,
      taxTotal: 1636,
      orderType: 'TAKEAWAY',
      deviceName: 'Kasa 1',
      staffId: 'm-1',
      channel: 'Satış ekranı',
    });
    expect(s.items).toHaveLength(1);
    expect(s.items[0]).toMatchObject({ name: 'Latte', productKey: 'c:lat', total: 18_000, quantity: 2, taxRateBp: 1000, taxLabel: '%10' });
    expect(s.payments).toEqual([expect.objectContaining({ method: 'CASH', label: 'Nakit', amount: 18_000 })]);
  });

  it('ücretsiz ürün kuponunun satırı ikram raporunun tanıdığı nedeni taşır; öteki kampanya eskisi gibi', () => {
    const l = line({ id: 'l1', promoId: 'p1', promoName: 'Bedava kahve' });
    const pricing = priceTicket([{ ...l, id: 'l1', parentLineId: null, promoAmount: 9_000 }], {});
    const reason = (free: boolean) => ticketToSale({ ...ticket, promoNotes: [{ promotionId: 'p1', name: 'Bedava kahve', applied: true, amount: 9_000, scope: 'LINE', ...(free ? { free } : {}) }] }, [l], [], null, pricing).items[0];
    expect(reason(true)).toMatchObject({ total: 9_000, discountTotal: 9_000, discountName: 'Bedava kahve', discountReason: 'Ücretsiz ürün kuponu' });
    expect(reason(false).discountReason).toBe('Promosyon');
  });

  it('açık adisyon açık satış olur, açılış anında', () => {
    const s = ticketToSale({ ...ticket, status: 'OPEN', closedAt: null }, [line()], [], null);
    expect(s.status).toBe('OPEN');
    expect(s.soldAt).toBe(opened);
    expect(s.payments).toEqual([]);
  });

  it('adisyon kuponunun adı indirim özetine gider, uygulanmayan ve kalem promosyonları karışmaz', () => {
    const promoNotes = [
      { name: 'Deneme kuponu', scope: 'TICKET', applied: true },
      { name: 'Pasif', scope: 'TICKET', applied: false },
      { name: 'Kalem', scope: 'LINE', applied: true },
    ];
    expect(ticketToSale({ ...ticket, promoNotes }, [line()], [], null)).toMatchObject({ discountName: 'Deneme kuponu', discountReason: 'Promosyon' });
  });

  it('KDV etiketi', () => {
    expect(taxLabelOf(1000)).toBe('%10');
    expect(taxLabelOf(2000)).toBe('%20');
    expect(taxLabelOf(100)).toBe('%1');
    expect(taxLabelOf(850)).toBe('%8,5');
  });
});

describe('POS-2 seçimli kalemin satış kaydı', () => {
  const base = { code: null, categoryName: 'Kahveler', taxRateBp: 1000, addedByMembershipId: 'm-1', addedByName: 'Ayşe Kasa', removedAt: null };
  it('ek fiyatlı/stoklu seçenek ayrı satır, fiyatsız seçenek nota; porsiyon adı üst satırda', () => {
    const lines = [
      { ...base, id: 'p', kind: 'ITEM', name: 'Latte (Büyük)', productKey: 'c:lat', unitPrice: 10_500, quantity: 2, note: 'Sıcak olsun' },
      { ...base, id: 'b', parentLineId: 'p', kind: 'PORTION', name: 'Büyük', productKey: 'opt:boy:buyuk', unitPrice: 0, quantity: 2, asSaleLine: false },
      { ...base, id: 'y', parentLineId: 'p', kind: 'OPTION', name: 'Yulaf sütü', productKey: 'opt:sut:yulaf', unitPrice: 1_200, quantity: 2, asSaleLine: true },
      { ...base, id: 'a', parentLineId: 'p', kind: 'OPTION', name: 'Az şekerli', productKey: 'opt:seker:az', unitPrice: 0, quantity: 2, asSaleLine: false },
      { ...base, id: 'k', parentLineId: 'p', kind: 'OPTION', name: 'Ekstra shot', productKey: 'opt:ek:shot', unitPrice: 900, quantity: 4, asSaleLine: true },
    ];
    const sale = ticketToSale(ticket, lines, [], null);
    expect(sale.items.map((i) => [i.name, i.quantity, i.total, i.note ?? null, i.category])).toEqual([
      ['Latte (Büyük)', 2, 21_000, 'Az şekerli · Sıcak olsun', 'Kahveler'],
      ['Yulaf sütü', 2, 2_400, 'Latte (Büyük) seçeneği', 'Kahveler'],
      ['Ekstra shot', 4, 3_600, 'Latte (Büyük) seçeneği', 'Kahveler'],
    ]);
    expect(sale.total).toBe(27_000);
    expect(sale.items.reduce((a, i) => a + i.total, 0)).toBe(sale.total);
  });

  it('set menü başlığı yazılmaz; bileşenler menü içinde, kendi KDV oranıyla', () => {
    const lines = [
      { ...base, id: 's', kind: 'SET', name: 'Öğle menüsü', productKey: 'n:öğle menüsü', unitPrice: 0, quantity: 1 },
      { ...base, id: 'c1', parentLineId: 's', kind: 'COMPONENT', name: 'Burger', productKey: 'n:burger', unitPrice: 29_167, quantity: 1, categoryName: 'Ana yemek' },
      { ...base, id: 'o1', parentLineId: 'c1', kind: 'OPTION', name: 'Az pişmiş', productKey: 'opt:pisme:az', unitPrice: 0, quantity: 1, asSaleLine: false },
      { ...base, id: 'c2', parentLineId: 's', kind: 'COMPONENT', name: 'Kola', productKey: 'n:kola', unitPrice: 5_833, quantity: 1, taxRateBp: 2000, categoryName: 'İçecek' },
    ];
    const sale = ticketToSale(ticket, lines, [], null);
    expect(sale.items.map((i) => [i.name, i.total, i.inBundle, i.taxRateBp, i.note])).toEqual([
      ['Burger', 29_167, true, 1000, 'Öğle menüsü · Az pişmiş'],
      ['Kola', 5_833, true, 2000, 'Öğle menüsü'],
    ]);
    expect(sale.total).toBe(35_000);
  });
});

describe('POS-5 ödemelerin satış kaydı', () => {
  const pricingFor = (lines: { id: string; unitPrice: number; quantity: number; taxRateBp: number }[]) =>
    priceTicket(lines.map((l) => ({ ...l, parentLineId: null })));
  const pay = (over: Record<string, unknown>) => ({ kind: 'CASH' as const, name: 'Nakit', amount: 0, takenByMembershipId: 'm-1', takenByName: 'Ayşe Kasa', createdAt: closed, ...over });

  it('geçmeyen, bekleyen ve silinen ödeme durumuyla yazılır; künye ve kaynak; bahşiş fişte', () => {
    const lines = [line({ id: 'a' })];
    const s = ticketToSale({ ...ticket, tipTotal: 500 }, lines, [
      pay({ kind: 'CARD', name: 'Kredi kartı', amount: 18_000, status: 'FAILED', source: 'TERMINAL' }),
      pay({ kind: 'MEAL_CARD', name: 'Multinet', amount: 5_000, status: 'VOIDED', voidedByName: 'Mine Müdür' }),
      pay({ kind: 'CARD', name: 'Kredi kartı', amount: 18_000, status: 'SUCCESS', source: 'TERMINAL', bankName: 'Sahte Banka', authCode: '123456', cardLast4: '4242' }),
      pay({ kind: 'CASH', amount: 100, status: 'PENDING' }),
    ], 'Kasa 1', pricingFor([{ id: 'a', unitPrice: 9000, quantity: 2, taxRateBp: 1000 }]));
    expect(s.tipTotal).toBe(500);
    expect(s.payments).toEqual([
      expect.objectContaining({ method: 'CARD', state: 'FAILED' }),
      expect.objectContaining({ method: 'MEAL_CARD', removed: true, removedByName: 'Mine Müdür' }),
      expect.objectContaining({ method: 'CARD', amount: 18_000, bankName: 'Sahte Banka', authCode: '123456', cardLast4: '4242', origin: 'Satış ekranı · POS cihazı' }),
      expect.objectContaining({ method: 'CASH', state: 'PENDING' }),
    ]);
    expect(s.payments[2].state).toBeUndefined();
  });

  it('ödenmez tamamen karşılanan kalemi ikram yapar, kısmende tutar düşer; ciroya ve ödemelere girmez', () => {
    const lines = [line({ id: 'a', name: 'Kebap', unitPrice: 30_000, quantity: 1 }), line({ id: 'b', name: 'Tatlı', unitPrice: 10_000, quantity: 1, taxRateBp: 1000 })];
    const pricing = pricingFor([{ id: 'a', unitPrice: 30_000, quantity: 1, taxRateBp: 1000 }, { id: 'b', unitPrice: 10_000, quantity: 1, taxRateBp: 1000 }]);
    const full = ticketToSale(ticket, lines, [pay({ kind: 'UNPAID', name: 'Ödenmez', amount: 40_000, allocation: [{ lineId: 'a', amount: 30_000 }, { lineId: 'b', amount: 10_000 }] })], null, pricing);
    expect(full).toMatchObject({ total: 0, taxTotal: 0, treatTotal: 40_000, payments: [] });
    expect(full.items.map((i) => [i.name, i.treat, i.grossTotal, i.discountName])).toEqual([['Kebap', true, 30_000, 'Ödenmez'], ['Tatlı', true, 10_000, 'Ödenmez']]);
    const part = ticketToSale(ticket, lines, [pay({ amount: 20_000 }), pay({ kind: 'UNPAID', name: 'Ödenmez', amount: 20_000, allocation: [{ lineId: 'a', amount: 15_000 }, { lineId: 'b', amount: 5_000 }] })], null, pricing);
    expect(part.total).toBe(20_000);
    expect(part.items.map((i) => [i.name, i.total, i.treatPart, i.discountTotal, i.discountName])).toEqual([['Kebap', 15_000, 15_000, 0, 'Ödenmez'], ['Tatlı', 5_000, 5_000, 0, 'Ödenmez']]);
    // Fiş özeti ile kalem dökümü aynı ikramı ve indirimi söyler.
    expect(part).toMatchObject({ treatTotal: 20_000, discountTotal: 0 });
    expect(part.discountName ?? null).toBeNull();
    expect(part.items.reduce((a, i) => a + i.total, 0)).toBe(part.total);
    expect(part.payments).toEqual([expect.objectContaining({ method: 'CASH', amount: 20_000 })]);
  });

  it('indirimli adisyon tamamen ödenmez kapanınca indirim ikramın içinde bir kez sayılır; kalemlerle fiş özeti tutar', () => {
    const lines = [line({ id: 'a', unitPrice: 30_000, quantity: 1 }), line({ id: 'b', name: 'Tatlı', unitPrice: 10_000, quantity: 1 })];
    const pricing = priceTicket(lines.map((l) => ({ ...l, id: l.id!, parentLineId: null })), { discountType: 'PERCENT', discountValue: 1000 });
    const full = ticketToSale({ ...ticket, discountName: 'Komşu' }, lines, [pay({ kind: 'UNPAID', name: 'Ödenmez', amount: 36_000, allocation: [{ lineId: 'a', amount: 27_000 }, { lineId: 'b', amount: 9_000 }] })], null, pricing);
    expect(full).toMatchObject({ total: 0, treatTotal: 40_000, discountTotal: 0 });
    expect(full.discountName ?? null).toBeNull();
    // Yalnız biri ödenmez: ödenen kalemin indirimi kalır.
    const part = ticketToSale({ ...ticket, discountName: 'Komşu' }, lines, [pay({ kind: 'UNPAID', name: 'Ödenmez', amount: 27_000, allocation: [{ lineId: 'a', amount: 27_000 }] }), pay({ amount: 9_000 })], null, pricing);
    expect(part).toMatchObject({ total: 9_000, treatTotal: 30_000, discountTotal: 1_000, discountName: 'Komşu' });
    expect(part.items.reduce((n, i) => n + (i.discountTotal ?? 0), 0)).toBe(part.discountTotal);
  });

  it('ödenmeze düşen servis ücreti ikram sayılmaz: ikram, ürünlerin liste değeridir', () => {
    const lines = [line({ id: 'a', unitPrice: 10_000, quantity: 1 })];
    const pricing = priceTicket([{ ...lines[0], id: 'a', parentLineId: null }], { serviceChargeType: 'PERCENT', serviceChargeValue: 1000 });
    const s = ticketToSale(ticket, lines, [pay({ kind: 'UNPAID', name: 'Ödenmez', amount: 11_000, allocation: [{ lineId: 'a', amount: 10_000 }, { lineId: 'SERVICE', amount: 1_000 }] })], null, pricing);
    expect(s).toMatchObject({ total: 0, taxTotal: 0, serviceCharge: 0, treatTotal: 10_000, discountTotal: 0 });
  });

  it('sadakat ödemesi kaleme "Sadakat" indirimi olarak yansır, fiş indirimi artar; silinmiş sadakat ödemesi yansımaz', () => {
    const lines = [line({ id: 'a' })];
    const pricing = pricingFor([{ id: 'a', unitPrice: 9000, quantity: 2, taxRateBp: 1000 }]);
    const s = ticketToSale(ticket, lines, [pay({ kind: 'LOYALTY', name: 'Sadakat', amount: 3_000, allocation: [{ lineId: 'a', amount: 3_000 }] }), pay({ amount: 15_000 })], null, pricing);
    expect(s).toMatchObject({ total: 15_000, discountTotal: 3_000 });
    expect(s.items[0]).toMatchObject({ total: 15_000, discountTotal: 3_000, discountName: 'Sadakat' });
    expect(s.payments).toHaveLength(1);
    const v = ticketToSale(ticket, lines, [pay({ kind: 'LOYALTY', name: 'Sadakat', amount: 3_000, status: 'VOIDED', allocation: [{ lineId: 'a', amount: 3_000 }] })], null, pricing);
    expect(v).toMatchObject({ total: 18_000, discountTotal: 0 });
  });
});

it.each(['UNPAID', 'STAFF_POINTS'] as const)('kupon adı, %s ikramı, sadakat payı ve bahşiş aynı satışa birer kez yansır', kind => {
  const item = line({ id: 'a', quantity: 1, unitPrice: 11000 });
  const pricing = priceTicket([{ ...item, id: 'a', parentLineId: null }], { promoAmount: 1100 });
  const promoNotes = [{ name: 'Örnek kupon', scope: 'TICKET', applied: true }];
  const base = { createdAt: closed, takenByMembershipId: null, takenByName: 'Kasa' };
  const sale = ticketToSale({ ...ticket, promoNotes, tipTotal: 73 }, [item], [
    { ...base, kind: 'LOYALTY', name: 'Puan', amount: 1100, allocation: [{ lineId: 'a', amount: 1100 }] },
    { ...base, kind, name: 'İkram', amount: 2200, allocation: [{ lineId: 'a', amount: 2200 }] },
    { ...base, kind: 'CASH', name: 'Nakit', amount: 6600 },
  ], null, pricing);
  expect(sale).toMatchObject({ total: 6600, taxTotal: 600, discountTotal: 2200, discountName: 'Örnek kupon', discountReason: 'Promosyon', treatTotal: 2200, tipTotal: 73 });
  expect(sale.items[0]).toMatchObject({ total: 6600, grossTotal: 11000, discountTotal: 2200, treatPart: 2200, discountName: 'Sadakat' });
  expect(sale.payments).toEqual([expect.objectContaining({ amount: 6600 })]);
});

it('yalnız kalem kampanyasında indirim özeti de ad ve sebep taşır', () => {
  const item = line({ id: 'a', quantity: 1, unitPrice: 24000, promoName: 'Set indirimi' });
  const pricing = priceTicket([{ ...item, id: 'a', parentLineId: null, promoAmount: 6000 }], {});
  const sale = ticketToSale(ticket, [item], [], null, pricing);
  expect(sale.items[0].discountName).toBe('Set indirimi');
  expect(sale).toMatchObject({ discountName: 'Set indirimi', discountReason: 'Promosyon', discountTotal: 6000 });
});

it('yalnız fiş indirimi paylaştırıldığında adı kalem dökümünde de yer alır', () => {
  const item = line({ id: 'a', quantity: 1, unitPrice: 5000 });
  const pricing = priceTicket([{ ...item, id: 'a', parentLineId: null }], { discountType: 'AMOUNT', discountValue: 500 });
  const sale = ticketToSale({ ...ticket, discountName: 'Sabit indirim' }, [item], [], null, pricing);
  expect(sale.items[0]).toMatchObject({ discountName: 'Sabit indirim', discountTotal: 500 });
});

it('silinen ürün raporu eski seçimi dışarıda tutar, iç içe seçenekleri toplar', () => {
  const root = { quantity: 1, removedAt: closed, removeKind: 'VOID' };
  const rows = [
    line({ ...root, id: 'set', unitPrice: 4000 }),
    line({ ...root, id: 'bileşen', parentLineId: 'set', unitPrice: 0 }),
    line({ ...root, id: 'ek', parentLineId: 'bileşen', unitPrice: 1000 }),
    line({ ...root, id: 'eski', parentLineId: 'set', unitPrice: 500, removedAt: new Date(closed.getTime() - 1000) }),
  ];
  expect(ticketToSale(ticket, rows, [], null).removedItems).toMatchObject([{ total: 5000 }]);
});

describe('kalemlere yansıyan ödemelerin kalan tutara dağılması', () => {
  const pay = (over: Record<string, unknown>) => ({ kind: 'UNPAID' as const, name: 'Ödenmez', amount: 0, takenByMembershipId: null, takenByName: 'Kasa', createdAt: closed, ...over });
  const flat = (lines: { id: string; unitPrice: number; quantity: number; taxRateBp: number; parentLineId?: string | null }[], t = {}) =>
    priceTicket(lines.map((l) => ({ ...l, parentLineId: l.parentLineId ?? null })), t);
  const net = (s: ReturnType<typeof ticketToSale>) => s.items.map((i) => [i.name, i.total]);

  it('eski ödemenin kaleme sığmayan payı öbür kalemlerin kalanından düşer', () => {
    const lines = [line({ id: 'a', name: 'Kebap', unitPrice: 66_400, quantity: 1 }), line({ id: 'c', name: 'Çay', unitPrice: 4_000, quantity: 1 })];
    const s = ticketToSale(ticket, lines, [
      pay({ amount: 33_232, allocation: [{ lineId: 'a', amount: 33_232 }] }),
      pay({ amount: 37_168, allocation: [{ lineId: 'a', amount: 35_056 }, { lineId: 'c', amount: 2_112 }] }),
    ], null, flat(lines as never));
    expect(s).toMatchObject({ total: 0, taxTotal: 0, treatTotal: 70_400 });
    expect(s.items.every((i) => i.treat)).toBe(true);
  });

  it('taşan pay kalemi seçilerek nakit ödenen ürüne en son yazılır', () => {
    const lines = [line({ id: 'a', name: 'Kebap', unitPrice: 10_000, quantity: 1 }), line({ id: 'b', name: 'Tatlı', unitPrice: 10_000, quantity: 1 }), line({ id: 'c', name: 'Çay', unitPrice: 10_000, quantity: 1 })];
    const s = ticketToSale(ticket, lines, [
      pay({ kind: 'CASH', name: 'Nakit', amount: 10_000, lineShares: [{ lineId: 'b', quantity: 1, amount: 10_000 }] }),
      pay({ amount: 14_000, allocation: [{ lineId: 'a', amount: 14_000 }] }),
      pay({ kind: 'CASH', name: 'Nakit', amount: 6_000 }),
    ], null, flat(lines as never));
    expect(net(s)).toEqual([['Kebap', 0], ['Tatlı', 10_000], ['Çay', 6_000]]);
  });

  it('payı olan kalem adisyondan çıkınca pay kaybolmaz', () => {
    const lines = [line({ id: 'a', unitPrice: 10_000, quantity: 1 }), line({ id: 'b', unitPrice: 5_000, quantity: 1, removedAt: closed })];
    const s = ticketToSale(ticket, lines, [pay({ amount: 6_000, allocation: [{ lineId: 'a', amount: 4_000 }, { lineId: 'b', amount: 2_000 }] })], null, flat([lines[0]] as never));
    expect(s.total).toBe(4_000);
  });

  it('özellik: rastgele adisyon ve ödeme sıralarında toplam, KDV ve satırlar kuruşu kuruşuna tutar', () => {
    let seed = 20261223;
    const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
    const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
    const kinds = ['UNPAID', 'STAFF_POINTS', 'LOYALTY', 'ACCOUNT', 'CASH'] as const;
    let special = 0;
    for (let k = 0; k < 1500; k++) {
      const lines: any[] = [];
      const add = () => {
        const id = `l${lines.length}`;
        const quantity = rnd() < 0.3 ? int(50, 3000) / 1000 : int(1, 4);
        lines.push(line({ id, kind: 'ITEM', name: id, productKey: id, unitPrice: int(1, 40_000), quantity, taxRateBp: [100, 1000, 2000][int(0, 2)] }));
        for (let o = int(0, 2); o > 0; o--) lines.push(line({ id: `${id}o${o}`, parentLineId: id, kind: 'OPTION', asSaleLine: true, name: `${id}o${o}`, productKey: `${id}o${o}`, unitPrice: int(0, 2_000), quantity, taxRateBp: 1000 }));
      };
      const t = { ...(rnd() < 0.5 ? { discountType: 'PERCENT', discountValue: int(1, 5000) } : rnd() < 0.3 ? { discountType: 'AMOUNT', discountValue: int(1, 500) } : {}), ...(rnd() < 0.4 ? { serviceChargeType: 'PERCENT', serviceChargeValue: int(100, 1500) } : {}) };
      const pays: any[] = [];
      for (let i = int(1, 3); i > 0; i--) add();
      const count = int(1, 5);
      const live = () => pays.filter((p) => p.status !== 'VOIDED').reduce((a, p) => a + p.amount, 0);
      for (let n = 0; n < count || live() < flat(lines, t).total; n++) {
        const pricing = flat(lines, t);
        const left = pricing.total - live();
        if (left > 0) {
          const amount = n >= count - 1 || rnd() < 0.2 ? left : int(1, left);
          const kind = kinds[int(0, 4)];
          const open = openShares(lines, pays, pricing);
          const allocation = kind === 'CASH' ? null : allocateOpen(amount, open.lines, open.service);
          if (allocation) {
            expect(allocation.reduce((a, x) => a + x.amount, 0)).toBe(amount);
            for (const x of allocation) expect(x.amount).toBeLessThanOrEqual(x.lineId === 'SERVICE' ? open.service : open.lines.find((l) => l.id === x.lineId)!.open);
          }
          pays.push(pay({ kind, name: kind, amount, status: 'SUCCESS', allocation }));
        }
        if (n < count - 1 && rnd() < 0.7) add();
        if (n < count - 1 && rnd() < 0.15 && pays.length) pays[int(0, pays.length - 1)].status = 'VOIDED';
      }
      const pricing = flat(lines, t);
      const sale = ticketToSale(ticket, lines, pays, null, pricing);
      const cut = pays.filter((p) => p.status === 'SUCCESS' && ['UNPAID', 'STAFF_POINTS', 'LOYALTY'].includes(p.kind));
      special += cut.length;
      expect(sale.total).toBe(pricing.total - cut.reduce((a, p) => a + p.amount, 0));
      expect(sale.items.reduce((a, i) => a + i.total, 0) + (sale.serviceCharge ?? 0)).toBe(sale.total);
      // İkram ve indirim: fiş özeti ile kalem dökümü aynı; servis ücretinin puanla ödenen payı yalnız fişte.
      expect(sale.items.reduce((a, i) => a + (i.treat ? i.grossTotal! : (i.treatPart ?? 0)), 0)).toBe(sale.treatTotal);
      const servicePoints = uncollectedShares(lines, pays, pricing).get('SERVICE')?.points ?? 0;
      expect(sale.items.reduce((a, i) => a + (i.discountTotal ?? 0), 0) + servicePoints).toBe(sale.discountTotal);
      for (const i of sale.items) if (!i.treat && i.grossTotal != null) expect(i.total + (i.discountTotal ?? 0) + (i.treatPart ?? 0)).toBe(i.grossTotal);
      expect(sale.items.every((i) => i.total >= 0) && (sale.serviceCharge ?? 0) >= 0).toBe(true);
      if (!pricing.serviceCharge) expect(sale.taxTotal).toBe(sale.items.reduce((a, i) => a + vatOf(i.total, i.taxRateBp!), 0));
      if (sale.total === 0) expect(sale.taxTotal).toBe(0);
      expect(ticketToSale(ticket, lines, pays, null, pricing)).toEqual(sale);
      expect([...saleItemsByLine(lines, pays, pricing).values()].flat().map((i) => i.total)).toEqual(sale.items.map((i) => i.total));
    }
    expect(special).toBeGreaterThan(1500);
  });
});

it('zayi, satışta düşülecek satırları taşır: menünün bileşenleri ve satış satırı olan ekler; rapor satırı tek kalır', () => {
  const root = { quantity: 2, removedAt: closed, removeKind: 'WASTE' };
  const rows = [
    line({ ...root, id: 'set', kind: 'SET', name: 'Menü', productKey: 'p:set', unitPrice: 4000 }),
    line({ ...root, id: 'b', parentLineId: 'set', kind: 'COMPONENT', name: 'Kebap', productKey: 'p:kebap', portionMilli: 1500, unitPrice: 0 }),
    line({ ...root, id: 'ek', parentLineId: 'b', kind: 'OPTION', asSaleLine: true, name: 'Ekmek', productKey: 'p:ekmek', unitPrice: 500 }),
    line({ ...root, id: 'sessiz', parentLineId: 'b', kind: 'OPTION', asSaleLine: false, name: 'Acılı', productKey: 'p:acili', unitPrice: 0 }),
  ];
  const [row, ...rest] = ticketToSale(ticket, rows, [], null).removedItems!;
  expect(rest).toEqual([]);
  expect(row).toMatchObject({ name: 'Menü', quantity: 2, total: 9000 });
  expect(row.parts).toEqual([
    { name: 'Kebap', productKey: 'p:kebap', quantity: 2, portionMilli: 1500 },
    { name: 'Ekmek', productKey: 'p:ekmek', quantity: 2 },
  ]);
  // İçeriği kendisi olan ürün ayrıntı taşımaz; iptal stok düşmez.
  expect(ticketToSale(ticket, [line({ ...root, id: 'tek' })], [], null).removedItems![0].parts).toBeUndefined();
  expect(ticketToSale(ticket, rows.map((r) => ({ ...r, removeKind: 'VOID' })), [], null).removedItems![0].parts).toBeUndefined();
});
