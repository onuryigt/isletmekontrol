import { BadRequestException } from '@nestjs/common';
import { exampleTgoPackage, parseTgoPackage } from './tgo-package';

const store = '153';
const sample = () => exampleTgoPackage(store);
const parse = (patch: object) => parseTgoPackage({ ...sample(), ...patch }, store);

describe('Trendyol Go yemek paketi önizlemesi', () => {
  it('yalnızca izinli alanları çıkarır ve lineItemId adedini sayar', () => {
    const result = parse({
      storeId: 153, customer: { firstName: 'Özel' }, address: { address1: 'Gizli', pinCode: '11111' },
      customerNote: 'Not', orderId: 'farklı kimlik',
    });
    expect(result).toEqual({
      id: 'a'.repeat(64), storeId: store, status: 'Created', total: 25050,
      lines: [{ productId: '101', quantity: 2 }], courier: 'PLATFORM', payment: 'ONLINE',
    });
  });

  it.each(['Created', 'Picking', 'Invoiced', 'Shipped', 'Delivered', 'Cancelled', 'UnSupplied'])('%s korunur', packageStatus => {
    expect(parse({ packageStatus }).status).toBe(packageStatus);
  });

  it('kendi kuryesi, gel-al ve kapıda ödeme modelini ayırır', () => {
    const base = { deliveryType: 'STORE', totalDeliveryPrice: 15.99 };
    const pay = { paymentType: 'PAY_WITH_ON_DELIVERY' };
    expect(parse({ ...base, storePickupSelected: null, payment: { ...pay, onDelivery: 'CASH' } }))
      .toMatchObject({ courier: 'OWN', payment: 'CASH', total: 25050 });
    expect(parse({ ...base, storePickupSelected: true, payment: { ...pay, onDelivery: { paymentType: 'CARD' } } }))
      .toMatchObject({ courier: 'PICKUP', payment: 'CARD' });
  });

  it('aynı ürün farklı satırlarda bulunabilir, aynı birim iki kere sayılamaz', () => {
    const [line] = sample().lines;
    const [a, b] = line.items;
    const split = (second: object) => parse({ lines: [{ ...line, items: [a] }, { ...line, items: [second] }] });
    expect(split(b).lines.map(l => l.quantity)).toEqual([1, 1]);
    expect(() => split({ ...b, lineItemId: String(a.lineItemId) })).toThrow(BadRequestException);
    expect(() => split({ ...b, packageItemId: a.packageItemId })).toThrow(BadRequestException);
    expect(() => split({ ...b, isCancelled: true })).toThrow(BadRequestException);
  });

  it('ondalık tutarı kuruşa çevirir ve tutarsız birim fiyatı reddeder', () => {
    const [line] = sample().lines;
    const small = { ...line, price: 0.29, unitSellingPrice: '0.29' };
    expect(parse({ lines: [small], totalPrice: 0.58 }).total).toBe(58);
    for (const unitSellingPrice of ['0.2901', '0,29', 0.28, -0.29, 21474836.48, null]) {
      expect(() => parse({ lines: [{ ...small, unitSellingPrice }], totalPrice: 0.58 })).toThrow(BadRequestException);
    }
  });

  it('yanlış mağaza, bilinmeyen veri ve desteklenmeyen ödemede adresi hataya taşımaz', () => {
    for (const patch of [
      { storeId: 154 }, { storeId: '0153' }, { id: 'x'.repeat(63) }, { id: 'a'.repeat(63)+'-' },
      { packageStatus: 'unknown' }, { totalPrice: '250.501' }, { totalPrice: Infinity }, { totalPrice: '2.505e2' },
      { currency: 'USD' }, { lines: [] }, { lines: [{ ...sample().lines[0], items: [] }] },
      { deliveryType: 'OTHER' }, { storePickupSelected: true }, { storePickupSelected: 'false' },
      { payment: { paymentType: 'OTHER' } }, { payment: { paymentType: 'PAY_WITH_ON_DELIVERY', onDelivery: 'SETCARD_CARD' } },
      { payment: { paymentType: 'PAY_WITH_CARD', onDelivery: 'CASH' } },
      { payment: { paymentType: 'PAY_WITH_CARD', mealCard: {} } },
    ]) {
      expect(() => parse({ ...patch, address: { address1: 'Gizli adres' } })).toThrow(/^Trendyol Go yemek paketi doğrulanamadı\.$/);
    }
  });
});
