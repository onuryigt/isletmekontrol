import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import request from 'supertest';
import { defaults } from '../src/pos/delivery/settings';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(120000);
type Row = Record<string, string | number | null>;
describe('QR raporu: ürün süzgeci ve dosya', () => {
  let app: INestApplication, db: Client, a: DeliveryKit, b: DeliveryKit;
  let code: string, tea: string, coffee: string, cake: string, water: string;
  const report = async (query = '') => (await a.api.get(a.panel + '/report' + query).expect(200)).body;
  const file = async (query: string, lang = 'tr') => {
    const res = await a.api.get(a.panel + '/report/export' + query).set('accept-language', lang).buffer(true).parse((r, done) => {
      const parts: Buffer[] = []; r.on('data', (c: Buffer) => parts.push(c)); r.on('end', () => done(null, Buffer.concat(parts)));
    }).expect(200);
    return { headers: res.headers as Record<string, string>, body: res.body as Buffer };
  };
  const csv = async (query: string, lang?: string) => {
    const [head, ...rows] = (await file(query, lang)).body.toString('utf8').replace(/^\uFEFF/, '').trimEnd().split('\r\n').map(l => l.split(';'));
    return { head, rows };
  };
  const pct = (bp: number | null) => bp === null ? '' : Number.isInteger(bp / 100) ? String(bp / 100) : (bp / 100).toFixed(2).replace('.', ',');

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    a = await deliveryKit(app, 'Rapor A'); b = await deliveryKit(app, 'Rapor B');
    const { businessId } = a;
    const cat = async (name: string) => (await a.api.post('/pos/menu/categories').send({ businessId, name }).expect(201)).body.id as string;
    const food = async (name: string, menuCategoryId: string) => (await a.api.post('/pos/menu/items').send({ businessId, name, price: 1000, taxRateBp: 1000, menuCategoryId }).expect(201)).body.id as string;
    const drinks = await cat('Sıcak içecek');
    [tea, coffee, water, cake] = [await food('Çay', drinks), await food('=Kahve', drinks), await food('Su', drinks), await food('Kek', await cat('Tatlı'))];
    await a.save('/menu', { ...defaults.qr, published: true });
    code = (await a.api.get(a.panel).expect(200)).body.links.find((l: { id: string | null }) => l.id === null).url.split('#')[1];
    const visit = (session: string, itemId?: string) => request(app.getHttpServer()).post('/pos/qr/visit').set('x-menu-token', code).send({ session, ...(itemId ? { itemId } : {}) }).expect(201);
    const [first, second] = [randomUUID(), randomUUID()];
    const at = (hour: number) => new Date(new Date(Date.now() - 86_400_000).setUTCHours(hour, 30, 0, 0)).toISOString();
    const stamp = (hour: number) => db.query("UPDATE pos_qr_visits SET created_at = $2 WHERE account_id = $1 AND created_at > now() - interval '5 minutes'", [a.accountId, at(hour)]);
    for (const itemId of [undefined, undefined, tea, tea, coffee]) await visit(first, itemId);
    await stamp(6);
    for (const itemId of [undefined, cake, a.item, tea]) await visit(second, itemId);
    await stamp(10);
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('her tablonun CSV satırı ekrandaki sayıyla aynıdır; formül gibi başlayan ad metin kalır', async () => {
    const r = await report();
    expect(r.totals).toMatchObject({ opens: 3, clicks: 6, sessions: 2 });
    const products = await csv('?format=csv&table=products');
    expect(products.head).toEqual(['Ürün', 'Kategori', 'Ürün tıklaması', 'Bakan misafir', 'Alan misafir', 'Bakıp almayan (%)']);
    expect(products.rows).toEqual(r.products.map((p: Row) => [String(p.name).startsWith('=') ? "'" + p.name : p.name, p.category ?? 'Kategorisiz', String(p.clicks), String(p.views), String(p.bought), pct(p.missedBp as number)]));
    expect(products.rows).toHaveLength(4);
    const categories = await csv('?format=csv&table=categories');
    expect(categories.rows).toEqual(r.categories.map((c: Row) => [c.name ?? 'Kategorisiz', String(c.clicks), pct(c.shareBp as number)]));
    const hours = await csv('?format=csv&table=hours');
    expect(hours.rows).toEqual(r.hours.map((h: Row) => [String(h.hour).padStart(2, '0') + ':00', String(h.opens), String(h.clicks), pct(h.shareBp as number), pct(h.occupancyBp as number | null)]));
    expect(hours.rows[9].slice(0, 3)).toEqual(['09:00', '2', '3']);
  });

  it('ürün süzgeci tıklama, kategori ve saatleri daraltır; menü açılışı aynı kalır; dosya da süzülür', async () => {
    const r = await report('?items=' + [tea, cake].join(','));
    expect(r.items).toEqual([tea, cake]);
    expect(r.totals).toMatchObject({ opens: 3, clicks: 4, sessions: 2 });
    expect(r.products.map((p: Row) => [p.itemId, p.clicks])).toEqual([[tea, 3], [cake, 1]]);
    expect(r.categories).toEqual([{ name: 'Sıcak içecek', clicks: 3, shareBp: 7500 }, { name: 'Tatlı', clicks: 1, shareBp: 2500 }]);
    expect(r.hours.filter((h: Row) => h.clicks).map((h: Row) => [h.hour, h.opens, h.clicks, h.shareBp])).toEqual([[9, 2, 2, 5000], [13, 1, 2, 5000]]);
    expect((await report('?items=' + coffee)).totals).toMatchObject({ opens: 3, clicks: 1, sessions: 1 });
    expect((await csv('?format=csv&items=' + tea)).rows).toEqual([['Çay', 'Sıcak içecek', '3', '2', '0', '100']]);
    // Tıklanmamış ürün boş tablo verir, hata vermez.
    expect((await report('?items=' + water))).toMatchObject({ products: [], categories: [], totals: { opens: 3, clicks: 0, sessions: 0 } });
  });

  it('çok bakılıp az satılan ürün garsona söylenen satışla karşılaştırılır; gizlenen ürün ve süzgeçli rapor girmez', async () => {
    expect((await b.api.get(b.panel + '/report').expect(200)).body.looked).toBeNull();
    const category = (await b.api.post('/pos/menu/categories').send({ businessId: b.businessId, name: 'Ana yemek' }).expect(201)).body.id as string;
    const ids: string[] = [];
    for (const [i, price] of [20_000, 20_000, 22_000, 18_000, 20_000, 45_000, 20_000].entries()) {
      ids.push((await b.api.post('/pos/menu/items').send({ businessId: b.businessId, name: 'Yemek ' + i, price, taxRateBp: 1000, menuCategoryId: category, ...(i < 5 ? { description: 'Açıklama' } : {}) }).expect(201)).body.id);
    }
    const [sea, secret] = [ids[5], ids[6]];
    for (const id of ids) await db.query(`INSERT INTO pos_qr_visits (id, account_id, branch_id, item_id, session_hash) SELECT gen_random_uuid(), $1, $2, $3, 'misafir-' || n FROM generate_series(1, 30) n`, [b.accountId, b.branchId, id]);
    // Satış kasadan girilir: misafirin telefonundan sipariş gelmez.
    const order = (await b.post('/orders', b.order({ items: ids.slice(0, 6).map((menuItemId, i) => ({ menuItemId, quantity: i === 5 ? 2 : 15 })) }))).body;
    await db.query(`UPDATE pos_tickets SET status = 'PAID', closed_at = now() WHERE account_id = $1`, [b.accountId]);
    expect(order).toBeTruthy();
    const looked = async (query = '') => (await b.api.get(b.panel + '/report' + query).expect(200)).body.looked;
    const fish = { itemId: sea, name: 'Yemek 5', views: 30, sold: 2, usual: 15, reasons: ['PHOTO', 'DESCRIPTION', 'PRICE'], price: 45_000, categoryPrice: 20_000 };
    expect(await looked()).toEqual([expect.objectContaining({ itemId: secret, sold: 0, reasons: ['PHOTO', 'DESCRIPTION'] }), fish]);
    expect(await looked('?items=' + sea)).toBeNull();
    expect(await looked('?menu=main')).toBeNull();
    await b.save('/menu', { ...defaults.qr, published: true, products: [{ itemId: secret, hidden: true, rank: 0, allergens: '', description: '' }, { itemId: sea, hidden: false, rank: 1, allergens: '', description: 'Günlük levrek' }] });
    expect(await looked()).toEqual([{ ...fish, reasons: ['PHOTO', 'PRICE'] }]);
    // Fiyat misafirin menüde gördüğüdür; QR fiyatı ayrıysa o karşılaştırılır, gösterilmiyorsa neden sayılmaz.
    const cheap = { itemId: sea, name: 'Yemek 5', views: 30, sold: 2, usual: 15, reasons: ['PHOTO'] };
    await db.query(`INSERT INTO pos_channel_prices (id, account_id, branch_id, channel, target, price) VALUES (gen_random_uuid(), $1, $2, 'QR_ORDER', $3, 24000)`, [b.accountId, b.branchId, 'item:' + sea]);
    expect(await looked()).toEqual([cheap]);
    await db.query('DELETE FROM pos_channel_prices WHERE branch_id = $1', [b.branchId]);
    await db.query("UPDATE pos_menu_items SET sale_unit = 'KG' WHERE id = $1", [sea]);
    expect(await looked()).toEqual([{ ...cheap, sold: 1 }]);
    await db.query("UPDATE pos_menu_items SET sale_unit = 'PIECE' WHERE id = $1", [sea]);
    await b.save('/menu', { ...defaults.qr, published: true, showRequestPrice: false, products: [{ itemId: secret, hidden: true, rank: 0, allergens: '', description: '' }] });
    expect(await looked()).toEqual([{ ...cheap, reasons: ['PHOTO', 'DESCRIPTION'] }]);
    // Menü yeni açıldıysa ilk bakıştan önceki satış sayılmaz.
    await db.query("UPDATE pos_tickets SET closed_at = now() - interval '2 days' WHERE account_id = $1", [b.accountId]);
    expect(await looked()).toBeNull();
    await db.query('UPDATE pos_tickets SET closed_at = now() WHERE account_id = $1', [b.accountId]);
    expect(await looked()).toHaveLength(1);
    await db.query('UPDATE pos_menu_categories SET show_on_qr = false WHERE id = $1', [category]);
    expect(await looked()).toBeNull();
  });

  it('menü süzgeci yalnız o menünün açılış ve tıklamasını sayar; dosya da süzülür', async () => {
    const view = async (name: string, categoryIds: string[] = []) => (await a.api.post(a.panel + '/qr-menu/views').send({ name, active: true, categoryIds, itemIds: [], areaIds: [], tableIds: [], days: [] }).expect(201)).body.id as string;
    const lunch = await view('Öğle menüsü'), old = await view('Eski menü');
    const menu = (await request(app.getHttpServer()).get('/pos/qr').set('x-menu-token', code).expect(200)).body;
    expect(menu.menuId).toBeNull();
    const visit = (body: object) => request(app.getHttpServer()).post('/pos/qr/visit').set('x-menu-token', code).send(body);
    const [guest, other] = [randomUUID(), randomUUID()];
    for (const body of [{ session: guest, menuId: lunch }, { session: guest, menuId: lunch, itemId: tea }, { session: guest, menuId: lunch, itemId: cake }, { session: other, menuId: null }, { session: other, menuId: null, itemId: tea }, { session: other, menuId: old }]) await visit(body).expect(201);
    await visit({ session: guest, menuId: 'x' }).expect(400);
    // Tanınmayan menü ziyareti düşürmez: hangi menü olduğu bilinmeyen kayıttır.
    await visit({ session: other, menuId: randomUUID() }).expect(201);
    const all = await report();
    const row = (id: string | null) => all.menus.find((m: Row) => m.id === id);
    expect(row(lunch)).toEqual({ id: lunch, name: 'Öğle menüsü', opens: 1, clicks: 2 });
    expect(row(null)).toEqual({ id: null, name: null, opens: 1, clicks: 1 });
    // Menü yazılmadan önceki kayıtlar uydurulmaz, ayrıca bildirilir.
    expect(all.menuUnknown).toBe(all.totals.opens + all.totals.clicks - 6);
    const one = await report('?menu=' + lunch);
    expect(one).toMatchObject({ menu: lunch, totals: { opens: 1, clicks: 2, sessions: 1 } });
    expect(one.products.map((p: Row) => p.itemId).sort()).toEqual([tea, cake].sort());
    expect(one.hours.reduce((n: number, h: Row) => n + Number(h.shareBp), 0)).toBe(10000);
    expect(one.menus).toEqual(all.menus);
    expect(one.totals.feedback).toBe(all.totals.feedback);
    expect(await report('?menu=main')).toMatchObject({ menu: 'main', totals: { opens: 1, clicks: 1, sessions: 1 } });
    expect((await report('?menu=' + lunch + '&items=' + tea)).totals).toMatchObject({ opens: 1, clicks: 1 });
    expect((await csv('?format=csv&menu=' + lunch)).rows).toHaveLength(2);
    expect((await file('?menu=' + lunch)).body.toString('utf8')).toContain('Öğle menüsü');
    // Kaldırılan menünün geçmişi seçilebilir kalır.
    await a.api.post(a.panel + '/qr-menu/views/' + old + '/archive').expect((x) => expect(x.status).toBeLessThan(300));
    expect((await report('?menu=' + old)).totals).toMatchObject({ opens: 1, clicks: 0 });
    await a.api.get(a.panel + '/report?menu=abc').expect(400);
    await a.api.get(a.panel + '/report?menu=' + randomUUID()).expect(404);
    await db.query('DELETE FROM pos_qr_visits WHERE account_id = $1 AND created_at > now() - interval \'5 minutes\'', [a.accountId]);
  });

  it('Excel bütün tabloları ve özeti taşır; başlıklar istek dilindedir', async () => {
    const x = await file('?from=2026-01-01&to=2026-01-02');
    expect(x.headers['content-type']).toContain('spreadsheetml');
    expect(x.headers['content-disposition']).toBe('attachment; filename="qr_menu_2026-01-01_2026-01-02.xlsx"');
    const text = (await file('')).body.toString('utf8');
    for (const name of ['Özet', 'Ürünler', 'Kategoriler', 'Saatler']) expect(text).toContain(`<sheet name="${name}"`);
    expect(text).toContain('=Kahve');
    expect(text).not.toContain('<f>');
    expect((await csv('?format=csv&table=hours', 'de')).head).toEqual(['Stunde', 'Menüaufrufe', 'Produktklicks', 'Anteil (%)', 'Tischbelegung beim Öffnen (%)']);
    // "Aralık" sözlükte ay adıdır (December); özet satırı dönemi söylemeli.
    const german = (await file('', 'de')).body.toString('utf8');
    expect(german).toContain('Zeitraum');
    expect(german).not.toContain('Dezember');
    const one = (await file('?table=hours')).body.toString('utf8');
    expect(one).toContain('<sheet name="Saatler"');
    expect(one).not.toContain('<sheet name="Ürünler"');
  });

  it('yabancı ürün, bozuk istek, başka hesap ve izinsiz personel reddedilir', async () => {
    for (const path of ['/report', '/report/export']) {
      await a.api.get(a.panel + path + '?items=' + b.item).expect(404);
      await a.api.get(a.panel + path + '?items=abc').expect(400);
      await a.api.get(a.panel + path + '?items=' + Array.from({ length: 101 }, () => randomUUID()).join(',')).expect(400);
      await a.api.get(a.panel + path + '?from=2025-01-01&to=2026-06-01').expect(400);
      await b.api.get(a.panel + path).expect(404);
    }
    await a.api.get(a.panel + '/report/export?format=pdf').expect(400);
    await a.api.get(a.panel + '/report/export?table=visits').expect(400);
    const staff = await a.kit.invite('Personel', [{ branchId: a.branchId }], 'Rapor Personeli');
    await a.kit.api(staff).get(a.panel + '/report/export').expect(403);
    const other = (await a.api.post('/branches').send({ businessId: a.businessId, name: 'Öteki' }).expect(201)).body.id;
    const manager = await a.kit.invite('Şube Müdürü', [{ branchId: other }], 'Öteki müdür');
    expect([403, 404]).toContain((await a.kit.api(manager).get(a.panel + '/report/export')).status);
  });

  it('bir yılın ziyaretleri yerel saate dağılır; saat dilimi her kayıtta yeniden çevrilmez', async () => {
    const from = new Date(Date.now() - 340 * 86_400_000).toISOString().slice(0, 10), to = new Date(Date.now() - 40 * 86_400_000).toISOString().slice(0, 10);
    await db.query(`INSERT INTO pos_qr_visits (id, account_id, branch_id, session_hash, item_id, created_at)
      SELECT gen_random_uuid(), $1, $2, 'yil-' || n % 9000, CASE WHEN n % 4 = 0 THEN NULL ELSE $3::uuid END, $4::date + (1 + n % 299) * interval '1 day' + (n % 24) * interval '1 hour' + (n % 15) * interval '1 minute'
      FROM generate_series(1, 20000) n`, [a.accountId, a.branchId, tea, from]);
    // Çeviri pahalıdır: 200 bin ziyarette her kayıt çevrilince rapor sunucuyu 15 saniye tutuyordu.
    const convert = jest.spyOn(Intl.DateTimeFormat.prototype, 'formatToParts');
    const r = await report(`?from=${from}&to=${to}&items=${tea}`);
    const calls = convert.mock.calls.length;
    convert.mockRestore();
    expect(calls).toBeLessThan(299 * 24 + 100);
    expect(r.totals).toMatchObject({ opens: 5000, clicks: 15000 });
    const sums = (await db.query("SELECT extract(hour FROM created_at AT TIME ZONE 'UTC' AT TIME ZONE $2)::int AS hour, count(*) FILTER (WHERE item_id IS NULL)::int AS opens, count(item_id)::int AS clicks FROM pos_qr_visits WHERE branch_id = $1 AND session_hash LIKE 'yil-%' GROUP BY 1 ORDER BY 1", [a.branchId, r.timezone])).rows;
    expect(r.hours.map((h: Row) => ({ hour: h.hour, opens: h.opens, clicks: h.clicks }))).toEqual(sums);
  });

  it('şikâyete dönen görüş sayısı listenin ilk 300 satırıyla sınırlı değildir', async () => {
    await db.query(`INSERT INTO pos_qr_feedback (id, account_id, branch_id, session_hash, stars, created_at)
      SELECT gen_random_uuid(), $1, $2, 'toplu-' || n, 5, now() - n * interval '1 second' FROM generate_series(1, 301) n`, [a.accountId, a.branchId]);
    const oldest = (await db.query("SELECT id FROM pos_qr_feedback WHERE account_id = $1 AND session_hash = 'toplu-301'", [a.accountId])).rows[0].id;
    await a.api.post('/pos/complaints/' + a.branchId + '/from-feedback/' + oldest).expect(r => expect(r.status).toBeLessThan(300));
    const r = await report();
    expect(r.feedback).toHaveLength(300);
    expect(r.totals).toMatchObject({ feedback: 301, complaints: 1 });
  });

  it('karekodu az okutulan masa: öteki masalar açılıyor, biri hiç açılmıyor; kayıt yokken ve süzgeçte gelmez', async () => {
    const c = await deliveryKit(app, 'Masa kodu'), { accountId, businessId, branchId } = c;
    await c.save('/menu', { ...defaults.qr, published: true });
    const area = (await c.api.post('/pos/areas').send({ branchId, name: 'Teras' }).expect(201)).body;
    const spot = (name: string, x: number) => ({ name, shape: 'RECT', x, y: 0, w: 1, h: 1, rotation: 0, seats: 4 });
    const tables = (await c.api.put(`/pos/areas/${area.id}/layout`).send({ layoutVersion: 1, tables: [spot('T1', 0), spot('T2', 2), spot('T3', 4), spot('T4', 6)], fixtures: [] }).expect(200)).body.tables as { id: string; name: string }[];
    const [t1, t2, t3, t4] = ['T1', 'T2', 'T3', 'T4'].map(name => tables.find(t => t.name === name)!.id);
    const read = async (query = '') => (await c.api.get(c.panel + '/report' + query).expect(200)).body.tableCodes;
    const links = (await c.api.get(c.panel).expect(200)).body.links as { id: string | null; url: string }[];
    const visit = (id: string | null, itemId?: string) => request(app.getHttpServer()).post('/pos/qr/visit').set('x-menu-token', links.find(l => l.id === id)!.url.split('#')[1]).send({ session: randomUUID(), ...(itemId ? { itemId } : {}) }).expect(201);
    const bills = (table: string, from: number, n: number, ago: string) => db.query(`INSERT INTO pos_tickets (id, account_id, business_id, branch_id, number, status, table_id, opened_at, opened_by_name, closed_at, updated_at)
      SELECT gen_random_uuid(), $1, $2, $3, $4 + n, 'PAID', $5, now() AT TIME ZONE 'UTC' - $7::interval, 'Kasa', now() AT TIME ZONE 'UTC' - $7::interval, now() FROM generate_series(1, $6::int) n`, [accountId, businessId, branchId, from, table, n, ago]);
    await visit(null);
    expect(await read()).toBeNull();
    await visit(t1); await visit(t1, c.item);
    const scans = (table: string, n: number) => db.query(`INSERT INTO pos_qr_visits (id, account_id, branch_id, session_hash, table_id) SELECT gen_random_uuid(), $1, $2, $3 || n, $3::uuid FROM generate_series(1, $4::int) n`, [accountId, branchId, table, n]);
    await scans(t1, 11); await scans(t3, 12); await scans(t4, 12);
    await db.query(`UPDATE pos_qr_visits SET created_at = created_at - interval '1 hour' WHERE branch_id = $1 AND table_id IS NOT NULL`, [branchId]);
    // Kayıt başlamadan önceki hesaplar sayılmaz.
    await bills(t2, 7000, 50, '2 hours');
    await bills(t1, 8000, 20, '5 minutes'); await bills(t2, 9000, 30, '5 minutes'); await bills(t3, 10000, 20, '5 minutes'); await bills(t4, 11000, 20, '5 minutes');
    expect(await read()).toMatchObject({ scans: 36, seated: 90, rare: [{ id: t2, name: 'T2', area: 'Teras', seated: 30, scans: 0, usual: 18 }] });
    expect(await read('?items=' + c.item)).toBeNull();
  });
});
