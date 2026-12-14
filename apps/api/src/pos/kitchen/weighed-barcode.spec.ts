import { ean13Valid, parseWeighedBarcode, weighedQuantity } from './weighed-barcode';

/** 12 haneye denetim hanesini ekler. */
function withCheck(d12: string) {
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(d12[i]) * (i % 2 === 0 ? 1 : 3);
  return d12 + String((10 - (sum % 10)) % 10);
}

describe('tartı barkodu', () => {
  it('EAN-13 denetim hanesi', () => {
    expect(ean13Valid(withCheck('869050401010'))).toBe(true);
    const good = withCheck('270012301250');
    const bad = good.slice(0, 12) + String((Number(good[12]) + 1) % 10);
    expect(ean13Valid(bad)).toBe(false);
  });

  it('27/29 gram, 28 fiyat taşır', () => {
    expect(parseWeighedBarcode(withCheck('270012301250'))).toEqual({ prefix: '27', itemCode: '00123', head: '2700123', grams: 1250, price: null });
    expect(parseWeighedBarcode(withCheck('290004500500'))).toMatchObject({ prefix: '29', itemCode: '00045', grams: 500 });
    expect(parseWeighedBarcode(withCheck('280012304590'))).toMatchObject({ prefix: '28', itemCode: '00123', grams: null, price: 4590 });
  });

  it('önek, uzunluk, denetim hanesi ya da sıfır değer tutmazsa null', () => {
    expect(parseWeighedBarcode(withCheck('260012301250'))).toBeNull();
    expect(parseWeighedBarcode('27001230125')).toBeNull();
    const good = withCheck('270012301250');
    expect(parseWeighedBarcode(good.slice(0, 12) + String((Number(good[12]) + 1) % 10))).toBeNull();
    expect(parseWeighedBarcode(withCheck('270012300000'))).toBeNull();
  });

  it('miktar: gram → kg; fiyat → fiyat / birim fiyat (3 ondalık)', () => {
    expect(weighedQuantity(parseWeighedBarcode(withCheck('270012301250'))!, 50_000)).toBe(1.25);
    // 45,90 ₺ / kg fiyatı 30,00 ₺ → 1,53 kg
    expect(weighedQuantity(parseWeighedBarcode(withCheck('280012304590'))!, 3_000)).toBe(1.53);
    expect(weighedQuantity(parseWeighedBarcode(withCheck('280012300001'))!, 1_000_000)).toBeNull();
    expect(weighedQuantity(parseWeighedBarcode(withCheck('280012304590'))!, 0)).toBeNull();
  });
});
