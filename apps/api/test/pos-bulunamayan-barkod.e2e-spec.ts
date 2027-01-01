/** Kasada okutulan ama hiçbir üründe olmayan barkodlar panelde listelenir (docs/sozlesme/bulunamayan-barkod.md). */
import { randomUUID } from 'node:crypto';

import { signup } from './helpers';
import { pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(180_000);

describe('bulunamayan barkodlar', () => {
  let k: Pos5;
  const KOLA = '8690000000012', CIPS = '8690000000029';
  const api = () => k.kit.api(k.A);
  const list = async () => (await api().get('/pos/menu/unknown-barcodes').query({ businessId: k.A.businessId }).expect(200)).body.items;
  const scan = async (barcode: string, extra: object = {}) => {
    const { ticket } = (await k.M().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body;
    return k.M().post(`/pos/tickets/${ticket.id}/commands`).send({ clientOpId: randomUUID(), version: ticket.version, type: 'ADD_ITEM', barcode, ...extra });
  };
  /** Aynı okutmanın yinelenmesi bir dakika sayılmaz; testte saat geri alınır. */
  const later = () => k.db.query(`UPDATE pos_unknown_barcodes SET last_at = last_at - interval '2 minutes'`);

  beforeAll(async () => { k = await pos5Setup('Barkodlu Büfe', ['STOCK']); });
  afterAll(async () => k?.close());

  it('okutulup bulunamayan barkod bir kez yazılır, hemen yinelenen okutma sayılmaz', async () => {
    expect((await api().get('/pos/menu').query({ businessId: k.A.businessId }).expect(200)).body.unknownBarcodes).toBe(true);
    expect(await list()).toEqual([]);
    const miss = await scan(KOLA);
    expect(miss.status).toBe(400);
    expect(miss.body.code).toBe('POS_ITEM_NOT_FOUND');
    await scan(KOLA);
    expect(await list()).toMatchObject([{ barcode: KOLA, scans: 1, stockName: null, item: null }]);
    await later();
    await scan(KOLA);
    expect(await list()).toMatchObject([{ barcode: KOLA, scans: 2 }]);
  });

  it('ürün barkodu olmayan okutma yazılmaz: yanlış okuma, kart numarası, tartı etiketi, internet yokken girilen', async () => {
    for (const code of ['8690000000013', 'UYE-12345', '5551234567', '2700001012344']) await scan(code);
    await scan(CIPS, { offline: true, clientAt: new Date().toISOString() });
    expect(await list()).toHaveLength(1);
  });

  it('stokta tanımlı barkodun adı ve menüdeki aynı adlı ürün önerilir', async () => {
    const unit = (await api().get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'adet').id;
    const categoryId = (await api().post('/stock/categories').send({ businessId: k.A.businessId, name: 'Kuru gıda' }).expect(201)).body.id;
    await api().post('/stock/products').send({ businessId: k.A.businessId, categoryId, name: 'ÇAY', unitId: unit, barcodes: [CIPS] }).expect(201);
    await scan(CIPS);
    expect((await list()).find((x: any) => x.barcode === CIPS)).toMatchObject({ stockName: 'ÇAY', item: { id: k.items.cay } });
  });

  it('ürüne yazılan barkod listeden düşer; gizlenen yeniden okutulsa da dönmez', async () => {
    await api().patch(`/pos/menu/items/${k.items.cay}`).send({ barcodes: [CIPS] }).expect(200);
    expect((await list()).map((x: any) => x.barcode)).toEqual([KOLA]);
    await api().post('/pos/menu/unknown-barcodes/hide').send({ businessId: k.A.businessId, barcode: KOLA }).expect(200);
    await later();
    await scan(KOLA);
    expect(await list()).toEqual([]);
    await api().post('/pos/menu/unknown-barcodes/hide').send({ businessId: k.A.businessId, barcode: KOLA, hidden: false }).expect(200);
    expect((await list()).map((x: any) => x.barcode)).toEqual([KOLA]);
  });

  it('başka hesap göremez, gizleyemez', async () => {
    const other = k.kit.api(await signup(k.app, 'Komşu Büfe'));
    await other.get('/pos/menu/unknown-barcodes').query({ businessId: k.A.businessId }).expect((r: any) => { if (![403, 404].includes(r.status)) throw new Error(String(r.status)); });
    await other.post('/pos/menu/unknown-barcodes/hide').send({ businessId: k.A.businessId, barcode: KOLA }).expect((r: any) => { if (![403, 404].includes(r.status)) throw new Error(String(r.status)); });
  });
});
