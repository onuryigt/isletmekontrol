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

  it('KDV etiketi', () => {
    expect(taxLabelOf(1000)).toBe('%10');
    expect(taxLabelOf(2000)).toBe('%20');
    expect(taxLabelOf(100)).toBe('%1');
    expect(taxLabelOf(850)).toBe('%8,5');
  });
});
