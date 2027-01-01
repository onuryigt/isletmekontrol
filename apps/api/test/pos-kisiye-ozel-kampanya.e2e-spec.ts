/** Kişiye özel indirim: yalnız seçilen üyede uygulanır, dönemlik hakkı ve kalanı görünür. */
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';

import request from 'supertest';
import { defaults } from '../src/pos/delivery/settings';
import { as } from './helpers';
import { type DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(180_000);

describe('Kişiye özel kampanya', () => {
  let app: INestApplication, db: Client, a: DeliveryKit, b: DeliveryKit;
  let ayse: string, mehmet: string, promo: string;
  const AYSE = '05321110001', MEHMET = '05321110002';
  const PROMOS = '/pos/ops/promotions';
  const body = () => ({ businessId: a.businessId, name: 'Ayşe Hanım indirimi', effectType: 'PERCENT', effectValue: 2000, scope: 'TICKET', customerLimit: 1, customerLimitDays: 30, memberIds: [ayse] });
  const member = async (k: DeliveryKit, name: string, phone: string) => (await k.api.post('/loyalty/members').send({ businessId: k.businessId, name, phone, consent: true }).expect(201)).body.id as string;
  const open = async (customer?: string) => {
    let t = (await a.t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    t = (await a.kit.cmd(a.t, t, { type: 'ADD_ITEM', menuItemId: a.item, quantity: 1 })).ticket;
    return customer ? (await a.kit.cmd(a.t, t, { type: 'SET_CUSTOMER', customer })).ticket : t;
  };
  const pay = (t: any) => a.kit.cmd(a.t, t, { type: 'PAY', paymentMethodId: cash });
  const rights = async (id: string) => (await a.api.get(`${PROMOS}/members/${id}`).expect(200)).body;
  let cash: string;

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    a = await deliveryKit(app, 'Özel işletme');
    b = await deliveryKit(app, 'Özel rakip');
    for (const k of [a, b]) await k.api.put('/modules/LOYALTY').send({ enabled: true }).expect(200);
    ayse = await member(a, 'Ayşe Deneme', AYSE);
    mehmet = await member(a, 'Mehmet Deneme', MEHMET);
    cash = (await a.api.get('/pos/payment-methods').query({ businessId: a.businessId }).expect(200)).body.methods.find((m: { kind: string }) => m.kind === 'CASH').id;
    promo = (await a.api.post(PROMOS).send(body()).expect(201)).body.id;
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('yalnız o üyede uygulanır; müşteri değişince kalkar', async () => {
    expect((await open()).total).toBe(10000);
    let t = await open(MEHMET);
    expect(t.total).toBe(10000);
    // Kampanyanın adı başkasının adisyonunda görünmez.
    expect(JSON.stringify(t.promotions)).not.toContain('Ayşe Hanım');
    t = (await a.kit.cmd(a.t, t, { type: 'SET_CUSTOMER', customer: AYSE })).ticket;
    expect(t.total).toBe(8000);
    t = (await a.kit.cmd(a.t, t, { type: 'SET_CUSTOMER', customer: MEHMET })).ticket;
    expect(t.total).toBe(10000);
  });

  it('kesinti için kasaya giden listede kişiye özel kampanyanın adı yer almaz', async () => {
    const { items } = (await a.t.get('/pos/terminal/ops').expect(200)).body.autoPromotions;
    expect(items.find((x: { id: string }) => x.id === promo)).toMatchObject({ name: '', requireCustomer: true, effectValue: 2000 });
    expect(JSON.stringify(items)).not.toContain('Ayşe');
  });

  it('dönemlik hak kullanılınca biter; kalan hak panelde ve kasada görünür', async () => {
    expect(await rights(ayse)).toMatchObject({ member: { id: ayse, name: 'Ayşe Deneme' }, promotions: [{ id: promo, personal: true, limit: 1, limitDays: 30, used: 0, left: 1 }] });
    expect((await rights(mehmet)).promotions).toEqual([]);
    const t = await open(AYSE);
    const seen = (await a.t.get('/pos/terminal/promotions').query({ ticketId: t.id }).expect(200)).body;
    expect(seen.customerRights).toMatchObject([{ id: promo, left: 1 }]);
    expect((await a.t.get('/pos/terminal/promotions').expect(200)).body.customerRights).toEqual([]);
    await pay(t);
    // Ödenen adisyon kendi kullandığı hakkı kalmış göstermez.
    expect((await a.t.get('/pos/terminal/promotions').query({ ticketId: t.id }).expect(200)).body.customerRights).toMatchObject([{ used: 1, left: 0 }]);
    expect((await rights(ayse)).promotions).toMatchObject([{ used: 1, left: 0 }]);
    const second = await open(AYSE);
    expect(second.total).toBe(10000);
    expect((await a.t.get('/pos/terminal/promotions').query({ ticketId: second.id }).expect(200)).body.customerRights).toMatchObject([{ used: 1, left: 0 }]);
    // Dönem geçince hak yenilenir.
    await db.query(`UPDATE pos_tickets SET closed_at = now() - interval '31 days' WHERE id = $1`, [t.id]);
    expect((await rights(ayse)).promotions).toMatchObject([{ used: 0, left: 1 }]);
    expect((await open(AYSE)).total).toBe(8000);
  });

  it('listede üye adı görünür; alanı bilmeyen eski ekran kaydedince indirim herkese açılmaz', async () => {
    const row = async () => (await a.api.get(`${PROMOS}/${promo}`).expect(200)).body.promotion;
    expect(await row()).toMatchObject({ memberIds: [ayse], members: [{ id: ayse, name: 'Ayşe Deneme' }] });
    const { memberIds: _m, businessId: _b, ...old } = body();
    await a.api.put(`${PROMOS}/${promo}`).send(old).expect(200);
    expect(await row()).toMatchObject({ memberIds: [ayse] });
    await a.api.put(`${PROMOS}/${promo}`).send({ ...old, memberIds: null, customerTypeIds: null }).expect(200);
    expect(await row()).toMatchObject({ memberIds: [ayse] });
    // Kesintide kasa üyeyi doğrulayamaz: kampanya sınırlı ve müşterili gider, üye kimliği gitmez.
    const rule = (await a.t.get('/pos/terminal/ops').expect(200)).body.autoPromotions.items.find((p: { id: string }) => p.id === promo);
    expect(rule).toMatchObject({ requireCustomer: true, usageLimit: 1_000_000_000 });
    expect(JSON.stringify(rule)).not.toContain(ayse);
    // Deneme ekranı.
    const sim = async (extra: object) => (await a.api.post(`${PROMOS}/simulate`).send({ businessId: a.businessId, lines: [{ itemId: a.item, quantity: 1 }], ...extra }).expect(200)).body.totals.total;
    expect([await sim({ memberId: ayse }), await sim({ memberId: mehmet }), await sim({ hasCustomer: true })]).toEqual([8000, 10000, 10000]);
  });

  it('üye değişikliği işlem kaydında kartla görünür, ad yazılmaz', async () => {
    const { businessId: _b, ...edit } = body();
    const save = (memberIds: string[]) => a.api.put(`${PROMOS}/${promo}`).send({ ...edit, memberIds }).expect(200);
    await save([mehmet]);
    const meta = JSON.stringify((await db.query(`SELECT meta FROM audit_logs WHERE entity_id = $1 ORDER BY created_at DESC LIMIT 1`, [promo])).rows[0].meta);
    expect(meta).toMatch(/"members":.*Kart ••/);
    expect(meta).not.toContain('Mehmet');
    await save([ayse]);
  });

  it('dondurulmuş ve arşivdeki üye indirimi alamaz; açılınca yine alır', async () => {
    const q = { businessId: a.businessId };
    await a.api.post(`/pos-admin/loyalty/control/members/${ayse}/freeze`).send({ ...q, reason: 'Şüpheli kullanım' }).expect(201);
    expect((await open(AYSE)).total).toBe(10000);
    expect((await rights(ayse)).promotions).toEqual([]);
    await a.api.post(`/pos-admin/loyalty/control/members/${ayse}/unfreeze`).send(q).expect(201);
    await a.api.post(`/loyalty/members/${ayse}/archive`).expect((x) => { if (x.status >= 300) throw new Error(`arşiv ${x.status}`); });
    expect((await open(AYSE)).total).toBe(10000);
    await a.api.post(`/loyalty/members/${ayse}/restore`).expect((x) => { if (x.status >= 300) throw new Error(`geri ${x.status}`); });
    expect((await open(AYSE)).total).toBe(8000);
  });

  it('elle seçilen kişiye özel indirim başka müşteride nedenini yazar; toplam ve kişisel sınırın azı kalır', async () => {
    const manual = (await a.api.post(PROMOS).send({ ...body(), name: 'Elle', applyMode: 'MANUAL', effectValue: 5000, usageLimit: 1, customerLimit: 3, memberIds: [mehmet] }).expect(201)).body.id;
    expect((await rights(mehmet)).promotions).toMatchObject([{ id: manual, applyMode: 'MANUAL', limit: 3, used: 0, left: 1 }]);
    const apply = (t: any) => a.kit.cmd(a.t, t, { type: 'APPLY_PROMOTION', promotionId: manual });
    const other = (await a.t.get('/pos/terminal/promotions').query({ ticketId: (await open()).id }).expect(200)).body.promotions.find((p: { id: string }) => p.id === manual);
    expect(other).toMatchObject({ eligible: false });
    let t = (await apply(await open(MEHMET))).ticket;
    expect(t.total).toBe(5000);
    t = (await a.kit.cmd(a.t, t, { type: 'SET_CUSTOMER', customer: AYSE })).ticket;
    expect(JSON.stringify(t.promotions)).toContain('Bu müşteriye tanımlı değil.');
    t = (await a.kit.cmd(a.t, t, { type: 'SET_CUSTOMER', customer: MEHMET })).ticket;
    await pay(t);
    expect((await rights(mehmet)).promotions).toMatchObject([{ used: 1, left: 0 }]);
    await a.api.put(`${PROMOS}/${manual}`).send({ ...body(), businessId: undefined, name: 'Elle', applyMode: 'MANUAL', memberIds: [mehmet], active: false }).expect(200);
  });

  it('ödeme alındıktan sonra müşteri değişmez; tek hak iki adisyonda aynı anda kullanılamaz', async () => {
    const third = await member(a, 'Zeynep Deneme', '05321110003');
    const { code } = (await db.query('SELECT code FROM loyalty_members WHERE id = $1', [third])).rows[0];
    const one = (await a.api.post(PROMOS).send({ ...body(), name: 'Zeynep indirimi', memberIds: [third] }).expect(201)).body.id;
    // Biri telefonla, öbürü kart koduyla tanınır; hak yine tektir.
    const [x, y] = [await open('05321110003'), await open(code)];
    expect([x.total, y.total]).toEqual([8000, 8000]);
    const send = (t: any) => a.t.post(`/pos/tickets/${t.id}/commands`).send({ type: 'PAY', clientOpId: randomUUID(), version: t.version, paymentMethodId: cash });
    const done = await Promise.all([send(x), send(y)]);
    expect(done.map((d) => d.status).sort()).toEqual([200, 409]);
    expect(done.find((d) => d.status === 409)!.body.code).toBe('POS_PROMO_CHANGED');
    await db.query(`UPDATE pos_tickets SET closed_at = now() - interval '31 days' WHERE business_id = $1 AND status = 'PAID'`, [a.businessId]);
    let t = await open('05321110003');
    t = (await a.kit.cmd(a.t, t, { type: 'PAY', paymentMethodId: cash, mode: 'AMOUNT', amount: 1000 })).ticket;
    const no = await a.t.post(`/pos/tickets/${t.id}/commands`).send({ type: 'SET_CUSTOMER', customer: MEHMET, clientOpId: randomUUID(), version: t.version }).expect(409);
    expect(no.body.code).toBe('POS_PROMO_CUSTOMER_FIXED');
    // Kısmi ödeme hakkı tutar.
    expect((await a.t.get('/pos/terminal/promotions').query({ ticketId: t.id }).expect(200)).body.customerRights).toMatchObject([{ id: one, used: 1, left: 0 }]);
  });

  it('özet, seçilen üyelerin kampanyadan önceki ve sonraki gelişini öteki üyelerle birlikte verir', async () => {
    const [old, late, other] = [await member(a, 'Eski Üye', '05321110011'), await member(a, 'Yeni Üye', '05321110012'), await member(a, 'Öteki Üye', '05321110013')];
    const own = (await a.api.post(PROMOS).send({ ...body(), name: 'Geri dön', customerLimit: 5, memberIds: [old, late] }).expect(201)).body.id;
    const effect = async (id = own) => (await a.api.get(`${PROMOS}/${id}/summary`).expect(200)).body.memberEffect;
    const day = (n: number) => db.query(`SELECT ((now() AT TIME ZONE 'Europe/Istanbul')::date - $1::int)::text AS d`, [n]).then((r) => r.rows[0].d as string);
    expect(await effect()).toEqual({ readyOn: await day(-7) });
    // Bir alışveriş gerçek kasadan: indirimli tutar ve indirim yazılır.
    const t = (await pay(await open('05321110011'))).ticket;
    expect(t.total).toBe(8000);
    const moved = await day(3);
    await db.query('UPDATE sales SET business_date = $2::date WHERE id = (SELECT sale_id FROM pos_tickets WHERE id = $1)', [t.id, moved]);
    await db.query('UPDATE pos_tickets SET business_date = $2::date WHERE id = $1', [t.id, moved]);
    // Kampanya 15 gün önce başladı: iki tam hafta dolmuştur.
    await db.query("UPDATE pos_promotions SET created_at = now() - interval '14 days' WHERE id = $1", [own]);
    await db.query("UPDATE loyalty_members SET created_at = now() - interval '90 days' WHERE business_id = $1 AND id <> $2", [a.businessId, late]);
    const visits = (id: string, from: number, to: number) => db.query(`INSERT INTO loyalty_transactions (id, account_id, business_id, member_id, kind, points, created_by_name, created_at) SELECT gen_random_uuid(), $1, $2, $3, 'EARN', 1, 'Deneme', now() - n * interval '1 day' FROM generate_series($4::int, $5::int) n`, [a.accountId, a.businessId, id, from, to]);
    await visits(old, 1, 2); await visits(old, 20, 20); await visits(late, 1, 4); await visits(other, 15, 28);
    expect(await effect()).toEqual({ from: await day(14), to: await day(1), prevFrom: await day(28), prevTo: await day(15), days: 14,
      members: 1, fresh: 1, came: 1, cameBefore: 1, visits: 3, visitsBefore: 1, spend: 8000, spendBefore: 0, discount: 2000, others: null });
    await visits(ayse, 15, 24); await visits(ayse, 2, 5);
    expect((await effect()).others).toMatchObject({ visits: 4, visitsBefore: 24 });
    // Yeni üyenin ve iade edilen adisyonun indirimi kıyasa girmez.
    const again = (await pay(await open('05321110012'))).ticket;
    await db.query('UPDATE sales SET business_date = $2::date WHERE id = (SELECT sale_id FROM pos_tickets WHERE id = $1)', [again.id, moved]);
    expect((await effect()).discount).toBe(2000);
    await db.query('UPDATE pos_tickets SET refunded_total = total / 2 WHERE id = $1', [t.id]);
    expect((await effect()).discount).toBe(1000);
    // Ürünü tamamen bedava yapan kampanyada adisyon ₺0'a kapanır; indirim yine sayılır.
    await db.query('UPDATE pos_tickets SET total = 0, refunded_total = 0 WHERE id = $1', [t.id]);
    expect((await effect()).discount).toBe(2000);
    // Kapalı geçen günler sayılmaz: 14 gün önce kuruldu, bugün açıldı.
    const idle = (await a.api.post(PROMOS).send({ ...body(), name: 'Bekleyen', active: false, memberIds: [old] }).expect(201)).body.id;
    await db.query("UPDATE pos_promotions SET created_at = now() - interval '14 days' WHERE id = $1", [idle]);
    expect(await effect(idle)).toBeNull();
    await a.api.patch(`${PROMOS}/${idle}`).send({ active: true }).expect(200);
    expect(await effect(idle)).toEqual({ readyOn: await day(-7) });
    await a.api.patch(`${PROMOS}/${idle}`).send({ active: false }).expect(200);
    expect(await effect(idle)).toBeNull();
    // Kısa süre açılıp kapanan, sonra yeniden açılan: önceki dönem ilk açılıştan önce biter, aradaki günlerin gelişi hiçbir yana yazılmaz.
    await a.api.patch(`${PROMOS}/${idle}`).send({ active: true }).expect(200);
    const logs = (await db.query("SELECT id FROM audit_logs WHERE entity_id = $1 AND action = 'pos.promotion_toggled' ORDER BY created_at", [idle])).rows;
    expect(logs).toHaveLength(3);
    for (const [i, ago] of [12, 10, 8].entries()) await db.query("UPDATE audit_logs SET created_at = now() - $2::int * interval '1 day' WHERE id = $1", [logs[i].id, ago]);
    await visits(old, 9, 11); await visits(old, 15, 15);
    expect(await effect(idle)).toMatchObject({ from: await day(8), to: await day(2), prevFrom: await day(19), prevTo: await day(13), visits: 2, visitsBefore: 1 });
    // Herkese açık kampanyada üye kıyası yoktur.
    const open_ = (await a.api.post(PROMOS).send({ ...body(), name: 'Herkese', active: false, memberIds: [] }).expect(201)).body.id;
    expect(await effect(open_)).toBeNull();
    await db.query('DELETE FROM loyalty_transactions WHERE business_id = $1 AND sale_id IS NULL', [a.businessId]);
    await a.api.put(`${PROMOS}/${own}`).send({ ...body(), businessId: undefined, name: 'Geri dön', memberIds: [old, late], active: false }).expect(200);
  });

  it('uygulamadan verilen siparişte üye indirimini alır: masada bağlanınca, gel-alda sepetten ödemeye aynı tutar', async () => {
    const http = () => request(app.getHttpServer());
    await a.api.put('/loyalty/program').send({ businessId: a.businessId, type: 'POINTS', active: true, name: 'Puan', earnRateBp: 500, expiryDays: 90 }).expect(200);
    const appToken = (await a.api.get('/mobile-admin').query({ businessId: a.businessId }).expect(200)).body.appToken;
    const m = (await http().post('/mobile-app/join').set('x-app-token', appToken).send({ name: 'Uygulama Üyesi', consent: true }).expect(201)).body;
    const h = { 'x-member-session': m.session };
    const id = (await http().get('/mobile-app/me').set(h).expect(200)).body.member.id;
    await a.api.post(PROMOS).send({ ...body(), name: 'Uygulama indirimi', customerLimit: 5, memberIds: [id] }).expect(201);
    const table = await a.table();
    await a.save('/menu', { ...defaults.qr, published: true, orders: true });
    const menuToken = (await a.api.get(a.panel).expect(200)).body.links.find((l: { id: string }) => l.id === table).url.split('#')[1];
    await a.t.post('/pos/tickets').send({ tableId: table, clientOpId: randomUUID() }).expect(200);
    const menu = (await http().get('/pos/qr').set('x-menu-token', menuToken).expect(200)).body;
    const [session, requestId] = [randomUUID(), randomUUID()];
    const placed = (await http().post('/pos/qr/order').set('x-menu-token', menuToken).send({ session, ticketToken: menu.ticketToken, requestId, lines: [a.line] }).expect(201)).body;
    await a.post('/qr/' + placed.id, { approve: true });
    const before = (await db.query(`SELECT id, version, total FROM pos_tickets WHERE table_id = $1`, [table])).rows[0];
    expect(before.total).toBe(10000);
    const linked = (await http().post('/mobile-app/orders').set(h).send({ menuToken, session, requestId }).expect(201)).body;
    expect(linked.cardLinked).toBe(true);
    expect((await db.query(`SELECT version, total FROM pos_tickets WHERE id = $1`, [before.id])).rows[0]).toEqual({ version: before.version + 1, total: 8000 });

    const root = `/mobile-app/pickup/${a.branchId}`;
    const pick = (await http().get(root).set(h).expect(200)).body;
    const cart = { session: randomUUID(), requestId: randomUUID(), ticketToken: pick.ticketToken, lines: [a.line] };
    expect((await http().post(root + '/quote').set(h).send(cart).expect(200)).body).toMatchObject({ total: 8000, discount: 2000 });
    const order = (await http().post(root + '/order').set(h).send({ ...cart, payMode: 'APP' }).expect(201)).body;
    const row = (await db.query(`SELECT t.total, t.customer_ref, p.amount FROM mobile_orders o JOIN pos_tickets t ON t.id = o.ticket_id JOIN mobile_payments p ON p.id = o.payment_id WHERE o.id = $1`, [order.id])).rows[0];
    expect(row).toEqual({ total: 8000, amount: 8000, customer_ref: `c:${m.code}` });
  });

  it('kuponla ve müşteri türüyle birlikte kullanılınca bütün koşullar aranır', async () => {
    const type = (await a.api.post('/pos/customer-types').send({ businessId: a.businessId, name: 'Vip' }).expect(201)).body.id;
    await a.api.post(PROMOS).send({ ...body(), name: 'Vip kuponu', applyMode: 'COUPON', couponCode: 'VIPMEHMET', effectValue: 3000, customerTypeIds: [type], memberIds: [mehmet] }).expect(201);
    const coupon = async (customer: string) => (await a.kit.cmd(a.t, await open(customer), { type: 'APPLY_PROMOTION', couponCode: 'VIPMEHMET' })).ticket;
    const plain = await coupon(MEHMET);
    expect(plain.total).toBe(10000);
    expect(JSON.stringify(plain.promotions)).toContain('Bu müşteri türünde geçerli değil.');
    await a.post('/customer', { ...a.customer, name: 'Mehmet Deneme', phone: MEHMET });
    const [card] = (await a.post('/customers', { query: MEHMET })).body;
    await a.t.put(`${a.root}/customers/${card.id}`).send({ typeId: type }).expect(200);
    expect((await coupon(MEHMET)).total).toBe(7000);
    expect((await coupon(AYSE)).total).toBe(8000);
  });

  it('kesintide yapılan işlemde kişiye özel indirim uygulanmaz; başkasının adisyonunda adı yazmaz', async () => {
    const off = { offline: true, clientAt: new Date().toISOString() };
    const add = async (customer: string) => (await a.kit.cmd(a.t, await open(customer), { type: 'ADD_ITEM', menuItemId: a.item, quantity: 1, ...off })).ticket;
    const mine = await add(AYSE);
    expect(mine.total).toBe(20000);
    expect(JSON.stringify(mine.promotions)).toContain('Bağlantı yokken uygulanmaz');
    expect(JSON.stringify((await add(MEHMET)).promotions)).not.toContain('Ayşe Hanım');
  });

  it('başka işletmenin üyesi yazılamaz ve görülemez; silinen üyenin kampanyası kimseye açılmaz', async () => {
    const foreign = await member(b, 'Yabancı Üye', AYSE);
    await a.api.post(PROMOS).send({ ...body(), name: 'Sızma', memberIds: [foreign] }).expect(400);
    await a.api.get(`${PROMOS}/members/${foreign}`).expect(404);
    const staff = await a.kit.invite('Personel', [{ branchId: a.branchId }], 'Özel Personel');
    await as(app, staff.token, a.accountId).get(`${PROMOS}/members/${ayse}`).expect(403);
    await a.api.delete(`/loyalty/members/${ayse}`).expect((x) => { if (x.status >= 300) throw new Error(`silme ${x.status} ${x.text}`); });
    for (const c of [undefined, AYSE, MEHMET]) expect((await open(c)).total).toBe(10000);
    await a.api.get(`${PROMOS}/members/${ayse}`).expect(404);
    const { businessId: _b, ...edit } = body();
    await a.api.put(`${PROMOS}/${promo}`).send({ ...edit, effectValue: 1500 }).expect(200);
  });

  it('silinen üyenin açık adisyonunda indirimi durur; numaranın yeni sahibinin hakkı ve indirimi görünmez', async () => {
    const PHONE = '05321110009';
    const personal = (id: string, name: string, effectValue: number) => a.api.post(PROMOS).send({ ...body(), name, effectValue, memberIds: [id] }).expect(201);
    const old = await member(a, 'Zeynep Deneme', PHONE);
    await personal(old, 'Zeynep indirimi', 5000);
    let t = await open(PHONE);
    expect(t.total).toBe(5000);
    await a.api.delete(`/loyalty/members/${old}`).expect((x) => { if (x.status >= 300) throw new Error(`silme ${x.status} ${x.text}`); });
    await personal(await member(a, 'Yeni Sahip', PHONE), 'Yeni sahip indirimi', 9000);
    t = (await a.kit.cmd(a.t, t, { type: 'ADD_ITEM', menuItemId: a.item, quantity: 1 })).ticket;
    expect(t.total).toBe(10000);
    expect(JSON.stringify(t.promotions)).not.toContain('Yeni sahip');
    expect((await a.t.get('/pos/terminal/promotions').query({ ticketId: t.id }).expect(200)).body.customerRights).toEqual([]);
    expect((await open(PHONE)).total).toBe(1000);
  });

  it('kampanyasız adisyonun müşterisi silinince numaranın yeni sahibine açık indirimler gelmez', async () => {
    const PHONE = '05321110010';
    const old = await member(a, 'Eski Sahip', PHONE);
    let t = await open(PHONE);
    expect(t.total).toBe(10000);
    await a.api.delete(`/loyalty/members/${old}`).expect((x) => { if (x.status >= 300) throw new Error(`silme ${x.status} ${x.text}`); });
    const heir = await member(a, 'Numaranın Sahibi', PHONE);
    await a.api.post(PROMOS).send({ ...body(), name: 'Sahibin indirimi', effectValue: 9000, memberIds: [heir] }).expect(201);
    const { memberIds: _m, customerLimit: _c, customerLimitDays: _d, ...open_ } = body();
    const everyone = (await a.api.post(PROMOS).send({ ...open_, name: 'Kayıtlı müşteri', effectValue: 1000, requireCustomer: true }).expect(201)).body.id;
    t = (await a.kit.cmd(a.t, t, { type: 'ADD_ITEM', menuItemId: a.item, quantity: 1 })).ticket;
    expect(t.total).toBe(20000);
    expect(JSON.stringify(t.promotions)).not.toContain('Sahibin indirimi');
    const { businessId: _b, ...edit } = { ...open_, name: 'Kayıtlı müşteri', requireCustomer: true };
    await a.api.put(`${PROMOS}/${everyone}`).send({ ...edit, active: false }).expect(200);
  });
});
