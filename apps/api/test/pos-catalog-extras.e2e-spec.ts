/**
 * POS-1b: satış kataloğu ekleri — ödeme yöntemi bayrakları, alt kategori ve
 * "satış ekranında göster", ürün görseli, adet/kg ve ondalık miktar, ek
 * barkod ve iç barkod, çok dilli ad, ileri tarihli fiyat, toplu fiyat/KDV,
 * Excel ile fiyat (dışa/içe, hatalı satır raporu) ve fiyat geçmişi.
 */
import { INestApplication } from '@nestjs/common';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import request from 'supertest';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

// 1×1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

describe('POS-1b katalog ekleri', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let db: Client;
  let uploadDir: string;
  let cashier: Person;
  let kadikoyId: string;
  let deviceToken: string;
  let session: string;
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login, cmd } = kit;
  const T = () => terminal(deviceToken, session);
  const menu = async () => (await api(A).get('/pos/menu').query({ businessId: A.businessId }).expect(200)).body;
  const item = async (body: Record<string, unknown>) => (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, ...body }).expect(201)).body;
  const openTicket = async () => (await T().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
  const priceChanges = async (name: string) =>
    (await db.query(`SELECT branch_id, old_price, new_price, reason, changed_at AT TIME ZONE 'UTC' AS changed_at FROM sale_price_changes WHERE account_id = $1 AND product_name = $2 ORDER BY changed_at, branch_id`, [A.accountId, name])).rows;

  beforeAll(async () => {
    uploadDir = mkdtempSync(join(tmpdir(), 'pos-gorsel-'));
    process.env.UPLOAD_DIR = uploadDir;
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Ekler Kafe');
    B = await signup(app, 'Öbür Kafe');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    await api(B, B).put('/modules/POS').send({ enabled: true }).expect(200);
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    cashier = await invite('Personel', [{ branchId: A.branchId }], 'Merkez Kasa');
    await api(A).put(`/pos/staff/${cashier.membershipId}/pin`).send({ pin: '2580' }).expect(200);
    deviceToken = (await pairedTerminal(A, A.branchId, 'Kasa 1')).deviceToken;
    session = await login(deviceToken, cashier.membershipId, '2580');
  });
  afterAll(async () => {
    await db.end();
    await app.close();
    delete process.env.UPLOAD_DIR;
    rmSync(uploadDir, { recursive: true, force: true });
  });

  it('ödeme yöntemi bayrakları: hazır yöntemlerde makul başlangıç, form alanları, pakete iniş', async () => {
    const list = (await api(A).get('/pos/payment-methods').query({ businessId: A.businessId }).expect(200)).body.methods;
    const cash = list.find((m: any) => m.kind === 'CASH');
    const card = list.find((m: any) => m.kind === 'CARD');
    expect(cash).toMatchObject({ terminalType: 'CASH', openDrawer: true, showChangeCalculator: true, printReceipt: false, allowCloseWithoutIntegration: true });
    expect(card).toMatchObject({ terminalType: 'CARD', printReceipt: true, openDrawer: false });
    const created = (
      await api(A)
        .post('/pos/payment-methods')
        .send({ businessId: A.businessId, kind: 'MEAL_CARD', name: 'Multinet', terminalType: 'MEAL_CARD_APP', printReceipt: true, allowCloseWithoutIntegration: false })
        .expect(201)
    ).body;
    expect(created).toMatchObject({ terminalType: 'MEAL_CARD_APP', printReceipt: true, allowCloseWithoutIntegration: false, openDrawer: false });
    await api(A).post('/pos/payment-methods').send({ businessId: A.businessId, kind: 'OTHER', name: 'X', terminalType: 'BANKA' }).expect(400);
    const upd = (await api(A).patch(`/pos/payment-methods/${cash.id}`).send({ showChangeCalculator: false }).expect(200)).body;
    expect(upd).toMatchObject({ showChangeCalculator: false, openDrawer: true, name: 'Nakit' });
    const pkg = (await T().get('/pos/menu/terminal').expect(200)).body;
    expect(pkg.paymentMethods.find((m: any) => m.name === 'Multinet')).toEqual({
      id: created.id,
      kind: 'MEAL_CARD',
      name: 'Multinet',
      terminalType: 'MEAL_CARD_APP',
      printReceipt: true,
      openDrawer: false,
      showChangeCalculator: false,
      allowCloseWithoutIntegration: false,
      // POS-5: sağlayıcı, hızlı ödeme, kısayol, sadakat, bahşiş; cihaza gider mi, ek yetki.
      provider: null,
      fastPayment: false,
      shortcutKey: null,
      loyaltyAllowed: true,
      allowTip: false,
      tipMaxPercent: null,
      terminal: true,
      permission: null,
      shortcut: null,
      // Seçilince onay ve ödeme notu.
      askConfirm: false,
      noteMode: 'NONE',
      notePresets: [],
    });
    expect(pkg.paymentMethods.find((m: any) => m.kind === 'CASH')).toMatchObject({ showChangeCalculator: false, openDrawer: true });
    await api(A).patch(`/pos/payment-methods/${cash.id}`).send({ showChangeCalculator: true }).expect(200);
  });

  it('alt kategori ağacı döngüsüz; satış ekranında gizli kategori pakette işaretli, ürünü barkodla satılır', async () => {
    const drinks = (await api(A).post('/pos/menu/categories').send({ businessId: A.businessId, name: 'İçecekler', nameI18n: { en: 'Drinks', ru: '' } }).expect(201)).body;
    expect(drinks).toMatchObject({ parentId: null, showOnPos: true });
    const hot = (await api(A).post('/pos/menu/categories').send({ businessId: A.businessId, name: 'Sıcak', parentId: drinks.id }).expect(201)).body;
    // menu2: ağaç 5 seviyeye kadar derinleşir (ayrıntı pos-catalog-menu2); kategori kendi alt ağacına ya da kendisine taşınamaz.
    const loop = await api(A).patch(`/pos/menu/categories/${drinks.id}`).send({ parentId: hot.id }).expect(400);
    expect(loop.body).toMatchObject({ code: 'POS_CATEGORY_INVALID' });
    const other = (await api(A).post('/pos/menu/categories').send({ businessId: A.businessId, name: 'Diğer' }).expect(201)).body;
    await api(A).patch(`/pos/menu/categories/${other.id}`).send({ parentId: other.id }).expect(400);
    // Başka işletmenin kategorisi üst olamaz.
    const bCat = (await api(B, B).post('/pos/menu/categories').send({ businessId: B.businessId, name: 'B' }).expect(201)).body;
    await api(A).post('/pos/menu/categories').send({ businessId: A.businessId, name: 'Kaçak', parentId: bCat.id }).expect(400);
    // Alt kategorisi açıkken üst kategori arşivlenemez.
    await api(A).patch(`/pos/menu/categories/${drinks.id}`).send({ archived: true }).expect(400);
    await api(A).post('/pos/menu/categories').send({ businessId: A.businessId, name: 'Dil', nameI18n: { xx: 'x' } }).expect(400);

    const hidden = (await api(A).post('/pos/menu/categories').send({ businessId: A.businessId, name: 'Ekstralar', showOnPos: false }).expect(201)).body;
    await item({ name: 'Çay', price: 2_000, menuCategoryId: hot.id });
    await item({ name: 'Ekstra peynir', price: 1_500, menuCategoryId: hidden.id, barcode: 'EXT01' });

    const m = await menu();
    expect(m.categories.find((c: any) => c.id === hot.id)).toMatchObject({ parentId: drinks.id, showOnPos: true });
    expect(m.categories.find((c: any) => c.id === drinks.id).nameI18n).toEqual({ en: 'Drinks' });
    const pkg = (await T().get('/pos/menu/terminal').expect(200)).body;
    expect(pkg.categories.find((c: any) => c.id === hot.id)).toEqual(expect.objectContaining({ parentId: drinks.id, showOnPos: true }));
    expect(pkg.categories.find((c: any) => c.id === hidden.id)).toEqual(expect.objectContaining({ parentId: null, showOnPos: false }));
    expect(pkg.items.find((i: any) => i.name === 'Ekstra peynir')).toMatchObject({ categoryId: hidden.id });
    const t = await openTicket();
    const after = await cmd(T(), t, { type: 'ADD_ITEM', barcode: 'EXT01' });
    expect(after.ticket.lines[0]).toMatchObject({ name: 'Ekstra peynir' });
    await cmd(T(), after.ticket, { type: 'REMOVE_LINE', lineId: after.ticket.lines[0].id });
  });

  it('A·P-58/56–57 kısa barkod yalnız kendi işletmesinde üretilir, boş ek barkod yazılmaz', async () => {
    const path = '/pos/menu/barcodes/generate';
    const q = { businessId: A.businessId, format: 'S10' };
    const { body } = await api(A).post(path).query(q).expect(200);
    expect(body.barcode).toMatch(/^S\d{9}$/);
    await api(B, B).post(path).query(q).expect(404);
    const product = await item({ name: 'Kısa kodlu ürün', price: 100, barcode: body.barcode });
    await api(A).patch('/pos/menu/items/' + product.id).send({ barcodes: [' '] }).expect(400);
  });

  it('ek barkod: ikinci barkod okutulunca aynı ürün eklenir; aynı barkod iki üründe olamaz (409 BARCODE_TAKEN); iç barkod EAN-13', async () => {
    const gen = (await api(A).post('/pos/menu/barcodes/generate').query({ businessId: A.businessId }).expect(200)).body.barcode;
    expect(gen).toMatch(/^20\d{11}$/);
    const su = await item({ name: 'Su', price: 1_000, barcode: '8690000000017', barcodes: ['8690000000024', gen] });
    expect((await menu()).items.find((i: any) => i.id === su.id).barcodes).toEqual(['8690000000024', gen]);
    // Ek barkodlar yazıldığı sırada kalır, her okumada aynı sırayla gelir.
    const typed = Array.from({ length: 12 }, (_, i) => `77${(i * 7) % 12}00${i}`);
    const kola = await item({ name: 'Kola', price: 1_000, barcodes: typed });
    const kept = async () => (await menu()).items.find((i: any) => i.id === kola.id).barcodes;
    expect(await kept()).toEqual(typed);
    await api(A).patch(`/pos/menu/items/${kola.id}`).send({ barcodes: [...typed].reverse() }).expect(200);
    expect(await kept()).toEqual([...typed].reverse());
    // Eski kayıtlarda ekleme anı aynıdır: sıra barkoda göredir.
    await db.query(`UPDATE pos_menu_item_barcodes SET created_at = now() WHERE item_id = $1`, [kola.id]);
    expect(await kept()).toEqual([...typed].sort());
    // Asıl barkod başka üründe, ek barkod başka üründe ya da kendi içinde tekrar: 409.
    for (const body of [{ barcode: '8690000000024' }, { barcodes: ['8690000000017'] }, { barcodes: [gen] }]) {
      const r = await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: `Kopya ${Math.random()}`, price: 100, ...body }).expect(409);
      expect(r.body).toMatchObject({ code: 'BARCODE_TAKEN' });
      expect(r.body.message).toMatch(/Su/);
    }
    const ayran = await item({ name: 'Ayran', price: 3_000 });
    // Aynı barkod listede iki kez yazılırsa bir kez kaydedilir.
    expect((await api(A).patch(`/pos/menu/items/${ayran.id}`).send({ barcodes: ['111', '111'] }).expect(200)).body).toMatchObject({ name: 'Ayran' });
    expect((await menu()).items.find((i: any) => i.id === ayran.id).barcodes).toEqual(['111']);
    // Başka hesapta aynı barkod serbest.
    await api(B, B).post('/pos/menu/items').send({ businessId: B.businessId, name: 'Su', price: 1_000, barcodes: ['8690000000024'] }).expect(201);
    // Porsiyon barkodu da ek barkodlarla çakışamaz.
    await api(A).post('/pos/option-groups').send({ businessId: A.businessId, name: 'Boy', kind: 'PORTION', minSelect: 1, maxSelect: 1, options: [{ name: 'Büyük', isDefault: true, barcode: '8690000000024' }] }).expect(400);

    const t = await openTicket();
    let r = await cmd(T(), t, { type: 'ADD_ITEM', barcode: '8690000000024' });
    r = await cmd(T(), r.ticket, { type: 'ADD_ITEM', barcode: gen });
    expect(r.ticket.lines).toHaveLength(1);
    expect(r.ticket.lines[0]).toMatchObject({ name: 'Su', quantity: 2, total: 2_000 });
    // Ek barkod kaldırılınca artık okunmaz.
    await api(A).patch(`/pos/menu/items/${su.id}`).send({ barcodes: [] }).expect(200);
    await cmd(T(), r.ticket, { type: 'ADD_ITEM', barcode: gen }, 400);
    // Arşivlenen ürünün ek barkodu yeni ürüne verilebilir.
    await api(A).patch(`/pos/menu/items/${ayran.id}`).send({ barcodes: ['AYR-1'] }).expect(200);
    await api(A).patch(`/pos/menu/items/${ayran.id}`).send({ archived: true }).expect(200);
    await item({ name: 'Yeni ayran', price: 3_500, barcodes: ['AYR-1'] });
  });

  it('kg ürünü: 0,350 kg kuruşa doğru yuvarlanır, her tartım ayrı kalem; menü ürünü kg olamaz; adet üst sınırı 9999 (25 sınırı yok)', async () => {
    const peynir = await item({ name: 'Beyaz peynir', price: 33_333, saleUnit: 'KG', nameI18n: { en: 'White cheese' } });
    expect(peynir).toMatchObject({ saleUnit: 'KG' });
    await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Menü', price: 100, kind: 'SET', saleUnit: 'KG' }).expect(400);
    await api(A).patch(`/pos/menu/items/${peynir.id}`).send({ kind: 'SET' }).expect(400);
    await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Birim', price: 100, saleUnit: 'LITRE' }).expect(400);
    const pkgItem = (await T().get('/pos/menu/terminal').expect(200)).body.items.find((i: any) => i.id === peynir.id);
    expect(pkgItem).toMatchObject({ saleUnit: 'KG', barcodes: [], imageUrl: null });

    const t = await openTicket();
    let r = await cmd(T(), t, { type: 'ADD_ITEM', menuItemId: peynir.id, quantity: 0.35 });
    // 333,33 × 0,350 = 116,6655 → 116,67
    expect(r.ticket.lines[0]).toMatchObject({ quantity: 0.35, total: 11_667 });
    r = await cmd(T(), r.ticket, { type: 'ADD_ITEM', menuItemId: peynir.id, quantity: 0.125 });
    expect(r.ticket.lines).toHaveLength(2);
    expect(r.ticket.lines[1]).toMatchObject({ quantity: 0.125, total: 4_167 });
    expect(r.ticket.total).toBe(11_667 + 4_167);
    await cmd(T(), r.ticket, { type: 'ADD_ITEM', menuItemId: peynir.id, quantity: 0.0001 }, 400);

    // Toplu kalem girişi: 40 adet tek komutta.
    const su = (await menu()).items.find((i: any) => i.name === 'Su');
    r = await cmd(T(), r.ticket, { type: 'ADD_ITEM', menuItemId: su.id, quantity: 40 });
    expect(r.ticket.lines.find((l: any) => l.name === 'Su')).toMatchObject({ quantity: 40, total: 40_000 });
    await cmd(T(), r.ticket, { type: 'ADD_ITEM', menuItemId: su.id, quantity: 10_000 }, 400);
  });

  it('ürün görseli: yükle, pakette ve panelde adres, oturumsuz okunur, değiştirince eskisi silinir; tür ve boyut denetimi', async () => {
    const kek = await item({ name: 'Kek', price: 4_000 });
    await api(A).post(`/pos/menu/items/${kek.id}/image`).attach('file', Buffer.from('<svg onload=alert(1)>'), { filename: 'x.png', contentType: 'image/png' }).expect(400);
    await api(A).post(`/pos/menu/items/${kek.id}/image`).attach('file', Buffer.alloc(2 * 1024 * 1024 + 10, 0xff), { filename: 'b.jpg', contentType: 'image/jpeg' }).expect(413);
    const up = (await api(A).post(`/pos/menu/items/${kek.id}/image`).attach('file', PNG, { filename: 'kek.png', contentType: 'image/png' }).expect(200)).body;
    expect(up.imageUrl).toMatch(new RegExp(`^/pos/images/${A.accountId}/[0-9a-f-]{36}\\.png$`));
    expect((await menu()).items.find((i: any) => i.id === kek.id).imageUrl).toBe(up.imageUrl);
    expect((await T().get('/pos/menu/terminal').expect(200)).body.items.find((i: any) => i.id === kek.id).imageUrl).toBe(up.imageUrl);
    const img = await request(app.getHttpServer()).get(up.imageUrl).expect(200);
    expect(img.headers['content-type']).toBe('image/png');
    expect(Buffer.compare(img.body, PNG)).toBe(0);
    await request(app.getHttpServer()).get(`/pos/images/${A.accountId}/${randomUUID()}.png`).expect(404);
    await request(app.getHttpServer()).get(`/pos/images/${A.accountId}/..%2F..%2Fetc.png`).expect(404);
    // Başka hesap bu ürüne görsel yükleyemez.
    await api(B, B).post(`/pos/menu/items/${kek.id}/image`).attach('file', PNG, { filename: 'k.png', contentType: 'image/png' }).expect(404);
    const up2 = (await api(A).post(`/pos/menu/items/${kek.id}/image`).attach('file', PNG, { filename: 'kek2.png', contentType: 'image/png' }).expect(200)).body;
    expect(up2.imageUrl).not.toBe(up.imageUrl);
    await request(app.getHttpServer()).get(up.imageUrl).expect(404);
    await api(A).delete(`/pos/menu/items/${kek.id}/image`).expect(200);
    await request(app.getHttpServer()).get(up2.imageUrl).expect(404);
    expect((await menu()).items.find((i: any) => i.id === kek.id).imageUrl).toBeNull();
  });

  it('ileri tarihli fiyat: zamanı gelince pakete girer, kaleme yeni fiyatla eklenir ve fiyat değişikliği yazılır; iptal; şube fiyatı', async () => {
    const tost = await item({ name: 'Tost', price: 10_000 });
    const soon = new Date(Date.now() + 3_600_000).toISOString();
    await api(A).post(`/pos/menu/items/${tost.id}/scheduled-prices`).send({ price: 12_000, effectiveFrom: new Date(Date.now() - 60_000).toISOString() }).expect(400);
    const s = (await api(A).post(`/pos/menu/items/${tost.id}/scheduled-prices`).send({ price: 12_000, effectiveFrom: soon, reason: 'Ekmek zammı' }).expect(201)).body;
    const dup = await api(A).post(`/pos/menu/items/${tost.id}/scheduled-prices`).send({ price: 13_000, effectiveFrom: soon }).expect(400);
    expect(dup.body.code).toBe('POS_SCHEDULE_DUPLICATE');
    const kadikoy = (await api(A).post(`/pos/menu/items/${tost.id}/scheduled-prices`).send({ price: 11_000, effectiveFrom: soon, branchId: kadikoyId }).expect(201)).body;
    const cancelled = (await api(A).post(`/pos/menu/items/${tost.id}/scheduled-prices`).send({ price: 99_000, effectiveFrom: new Date(Date.now() + 7_200_000).toISOString() }).expect(201)).body;
    await api(A).delete(`/pos/menu/scheduled-prices/${cancelled.id}`).expect(200);
    expect((await menu()).items.find((i: any) => i.id === tost.id).scheduledPrices.map((p: any) => [p.price, p.branchId])).toEqual([
      [12_000, null],
      [11_000, kadikoyId],
    ]);
    // Henüz zamanı gelmedi: pakette eski fiyat.
    expect((await T().get('/pos/menu/terminal').expect(200)).body.items.find((i: any) => i.id === tost.id).price).toBe(10_000);
    const etag = (await T().get('/pos/menu/terminal').expect(200)).headers.etag;

    // Zaman ilerlesin: kayıtların zamanı geçmişe çekilir (sütun saat dilimsiz UTC: ISO metin gönderilir, yerel saat değil).
    const past = new Date(Date.now() - 60_000);
    await db.query(`UPDATE pos_menu_price_schedules SET effective_from = $2::timestamptz AT TIME ZONE 'UTC' WHERE item_id = $1 AND cancelled_at IS NULL`, [tost.id, past.toISOString()]);
    const t = await openTicket();
    const r = await cmd(T(), t, { type: 'ADD_ITEM', menuItemId: tost.id });
    expect(r.ticket.lines[0]).toMatchObject({ unitPrice: 12_000 });
    const pkg = await T().get('/pos/menu/terminal').set('If-None-Match', etag).expect(200);
    expect(pkg.body.items.find((i: any) => i.id === tost.id).price).toBe(12_000);
    const m = await menu();
    const row = m.items.find((i: any) => i.id === tost.id);
    expect(row).toMatchObject({ price: 12_000, scheduledPrices: [] });
    expect(row.branchPrices.find((p: any) => p.branchId === kadikoyId)).toMatchObject({ price: 11_000 });
    const changes = await priceChanges('Tost');
    expect(changes).toHaveLength(2);
    expect(changes.find((c: any) => c.branch_id === A.branchId)).toMatchObject({ old_price: 10_000, new_price: 12_000, reason: 'İleri tarihli fiyat: Ekmek zammı' });
    expect(changes.find((c: any) => c.branch_id === kadikoyId)).toMatchObject({ old_price: 10_000, new_price: 11_000 });
    expect(new Date(changes[0].changed_at).getTime()).toBe(past.getTime());
    // İkinci okuma ikinci kez uygulamaz; uygulanmış kayıt iptal edilemez.
    await T().get('/pos/menu/terminal').expect(200);
    expect(await priceChanges('Tost')).toHaveLength(2);
    await api(A).delete(`/pos/menu/scheduled-prices/${s.id}`).expect(400);
    await api(A).delete(`/pos/menu/scheduled-prices/${kadikoy.id}`).expect(400);
    // Fiyat geçmişi kartı.
    const hist = (await api(A).get(`/pos/menu/items/${tost.id}/price-history`).expect(200)).body.changes;
    expect(hist.map((h: any) => [h.branchName, h.oldPrice, h.newPrice]).sort()).toEqual([
      ['Kadıköy', 10_000, 11_000],
      ['Merkez', 10_000, 12_000],
    ].sort());
    // Başka hesap göremez, iptal edemez.
    await api(B, B).get(`/pos/menu/items/${tost.id}/price-history`).expect(404);
    await api(B, B).post(`/pos/menu/items/${tost.id}/scheduled-prices`).send({ price: 1, effectiveFrom: soon }).expect(404);
  });

  it('toplu fiyat ve KDV: tek istekte, değişen fiyat raporlanır; ileri tarihle zamanlanır; başka işletmenin ürünü reddedilir', async () => {
    const a = await item({ name: 'Simit', price: 1_500, taxRateBp: 1000 });
    const b = await item({ name: 'Poğaça', price: 2_000, taxRateBp: 1000 });
    const c = await item({ name: 'Börek', price: 5_000, taxRateBp: 1000 });
    const r = (
      await api(A)
        .put('/pos/menu/items/bulk')
        .send({ businessId: A.businessId, priceReason: 'Yıllık zam', items: [{ id: a.id, price: 1_750 }, { id: b.id, taxRateBp: 2000 }, { id: c.id, price: 5_000, taxRateBp: 1000 }] })
        .expect(200)
    ).body;
    expect(r).toEqual({ updated: 2, scheduled: 0, unchanged: 1, batchId: expect.any(String) });
    const m = await menu();
    expect(m.items.find((i: any) => i.id === a.id)).toMatchObject({ price: 1_750 });
    expect(m.items.find((i: any) => i.id === b.id)).toMatchObject({ price: 2_000, taxRateBp: 2000 });
    expect((await priceChanges('Simit')).map((x: any) => [x.old_price, x.new_price, x.reason])).toEqual([
      [1_500, 1_750, 'Yıllık zam'],
      [1_500, 1_750, 'Yıllık zam'],
    ]);
    const later = new Date(Date.now() + 86_400_000).toISOString();
    const s = (await api(A).put('/pos/menu/items/bulk').send({ businessId: A.businessId, effectiveFrom: later, items: [{ id: c.id, price: 5_500 }] }).expect(200)).body;
    expect(s).toEqual({ updated: 0, scheduled: 1, unchanged: 0, batchId: expect.any(String) });
    expect((await menu()).items.find((i: any) => i.id === c.id)).toMatchObject({ price: 5_000, scheduledPrices: [expect.objectContaining({ price: 5_500, branchId: null })] });
    const bItem = (await api(B, B).post('/pos/menu/items').send({ businessId: B.businessId, name: 'Yabancı', price: 100 }).expect(201)).body;
    await api(A).put('/pos/menu/items/bulk').send({ businessId: A.businessId, items: [{ id: bItem.id, price: 1 }] }).expect(400);
    await api(A).put('/pos/menu/items/bulk').send({ businessId: A.businessId, items: [{ id: a.id, price: 1 }, { id: a.id, price: 2 }] }).expect(400);
  });

  it('Excel ile fiyat: dışa aktarılan liste geri yüklenir; ön izleme, hatalı satır raporu, yalnız geçerli satırlar uygulanır', async () => {
    const xlsx = await api(A).get('/pos/menu/price-list').query({ businessId: A.businessId, format: 'xlsx' }).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    }).expect(200);
    expect(xlsx.headers['content-type']).toMatch(/spreadsheetml/);
    expect((xlsx.body as Buffer).subarray(0, 2).toString()).toBe('PK');
    const book = (xlsx.body as Buffer).toString('utf8');
    expect(book).toContain('name="Katalog"');
    expect(book).toContain('Alt kategori');
    const csv = await api(A).get('/pos/menu/price-list').query({ businessId: A.businessId, format: 'csv' }).expect(200);
    const lines = csv.text.replace(/^﻿/, '').trim().split(/\r?\n/);
    expect(lines[0]).toMatch(/^Kimlik;Kategori;Ürün;Kod;Barkod;Birim;Fiyat \(TL\);KDV \(%\)/);
    expect(lines.some((l) => l.includes('Simit'))).toBe(true);

    const m = await menu();
    const simit = m.items.find((i: any) => i.name === 'Simit');
    const su = m.items.find((i: any) => i.name === 'Su');
    await api(A).patch(`/pos/menu/items/${su.id}`).send({ code: 'SU1' }).expect(200);
    const rows = [
      { row: 2, id: simit.id, name: 'Simit', price: '18,00', taxPercent: '%10' },
      { row: 3, code: 'su1', price: 12.5 },
      { row: 4, name: 'Beyaz peynir', price: '333,33', taxPercent: 1 },
      { row: 5, name: 'Olmayan ürün', price: '5' },
      { row: 6, barcode: 'EXT01', price: 'abc' },
      { row: 7, name: 'Poğaça', price: '20', taxPercent: '150' },
      { row: 8, id: simit.id, price: '19' },
      { row: 9, price: '1' },
    ];
    const preview = (await api(A).post('/pos/menu/price-import').send({ businessId: A.businessId, dryRun: true, rows }).expect(200)).body;
    expect(preview.summary).toEqual({ changes: 3, same: 0, errors: 4, notFound: 1 });
    const by = (n: number) => preview.rows.find((r: any) => r.row === n);
    expect(by(2)).toMatchObject({ status: 'change', oldPrice: 1_750, newPrice: 1_800, newTaxRateBp: 1000 });
    expect(by(3)).toMatchObject({ status: 'change', name: 'Su', newPrice: 1_250 });
    expect(by(4)).toMatchObject({ status: 'change', newPrice: 33_333, oldTaxRateBp: 1000, newTaxRateBp: 100 });
    expect(by(5)).toMatchObject({ status: 'notFound' });
    expect(by(6)).toMatchObject({ status: 'error', message: expect.stringMatching(/Fiyat okunamadı/) });
    expect(by(7)).toMatchObject({ status: 'error', message: expect.stringMatching(/KDV/) });
    expect(by(8)).toMatchObject({ status: 'error', message: expect.stringMatching(/2\. satırda/) });
    expect(by(9)).toMatchObject({ status: 'error', message: expect.stringMatching(/tanıtan/) });
    // Ön izleme hiçbir şeyi değiştirmez.
    expect((await menu()).items.find((i: any) => i.id === simit.id).price).toBe(1_750);
    const applied = (await api(A).post('/pos/menu/price-import').send({ businessId: A.businessId, dryRun: false, rows }).expect(200)).body;
    expect(applied.applied).toBe(3);
    const after = await menu();
    expect(after.items.find((i: any) => i.id === simit.id).price).toBe(1_800);
    expect(after.items.find((i: any) => i.name === 'Beyaz peynir').taxRateBp).toBe(100);
    expect((await priceChanges('Simit')).at(-1)).toMatchObject({ new_price: 1_800, reason: 'Excel ile fiyat' });
    // Yetki: başka hesap, kasiyer.
    await api(B, B).post('/pos/menu/price-import').send({ businessId: A.businessId, dryRun: true, rows }).expect(404);
    await api(B, B).put('/pos/menu/items/bulk').send({ businessId: A.businessId, items: [] }).expect(404);
    await api(cashier).get('/pos/menu/price-list').query({ businessId: A.businessId }).expect(403);
  });
});
