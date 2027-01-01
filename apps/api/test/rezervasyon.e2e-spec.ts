/**
 * Rezervasyon, bekleme listesi ve misafir kartı uçtan uca (docs/sozlesme/rezervasyon.md). Gerçek PostgreSQL ile:
 * çakışma yarışı, başka hesap ve şube, izinsiz kullanıcı, oturtma ve adisyon bağı, tekrar istek, gece yarısı.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(180_000);

const TZ = 'Europe/Istanbul';
const MIN = 60_000;
/** Şu andan `minutes` sonrası, şubenin duvar saatiyle. */
const local = (at: Date) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(at).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
};
const later = (minutes: number) => local(new Date(Date.now() + minutes * MIN));
const farDay = (days: number) => later(days * 1440).day;

describe('rezervasyon', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let db: Client;
  let lead: Person;
  let manager: Person;
  let waiter: Person;
  let device: string;
  let device2: string;
  let cash: string;
  let item: string;
  const T: Record<string, string> = {};
  const s: Record<string, string> = {};
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login, cmd } = kit;
  const L = () => terminal(device, s.lead);
  const L2 = () => terminal(device2, s.lead2);
  const M = () => terminal(device, s.manager);
  const W = () => terminal(device, s.waiter);
  type Client_ = ReturnType<typeof terminal>;
  const R = '/pos/terminal/reservations';
  const panel = () => '/pos/reservations/' + A.branchId;

  const body = (extra: object = {}) => ({ clientRequestId: randomUUID(), name: 'Deniz Misafir', partySize: 4, day: farDay(10), time: '19:30', ...extra });
  const create = async (extra: object = {}, status = 201, t: Client_ = L()) => (await t.post(R).send(body(extra)).expect(status)).body;
  const act = async (r: { id: string; version: number }, action: string, extra: object = {}, status = 200, t: Client_ = L()) =>
    (await t.post(`${R}/${r.id}/${action}`).send({ clientRequestId: randomUUID(), version: r.version, ...extra }).expect(status)).body;
  const update = async (r: { id: string; version: number }, extra: object, status = 200, t: Client_ = L()) =>
    (await t.put(`${R}/${r.id}`).send({ clientRequestId: randomUUID(), version: r.version, ...extra }).expect(status)).body;
  const get = async (id: string, t: Client_ = L()) => (await t.get(`${R}/${id}`).expect(200)).body;
  const ticketOf = async (id: string) => (await L().get('/pos/tickets/' + id).expect(200)).body;
  /** Oturtan kişinin düzenleme kirası bırakılır; adisyonu başkası sürdürür. */
  const release = async (id: string) => (await L().post(`/pos/tickets/${id}/unlock`).expect(200)).body.ticket;
  const onFloor = async (name: string, t: Client_ = L()) => (await t.get('/pos/floor').expect(200)).body.areas.flatMap((a: any) => a.tables).find((x: any) => x.id === T[name]);
  /** Saati geçmiş kayıt: uçlar geçmişe kayıt açmaz, satır geriye alınır. */
  const shift = (id: string, days: number) => db.query(`UPDATE pos_reservations SET starts_at = starts_at - $2 * interval '1 day', ends_at = ends_at - $2 * interval '1 day' WHERE id = $1`, [id, days]);
  /** Gelmeyen misafir: rezervasyonu az önce başlamış, "gelmedi" denmiş. */
  async function missed(phone: string, extra: object = {}) {
    const r = await create({ ...later(-5), phone, ...extra });
    return act(r, 'no-show');
  }

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Rezervasyonlu Lokanta');
    B = await signup(app, 'Komşu Lokanta');
    for (const x of [A, B]) await api(x, x).put('/modules/POS').send({ enabled: true }).expect(200);
    await api(A).put('/modules/LOYALTY').send({ enabled: true }).expect(200);
    waiter = await invite('Personel', [{ branchId: A.branchId }], 'Ali Garson');
    lead = await invite('Vardiya Sorumlusu', [{ branchId: A.branchId }], 'Selin Sorumlu');
    manager = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Mine Müdür');
    for (const [p, pin] of [[waiter, '1357'], [lead, '9753'], [manager, '8642']] as const) await api(A).put(`/pos/staff/${p.membershipId}/pin`).send({ pin }).expect(200);
    item = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Çay', price: 2_000, taxRateBp: 1000 }).expect(201)).body.id;
    const area = (await api(A).post('/pos/areas').send({ branchId: A.branchId, name: 'Salon' }).expect(201)).body;
    const tables = Array.from({ length: 40 }, (_, i) => ({ name: `M${i + 1}`, shape: 'RECT', x: i % 10, y: Math.floor(i / 10), w: 1, h: 1, rotation: 0, seats: 4 }));
    const saved = (await api(A).put(`/pos/areas/${area.id}/layout`).send({ layoutVersion: 1, tables, fixtures: [] }).expect(200)).body;
    for (const t of saved.tables) T[t.name] = t.id;
    device = (await pairedTerminal(A, A.branchId, 'Salon 1')).deviceToken;
    device2 = (await pairedTerminal(A, A.branchId, 'Salon 2')).deviceToken;
    s.manager = await login(device, manager.membershipId, '8642');
    s.lead = await login(device, lead.membershipId, '9753');
    s.lead2 = await login(device2, lead.membershipId, '9753');
    s.waiter = await login(device, waiter.membershipId, '1357');
    cash = (await api(A).get('/pos/payment-methods').query({ businessId: A.businessId }).expect(200)).body.methods.find((m: any) => m.kind === 'CASH').id;
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('satış ekranı oturtmayı yalnız rezervasyon ve satış yetkisi olana açar', async () => {
    const can = async (t: Client_) => (await t.get('/pos/terminal/settings').expect(200)).body.can.reservation;
    expect([await can(L()), await can(M()), await can(W())]).toEqual([true, true, false]);
  });

  describe('masa çakışması', () => {
    it('aynı masa kesişen saatte ikinci kez verilmez; bitişik saat ve başka masa verilir', async () => {
      const first = await create({ tableIds: [T.M1, T.M2] });
      expect(first).toMatchObject({ status: 'CONFIRMED', time: '19:30', durationMinutes: 120, tables: [{ name: 'M1' }, { name: 'M2' }], ticket: null });
      const clash = await create({ tableIds: [T.M2], time: '21:00' }, 409);
      expect(clash).toMatchObject({ code: 'RESERVATION_CONFLICT', conflicts: [{ reservationId: first.id, tableId: T.M2, tableName: 'M2' }] });
      await create({ tableIds: [T.M1], time: '17:30' });
      await create({ tableIds: [T.M2], time: '21:30' });
      await create({ tableIds: [T.M3] });
    });

    it('aynı anda gelen istekler: masayı yalnız biri alır', async () => {
      for (let round = 0; round < 4; round++) {
        const day = farDay(20 + round);
        const res = await Promise.all([0, 1, 2, 3].map((i) => (i % 2 ? L() : L2()).post(R).send(body({ day, time: `19:${i}0`, tableIds: i % 2 ? [T.M4, T.M5] : [T.M5, T.M4] }))));
        expect(res.map((r) => r.status).sort()).toEqual([201, 409, 409, 409]);
      }
      const { rows } = await db.query(`SELECT count(*)::int AS n FROM pos_reservation_tables rt JOIN pos_reservations r ON r.id = rt.reservation_id WHERE rt.table_id = $1 AND r.status = 'CONFIRMED'`, [T.M4]);
      expect(rows[0].n).toBe(4);
    });

    it('güncelleme de çakışmaya bakar: saat, süre ve masa', async () => {
      const day = farDay(30);
      await create({ day, tableIds: [T.M6] });
      const r = await create({ day, time: '17:00', tableIds: [T.M6] });
      for (const change of [{ time: '18:00' }, { durationMinutes: 180 }]) expect((await update(r, change, 409)).code).toBe('RESERVATION_CONFLICT');
      expect(await update(r, { time: '18:00', tableIds: [T.M7] })).toMatchObject({ time: '18:00', tables: [{ name: 'M7' }], version: 2 });
    });

    it('iptal, gelmedi ve onay bekleyen istek masa tutmaz; geri açılırken yeniden bakılır', async () => {
      const day = farDay(31);
      const r = await create({ day, tableIds: [T.M8] });
      const closed = await act(r, 'cancel', { reason: 'Misafir aradı' });
      expect(closed).toMatchObject({ status: 'CANCELLED', closeReason: 'Misafir aradı' });
      await create({ day, status: 'PENDING', tableIds: [T.M8] });
      await create({ day, tableIds: [T.M8] });
      expect((await act(closed, 'confirm', {}, 409)).code).toBe('RESERVATION_CONFLICT');
      expect(await act(closed, 'confirm', { tableIds: [T.M9] })).toMatchObject({ status: 'CONFIRMED', closeReason: null, tables: [{ name: 'M9' }] });
    });

    it('kaldırılmış ya da olmayan masa kabul edilmez', async () => {
      expect((await create({ tableIds: [randomUUID()] }, 400)).code).toBe('POS_TABLE_NOT_FOUND');
    });
  });

  describe('istek ve bekleme listesi', () => {
    it('istek onaylanır ya da reddedilir; onaylanan istek masayı alır', async () => {
      const day = farDay(40);
      const a = await create({ day, status: 'PENDING', tableIds: [T.M1] });
      const b = await create({ day, status: 'PENDING', tableIds: [T.M1] });
      const list = (await L().get(R).expect(200)).body;
      expect(list.requests.map((x: any) => x.id)).toEqual(expect.arrayContaining([a.id, b.id]));
      expect(await act(a, 'confirm')).toMatchObject({ status: 'CONFIRMED' });
      expect((await act(b, 'confirm', {}, 409)).code).toBe('RESERVATION_CONFLICT');
      expect(await act(b, 'reject', { reason: 'Yer yok' })).toMatchObject({ status: 'REJECTED' });
      expect((await act({ id: a.id, version: 2 }, 'reject', {}, 409)).code).toBe('RESERVATION_STATE');
    });

    it('beklemedeki misafir saat vermeden yazılır, bugünün listesinde görünür ve masaya oturur', async () => {
      const w = await create({ day: undefined, time: undefined, status: 'WAITING', partySize: 3 });
      expect(w).toMatchObject({ status: 'WAITING', tables: [] });
      expect((await L().get(R).expect(200)).body.items.map((x: any) => x.id)).toContain(w.id);
      expect((await act(w, 'seat', {}, 400)).code).toBe('RESERVATION_TABLE_REQUIRED');
      const seated = await act(w, 'seat', { tableIds: [T.M10] });
      expect(seated).toMatchObject({ status: 'SEATED', tables: [{ name: 'M10' }] });
      expect(await ticketOf(seated.ticket.id)).toMatchObject({ tableId: T.M10, guestCount: 3, customerName: 'Deniz Misafir' });
    });

    it('gün ve saat bekleme dışında zorunludur; geçmişe kayıt açılmaz', async () => {
      expect((await create({ day: undefined }, 400)).code).toBe('RESERVATION_TIME_REQUIRED');
      expect((await create({ ...later(-300) }, 400)).code).toBe('RESERVATION_PAST');
      expect((await create({ day: '2027-02-31' }, 400)).code).toBe('RESERVATION_TIME_INVALID');
    });
  });

  describe('oturtma ve adisyon bağı', () => {
    it('masanın adisyonu açılır; misafir, kişi sayısı ve telefon adisyona geçer', async () => {
      const r = await create({ ...later(5), phone: '05321110001', tableIds: [T.M11, T.M12] });
      const seated = await act(r, 'seat');
      expect(seated).toMatchObject({ status: 'SEATED', tables: [{ name: 'M11' }, { name: 'M12' }], ticket: { status: 'OPEN' } });
      const t = await ticketOf(seated.ticket.id);
      expect(t).toMatchObject({ tableId: T.M11, guestCount: 4, customerName: 'Deniz Misafir', customerLabel: '0532 *** ** 01' });
      const events = (await db.query('SELECT payload::text AS p FROM pos_ticket_events WHERE ticket_id = $1', [t.id])).rows.map((x) => x.p).join();
      expect(events).toContain(r.id);
      expect(events).not.toContain('Deniz');
      // İkinci masa da tutulur.
      expect((await create({ ...later(30), tableIds: [T.M12] }, 409)).code).toBe('RESERVATION_CONFLICT');
    });

    it('masada açık adisyon varsa sorulur; seçilen adisyona bağlanır', async () => {
      const open = (await L().post('/pos/tickets').send({ clientOpId: randomUUID(), tableId: T.M13 }).expect(200)).body.ticket;
      const r = await create({ ...later(5), tableIds: [T.M13] });
      const busy = await act(r, 'seat', {}, 409);
      expect(busy).toMatchObject({ code: 'TABLE_OCCUPIED', tickets: [{ id: open.id }] });
      expect((await get(r.id)).tableBusy).toBe(true);
      const seated = await act(r, 'seat', { ticketId: open.id });
      expect(seated.ticket.id).toBe(open.id);
      expect(await ticketOf(open.id)).toMatchObject({ customerName: 'Deniz Misafir', guestCount: 4, version: open.version + 1 });
    });

    it('başkasının düzenlediği adisyona bağlanmaz', async () => {
      const open = (await M().post('/pos/tickets').send({ clientOpId: randomUUID(), tableId: T.M14 }).expect(200)).body.ticket;
      const r = await create({ ...later(5), tableIds: [T.M14] });
      expect((await act(r, 'seat', { ticketId: open.id }, 409)).code).toBe('TICKET_LOCKED');
      expect((await get(r.id)).status).toBe('CONFIRMED');
    });

    it('başkasının adisyonunu göremeyen kişi misafiri ona oturtamaz; dolu masa uyarısında ayrıntı gelmez', async () => {
      const open = (await M().post('/pos/tickets').send({ clientOpId: randomUUID(), tableId: T.M30 }).expect(200)).body.ticket;
      await cmd(M(), open, { type: 'ADD_ITEM', menuItemId: item, quantity: 1 });
      await M().post(`/pos/tickets/${open.id}/unlock`).expect(200);
      const url = `/members/${lead.membershipId}/permission-overrides/POS_VIEW_ALL_TICKETS`;
      await api(A).put(url).send({ effect: 'REVOKE', note: 'Yalnız kendi masaları' }).expect(200);
      const r = await create({ ...later(5), tableIds: [T.M30] });
      expect((await act(r, 'seat', {}, 409)).tickets).toEqual([{ id: open.id, number: open.number, hidden: true }]);
      expect((await act(r, 'seat', { ticketId: open.id }, 403)).code).toBe('POS_TICKET_NOT_YOURS');
      expect((await M().get('/pos/tickets/' + open.id).expect(200)).body).toMatchObject({ customerName: null });
      await api(A).delete(url).expect(200);
    });

    it('masa taşınınca rezervasyon yeni masayı tutar, eski masalar boşalır', async () => {
      const seated = await act(await create({ ...later(5), tableIds: [T.M15, T.M16] }), 'seat');
      const t = await ticketOf(seated.ticket.id);
      await cmd(L(), t, { type: 'MOVE_TABLE', tableId: T.M17 });
      expect(await get(seated.id)).toMatchObject({ status: 'SEATED', tables: [{ id: T.M17, name: 'M17' }] });
      expect((await create({ ...later(20), tableIds: [T.M17] }, 409)).code).toBe('RESERVATION_CONFLICT');
      await create({ ...later(20), tableIds: [T.M15, T.M16] });
    });

    it('birleştirilince birleştiği adisyonu izler, geri alınınca kendi adisyonuna döner', async () => {
      const a = await act(await create({ ...later(5), tableIds: [T.M18] }), 'seat');
      const b = await act(await create({ ...later(5), tableIds: [T.M19] }), 'seat');
      const src = await ticketOf(a.ticket.id);
      const add = await cmd(L(), src, { type: 'ADD_ITEM', menuItemId: item, quantity: 1 });
      await cmd(L(), add.ticket, { type: 'MERGE', targetTicketId: b.ticket.id });
      expect(await get(a.id)).toMatchObject({ status: 'SEATED', ticket: { id: b.ticket.id }, tables: [{ name: 'M19' }] });
      await create({ ...later(20), tableIds: [T.M18] });
      await cmd(L(), await ticketOf(b.ticket.id), { type: 'UNDO_MERGE', targetTicketId: src.id });
      expect(await get(a.id)).toMatchObject({ status: 'SEATED', ticket: { id: src.id }, tables: [{ name: 'M18' }] });
    });

    it('adisyon iptal edilince masa boşalır, ziyaret sayılmaz ve misafir yeniden oturtulur', async () => {
      const phone = '05321110002';
      const seated = await act(await create({ ...later(5), phone, tableIds: [T.M20] }), 'seat');
      expect(seated.guest.visits).toBe(1);
      await cmd(M(), await release(seated.ticket.id), { type: 'CANCEL_TICKET', reason: 'Müşteri ayrıldı' });
      const after = await get(seated.id);
      expect(after).toMatchObject({ status: 'TICKET_CANCELLED', guest: { visits: 0 } });
      await create({ ...later(20), tableIds: [T.M20] });
      const again = await act(after, 'seat', { tableIds: [T.M21] });
      expect(again).toMatchObject({ status: 'SEATED', tables: [{ name: 'M21' }], guest: { visits: 1 } });
      expect(again.ticket.id).not.toBe(seated.ticket.id);
    });

    it('ödenen adisyonun rezervasyonu tamamlanır ve masa boşalır', async () => {
      const seated = await act(await create({ ...later(5), tableIds: [T.M22] }), 'seat');
      const add = await cmd(M(), await release(seated.ticket.id), { type: 'ADD_ITEM', menuItemId: item, quantity: 1 });
      await cmd(M(), add.ticket, { type: 'PAY', paymentMethodId: cash });
      expect(await get(seated.id)).toMatchObject({ status: 'COMPLETED', ticket: { status: 'PAID' }, tables: [{ name: 'M22' }] });
      await create({ ...later(20), tableIds: [T.M22] });
    });

    it('geç gelen misafirin süresi sıradaki rezervasyona kadar kısalır; süre elle verilirse çakışır', async () => {
      const r = await create({ ...later(-60), tableIds: [T.M23] });
      const next = await create({ ...later(60), tableIds: [T.M23] });
      expect((await act(r, 'seat', { durationMinutes: 120 }, 409)).code).toBe('RESERVATION_CONFLICT');
      expect(await act(r, 'seat')).toMatchObject({ status: 'SEATED', endsAt: next.startsAt });
    });

    it('ikinci masada oturan varsa da sorulur', async () => {
      const open = (await L().post('/pos/tickets').send({ clientOpId: randomUUID(), tableId: T.M35 }).expect(200)).body.ticket;
      const r = await create({ ...later(5), tableIds: [T.M34, T.M35] });
      expect(await act(r, 'seat', {}, 409)).toMatchObject({ code: 'TABLE_OCCUPIED', tickets: [{ id: open.id, tableId: T.M35 }] });
      expect(await act(r, 'seat', { newTicket: true })).toMatchObject({ status: 'SEATED', tables: [{ name: 'M34' }, { name: 'M35' }] });
    });

    it('aynı anda iki rezervasyon ortak masaya oturtulmaz', async () => {
      // Adisyonları ayrı masalarda açılır; ortak masayı yalnız rezervasyonun kendi kilidi korur.
      for (const [x, y] of [['M24', 'M36'], ['M37', 'M38'], ['M39', 'M40']]) {
        const [a, b] = [await create({ ...later(5) }), await create({ ...later(5) })];
        const seat = (t: Client_, r: any, tableIds: string[]) => t.post(`${R}/${r.id}/seat`).send({ clientRequestId: randomUUID(), version: r.version, tableIds, newTicket: true });
        const res = await Promise.all([seat(L(), a, [T[x], T[y]]), seat(L2(), b, [T[y], T[x]])]);
        expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
        expect(res.find((r) => r.status === 409)!.body.code).toBe('RESERVATION_CONFLICT');
        expect((await db.query(`SELECT count(*)::int AS n FROM pos_tickets WHERE table_id = ANY($1::uuid[]) AND status = 'OPEN'`, [[T[x], T[y]]])).rows[0].n).toBe(1);
      }
    });
  });

  describe('tekrar istek ve sürüm', () => {
    it('aynı istek kimliği ikinci kayıt açmaz; aynı anda iki kez gelse de', async () => {
      const b = body({ day: farDay(50), tableIds: [T.M25] });
      const [x, y] = await Promise.all([L().post(R).send(b), L2().post(R).send(b)]);
      expect([x.status, y.status]).toEqual([201, 201]);
      expect(x.body.id).toBe(y.body.id);
      expect((await db.query('SELECT count(*)::int AS n FROM pos_reservations WHERE request_id = $1', [b.clientRequestId])).rows[0].n).toBe(1);
    });

    it('oturtmanın tekrarı ikinci adisyon açmaz', async () => {
      const r = await create({ ...later(5), tableIds: [T.M26] });
      const clientRequestId = randomUUID();
      const one = await act(r, 'seat', { clientRequestId });
      const two = await act(r, 'seat', { clientRequestId });
      expect(two).toMatchObject({ id: r.id, version: one.version, ticket: { id: one.ticket.id } });
      expect((await db.query('SELECT count(*)::int AS n FROM pos_tickets WHERE table_id = $1', [T.M26])).rows[0].n).toBe(1);
    });

    it('eski sürümle yapılan değişiklik reddedilir', async () => {
      const r = await create({ day: farDay(51) });
      await update(r, { note: 'Pencere kenarı' });
      expect(await update(r, { partySize: 6 }, 409)).toMatchObject({ code: 'RESERVATION_VERSION_CONFLICT', version: 2 });
    });
  });

  describe('başka hesap, şube ve yetki', () => {
    it('başka hesabın rezervasyonu, masası ve şubesi görünmez', async () => {
      const r = await create({ day: farDay(52) });
      const area = (await api(B, B).post('/pos/areas').send({ branchId: B.branchId, name: 'Salon' }).expect(201)).body;
      const theirs = (await api(B, B).put(`/pos/areas/${area.id}/layout`).send({ layoutVersion: 1, tables: [{ name: 'K1', shape: 'RECT', x: 0, y: 0, w: 1, h: 1, rotation: 0, seats: 4 }], fixtures: [] }).expect(200)).body.tables[0].id;
      expect((await create({ tableIds: [theirs] }, 400)).code).toBe('POS_TABLE_NOT_FOUND');
      await api(B, B).get(panel()).expect(404);
      await api(B, B).get(`/pos/reservations/${B.branchId}/${r.id}`).expect(404);
      await api(B, B).post(`/pos/reservations/${B.branchId}/${r.id}/cancel`).send({ clientRequestId: randomUUID(), version: 1 }).expect(404);
    });

    it('aynı hesabın başka şubesi: kayıt ve misafir şubeye aittir, müdür yalnız kendi şubesini görür', async () => {
      const other = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'İkinci Şube' }).expect(201)).body.id as string;
      const r = await create({ day: farDay(53), phone: '05321110003' });
      await api(A).get(`/pos/reservations/${other}/${r.id}`).expect(404);
      await api(A).get(`/pos/reservations/${other}/guests/${r.guest.id}`).expect(404);
      expect((await api(A).post(`/pos/reservations/${other}`).send(body({ tableIds: [T.M1] })).expect(400)).body.code).toBe('POS_TABLE_NOT_FOUND');
      expect((await api(manager).get(`/pos/reservations/${other}`).expect(403)).body.code).toBe('RESERVATION_NOT_ALLOWED');
      await api(manager).get(panel()).expect(200);
    });

    it('rezervasyon izni olmayan personel uçlara giremez; masa planında yalnız ad, kişi ve saati görür', async () => {
      const r = await create({ ...later(40), phone: '05321110004', note: 'Gizli not', tableIds: [T.M27] });
      expect((await W().get(R).expect(403)).body.code).toBe('RESERVATION_NOT_ALLOWED');
      await W().post(R).send(body()).expect(403);
      await W().post(`${R}/guests/lookup`).send({ phone: '05321110004' }).expect(403);
      await api(waiter).get(panel()).expect(403);
      const { reservation } = await onFloor('M27', W());
      expect(reservation).toEqual({ id: r.id, name: 'Deniz Misafir', partySize: 4, startsAt: r.startsAt, minutesUntil: expect.any(Number), late: false });
    });
  });

  it('göç, var olan rol ve kişilere hazır rollerdeki dağılımı aynı kapsamla yazar; tekrarı bir şey değiştirmez', async () => {
    const KEYS = `('POS_RESERVATION', 'POS_GUEST_HISTORY')`;
    const granted = async () => (await db.query(`SELECT r.name, p.permission, p.scope FROM role_permissions p JOIN roles r ON r.id = p.role_id WHERE p.account_id = $1 AND p.permission IN ${KEYS} ORDER BY 1, 2`, [B.accountId])).rows;
    const before = await granted();
    expect(before.filter((x) => x.name === 'Vardiya Sorumlusu')).toEqual([{ name: 'Vardiya Sorumlusu', permission: 'POS_RESERVATION', scope: 'BRANCH' }]);
    await db.query(`DELETE FROM role_permissions WHERE account_id = $1 AND permission IN ${KEYS}`, [B.accountId]);
    await db.query(`INSERT INTO member_permission_overrides (id, account_id, membership_id, permission, effect, scope, created_at, updated_at) VALUES (gen_random_uuid(), $1, $2, 'POS_MANAGE', 'REVOKE', NULL, now(), now())`, [A.accountId, waiter.membershipId]);
    const sql = readFileSync(join(__dirname, '../prisma/migrations/20270301257100_rezervasyon_izinleri/migration.sql'), 'utf8');
    for (let i = 0; i < 2; i++) await db.query('BEGIN;' + sql + 'COMMIT;');
    expect(await granted()).toEqual(before);
    expect((await db.query(`SELECT permission, effect FROM member_permission_overrides WHERE membership_id = $1 AND permission IN ${KEYS}`, [waiter.membershipId])).rows).toEqual([{ permission: 'POS_GUEST_HISTORY', effect: 'REVOKE' }]);
    expect((await db.query(`SELECT bool_and(relforcerowsecurity) AS ok FROM pg_class WHERE relname IN ('role_permissions', 'member_permission_overrides')`)).rows[0].ok).toBe(true);
  });

  describe('misafir kartı', () => {
    const phone = '05321112233';

    it('telefonla tanınır; var olan müşteri kartı kullanılır, ikinci kart açılmaz ve adı değişmez', async () => {
      const r = await create({ day: farDay(60), phone, name: 'Ece Yılmaz' });
      const again = await create({ day: farDay(61), phone: '+90 532 111 22 33', name: 'Ece Hanım' });
      expect(again.guest).toMatchObject({ id: r.guest.id, name: 'Ece Yılmaz', phone: expect.stringContaining('5321112233') });
      expect(again.name).toBe('Ece Hanım');
      const customer = (await api(A).post(`/pos/delivery/${A.branchId}/customers`).send({ query: phone }).expect(201)).body;
      expect(customer.map((c: any) => c.id)).toEqual([r.guest.id]);
      expect((await L().post(`${R}/guests/lookup`).send({ phone }).expect(200)).body.guest.id).toBe(r.guest.id);
      expect((await L().post(`${R}/guests/lookup`).send({ phone: '05329999999' }).expect(200)).body).toEqual({ guest: null });
    });

    it('aynı yeni telefon aynı anda iki rezervasyonla gelirse tek kart açılır', async () => {
      const res = await Promise.all([1, 2, 3].map((i) => (i % 2 ? L() : L2()).post(R).send(body({ day: farDay(62), phone: '05321114455' }))));
      expect(res.map((x) => x.status)).toEqual([201, 201, 201]);
      expect(new Set(res.map((x) => x.body.guest.id)).size).toBe(1);
    });

    it('gelme ve gelmeme sayısı; saati gelmeden "gelmedi" denmez, geri açılınca sayı düşer', async () => {
      const p = '05321115566';
      const early = await create({ day: farDay(63), phone: p });
      expect((await act(early, 'no-show', {}, 409)).code).toBe('RESERVATION_NOT_DUE');
      const gone = await missed(p);
      await act(await create({ ...later(5), phone: p, tableIds: [T.M28] }), 'seat');
      const card = (await M().get(`${R}/guests/${gone.guest.id}`).expect(200)).body;
      expect(card.guest).toMatchObject({ visits: 1, noShows: 1, cancelled: 0, blocked: false, block: null });
      expect(card.reservations.map((x: any) => x.status).sort()).toEqual(['CONFIRMED', 'NO_SHOW', 'SEATED']);
      await act(gone, 'confirm');
      expect((await M().get(`${R}/guests/${gone.guest.id}`).expect(200)).body.guest.noShows).toBe(0);
    });

    it('izinsiz kullanıcıya gelmeme ve engel hiçbir yanıtta sızmaz', async () => {
      const p = '05321116677', clean = '05321117788';
      const gone = await missed(p, { note: 'n' });
      const cancelled = await act(await create({ ...later(-5), phone: clean }), 'cancel');
      await M().put(`${R}/guests/${gone.guest.id}`).send({ block: 'Kavga çıkardı' }).expect(200);
      await shift(gone.id, 2);
      await shift(cancelled.id, 2);
      const day = local(new Date(Date.now() - 2 * 1440 * MIN - 5 * MIN)).day;

      // Yanıt: engelli misafir ile temiz misafirin alanları aynıdır; geçmiş gün iptal ile gelmeme ayırt edilmez.
      const seen = async (phone_: string) => (await L().post(`${R}/guests/lookup`).send({ phone: phone_ }).expect(200)).body.guest;
      const [x, y] = [await seen(p), await seen(clean)];
      expect(Object.keys(x)).toEqual(Object.keys(y));
      expect({ ...x, id: 0, phone: 0 }).toEqual({ ...y, id: 0, phone: 0 });
      const past = (await L().get(`${R}?day=${day}`).expect(200)).body.items.filter((i: any) => [gone.id, cancelled.id].includes(i.id));
      expect(past).toHaveLength(2);
      for (const i of past) expect(i).toMatchObject({ status: 'CLOSED', closedAt: null, closedByName: null, closeReason: null });
      const card = (await L().get(`${R}/guests/${gone.guest.id}`).expect(200)).body;
      expect(Object.keys(card)).toEqual(['guest']);
      expect(JSON.stringify([x, past, card])).not.toMatch(/block|noShow|NO_SHOW|Kavga|cancelled/i);

      // Hata: engelleme isteği misafirin durumundan bağımsız reddedilir; engelli misafire kayıt fark ettirmeden açılır.
      for (const g of [gone.guest.id, cancelled.guest.id]) for (const block of ['x', null]) expect((await L().put(`${R}/guests/${g}`).send({ block }).expect(403)).body.code).toBe('GUEST_BLOCK_NOT_ALLOWED');
      const a = await create({ day: farDay(64), phone: p });
      const b = await create({ day: farDay(64), phone: clean });
      expect(Object.keys(a).sort()).toEqual(Object.keys(b).sort());
      expect(a.status).toBe('CONFIRMED');

      // İzinli kullanıcı görür ve uyarılır.
      expect((await create({ day: farDay(64), phone: p }, 409, M())).code).toBe('RESERVATION_GUEST_BLOCKED');
      await create({ day: farDay(64), phone: p, acceptBlocked: true }, 201, M());
      expect((await get(a.id, M())).guest).toMatchObject({ blocked: true, noShows: 1, block: { note: 'Kavga çıkardı', byName: 'Mine Müdür' } });

      // Veritabanı ve işlem kaydı: engel notu şifreli, kayıtta telefon, ad ve neden yok; iptal ile gelmeme aynı adla.
      expect((await db.query('SELECT block_cipher FROM pos_customers WHERE id = $1', [gone.guest.id])).rows[0].block_cipher).not.toContain('Kavga');
      const logs = (await db.query(`SELECT action, entity_id, meta::text AS meta FROM audit_logs WHERE account_id = $1 AND (action LIKE 'pos.reservation%' OR action LIKE 'pos.guest%') ORDER BY created_at`, [A.accountId])).rows;
      expect(logs.map((l) => l.meta).join()).not.toMatch(/Kavga|532111|Deniz|NO_SHOW|CANCELLED|block/);
      const closing = [gone.id, cancelled.id].map((id) => logs.filter((l) => l.entity_id === id).map((l) => [l.action, l.meta]).pop());
      expect(closing[0]).toEqual(closing[1]);
      expect(closing[0]![0]).toBe('pos.reservation_closed');
      expect(logs.some((l) => l.action === 'pos.guest_card_updated')).toBe(true);
      expect((await db.query(`SELECT count(*)::int AS n FROM notifications WHERE account_id = $1 AND (title || ' ' || coalesce(body, '')) ~* 'rezervasyon|engel|Kavga'`, [A.accountId])).rows[0].n).toBe(0);
    });

    it('KVKK silme: açık işi olan silinmez; silinince kart gider, rezervasyon adsız kalır', async () => {
      const p = '05321118899';
      const r = await create({ day: farDay(65), phone: p, name: 'Silinecek Kişi', note: 'Fıstık alerjisi' });
      const guest = `${panel()}/guests/${r.guest.id}`;
      await api(lead).delete(guest).expect(403);
      expect((await api(A).delete(guest).expect(409)).body.code).toBe('GUEST_BUSY');
      const seated = await act(await create({ ...later(5), phone: p, name: 'Silinecek Kişi', tableIds: [T.M29] }), 'seat');
      await act(r, 'cancel', { reason: 'Silinecek Kişi aradı' });
      expect((await api(A).delete(guest).expect(409)).body.code).toBe('GUEST_BUSY');
      const add = await cmd(M(), await release(seated.ticket.id), { type: 'ADD_ITEM', menuItemId: item, quantity: 1 });
      await cmd(M(), add.ticket, { type: 'PAY', paymentMethodId: cash });
      expect((await api(A).delete(guest).expect(200)).body).toEqual({ id: r.guest.id, erased: true });
      expect(await get(r.id)).toMatchObject({ name: 'Silinmiş misafir', note: null, closeReason: null, guest: null, partySize: 4 });
      const left = await db.query(`SELECT (SELECT count(*) FROM pos_customers WHERE id = $1)::int AS cards, (SELECT count(*) FROM pos_tickets WHERE id = $2 AND (customer_name IS NOT NULL OR customer_ref IS NOT NULL OR customer_label IS NOT NULL))::int AS tickets,
        (SELECT count(*) FROM sales WHERE external_id = $2::text AND customer_ref IS NOT NULL)::int AS sales`, [r.guest.id, seated.ticket.id]);
      expect(left.rows[0]).toEqual({ cards: 0, tickets: 0, sales: 0 });
      expect((await L().post(`${R}/guests/lookup`).send({ phone: p }).expect(200)).body.guest).toBeNull();
    });

    it('üye silinince aynı telefonun rezervasyon adı, misafir ve engel notu da silinir', async () => {
      const p = '05321119900';
      const member = (await api(A).post('/loyalty/members').send({ businessId: A.businessId, name: 'Üye Kişi', phone: p, consent: true }).expect(201)).body;
      const r = await create({ day: farDay(66), phone: p, name: 'Üye Kişi', note: 'Doğum günü' });
      expect(r.guest.member).toMatchObject({ id: member.id });
      await M().put(`${R}/guests/${r.guest.id}`).send({ note: 'Sessiz masa', block: 'Neden' }).expect(200);
      await api(A).delete(`/loyalty/members/${member.id}`).expect(200);
      expect(await get(r.id)).toMatchObject({ name: 'Silinmiş misafir', note: null, guest: null });
      expect((await db.query('SELECT guest_note, block_cipher, blocked_at, blocked_by_name FROM pos_customers WHERE id = $1', [r.guest.id])).rows[0]).toEqual({ guest_note: null, block_cipher: null, blocked_at: null, blocked_by_name: null });
    });
  });

  describe('gün, plan ve öneri', () => {
    it('gece yarısını aşan rezervasyon: ertesi günün saatiyle çakışır, iş gününe göre listelenir', async () => {
      await db.query('UPDATE branches SET day_cutoff_hour = 4 WHERE id = $1', [A.branchId]);
      const [day, next] = [farDay(70), farDay(71)];
      const r = await create({ day, time: '23:30', tableIds: [T.M30] });
      expect(r.durationMinutes).toBe(120);
      expect((await create({ day: next, time: '01:00', tableIds: [T.M30] }, 409)).code).toBe('RESERVATION_CONFLICT');
      const late = await create({ day: next, time: '01:30', tableIds: [T.M30] });
      const ids = async (d: string) => (await L().get(`${R}?day=${d}`).expect(200)).body.items.map((x: any) => x.id);
      expect(await ids(day)).toEqual([r.id, late.id]);
      expect(await ids(next)).toEqual([]);
    });

    it('kasa planında yaklaşan ve geciken rezervasyon görünür, uzaktaki görünmez', async () => {
      await create({ ...later(-20), tableIds: [T.M31] });
      await create({ ...later(300), tableIds: [T.M32] });
      expect((await onFloor('M31')).reservation).toMatchObject({ late: true, partySize: 4 });
      expect((await onFloor('M32')).reservation).toBeNull();
    });

    it('öneri: kişi sayısına yeten boş masa; ayrılmış ve şu an dolu masa önerilmez', async () => {
      const at = { day: farDay(80), time: '20:00' };
      const ask = async (extra: object) => (await L().post(`${R}/suggest`).send({ ...at, partySize: 4, ...extra }).expect(200)).body;
      const one = await ask({});
      expect(one.suggested).toHaveLength(1);
      const r = await create({ ...at, tableIds: one.suggested });
      const two = await ask({ partySize: 7 });
      expect(two.suggested).toHaveLength(2);
      expect(two.suggested).not.toContain(one.suggested[0]);
      expect(two.tables.find((t: any) => t.id === one.suggested[0])).toMatchObject({ free: false });
      expect((await ask({ exceptId: r.id })).suggested).toEqual(one.suggested);
      await L().post('/pos/tickets').send({ clientOpId: randomUUID(), tableId: T.M33 }).expect(200);
      const now = await ask({ ...later(1) });
      expect(now.tables.find((t: any) => t.id === T.M33)).toMatchObject({ occupied: true });
      expect(now.suggested).not.toContain(T.M33);
    });

    it('bekleme planı: boş masa sıradakine, dolan masa son haftaların oturma süresiyle; yalnız bugün gelir', async () => {
      // M32 hep boştur; yarış testinin masalarında (M24, M36-M40) hangi tarafın adisyonu kaldığı belli olmaz.
      const { ticket } = (await L().post('/pos/tickets').send({ clientOpId: randomUUID(), tableId: T.M32 }).expect(200)).body;
      const own = api(B, B), desk = '/pos/reservations/' + B.branchId;
      await own.put('/modules/RESERVATION').send({ enabled: true });
      const plan = async (query = '') => (await own.get(desk + query).expect(200)).body.waiting;
      // Masası olmayan şubede plan yoktur; önceki testlerin masaları kaldırılır.
      await db.query('UPDATE pos_tables SET archived_at = now() WHERE branch_id = $1', [B.branchId]);
      expect(await plan()).toBeNull();
      const area = (await own.post('/pos/areas').send({ branchId: B.branchId, name: 'Bahçe' }).expect(201)).body;
      const saved = (await own.put(`/pos/areas/${area.id}/layout`).send({ layoutVersion: 1, fixtures: [], tables: [{ name: 'B1', shape: 'RECT', x: 0, y: 0, w: 1, h: 1, rotation: 0, seats: 2 }, { name: 'B2', shape: 'RECT', x: 5, y: 0, w: 1, h: 1, rotation: 0, seats: 4 }] }).expect(200)).body;
      const [b1, b2] = ['B1', 'B2'].map((n) => saved.tables.find((t: any) => t.name === n).id);
      const add = (values: string, params: unknown[] = []) => db.query(`INSERT INTO pos_tickets SELECT (jsonb_populate_record(t, jsonb_build_object('id', gen_random_uuid(), 'account_id', $2::text, 'business_id', $3::text, 'branch_id', $4::text, 'table_id', $5::text, 'client_op_id', gen_random_uuid()) || ${values})).* FROM pos_tickets t, generate_series(1, ${params.length ? 1 : 30}) n WHERE t.id = $1`, [ticket.id, B.accountId, B.businessId, B.branchId, b2, ...params]);
      // 30 kapanmış adisyon, 51 ile 80 dakika arası; biri hâlâ açık, 60 dakikadır oturuyor.
      await add(`jsonb_build_object('number', 1000 + n, 'status', 'PAID', 'opened_at', now() - interval '3 days' - (50 + n) * interval '1 minute', 'closed_at', now() - interval '3 days')`);
      await add(`jsonb_build_object('number', 2000, 'opened_at', now() - $6 * interval '1 minute')`, [60]);
      const wait = async (partySize: number) => (await own.post(desk).send({ clientRequestId: randomUUID(), name: 'Sıradaki', partySize, status: 'WAITING' }).expect(201)).body.id;
      const [four, two, late] = [await wait(4), await wait(2), await wait(2)];
      expect(await plan()).toEqual({
        usualMinutes: 65, walkIns: [2, 4, 6].map((partySize) => ({ partySize, minutes: null })),
        parties: [{ id: four, minutes: 10, tables: [] }, { id: two, minutes: 0, tables: [{ id: b1, name: 'B1' }] }, { id: late, minutes: 65, tables: [] }],
      });
      // Aynı masada sonradan açılan hesap süreyi baştan başlatmaz.
      await add(`jsonb_build_object('number', 2001, 'opened_at', now() - $6 * interval '1 minute')`, [5]);
      expect((await plan()).parties[0].minutes).toBe(10);
      // Ödenmiş ama temizlenmemiş masa boş değildir.
      await db.query('UPDATE pos_tables SET dirty_at = now() WHERE id = $1', [b1]);
      expect((await plan()).parties[1]).toEqual({ id: two, minutes: 5, tables: [] });
      expect((await own.post(desk + '/suggest').send({ partySize: 2, exceptId: two }).expect(200)).body).toMatchObject({ suggested: [b1], tables: [{ name: 'B1', dirty: true, occupied: false }, { name: 'B2', dirty: false, occupied: true }] });
      // Uzak saatte masa çoktan temizlenmiş olur.
      const evening = (await own.post(desk + '/suggest').send({ partySize: 2, exceptId: two, day: farDay(3), time: '19:00' }).expect(200)).body.tables;
      expect(evening.find((t: { name: string }) => t.name === 'B1').dirty).toBe(false);
      await db.query('UPDATE pos_tables SET dirty_at = NULL WHERE id = $1', [b1]);
      expect(await plan('?day=' + farDay(3))).toBeNull();
      // Öneri masa ayırmaz: başkası o masaya yazılabilir.
      await own.post(desk).send({ clientRequestId: randomUUID(), name: 'Telefon', partySize: 2, ...later(20), tableIds: [b1] }).expect(201);
      expect((await plan()).parties[1]).toEqual({ id: two, minutes: null, tables: [] });
      // Birleşik oturmada hesabı olmayan masa da doludur; ayrılan süre dolsa da.
      const big = (await own.post(desk).send({ clientRequestId: randomUUID(), name: 'Kalabalık', partySize: 6, ...later(5) }).expect(201)).body;
      const account = (await db.query('SELECT id FROM pos_tickets WHERE table_id = $1 AND number = 2000', [b2])).rows[0].id;
      await db.query("DELETE FROM pos_reservation_tables WHERE table_id = $1", [b1]);
      await db.query("INSERT INTO pos_reservation_tables (account_id, reservation_id, table_id, sort_order) SELECT $1, $2, x.id, x.n - 1 FROM unnest($3::uuid[]) WITH ORDINALITY x(id, n)", [B.accountId, big.id, [b2, b1]]);
      for (const ends of [60, -5]) {
        await db.query("UPDATE pos_reservations SET status = 'SEATED', ticket_id = $2, starts_at = now() - interval '60 minutes', seated_at = now() - interval '60 minutes', ends_at = now() + $3 * interval '1 minute' WHERE id = $1", [big.id, account, ends]);
        expect((await plan()).parties[1]).toEqual({ id: two, minutes: 10, tables: [] });
      }
      expect((await own.post(desk + '/suggest').send({ partySize: 2, exceptId: two }).expect(200)).body).toMatchObject({ suggested: [], tables: [{ name: 'B1', occupied: true }, { name: 'B2', occupied: true }] });
    });

    it('sonuçlar: gelen ve gelmeyen, kişi başı tutar, aranacak misafir; geçmiş izni ister, tutar satış izniyle gelir', async () => {
      const own = await signup(app, 'Sonuç Lokantası');
      await api(own, own).put('/modules/POS').send({ enabled: true }).expect(200);
      const desk = `/pos/reservations/${own.branchId}`;
      const add = async (phone: string, extra: object = {}) => (await api(own, own).post(desk).send(body({ phone, ...extra })).expect(201)).body;
      const gone = await add('05321230001', later(-5));
      await api(own, own).post(`${desk}/${gone.id}/no-show`).send({ clientRequestId: randomUUID(), version: gone.version }).expect(200);
      const [came, undone, extra] = [await add('05321230002', later(-5)), await add('05321230003', later(-5)), await add('05321230004', later(-5))];
      // Masaya oturmuş ve kapanmış adisyonlar satırla yazılır: 4 kişi ₺800, ₺200'ü iade; biri iptal; biri kişi sayısı yazılmamış.
      const area = (await api(own, own).post('/pos/areas').send({ branchId: own.branchId, name: 'Salon' }).expect(201)).body;
      const table = (await api(own, own).put(`/pos/areas/${area.id}/layout`).send({ layoutVersion: 1, fixtures: [], tables: [{ name: 'S1', shape: 'RECT', x: 0, y: 0, w: 1, h: 1, rotation: 0, seats: 4 }] }).expect(200)).body.tables[0].id;
      const put = async (no: number, status: string, total: number, refunded: number, guests: number | null) => (await db.query(`INSERT INTO pos_tickets (id, account_id, business_id, branch_id, number, business_date, status, total, refunded_total, guest_count, table_id, opened_at, updated_at, opened_by_name)
        VALUES (gen_random_uuid(), $1, $2, $3, $4, now()::date, $5::"PosTicketStatus", $6, $7, $8, $9, (now() AT TIME ZONE 'UTC') - interval '1 minute', now(), 'Deneme') RETURNING id`, [own.accountId, own.businessId, own.branchId, no, status, total, refunded, guests, table])).rows[0].id;
      const sit = (id: string, ticket: string) => db.query(`UPDATE pos_reservations SET status = 'SEATED', seated_at = starts_at, ticket_id = $2 WHERE id = $1`, [id, ticket]);
      await sit(came.id, await put(901, 'PAID', 80_000, 20_000, 4));
      await sit(undone.id, await put(902, 'CANCELLED', 0, 0, 4));
      await sit(extra.id, await put(903, 'PAID', 50_000, 0, null));
      await put(904, 'PAID', 30_000, 0, 3);
      const next = await add('05321230001', { day: farDay(2) });
      await add('05321230002', { day: farDay(2) });
      await add('05321230001', { day: farDay(20) });

      expect((await api(own, own).get(desk).expect(200)).body.results).toBe(true);
      const r = (await api(own, own).get(desk + '/results').expect(200)).body;
      expect(r).toMatchObject({ days: 90, came: 2, guests: 8, noShow: 1, lostGuests: 4, cancelled: 0, unmarked: 0, worst: [], queue: null, callCount: 1, spend: { amount: 60_000, guests: 4, otherAmount: 30_000, otherGuests: 3 } });
      expect(r.calls).toEqual([expect.objectContaining({ id: next.id, guestId: gone.guest.id, phone: '905321230001', noShows: 1, visits: 0 })]);

      expect((await api(lead).get(panel() + '/results').expect(403)).body.code).toBe('GUEST_HISTORY_NOT_ALLOWED');
      expect((await api(lead).get(panel()).expect(200)).body).not.toHaveProperty('results');
      await api(B, B).get(desk + '/results').expect(404);
    });

    it('panelden de aynı uçlar çalışır; oturtma panelde yoktur', async () => {
      const r = (await api(manager).post(panel()).send(body({ day: farDay(81) })).expect(201)).body;
      expect(r.createdByName).toBe('Mine Müdür');
      const u = (await api(manager).put(`${panel()}/${r.id}`).send({ clientRequestId: randomUUID(), version: 1, partySize: 6 }).expect(200)).body;
      expect(u).toMatchObject({ partySize: 6, updatedByName: 'Mine Müdür' });
      await api(manager).post(`${panel()}/${r.id}/seat`).send({ clientRequestId: randomUUID(), version: 2 }).expect(404);
      expect((await api(manager).post(`${panel()}/${r.id}/cancel`).send({ clientRequestId: randomUUID(), version: 2 }).expect(200)).body.status).toBe('CANCELLED');
    });
  });
});
