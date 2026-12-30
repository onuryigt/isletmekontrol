import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';

import { ambiguousQuantityHint, parseQty, receiveBody, scanCodes } from '../src/lib/stock';
import { visibleCards } from '../src/screens/HomeScreen';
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
