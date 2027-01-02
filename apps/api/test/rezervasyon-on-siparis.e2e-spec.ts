/**
 * Misafir rezervasyonunda yemeğini önceden seçer (docs/sozlesme/rezervasyon-on-siparis.md):
 * menü rezervasyon saatindeki hâliyle gelir, seçilenler oturtulunca adisyona gönderilmemiş düşer.
 */
import { ConflictException, INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import request from 'supertest';

import { defaults } from '../src/pos/delivery/settings';
import { PosTicketsService } from '../src/pos/tickets.service';
import { createTestApp, testEnv } from './helpers';
import { deliveryKit, type DeliveryKit } from './pos-delivery-kit';

jest.setTimeout(180_000);

const later = (days: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date(Date.now() + days * 86_400_000));

describe('rezervasyonda ön sipariş', () => {
  let app: INestApplication;
  let db: Client;
  let k: DeliveryKit;
  let token: string;
  let table: string;
  let kunefe: string;
  let version = 0;
  const web = () => request(app.getHttpServer());
  const panel = () => '/pos/reservations/' + k.branchId;
  const page = async (extra: object = {}) => {
    const r = (await k.api.put(panel() + '/page').send({ enabled: true, stepMinutes: 60, noticeMinutes: 0, daysAhead: 30, maxParty: 4, durationMinutes: 60, lastMinutes: 60, preorder: true, ...extra, version }).expect(200)).body;
    version = r.version;
    return r;
  };
  let phone = 1;
  const ask = async () => (await web().post('/public/rezervasyon/' + token).send({ clientRequestId: randomUUID(), day: later(1), time: '19:00', partySize: 2, name: 'Ece Misafir', phone: '0532 700 00 ' + String(phone++).padStart(2, '0') }).expect(201)).body;
  const own = (ref: string) => '/public/rezervasyon/istek/' + ref;
  const pick = async (ref: string, lines: object[], status = 200) => (await web().post(own(ref) + '/on-siparis').send({ lines }).expect(status)).body;
  const row = async (ref: string) => {
    const all = (await k.api.get(panel()).query({ day: later(1) }).expect(200)).body;
    return [...all.items, ...all.requests].find((x: { guestUrl: string }) => x.guestUrl?.endsWith(ref));
  };
  const seat = async (ref: string, extra: object = {}) => {
    let r = await row(ref);
    if (r.status === 'PENDING') r = (await k.api.post(`${panel()}/${r.id}/confirm`).send({ clientRequestId: randomUUID(), version: r.version, tableIds: [table] }).expect(200)).body;
    // Rezervasyon günü gelmiş olsun: bir günden uzun kalan oturtulmaz, sonuç testin saatine bağlı olmasın.
    await db.query(`UPDATE pos_reservations SET starts_at = now() - interval '5 minutes', ends_at = now() + interval '1 hour' WHERE id = $1`, [r.id]);
    const body = { clientRequestId: randomUUID(), version: r.version, tableIds: [table], ...extra };
    const send = async () => (await k.t.post(`/pos/terminal/reservations/${r.id}/seat`).send(body).expect(200)).body;
    return { first: await send(), again: await send() };
  };
  const ticket = async (id: string) => (await k.t.get('/pos/tickets/' + id).expect(200)).body;
  const cancel = async (id: string) => db.query(`UPDATE pos_tickets SET status='CANCELLED' WHERE id=$1`, [id]);

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    k = await deliveryKit(app, 'Önceden Lokantası');
    await k.api.put('/modules/RESERVATION').send({ enabled: true }).expect(200);
    table = await k.table();
    kunefe = (await k.api.post('/pos/menu/items').send({ businessId: k.businessId, name: 'Künefe', price: 20000, taxRateBp: 1000 }).expect(201)).body.id;
    await k.api.put(`/branches/${k.branchId}/working-hours`).send({ days: Array.from({ length: 7 }, (_, weekday) => ({ weekday, closed: false, openMinute: 600, closeMinute: 1380 })) }).expect(200);
    token = (await page()).url.split('/').pop();
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('menü yayında değilken ya da ayar kapalıyken misafire sorulmaz', async () => {
    const r = await ask();
    expect(r).not.toHaveProperty('preorder');
    await web().get(own(r.ref) + '/menu').expect(403);
    await k.save('/menu', { ...defaults.qr, published: true, orders: false });
    expect((await web().get(own(r.ref)).expect(200)).body.preorder).toEqual([]);
    await page({ preorder: false });
    expect((await web().get(own(r.ref)).expect(200)).body).not.toHaveProperty('preorder');
    await pick(r.ref, [{ menuItemId: k.item, quantity: 1 }], 403);
    await page();
    // Alanı bilmeyen eski ekranın kaydı ayarı kapatmaz.
    await page({ preorder: undefined });
    expect((await k.api.get(panel() + '/page').expect(200)).body).toMatchObject({ preorder: true, preorderReady: true });
  });

  it('seçilenler personele görünür, oturunca adisyona gönderilmemiş düşer ve bir kez yazılır', async () => {
    const r = await ask();
    const menu = (await web().get(own(r.ref) + '/menu').expect(200)).body;
    expect(menu.lines).toEqual([]);
    expect(menu.menu.items.map((i: { name: string }) => i.name).sort()).toEqual(['Künefe', 'Örnek ürün']);
    expect(menu.menu.style).toMatchObject({ orders: true, calls: false, gps: false });
    const lines = [{ menuItemId: k.item, quantity: 2, note: 'Az pişmiş' }, { menuItemId: kunefe, quantity: 1 }];
    expect((await web().post(own(r.ref) + '/on-siparis/hesap').send({ lines }).expect(200)).body.total).toBe(40000);
    await pick(r.ref, [{ menuItemId: randomUUID(), quantity: 1 }], 400);
    const saved = await pick(r.ref, lines);
    expect(saved.preorder).toEqual([{ name: 'Örnek ürün', quantity: 2, note: 'Az pişmiş' }, { name: 'Künefe', quantity: 1 }]);
    expect((await web().get(own(r.ref) + '/menu').expect(200)).body.lines).toMatchObject(lines);
    expect((await row(r.ref)).preorder).toEqual({ items: saved.preorder });

    const { first, again } = await seat(r.ref);
    expect(again.ticket.id).toBe(first.ticket.id);
    expect(first.preorder).toEqual({ items: saved.preorder, missing: [] });
    const t = await ticket(first.ticket.id);
    expect(t.total).toBe(40000);
    expect(t.channel).not.toBe('QR_ORDER');
    expect(t.lines.map((l: any) => [l.name, l.quantity, l.note, l.sentAt])).toEqual([['Örnek ürün', 2, 'Az pişmiş', null], ['Künefe', 1, null, null]]);
    expect((await web().get(own(r.ref)).expect(200)).body).not.toHaveProperty('preorder');
    await pick(r.ref, [], 409);
    await cancel(first.ticket.id);
  });

  it('oturduğunda satışta olmayan ürün eklenmez, adı söylenir; gerisi eklenir', async () => {
    const r = await ask();
    await pick(r.ref, [{ menuItemId: k.item, quantity: 1 }, { menuItemId: kunefe, quantity: 1 }]);
    await k.api.patch('/pos/menu/items/' + kunefe).send({ active: false }).expect(200);
    const { first, again } = await seat(r.ref);
    expect(first.preorder.missing).toEqual(['Künefe']);
    expect(again.preorder.missing).toEqual(['Künefe']);
    expect((await ticket(first.ticket.id)).lines.map((l: any) => l.name)).toEqual(['Örnek ürün']);
    await cancel(first.ticket.id);
    await k.api.patch('/pos/menu/items/' + kunefe).send({ active: true }).expect(200);
  });

  it('günlük sınırı aşan ürün yalnız kendisi düşer', async () => {
    const r = await ask();
    await pick(r.ref, [{ menuItemId: k.item, quantity: 2 }, { menuItemId: kunefe, quantity: 1 }, { menuItemId: kunefe, quantity: 1, note: 'Kaymaklı' }]);
    await k.t.put('/pos/daily-limits/' + kunefe).send({ limits: Array(7).fill(1) }).expect(200);
    const { first } = await seat(r.ref);
    expect(first.preorder.missing).toEqual(['Künefe']);
    expect((await ticket(first.ticket.id)).lines.map((l: any) => [l.name, l.quantity])).toEqual([['Örnek ürün', 2], ['Künefe', 1]]);
    await cancel(first.ticket.id);
    await k.t.put('/pos/daily-limits/' + kunefe).send({ limits: Array(7).fill(0) }).expect(200);
  });

  it('erken oturan misafirin, rezervasyon saatinde satılan ürünü de eklenir', async () => {
    const r = await ask();
    await pick(r.ref, [{ menuItemId: k.item, quantity: 1 }, { menuItemId: kunefe, quantity: 1 }]);
    const { id } = await row(r.ref);
    // Künefe iki saat sonra başlar; rezervasyon üç saat sonraya, oturma şimdiye denk gelir.
    const hhmm = (h: number) => new Date(Date.now() + h * 3_600_000).toLocaleTimeString('en-GB', { timeZone: 'Europe/Istanbul', hour: '2-digit', minute: '2-digit' });
    await k.save('/menu', { ...defaults.qr, published: true, orders: false, products: [{ itemId: kunefe, hidden: false, rank: 0, description: '', allergens: '', from: hhmm(2), to: hhmm(4) }] });
    const confirmed = (await k.api.post(`${panel()}/${id}/confirm`).send({ clientRequestId: randomUUID(), version: (await row(r.ref)).version, tableIds: [table] }).expect(200)).body;
    await db.query(`UPDATE pos_reservations SET starts_at = now() + interval '3 hours', ends_at = now() + interval '4 hours' WHERE id = $1`, [id]);
    const first = (await k.t.post(`/pos/terminal/reservations/${id}/seat`).send({ clientRequestId: randomUUID(), version: confirmed.version, tableIds: [table] }).expect(200)).body;
    expect(first.preorder.missing).toEqual([]);
    expect((await ticket(first.ticket.id)).lines.map((l: any) => l.name)).toEqual(['Örnek ürün', 'Künefe']);
    await cancel(first.ticket.id);
    await k.save('/menu', { ...defaults.qr, published: true, orders: false });
  });

  it('kasanın başka kuralı siparişi geri çevirirse misafir yine oturur, ürünler eksik yazılır', async () => {
    const r = await ask();
    await pick(r.ref, [{ menuItemId: k.item, quantity: 1 }]);
    const tickets = app.get(PosTicketsService);
    const spy = jest.spyOn(tickets, 'orderLines').mockRejectedValue(new ConflictException('Kural'));
    const { first } = await seat(r.ref);
    spy.mockRestore();
    expect(first).toMatchObject({ status: 'SEATED', preorder: { missing: ['Örnek ürün'] } });
    expect((await ticket(first.ticket.id)).lines).toEqual([]);
    await cancel(first.ticket.id);
  });

  it('bugün tükenen ürün yarınki rezervasyon için seçilir; saatli ürün rezervasyon saatine göre açılır', async () => {
    const r = await ask();
    await db.query(`INSERT INTO pos_stock_outs (id, account_id, branch_id, menu_item_id, name, set_by_name) VALUES (gen_random_uuid(), $1, $2, $3, 'Künefe', 'Deneme')`, [k.accountId, k.branchId, kunefe]);
    const hours = (from: string, to: string) => k.save('/menu', { ...defaults.qr, published: true, orders: false, products: [{ itemId: kunefe, hidden: false, rank: 0, description: '', allergens: '', from, to }] });
    await hours('18:00', '20:00');
    expect((await web().get(own(r.ref) + '/menu').expect(200)).body.menu.items.find((i: any) => i.id === kunefe)).not.toHaveProperty('availableAt');
    await pick(r.ref, [{ menuItemId: kunefe, quantity: 1 }]);
    await hours('09:00', '11:00');
    expect((await web().get(own(r.ref) + '/menu').expect(200)).body.menu.items.find((i: any) => i.id === kunefe)).toHaveProperty('availableAt');
    await pick(r.ref, [{ menuItemId: kunefe, quantity: 1 }], 400);
    // Vazgeçen misafir listeyi boşaltır.
    expect((await pick(r.ref, [])).preorder).toEqual([]);
    const pirzola = (await k.api.post('/pos/menu/items').send({ businessId: k.businessId, name: 'Pirzola', price: 90000, taxRateBp: 1000, saleUnit: 'KG' }).expect(201)).body.id;
    expect((await pick(r.ref, [{ menuItemId: pirzola, quantity: 0.5 }])).preorder).toEqual([{ name: 'Pirzola', quantity: 0.5, kg: true }]);
    await pick(r.ref, []);
    expect((await row(r.ref)).preorder).toBeNull();
  });

  it('kapıda sıra bekleyen misafir de seçer; başka hesabın bağlantısı açılmaz', async () => {
    const w = (await k.api.post(panel()).send({ clientRequestId: randomUUID(), name: 'Sıradaki', partySize: 2, status: 'WAITING' }).expect(201)).body;
    const ref = w.guestUrl.split('/').pop();
    await k.save('/menu', { ...defaults.qr, published: true, orders: false });
    expect((await pick(ref, [{ menuItemId: k.item, quantity: 1 }])).preorder).toHaveLength(1);
    await web().get(own(ref.slice(0, -3) + 'abc') + '/menu').expect(403);
  });

  it('misafir kartı silinince seçtikleri de silinir', async () => {
    const r = await ask();
    await pick(r.ref, [{ menuItemId: k.item, quantity: 1, note: 'Ece için az tuzlu' }]);
    const { id, version: v } = await row(r.ref);
    await k.api.post(`${panel()}/${id}/reject`).send({ clientRequestId: randomUUID(), version: v, reason: 'Dolu' }).expect(200);
    const stored = async () => (await db.query(`SELECT preorder, customer_id FROM pos_reservations WHERE id = $1`, [id])).rows[0];
    const { customer_id: guest, preorder } = await stored();
    expect(preorder).not.toBeNull();
    await k.api.delete(`${panel()}/guests/${guest}`).expect(200);
    expect((await stored()).preorder).toBeNull();
  });

  it('telefonla alınan rezervasyonda da misafir yemeğini bağlantısından önceden seçer', async () => {
    const r = (await k.api.post(panel()).send({ clientRequestId: randomUUID(), name: 'Telefonla', phone: '0532 700 99 01', partySize: 2, day: later(3), time: '19:00' }).expect(201)).body;
    const ref = decodeURIComponent(r.guestUrl.split('/').pop());
    expect((await web().get(own(ref)).expect(200)).body.preorder).toEqual([]);
    expect((await pick(ref, [{ menuItemId: kunefe, quantity: 2 }])).preorder).toEqual([expect.objectContaining({ name: 'Künefe', quantity: 2 })]);
  });
});
