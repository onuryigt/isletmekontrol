import { BadRequestException } from '@nestjs/common';
import { buildTgoSample } from './tgo-sample';

const input = { platform: 'GETIR' as const, storeId: '101', productId: '202', supplierId: '303', price: 12345 };

describe('TGO yerel örnek sipariş gövdesi', () => {
  it.each([['GETIR', 'Galaxy'], ['TRENDYOL', 'TrendyolGo']] as const)('%s için yalnız bir düz ürün ve doğru uygulama', (platform, appName) => {
    const sample = buildTgoSample({ ...input, platform });
    expect(sample.appName).toBe(appName);
    expect(sample.store).toEqual({ deliveryType: 'GO', storeId: 101, supplierId: 303 });
    expect(sample.lines).toEqual([{
      ingredientOptions: { include: [], exclude: [] }, modifierProducts: [],
      product: { productId: 202, productName: 'Örnek ürün' }, quantity: 1,
    }]);
    expect(sample.coupon).toEqual({});
    expect(sample.promotions).toEqual([]);
    expect(sample.payment).toEqual({
      isPaidWithMealCard: false, mealCardType: '', isCashOnDeliveryPaid: true, onDeliveryPaymentType: 'CASH',
    });
    expect(String(sample.address.phone)).toMatch(/^\d{10}$/);
    expect(sample.address.email).toMatch(/\.invalid$/);
    expect(sample.isStorePickupSelected).toBe(false);
    expect(JSON.parse(JSON.stringify(sample))).toEqual(sample);
  });

  it('yerel fiyat ve istenmeyen müşteri, ücret veya erişim alanlarını dış gövdeye kopyalamaz', () => {
    const network = jest.spyOn(global, 'fetch').mockRejectedValue(new Error('Ağ kapalı'));
    try {
      const extra = { ...input, price: 1, quantity: 2, key: 'sentetik', customer: { customerFirstName: 'Dış' },
        payment: { onDeliveryPaymentType: 'CARD' }, address: { phone: '000' } };
      expect(buildTgoSample(extra)).toEqual(buildTgoSample(input));
      expect(network).not.toHaveBeenCalled();
    } finally {
      network.mockRestore();
    }
  });

  it.each(['storeId', 'supplierId', 'productId'])('%s için belirsiz veya hassasiyet kaybettiren değerleri reddeder', key => {
    for (const value of ['0', '', ' 1', '01', '1.0', '1e2', '-1', '9007199254740993', '1\n', 1, null]) {
      expect(() => buildTgoSample({ ...input, [key]: value })).toThrow(BadRequestException);
    }
  });

  it('farklı bir kanalı veya geçersiz kuruş tutarını gerçek bir seçime dönüştürmez', () => {
    expect(() => buildTgoSample({ ...input, platform: 'MIGROS' as never })).toThrow(BadRequestException);
    for (const price of [-1, 0, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => buildTgoSample({ ...input, price })).toThrow(BadRequestException);
    }
  });
});
