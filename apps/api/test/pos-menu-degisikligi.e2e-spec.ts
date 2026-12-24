/** Fiyat ve menü değişikliği: etkilenen şubenin yöneticisine iş başına tek özet; değiştirene ve etkilenmeyen şubeye gitmez. */
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { MenuChangeNoticesService, MAX_WAIT_MS, QUIET_MS } from '../src/pos/menu-change-notices.service';
import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(180_000);
const HALF_DAY = 43_200_000;

describe('Fiyat ve menü değişikliği bildirimi', () => {
  let app: INestApplication, second: INestApplication, db: Client;
  let A: SignedUp, B: SignedUp, owner: string, kadikoy: string;
  let hq: Person, merkez: Person, kadi: Person, both: Person, cashier: Person;
  const kit = posKit(() => app, () => A);
  const { api, invite } = kit;
  const item = async (name: string, price: number, more = {}) => (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name, price, ...more }).expect(201)).body;
  const edit = (id: string, body: object, by: { token: string } = A) => api(by).patch(`/pos/menu/items/${id}`).send(body).expect(200);
  const branchPrice = (id: string, branchId: string, body: object, by: { token: string } = A) => api(by).put(`/pos/menu/items/${id}/branches/${branchId}`).send(body).expect(200);
  const bulk = (items: object[], more = {}, by: { token: string } = A) => api(by).put('/pos/menu/items/bulk').send({ businessId: A.businessId, items, ...more });
  const run = (now = new Date(), ...apps: INestApplication[]) => Promise.all((apps.length ? apps : [app]).map((a) => a.get(MenuChangeNoticesService).run({ now, accountId: A.accountId })));
  const later = (ms = QUIET_MS) => new Date(Date.now() + ms + 1000);
  /** Kişi → gelen bildirimler. */
  const got = async () => {
    const rows = (await db.query(`SELECT membership_id, kind, title, body, link, entity_id FROM notifications WHERE account_id = $1 AND kind LIKE 'CATALOG_%' ORDER BY created_at, title`, [A.accountId])).rows;
    const of = (id: string) => rows.filter((r) => r.membership_id === id);
    return { all: rows, owner: of(owner), hq: of(hq.membershipId), merkez: of(merkez.membershipId), kadi: of(kadi.membershipId), both: of(both.membershipId), cashier: of(cashier.membershipId) };
  };
  const queue = async () => (await db.query('SELECT * FROM pos_menu_changes WHERE account_id = $1', [A.accountId])).rows;
  const clean = async () => { await db.query('DELETE FROM pos_menu_changes WHERE account_id = $1', [A.accountId]); await db.query('DELETE FROM notifications WHERE account_id = $1', [A.accountId]); };

  beforeAll(async () => {
    app = await createTestApp();
    second = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Menü Zinciri');
    B = await signup(app, 'Komşu');
    for (const x of [A, B]) await api(x, x).put('/modules/POS').send({ enabled: true }).expect(200);
    kadikoy = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    owner = (await db.query('SELECT id FROM memberships WHERE account_id = $1 AND user_id = $2', [A.accountId, A.userId])).rows[0].id;
    hq = await invite('İşletme Yöneticisi', [{ businessId: A.businessId }], 'Merkez Menü');
    merkez = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Merkez Müdür');
    kadi = await invite('Şube Müdürü', [{ branchId: kadikoy }], 'Kadıköy Müdür');
    both = await invite('Şube Müdürü', [{ branchId: A.branchId }, { branchId: kadikoy }], 'Bölge Müdür');
    cashier = await invite('Personel', [{ branchId: kadikoy }], 'Kasiyer');
  });
  afterAll(async () => { await db.end(); await second.close(); await app.close(); });
  beforeEach(clean);

  it('toplu fiyat: kişi başına bir özet; şubesinin kendi fiyatı olan ürün o şubeyi etkilemez', async () => {
    const cay = await item('Çay', 2_000), tost = await item('Tost', 9_000), ayran = await item('Ayran', 3_000);
    await branchPrice(cay.id, kadikoy, { price: 2_500 });
    await branchPrice(tost.id, kadikoy, { available: false });
    await clean();
    await bulk([{ id: cay.id, price: 2_200 }, { id: tost.id, price: 9_900 }], { priceReason: 'Zam' }).expect(200);
    // İki sunucu ve sonraki turlar tekrarlamaz; toplu iş beklemez.
    await run(new Date(), app, second);
    await run(later());
    const g = await got();
    expect(g.merkez).toEqual([expect.objectContaining({
      kind: 'CATALOG_PRICES_CHANGED', title: 'Fiyat değişti: 2 ürün · Merkez', entity_id: A.branchId,
      body: 'Çay ₺20,00 → ₺22,00, Tost ₺90,00 → ₺99,00. Değiştiren: Hesap Sahibi. Neden: Zam',
      link: `/panel/satis-ekrani/katalog?isletme=${A.businessId}`,
    })]);
    expect(g.both).toHaveLength(1);
    expect(g.hq).toHaveLength(1);
    // Kadıköy'de çayın kendi fiyatı var, tost satılmıyor.
    expect(g.kadi).toEqual([]);
    expect(g.owner).toEqual([]);
    expect(g.cashier).toEqual([]);
    expect(await queue()).toEqual([]);

    await clean();
    await bulk([{ id: ayran.id, price: 3_300 }]).expect(200);
    await bulk([{ id: ayran.id, price: 3_500 }]).expect(200);
    await run();
    // İki ayrı toplu iş iki bildirimdir; iki şubeyi yöneten her iş için yine bir tane alır.
    const h = await got();
    expect([h.kadi.length, h.merkez.length, h.both.length]).toEqual([2, 2, 2]);
    expect(h.both[0]).toMatchObject({ title: expect.stringContaining('1 ürün'), entity_id: null });
  });

  it('Excel ile değişen şube fiyatı ve satış durumu geri alınınca da şubeye bildirilir', async () => {
    const x = await item('Salep', 5_000), y = await item('Boza', 4_000);
    await clean();
    const load = async (rows: object[]) => (await api(A).post('/pos/menu/price-import').send({ businessId: A.businessId, dryRun: false, rows }).expect(200)).body.batchId;
    const changes = async () => (await queue()).flatMap((q) => q.changes.map((c: unknown[]) => [q.branch_ids, q.single, ...c.slice(1)]));
    const id = await load([
      { row: 2, id: x.id, branches: [{ branchId: kadikoy, price: '65' }] },
      { row: 3, id: y.id, branches: [{ branchId: kadikoy, available: 'Hayır' }] },
    ]);
    const sort = (r: unknown[][]) => r.sort((a, b) => (String(a[2]) < String(b[2]) ? -1 : 1));
    expect(sort(await changes())).toEqual(sort([[[kadikoy], false, x.id, null, 5_000, 6_500], [[kadikoy], false, y.id, null, 4_000, null]]));
    await clean();
    await api(A).post(`/pos/menu/price-batches/${id}/undo`).expect(200);
    expect(sort(await changes())).toEqual(sort([[[kadikoy], false, x.id, null, 6_500, 5_000], [[kadikoy], false, y.id, null, null, 4_000]]));
    await run();
    const g = await got();
    expect(g.kadi.length).toBeGreaterThan(0);
    expect(g.merkez).toEqual([]);
  });

  it('tek tek düzenleme birikir: kişi durunca tek özet, geri alınan değişiklik bildirilmez', async () => {
    const a = await item('Latte', 10_000), b = await item('Mocha', 11_000), c = await item('Filtre', 8_000);
    await clean();
    await edit(a.id, { price: 11_000 }, hq);
    await edit(a.id, { price: 12_000 }, hq);
    await edit(b.id, { price: 11_500 }, hq);
    await edit(b.id, { price: 11_000 }, hq);
    await edit(c.id, { name: 'Filtre kahve' }, hq);
    await branchPrice(c.id, kadikoy, { price: 8_500 }, hq);
    await run();
    expect((await got()).all).toEqual([]);
    await run(later());
    const g = await got();
    expect(g.merkez.map((n) => [n.title, n.body])).toEqual([['Fiyat değişti: 1 ürün · Merkez', 'Latte ₺100,00 → ₺120,00. Değiştiren: Merkez Menü.']]);
    expect(g.kadi.map((n) => n.body)).toEqual(['Latte ₺100,00 → ₺120,00, Filtre kahve ₺80,00 → ₺85,00. Değiştiren: Merkez Menü.']);
    expect(g.hq).toEqual([]);
    expect(g.owner).toHaveLength(1);
  });

  it('hiç durmadan düzenleyen kişinin değişikliği de en geç on dakikada gider', async () => {
    const a = await item('Sütlaç', 5_000);
    await clean();
    await edit(a.id, { price: 5_100 });
    await db.query(`UPDATE pos_menu_changes SET created_at = created_at - $2 * interval '1 millisecond' WHERE account_id = $1`, [A.accountId, MAX_WAIT_MS]);
    await edit(a.id, { price: 5_200 });
    await run();
    expect((await got()).merkez.map((n) => n.body)).toEqual(['Sütlaç ₺50,00 → ₺52,00. Değiştiren: Hesap Sahibi.']);
  });

  it('ileri tarihli fiyat: yazılırken değil uygulanınca, kasa menüyü okumasa da bir kez', async () => {
    const a = await item('Künefe', 20_000);
    await clean();
    const at = new Date(Date.now() + HALF_DAY);
    await bulk([{ id: a.id, price: 22_000 }], { effectiveFrom: at.toISOString(), priceReason: 'Yaz tarifesi' }, hq).expect(200);
    await run(later());
    expect((await got()).all).toEqual([]);
    await run(new Date(+at + 1000), app, second);
    await run(new Date(+at + 60_000), app, second);
    const g = await got();
    expect(g.kadi.map((n) => n.body)).toEqual(['Künefe ₺200,00 → ₺220,00. İleri tarihli değişiklik uygulandı. Değiştiren: Merkez Menü. Neden: Yaz tarifesi']);
    expect([g.merkez.length, g.both.length, g.owner.length, g.hq.length]).toEqual([1, 1, 1, 0]);
    expect((await db.query('SELECT price FROM pos_menu_items WHERE id = $1', [a.id])).rows[0].price).toBe(22_000);
  });

  it('fiyat versiyonu: taslak bildirilmez, yayın tek bildirimdir', async () => {
    const a = await item('Baklava', 15_000), b = await item('Kadayıf', 14_000);
    await clean();
    const setting = (enabled: boolean) => api(A).put('/pos/price-versions/setting').send({ businessId: A.businessId, enabled }).expect(200);
    await setting(true);
    await edit(a.id, { price: 16_000 });
    await branchPrice(b.id, kadikoy, { price: 14_500 });
    await run(later());
    expect((await got()).all).toEqual([]);
    const { draftId } = (await api(A).get('/pos/price-versions').query({ businessId: A.businessId }).expect(200)).body;
    await api(A).put(`/pos/price-versions/${draftId}/items`).send({ itemId: b.id, branchId: kadikoy, channel: 'DELIVERY', price: 17_000 }).expect(200);
    await api(A).post(`/pos/price-versions/${draftId}/publish`).send({}).expect((r) => { if (r.status > 201) throw new Error(JSON.stringify(r.body)); });
    await setting(false);
    await run();
    const g = await got();
    expect(g.merkez.map((n) => n.title)).toEqual(['Fiyat değişti: 1 ürün · Merkez']);
    expect(g.kadi.map((n) => n.title)).toEqual(['Fiyat değişti: 2 ürün · Kadıköy']);
    expect(g.kadi[0].body).toContain('Kadayıf (şubeye ya da kanala göre değişir)');
    expect(g.both).toHaveLength(1);
  });

  it('yeni ürün, satışa kapama ve arşiv de bildirilir; yalnız bir şubede kapanan ötekine gitmez', async () => {
    const a = await item('Limonata', 7_000), b = await item('Şalgam', 4_000);
    await run(later());
    expect((await got()).kadi.map((n) => [n.kind, n.title, n.body])).toEqual([['CATALOG_MENU_CHANGED', 'Satışa açıldı: 2 ürün · Kadıköy', 'Limonata ₺70,00, Şalgam ₺40,00. Değiştiren: Hesap Sahibi.']]);
    await clean();
    await branchPrice(a.id, kadikoy, { available: false });
    await run(later());
    let g = await got();
    expect(g.kadi.map((n) => n.title)).toEqual(['Satıştan kalktı: 1 ürün · Kadıköy']);
    expect(g.merkez).toEqual([]);
    await clean();
    await api(A).post('/pos/menu/items/bulk-archive').send({ businessId: A.businessId, ids: [a.id, b.id] }).expect((r) => { if (r.status > 201) throw new Error(JSON.stringify(r.body)); });
    await run();
    g = await got();
    // Limonata Kadıköy'de zaten satışta değildi.
    expect(g.kadi.map((n) => n.body)).toEqual(['Şalgam. Değiştiren: Hesap Sahibi.']);
    expect(g.merkez.map((n) => n.title)).toEqual(['Satıştan kalktı: 2 ürün · Merkez']);
    await clean();
    // Satışta olmayan ürünün fiyatı kimseyi etkilemez.
    await edit(b.id, { price: 4_500 });
    expect(await queue()).toEqual([]);
  });

  it('şubenin paket fiyatı yalnız o şubeyi etkiler', async () => {
    const a = await item('Pide', 12_000);
    await clean();
    await edit(a.id, { deliveryPrices: [{ branchId: kadikoy, price: 13_500 }] });
    await run(later());
    const g = await got();
    expect(g.kadi.map((n) => n.body)).toEqual(['Pide ₺120,00 → ₺135,00. Değiştiren: Hesap Sahibi.']);
    expect(g.merkez).toEqual([]);
  });

  it('tercih ve izin: kategoriyi kapatan ve izni alınan almaz, metin alıcının dilindedir', async () => {
    const a = await item('Börek', 6_000);
    await clean();
    const prefs = (await api(merkez).get('/notifications/preferences').expect(200)).body;
    expect(prefs.categories.find((c: any) => c.code === 'CATALOG')).toMatchObject({ inApp: true, push: true, email: false, locked: false });
    expect((await api(cashier).get('/notifications/preferences').expect(200)).body.categories.map((c: any) => c.code)).not.toContain('CATALOG');
    await api(merkez).put('/notifications/preferences').send({ categories: [{ code: 'CATALOG', inApp: false, push: false }] }).expect(200);
    await db.query(`UPDATE memberships SET language = 'en' WHERE id = $1`, [kadi.membershipId]);
    await db.query(`UPDATE accounts SET languages = '{tr,en}' WHERE id = $1`, [A.accountId]);
    await db.query(`INSERT INTO member_permission_overrides (id, account_id, membership_id, permission, effect, updated_at) VALUES (gen_random_uuid(), $1, $2, 'POS_MANAGE', 'REVOKE', now())`, [A.accountId, both.membershipId]);
    await bulk([{ id: a.id, price: 6_600 }]).expect(200);
    await run();
    const g = await got();
    expect([g.merkez.length, g.both.length]).toEqual([0, 0]);
    expect(g.kadi.map((n) => n.title)).toEqual(['Prices changed: 1 products · Kadıköy']);
  });

  it('menüyü değiştiren her yol tek iş olarak yazılır; fiyatı ve satışı değiştirmeyen iş yazılmaz', async () => {
    const send = async (method: 'post' | 'put' | 'patch', path: string, body: object = {}) => {
      const r = await (api(A) as any)[method](path).send(body);
      if (r.status > 201) throw new Error(`${path}: ${JSON.stringify(r.body)}`);
      return r.body;
    };
    /** İşin kuyruğa yazdığı satırlar: şubeler | ürün | kanal | önce > sonra. */
    const wrote = async (work: () => Promise<unknown>) => {
      await clean();
      await work();
      const names = new Map((await db.query('SELECT id, name FROM pos_menu_items WHERE account_id = $1', [A.accountId])).rows.map((r) => [r.id, r.name]));
      const rows = await queue();
      expect(new Set(rows.map((r) => r.batch)).size).toBeLessThanOrEqual(1);
      const at = (ids: string[]) => ids.map((b) => (b === kadikoy ? 'K' : 'M')).sort().join('');
      return rows.flatMap((r) => r.changes.map((c: any[]) => `${at(r.branch_ids)}|${names.get(c[1]) ?? 'silindi'}|${c[2] ?? ''}|${c[3]}>${c[4]}`)).sort();
    };
    const biz = { businessId: A.businessId };
    const cat = (await send('post', '/pos/menu/categories', { ...biz, name: 'Kaynak' })).id;
    const a = await item('Kaynak A', 1_000, { menuCategoryId: cat }), b = await item('Kaynak B', 2_000, { menuCategoryId: cat });
    await branchPrice(b.id, kadikoy, { price: 2_500 });
    const both2 = [a.id, b.id];

    expect(await wrote(() => send('post', '/pos/menu/items/bulk-edit', { ...biz, ids: both2, set: { favorite: true } }))).toEqual([]);
    expect(await wrote(() => send('post', '/pos/menu/items/bulk-edit', { ...biz, ids: both2, set: { active: false } }))).toEqual(['KM|Kaynak A||1000>null', 'K|Kaynak B||2500>null', 'M|Kaynak B||2000>null']);
    expect(await wrote(() => send('post', '/pos/menu/items/bulk-edit', { ...biz, ids: both2, set: { active: true } }))).toHaveLength(3);
    const reset = await wrote(() => send('post', '/pos/menu/items/branch-reset', { ...biz, ids: both2, expected: 1 }));
    expect(reset).toEqual(['K|Kaynak B||2500>2000']);
    const { batch } = (await api(A).get('/pos/menu/branch-resets/last').query(biz).expect(200)).body;
    expect(await wrote(() => send('post', `/pos/menu/branch-resets/${batch.id}/undo`))).toEqual(['K|Kaynak B||2000>2500']);
    // Kategori kopyası ürünlerini de kopyalar: ürün başına değil, iş başına.
    const copied = await wrote(() => send('post', `/pos/menu/categories/${cat}/copy`));
    expect(copied).toHaveLength(3);
    expect(copied.every((x) => /^(K|M|KM)\|Kaynak [AB].+\|\|null>\d+$/.test(x))).toBe(true);
    expect(await wrote(() => send('post', '/pos/menu/items-import', { ...biz, dryRun: false, rows: [{ row: 1, category: 'Dosya', name: 'Dosyadan', price: '35,00', taxPercent: 10 }] }))).toEqual(['KM|Dosyadan||null>3500']);
    expect(await wrote(() => send('post', `/pos/delivery/${kadikoy}/prices`, { target: `item:${a.id}`, channel: 'GETIR', price: 1_300 }))).toEqual(['K|Kaynak A|GETIR|1000>1300']);
    expect(await wrote(() => send('post', `/pos/delivery/${kadikoy}/prices`, { target: `item:${a.id}`, channel: 'GETIR', price: null }))).toEqual(['K|Kaynak A|GETIR|1300>1000']);
    const launch = (await send('post', '/network/launches', { name: 'Yaz', itemId: a.id, launchOn: new Date().toISOString().slice(0, 10), branchIds: [kadikoy], autoLive: false })).id;
    // Satışta olmayan ürünü lansman yalnız hedef şubede açar.
    await edit(a.id, { active: false });
    expect(await wrote(() => send('post', `/network/launches/${launch}/live`))).toEqual(['K|Kaynak A||null>1000']);
    expect(await wrote(() => send('post', `/network/launches/${launch}/revert`))).toEqual(['K|Kaynak A||1000>null']);
    expect((await wrote(() => send('post', '/pos/menu/reset', { ...biz, confirm: 'TEMİZLE' }))).filter((x) => x.includes('>null')).length).toBeGreaterThan(3);
    // Reddedilen iş iz bırakmaz.
    await clean();
    await bulk([{ id: a.id, price: 1 }], {}, cashier).expect(403);
    expect(await queue()).toEqual([]);
  });

  it('modül kapalıyken bildirim gitmez ve kuyruk birikmez; başka hesap etkilenmez', async () => {
    const a = await item('Simit', 1_000);
    await clean();
    await bulk([{ id: a.id, price: 1_100 }]).expect(200);
    await db.query(`UPDATE account_modules SET enabled = false WHERE account_id = $1 AND module = 'POS'`, [A.accountId]);
    await run();
    expect((await got()).all).toEqual([]);
    expect(await queue()).toEqual([]);
    expect((await db.query(`SELECT 1 FROM notifications WHERE account_id = $1 AND kind LIKE 'CATALOG_%'`, [B.accountId])).rows).toEqual([]);
  });
});
