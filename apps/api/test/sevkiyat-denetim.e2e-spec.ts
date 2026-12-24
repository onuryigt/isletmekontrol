/**
 * Sevkiyat aşamalarında yarış, eski kayıt, birim değişikliği ve parti:
 * aynı sevkiyata aynı anda gelen iki iş stoğu bir kez oynatır; bekleyen iş
 * listeden düşmez. Veritabanı ortaktır: her şey kendi hesabında ölçülür.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { as, createTestApp, setBusinessModel, signup, SignedUp, testEnv } from './helpers';

describe('sevkiyat aşamaları: yarış, eski kayıt, birim', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let bayi: string;
  let merkezDepo: string;
  let subeDepo: string;
  let bayiDepo: string;
  let unit: Record<string, string>;
  const cats: Record<string, string> = {};

  const TR = '/stock/transfers';
  const at = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
  const day = (back: number) => at(-24 * back).slice(0, 10);
  const api = () => as(app, A.token, A.accountId);
  const level = async (warehouseId: string, productId: string) => Number((await db.query('SELECT quantity::float8 AS q FROM stock_levels WHERE warehouse_id = $1 AND product_id = $2', [warehouseId, productId])).rows[0]?.q ?? 0);
  const card = async (name: string, stock = 100, extra: object = {}, u = 'kg', businessId = A.businessId) => {
    const id = (await api().post('/stock/products').send({ businessId, categoryId: cats[businessId], name, unitId: unit[u], type: 'RAW', requestable: true, ...extra }).expect(201)).body.id as string;
    if (stock) await api().post('/stock/entries').send({ warehouseId: merkezDepo, entryDate: day(60), lines: [{ productId: id, quantity: stock, unitId: unit[u], unitPrice: 1_000 }] }).expect(201);
    return id;
  };
  const line = (productId: string, quantity: number, extra: object = {}) => ({ productId, quantity, unitId: unit.kg, ...extra });
  const send = async (lines: object[], extra: object = {}) => (await api().post(TR).send({ sourceWarehouseId: merkezDepo, targetWarehouseId: subeDepo, receiveNow: false, lines, ...extra }).expect(201)).body;
  const ids = async (q: object) => (await api().get(TR).query(q).expect(200)).body.items.map((i: any) => i.id) as string[];
  const act = (id: string, path: string, body: object = {}) => api().post(`${TR}/${id}/${path}`).send(body);

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Denetim Merkez');
    await setBusinessModel(A.accountId, 'FRANCHISE');
    await api().put('/modules/STOCK').send({ enabled: true }).expect(200);
    bayi = (await api().post('/businesses').send({ name: 'Bayi' }).expect(201)).body.id;
    const branches = (await api().get('/branches').expect(200)).body;
    const bayiBranch = (branches.items ?? branches).find((b: any) => b.businessId === bayi)?.id ?? (await api().post('/branches').send({ businessId: bayi, name: 'Kadıköy' }).expect(201)).body.id;
    const subeId = (await api().post('/branches').send({ businessId: A.businessId, name: 'Moda' }).expect(201)).body.id;
    unit = Object.fromEntries((await api().get('/stock/units').expect(200)).body.items.map((u: any) => [u.abbreviation, u.id]));
    const whs = (await api().get('/stock/warehouses').expect(200)).body.items;
    const depot = (branchId: string) => whs.find((w: any) => w.branchId === branchId && w.isSales).id;
    merkezDepo = depot(A.branchId);
    subeDepo = depot(subeId);
    bayiDepo = depot(bayiBranch);
    for (const b of [A.businessId, bayi]) cats[b] = (await api().post('/stock/categories').send({ businessId: b, name: 'Kuru gıda' }).expect(201)).body.id;
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  describe('aynı anda iki iş', () => {
    it('gönderme ile iptal: stok ya gitmiş ve geri dönmüştür ya hiç oynamamıştır', async () => {
      const p = await card('Un');
      for (let i = 0; i < 4; i++) {
        const t = await send([line(p, 10)], { prepare: true });
        const [d, c] = await Promise.all([act(t.id, 'dispatch'), act(t.id, 'cancel', { reason: 'Vazgeçildi' })]);
        expect(c.status).toBe(200);
        expect([200, 409]).toContain(d.status);
        expect(await level(merkezDepo, p)).toBe(100);
      }
    });

    it('gönderme ile düzeltme: düşen miktar kayıtlı satırla tutar', async () => {
      const p = await card('Şeker', 1_000);
      let left = 1_000;
      for (let i = 0; i < 4; i++) {
        const t = await send([line(p, 10)], { prepare: true });
        const r = await Promise.all([act(t.id, 'dispatch'), api().put(`${TR}/${t.id}`).send({ lines: [line(p, 25, { id: t.lines[0].id, unitPrice: 1_000 })] })]);
        expect(r.map((x) => x.status)).toEqual([200, 200]);
        const now = (await api().get(`${TR}/${t.id}`).expect(200)).body;
        expect(now).toMatchObject({ status: 'IN_TRANSIT', totalAmount: 25_000 });
        left -= 25;
        expect(await level(merkezDepo, p)).toBe(left);
      }
    });

    it('iki karar: eksik kaynağa bir kez döner, tek taslak açılır', async () => {
      const p = await card('Tuz');
      const t = await send([line(p, 10)], { sourceDecides: true });
      await act(t.id, 'receive', { lines: [{ lineId: t.lines[0].id, receivedQuantity: 6 }] }).expect(200);
      const r = await Promise.all(['NEXT_SHIPMENT', 'RETURN_TO_SOURCE', 'NEXT_SHIPMENT'].map((shortageAction) => act(t.id, 'difference-decision', { shortageAction })));
      expect(r.map((x) => x.status).sort()).toEqual([200, 409, 409]);
      expect(await level(merkezDepo, p)).toBe(94);
      expect(Number((await db.query('SELECT count(*) AS n FROM stock_product_requests WHERE carried_from_transfer_id = $1', [t.id])).rows[0].n)).toBeLessThanOrEqual(1);
    });
  });

  it('partili üründe karar bekleyen eksik kendi partisine döner', async () => {
    const p = await card('Peynir', 0, { trackLots: true });
    const lines = ['P-1', 'P-2'].map((lotNo, i) => ({ productId: p, quantity: 5, unitId: unit.kg, unitPrice: 1_000, lotNo, expiryDate: at(24 * (30 + i * 30)).slice(0, 10) }));
    await api().post('/stock/entries').send({ warehouseId: merkezDepo, lines }).expect(201);
    const options = async () => (await api().get(`${TR}/lot-options`).query({ warehouseId: merkezDepo, productId: p }).expect(200)).body.items.map((l: any) => [l.lotNo, l.remaining]);
    const lotId = (await api().get(`${TR}/lot-options`).query({ warehouseId: merkezDepo, productId: p }).expect(200)).body.items.find((l: any) => l.lotNo === 'P-2').lotId;
    const t = await send([line(p, 4, { lotId })], { sourceDecides: true });
    await act(t.id, 'receive', { lines: [{ lineId: t.lines[0].id, receivedQuantity: 1 }] }).expect(200);
    expect(await options()).toEqual([['P-1', 5], ['P-2', 1]]);
    await act(t.id, 'difference-decision', { shortageAction: 'RETURN_TO_SOURCE' }).expect(200);
    expect(await options()).toEqual([['P-1', 5], ['P-2', 4]]);
  });

  it('eski tarihli açık iş tarih seçilmeden de listelenir: hazırlanan, geciken, karar bekleyen', async () => {
    const p = await card('Çay');
    const waiting = await send([line(p, 1)], { prepare: true, transferDate: day(45), plannedAt: at(-2) });
    const short = await send([line(p, 5)], { sourceDecides: true, transferDate: day(45) });
    await act(short.id, 'receive', { lines: [{ lineId: short.lines[0].id, receivedQuantity: 4 }] }).expect(200);
    expect(await ids({ late: true })).toContain(waiting.id);
    expect(await ids({ status: 'PREPARING' })).toContain(waiting.id);
    expect(await ids({ decision: 'PENDING' })).toContain(short.id);
    // Tarih seçilirse o geçerlidir; bugünkü liste değişmez.
    expect(await ids({ late: true, from: day(5), to: day(0) })).not.toContain(waiting.id);
    expect(await ids({})).not.toContain(short.id);
  });

  describe('sevkiyat açıkken stok birimi', () => {
    const toUnit = (id: string, u: string, status: number) => api().patch(`/stock/products/${id}`).send({ unitId: unit[u] }).expect(status);

    it('hazırlanan sevkiyattaki kartın birimi değişmez; iptalden sonra değişir', async () => {
      const p = await card('Safran', 0);
      const t = await send([line(p, 5)], { prepare: true });
      expect((await toUnit(p, 'g', 409)).body.message).toContain(t.documentNo);
      const file = (await api().post('/stock/products/import').send({ businessId: A.businessId, dryRun: false, rows: [{ name: 'Safran', unit: 'g' }] }).expect(200)).body;
      expect(file.rows[0]).toMatchObject({ action: 'ERROR' });
      await act(t.id, 'cancel', { reason: 'Vazgeçildi' }).expect(200);
      await toUnit(p, 'g', 200);
    });

    it('yoldaki sevkiyatın alıcı kartının birimi değişmez; teslimde doğru miktar girer', async () => {
      const p = await card('Kahve', 100, { code: 'KHV-9' });
      const theirs = await card('Kahve', 0, { code: 'KHV-9' }, 'kg', bayi);
      const t = await send([line(p, 5)], { targetWarehouseId: bayiDepo });
      await toUnit(theirs, 'g', 409);
      await act(t.id, 'receive').expect(200);
      expect(await level(bayiDepo, theirs)).toBe(5);
    });

    it('sınırı aşan şube fiyatı yeni birimde boşalır, satırda sunucu hatası olmaz', async () => {
      const p = await card('Altın tozu', 0, { branchPrice: 5_000_000_000 }, 'g');
      const t = await api().post(TR).send({ sourceWarehouseId: merkezDepo, targetWarehouseId: subeDepo, receiveNow: false, force: true, lines: [line(p, 1, { unitPrice: 100 })] });
      expect(t.status).toBe(201);
      const q = await card('Elmas tozu', 0, { branchPrice: 5_000_000_000 }, 'g');
      expect((await toUnit(q, 'kg', 200)).body.branchPrice).toBeNull();
    });
  });
});
