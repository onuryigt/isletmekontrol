import { taxLabelOf, ticketToSale } from './mirror';
import { priceTicket } from './pricing';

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
    expect(part.items.map((i) => [i.name, i.total, i.discountName])).toEqual([['Kebap', 15_000, 'Ödenmez'], ['Tatlı', 5_000, 'Ödenmez']]);
    expect(part.items.reduce((a, i) => a + i.total, 0)).toBe(part.total);
    expect(part.payments).toEqual([expect.objectContaining({ method: 'CASH', amount: 20_000 })]);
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
  expect(sale.items[0].total).toBe(sale.total);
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
