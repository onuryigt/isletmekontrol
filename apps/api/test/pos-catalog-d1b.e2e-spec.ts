/**
 * D1b (geriye dönük düzeltme): ürün ve kategori kopyalama, kategori tipi
 * (ciro dışı satış ciroya girmez) ve görseli, ürünün son 30 gün satışı,
 * toplu fiyatın tek adımda geri alınması (ileri tarihliler dahil),
 * Hollandaca içerik dili.
 */
import { INestApplication } from '@nestjs/common';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import request from 'supertest';

import { createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(120_000);

const DAY = 86_400_000;
const istDay = (offset: number) => new Date(Date.now() + 3 * 3600_000 - offset * DAY).toISOString().slice(0, 10);
// 1×1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

describe('D1b katalog ekleri', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let db: Client;
  let uploadDir: string;
  let cashier: Person;
  let kadikoyId: string;
  let deviceToken: string;
  let session: string;
  let cash: { id: string };
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login, cmd } = kit;
  const T = () => terminal(deviceToken, session);
  const range = { from: istDay(1), to: istDay(0) };
  const menu = async () => (await api(A).get('/pos/menu').query({ businessId: A.businessId }).expect(200)).body;
  const item = async (body: Record<string, unknown>) => (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, ...body }).expect(201)).body;
  const category = async (body: Record<string, unknown>) => (await api(A).post('/pos/menu/categories').send({ businessId: A.businessId, ...body }).expect(201)).body;
  const openTicket = async () => (await T().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;

  beforeAll(async () => {
    uploadDir = mkdtempSync(join(tmpdir(), 'pos-d1b-'));
    process.env.UPLOAD_DIR = uploadDir;
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Kopya Kafe');
    B = await signup(app, 'Komşu Kafe');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    await api(B, B).put('/modules/POS').send({ enabled: true }).expect(200);
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    cashier = await invite('Personel', [{ branchId: A.branchId }], 'Merkez Kasa');
    await api(A).put(`/pos/staff/${cashier.membershipId}/pin`).send({ pin: '2580' }).expect(200);
    deviceToken = (await pairedTerminal(A, A.branchId, 'Kasa 1')).deviceToken;
    session = await login(deviceToken, cashier.membershipId, '2580');
    cash = (await api(A).get('/pos/payment-methods').query({ businessId: A.businessId }).expect(200)).body.methods.find((m: any) => m.kind === 'CASH');
  });
  afterAll(async () => {
    await db.end();
    await app.close();
    delete process.env.UPLOAD_DIR;
    rmSync(uploadDir, { recursive: true, force: true });
  });

  it('ürün kopyası: fiyatlar ve seçenek bağları kopyalanır; barkod ve kod tekrarlanmaz', async () => {
    const cat = await category({ name: 'Kahveler' });
    const group = (await api(A).post('/pos/option-groups').send({ businessId: A.businessId, name: 'Süt', options: [{ name: 'Yulaf', priceDelta: 500 }, { name: 'Laktozsuz' }] }).expect(201)).body;
    const latte = await item({ name: 'Latte', code: 'LAT', barcode: '8690000000999', barcodes: ['LAT-EK'], price: 9_000, taxRateBp: 1000, menuCategoryId: cat.id, color: '#7a4b2a', nameI18n: { en: 'Latte', nl: 'Koffie verkeerd' } });
    await api(A).put(`/pos/menu/items/${latte.id}/option-groups`).send({ groupIds: [group.id] }).expect(200);
    await api(A).put(`/pos/menu/items/${latte.id}/branches/${kadikoyId}`).send({ price: 9_500 }).expect(200);
    const later = new Date(Date.now() + 5 * DAY).toISOString();
    await api(A).post(`/pos/menu/items/${latte.id}/scheduled-prices`).send({ price: 9_900, effectiveFrom: later }).expect(201);

    const copy = (await api(A).post(`/pos/menu/items/${latte.id}/copy`).expect(201)).body;
    expect(copy).toMatchObject({ name: 'Latte (kopya)', price: 9_000, taxRateBp: 1000, menuCategoryId: cat.id, code: null, barcode: null, color: '#7a4b2a' });
    const again = (await api(A).post(`/pos/menu/items/${latte.id}/copy`).expect(201)).body;
    expect(again.name).toBe('Latte (kopya 2)');

    const m = await menu();
    const c = m.items.find((i: any) => i.id === copy.id);
    expect(c.optionGroupIds).toEqual([group.id]);
    expect(c.barcodes).toEqual([]);
    expect(c.nameI18n).toEqual({ en: 'Latte', nl: 'Koffie verkeerd' });
    expect(c.branchPrices).toEqual([expect.objectContaining({ branchId: kadikoyId, price: 9_500 })]);
    expect(c.scheduledPrices).toEqual([expect.objectContaining({ price: 9_900 })]);
    // Asıl ürünün barkodu hâlâ asıl üründe; kopya barkodsuz (satış ekranında okutulan asıl ürün).
    const pkg = (await T().get('/pos/menu/terminal').expect(200)).body;
    expect(pkg.items.filter((i: any) => i.barcode === '8690000000999' || i.barcodes.includes('LAT-EK')).map((i: any) => i.id)).toEqual([latte.id]);

    // Arşivdeki ürün kopyalanmaz; başka hesap kopyalayamaz.
    await api(A).patch(`/pos/menu/items/${again.id}`).send({ archived: true }).expect(200);
    expect((await api(A).post(`/pos/menu/items/${again.id}/copy`).expect(400)).body.code).toBe('POS_ITEM_ARCHIVED');
    await api(B, B).post(`/pos/menu/items/${latte.id}/copy`).expect(404);
    // POS-4 açık fiyat (dinamik fiyat) bayrağı da kopyalanır.
    const open = await item({ name: 'Serbest tutar d1b', price: 0, openPrice: true });
    const openCopy = (await api(A).post(`/pos/menu/items/${open.id}/copy`).expect(201)).body;
    expect(openCopy).toMatchObject({ name: 'Serbest tutar d1b (kopya)', openPrice: true });
  });

  it('kategori kopyası ayarlarını ve satıştaki ürünlerini alır', async () => {
    const root = await category({ name: 'Tatlılar', color: '#aa3355', kind: 'EXTRA', nameI18n: { nl: 'Desserts' } });
    await item({ name: 'Baklava', price: 12_000, menuCategoryId: root.id });
    const old = await item({ name: 'Eski tatlı', price: 1_000, menuCategoryId: root.id });
    await api(A).patch(`/pos/menu/items/${old.id}`).send({ archived: true }).expect(200);
    const copy = (await api(A).post(`/pos/menu/categories/${root.id}/copy`).send({}).expect(201)).body;
    expect(copy).toMatchObject({ name: 'Tatlılar (kopya)', color: '#aa3355', kind: 'EXTRA', copiedItems: 1 });
    const m = await menu();
    expect(m.categories.find((c: any) => c.id === copy.id)).toMatchObject({ kind: 'EXTRA', nameI18n: { nl: 'Desserts' }, itemCount: 1 });
    expect(m.items.filter((i: any) => i.menuCategoryId === copy.id).map((i: any) => i.name)).toEqual(['Baklava (kopya)']);
    const bare = (await api(A).post(`/pos/menu/categories/${root.id}/copy`).send({ withItems: false }).expect(201)).body;
    expect(bare).toMatchObject({ name: 'Tatlılar (kopya 2)', copiedItems: 0 });
  });

  it('kategori görseli yüklenir, pakette görünür, kaldırılır', async () => {
    const cat = await category({ name: 'Görselli' });
    const up = (await api(A).post(`/pos/menu/categories/${cat.id}/image`).attach('file', PNG, 'kat.png').expect(200)).body;
    expect(up.imageUrl).toMatch(/^\/pos\/images\/.+\.png$/);
    expect((await menu()).categories.find((c: any) => c.id === cat.id).imageUrl).toBe(up.imageUrl);
    expect((await T().get('/pos/menu/terminal').expect(200)).body.categories.find((c: any) => c.id === cat.id).imageUrl).toBe(up.imageUrl);
    await api(A).get(up.imageUrl).expect(200);
    await api(A).post(`/pos/menu/categories/${cat.id}/image`).attach('file', Buffer.from('metin'), 'x.txt').expect(400);
    await api(B, B).post(`/pos/menu/categories/${cat.id}/image`).attach('file', PNG, 'kat.png').expect(404);
    await api(A).delete(`/pos/menu/categories/${cat.id}/image`).expect(200);
    expect((await menu()).categories.find((c: any) => c.id === cat.id).imageUrl).toBeNull();
    await api(A).get(up.imageUrl).expect(404);
  });

  it('ciro dışı kategori satışı ciro raporuna girmez; fişte ve ürünün 30 gün satışında görünür', async () => {
    const before = (await api(A).get('/sales/summary').query({ ...range, branchId: A.branchId }).expect(200)).body.totals;
    const deposit = await category({ name: 'Depozito', kind: 'EXCLUDED' });
    expect(deposit.kind).toBe('EXCLUDED');
    await api(A).post('/pos/menu/categories').send({ businessId: A.businessId, name: 'Hatalı', kind: 'BAŞKA' }).expect(400);
    const sub = await category({ name: 'Şişe', parentId: deposit.id });
    const bottle = await item({ name: 'Şişe depozitosu', price: 500, taxRateBp: 0, menuCategoryId: sub.id });
    const box = await item({ name: 'Kutu depozitosu', price: 300, taxRateBp: 0, menuCategoryId: deposit.id });
    const tea = await item({ name: 'Çay d1b', price: 2_000 });
    let t = await openTicket();
    t = (await cmd(T(), t, { type: 'ADD_ITEM', menuItemId: bottle.id, quantity: 2 })).ticket;
    t = (await cmd(T(), t, { type: 'ADD_ITEM', menuItemId: box.id })).ticket;
    t = (await cmd(T(), t, { type: 'ADD_ITEM', menuItemId: tea.id })).ticket;
    t = (await cmd(T(), t, { type: 'PAY', paymentMethodId: cash.id, tendered: 5_000 })).ticket;
    const sale = (await db.query(`SELECT id, total, non_revenue_total FROM sales WHERE account_id = $1 AND external_id = $2`, [A.accountId, t.id])).rows[0];
    expect(sale).toMatchObject({ total: 3_300, non_revenue_total: 1_300 });
    const lines = (await db.query(`SELECT name, non_revenue FROM sale_items WHERE sale_id = $1 ORDER BY name`, [sale.id])).rows;
    expect(lines).toEqual([
      { name: 'Kutu depozitosu', non_revenue: true },
      { name: 'Çay d1b', non_revenue: false },
      { name: 'Şişe depozitosu', non_revenue: true },
    ]);
    const after = (await api(A).get('/sales/summary').query({ ...range, branchId: A.branchId }).expect(200)).body.totals;
    expect(after.gross - before.gross).toBe(2_000);
    expect(after.net - before.net).toBe(2_000);
    expect(after.nonRevenue - (before.nonRevenue ?? 0)).toBe(1_300);

    const s = (await api(A).get(`/pos/menu/items/${bottle.id}/sales`).expect(200)).body;
    expect(s).toMatchObject({ days: 30, quantity: 2, revenue: 1_000, receipts: 1 });
    expect(s.daily).toHaveLength(1);
    const all = (await api(A).get('/pos/menu/sales').query({ businessId: A.businessId }).expect(200)).body;
    expect(all.items).toEqual(expect.arrayContaining([{ itemId: tea.id, quantity: 1, revenue: 2_000 }]));
    expect((await api(A).get(`/pos/menu/items/${randomUUID()}/sales`).expect(404)).body).toBeTruthy();
    await api(B, B).get(`/pos/menu/items/${bottle.id}/sales`).expect(404);
  });

  it('toplu fiyat ve KDV tek adımda geri alınır; ileri tarihli fiyatlar iptal edilir; sonradan değişen atlanır', async () => {
    const a = await item({ name: 'Su d1b', price: 1_000, taxRateBp: 1000 });
    const b = await item({ name: 'Ayran d1b', price: 2_000, taxRateBp: 1000 });
    const c = await item({ name: 'Soda d1b', price: 3_000, taxRateBp: 1000 });
    const r1 = (
      await api(A)
        .put('/pos/menu/items/bulk')
        .send({ businessId: A.businessId, priceReason: 'Zam', items: [{ id: a.id, price: 1_100, taxRateBp: 2000 }, { id: b.id, price: 2_200 }, { id: c.id, price: 3_000 }] })
        .expect(200)
    ).body;
    expect(r1).toMatchObject({ updated: 2, unchanged: 1 });
    expect(r1.batchId).toBeTruthy();
    const last = (await api(A).get('/pos/menu/price-batches/last').query({ businessId: A.businessId }).expect(200)).body.batch;
    expect(last).toMatchObject({ id: r1.batchId, source: 'BULK', reason: 'Zam', itemCount: 2, priceCount: 2, taxCount: 1, scheduledCount: 0 });
    // Sonradan elle değişen ürün geri almada atlanır.
    await api(A).patch(`/pos/menu/items/${b.id}`).send({ price: 2_500 }).expect(200);
    const undo = (await api(A).post(`/pos/menu/price-batches/${r1.batchId}/undo`).expect(200)).body;
    expect(undo).toMatchObject({ prices: 1, taxes: 1, cancelled: 0, skipped: ['Ayran d1b'] });
    let m = await menu();
    expect(m.items.find((i: any) => i.id === a.id)).toMatchObject({ price: 1_000, taxRateBp: 1000 });
    expect(m.items.find((i: any) => i.id === b.id)).toMatchObject({ price: 2_500 });
    await api(A).post(`/pos/menu/price-batches/${r1.batchId}/undo`).expect(400);
    expect((await api(A).get('/pos/menu/price-batches/last').query({ businessId: A.businessId }).expect(200)).body.batch).toBeNull();
    // Geri alma fiyat geçmişine yazılır.
    const hist = (await api(A).get(`/pos/menu/items/${a.id}/price-history`).expect(200)).body.changes;
    expect(hist[0]).toMatchObject({ oldPrice: 1_100, newPrice: 1_000, reason: 'Toplu değişiklik geri alındı' });

    // İleri tarihli toplu fiyat: biri zamanı gelmeden, öbürü uygulandıktan sonra geri alınır.
    const later = new Date(Date.now() + 2 * DAY).toISOString();
    const r2 = (await api(A).put('/pos/menu/items/bulk').send({ businessId: A.businessId, effectiveFrom: later, items: [{ id: a.id, price: 1_200 }, { id: c.id, price: 3_300 }] }).expect(200)).body;
    expect(r2).toMatchObject({ scheduled: 2 });
    await db.query(`UPDATE pos_menu_price_schedules SET effective_from = (now() AT TIME ZONE 'UTC') - interval '1 minute' WHERE item_id = $1 AND cancelled_at IS NULL AND applied_at IS NULL`, [c.id]);
    m = await menu();
    expect(m.items.find((i: any) => i.id === c.id).price).toBe(3_300);
    // Başka bir işletme sahibi geri alamaz; daha eski bir değişiklik geri alınamaz.
    await api(B, B).post(`/pos/menu/price-batches/${r2.batchId}/undo`).expect(404);
    const u2 = (await api(A).post(`/pos/menu/price-batches/${r2.batchId}/undo`).expect(200)).body;
    expect(u2).toMatchObject({ prices: 1, cancelled: 1, skipped: [] });
    m = await menu();
    expect(m.items.find((i: any) => i.id === c.id).price).toBe(3_000);
    expect(m.items.find((i: any) => i.id === a.id)).toMatchObject({ price: 1_000, scheduledPrices: [] });

    // Excel ile fiyat da geri alınabilir; yalnız en son değişiklik.
    const imp = (await api(A).post('/pos/menu/price-import').send({ businessId: A.businessId, dryRun: false, rows: [{ row: 2, id: a.id, price: '15' }] }).expect(200)).body;
    expect(imp.batchId).toBeTruthy();
    const r3 = (await api(A).put('/pos/menu/items/bulk').send({ businessId: A.businessId, items: [{ id: c.id, price: 3_100 }] }).expect(200)).body;
    expect((await api(A).post(`/pos/menu/price-batches/${imp.batchId}/undo`).expect(400)).body.code).toBe('POS_BATCH_NOT_LATEST');
    await api(A).post(`/pos/menu/price-batches/${r3.batchId}/undo`).expect(200);
    // Geri alınan değişiklikten sonra sıradaki "son" yoktur (yalnız en sonuncusu geri alınır).
    expect((await api(A).get('/pos/menu/price-batches/last').query({ businessId: A.businessId }).expect(200)).body.batch).toBeNull();
  });

  it('kişi kartı PIN durumu: PIN hiç dönmez; yetkisiz ve başka hesap göremez', async () => {
    const st = (await api(A).get(`/pos/staff/${cashier.membershipId}/pin-status`).expect(200)).body;
    expect(st).toMatchObject({ eligible: true, canManage: true, hasPin: true, locked: false, lastUsedAt: expect.any(String) });
    expect(JSON.stringify(st)).not.toContain('2580');
    expect(Object.keys(st).sort()).toEqual(['canManage', 'eligible', 'hasPin', 'lastUsedAt', 'locked', 'lockedUntil', 'pinSetAt', 'setByName']);
    const ownerId = (await db.query(`SELECT id FROM memberships WHERE account_id = $1 AND user_id = $2`, [A.accountId, A.userId])).rows[0].id;
    expect((await api(A).get(`/pos/staff/${ownerId}/pin-status`).expect(200)).body).toMatchObject({ hasPin: false, canManage: true });
    await api(cashier).get(`/pos/staff/${cashier.membershipId}/pin-status`).expect(403);
    await api(B, B).get(`/pos/staff/${cashier.membershipId}/pin-status`).expect(404);
  });

  it('davette satış ekranı PIN\'i atanır; kabul edince kişi o PIN\'le girer; PIN hiçbir yanıtta dönmez', async () => {
    const roles = (await api(A).get('/roles').expect(200)).body;
    const personel = roles.find((r: any) => r.name === 'Personel').id;
    const units = [{ branchId: A.branchId }];
    // Zayıf PIN ve satış yetkisi olmayan rol reddedilir.
    const weak = await api(A).post('/invitations').send({ email: uniqueEmail('pin'), roleId: personel, units, posPin: '1234' }).expect(400);
    expect(weak.body.code).toBe('POS_PIN_WEAK');
    const noSell = (
      await db.query(`SELECT r.id FROM roles r WHERE r.account_id = $1 AND NOT r.is_owner AND NOT EXISTS (SELECT 1 FROM role_permissions p WHERE p.role_id = r.id AND p.permission = 'POS_SELL') LIMIT 1`, [A.accountId])
    ).rows[0];
    expect(noSell).toBeTruthy();
    await api(A).post('/invitations').send({ email: uniqueEmail('pin'), roleId: noSell.id, units, posPin: '3691' }).expect(400);
    const inv = (await api(A).post('/invitations').send({ email: uniqueEmail('pin'), roleId: personel, units, posPin: '3691' }).expect(201)).body;
    const list = (await api(A).get('/invitations').expect(200)).body;
    const row = list.find((x: any) => x.id === inv.id);
    expect(row).toMatchObject({ hasPosPin: true });
    expect(JSON.stringify(list)).not.toMatch(/posPinHash|3691/);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.token, fullName: 'Davetli Kasiyer', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    const st = (await api(A).get(`/pos/staff/${acc.body.membershipId}/pin-status`).expect(200)).body;
    expect(st).toMatchObject({ hasPin: true, setByName: 'Davette belirlendi' });
    await login(deviceToken, acc.body.membershipId, '3691');
    // Kişi kendi PIN'ini değiştirebilir.
    await api({ token: acc.body.accessToken }).put('/pos/me/pin').send({ pin: '4826' }).expect(200);
    await login(deviceToken, acc.body.membershipId, '4826');
  });

  it('Hollandaca ad kaydedilir; desteklenmeyen dil 400', async () => {
    const cat = await category({ name: 'Diller', nameI18n: { nl: 'Talen' } });
    expect((await menu()).categories.find((c: any) => c.id === cat.id).nameI18n).toEqual({ nl: 'Talen' });
    await api(A).post('/pos/menu/categories').send({ businessId: A.businessId, name: 'X', nameI18n: { de: 'Y' } }).expect(400);
  });
});
