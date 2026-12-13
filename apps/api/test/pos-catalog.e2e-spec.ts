/**
 * POS-1: satış kataloğu, şubeye göre fiyat ve satış durumu, fiyat
 * değişikliği kaydı, reçete maliyeti ve marj, kasadan içe alma, ödeme
 * yöntemleri ve kasa kapanış karşılığı.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

// Soğuk ts-jest derlemesinde uygulama kurulumu 30 sn'yi aşabiliyor; yarım kurulum Jest'i açık tutmasın.
jest.setTimeout(120_000);

const DAY = 86_400_000;
const istDay = (offset: number) => new Date(Date.now() + 3 * 3600_000 - offset * DAY).toISOString().slice(0, 10);

describe('POS-1 katalog ve ödeme yöntemleri', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let db: Client;
  let kadikoyId: string;
  let manager: Person; // Kadıköy şube müdürü
  let cashier: Person;
  let catId: string;
  let tostId: string;
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login } = kit;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Katalog Kafe');
    B = await signup(app, 'Diğer Kafe');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    manager = await invite('Şube Müdürü', [{ branchId: kadikoyId }], 'Kadıköy Müdür');
    cashier = await invite('Personel', [{ branchId: kadikoyId }], 'Kadıköy Kasa');
    await api(A).put(`/pos/staff/${cashier.membershipId}/pin`).send({ pin: '2580' }).expect(200);
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('kategori ve ürün: sıra, renk, rapor kategorisi; kod ve barkod tekil', async () => {
    const reportCat = (await db.query(`INSERT INTO product_categories (id, account_id, business_id, name, updated_at) VALUES (gen_random_uuid(), $1, $2, 'Yiyecek', now()) RETURNING id`, [A.accountId, A.businessId])).rows[0].id;
    catId = (await api(A).post('/pos/menu/categories').send({ businessId: A.businessId, name: 'Tostlar', color: '#c0392b', productCategoryId: reportCat }).expect(201)).body.id;
    const cat2 = (await api(A).post('/pos/menu/categories').send({ businessId: A.businessId, name: 'İçecekler' }).expect(201)).body.id;
    await api(A).post('/pos/menu/categories').send({ businessId: A.businessId, name: 'Kötü', color: 'kırmızı' }).expect(400);
    const tost = await api(A).post('/pos/menu/items').send({ businessId: A.businessId, menuCategoryId: catId, name: 'Kaşarlı tost', code: 'T1', barcode: '111222', price: 12_000 }).expect(201);
    tostId = tost.body.id;
    // Rapor kategorisi menü kategorisinden gelir; KDV varsayılanı %10.
    expect(tost.body).toMatchObject({ productCategoryId: reportCat, taxRateBp: 1000, productKey: 'c:t1' });
    const dupCode = await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Başka', code: 't1', price: 100 }).expect(400);
    expect(dupCode.body.message).toMatch(/kod/);
    const dupBarcode = await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Başka', barcode: '111222', price: 100 }).expect(409);
    expect(dupBarcode.body).toMatchObject({ code: 'BARCODE_TAKEN' });
    await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Ayran', price: 3_000, menuCategoryId: cat2 }).expect(201);
    await api(A).put('/pos/menu/categories/order').send({ businessId: A.businessId, ids: [cat2, catId] }).expect(200);
    const menu = (await api(A).get('/pos/menu').query({ businessId: A.businessId }).expect(200)).body;
    expect(menu.categories.map((c: any) => c.name)).toEqual(['İçecekler', 'Tostlar']);
    expect(menu.canEditCatalog).toBe(true);
    expect(menu.branches.map((b: any) => b.name).sort()).toEqual(['Kadıköy', 'Merkez']);
    // Başka hesabın kategorisi bu hesaba bağlanamaz.
    await api(B, B).put('/modules/POS').send({ enabled: true }).expect(200);
    await api(B, B).get('/pos/menu').query({ businessId: A.businessId }).expect(404);
    await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'X', price: 1, menuCategoryId: '00000000-0000-4000-8000-000000000000' }).expect(400);
  });

  it('arşivlenen ürün aynı anahtarla yeniden açılmaz, geri alınır', async () => {
    const it_ = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Sucuklu tost', price: 14_000 }).expect(201)).body;
    await api(A).patch(`/pos/menu/items/${it_.id}`).send({ archived: true }).expect(200);
    const again = await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Sucuklu Tost', price: 14_000 }).expect(400);
    expect(again.body).toMatchObject({ code: 'POS_ITEM_ARCHIVED_EXISTS', itemId: it_.id });
    await api(A).patch(`/pos/menu/items/${it_.id}`).send({ archived: false }).expect(200);
  });

  it('fiyat değişikliği şubelere fiyat değişikliği kaydı olarak yazılır (eski/yeni, kim, neden)', async () => {
    await api(A).patch(`/pos/menu/items/${tostId}`).send({ price: 13_000, priceReason: 'Kaşar zammı' }).expect(200);
    const rows = (await db.query(`SELECT branch_id, old_price, new_price, reason, changed_by_name FROM sale_price_changes WHERE account_id = $1 ORDER BY branch_id`, [A.accountId])).rows;
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.old_price === 12_000 && r.new_price === 13_000 && r.reason === 'Kaşar zammı' && r.changed_by_name === 'Hesap Sahibi')).toBe(true);
    const report = (await api(A).get('/sales-reports/price-changes').query({ from: istDay(1), to: istDay(0) }).expect(200)).body;
    expect(JSON.stringify(report)).toContain('Kaşarlı tost');
  });

  it('şube fiyatı ve satışa kapalı: şube müdürü yalnız kendi şubesini, kataloğu değil', async () => {
    await api(manager).patch(`/pos/menu/items/${tostId}`).send({ price: 1 }).expect(403);
    await api(manager).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Olmaz', price: 1 }).expect(403);
    await api(manager).put(`/pos/menu/items/${tostId}/branches/${A.branchId}`).send({ price: 1 }).expect(403);
    const set = await api(manager).put(`/pos/menu/items/${tostId}/branches/${kadikoyId}`).send({ price: 15_000, priceReason: 'Kadıköy kirası' }).expect(200);
    expect(set.body).toMatchObject({ price: 15_000, available: true, effectivePrice: 15_000 });
    const menu = (await api(manager).get('/pos/menu').query({ businessId: A.businessId }).expect(200)).body;
    expect(menu.canEditCatalog).toBe(false);
    expect(menu.branches.find((b: any) => b.name === 'Kadıköy').editable).toBe(true);
    expect(menu.items.find((i: any) => i.id === tostId).branchPrices).toEqual([expect.objectContaining({ branchId: kadikoyId, price: 15_000, available: true })]);
    const pc = (await db.query(`SELECT old_price, new_price, changed_by_name FROM sale_price_changes WHERE branch_id = $1 AND new_price = 15000`, [kadikoyId])).rows;
    expect(pc).toEqual([{ old_price: 13_000, new_price: 15_000, changed_by_name: 'Kadıköy Müdür' }]);
    // Varsayılan fiyat değişince kendi fiyatı olan şubeye kayıt yazılmaz.
    await api(A).patch(`/pos/menu/items/${tostId}`).send({ price: 13_500 }).expect(200);
    const kad = (await db.query(`SELECT count(*)::int AS n FROM sale_price_changes WHERE branch_id = $1 AND new_price = 13500`, [kadikoyId])).rows[0].n;
    expect(kad).toBe(0);

    // Terminal geçerli fiyatı görür; satışa kapalı ürünü görmez.
    const t = await pairedTerminal(A, kadikoyId, 'Kadıköy kasa');
    const s = await login(t.deviceToken, cashier.membershipId, '2580');
    let pkg = (await terminal(t.deviceToken, s).get('/pos/menu/terminal').expect(200)).body;
    expect(pkg.items.find((i: any) => i.id === tostId).price).toBe(15_000);
    await api(manager).put(`/pos/menu/items/${tostId}/branches/${kadikoyId}`).send({ available: false }).expect(200);
    pkg = (await terminal(t.deviceToken, s).get('/pos/menu/terminal').expect(200)).body;
    expect(pkg.items.some((i: any) => i.id === tostId)).toBe(false);
    // Şube fiyatı kaldırılınca varsayılana döner.
    await api(manager).put(`/pos/menu/items/${tostId}/branches/${kadikoyId}`).send({ price: null, available: true }).expect(200);
    pkg = (await terminal(t.deviceToken, s).get('/pos/menu/terminal').expect(200)).body;
    expect(pkg.items.find((i: any) => i.id === tostId).price).toBe(13_500);
    // Ürün tümden satış dışı.
    await api(A).patch(`/pos/menu/items/${tostId}`).send({ active: false }).expect(200);
    pkg = (await terminal(t.deviceToken, s).get('/pos/menu/terminal').expect(200)).body;
    expect(pkg.items.some((i: any) => i.id === tostId)).toBe(false);
    await api(A).patch(`/pos/menu/items/${tostId}`).send({ active: true }).expect(200);
  });

  it('reçete maliyeti ve kâr marjı ürün kartında görünür', async () => {
    await api(A).put('/modules/STOCK').send({ enabled: true }).expect(200);
    const units = (await api(A).get('/stock/units').expect(200)).body.items;
    const adet = units.find((u: any) => u.abbreviation === 'adet').id;
    const whs = (await api(A).get('/stock/warehouses').expect(200)).body.items;
    const depo = whs.find((w: any) => w.branchId === A.branchId && w.isSales).id;
    const sc = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Fırın' }).expect(201)).body.id;
    const ekmek = (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: sc, name: 'Tost ekmeği', unitId: adet, type: 'RAW' }).expect(201)).body.id;
    await api(A).post('/stock/entries').send({ warehouseId: depo, entryDate: istDay(1), lines: [{ productId: ekmek, quantity: 10, unitId: adet, unitPrice: 2_000 }] }).expect(201);
    const menu = (await api(A).get('/pos/menu').query({ businessId: A.businessId }).expect(200)).body;
    const key = menu.items.find((i: any) => i.id === tostId).productKey;
    await api(A).post('/stock/recipes').send({ businessId: A.businessId, kind: 'MENU', productKey: key, name: 'Kaşarlı tost', lines: [{ productId: ekmek, quantity: 2, unitId: adet }] }).expect(201);
    const after = (await api(A).get('/pos/menu').query({ businessId: A.businessId }).expect(200)).body.items.find((i: any) => i.id === tostId);
    expect(after.recipe).toMatchObject({ name: 'Kaşarlı tost', cost: 4_000 });
    // 135,00 TL, %10 KDV → net 122,73; marj (122,73 − 40) / 122,73 ≈ %67,4.
    expect(after.marginBp).toBe(6741);
  });

  it('kasadan gelmiş ürünler kataloğa içe alınır (anahtar korunur)', async () => {
    await api(A).put('/modules/SALES').send({ enabled: true }).expect(200);
    const src = await api(A).post('/sales-sources').send({ businessId: A.businessId, name: 'Eski kasa', kind: 'API' }).expect(201);
    const key = await api(A).post(`/sales-sources/${src.body.id}/keys`).send({ branchId: A.branchId, name: 'Kasa' }).expect(201);
    const request = (await import('supertest')).default;
    await request(app.getHttpServer())
      .post('/integrations/sales')
      .set('Authorization', `Bearer ${key.body.key}`)
      .send({ sales: [{ externalId: 'E1', soldAt: new Date(Date.now() - 60_000).toISOString(), total: 80, items: [{ name: 'Filtre Kahve', code: 'FK', quantity: 1, unitPrice: 80, category: 'Kahve' }], payments: [{ method: 'Nakit', amount: 80 }] }] })
      .expect(200);
    const opts = (await api(A).get('/pos/menu/link-options').query({ businessId: A.businessId }).expect(200)).body;
    const fk = opts.soldProducts.find((p: any) => p.name === 'Filtre Kahve');
    expect(fk).toMatchObject({ productKey: 'c:fk', lastPrice: 8_000 });
    const imp = await api(A).post('/pos/menu/import').send({ businessId: A.businessId, items: [{ productKey: fk.productKey, name: fk.name, price: fk.lastPrice, menuCategoryId: catId }, { productKey: fk.productKey, name: 'tekrar', price: 1 }] }).expect(201);
    expect(imp.body).toEqual({ created: 1, skipped: 1 });
    const opts2 = (await api(A).get('/pos/menu/link-options').query({ businessId: A.businessId }).expect(200)).body;
    expect(opts2.soldProducts.some((p: any) => p.productKey === 'c:fk')).toBe(false);
  });

  it('ödeme yöntemleri: hazır üç yöntem, ekleme, tekil ad, kasa kapanış kalemi bağı, en az biri açık', async () => {
    const first = (await api(A).get('/pos/payment-methods').query({ businessId: A.businessId }).expect(200)).body;
    expect(first.methods.map((m: any) => [m.kind, m.name])).toEqual([
      ['CASH', 'Nakit'],
      ['CARD', 'Kredi kartı'],
      ['MEAL_CARD', 'Yemek kartı'],
    ]);
    // 47. aşama kalemi: yalnız "Sodexo" adını sayan yemek kartı kalemi.
    const line = (await db.query(`INSERT INTO closing_payment_lines (id, account_id, business_id, name, kind, label_match, updated_at) VALUES (gen_random_uuid(), $1, $2, 'Yemek kartları', 'MEAL_CARD', ARRAY['Sodexo'], now()) RETURNING id`, [A.accountId, A.businessId])).rows[0].id;
    const cardLine = (await db.query(`INSERT INTO closing_payment_lines (id, account_id, business_id, name, kind, updated_at) VALUES (gen_random_uuid(), $1, $2, 'Kart', 'CARD', now()) RETURNING id`, [A.accountId, A.businessId])).rows[0].id;
    await api(A).post('/pos/payment-methods').send({ businessId: A.businessId, kind: 'MEAL_CARD', name: 'Multinet', closingLineId: cardLine }).expect(400);
    const multinet = await api(A).post('/pos/payment-methods').send({ businessId: A.businessId, kind: 'MEAL_CARD', name: 'Multinet', closingLineId: line }).expect(201);
    const lm = (await db.query(`SELECT label_match FROM closing_payment_lines WHERE id = $1`, [line])).rows[0].label_match;
    expect(lm).toEqual(['Sodexo', 'Multinet']);
    await api(A).post('/pos/payment-methods').send({ businessId: A.businessId, kind: 'CASH', name: 'multinet' }).expect(400);
    const list = (await api(A).get('/pos/payment-methods').query({ businessId: A.businessId }).expect(200)).body;
    expect(list.methods.find((m: any) => m.id === multinet.body.id).closingLine).toMatchObject({ id: line, name: 'Yemek kartları' });
    expect(list.closingLines.find((l: any) => l.id === cardLine).matchesAll).toBe(true);
    // Arşivlenen yöntem terminalde görünmez; son yöntem arşivlenemez.
    for (const m of list.methods.filter((x: any) => x.id !== multinet.body.id)) await api(A).patch(`/pos/payment-methods/${m.id}`).send({ archived: true }).expect(200);
    await api(A).patch(`/pos/payment-methods/${multinet.body.id}`).send({ archived: true }).expect(400);
    // Şube müdürü işletme ayarı olan ödeme yöntemini değiştiremez.
    await api(manager).post('/pos/payment-methods').send({ businessId: A.businessId, kind: 'CASH', name: 'Döviz' }).expect(403);
  });
});
