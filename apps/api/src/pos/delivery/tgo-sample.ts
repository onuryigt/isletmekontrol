import { BadRequestException } from '@nestjs/common';

type SampleInput = {
  platform: 'GETIR' | 'TRENDYOL';
  storeId: string;
  productId: string;
  supplierId: string;
  /** Yerel katalogdaki birim fiyat, kuruş. */
  price: number;
};

function numericId(value: string) {
  if (typeof value !== 'string' || !/^[1-9]\d{0,15}$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new BadRequestException('Mağaza, ürün ve satıcı kimliklerini pozitif tam sayı olarak girin.');
  }
  return Number(value);
}

/**
 * TGO "Test Siparişi Oluşturma" örneğinin yalnızca istek gövdesi.
 * Kimlik bilgisi, ağ çağrısı, kayıt veya tahsilat içermez.
 * Düz ürünün fiyatını sağlayıcı kendi menüsünden belirler. Belgede price
 * yalnız ilave malzemeler ve değiştiriciler için var. Yerel kuruş değeri
 * ana ürüne veya indirim alanlarına yazılmaz.
 */
export function buildTgoSample(input: SampleInput) {
  if (input?.platform !== 'GETIR' && input?.platform !== 'TRENDYOL') {
    throw new BadRequestException('Örnek sipariş yalnız GetirYemek ve Trendyol Yemek içindir.');
  }
  if (!Number.isSafeInteger(input.price) || input.price <= 0) {
    throw new BadRequestException('Ürün fiyatını pozitif tam kuruş olarak girin.');
  }

  return {
    appName: input.platform === 'GETIR' ? 'Galaxy' : 'TrendyolGo',
    // Gerçek kişiye ulaşmayan örnek adres, telefon ve e-posta.
    address: {
      addressDescription: 'Yerel test, teslimat yapılmaz',
      addressText: 'Örnek Sokak', apartmentNumber: 1, doorNumber: 1, floor: 1,
      city: 'Test', district: 'Test', neighborhood: 'Örnek Mahalle', company: 'Örnek İşletme',
      latitude: 0, longitude: 0, phone: 1000000000, email: 'ornek@example.invalid', pinCode: '000000000',
    },
    isStorePickupSelected: false,
    customer: { customerFirstName: 'Örnek', customerLastName: 'Müşteri', note: 'Test siparişi, hazırlamayın.' },
    lines: [{
      ingredientOptions: { exclude: [], include: [] },
      modifierProducts: [],
      product: { productId: numericId(input.productId), productName: 'Örnek ürün' },
      quantity: 1,
    }],
    store: { deliveryType: 'GO', storeId: numericId(input.storeId), supplierId: numericId(input.supplierId) },
    coupon: {},
    promotions: [],
    payment: {
      isPaidWithMealCard: false, mealCardType: '',
      isCashOnDeliveryPaid: true, onDeliveryPaymentType: 'CASH',
    },
  };
}
