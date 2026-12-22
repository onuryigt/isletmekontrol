import { dec, UnitRef } from './stock';
import { keepStoredPrices, StoredTransferLine, TransferLineInput } from './stock-transfer-prices';

const units = new Map<string, UnitRef>([
  ['adet', { family: 'PIECE', ratio: 1 } as UnitRef],
  ['duzine', { family: 'PIECE', ratio: 12 } as UnitRef],
  ['kg', { family: 'WEIGHT', ratio: 1000 } as UnitRef],
  ['g', { family: 'WEIGHT', ratio: 1 } as UnitRef],
]);
const old = (id: string, over: Partial<StoredTransferLine> = {}): StoredTransferLine => ({ id, productId: 'un', quantity: dec(1), unitId: 'kg', unitPrice: 5_000, exactUnitPrice: null, unpriced: false, discountBp: 0, ...over });
const line = (over: Partial<TransferLineInput> = {}): TransferLineInput => ({ productId: 'un', quantity: 1, unitId: 'kg', unitPrice: null, ...over });
const keep = (lines: TransferLineInput[], rows: StoredTransferLine[], seesCost = false) => keepStoredPrices(lines, rows, units, { seesCost, nameOf: () => 'Un' });
const prices = (lines: TransferLineInput[], rows: StoredTransferLine[], seesCost = false) => keep(lines, rows, seesCost).map((l) => (l.stored === undefined ? undefined : l.stored === null ? null : Number(l.stored)));
const code = (f: () => unknown) => { try { f(); } catch (e) { return (e as { getResponse(): { code?: string } }).getResponse().code; } return 'yok'; };

describe('transfer düzeltmesinde kayıtlı fiyat', () => {
  it('düzineden adede ve geri: çevrim artığı fiyatı değiştirmez', () => {
    const [d] = keep([line({ unitId: 'adet', quantity: 12 })], [old('a', { unitId: 'duzine', unitPrice: 1_000 })]);
    expect(Number(d.stored)).toBeCloseTo(83.333333, 6);
    expect(prices([line({ unitId: 'duzine' })], [old('a', { unitId: 'adet', unitPrice: 83, exactUnitPrice: d.stored! })])).toEqual([1_000]);
  });

  it('bir kuruşun altındaki fiyat sıfıra inmez', () => {
    expect(prices([line({ unitId: 'g', quantity: 1_000 })], [old('a', { unitPrice: 300 })])).toEqual([0.3]);
  });

  it('aynı fiyat farklı birimle yazılmışsa belirsiz değildir', () => {
    const rows = [old('a', { unitPrice: 11_100 }), old('b', { unitId: 'g', unitPrice: 11, exactUnitPrice: dec(11.1) })];
    expect(prices([line({ quantity: 7 })], rows)).toEqual([11_100]);
  });

  it('kimlikli ve kimliksiz satır birlikte: silinip yeniden eklenen ürün de kendi fiyatını alır', () => {
    const rows = [old('a'), old('b', { quantity: dec(2), unitPrice: 8_000 })];
    expect(prices([line({ id: 'a' }), line({ quantity: 9 })], rows)).toEqual([5_000, 8_000]);
  });

  it('kimlikli satırda ürün değiştiyse eski fiyat yeni ürüne taşınmaz', () => {
    expect(prices([line({ id: 'a', productId: 'tuz' })], [old('a')])).toEqual([undefined]);
  });

  it('indirim gönderilmediyse kayıtlı indirim kalır; indirimler farklıysa tahmin edilmez', () => {
    expect(keep([line({ quantity: 4 })], [old('a', { discountBp: 500 })])[0].discountBp).toBe(500);
    const rows = [old('a', { discountBp: 500 }), old('b', { quantity: dec(2) })];
    expect(code(() => keep([line({ quantity: 4 })], rows))).toBe('TRANSFER_PRICE_AMBIGUOUS');
    expect(prices([line({ quantity: 4, discountBp: 0 })], rows)).toEqual([5_000]);
  });

  it('kişinin yazdığı fiyat geçerlidir; fiyatı bilinmeyen satır bilinmez kalır', () => {
    expect(prices([line({ unitPrice: 6_000 })], [old('a')])).toEqual([undefined]);
    expect(prices([line()], [old('a', { unpriced: true, unitPrice: 0 })])).toEqual([null]);
  });

  it('fiyatı gören için eşleme aranmaz; yalnız değişmemiş küsuratlı fiyat korunur', () => {
    const rows = [old('a', { unitId: 'g', unitPrice: 11, exactUnitPrice: dec(11.1) }), old('b', { unitPrice: 8_000 })];
    expect(prices([line({ quantity: 5 }), line({ unitId: 'g', unitPrice: 11 }), line({ unitId: 'g', unitPrice: 12 })], rows, true)).toEqual([undefined, 11.1, undefined]);
  });

  it('fiyatı gören değiştirmeden kaydederse ekranda aynı görünen satırlar kendi asıl fiyatını korur', () => {
    const g = (id: string, quantity: number, exact: number | null) => old(id, { unitId: 'g', unitPrice: 11, exactUnitPrice: exact === null ? null : dec(exact), quantity: dec(quantity) });
    const sent = (quantity: number) => line({ unitId: 'g', unitPrice: 11, quantity });
    const rows = [g('a', 1_000, 11.1), g('b', 2_000, 11.4), g('c', 3_000, null)];
    expect(prices([sent(1_000), sent(2_000), sent(3_000)], rows, true)).toEqual([11.1, 11.4, undefined]);
    expect(prices([sent(3_000), sent(2_000), sent(1_000)], rows, true)).toEqual([undefined, 11.4, 11.1]);
    // Bir satırın miktarı değişti: ötekiler kendi fiyatını alır, ona kalan satır düşer.
    expect(prices([sent(5_000), sent(1_000), sent(3_000)], rows, true)).toEqual([11.4, 11.1, undefined]);
  });

  it('çevrim yuvarlaması aynı fiyatı farklı göstermez', () => {
    const rows = [old('a', { unitId: 'duzine', unitPrice: 1_000 }), old('b', { unitId: 'adet', unitPrice: 83, exactUnitPrice: dec(83.333333), quantity: dec(24) })];
    expect(prices([line({ unitId: 'duzine', quantity: 5 })], rows)).toEqual([1_000]);
    expect(prices([line({ unitId: 'duzine', quantity: 5 })], [...rows].reverse())).toEqual([1_000]);
    // Bir kuruşluk gerçek fark fark olarak kalır.
    expect(code(() => keep([line({ unitId: 'duzine', quantity: 5 })], [rows[1], old('c', { unitId: 'duzine', unitPrice: 1_001 })]))).toBe('TRANSFER_PRICE_AMBIGUOUS');
  });
});
