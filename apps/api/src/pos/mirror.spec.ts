import { taxLabelOf, ticketToSale } from './mirror';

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
