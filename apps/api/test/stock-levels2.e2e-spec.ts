/**
 * Stok ikinci tur: şubeye özel kritik/azami seviye, şube × ürün stok
 * matrisi, şubeler geneli kritik liste ve stok durumu tablosundan toplu
 * düzeltme. Şube kapsamı, yetki ve hesaplar arası ayrım ayrıca denenir.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

interface Person {
  token: string;
  membershipId: string;
}

describe('stok seviyeleri (ikinci tur)', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let kmgr: Person; // Kadıköy şube müdürü: stok görür, düzeltemez, kart yönetemez
  let unit: Record<string, string>;
  let merkezDepo: string;
  let kadikoyDepo: string;
  let un: string; // stok birimi g; kart: kritik 5.000, azami 20.000
  let bardak: string; // stok birimi adet; kart: kritik 100

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const auditActions = async (action: string) => (await api(A).get('/account/audit-logs').query({ action, limit: 100 }).expect(200)).body.items as any[];
  const notesFor = async (p: { token: string }, productId: string) =>
    ((await api(p).get('/notifications?limit=100').expect(200)).body.items as any[]).filter((n) => n.kind === 'STOCK_CRITICAL' && n.entityId === productId);
  const setQty = (warehouseId: string, productId: string, newQuantity: number) => api(A).post('/stock/adjustments').send({ warehouseId, productId, newQuantity, reasonCode: 'COUNT_DIFF' }).expect(200);
  const critical = async (p: { token: string } = A) => (await api(p).get('/stock/levels/critical').query({ businessId: A.businessId }).expect(200)).body;
  const key = (r: { productId: string; branchId: string }) => `${r.productId === un ? 'un' : r.productId === bardak ? 'bardak' : r.productId}@${r.branchId === A.branchId ? 'merkez' : r.branchId === kadikoyId ? 'kadikoy' : r.branchId}`;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Seviye Kafe');
    B = await signup(app, 'Başka Seviye');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    const roles = await api(A).get('/roles').expect(200);
    const roleId = roles.body.find((r: any) => r.name === 'Şube Müdürü').id;
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('seviye'), roleId, units: [{ branchId: kadikoyId }] }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: 'Müdür Kadıköy', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    kmgr = { token: acc.body.accessToken, membershipId: acc.body.membershipId };

    await api(A).put('/modules/STOCK').send({ enabled: true }).expect(200);
    await api(B, B).put('/modules/STOCK').send({ enabled: true }).expect(200);
    unit = Object.fromEntries((await api(A).get('/stock/units').expect(200)).body.items.map((u: any) => [u.abbreviation, u.id]));
    const depots = await api(A).get('/stock/warehouses').expect(200);
    merkezDepo = depots.body.items.find((w: any) => w.branchId === A.branchId).id;
    kadikoyDepo = depots.body.items.find((w: any) => w.branchId === kadikoyId).id;
    const cat = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Kuru gıda' }).expect(201)).body.id;
    un = (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name: 'Un', unitId: unit.g, criticalLevel: 5000, maxLevel: 20000 }).expect(201)).body.id;
    bardak = (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name: 'Bardak', unitId: unit.adet, criticalLevel: 100 }).expect(201)).body.id;
    await setQty(merkezDepo, un, 8000);
    await setQty(kadikoyDepo, un, 3000);
    await setQty(merkezDepo, bardak, 50);
    await setQty(kadikoyDepo, bardak, 500);
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('kart değeriyle şubeler geneli kritik liste: eksik ve azamiye tamamlama önerisi', async () => {
    const body = await critical();
    expect(body.items.map(key).sort()).toEqual(['bardak@merkez', 'un@kadikoy']);
    const unK = body.items.find((r: any) => r.productId === un);
    expect(unK).toMatchObject({ quantity: 3000, criticalLevel: 5000, maxLevel: 20000, criticalSource: 'CARD', shortage: 2000, suggestion: 17000, suggestionBasis: 'MAX', branchName: 'Kadıköy' });
    const bar = body.items.find((r: any) => r.productId === bardak);
    expect(bar).toMatchObject({ quantity: 50, criticalLevel: 100, maxLevel: null, shortage: 50, suggestion: 50, suggestionBasis: 'CRITICAL' });
    expect(body.total).toMatchObject({ count: 2, productCount: 2, branchCount: 2 });
    const file = await api(A).get('/stock/levels/critical/export').query({ businessId: A.businessId, format: 'xlsx' }).expect(200);
    expect(file.headers['content-type']).toContain('spreadsheetml');
    // Miktar depolara ayrılır; ikinci deponun boş kaydı yoksa listede çıkmaz, arşivlenen depo düşer.
    expect(unK.warehouses).toEqual([{ id: kadikoyDepo, name: expect.any(String), quantity: 3000 }]);
    const arka = (await api(A).post('/stock/warehouses').send({ branchId: kadikoyId, name: 'Arka depo' }).expect(201)).body.id as string;
    await setQty(arka, un, 1000);
    await setQty(kadikoyDepo, un, 2000);
    const split = (await critical()).items.find((r: any) => r.productId === un);
    expect(split).toMatchObject({ quantity: 3000, warehouses: [{ id: kadikoyDepo, quantity: 2000 }, { id: arka, name: 'Arka depo', quantity: 1000 }] });
    const csv = await api(A).get('/stock/levels/critical/export').query({ businessId: A.businessId, format: 'csv' }).expect(200);
    expect(csv.text).toContain('Arka depo: 1.000');
    await setQty(arka, un, 0);
    await setQty(kadikoyDepo, un, 3000);
    await api(A).post(`/stock/warehouses/${arka}/archive`).expect((r) => { if (r.status >= 300) throw new Error(r.text); });
    expect((await critical()).items.find((r: any) => r.productId === un).warehouses).toEqual([{ id: kadikoyDepo, name: expect.any(String), quantity: 3000 }]);
  });

  it('şube ezmesi kritik listeyi, durum tablosunu, ürün listesini ve genel bakışı değiştirir', async () => {
    // Azami (karttan 20.000) kritik seviyeden küçük kalamaz.
    await api(A).put(`/stock/products/${un}/branch-levels`).send({ levels: [{ branchId: A.branchId, criticalLevel: 30000 }] }).expect(400);
    const set = await api(A).put(`/stock/products/${un}/branch-levels`).send({ levels: [{ branchId: A.branchId, criticalLevel: 10000, maxLevel: null }] }).expect(200);
    expect(set.body.changed).toBe(1);
    const merkez = set.body.branches.find((b: any) => b.branchId === A.branchId);
    expect(merkez).toMatchObject({ criticalLevel: 10000, maxLevel: null, effectiveCritical: 10000, effectiveMax: 20000, criticalSource: 'BRANCH', maxSource: 'CARD', quantity: 8000, status: 'CRITICAL', canEdit: true });
    expect(set.body.branches.find((b: any) => b.branchId === kadikoyId)).toMatchObject({ criticalLevel: null, effectiveCritical: 5000, criticalSource: 'CARD' });

    expect((await critical()).items.map(key).sort()).toEqual(['bardak@merkez', 'un@kadikoy', 'un@merkez']);
    const status = await api(A).get('/stock/levels').query({ businessId: A.businessId, critical: true }).expect(200);
    const row = status.body.items.find((r: any) => r.productId === un);
    expect(row.criticalBranchIds.sort()).toEqual([A.branchId, kadikoyId].sort());
    expect(row.hasBranchLevels).toBe(true);
    // Şube süzgeciyle kritik sütunu o şubenin etkin değerini gösterir.
    const merkezStatus = await api(A).get('/stock/levels').query({ businessId: A.businessId, branchId: A.branchId }).expect(200);
    expect(merkezStatus.body.items.find((r: any) => r.productId === un)).toMatchObject({ criticalLevel: 10000, branchOverride: true, critical: true });
    const products = await api(A).get('/stock/products').query({ businessId: A.businessId, critical: true }).expect(200);
    expect(products.body.items.find((p: any) => p.id === un).criticalBranchIds).toContain(A.branchId);
    const overview = await api(A).get('/stock/overview').expect(200);
    expect(overview.body.critical.find((c: any) => c.productId === un && c.branchId === A.branchId)).toMatchObject({ criticalLevel: 10000 });

    const audits = await auditActions('stock.branch_levels_set');
    expect(audits).toHaveLength(1);
    expect(audits[0].meta.changes[0]).toMatchObject({ branchId: A.branchId, before: { critical: null, max: null }, after: { critical: 10000, max: null } });
    // Aynı değer yeniden gönderilirse denetim kaydı çoğalmaz.
    await api(A).put(`/stock/products/${un}/branch-levels`).send({ levels: [{ branchId: A.branchId, criticalLevel: 10000 }] }).expect(200);
    expect(await auditActions('stock.branch_levels_set')).toHaveLength(1);
  });

  it('0 o şubede izlemeyi kapatır; boş bırakmak kart değerine döndürür; bildirim etkin seviyeye bakar', async () => {
    const off = await api(A).put(`/stock/products/${bardak}/branch-levels`).send({ levels: [{ branchId: A.branchId, criticalLevel: 0 }] }).expect(200);
    expect(off.body.branches.find((b: any) => b.branchId === A.branchId)).toMatchObject({ criticalLevel: 0, effectiveCritical: null, monitoringOff: true, status: 'OK' });
    expect((await critical()).items.map(key)).not.toContain('bardak@merkez');
    // İzlemesi kapalı şubede düşüş bildirim üretmez.
    await setQty(merkezDepo, bardak, 200);
    await setQty(merkezDepo, bardak, 10);
    expect(await notesFor(A, bardak)).toHaveLength(0);

    // Kadıköy'de un için daha düşük eşik: 3.000 g artık kritik değil; 1.500'e inince bir bildirim.
    await api(A).put(`/stock/products/${un}/branch-levels`).send({ levels: [{ branchId: kadikoyId, criticalLevel: 2000 }] }).expect(200);
    expect((await critical()).items.map(key)).not.toContain('un@kadikoy');
    expect(await notesFor(A, un)).toHaveLength(0);
    await setQty(kadikoyDepo, un, 1500);
    const notes = await notesFor(A, un);
    expect(notes).toHaveLength(1);
    expect(notes[0].title).toContain('Kadıköy');
    expect(notes[0].body).toContain('2.000 g');

    // Boş bırakılan (null) alanlar ezmeyi siler; kart değeri geri gelir.
    await api(A).put(`/stock/products/${bardak}/branch-levels`).send({ levels: [{ branchId: A.branchId, criticalLevel: null, maxLevel: null }] }).expect(200);
    const rows = await db.query(`SELECT count(*)::int AS n FROM stock_branch_levels WHERE product_id = $1`, [bardak]);
    expect(rows.rows[0].n).toBe(0);
    expect((await critical()).items.map(key)).toContain('bardak@merkez');
  });

  it('matris şube toplamlarını doğru verir ve kapsam dışı şubeyi göstermez', async () => {
    await api(A).post('/stock/warehouses').send({ branchId: A.branchId, name: 'Soğuk Depo' }).expect(201);
    const soguk = (await api(A).get('/stock/warehouses').expect(200)).body.items.find((w: any) => w.name === 'Soğuk Depo').id;
    await setQty(soguk, un, 4000);
    const m = await api(A).get('/stock/levels/matrix').query({ businessId: A.businessId }).expect(200);
    expect(m.body.branches.map((b: any) => b.name)).toEqual(['Merkez', 'Kadıköy']);
    const unRow = m.body.items.find((r: any) => r.productId === un);
    // Merkez: 8.000 + 4.000 (iki depo), Kadıköy 1.500.
    expect(unRow.cells.map((c: any) => c.quantity)).toEqual([12000, 1500]);
    expect(unRow.total).toBe(13500);
    expect(unRow.cells[0]).toMatchObject({ criticalLevel: 10000, maxLevel: 20000, overridden: true, status: 'OK' });
    expect(unRow.cells[1]).toMatchObject({ criticalLevel: 2000, status: 'CRITICAL' });
    const onlyCritical = await api(A).get('/stock/levels/matrix').query({ businessId: A.businessId, critical: true }).expect(200);
    expect(onlyCritical.body.items.map((r: any) => r.productId).sort()).toEqual([bardak, un].sort());
    const file = await api(A).get('/stock/levels/matrix/export').query({ businessId: A.businessId, format: 'xlsx' }).expect(200);
    expect(file.headers['content-type']).toContain('spreadsheetml');

    // Kadıköy müdürü yalnız kendi şubesini görür; seviye ezemez.
    const km = await api(kmgr).get('/stock/levels/matrix').expect(200);
    expect(km.body.branches.map((b: any) => b.id)).toEqual([kadikoyId]);
    expect(km.body.items.find((r: any) => r.productId === un).cells).toHaveLength(1);
    expect(km.body.items.find((r: any) => r.productId === un).total).toBe(1500);
    expect((await api(kmgr).get('/stock/levels/critical').expect(200)).body.items.every((r: any) => r.branchId === kadikoyId)).toBe(true);
    const kLevels = await api(kmgr).get(`/stock/products/${un}/branch-levels`).expect(200);
    expect(kLevels.body.branches.map((b: any) => b.branchId)).toEqual([kadikoyId]);
    expect(kLevels.body.canEdit).toBe(false);
    await api(kmgr).put(`/stock/products/${un}/branch-levels`).send({ levels: [{ branchId: kadikoyId, criticalLevel: 1 }] }).expect(403);
  });

  it('matris kategori ve ada göre süzülür (ekran ve dosya); ikisi birlikte de geçer', async () => {
    const cat = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'İçecek' }).expect(201)).body.id;
    const cola = (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name: 'Kola', unitId: unit.adet }).expect(201)).body.id;
    const ids = async (q: Record<string, unknown>) => (await api(A).get('/stock/levels/matrix').query({ businessId: A.businessId, ...q }).expect(200)).body.items.map((r: any) => r.productId).sort();
    expect(await ids({})).toEqual([un, bardak, cola].sort());
    expect(await ids({ categoryId: cat })).toEqual([cola]);
    expect(await ids({ q: 'BARD' })).toEqual([bardak]);
    expect(await ids({ categoryId: cat, q: 'bardak' })).toEqual([]);
    const csv = (await api(A).get('/stock/levels/matrix/export').query({ businessId: A.businessId, categoryId: cat, format: 'csv' }).expect(200)).text;
    expect(csv).toContain('Kola');
    expect(csv).not.toContain('Bardak');
  });

  it('toplu düzeltme tek gerekçe ve ortak kaynak kimliğiyle yazılır, denetlenir; yetkisize 403', async () => {
    const lines = [
      { productId: un, quantity: 7000 },
      { productId: bardak, quantity: 10 }, // değişmeyen satır hareket yazmaz
    ];
    await api(kmgr).post('/stock/levels/bulk-adjust').send({ warehouseId: kadikoyDepo, reason: 'COUNT_DIFF', lines }).expect(403);
    await api(A).post('/stock/levels/bulk-adjust').send({ warehouseId: merkezDepo, reason: 'OTHER', lines }).expect(400);
    await api(A).post('/stock/levels/bulk-adjust').send({ warehouseId: merkezDepo, reason: 'COUNT_DIFF', lines: [lines[0], lines[0]] }).expect(400);
    await api(A).post('/stock/levels/bulk-adjust').send({ warehouseId: merkezDepo, reason: 'COUNT_DIFF', lines: [] }).expect(400);
    const tooMany = Array.from({ length: 501 }, () => ({ productId: un, quantity: 1 }));
    await api(A).post('/stock/levels/bulk-adjust').send({ warehouseId: merkezDepo, reason: 'COUNT_DIFF', lines: tooMany }).expect(400);

    const res = await api(A).post('/stock/levels/bulk-adjust').send({ warehouseId: merkezDepo, reason: 'COUNT_DIFF', note: 'Ay sonu sayımı', lines }).expect(200);
    expect(res.body).toMatchObject({ lineCount: 2, changedCount: 1, totalDifference: -1000 });
    const moves = await db.query(`SELECT product_id, type, quantity::float8 AS q, reason_code, note, source_type FROM stock_movements WHERE source_id = $1`, [res.body.batchId]);
    expect(moves.rows).toEqual([{ product_id: un, type: 'ADJUSTMENT', q: -1000, reason_code: 'COUNT_DIFF', note: 'Ay sonu sayımı', source_type: 'ADJUSTMENT' }]);
    const audits = await auditActions('stock.bulk_adjusted');
    expect(audits).toHaveLength(1);
    expect(audits[0].meta).toMatchObject({ lineCount: 1, sentCount: 2, totalDifference: -1000, reason: 'Sayım farkı', batchId: res.body.batchId });

    // İki satır birden değişince ikisi de aynı kaynak kimliğini taşır.
    const two = await api(A)
      .post('/stock/levels/bulk-adjust')
      .send({ warehouseId: merkezDepo, reason: 'LOSS', lines: [{ productId: un, quantity: 6500 }, { productId: bardak, quantity: 0 }] })
      .expect(200);
    expect(two.body.changedCount).toBe(2);
    const batch = await db.query(`SELECT count(*)::int AS n, count(DISTINCT source_id)::int AS s FROM stock_movements WHERE source_id = $1`, [two.body.batchId]);
    expect(batch.rows[0]).toEqual({ n: 2, s: 1 });
  });

  it('toplu düzeltmede miktar başka birimle (alış birimi) girilebilir; stok birimine çevrilir', async () => {
    const lvl = async () => Number((await db.query(`SELECT quantity::float8 AS q FROM stock_levels WHERE warehouse_id = $1 AND product_id = $2`, [merkezDepo, un])).rows[0].q);
    expect(await lvl()).toBe(6500);
    const res = await api(A).post('/stock/levels/bulk-adjust').send({ warehouseId: merkezDepo, reason: 'COUNT_DIFF', lines: [{ productId: un, quantity: 6, unitId: unit.kg }] }).expect(200);
    expect(res.body).toMatchObject({ changedCount: 1, totalDifference: -500 });
    expect(await lvl()).toBe(6000);
    // Farklı aile birimi reddedilir.
    await api(A).post('/stock/levels/bulk-adjust').send({ warehouseId: merkezDepo, reason: 'COUNT_DIFF', lines: [{ productId: un, quantity: 1, unitId: unit.lt }] }).expect(400);
  });

  it('başka hesap ürün seviyelerini, matrisi ve toplu düzeltmeyi göremez', async () => {
    await api(B, B).get(`/stock/products/${un}/branch-levels`).expect(404);
    await api(B, B).put(`/stock/products/${un}/branch-levels`).send({ levels: [{ branchId: B.branchId, criticalLevel: 1 }] }).expect(404);
    await api(B, B).post('/stock/levels/bulk-adjust').send({ warehouseId: merkezDepo, reason: 'COUNT_DIFF', lines: [{ productId: un, quantity: 1 }] }).expect(404);
    const m = await api(B, B).get('/stock/levels/matrix').expect(200);
    expect(m.body.items.some((r: any) => r.productId === un)).toBe(false);
    expect(m.body.branches.map((b: any) => b.id)).toEqual([B.branchId]);
    const c = await api(B, B).get('/stock/levels/critical').expect(200);
    expect(c.body.items).toHaveLength(0);
    // A'nın şubesine ezme yazamaz (şube kendi hesabında yok).
    const bProduct = await api(B, B).get('/stock/levels/matrix').query({ businessId: A.businessId });
    expect(bProduct.status).toBe(403);
  });
});
