import { cappedDiscount, discountAmount, percentOf, priceTicket, serviceChargeAmount } from './pricing';

const line = (id: string, unitPrice: number, quantity = 1, extra: object = {}) => ({ id, parentLineId: null, unitPrice, quantity, taxRateBp: 1000, ...extra });

describe('POS-4 fiyatlama', () => {
  it('indirimsiz adisyon: toplam ve KDV düz toplamla aynı', () => {
    const p = priceTicket([line('a', 10_000, 2), line('b', 5_000)]);
    expect(p.subtotal).toBe(25_000);
    expect(p.total).toBe(25_000);
    expect(p.discountTotal).toBe(0);
    expect(p.taxTotal).toBe(2273); // 25.000 içindeki %10 KDV
  });

  it('kalem indirimi alt satırlara paylaştırılır, toplam kuruşu kuruşuna tutar', () => {
    const p = priceTicket([line('a', 10_000, 1, { discountType: 'PERCENT', discountValue: 1000 }), { ...line('opt', 2_000), parentLineId: 'a' }, line('b', 3_333)]);
    expect(p.tops.get('a')!.lineDiscount).toBe(1200);
    expect(p.lines.get('a')!.lineDiscount + p.lines.get('opt')!.lineDiscount).toBe(1200);
    expect(p.total).toBe(12_000 - 1200 + 3_333);
  });

  it('ikram kalem ve alt satırlarını 0 yapar; liste değeri ayrı', () => {
    const p = priceTicket([line('a', 10_000, 1, { treat: true, discountType: 'PERCENT', discountValue: 5000 }), { ...line('opt', 500), parentLineId: 'a' }, line('b', 1_000)]);
    expect(p.treatTotal).toBe(10_500);
    expect(p.total).toBe(1_000);
    expect(p.lineDiscountTotal).toBe(0);
  });

  it('adisyon indirimi kalem indiriminden sonraki tutara uygulanır', () => {
    const p = priceTicket([line('a', 10_000, 1, { discountType: 'AMOUNT', discountValue: 2_000 }), line('b', 10_000)], { discountType: 'PERCENT', discountValue: 1000 });
    expect(p.ticketDiscount).toBe(1_800);
    expect(p.discountTotal).toBe(3_800);
    expect(p.total).toBe(16_200);
  });

  it('tutar indirimi tabandan büyükse tabana kırpılır', () => {
    expect(discountAmount(1_000, 'AMOUNT', 5_000)).toBe(1_000);
    expect(discountAmount(1_000, 'PERCENT', 20_000)).toBe(1_000);
    expect(discountAmount(0, 'PERCENT', 1000)).toBe(0);
  });

  it('servis ücreti: yüzde, sabit ve kişi başı; KDV oranlara paylaştırılır', () => {
    expect(serviceChargeAmount(20_000, 'PERCENT', 1000, null)).toBe(2_000);
    expect(serviceChargeAmount(20_000, 'FIXED', 1_500, null)).toBe(1_500);
    expect(serviceChargeAmount(20_000, 'PER_GUEST', 1_000, 4)).toBe(4_000);
    expect(serviceChargeAmount(0, 'FIXED', 1_500, null)).toBe(0);
    const p = priceTicket([line('a', 10_000), { ...line('b', 10_000), taxRateBp: 2000 }], { serviceChargeType: 'PER_GUEST', serviceChargeValue: 1_000, guestCount: 3 });
    expect(p.serviceCharge).toBe(3_000);
    expect(p.total).toBe(23_000);
    // 1.500 %10'luk + 1.500 %20'lik pay
    expect(p.serviceChargeTax).toBe(136 + 250);
  });

  // POS-4b: kişi sayısı bilinmeden kişi başı ücret uygulanmaz (eskiden 1 kişi sayılıyordu); kişi sayısı girilince uygulanır.
  it('kişi sayısı yokken kişi başı servis ücreti 0 kalır ve "kişi sayısı gerekli" işaretlenir', () => {
    const p = priceTicket([line('a', 10_000)], { serviceChargeType: 'PER_GUEST', serviceChargeValue: 1_000 });
    expect(p.serviceCharge).toBe(0);
    expect(p.total).toBe(10_000);
    expect(p.guestCountMissing).toBe(true);
    expect(serviceChargeAmount(20_000, 'PER_GUEST', 1_000, null)).toBe(0);
    expect(priceTicket([line('a', 10_000)], { serviceChargeType: 'PER_GUEST', serviceChargeValue: 1_000, guestCount: 2 }).serviceCharge).toBe(2_000);
  });

  it('indirim türünün en çok tutarı yüzde indirimi sınırlar', () => {
    expect(cappedDiscount(50_000, 'PERCENT', 2_000, 5_000)).toEqual({ amount: 5_000, capped: true });
    expect(cappedDiscount(10_000, 'PERCENT', 2_000, 5_000)).toEqual({ amount: 2_000, capped: false });
    expect(cappedDiscount(50_000, 'PERCENT', 2_000, null)).toEqual({ amount: 10_000, capped: false });
    // Tutar türünde sınır anlamsız: tutar zaten sabittir.
    expect(cappedDiscount(50_000, 'AMOUNT', 7_000, 5_000)).toEqual({ amount: 7_000, capped: false });
  });

  it('sepet değişince kalemin ve adisyonun yüzde indirimi üst sınırı aşmaz, taban küçülünce oran korunur', () => {
    const d = { discountType: 'PERCENT', discountValue: 2000, discountMaxAmount: 5000 };
    expect(priceTicket([line('a', 10_000, 4, d)], d)).toMatchObject({ lineDiscountTotal: 5000, ticketDiscount: 5000, total: 30_000 });
    expect(priceTicket([line('a', 10_000, 1, d)], d)).toMatchObject({ lineDiscountTotal: 2000, ticketDiscount: 1600, total: 6400 });
    expect(priceTicket([line('a', 1000, 1, { ...d, discountMaxAmount: 0 })]).discountTotal).toBe(0);
  });

  it('yüzde oranı yukarı yuvarlanır (limit karşılaştırması)', () => {
    expect(percentOf(1001, 10_000)).toBe(11);
    expect(percentOf(1000, 10_000)).toBe(10);
    expect(percentOf(5, 0)).toBe(100);
  });
});

describe('teslimat ücreti satırı', () => {
  const food = { id: 'a', parentLineId: null, unitPrice: 10_000, quantity: 1, taxRateBp: 1000 };
  const fee = { id: 'f', parentLineId: null, unitPrice: 3_000, quantity: 1, taxRateBp: 2000, kind: 'FEE' };
  it('indirim, adisyon promosyonu ve servis ücreti yalnız ürünlere uygulanır; ücret ve KDV\'si değişmez', () => {
    const p = priceTicket([food, fee], { discountType: 'PERCENT', discountValue: 1000, promoAmount: 1_000, serviceChargeType: 'PERCENT', serviceChargeValue: 1000 });
    expect(p.lines.get('f')).toMatchObject({ net: 3_000, tax: 500, promo: 0, ticketDiscount: 0 });
    expect(p.lines.get('a')!.net).toBe(8_100);
    expect(p.serviceCharge).toBe(810);
    expect(p.total).toBe(8_100 + 3_000 + 810);
  });
  it('indirim ürün tutarını aşsa da ücrete taşmaz', () => {
    const p = priceTicket([food, fee], { discountType: 'AMOUNT', discountValue: 50_000 });
    expect(p.total).toBe(3_000);
  });
});
