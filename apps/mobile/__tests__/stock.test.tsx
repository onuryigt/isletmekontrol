import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';

import { ambiguousQuantityHint, parseQty, purchaseBody, type PurchaseBody, receiveBody, scanCodes } from '../src/lib/stock';
import { visibleCards } from '../src/screens/HomeScreen';
import { PurchaseOrdersScreen } from '../src/screens/stock/PurchaseOrdersScreen';
import { PurchaseReceiveScreen } from '../src/screens/stock/PurchaseReceiveScreen';
import { StockCountScreen } from '../src/screens/stock/StockCountScreen';
import { StockCountsScreen } from '../src/screens/stock/StockCountsScreen';
import { StockTransferScreen } from '../src/screens/stock/StockTransferScreen';
import { StockTransfersScreen } from '../src/screens/stock/StockTransfersScreen';
import { access, fakeFetch, renderWithSession, seedSession } from '../test/helpers';

const camera = () => require('expo-camera').__camera as { state: { onScan: unknown }; scan(d: string): void };
const router = () => require('expo-router').__router as { push: jest.Mock };

const line = (id: string, productName: string, more: object = {}) => ({
  id: `l-${id}`, productId: id, productName, productCode: `K-${id}`, barcodes: [], categoryName: 'Kuru gıda', unitId: 'u1', unit: 'kg',
  countedQuantity: null, outOfStock: false, countedByName: null, ...more,
});
const detail = (more: object = {}) => ({
  id: 'c1', countDate: '2026-12-30', status: 'OPEN', statusLabel: 'Sayılıyor', branchName: 'Merkez', warehouseName: 'Ana depo', note: null, blind: true, archived: false,
  reopenReason: null, pendingCountId: null,
  lines: [line('un', 'Un'), line('seker', 'Şeker', { countedQuantity: 4, countedByName: 'Ayşe' })],
  total: { lineCount: 2, countedCount: 1 },
  can: { count: true, submit: true },
  ...more,
});
const posts = (f: ReturnType<typeof fakeFetch>, path: string) => f.calls.filter((c) => c.method === 'POST' && c.path === path).map((c) => c.body);

describe('stok yardımcıları', () => {
  it('miktarı okur; iki anlama gelen yazımı tahmin etmez', () => {
    expect(parseQty('12,5')).toBe(12.5);
    expect(parseQty('0.250')).toBe(0.25);
    expect(parseQty('1.250,75')).toBe(1250.75);
    expect(parseQty('1.500')).toBeNull();
    expect(ambiguousQuantityHint('1.500')).toBe('1500 ya da 1,500 yazın.');
    expect(parseQty('-3')).toBeNull();
    expect(parseQty('')).toBeNull();
    expect(parseQty('1,23456')).toBeNull();
  });

  it('başına sıfır eklenerek okunan 12 haneli barkodu iki yazımıyla da arar', () => {
    expect(scanCodes(' 0012345678905 ')).toEqual(['0012345678905', '012345678905']);
    expect(scanCodes('8690000000012')).toEqual(['8690000000012']);
    expect(scanCodes('ABC-1')).toEqual(['ABC-1']);
  });

  it('teslim gövdesine yalnız farklı satırlar girer; eksik için karar ister', () => {
    const lines = [{ id: 'a', productName: 'Un', quantity: 10 }, { id: 'b', productName: 'Şeker', quantity: 5 }];
    expect(receiveBody(lines, {}, { sourceDecides: false })).toEqual({ body: {} });
    const d = { a: { received: '8', damaged: '1' } };
    expect(receiveBody(lines, d, { sourceDecides: false }).error).toMatch(/Eksik/);
    expect(receiveBody(lines, d, { sourceDecides: false, shortageAction: 'RETURN_TO_SOURCE', note: ' Koli ezik ' })).toEqual({
      body: { lines: [{ lineId: 'a', receivedQuantity: 8, damagedQuantity: 1 }], shortageAction: 'RETURN_TO_SOURCE', note: 'Koli ezik' },
    });
    expect(receiveBody(lines, d, { sourceDecides: true })).toEqual({ body: { lines: [{ lineId: 'a', receivedQuantity: 8, damagedQuantity: 1 }] } });
    expect(receiveBody(lines, { a: { received: '2', damaged: '3' } }, { sourceDecides: true }).error).toMatch(/hasarlı/);
    expect(receiveBody(lines, { a: { received: '', damaged: '' } }, { sourceDecides: true }).error).toMatch(/Un/);
    // Fazla gelen eksik sayılmaz: karar istemez.
    expect(receiveBody(lines, { b: { received: '6', damaged: '' } }, { sourceDecides: false })).toEqual({ body: { lines: [{ lineId: 'b', receivedQuantity: 6 }] } });
  });

  it('kartlar yalnız ilgili stok izniyle görünür', () => {
    expect(visibleCards(access({ STOCK_COUNT: 'BRANCH' }) as never).map((c) => c.key)).toEqual(['stockCount']);
    expect(visibleCards(access({ STOCK_TRANSFER: 'BRANCH' }) as never).map((c) => c.key)).toEqual(['stockTransfer']);
    expect(visibleCards(access({ STOCK_VIEW: 'BRANCH' }) as never)).toEqual([]);
  });
});

