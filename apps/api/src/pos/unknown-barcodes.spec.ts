import { isProductBarcode } from './unknown-barcodes';

describe('isProductBarcode', () => {
  it('kontrol hanesi doğru ürün barkodunu tanır', () => {
    for (const code of ['8690000000012', '96385074', '036000291452', '10012345678902']) expect([code, isProductBarcode(code)]).toEqual([code, true]);
  });
  it('yanlış okumayı, kart ve telefon numarasını, tartı etiketini tanımaz', () => {
    for (const code of ['8690000000013', '5551234567', 'UYE-12345', '2700001012344', '00000000', '', '869000000001']) expect([code, isProductBarcode(code)]).toEqual([code, false]);
  });
});
