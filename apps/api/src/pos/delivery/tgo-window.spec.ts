import { selectTestOrder } from './tgo-window';

const query = { supplierId: '15', storeId: '153', orderNumber: '001234', from: 1750000000000, until: 1750003600000 };
const target = {
  id: 'A1'.repeat(32), supplierId: 15, storeId: '153', packageModificationDate: query.from,
  orderNumber: query.orderNumber, testPackage: true, address: 'private-address',
};
const other = { ...target, id: 'b'.repeat(64), supplierId: '15', storeId: 153, orderNumber: '1234', testPackage: false };
const windowOf = (...content: unknown[]) => ({ page: 0, size: 50, totalPages: 1, totalCount: content.length, content });

describe('Test mağazası sipariş aralığı', () => {
  it.each([query.from, query.until])('iki sınırı dahil eder, yalnız tam numarayı seçer (%i)', packageModificationDate => {
    const match = { ...target, packageModificationDate };
    expect(selectTestOrder(windowOf(other, match), query)).toBe(match);
  });

  it('tek tam sayfayı kabul eder', () => {
    const rest = Array.from({ length: 49 }, (_, i) => ({ ...other, id: String(i).padStart(64, 'b'), orderNumber: String(i) }));
    expect(selectTestOrder(windowOf(...rest, target), query)).toBe(target);
  });

  it.each([windowOf(), { ...windowOf(), totalPages: 0 }, windowOf(other)])(
    'tam sayfada aranan numara yoksa seçim yapmaz %#', raw => {
      expect(() => selectTestOrder(raw, query)).toThrow(/^TGO_NOT_FOUND$/);
    });

  it.each([
    { page: 1 }, { totalPages: 2 }, { totalCount: 2 }, { totalCount: 0 },
    { totalCount: 51, content: Array(51).fill(target) },
  ])('eksik veya taşan sayfada ilk eşleşmeyi döndürmez %#', patch => {
    expect(() => selectTestOrder({ ...windowOf(target), ...patch }, query)).toThrow(/^TGO_WINDOW$/);
  });

  it.each([
    null, [], {}, { page: '0' }, { size: 49 }, { size: '50' }, { totalPages: 0 }, { totalPages: 0.5 },
    { totalCount: '1' }, { totalCount: -1 }, { content: null }, { content: [null] },
  ])('geçersiz yanıt biçimini reddeder %#', patch => {
    const raw = patch && !Array.isArray(patch) && Object.keys(patch).length ? { ...windowOf(target), ...patch } : patch;
    expect(() => selectTestOrder(raw, query)).toThrow(/^TGO_MISMATCH$/);
  });

  it.each([
    { storeId: 154 }, { supplierId: '015' }, { id: target.id }, { orderNumber: query.orderNumber, testPackage: true },
    { packageModificationDate: query.from - 1 }, { packageModificationDate: query.until + 1 },
    { packageModificationDate: String(query.until) }, { packageModificationDate: query.from + 0.5 },
    { packageModificationDate: NaN }, { orderNumber: 1234 }, { id: '' },
  ])('ikinci kayıtta kapsam, tarih veya tekillik sorunu varsa tüm sayfayı reddeder %#', patch => {
    expect(() => selectTestOrder(windowOf(target, { ...other, ...patch }), query)).toThrow(/^TGO_MISMATCH$/);
  });

  it.each([{ testPackage: false }, { testPackage: 'true' }, { testPackage: undefined }, { id: 'A'.repeat(63) },
    { id: 'A'.repeat(65) }, { id: '!'.repeat(64) }, { orderNumber: ' 001234' }])(
    'test paketi doğrulanmadan ham kayıt döndürmez %#', patch => {
      expect(() => selectTestOrder(windowOf({ ...target, ...patch }), query)).toThrow(/^TGO_MISMATCH$/);
    });

  it('ters, kesirli veya belirsiz sorgu aralığında güvenli hata verir', () => {
    for (const patch of [{ from: query.until + 1 }, { until: Infinity }, { from: query.from - 0.5 }, { orderNumber: '' }]) {
      expect(() => selectTestOrder(windowOf(target), { ...query, ...patch })).toThrow(/^TGO_MISMATCH$/);
    }
  });
});
