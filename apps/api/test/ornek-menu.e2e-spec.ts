import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import request from 'supertest';
import { defaults } from '../src/pos/delivery/settings';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(120000);
type Row = { key: string; name: string; status: string; message: string | null; itemId: string | null; price: number | null; category: string; newCategory: boolean };
describe('sektöre göre örnek menü', () => {
  let app: INestApplication, db: Client, a: DeliveryKit, b: DeliveryKit;
  const menu = async (k: DeliveryKit) => (await k.api.get('/pos/menu').query({ businessId: k.businessId }).expect(200)).body;
  const add = async (k: DeliveryKit, dto: object, status = 200) => (await k.api.post('/pos/menu/samples/import').send({ businessId: k.businessId, sector: 'CAFE', dryRun: false, ...dto }).expect(status)).body;
  const items = async (k: DeliveryKit) => (await db.query('SELECT * FROM pos_menu_items WHERE business_id = $1 ORDER BY id', [k.businessId])).rows;
  const terminal = async (k: DeliveryKit) => (await k.t.get('/pos/menu/terminal').expect(200)).body;

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    a = await deliveryKit(app, 'Örnek menü A'); b = await deliveryKit(app, 'Örnek menü B');
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('sektörler işletmenin sektörüne göre önerilir, ad istek dilinde gelir', async () => {
    await db.query("UPDATE businesses SET sector = 'Kafe' WHERE id = $1", [a.businessId]);
    const list = (await a.api.get('/pos/menu/samples').query({ businessId: a.businessId }).set('accept-language', 'de').expect(200)).body;
    expect(list.suggested).toBe('CAFE');
    expect(list.sectors).toHaveLength(8);
    expect(list.sectors.find((s: { key: string }) => s.key === 'BAKERY')).toMatchObject({ name: 'Konditorei und Bäckerei', items: expect.any(Number), categories: expect.arrayContaining(['Pastalar']) });
  });

  it('önizleme yazmaz; onay taslak ürün ekler, var olan ürüne ve kategoriye dokunmaz', async () => {
    const { businessId } = a;
    const cat = (await a.api.post('/pos/menu/categories').send({ businessId, name: 'kahveler', nameI18n: { en: 'My coffee' } }).expect(201)).body.id;
    await a.api.post('/pos/menu/items').send({ businessId, name: 'LATTE', price: 9500, taxRateBp: 2000, menuCategoryId: cat }).expect(201);
    const old = (await a.api.post('/pos/menu/items').send({ businessId, name: 'Brownie', price: 7000, taxRateBp: 1000 }).expect(201)).body.id;
    await a.api.patch('/pos/menu/items/' + old).send({ archived: true }).expect(200);
    const before = await items(a), cats = (await db.query('SELECT * FROM pos_menu_categories WHERE id = $1', [cat])).rows;

    const preview = await add(a, { dryRun: true });
    expect(await items(a)).toEqual(before);
    expect(preview).toMatchObject({ sector: 'CAFE', created: 0, categoriesCreated: 0 });
    const by = (rows: Row[], key: string) => rows.find(r => r.key === key)!;
    expect(by(preview.rows, 'latte')).toMatchObject({ status: 'exists', message: '"Latte" zaten katalogda; dokunulmaz.', itemId: null });
    expect(by(preview.rows, 'brownie')).toMatchObject({ status: 'error', message: expect.stringContaining('arşivde duruyor'), itemId: null });
    expect(by(preview.rows, 'espresso')).toMatchObject({ status: 'create', category: 'kahveler', newCategory: false, price: null, message: null, nameI18n: { ar: 'إسبريسو' } });
    expect(by(preview.rows, 'tea')).toMatchObject({ status: 'create', category: 'Sıcak İçecekler', newCategory: true });

    const done = await add(a, {});
    expect(done.summary).toEqual(preview.summary);
    expect(done.created).toBe(preview.summary.create);
    const after = await items(a), known = new Set(before.map(i => i.id));
    expect(after.filter(i => known.has(i.id))).toEqual(before);
    expect((await db.query('SELECT * FROM pos_menu_categories WHERE id = $1', [cat])).rows).toEqual(cats);
    const fresh = after.filter(i => !known.has(i.id));
    expect(fresh).toHaveLength(done.created);
    expect(fresh.every(i => i.active === false && i.price === 0 && i.archived_at === null && i.name_i18n.en)).toBe(true);
    expect(fresh.map(i => i.id).sort()).toEqual(done.rows.flatMap((r: Row) => r.itemId ?? []).sort());
    expect(fresh.find(i => i.id === by(done.rows, 'tea').itemId).name).toBe('Çay');
    expect((await db.query("SELECT name_i18n->>'en' AS en FROM pos_menu_categories WHERE business_id = $1 AND name = 'Sıcak İçecekler'", [businessId])).rows).toEqual([{ en: 'Hot Drinks' }]);
    const log = (await db.query("SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'pos.sample_menu_added'", [a.accountId])).rows;
    expect(log).toEqual([{ meta: expect.objectContaining({ sector: 'CAFE', created: done.created }) }]);
    // Taslak satışta olmadığından şubelere "yeni ürün" bildirimi yazılmaz.
    expect((await db.query('SELECT changes::text AS c FROM pos_menu_changes WHERE business_id = $1', [businessId])).rows.some(r => r.c.includes(by(done.rows, 'tea').itemId))).toBe(false);

    // Tekrar istek ikinci ürün açmaz.
    expect(await add(a, {})).toMatchObject({ created: 0, categoriesCreated: 0, summary: { create: 0, newCategories: 0 } });
    expect(await items(a)).toEqual(after);
  });

  it('taslak kasada ve QR menüde görünmez, boş sekme açmaz; satışa açılınca ikisinde de görünür', async () => {
    await a.save('/menu', { ...defaults.qr, published: true });
    const token = (await a.api.get(a.panel).expect(200)).body.links[0].url.split('#')[1];
    const guest = async () => (await request(app.getHttpServer()).get('/pos/qr').set('x-menu-token', token).expect(200)).body.items.map((i: { name: string }) => i.name);
    const tab = async (name: string) => (await terminal(a)).categories.find((c: { name: string }) => c.name === name).showOnPos;
    const names = async () => (await terminal(a)).items.map((i: { name: string }) => i.name);
    expect(await names()).not.toContain('Limonata');
    expect(await guest()).not.toContain('Limonata');
    expect(await tab('Soğuk İçecekler')).toBe(false);
    expect(await tab('kahveler')).toBe(true);
    const draft = (await menu(a)).items.find((i: { name: string }) => i.name === 'Limonata');
    expect(draft).toMatchObject({ active: false, price: 0 });
    await a.api.patch('/pos/menu/items/' + draft.id).send({ price: 6000, active: true }).expect(200);
    expect(await names()).toContain('Limonata');
    expect(await guest()).toContain('Limonata');
    expect(await tab('Soğuk İçecekler')).toBe(true);
  });

  it('yalnız seçilen ürünler, verilen fiyatla eklenir; iki kişi aynı anda onaylarsa ürün bir kez açılır', async () => {
    const pick = { sector: 'BURGER', items: [{ key: 'fries', price: 8550 }, { key: 'hamburger' }] };
    const [x, y] = await Promise.all([add(b, pick), add(b, pick)]);
    expect(x.created + y.created).toBe(2);
    const rows = (await items(b)).filter(i => i.name !== 'Örnek ürün');
    expect(rows.map(i => [i.name, i.price, i.active]).sort()).toEqual([['Hamburger', 0, false], ['Patates Kızartması', 8550, false]]);
    expect((x.created ? x : y).rows.map((r: Row) => [r.key, r.price])).toEqual([['hamburger', null], ['fries', 8550]]);
  });

  it('yanıtı kaybolan istek aynı kimlikle yinelenince kendi eklediklerini döner; başkasının ürününe kimlik vermez', async () => {
    const d = await deliveryKit(app, 'Örnek menü D');
    await d.api.post('/pos/menu/items').send({ businessId: d.businessId, name: 'Latte', price: 9000, taxRateBp: 1000 }).expect(201);
    const body = { clientRequestId: randomUUID(), items: [{ key: 'latte', price: 9500 }, { key: 'tea', price: 4000 }, { key: 'espresso' }] };
    const first = await add(d, body), after = await items(d);
    expect(first).toMatchObject({ created: 2, duplicate: false });
    const again = await add(d, body);
    expect(again).toMatchObject({ created: 2, duplicate: true, summary: { create: 2, exists: 1, errors: 0 } });
    expect(again.rows.map((r: Row) => [r.key, r.status, r.itemId, r.price])).toEqual(first.rows.map((r: Row) => [r.key, r.status, r.itemId, r.price]));
    expect(again.rows.find((r: Row) => r.key === 'latte')).toMatchObject({ status: 'exists', itemId: null });
    expect(await items(d)).toEqual(after);
    // Kimliği olmayan ya da başka kimlikli istek eskisi gibi hiçbir ürünü sahiplenmez.
    expect(await add(d, { ...body, clientRequestId: randomUUID() })).toMatchObject({ created: 0, duplicate: false, summary: { create: 0, exists: 3 } });
    // Başka işletmenin kullandığı kimlik ne ürünlerini gösterir ne ürün açar.
    await add(b, { ...body, items: [{ key: 'cola' }] }, 409);
    expect((await items(b)).some((i) => i.name === 'Kola')).toBe(false);
    await add(d, { ...body, clientRequestId: 'x' }, 400);
  });

  it('sekiz örneğin her ürünü boş katalogda eklenebilir; fiyat kuruşu kuruşuna, üst sınırda da aynı yazılır', async () => {
    const c = await deliveryKit(app, 'Örnek menü C');
    const { sectors } = (await c.api.get('/pos/menu/samples').query({ businessId: c.businessId }).expect(200)).body;
    for (const { key, items: n } of sectors) expect(await add(c, { sector: key, dryRun: true })).toMatchObject({ summary: { create: n, exists: 0, errors: 0 } });
    const prices = { tea: 100_000_000, latte: 114_999, espresso: 1, water: 35, cola: 1_005 };
    await add(c, { items: Object.entries(prices).map(([key, price]) => ({ key, price })) });
    const byNumber = (x: number, y: number) => x - y;
    expect((await items(c)).filter(i => !i.active).map(i => i.price).sort(byNumber)).toEqual(Object.values(prices).sort(byNumber));
    // Bütün sektörler art arda eklense de ürün ve kategori adı yinelenmez.
    for (const { key } of sectors) expect((await add(c, { sector: key })).summary.errors).toBe(0);
    const names = (await items(c)).map(i => i.name.toLocaleLowerCase('tr'));
    expect(new Set(names).size).toBe(names.length);
    const cats = (await db.query('SELECT name FROM pos_menu_categories WHERE business_id = $1', [c.businessId])).rows.map(r => r.name);
    expect(new Set(cats).size).toBe(cats.length);
  });

  it('başka hesap, başka işletme, şube yetkilisi ve bozuk istek reddedilir', async () => {
    const count = (await items(a)).length;
    for (const [api, status] of [[b.api, [403, 404]], [a.kit.api(await a.kit.invite('Şube Müdürü', [{ branchId: a.branchId }], 'Örnek müdür')), [403]], [a.kit.api(await a.kit.invite('Personel', [{ branchId: a.branchId }], 'Örnek personel')), [403]]] as const) {
      expect(status).toContain((await api.get('/pos/menu/samples').query({ businessId: a.businessId })).status);
      for (const dryRun of [true, false]) expect(status).toContain((await api.post('/pos/menu/samples/import').send({ businessId: a.businessId, sector: 'PIZZERIA', dryRun })).status);
    }
    for (const dto of [{ sector: 'YOK' }, { items: [] }, { items: [{ key: 'margherita' }] }, { items: [{ key: 'tea' }, { key: 'tea' }] }, { items: [{ key: 'tea', price: -1 }] }, { dryRun: undefined }]) await add(a, dto, 400);
    expect(await items(a)).toHaveLength(count);
  });
});
