/**
 * Satış derinliği (38. aşama) saf birimleri: kasa gönderiminin ve Kardo
 * adisyonunun ek alanları ortak biçime nasıl çevrilir; satış türü ve ikram.
 */
import { kardoReceiptToSale } from '../pos-hub/adapters/kardo';
import { PushSaleDto } from './dto';
import { normalizePush } from './ingest';
import { isOpenText, labelKeyOf, orderTypeOf, tableKeyOf } from './normalized';
import { treatTotalOf } from './sales-writer';

const BR = '22222222-2222-2222-2222-222222222222';

describe('satış derinliği: ortak biçim', () => {
  it('satış türü kasadaki addan çıkarılır; tanınmayan ad boş kalır', () => {
    expect(orderTypeOf('Paket Servis')).toBe('DELIVERY');
    expect(orderTypeOf('delivery')).toBe('DELIVERY');
    expect(orderTypeOf('Gel Al')).toBe('TAKEAWAY');
    expect(orderTypeOf('Masa')).toBe('DINE_IN');
    expect(orderTypeOf('Bilinmeyen')).toBeNull();
    expect(orderTypeOf(null)).toBeNull();
  });

  it('masa ve etiket anahtarları yazım farkına bakmaz', () => {
    expect(tableKeyOf('Bahçe', 'B4')).toBe(tableKeyOf(' bahçe ', 'b4'));
    expect(tableKeyOf(null, 'B4')).not.toBe(tableKeyOf('Bahçe', 'B4'));
    expect(tableKeyOf('Bahçe', ' ')).toBeNull();
    expect(labelKeyOf('Kasa 1')).toBe(labelKeyOf('KASA 1 '));
    expect(isOpenText('Açık')).toBe(true);
    expect(isOpenText('Kapalı')).toBe(false);
  });

  it('gönderim: silinen kalem ayrı listeye gider, ikram ve ek alanlar taşınır, eski gönderim değişmez', () => {
    const dto = {
      externalId: 'X1',
      soldAt: '2026-12-10T12:30:00+03:00',
      total: 290,
      table: 'B4',
      tableSection: 'Bahçe',
      guestCount: 3,
      channel: 'Paket',
      tip: 20,
      serviceCharge: 10,
      device: 'Kasa 1',
      businessDate: '2026-12-09',
      items: [
        { name: 'Latte', quantity: 2, unitPrice: 80 },
        { name: 'Su', quantity: 1, unitPrice: 20, treat: true },
        { name: 'Çay', quantity: 1, unitPrice: 30, removed: true, removeReason: 'Yanlış', removedBy: { name: 'Ali' } },
        { name: 'Tost', quantity: 1, unitPrice: 90, waste: true, sentToKitchen: true },
      ],
      payments: [
        { method: 'Kredi Kartı', amount: 290, bank: 'Banka A', authCode: 'A1', cardLast4: '1234' },
        { method: 'Kredi Kartı', amount: 290, status: 'FAILED' },
      ],
    } as PushSaleDto;
    const s = normalizePush(dto, BR);
    expect(s.items.map((i) => i.name)).toEqual(['Latte', 'Su']);
    expect(s.items[1]).toMatchObject({ treat: true });
    expect(s.removedItems).toEqual([
      expect.objectContaining({ name: 'Çay', total: 3000, waste: false, reason: 'Yanlış', removedByName: 'Ali' }),
      expect.objectContaining({ name: 'Tost', total: 9000, waste: true, sentToKitchen: true }),
    ]);
    expect(s).toMatchObject({ tableName: 'B4', tableSection: 'Bahçe', guestCount: 3, channel: 'Paket', orderType: 'DELIVERY', tipTotal: 2000, serviceCharge: 1000, deviceName: 'Kasa 1', businessDate: '2026-12-09' });
    expect(s.payments[0]).toMatchObject({ bankName: 'Banka A', authCode: 'A1', cardLast4: '1234' });
    expect(s.payments[1]).toMatchObject({ state: 'FAILED' });
    expect(treatTotalOf(s)).toBe(2000);

    const plain = normalizePush({ externalId: 'X2', soldAt: '2026-12-10T12:30:00+03:00', total: 100 } as PushSaleDto, BR);
    expect(plain).toMatchObject({ status: 'COMPLETED', type: 'SALE', total: 10000 });
    expect(plain.removedItems ?? []).toEqual([]);
    expect(plain.tableName ?? null).toBeNull();
    expect(normalizePush({ externalId: 'X3', soldAt: '2026-12-10T12:30:00+03:00', total: 100, status: 'OPEN' } as PushSaleDto, BR).status).toBe('OPEN');
  });

  it('çekme (Kardo): ek alanlar varsa okunur, iptal satırı silinen kaleme dönüşür', () => {
    const s = kardoReceiptToSale(
      {
        id: 'r-9',
        status: 'closed',
        check_no: 9,
        closed_at: '2026-12-10T12:30:00Z',
        opened_at: '2026-12-10T11:40:00Z',
        total_amount: 160,
        table_name: 'B4',
        section_name: 'Bahçe',
        customer_count: 3,
        channel: 'Paket Servis',
        device_name: 'Kasa 1',
        items: [
          { product_id: 5, name: 'Latte', amount: 2, unit_price: 80, canceled: false },
          { product_id: 6, name: 'Su', amount: 1, unit_price: 20, canceled: false, is_complimentary: true },
          { product_id: 9, name: 'Tost', amount: 1, unit_price: 95, canceled: true, cancel_reason: 'Yandı', is_waste: true, canceled_by: { id: 8, name: 'Ayşe' } },
        ],
        payments: [{ amount: 160, status: 'success', payment_method: { name: { tr: 'Kredi Kartı' }, system_type: 'credit_card' }, bank_name: 'Banka A', auth_code: 'Z9' }],
      },
      BR,
      () => null,
    )!;
    expect(s).toMatchObject({ tableName: 'B4', tableSection: 'Bahçe', guestCount: 3, channel: 'Paket Servis', orderType: 'DELIVERY', deviceName: 'Kasa 1' });
    expect(s.openedAt?.toISOString()).toBe('2026-12-10T11:40:00.000Z');
    expect(s.items).toHaveLength(2);
    expect(s.items[1]).toMatchObject({ name: 'Su', treat: true });
    expect(s.removedItems).toEqual([expect.objectContaining({ name: 'Tost', total: 9500, waste: true, reason: 'Yandı', removedByName: 'Ayşe' })]);
    expect(s.payments[0]).toMatchObject({ method: 'CARD', amount: 16000, bankName: 'Banka A', authCode: 'Z9' });
  });
});