describe('depo sayımı listesi', () => {
  const list = (items: object[]) => (c: { path: string }) => ({ body: { items: c.path.includes('status=OPEN') ? items : [], canCreate: true } });
  const row = { id: 'c1', countDate: '2026-12-30', status: 'OPEN', statusLabel: 'Sayılıyor', branchName: 'Merkez', warehouseId: 'w1', warehouseName: 'Ana depo', lineCount: 40, countedCount: 3, createdByName: 'Ayşe' };

  it('açık sayımı gösterir ve açar', async () => {
    await seedSession();
    const f = fakeFetch({ 'GET /stock/counts': list([row]), 'GET /stock/warehouses': { items: [] } });
    await renderWithSession(<StockCountsScreen />, f.impl);
    expect(await screen.findByText('3 / 40 ürün sayıldı')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Sayımı aç: Ana depo'));
    expect(router().push).toHaveBeenCalledWith('/depo-sayim?id=c1');
  });

  it('seçilen depoda yeni sayım açar', async () => {
    await seedSession();
    const f = fakeFetch({
      'GET /stock/counts': list([]),
      'GET /stock/warehouses': { items: [{ id: 'w1', name: 'Ana depo', branchName: 'Merkez' }, { id: 'w2', name: 'Bar', branchName: 'Merkez' }] },
      'POST /stock/counts': { created: ['c9'], skipped: [], results: [{ countId: 'c9', outcome: 'CREATED' }] },
    });
    await renderWithSession(<StockCountsScreen />, f.impl);
    await fireEvent.press(await screen.findByText('Bar · Merkez'));
    await fireEvent.press(screen.getByText('Sayımı başlat'));
    await waitFor(() => expect(router().push).toHaveBeenCalledWith('/depo-sayim?id=c9'));
    expect(posts(f, '/stock/counts')).toEqual([{ warehouseIds: ['w2'] }]);
  });
});

describe('depo sayımı', () => {
  it('okutulan ürünün miktarı yazılıp kaydedilir, kamera yeniden açılır', async () => {
    await seedSession();
    const f = fakeFetch({
      'GET /stock/counts/c1': detail(),
      'GET /stock/counts/c1/scan': { productId: 'un', name: 'Un', code: 'K-un', unitId: 'u1', unit: 'kg', countedQuantity: null, onList: true },
      'POST /stock/counts/c1/entries': { saved: 1, lines: [] },
    });
    await renderWithSession(<StockCountScreen id="c1" />, f.impl);
    await fireEvent.press(await screen.findByText('Barkod okut'));
    await screen.findByLabelText('Kamera görüntüsü');
    await act(async () => {
      camera().scan('8690000000012');
      camera().scan('8690000000012');
    });
    await fireEvent.changeText(await screen.findByLabelText('Un: sayılan (kg)'), '12,5');
    expect(f.calls.filter((c) => c.path.includes('/scan'))).toHaveLength(1);
    await fireEvent.press(screen.getByText('Kaydet'));
    expect(await screen.findByText('Un: 12,5 kg kaydedildi.')).toBeTruthy();
    expect(posts(f, '/stock/counts/c1/entries')).toEqual([{ entries: [{ productId: 'un', quantity: 12.5 }] }]);
    expect(screen.getByLabelText('Kamera görüntüsü')).toBeTruthy();
  });

  it('sayılmış üründe üstüne eklenir ya da yerine yazılır', async () => {
    await seedSession();
    const f = fakeFetch({ 'GET /stock/counts/c1': detail(), 'POST /stock/counts/c1/entries': { saved: 1, lines: [] } });
    await renderWithSession(<StockCountScreen id="c1" />, f.impl);
    await fireEvent.press(await screen.findByLabelText('Say: Şeker'));
    expect(screen.getByText('Şu ana kadar 4 kg sayıldı.')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Şeker: sayılan (kg)'), '2');
    await fireEvent.press(screen.getByText('Üstüne ekle'));
    expect(await screen.findByText('Şeker: 2 kg eklendi.')).toBeTruthy();
    expect(posts(f, '/stock/counts/c1/entries')).toEqual([{ entries: [{ productId: 'seker', quantity: 2, add: true }] }]);
  });

  it('stokta olmayan ürün sıfır sayılır; belirsiz miktar gönderilmez', async () => {
    await seedSession();
    const f = fakeFetch({ 'GET /stock/counts/c1': detail(), 'POST /stock/counts/c1/entries': { saved: 1, lines: [] } });
    await renderWithSession(<StockCountScreen id="c1" />, f.impl);
    await fireEvent.press(await screen.findByLabelText('Say: Un'));
    await fireEvent.changeText(screen.getByLabelText('Un: sayılan (kg)'), '1.500');
    await fireEvent.press(screen.getByText('Kaydet'));
    expect(await screen.findByText('1500 ya da 1,500 yazın.')).toBeTruthy();
    expect(posts(f, '/stock/counts/c1/entries')).toEqual([]);
    await fireEvent.press(screen.getByText('Stokta yok'));
    expect(await screen.findByText('Un: stokta yok olarak kaydedildi.')).toBeTruthy();
    expect(posts(f, '/stock/counts/c1/entries')).toEqual([{ entries: [{ productId: 'un', outOfStock: true }] }]);
  });

  it('yanıtı kaybolan eklemede kart açık kalır ve güncel sayım yeniden okunur', async () => {
    await seedSession();
    let counted = 4;
    const f = fakeFetch({
      'GET /stock/counts/c1': () => ({ body: detail({ lines: [line('seker', 'Şeker', { countedQuantity: counted })] }) }),
      'POST /stock/counts/c1/entries': () => {
        counted = 6;
        throw new Error('ağ');
      },
    });
    await renderWithSession(<StockCountScreen id="c1" />, f.impl);
    await fireEvent.press(await screen.findByLabelText('Say: Şeker'));
    await fireEvent.changeText(screen.getByLabelText('Şeker: sayılan (kg)'), '2');
    await fireEvent.press(screen.getByText('Üstüne ekle'));
    expect(await screen.findByText(/Kaydın ulaşıp ulaşmadığı bilinmiyor/)).toBeTruthy();
    expect(await screen.findByText('Şu ana kadar 6 kg sayıldı.')).toBeTruthy();
  });

  it('tanınmayan barkodda uyarır, kamerayı kapatmaz', async () => {
    await seedSession();
    const f = fakeFetch({ 'GET /stock/counts/c1': detail(), 'GET /stock/counts/c1/scan': () => ({ status: 404, body: { message: 'Bu barkodla ürün bulunamadı.' } }) });
    await renderWithSession(<StockCountScreen id="c1" />, f.impl);
    await fireEvent.press(await screen.findByText('Barkod okut'));
    await screen.findByLabelText('Kamera görüntüsü');
    await act(async () => camera().scan('123'));
    expect(await screen.findByText('123: Bu barkodla ürün bulunamadı.')).toBeTruthy();
    await fireEvent.press(screen.getByText('Yeniden okut'));
    expect(await screen.findByLabelText('Kamera görüntüsü')).toBeTruthy();
  });

  it('onaya göndermeden önce sayılmayanı söyler', async () => {
    await seedSession();
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const f = fakeFetch({ 'GET /stock/counts/c1': detail(), 'POST /stock/counts/c1/submit': detail({ status: 'SUBMITTED' }) });
    await renderWithSession(<StockCountScreen id="c1" />, f.impl);
    await fireEvent.press(await screen.findByText('Onaya gönder'));
    expect(alert.mock.calls[0][1]).toMatch(/1 ürün sayılmadı/);
    expect(posts(f, '/stock/counts/c1/submit')).toEqual([]);
    await act(async () => alert.mock.calls[0][2]!.find((b) => b.text === 'Gönder')!.onPress!());
    await waitFor(() => expect(posts(f, '/stock/counts/c1/submit')).toHaveLength(1));
    alert.mockRestore();
  });

  it('gönderilmiş sayımda giriş yapılamaz', async () => {
    await seedSession();
    const f = fakeFetch({ 'GET /stock/counts/c1': detail({ status: 'SUBMITTED', statusLabel: 'Onay bekliyor', can: { count: false, submit: false } }) });
    await renderWithSession(<StockCountScreen id="c1" />, f.impl);
    expect(await screen.findByText(/Sayım onay bekliyor/)).toBeTruthy();
    expect(screen.queryByText('Barkod okut')).toBeNull();
    expect(screen.queryByLabelText('Say: Un')).toBeNull();
  });
});

describe('gelen transfer', () => {
  const transfer = (more: object = {}) => ({
    id: 't1', documentNo: 'TR-7', transferDate: '2026-12-29', status: 'IN_TRANSIT', statusLabel: 'Yolda', sourceBranchName: 'Merkez mutfak', sourceWarehouseName: 'Soğuk', targetBranchName: 'Sahil', targetWarehouseName: 'Ana depo',
    lineCount: 2, late: false, sourceDecides: false, note: null, receivedByName: null,
    lines: [{ id: 'a', productName: 'Un', quantity: 10, unit: 'kg' }, { id: 'b', productName: 'Şeker', quantity: 5, unit: 'kg' }],
    can: { receive: true },
    ...more,
  });

  it('yoldaki sevkiyatlar listelenir ve açılır', async () => {
    await seedSession();
    const f = fakeFetch({ 'GET /stock/transfers': { items: [transfer()] } });
    await renderWithSession(<StockTransfersScreen />, f.impl);
    await fireEvent.press(await screen.findByLabelText('Sevkiyatı aç: TR-7'));
    expect(router().push).toHaveBeenCalledWith('/transfer?id=t1');
    expect(f.calls.find((c) => c.path.startsWith('/stock/transfers'))!.path).toMatch(/direction=IN.*status=IN_TRANSIT|status=IN_TRANSIT.*direction=IN/);
  });

  it('hepsi tam geldiyse boş gövdeyle teslim alınır', async () => {
    await seedSession();
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const f = fakeFetch({ 'GET /stock/transfers/t1': transfer(), 'POST /stock/transfers/t1/receive': transfer({ status: 'RECEIVED' }) });
    await renderWithSession(<StockTransferScreen id="t1" />, f.impl);
    await fireEvent.press(await screen.findByText('Hepsi tam geldi'));
    await act(async () => alert.mock.calls[0][2]!.find((b) => b.text === 'Teslim al')!.onPress!());
    await waitFor(() => expect(posts(f, '/stock/transfers/t1/receive')).toEqual([{}]));
    alert.mockRestore();
  });

  it('eksik gelen satır kararıyla gönderilir', async () => {
    await seedSession();
    const f = fakeFetch({ 'GET /stock/transfers/t1': transfer(), 'POST /stock/transfers/t1/receive': transfer({ status: 'RECEIVED' }) });
    await renderWithSession(<StockTransferScreen id="t1" />, f.impl);
    await fireEvent.changeText(await screen.findByLabelText('Un: gelen (kg)'), '8');
    await fireEvent.press(screen.getByText('Sayıma göre teslim al'));
    expect(await screen.findByText(/Eksik gelen ürün var/)).toBeTruthy();
    expect(posts(f, '/stock/transfers/t1/receive')).toEqual([]);
    await fireEvent.press(screen.getByText('Sonraki sevkiyata bırak'));
    await fireEvent.press(screen.getByText('Sayıma göre teslim al'));
    await waitFor(() => expect(posts(f, '/stock/transfers/t1/receive')).toEqual([{ lines: [{ lineId: 'a', receivedQuantity: 8 }], shortageAction: 'NEXT_SHIPMENT' }]));
  });
});

describe('satın alma teslimi', () => {
  const orderLine = (id: string, name: string, more: object = {}) => ({
    id, product: { id: `p-${id}`, name, code: '', trackLots: false }, unit: { id: 'u1', abbreviation: 'kg' }, quantity: 10, receivedQuantity: 0, remaining: 10, note: null, ...more,
  });
  const order = (more: object = {}) => ({
    id: 'o1', no: 'S-00007', status: 'SENT', statusLabel: 'Tedarikçiye gönderildi', supplier: { id: 's1', name: 'Bereket Gıda' }, branch: { id: 'b1', name: 'Sahil' }, warehouse: { id: 'w1', name: 'Ana depo' },
    expectedDate: '2026-12-29', overdue: true, note: null, lines: [orderLine('a', 'Un'), orderLine('b', 'Şeker', { receivedQuantity: 6, remaining: 4 })], receipts: [{ id: 'r0' }], can: { receive: true }, ...more,
  });
  const path = '/purchasing/orders/o1/receipts';
  const press = async (alert: jest.SpyInstance, n: number, text: string) => act(async () => alert.mock.calls[n][2]!.find((b: { text: string }) => b.text === text)!.onPress!());

  it('kart yalnız stok girişi yetkisinde görünür; bekleyen siparişler beklenen güne göre sıralanır', async () => {
    expect(visibleCards(access({ STOCK_ENTRY: 'BRANCH' }) as never).map((c) => c.key)).toContain('purchaseReceive');
    expect(visibleCards(access({ STOCK_COUNT: 'BRANCH' }) as never).map((c) => c.key)).not.toContain('purchaseReceive');
    await seedSession();
    const f = fakeFetch({ 'GET /purchasing/orders': { items: [order({ id: 'o2', no: 'S-00008', expectedDate: null, overdue: false }), order()] } });
    await renderWithSession(<PurchaseOrdersScreen />, f.impl);
    const rows = await screen.findAllByLabelText(/^Teslim al: /);
    expect(rows.map((r) => r.props.accessibilityLabel)).toEqual(['Teslim al: S-00007', 'Teslim al: S-00008']);
    expect(screen.getByText('Gecikti')).toBeTruthy();
    expect(screen.queryByText(/yalnız görebilirsiniz/)).toBeNull();
    await fireEvent.press(rows[0]);
    expect(router().push).toHaveBeenCalledWith('/siparis-teslim?id=o1');
    expect(f.calls.find((c) => c.path.startsWith('/purchasing/orders'))!.path).toContain('status=TO_RECEIVE');
  });

  it('teslim alma yetkisi olmayan şubenin siparişi listede ve ekranda açıklanır', async () => {
    await seedSession();
    const o = order({ can: { receive: false } });
    const f = fakeFetch({ 'GET /purchasing/orders/o1': o, 'GET /purchasing/orders': { items: [o] } });
    await renderWithSession(<PurchaseOrdersScreen />, f.impl);
    expect(await screen.findByLabelText('Siparişi gör: S-00007')).toBeTruthy();
    expect(screen.getByText(/yalnız görebilirsiniz/)).toBeTruthy();
    await renderWithSession(<PurchaseReceiveScreen id="o1" />, f.impl);
    expect(await screen.findByText(/Tedarikçiye gönderildi\. .*yalnız görebilirsiniz/)).toBeTruthy();
  });

  it('hepsi tam geldiyse kalan miktarlar, ekranda görülen teslimle birlikte gönderilir', async () => {
    await seedSession();
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const f = fakeFetch({ 'GET /purchasing/orders/o1': order(), [`POST ${path}`]: order({ status: 'RECEIVED', can: { receive: false } }) });
    await renderWithSession(<PurchaseReceiveScreen id="o1" />, f.impl);
    await fireEvent.press(await screen.findByText('Hepsi tam geldi'));
    expect(posts(f, path)).toEqual([]);
    await press(alert, 0, 'Teslim al');
    await waitFor(() => expect(posts(f, path)).toEqual([{ receiptCount: 1, lines: [{ orderLineId: 'a', quantity: 10, receivedBefore: 0 }, { orderLineId: 'b', quantity: 4, receivedBefore: 6 }] }]));
    expect(await screen.findByText('Teslim kaydedildi.')).toBeTruthy();
    alert.mockRestore();
  });

  it('eksik gelen ve geri çevrilen yazılır; geri çevrilende neden istenir', async () => {
    await seedSession();
    const f = fakeFetch({ 'GET /purchasing/orders/o1': order(), [`POST ${path}`]: order({ status: 'PARTIAL' }) });
    await renderWithSession(<PurchaseReceiveScreen id="o1" />, f.impl);
    await fireEvent.changeText(await screen.findByLabelText('Un: gelen (kg)'), '7,5');
    await fireEvent.changeText(screen.getByLabelText('Un: geri çevrilen'), '2,5');
    await fireEvent.changeText(screen.getByLabelText('Şeker: gelen (kg)'), '0');
    await fireEvent.press(screen.getByText('Yazdıklarımı teslim al'));
    expect(await screen.findByText('Un: geri çevirme nedenini seçin.')).toBeTruthy();
    expect(posts(f, path)).toEqual([]);
    await fireEvent.press(screen.getByText('Hasarlı'));
    await fireEvent.press(screen.getByText('Yazdıklarımı teslim al'));
    await waitFor(() => expect(posts(f, path)).toEqual([{ receiptCount: 1, lines: [{ orderLineId: 'a', quantity: 7.5, receivedBefore: 0, rejectedQuantity: 2.5, rejectReason: 'DAMAGED' }] }]));
  });

  it('parti takipli üründe parti numarası zorunlu, son kullanma tarihi denetlenir', () => {
    const lines = [orderLine('a', 'Süt', { product: { id: 'p', name: 'Süt', code: '', trackLots: true } })];
    const body = (d: object) => purchaseBody(lines, { a: { received: '10', rejected: '', ...d } }, 0, '');
    expect(body({}).error).toBe('Süt parti takipli: parti numarasını yazın.');
    expect(body({ lotNo: 'L1', expiry: '31.02.2027' }).error).toBe('Süt: son kullanma tarihini gün.ay.yıl olarak yazın (ör. 05.03.2027).');
    expect(body({ lotNo: 'L1', expiry: '5.3.2027' }).body).toEqual({ receiptCount: 0, lines: [{ orderLineId: 'a', quantity: 10, receivedBefore: 0, lotNo: 'L1', expiryDate: '2027-03-05' }] });
    expect(purchaseBody([orderLine('a', 'Un')], { a: { received: '0', rejected: '' } }, 0, '').error).toBe('Teslim alınan en az bir ürün yazın.');
  });

  it('sapma uyarısında sorar, onaylanınca aynı teslim onayıyla gider', async () => {
    await seedSession();
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const f = fakeFetch({
      'GET /purchasing/orders/o1': order(),
      [`POST ${path}`]: (c: { body: { confirmQuantityDeviation?: boolean; confirmPriceDeviation?: boolean } }) =>
        !c.body.confirmQuantityDeviation ? { status: 409, body: { code: 'QUANTITY_DEVIATION', message: 'Fazla geldi.' } }
          : !c.body.confirmPriceDeviation ? { status: 409, body: { code: 'PRICE_DEVIATION', message: 'Fiyat değişti.' } } : { body: order({ status: 'PARTIAL' }) },
    } as never);
    await renderWithSession(<PurchaseReceiveScreen id="o1" />, f.impl);
    await fireEvent.changeText(await screen.findByLabelText('Un: gelen (kg)'), '15');
    await fireEvent.press(screen.getByText('Yazdıklarımı teslim al'));
    await waitFor(() => expect(alert.mock.calls[0]?.[1]).toBe('Fazla geldi.'));
    await press(alert, 0, 'Yine de teslim al');
    await waitFor(() => expect(alert.mock.calls[1]?.[1]).toBe('Fiyat değişti.'));
    await press(alert, 1, 'Yine de teslim al');
    await waitFor(() => expect(posts(f, path)).toHaveLength(3));
    expect(posts(f, path)[2]).toMatchObject({ confirmQuantityDeviation: true, confirmPriceDeviation: true, lines: [{ quantity: 15 }, { quantity: 4 }] });
    alert.mockRestore();
  });

  it('yanıt kaybolursa kaydın ulaşıp ulaşmadığı söylenir ve sipariş yeniden okunur', async () => {
    await seedSession();
    let done = false;
    const f = fakeFetch({
      'GET /purchasing/orders/o1': () => ({ body: done ? order({ status: 'RECEIVED', statusLabel: 'Teslim alındı', can: { receive: false } }) : order() }),
      [`POST ${path}`]: () => { done = true; throw new Error('ağ'); },
    });
    await renderWithSession(<PurchaseReceiveScreen id="o1" />, f.impl);
    await fireEvent.press(await screen.findByText('Yazdıklarımı teslim al'));
    expect(await screen.findByText('Durum: Teslim alındı')).toBeTruthy();
    expect(screen.getByText(/Kaydın ulaşıp ulaşmadığı bilinmiyor/)).toBeTruthy();
  });

  /** 10 kg beklenen un; her kabul edilen teslim alınana eklenir, eski sayıyla gelen istek 409 alır. */
  const live = (firstReply: 'lost' | 'ok' = 'lost') => {
    const got: number[] = [];
    let first = true;
    const now = () => {
      const total = got.reduce((a, b) => a + b, 0);
      return order({ lines: [orderLine('a', 'Un', { receivedQuantity: total, remaining: 10 - total })], receipts: got.map((_, i) => ({ id: `r${i}` })) });
    };
    const f = fakeFetch({
      'GET /purchasing/orders/o1': () => ({ body: now() }),
      [`POST ${path}`]: (c: { body: PurchaseBody }) => {
        if (c.body.receiptCount !== got.length) return { status: 409, body: { code: 'CONFLICT', message: 'Belge bu arada değişti; yeniden deneyin.' } };
        got.push(c.body.lines[0].quantity);
        if (first && firstReply === 'lost') { first = false; throw new Error('ağ'); }
        return { body: now() };
      },
    } as never);
    return { f, got };
  };

  it('yanıtı kaybolan eksik teslimde yeniden dokunmak malı ikinci kez yazmaz', async () => {
    await seedSession();
    const { f, got } = live();
    await renderWithSession(<PurchaseReceiveScreen id="o1" />, f.impl);
    await fireEvent.changeText(await screen.findByLabelText('Un: gelen (kg)'), '7');
    await fireEvent.press(screen.getByText('Yazdıklarımı teslim al'));
    expect(await screen.findByText(/alınan 7 · kalan 3/)).toBeTruthy();
    expect(screen.getByText(/Bu siparişe bu arada teslim kaydedildi/)).toBeTruthy();
    expect(screen.getByLabelText('Un: gelen (kg)').props.value).toBe('0');
    await fireEvent.press(screen.getByText('Yazdıklarımı teslim al'));
    expect(await screen.findByText('Teslim alınan en az bir ürün yazın.')).toBeTruthy();
    expect(got).toEqual([7]);
    // Kalan gerçekten gelince yazılır ve kaydedilir.
    await fireEvent.changeText(screen.getByLabelText('Un: gelen (kg)'), '2');
    await fireEvent.press(screen.getByText('Yazdıklarımı teslim al'));
    expect(await screen.findByText('Teslim kaydedildi.')).toBeTruthy();
    expect(got).toEqual([7, 2]);
    expect(screen.queryByText(/bu arada teslim kaydedildi/)).toBeNull();
    expect(screen.getByLabelText('Un: gelen (kg)').props.value).toBe('1');
  });

  it('başkası teslim aldıysa 409 sonrası yeniden dokunmak kalanı kendiliğinden yazmaz', async () => {
    await seedSession();
    const { f, got } = live('ok');
    await renderWithSession(<PurchaseReceiveScreen id="o1" />, f.impl);
    await screen.findByLabelText('Un: gelen (kg)');
    got.push(7);
    await fireEvent.press(screen.getByText('Yazdıklarımı teslim al'));
    expect(await screen.findByText(/Bu siparişe bu arada teslim kaydedildi/)).toBeTruthy();
    await fireEvent.press(screen.getByText('Yazdıklarımı teslim al'));
    expect(await screen.findByText('Teslim alınan en az bir ürün yazın.')).toBeTruthy();
    expect(got).toEqual([7]);
  });
});
