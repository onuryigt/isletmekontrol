/**
 * Kardo üstünlük turu, ikinci tur (stok2): parti karantinası, geri çağırma
 * belgeleri, gelen geri çağırmada depo sayımı (dört göz) ve satış ekranında
 * parti engeli (LOT_BLOCKED tükendi işareti).
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

jest.setTimeout(120_000);

const TZ = 'Europe/Istanbul';
const istDay = (back: number) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - back * 86_400_000));
const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n');

describe('stok2: parti karantinası, geri çağırma belgesi ve sayımı, satış ekranı parti engeli', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let manager: { token: string };
  let merkez: string;
  let sut: string;
  let un: string;
  let unit: Record<string, string>;
  let reasonId: string;
  let latte: string;
  let kurabiye: string;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const lotOf = async (lotNo: string, productId = sut) =>
    (await api(A).get('/stock/lots').query({ state: 'ALL', warehouseId: merkez, productId }).expect(200)).body.items.find((l: any) => l.lotNo === lotNo);
  const level = async (productId: string) => {
    const r = await db.query(`SELECT quantity::float8 AS q FROM stock_levels WHERE warehouse_id = $1 AND product_id = $2`, [merkez, productId]);
    return r.rows[0]?.q ?? 0;
  };
  const marks = async () => (await api(A).get('/pos/branch-stock-outs/board').query({ branchId: A.branchId }).expect(200)).body.marks as any[];
  const markOf = async (menuItemId: string) => (await marks()).find((m) => m.menuItemId === menuItemId);
  const waste = (qty: number, productId = sut, u = 'lt') => api(A).post('/stock/wastes').send({ warehouseId: merkez, lines: [{ productId, quantity: qty, unitId: unit[u], reasonId }] }).expect(201);
  const quarantine = async (lotNo: string, productId = sut) => (await api(A).post(`/stock/lots/${(await lotOf(lotNo, productId)).id}/quarantine`).send({ reason: 'Ambalajda şişme görüldü' }).expect(200)).body;
  const release = async (lotNo: string, productId = sut) => (await api(A).post(`/stock/lots/${(await lotOf(lotNo, productId)).id}/release`).send({ note: 'Kontrol edildi' }).expect(200)).body;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Karantina Kafe');
    B = await signup(app, 'Komşu Kafe');
    await api(A).put('/modules/STOCK').send({ enabled: true }).expect(200);
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    const roles = await api(A).get('/roles').expect(200);
    const roleId = roles.body.find((r: any) => r.name === 'İşletme Yöneticisi').id;
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('karantina'), roleId, units: [{ businessId: A.businessId }] }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: 'İkinci Yetkili', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    manager = { token: acc.body.accessToken };

    const units = await api(A).get('/stock/units').expect(200);
    unit = Object.fromEntries(units.body.items.map((u: any) => [u.abbreviation, u.id]));
    merkez = (await api(A).get('/stock/warehouses').expect(200)).body.items.find((w: any) => w.isSales).id;
    const cat = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Kahvaltılık' }).expect(201)).body.id;
    sut = (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name: 'Süt', unitId: unit.lt, trackLots: true }).expect(201)).body.id;
    un = (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name: 'Un', unitId: unit.kg, trackLots: true }).expect(201)).body.id;
    reasonId = (await api(A).get('/stock/waste-reasons').query({ businessId: A.businessId }).expect(200)).body.items[0].id;

    latte = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Latte', price: 9_000, taxRateBp: 1000 }).expect(201)).body.id;
    kurabiye = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Kurabiye', price: 4_000, taxRateBp: 1000 }).expect(201)).body.id;
    const menu = (await api(A).get('/pos/menu').query({ businessId: A.businessId }).expect(200)).body.items;
    const keyOf = (id: string) => menu.find((i: any) => i.id === id).productKey;
    await api(A).post('/stock/recipes').send({ businessId: A.businessId, kind: 'MENU', productKey: keyOf(latte), name: 'Latte', lines: [{ productId: sut, quantity: 0.2, unitId: unit.lt }] }).expect(201);
    await api(A).post('/stock/recipes').send({ businessId: A.businessId, kind: 'MENU', productKey: keyOf(kurabiye), name: 'Kurabiye', lines: [{ productId: un, quantity: 0.05, unitId: unit.kg }] }).expect(201);

    await api(A)
      .post('/stock/entries')
      .send({
        warehouseId: merkez,
        lines: [
          { productId: sut, quantity: 5, unitId: unit.lt, lotNo: 'L1', expiryDate: istDay(-5) },
          { productId: sut, quantity: 5, unitId: unit.lt, lotNo: 'L2', expiryDate: istDay(-20) },
          { productId: un, quantity: 2, unitId: unit.kg, lotNo: 'U1', expiryDate: istDay(-60) },
        ],
      })
      .expect(201);
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('karantinadaki parti ilk biten ilk çıkar sırasında atlanır, çıkarılınca yeniden kullanılır', async () => {
    await waste(1);
    expect((await lotOf('L1')).remaining).toBe(4);
    // Gerekçe zorunlu.
    await api(A).post(`/stock/lots/${(await lotOf('L1')).id}/quarantine`).send({ reason: 'x' }).expect(400);
    const q = await quarantine('L1');
    expect(q.lot).toMatchObject({ quarantined: true, quarantine: { reason: 'Ambalajda şişme görüldü' } });
    expect(q.canQuarantine).toBe(true);
    const again = await api(A).post(`/stock/lots/${q.lot.id}/quarantine`).send({ reason: 'Yine şüpheli' }).expect(409);
    expect(again.body.code).toBe('LOT_QUARANTINED');
    const list = (await api(A).get('/stock/lots').query({ state: 'QUARANTINE' }).expect(200)).body;
    expect(list.items.map((l: any) => l.lotNo)).toEqual(['L1']);
    expect(list.summary.quarantined).toBe(1);

    await waste(1);
    expect((await lotOf('L1')).remaining).toBe(4);
    expect((await lotOf('L2')).remaining).toBe(4);
    // Açıkça seçilen karantinadaki partiden düşülebilir (ör. imha).
    await api(A).post('/stock/wastes').send({ warehouseId: merkez, lines: [{ productId: sut, quantity: 0.5, unitId: unit.lt, reasonId, lotId: q.lot.id }] }).expect(201);
    expect((await lotOf('L1')).remaining).toBe(3.5);

    // Başka hesap karantinaya alamaz.
    await api(B, B).put('/modules/STOCK').send({ enabled: true }).expect(200);
    await api(B, B).post(`/stock/lots/${q.lot.id}/quarantine`).send({ reason: 'Başka hesap' }).expect(404);

    const r = await release('L1');
    expect(r.lot).toMatchObject({ quarantined: false, quarantine: null });
    await api(A).post(`/stock/lots/${q.lot.id}/release`).send({}).expect(409);
    await waste(1);
    expect((await lotOf('L1')).remaining).toBe(2.5);
    const logs = await db.query(`SELECT action FROM audit_logs WHERE account_id = $1 AND entity_id = $2 ORDER BY created_at`, [A.accountId, q.lot.id]);
    expect(logs.rows.map((x) => x.action)).toEqual(['stock.lot_quarantined', 'stock.lot_released']);
  });

  it('satış ekranında parti engeli: kullanılabilir stok kalmayınca LOT_BLOCKED konur, kalkar; elle işarete dokunulmaz', async () => {
    // L1 2,5 + L2 4 = 6,5 lt. Yalnız L1 karantinada: kullanılabilir 4 → engel yok.
    await quarantine('L1');
    expect(await markOf(latte)).toBeUndefined();
    // İkisi de karantinada: kullanılabilir 0 → Latte satış ekranında kapanır.
    await quarantine('L2');
    expect(await markOf(latte)).toMatchObject({ reason: 'LOT_BLOCKED' });
    const row = (await db.query(`SELECT set_by_name, reason FROM pos_stock_outs WHERE branch_id = $1 AND menu_item_id = $2`, [A.branchId, latte])).rows[0];
    expect(row).toEqual({ set_by_name: 'Parti engeli', reason: 'LOT_BLOCKED' });
    const blocks = (await api(A).get('/stock/lot-blocks').query({ businessId: A.businessId }).expect(200)).body.items;
    expect(blocks).toEqual([expect.objectContaining({ menuItemId: latte, name: 'Latte', branchId: A.branchId })]);

    // Yeni giriş kullanılabilir stok getirir → işaret kalkar.
    await api(A).post('/stock/entries').send({ warehouseId: merkez, lines: [{ productId: sut, quantity: 3, unitId: unit.lt, lotNo: 'L3', expiryDate: istDay(-40) }] }).expect(201);
    expect(await markOf(latte)).toBeUndefined();
    // L3 de karantinaya girince yeniden konur; L2 çıkarılınca kalkar.
    await quarantine('L3');
    expect(await markOf(latte)).toMatchObject({ reason: 'LOT_BLOCKED' });
    await release('L2');
    expect(await markOf(latte)).toBeUndefined();

    // Elle konmuş işaret: sistem değiştirmez ve kaldırmaz.
    await api(A).put('/pos/branch-stock-outs').send({ branchId: A.branchId, menuItemId: kurabiye, out: true, reason: 'SOLD_OUT' }).expect(200);
    await quarantine('U1', un);
    expect(await markOf(kurabiye)).toMatchObject({ reason: 'SOLD_OUT' });
    await release('U1', un);
    expect(await markOf(kurabiye)).toMatchObject({ reason: 'SOLD_OUT' });
    await api(A).put('/pos/branch-stock-outs').send({ branchId: A.branchId, menuItemId: kurabiye, out: false }).expect(200);
    await release('L1');
    await release('L3');
    expect(await marks()).toEqual([]);
  });

  it('geri çağırma belgesi: yüklenir, indirilir, başka hesaptan görünmez; kapanınca eklenebilir ama silinemez', async () => {
    const recall = (await api(A).post('/stock/recalls').send({ businessId: A.businessId, productId: sut, lotNo: 'L3', source: 'SUPPLIER', reason: 'Tedarikçi yazısı geldi' }).expect(201)).body;
    const id = recall.recall.id;
    expect(recall.documents).toEqual([]);
    expect(recall.canAddDocuments).toBe(true);

    const bad = await api(A).post(`/stock/recalls/${id}/documents`).attach('file', Buffer.from('<html>merhaba</html>'), { filename: 'yazi.pdf', contentType: 'application/pdf' }).expect(400);
    expect(bad.body.code).toBe('DOCUMENT_TYPE');
    await api(A).post(`/stock/recalls/${id}/documents`).expect(400);
    const big = Buffer.concat([PDF, Buffer.alloc(10 * 1024 * 1024 + 10)]);
    await api(A).post(`/stock/recalls/${id}/documents`).attach('file', big, 'buyuk.pdf').expect(413);

    const up = await api(A).post(`/stock/recalls/${id}/documents`).attach('file', PDF, 'tedarikçi yazısı.pdf').expect(201);
    expect(up.body).toMatchObject({ fileName: 'tedarikçi yazısı.pdf', mimeType: 'application/pdf', size: PDF.length });
    const detail = (await api(A).get(`/stock/recalls/${id}`).expect(200)).body;
    expect(detail.documents).toEqual([expect.objectContaining({ id: up.body.id, fileName: 'tedarikçi yazısı.pdf', uploadedByName: expect.any(String) })]);

    const dl = await api(A).get(`/stock/recalls/${id}/documents/${up.body.id}`).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    }).expect(200);
    expect(dl.headers['content-type']).toContain('application/pdf');
    expect(dl.headers['content-disposition']).toContain(encodeURIComponent('tedarikçi yazısı.pdf'));
    expect(Buffer.compare(dl.body as Buffer, PDF)).toBe(0);

    // Başka hesap: geri çağırma ve belge görünmez, silinemez.
    await api(B, B).get(`/stock/recalls/${id}/documents/${up.body.id}`).expect(404);
    await api(B, B).delete(`/stock/recalls/${id}/documents/${up.body.id}`).expect(404);
    await api(B, B).post(`/stock/recalls/${id}/documents`).attach('file', PDF, 'b.pdf').expect(404);

    // Sürerken kaldırılabilir.
    await api(A).delete(`/stock/recalls/${id}/documents/${up.body.id}`).expect(204);
    await api(A).get(`/stock/recalls/${id}/documents/${up.body.id}`).expect(404);
    await api(A).post(`/stock/recalls/${id}/documents`).attach('file', PDF, 'ilk.pdf').expect(201);

    await api(manager).post(`/stock/recalls/${id}/close`).send({ disposition: 'RELEASED' }).expect(201);
    const late = await api(A).post(`/stock/recalls/${id}/documents`).attach('file', PDF, 'sonradan.pdf').expect(201);
    const closed = (await api(A).get(`/stock/recalls/${id}`).expect(200)).body;
    expect(closed.documents.map((d: any) => d.fileName)).toEqual(['ilk.pdf', 'sonradan.pdf']);
    expect(closed.canRemoveDocuments).toBe(false);
    const del = await api(A).delete(`/stock/recalls/${id}/documents/${late.body.id}`).expect(409);
    expect(del.body.code).toBe('RECALL_CLOSED');
    const logs = await db.query(`SELECT action FROM audit_logs WHERE account_id = $1 AND entity_id = $2 AND action LIKE 'stock.recall_document%'`, [A.accountId, id]);
    expect(logs.rows.map((x) => x.action).sort()).toEqual(['stock.recall_document_added', 'stock.recall_document_added', 'stock.recall_document_added', 'stock.recall_document_removed']);
  });

  it('depo sayımı: sayan onaylayamaz, ikinci yetkili onaylar ve fark partiye düzeltme olarak yazılır', async () => {
    const recall = (await api(A).post('/stock/recalls').send({ businessId: A.businessId, productId: sut, lotNo: 'L2', source: 'OFFICIAL', reason: 'Resmî yazı' }).expect(201)).body;
    const id = recall.recall.id;
    const lot = recall.lots[0];
    expect(lot).toMatchObject({ countStatus: 'NOT_COUNTED', canCount: true, count: null });
    expect(recall.countSummary).toEqual({ total: 1, notCounted: 1, pending: 0, confirmed: 0 });
    const before = lot.remaining;
    const levelBefore = await level(sut);

    const counted = (await api(A).post(`/stock/recalls/${id}/counts`).send({ lotId: lot.id, countedQuantity: before - 1, note: 'Bir kutu açılmış' }).expect(200)).body;
    const c = counted.lots[0];
    expect(c).toMatchObject({ countStatus: 'PENDING', count: { systemQuantity: before, countedQuantity: before - 1, difference: -1, countedByMe: true, canConfirm: false } });
    const self = await api(A).post(`/stock/recalls/${id}/counts/${c.count.id}/confirm`).expect(409);
    expect(self.body.code).toBe('FOUR_EYES');
    // Yeniden sayım öncekini değiştirir.
    const recount = (await api(A).post(`/stock/recalls/${id}/counts`).send({ lotId: lot.id, countedQuantity: before - 1.5 }).expect(200)).body;
    expect(recount.lots[0].count).toMatchObject({ id: c.count.id, countedQuantity: before - 1.5 });

    const view = (await api(manager).get(`/stock/recalls/${id}`).expect(200)).body;
    expect(view.lots[0].count.canConfirm).toBe(true);
    const ok = (await api(manager).post(`/stock/recalls/${id}/counts/${c.count.id}/confirm`).expect(200)).body;
    expect(ok.lots[0]).toMatchObject({ countStatus: 'CONFIRMED', remaining: before - 1.5, count: { confirmedByName: 'İkinci Yetkili' } });
    expect(ok.countSummary).toEqual({ total: 1, notCounted: 0, pending: 0, confirmed: 1 });
    expect(await level(sut)).toBeCloseTo(levelBefore - 1.5, 4);
    const mv = await db.query(`SELECT type, quantity::float8 AS q FROM stock_movements WHERE source_type = 'STOCK_RECALL_COUNT' AND source_id = $1`, [c.count.id]);
    expect(mv.rows).toEqual([{ type: 'COUNT_CORRECTION', q: -1.5 }]);
    await api(manager).post(`/stock/recalls/${id}/counts/${c.count.id}/confirm`).expect(409);
    const again = await api(manager).post(`/stock/recalls/${id}/counts`).send({ lotId: lot.id, countedQuantity: 1 }).expect(409);
    expect(again.body.code).toBe('COUNT_CONFIRMED');
    // Başka hesap sayım giremez.
    await api(B, B).post(`/stock/recalls/${id}/counts`).send({ lotId: lot.id, countedQuantity: 1 }).expect(404);
    await api(manager).post(`/stock/recalls/${id}/close`).send({ disposition: 'RELEASED' }).expect(201);
  });

  it('sayımda bulunan fazla partiye eklenir; onaylanmamış sayımla kapatma uyarı verir', async () => {
    const recall = (await api(manager).post('/stock/recalls').send({ businessId: A.businessId, productId: sut, lotNo: 'L1', source: 'INTERNAL', reason: 'İç kontrol' }).expect(201)).body;
    const id = recall.recall.id;
    const lot = recall.lots[0];
    const counted = (await api(A).post(`/stock/recalls/${id}/counts`).send({ lotId: lot.id, countedQuantity: lot.remaining + 2 }).expect(200)).body;
    await api(manager).post(`/stock/recalls/${id}/counts/${counted.lots[0].count.id}/confirm`).expect(200);
    const after = await lotOf('L1');
    expect(after.remaining).toBe(lot.remaining + 2);
    expect(after.received).toBe(lot.received);

    // İkinci geri çağırma: sayım onay bekliyorken kapatılır → uyarı.
    await api(A).post(`/stock/recalls/${id}/close`).send({ disposition: 'RELEASED' }).expect(201);
    const r2 = (await api(manager).post('/stock/recalls').send({ businessId: A.businessId, productId: sut, lotNo: 'L3', source: 'INTERNAL', reason: 'Yeniden kontrol' }).expect(201)).body;
    await api(manager).post(`/stock/recalls/${r2.recall.id}/counts`).send({ lotId: r2.lots[0].id, countedQuantity: 1 }).expect(200);
    const closed = (await api(A).post(`/stock/recalls/${r2.recall.id}/close`).send({ disposition: 'RELEASED' }).expect(201)).body;
    expect(closed.warning).toContain('1 depoda sayım onay bekliyordu');
    expect(closed.recall.status).toBe('CLOSED');
    // Kapanmış geri çağırmada sayım girilemez ya da onaylanamaz.
    await api(manager).post(`/stock/recalls/${r2.recall.id}/counts`).send({ lotId: r2.lots[0].id, countedQuantity: 1 }).expect(404);
    await api(manager).post(`/stock/recalls/${r2.recall.id}/counts/${closed.lots[0].count.id}/confirm`).expect(409);
  });
  it('seçenek reçetesinin malzemesi kullanılamazsa seçenek de kapanır; son kullanma geçen parti de engeller', async () => {
    const yulaf = (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: (await api(A).get('/stock/categories').query({ businessId: A.businessId }).expect(200)).body.items[0].id, name: 'Yulaf sütü', unitId: unit.lt, trackLots: true }).expect(201)).body.id;
    const g = (await api(A).post('/pos/option-groups').send({ businessId: A.businessId, name: 'Süt türü', options: [{ name: 'İnek' }, { name: 'Yulaf', priceDelta: 1_000 }] }).expect(201)).body.id;
    const groups = (await api(A).get('/pos/option-groups').query({ businessId: A.businessId }).expect(200)).body.groups;
    const opt = groups.find((x: any) => x.id === g).options.find((o: any) => o.name === 'Yulaf');
    expect(opt.saleKey).toBeTruthy();
    const cappuccino = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Cappuccino', price: 9_000, taxRateBp: 1000 }).expect(201)).body.id;
    const key = (await api(A).get('/pos/menu').query({ businessId: A.businessId }).expect(200)).body.items.find((i: any) => i.id === cappuccino).productKey;
    await api(A)
      .post('/stock/recipes')
      .send({ businessId: A.businessId, kind: 'MENU', productKey: key, name: 'Cappuccino', lines: [], groups: [{ name: 'Süt', required: false, options: [{ name: 'Yulaf', saleKey: opt.saleKey, lines: [{ productId: yulaf, quantity: 0.2, unitId: unit.lt }] }] }] })
      .expect(201);
    const optMark = async () => (await marks()).find((m) => m.optionId === opt.id);

    // Yalnız son kullanma tarihi geçmiş parti: giriş anında engel konur.
    await api(A).post('/stock/entries').send({ warehouseId: merkez, lines: [{ productId: yulaf, quantity: 2, unitId: unit.lt, lotNo: 'Y0', expiryDate: istDay(3) }] }).expect(201);
    expect(await optMark()).toMatchObject({ reason: 'LOT_BLOCKED' });
    const row = (await db.query(`SELECT set_by_name, name, menu_item_id FROM pos_stock_outs WHERE branch_id = $1 AND option_id = $2`, [A.branchId, opt.id])).rows[0];
    expect(row).toEqual({ set_by_name: 'Parti engeli', name: 'Süt türü: Yulaf', menu_item_id: null });
    const blocks = (await api(A).get('/stock/lot-blocks').query({ businessId: A.businessId }).expect(200)).body.items;
    expect(blocks.some((b: any) => b.optionId === opt.id && b.menuItemId === null)).toBe(true);

    // Taze parti gelince kalkar; o da karantinaya girince yeniden konur, çıkınca kalkar.
    await api(A).post('/stock/entries').send({ warehouseId: merkez, lines: [{ productId: yulaf, quantity: 2, unitId: unit.lt, lotNo: 'Y1', expiryDate: istDay(-30) }] }).expect(201);
    expect(await optMark()).toBeUndefined();
    await quarantine('Y1', yulaf);
    expect(await optMark()).toMatchObject({ reason: 'LOT_BLOCKED' });
    await release('Y1', yulaf);
    expect(await optMark()).toBeUndefined();
  });
});
