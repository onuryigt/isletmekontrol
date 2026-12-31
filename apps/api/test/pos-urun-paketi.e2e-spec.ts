/** Önceden ödenen ürün paketi: satış hakkı doğurur, hak kaleme düşer, kalan hak satış kaydından hesaplanır. */
import type { INestApplication } from '@nestjs/common';
import { unzipSync } from 'fflate';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import request from 'supertest';

import { defaults } from '../src/pos/delivery/settings';
import { type DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(240_000);

describe('Ürün paketi', () => {
  let app: INestApplication, db: Client, a: DeliveryKit, b: DeliveryKit;
  let ayse: string, mehmet: string, cash: string, pack: string, packItem: string, coffee: string, tea: string;
  const AYSE = '05321120001', MEHMET = '05321120002';
  const P = '/pos/packages';
  const member = async (k: DeliveryKit, name: string, phone: string) => (await k.api.post('/loyalty/members').send({ businessId: k.businessId, name, phone, consent: true }).expect(201)).body.id as string;
  const item = async (name: string, price: number) => (await a.api.post('/pos/menu/items').send({ businessId: a.businessId, name, price, taxRateBp: 1000 }).expect(201)).body.id as string;
  const cmd = async (t: any, body: Record<string, unknown>) => (await a.kit.cmd(a.t, t, body)).ticket;
  const raw = (t: any, body: object) => a.t.post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: t.version, ...body });
  const open = async (customer: string | null, ...items: [string, number][]) => {
    let t = (await a.t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    if (customer) t = await cmd(t, { type: 'SET_CUSTOMER', customer });
    for (const [menuItemId, quantity] of items) t = await cmd(t, { type: 'ADD_ITEM', menuItemId, quantity });
    return t;
  };
  const pay = (t: any) => cmd(t, { type: 'PAY', paymentMethodId: cash });
  const sell = async (customer = AYSE, n = 1) => pay(await open(customer, [packItem, n]));
  const offers = async (t: any) => (await a.t.get('/pos/terminal/packages').query({ ticketId: t.id }).expect(200)).body;
  const grants = async (q: object = {}) => (await a.api.get(`${P}/grants`).query({ businessId: a.businessId, ...q }).expect(200)).body;
  const code = async (t: any, body: object) => { const r = await raw(t, body); return [r.status, r.body.code]; };
  const fresh = async (t: any) => (await a.t.get(`/pos/tickets/${t.id}`).expect(200)).body;
  const reset = async () => { await db.query('DELETE FROM pos_package_grants WHERE business_id = $1', [a.businessId]); await db.query('UPDATE pos_ticket_lines SET package_grant_id = NULL WHERE account_id = $1', [a.accountId]); };
  const body = (over: object = {}) => ({ businessId: a.businessId, menuItemId: packItem, itemIds: [coffee], categoryIds: [], quantity: 3, dailyLimit: null, validDays: 30, ...over });

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    a = await deliveryKit(app, 'Paketli Kahveci');
    b = await deliveryKit(app, 'Paketsiz Kahveci');
    for (const k of [a, b]) await k.api.put('/modules/LOYALTY').send({ enabled: true }).expect(200);
    ayse = await member(a, 'Ayşe Deneme', AYSE);
    mehmet = await member(a, 'Mehmet Deneme', MEHMET);
    cash = (await a.api.get('/pos/payment-methods').query({ businessId: a.businessId }).expect(200)).body.methods.find((m: { kind: string }) => m.kind === 'CASH').id;
    [packItem, coffee, tea] = [await item('3 kahve paketi', 12_000), await item('Kahve', 6_000), await item('Çay', 2_000)];
    pack = (await a.api.post(P).send(body()).expect(201)).body.id;
  });
  beforeEach(reset);
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('tanım: kapsam boş olamaz, kendi ürünü ve başka işletmenin ürünü seçilemez, aynı üründen iki paket olmaz', async () => {
    for (const [over, status, c] of [[{ itemIds: [] }, 400, 'PACKAGE_SCOPE'], [{ itemIds: [packItem] }, 400, 'PACKAGE_SELF'], [{ itemIds: [b.item] }, 400, 'PACKAGE_SCOPE'], [{ menuItemId: b.item }, 400, 'PACKAGE_ITEM_INVALID'], [{}, 409, 'PACKAGE_ITEM_TAKEN']] as const) {
      const r = await a.api.post(P).send(body(over));
      expect([r.status, r.body.code]).toEqual([status, c]);
    }
    await b.api.put(`${P}/${pack}`).send({ ...body(), businessId: b.businessId, menuItemId: b.item, itemIds: [b.item] }).expect(400);
    await b.api.post(`${P}/${pack}/archive`).send({ archived: true }).expect(404);
    // Hesabın sahibi bütün şubelere yetkili sayılır; başka hesabın satırını veritabanı göstermez.
    expect((await b.api.get(P).query({ businessId: a.businessId })).body.packages).toEqual([]);
    expect((await b.api.get(`${P}/grants`).query({ businessId: a.businessId })).body.count).toBe(0);
    expect((await a.api.get(P).query({ businessId: a.businessId }).expect(200)).body.packages).toMatchObject([{ id: pack, name: '3 kahve paketi', price: 12_000, items: [{ name: 'Kahve' }], quantity: 3, sold: 0, activeCount: 0 }]);
  });

  it('paket üyesiz satılmaz; ödenince hak doğar, kahve paketten düşer, ek ürün parayla alınır', async () => {
    let t = await open(null, [packItem, 1]);
    expect(await code(t, { type: 'PAY', paymentMethodId: cash })).toEqual([422, 'PACKAGE_MEMBER_REQUIRED']);
    t = await cmd(t, { type: 'SET_CUSTOMER', customer: AYSE });
    expect((await offers(t)).packages).toEqual([]);
    expect((await pay(t)).status).toBe('PAID');

    t = await open(AYSE, [coffee, 2], [tea, 1]);
    const [line, cay] = t.lines;
    const { packages } = await offers(t);
    expect(packages).toMatchObject([{ name: '3 kahve paketi', total: 3, used: 0, left: 3, leftToday: 3, daysLeft: 29, lineIds: [line.id] }]);
    const use = { type: 'USE_PACKAGE', packageGrantId: packages[0].id };
    expect(await code(t, { ...use, lineId: cay.id })).toEqual([409, 'PACKAGE_ITEM']);
    expect(await code(t, { ...use, lineId: line.id, offline: true, clientAt: new Date().toISOString() })).toEqual([400, 'PACKAGE_OFFLINE']);
    t = await cmd(t, { ...use, lineId: line.id, quantity: 1 });
    expect(t.total).toBe(6_000 + 2_000);
    const used = t.lines.find((l: any) => l.packageGrantId);
    expect(used).toMatchObject({ quantity: 1, discount: { name: '3 kahve paketi', amount: 6_000 } });
    for (const change of [{ type: 'SET_QUANTITY', lineId: used.id, quantity: 3 }, { type: 'DISCOUNT', lineId: used.id, discountType: 'PERCENT', discountValue: 1000, reason: 'Sadık müşteri' }]) expect(await code(t, change)).toEqual([409, 'PACKAGE_LINE']);
    t = await pay(t);
    expect(t).toMatchObject({ status: 'PAID', paidTotal: 8_000 });
    expect((await grants()).grants).toMatchObject([{ state: 'ACTIVE', total: 3, used: 1, left: 2, usedToday: 1, member: { id: ayse, name: 'Ayşe Deneme' } }]);

    // Yalnız paketten alınan ürünle adisyon 0 ₺ kapanır.
    t = await open(AYSE, [coffee, 2]);
    t = await cmd(t, { ...use, lineId: t.lines[0].id });
    expect(t.total).toBe(0);
    expect((await pay(t)).status).toBe('PAID');
    expect((await grants({ state: 'USED' })).counts).toMatchObject({ ALL: 1, USED: 1, ACTIVE: 0 });
    expect((await grants({ q: 'AYSE' })).count).toBe(1);
    expect((await grants({ q: 'mehmet' })).count).toBe(0);
    t = await open(AYSE, [coffee, 1]);
    expect((await offers(t)).packages).toEqual([]);
    expect(await code(t, { ...use, lineId: t.lines[0].id })).toEqual([409, 'PACKAGE_EMPTY']);
  });

  it('başkasının paketi kullanılamaz; çıkarılan, iptal edilen ve geri bırakılan kalem hakkı geri verir', async () => {
    await sell();
    const id = (await grants()).grants[0].id;
    let t = await open(MEHMET, [coffee, 1]);
    expect(await code(t, { type: 'USE_PACKAGE', lineId: t.lines[0].id, packageGrantId: id })).toEqual([409, 'PACKAGE_NOT_FOUND']);
    const left = async () => (await grants()).grants[0].left;
    t = await open(AYSE, [coffee, 3]);
    const use = (x: any, quantity: number) => cmd(x, { type: 'USE_PACKAGE', lineId: x.lines.find((l: any) => !l.packageGrantId).id, packageGrantId: id, quantity });
    t = await use(t, 1);
    expect(await left()).toBe(2);
    t = await cmd(t, { type: 'REMOVE_DISCOUNT', lineId: t.lines.find((l: any) => l.packageGrantId).id });
    expect([t.total, await left()]).toEqual([18_000, 3]);
    t = await use(t, 1);
    t = await cmd(t, { type: 'VOID_LINE', lineId: t.lines.find((l: any) => l.packageGrantId).id, reason: 'Yanlış giriş' });
    expect(await left()).toBe(3);
    t = await use(t, 1);
    await cmd(t, { type: 'CANCEL_TICKET', reason: 'Yanlış adisyon' });
    expect(await left()).toBe(3);
  });

  it('iki kasa aynı son hakkı alamaz', async () => {
    await sell();
    const id = (await grants()).grants[0].id;
    const [x, y] = [await open(AYSE, [coffee, 2]), await open(AYSE, [coffee, 2])];
    const res = await Promise.all([x, y].map((t) => raw(t, { type: 'USE_PACKAGE', lineId: t.lines[0].id, packageGrantId: id })));
    expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await grants()).grants[0]).toMatchObject({ used: 2, left: 1 });
  });

  it('günlük sınır müşterinin aynı paketlerinin toplamıdır; süresi dolan paket kullanılamaz, panelden uzatılır', async () => {
    await a.api.put(`${P}/${pack}`).send(body({ dailyLimit: 1 })).expect(200);
    await sell(AYSE, 2);
    await sell();
    await a.api.put(`${P}/${pack}`).send(body()).expect(200);
    const [g1, g2] = (await grants()).grants;
    expect([g1.total, g2.total].sort()).toEqual([3, 6]);
    let t = await open(AYSE, [coffee, 1], [coffee, 1]);
    t = await cmd(t, { type: 'ADD_ITEM', menuItemId: tea, quantity: 1 });
    t = await cmd(t, { type: 'USE_PACKAGE', lineId: t.lines[0].id, packageGrantId: g1.id, quantity: 1 });
    const rest = t.lines.find((l: any) => !l.packageGrantId && l.name === 'Kahve').id;
    for (const g of [g1, g2]) expect(await code(t, { type: 'USE_PACKAGE', lineId: rest, packageGrantId: g.id })).toEqual([409, 'PACKAGE_DAILY_LIMIT']);
    await db.query(`UPDATE pos_ticket_lines SET package_used_at = now() - interval '25 hours' WHERE package_grant_id = $1`, [g1.id]);
    await db.query(`UPDATE pos_package_grants SET expires_on = current_date - 3 WHERE id = $1`, [g2.id]);
    expect(await code(t, { type: 'USE_PACKAGE', lineId: rest, packageGrantId: g2.id })).toEqual([409, 'PACKAGE_EXPIRED']);
    expect((await grants({ state: 'EXPIRED' })).grants).toMatchObject([{ id: g2.id, daysLeft: expect.any(Number) }]);
    const day = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    await a.api.patch(`${P}/grants/${g2.id}`).send({ expiresOn: day }).expect(400);
    await b.api.patch(`${P}/grants/${g2.id}`).send({ expiresOn: day, note: 'Uzatıldı' }).expect(404);
    expect((await a.api.patch(`${P}/grants/${g2.id}`).send({ expiresOn: day, note: 'Tatil nedeniyle uzatıldı' }).expect(200)).body).toMatchObject({ state: 'ACTIVE', expiresOn: day });
    expect((await grants({ state: 'SOON' })).grants.map((g: any) => g.id)).toEqual([g2.id]);
    await cmd(t, { type: 'USE_PACKAGE', lineId: rest, packageGrantId: g2.id });
    expect((await a.api.get('/audit-log').query({ q: 'paket' })).status).toBeLessThan(500);
  });

  it('kullanılmış paketin parası geri verilmez; kullanılmamış paket iade edilince hak biter', async () => {
    const sale = await sell();
    const id = (await grants()).grants[0].id;
    let t = await open(AYSE, [coffee, 1]);
    t = await cmd(t, { type: 'USE_PACKAGE', lineId: t.lines[0].id, packageGrantId: id });
    const refund = { type: 'REFUND', reason: 'Müşteri iade etti' };
    let now = await fresh(sale);
    const denied = await raw(now, refund);
    expect([denied.status, denied.body.code]).toEqual([409, 'PACKAGE_RIGHTS_USED']);
    // Yeniden açılınca hak durur, tekrar kapanınca aynı hak sürer.
    now = await cmd(now, { type: 'REOPEN', reason: 'Ödeme düzeltme' });
    expect((await grants()).grants[0]).toMatchObject({ id, state: 'SUSPENDED', used: 1 });
    now = await fresh(now);
    for (const p of now.payments.filter((x: any) => x.status === 'SUCCESS')) now = await cmd(now, { type: 'PAYMENT_VOID', paymentId: p.id, reason: 'Yanlış yöntem' });
    expect(await code(now, { type: 'CANCEL_TICKET', reason: 'Yanlış adisyon' })).toEqual([409, 'PACKAGE_RIGHTS_USED']);
    now = await pay(now);
    expect((await grants()).grants).toMatchObject([{ id, state: 'ACTIVE', total: 3, used: 1 }]);
    await cmd(t, { type: 'REMOVE_DISCOUNT', lineId: t.lines[0].id });
    await cmd(await fresh(now), refund);
    expect((await grants()).grants[0]).toMatchObject({ id, state: 'SUSPENDED', total: 0, left: 0 });
  });

  it('kesintide üyesiz ödenen paketin hakkı sahipsiz kalır, panelden müşteriye verilir', async () => {
    const t = await open(null, [packItem, 1]);
    const { results } = (await a.t.post('/pos/replay').send({ ops: [{ kind: 'COMMAND', ticketId: t.id, body: { clientOpId: randomUUID(), version: t.version, type: 'PAY', paymentMethodId: cash, mode: 'AMOUNT', amount: 12_000, expectedRemaining: 12_000, offline: true, clientAt: new Date().toISOString() } }] }).expect(200)).body;
    expect(results[0].status).toBe('ok');
    const [g] = (await grants({ state: 'UNASSIGNED' })).grants;
    expect(g).toMatchObject({ member: null, total: 3 });
    expect((await a.api.patch(`${P}/grants/${g.id}`).send({ memberId: mehmet, note: 'Fişinden bulundu' }).expect(200)).body).toMatchObject({ state: 'ACTIVE', member: { id: mehmet } });
    const c = await open(MEHMET, [coffee, 1]);
    await cmd(c, { type: 'USE_PACKAGE', lineId: c.lines[0].id, packageGrantId: g.id });
    expect((await a.api.patch(`${P}/grants/${g.id}`).send({ memberId: ayse, note: 'Yanlış kişi' }).expect(409)).body.code).toBe('PACKAGE_RIGHTS_USED');
  });

  it('kategori seçilen pakette o kategorideki ürünler geçer, paket ürünü geçmez', async () => {
    const categoryId = (await a.api.post('/pos/menu/categories').send({ businessId: a.businessId, name: 'İçecekler' }).expect(201)).body.id;
    const childId = (await a.api.post('/pos/menu/categories').send({ businessId: a.businessId, name: 'Sıcaklar', parentId: categoryId }).expect(201)).body.id;
    await db.query('UPDATE pos_menu_items SET menu_category_id = $1 WHERE id = $2', [categoryId, packItem]);
    await db.query('UPDATE pos_menu_items SET menu_category_id = $1 WHERE id = $2', [childId, tea]);
    await a.api.put(`${P}/${pack}`).send(body({ itemIds: [], categoryIds: [categoryId] })).expect(200);
    await sell();
    const t = await open(AYSE, [packItem, 1], [tea, 1], [coffee, 1]);
    const { packages } = await offers(t);
    expect(packages[0].lineIds).toEqual([t.lines.find((l: any) => l.name === 'Çay').id]);
    expect(await code(t, { type: 'USE_PACKAGE', lineId: t.lines[0].id, packageGrantId: packages[0].id })).toEqual([409, 'PACKAGE_ITEM']);
    await a.api.put(`${P}/${pack}`).send(body()).expect(200);
  });

  it('müşteri uygulamasında yalnız kendi paketlerinin kalan hakkını görür; biten paket listeden düşer', async () => {
    const http = () => request(app.getHttpServer());
    await a.api.put('/loyalty/program').send({ businessId: a.businessId, type: 'STAMP', active: true, name: 'Kart' }).expect(200);
    const appToken = (await a.api.get('/mobile-admin').query({ businessId: a.businessId }).expect(200)).body.appToken;
    const { code: card, session } = (await http().post('/mobile-app/join').set('x-app-token', appToken).send({ name: 'Zeynep Deneme', consent: true }).expect(201)).body;
    const mine = async () => (await http().get('/mobile-app/extras').set('x-member-session', session).expect(200)).body.packages;
    expect(await mine()).toEqual([]);
    await a.api.put(`${P}/${pack}`).send(body({ dailyLimit: 2 })).expect(200);
    await sell(card);
    await sell(AYSE);
    const view = { name: '3 kahve paketi', imageUrl: null, items: ['Kahve'], total: 3, left: 3, leftToday: 2, dailyLimit: 2, daysLeft: 29 };
    expect(await mine()).toEqual([{ id: expect.any(String), expiresOn: expect.any(String), ...view }]);
    // Kapak, satılan ürünün görselidir; uygulamada ve panelde aynı adres çıkar.
    await db.query("UPDATE pos_menu_items SET image_key = 'pos-items/kapak.webp' WHERE id = $1", [packItem]);
    const [{ imageUrl }] = await mine();
    expect(imageUrl).toContain('kapak');
    expect((await a.api.get(P).query({ businessId: a.businessId }).expect(200)).body.packages[0].imageUrl).toBe(imageUrl);
    await db.query('UPDATE pos_menu_items SET image_key = NULL WHERE id = $1', [packItem]);
    const [g] = await mine();
    const t = await open(card, [coffee, 2]);
    await cmd(t, { type: 'USE_PACKAGE', lineId: t.lines[0].id, packageGrantId: g.id });
    expect(await mine()).toMatchObject([{ left: 1, leftToday: 0 }]);
    await db.query("UPDATE pos_package_grants SET expires_on = '2020-01-01' WHERE id = $1", [g.id]);
    expect(await mine()).toEqual([]);
    await a.api.put(`${P}/${pack}`).send(body()).expect(200);
  });

  it('menüde ve panelde paketin yanında ürünlerin tek tek alınsa tutarı görünür; paket ucuz değilse görünmez', async () => {
    const table = await a.table();
    await a.save('/menu', { ...defaults.qr, published: true });
    const token = (await a.api.get(a.panel).expect(200)).body.links.find((l: { id: string }) => l.id === table).url.split('#')[1];
    const shown = async () => ({
      menu: (await request(app.getHttpServer()).get('/pos/qr').set('x-menu-token', token).expect(200)).body.items.find((i: { id: string }) => i.id === packItem).separately,
      panel: (await a.api.get(P).query({ businessId: a.businessId }).expect(200)).body.packages[0].separately,
    });
    expect(await shown()).toEqual({ menu: 18_000, panel: 18_000 });
    // Farklı fiyatlı ürünlerde ve kategoride tek bir tutar söylenemez.
    await a.api.put(`${P}/${pack}`).send(body({ itemIds: [coffee, tea] })).expect(200);
    expect(await shown()).toEqual({ menu: undefined, panel: null });
    await a.api.put(`${P}/${pack}`).send(body({ quantity: 2 })).expect(200);
    expect(await shown()).toEqual({ menu: undefined, panel: null });
    await a.api.put(`${P}/${pack}`).send(body()).expect(200);
    await a.api.post(`${P}/${pack}/archive`).send({ archived: true }).expect(200);
    expect((await shown()).menu).toBeUndefined();
    await a.api.post(`${P}/${pack}/archive`).send({ archived: false }).expect(200);
  });

  it('rapor: satılan, kullanılan, kalan ve yanan hakkın parası ödenen tutardan bulunur; Excel aynı rakamları taşır', async () => {
    // 120 ₺'lik üç haklı paket: bir hak 40 ₺.
    await sell();
    const first = (await grants()).grants[0];
    let t = await open(AYSE, [coffee, 1]);
    await pay(await cmd(t, { type: 'USE_PACKAGE', lineId: t.lines[0].id, packageGrantId: first.id }));
    // %50 indirimle iki paket: altı hakkın her biri 20 ₺.
    t = await open(MEHMET, [packItem, 2]);
    t = await cmd(t, { type: 'DISCOUNT', lineId: t.lines[0].id, discountType: 'PERCENT', discountValue: 5000, reason: 'Sadık müşteri' });
    expect((await pay(t)).paidTotal).toBe(12_000);
    const day = (await db.query("SELECT to_char(max(business_date), 'YYYY-MM-DD') AS d, to_char(max(business_date) - 1, 'YYYY-MM-DD') AS y FROM pos_tickets WHERE business_id = $1", [a.businessId])).rows[0];
    const report = async (q: object = {}) => (await a.api.get(`${P}/report`).query({ businessId: a.businessId, from: day.d, to: day.d, ...q }).expect(200)).body;
    const all = { sold: 3, revenue: 24_000, used: 1, usedValue: 4_000, left: 8, leftValue: 20_000, expired: 0, expiredValue: 0 };
    const r = await report();
    expect(r.total).toEqual(all);
    expect(r.packages).toEqual([{ id: pack, name: '3 kahve paketi', ...all }]);
    expect(r.branches).toEqual([{ id: expect.any(String), name: expect.any(String), sold: 3, revenue: 24_000, used: 1, usedValue: 4_000 }]);
    expect(r).not.toHaveProperty('holders');
    // Satış dönem dışındaysa yalnız bugün müşteride duran hak yazar.
    expect((await report({ from: day.y, to: day.y })).total).toEqual({ ...all, sold: 0, revenue: 0, used: 0, usedValue: 0 });

    // Süresi dün dolan paketin kalan iki hakkı dünün raporunda yanar, borçtan düşer.
    await db.query('UPDATE pos_package_grants SET expires_on = $2 WHERE id = $1', [first.id, day.y]);
    expect((await report({ from: day.y })).total).toEqual({ ...all, left: 6, leftValue: 12_000, expired: 2, expiredValue: 8_000 });
    expect((await report()).total).toMatchObject({ left: 6, leftValue: 12_000, expired: 0, expiredValue: 0 });

    const file = await a.api.get(`${P}/report/export`).query({ businessId: a.businessId, from: day.y, to: day.d }).buffer(true).parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => done(null, Buffer.concat(chunks)));
    }).expect(200);
    const zip = unzipSync(new Uint8Array(file.body as Buffer));
    const sheet = (n: number) => [...Buffer.from(zip[`xl/worksheets/sheet${n}.xml`]).toString('utf8').matchAll(/<row [^>]*>(.*?)<\/row>/gs)].map((x) => [...x[1].matchAll(/<(?:t|v)(?: [^>]*)?>(.*?)<\/(?:t|v)>/gs)].map((c) => c[1]));
    expect(sheet(1).slice(1)).toEqual([['3 kahve paketi', '3', '240', '1', '40', '6', '120', '2', '80'], ['Toplam', '3', '240', '1', '40', '6', '120', '2', '80']]);
    expect(sheet(3)[1].slice(0, 5)).toEqual(['Mehmet Deneme', '3 kahve paketi', '6', '6', '120']);

    await a.api.get(`${P}/report`).query({ businessId: a.businessId, from: day.d, to: day.y }).expect(400);
    await a.api.get(`${P}/report`).query({ businessId: a.businessId, from: '2025-01-01', to: '2026-01-02' }).expect(400);
    expect((await b.api.get(`${P}/report`).query({ businessId: a.businessId, from: day.d, to: day.d })).status).toBe(404);
  });

  it('satışı kapatılan paket yeni hak doğurmaz, satılmış hak kullanılır', async () => {
    await sell();
    await a.api.post(`${P}/${pack}/archive`).send({ archived: true }).expect(200);
    await sell();
    expect((await grants()).counts.ALL).toBe(1);
    const t = await open(AYSE, [coffee, 1]);
    expect((await offers(t)).packages).toHaveLength(1);
    await a.api.post(`${P}/${pack}/archive`).send({ archived: false }).expect(200);
  });

  const reopened = async (sale: any) => {
    let t = await fresh(await cmd(await fresh(sale), { type: 'REOPEN', reason: 'Ödeme düzeltme' }));
    for (const p of t.payments.filter((x: any) => x.status === 'SUCCESS')) t = await cmd(t, { type: 'PAYMENT_VOID', paymentId: p.id, reason: 'Yanlış yöntem' });
    return t;
  };

  it('hakkı kullanılmış iki paketten biri ayrılıp taşınamaz ve ikram edilemez; tamamı taşınınca hakkı onunla gider', async () => {
    const sale = await sell(AYSE, 2);
    const id = (await grants()).grants[0].id;
    const c = await open(AYSE, [coffee, 4]);
    await cmd(c, { type: 'USE_PACKAGE', lineId: c.lines[0].id, packageGrantId: id });
    const t = await reopened(sale);
    const other = await open(AYSE, [tea, 1]);
    const lineId = t.lines[0].id;
    expect(await code(t, { type: 'MOVE_LINES', targetTicketId: other.id, lines: [{ lineId, quantity: 1 }] })).toEqual([409, 'PACKAGE_RIGHTS_USED']);
    expect(await code(t, { type: 'TREAT', lineId, quantity: 1, reason: 'İşletme ikramı' })).toEqual([409, 'PACKAGE_RIGHTS_USED']);
    await cmd(t, { type: 'MOVE_LINES', targetTicketId: other.id, lines: [{ lineId }] });
    const o = await fresh(other);
    expect(await code(o, { type: 'VOID_LINE', lineId, reason: 'Yanlış giriş' })).toEqual([409, 'PACKAGE_RIGHTS_USED']);
    await pay(o);
    expect((await grants()).grants).toEqual([expect.objectContaining({ id, total: 6, used: 4 })]);
  });

  it('hiç kullanılmamış paketlerden biri ayrılıp başka adisyonda satılabilir; toplam hak değişmez', async () => {
    const t = await reopened(await sell(AYSE, 2));
    const other = await open(AYSE, [tea, 1]);
    await pay(await cmd(t, { type: 'MOVE_LINES', targetTicketId: other.id, lines: [{ lineId: t.lines[0].id, quantity: 1 }] }));
    await pay(await fresh(other));
    expect((await grants()).grants.map((g: any) => g.total)).toEqual([3, 3]);
  });

  it('paket kesirli adetle satılmaz; kasa bunu ürün bilgisinden bilir', async () => {
    const t = await open(AYSE, [packItem, 1]);
    for (const quantity of [0.5, 1.5]) {
      expect(await code(t, { type: 'SET_QUANTITY', lineId: t.lines[0].id, quantity })).toEqual([400, 'POS_QUANTITY_INVALID']);
      expect(await code(t, { type: 'ADD_ITEM', menuItemId: packItem, quantity })).toEqual([400, 'POS_QUANTITY_INVALID']);
    }
    const { items } = (await a.t.get('/pos/menu/terminal').expect(200)).body;
    const flag = (id: string) => items.find((i: { id: string }) => i.id === id).isPackage;
    expect([flag(packItem), flag(coffee)]).toEqual([true, undefined]);
  });

  it('hakkı doğan paketin ürünü panelden değiştirilip hak bedavaya bırakılamaz', async () => {
    const sale = await fresh(await sell());
    const url = `/pos-admin/tickets/${sale.id}/lines/${sale.lines[0].id}/change-product`;
    const r = await a.api.post(url).send({ menuItemId: tea, keepPrice: true, reason: 'Yanlış ürün' });
    expect([r.status, r.body.code]).toEqual([409, 'PACKAGE_SOLD_LINE']);
  });

  it('iade ile hak kullanımı aynı anda gelince biri nedenini söyleyerek reddedilir', async () => {
    for (let i = 0; i < 6; i++) {
      await reset();
      const sale = await fresh(await sell());
      const id = (await grants()).grants[0].id;
      const c = await open(AYSE, [coffee, 1]);
      const r = await Promise.all([raw(sale, { type: 'REFUND', reason: 'Müşteri iade etti' }), raw(c, { type: 'USE_PACKAGE', lineId: c.lines[0].id, packageGrantId: id })]);
      expect(r.map((x) => x.status).sort()).toEqual([200, 409]);
    }
  });

  describe('üyenin paket ve kart hareketleri', () => {
    const moves = async (q: object = {}) => (await a.api.get('/loyalty/activity').query({ businessId: a.businessId, ...q }).expect(200)).body;
    const brief = (r: any) => r.items.map((x: any) => [x.type, x.memberName, x.quantity, x.amount, x.reversed]);

    it('paket satışı, hak kullanımı ve kart hareketleri tek listede; süzgeçler sayıya da uyar', async () => {
      expect((await a.api.get('/loyalty/scope').expect(200)).body.memberActivity).toBe(true);
      const sale = await sell();
      const id = (await grants()).grants[0].id;
      const c = await open(AYSE, [coffee, 2]);
      const used = await pay(await cmd(c, { type: 'USE_PACKAGE', lineId: c.lines[0].id, packageGrantId: id }));
      // Finans modülü kapalıyken kart bakiyesi görülmez.
      expect(await moves()).toMatchObject({ cards: false, total: 2 });
      await a.api.put('/modules/FINANCE').send({ enabled: true }).expect(200);
      const groupId = (await a.api.post('/finance/gift-cards/groups').send({ businessId: a.businessId, name: 'Ön ödemeli' }).expect(201)).body.id;
      await a.api.post('/finance/gift-cards/cards/import').send({ requestId: randomUUID(), groupId, cards: [{ number: 'KART4321', phone: MEHMET, amount: 5_000 }, { number: 'SAHIPSIZ1', amount: 700 }] }).expect((r) => expect(r.status).toBeLessThan(300));

      const all = await moves();
      expect(all).toMatchObject({ cards: true, total: 3 });
      expect(brief(all)).toEqual([
        ['CARD_GRANT', 'Mehmet Deneme', null, 5_000, false],
        ['PACKAGE_USE', 'Ayşe Deneme', -2, null, false],
        ['PACKAGE_SALE', 'Ayşe Deneme', 3, 12_000, false],
      ]);
      expect(all.items[0]).toMatchObject({ memberId: mehmet, name: '•••• 4321', branchId: null, balanceAfter: 5_000 });
      expect(all.items[1]).toMatchObject({ name: '3 kahve paketi', product: 'Kahve', ticketNumber: used.number, branchId: a.branchId });
      expect(all.items[2]).toMatchObject({ name: '3 kahve paketi', ticketNumber: sale.number });

      expect(brief(await moves({ type: 'PACKAGE_USE' }))).toHaveLength(1);
      expect(await moves({ memberId: mehmet })).toMatchObject({ total: 1, items: [{ type: 'CARD_GRANT' }] });
      // Üye adı (büyük-küçük ve Türkçe harf ayrılmadan), telefon ve kart kodu aranır; sayı da süzülür.
      expect((await a.api.get('/loyalty/scope').expect(200)).body.movementSearch).toBe(true);
      const code = (await a.api.get('/loyalty/members').query({ businessId: a.businessId, q: 'Mehmet' }).expect(200)).body.items[0].code;
      for (const q of ['MEHMET', ' mehmet den ', MEHMET, MEHMET.slice(-7), code]) expect([q, await moves({ q })]).toMatchObject([q, { total: 1, items: [{ memberId: mehmet }] }]);
      expect(await moves({ q: 'ayse' })).toMatchObject({ total: 2 });
      expect(await moves({ q: 'ayse', type: 'PACKAGE_USE' })).toMatchObject({ total: 1 });
      for (const q of ['%', '_', 'yok böyle biri']) expect((await moves({ q })).total).toBe(0);
      expect((await moves({ q: '  ' })).total).toBe(3);
      await a.api.get('/loyalty/activity').query({ businessId: a.businessId, q: 'x'.repeat(61) }).expect(400);
      // Şube seçilince panelden yazılan şubesiz bakiye girmez.
      expect((await moves({ branchId: a.branchId })).items.map((x: any) => x.type)).toEqual(['PACKAGE_USE', 'PACKAGE_SALE']);
      expect(await moves({ limit: 1, offset: 1 })).toMatchObject({ total: 3, items: [{ type: 'PACKAGE_USE' }] });
      expect((await moves({ from: '2020-01-01', to: '2020-01-31' })).total).toBe(0);
      await a.api.get('/loyalty/activity').query({ businessId: a.businessId, type: 'YOK' }).expect(400);
      // Başka hesabın satırını veritabanı göstermez.
      const other = await b.api.get('/loyalty/activity').query({ businessId: a.businessId });
      expect(other.body.items ?? []).toEqual([]);
    });

    it('iade edilen paket ve geri alınan hak satırda kalır, geri alındı yazar', async () => {
      const sale = await fresh(await sell());
      const id = (await grants()).grants[0].id;
      const c = await cmd(await open(AYSE, [coffee, 1]), { type: 'ADD_ITEM', menuItemId: tea, quantity: 1 });
      const u = await cmd(c, { type: 'USE_PACKAGE', lineId: c.lines[0].id, packageGrantId: id });
      await cmd(u, { type: 'VOID_LINE', lineId: u.lines.find((l: any) => l.packageGrantId).id, reason: 'Yanlış giriş' });
      // Ödemeden önce bırakılan hak kullanılmamış sayılır, satırı kalmaz.
      const d = await open(AYSE, [coffee, 1]);
      const taken = await cmd(d, { type: 'USE_PACKAGE', lineId: d.lines[0].id, packageGrantId: id });
      expect((await moves({ type: 'PACKAGE_USE' })).total).toBe(2);
      await cmd(taken, { type: 'REMOVE_DISCOUNT', lineId: taken.lines[0].id });
      expect((await moves({ type: 'PACKAGE_USE' })).total).toBe(1);
      await cmd(sale, { type: 'REFUND', reason: 'Müşteri iade etti' });
      expect(brief(await moves({ memberId: ayse }))).toEqual([['PACKAGE_USE', 'Ayşe Deneme', -1, null, true], ['PACKAGE_SALE', 'Ayşe Deneme', 3, 12_000, true]]);
    });

    it('yükleme ile bonusu aynı anda yazılır; listede son hareket kartın bakiyesini gösterir', async () => {
      await a.api.put('/modules/FINANCE').send({ enabled: true }).expect(200);
      const elif = await member(a, 'Elif Deneme', '05321120005');
      const groupId = (await a.api.post('/finance/gift-cards/groups').send({ businessId: a.businessId, name: 'Bonuslu', loadBonusBp: 1000 }).expect(201)).body.id;
      await a.api.post('/finance/gift-cards/cards/import').send({ requestId: randomUUID(), groupId, cards: [{ number: 'BONUS7777', phone: '05321120005' }] }).expect((r) => expect(r.status).toBeLessThan(300));
      const cardId = (await db.query(`SELECT id FROM pos_gift_cards WHERE number = 'BONUS7777'`)).rows[0].id;
      for (let i = 0; i < 6; i++) await a.t.post(`/pos/gift-cards/${cardId}/load`).send({ clientRequestId: randomUUID(), method: 'CARD', amount: 10_000 }).expect(200);
      const { items } = await moves({ memberId: elif });
      expect(items.map((x: any) => x.balanceAfter)).toEqual([66_000, 65_000, 55_000, 54_000, 44_000, 43_000, 33_000, 32_000, 22_000, 21_000, 11_000, 10_000]);
    });

    it('üye koduyla açılan kart telefon değişince üyeyle kalır; üye silinince kartta ad ve telefon kalmaz, bakiye durur', async () => {
      await a.api.put('/modules/FINANCE').send({ enabled: true }).expect(200);
      const zeynep = await member(a, 'Zeynep Deneme', '05321120003');
      const { code: number } = (await a.api.get(`/loyalty/members/${zeynep}`).expect(200)).body;
      const groupId = (await a.api.post('/finance/gift-cards/groups').send({ businessId: a.businessId, name: 'Bonus' }).expect(201)).body.id;
      await a.api.post('/finance/gift-cards/cards/import').send({ requestId: randomUUID(), groupId, cards: [{ number, holderName: 'Zeynep Deneme', phone: '05321120003', amount: 900 }] }).expect((r) => expect(r.status).toBeLessThan(300));
      const card = async () => (await db.query('SELECT holder_name, phone, balance FROM pos_gift_cards WHERE number = $1', [number])).rows[0];
      await a.api.patch(`/loyalty/members/${zeynep}`).send({ phone: '05321120004' }).expect(200);
      expect(await card()).toEqual({ holder_name: 'Zeynep Deneme', phone: '905321120004', balance: 900 });
      expect(await moves({ memberId: zeynep })).toMatchObject({ total: 1, items: [{ type: 'CARD_GRANT', amount: 900 }] });
      await a.api.delete(`/loyalty/members/${zeynep}`).expect(200);
      expect(await card()).toEqual({ holder_name: null, phone: null, balance: 900 });
    });
  });
});
