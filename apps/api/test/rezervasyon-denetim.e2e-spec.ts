/**
 * Rezervasyon denetiminin bulguları: silinen misafirin adı hiçbir adisyonda kalmaz, masa arşivi yaklaşan
 * rezervasyonu söyler, ürün taşıma masa taşımayla kilitlenmez. Gerçek PostgreSQL ile.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';
import { raceKit } from './yaris-kit';

jest.setTimeout(240_000);

const local = (at: Date) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Istanbul', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(at).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
};
const later = (minutes: number) => local(new Date(Date.now() + minutes * 60_000));

describe('rezervasyon denetimi', () => {
  let app: INestApplication;
  let A: SignedUp;
  let db: Client;
  let holder: Client;
  let manager: Person;
  let device: string;
  let device2: string;
  let pin: string;
  let session: string;
  let session2: string;
  let cash: string;
  let item: string;
  let areaId: string;
  const T: Record<string, string> = {};
  const { api, invite, pairedTerminal, terminal, login, cmd } = posKit(() => app, () => A);
  const { race, row } = raceKit(() => db, () => holder);
  const M = () => terminal(device, session);
  const M2 = () => terminal(device2, session2);
  const R = '/pos/terminal/reservations';
  const panel = () => '/pos/reservations/' + A.branchId;
  let next = 0;
  /** Her sınamaya kendi masası. */
  const table = () => T[`M${++next}`];

  const body = (extra: object = {}) => ({ clientRequestId: randomUUID(), name: 'Deniz Misafir', partySize: 4, ...later(5), ...extra });
  const create = async (extra: object = {}, status = 201) => (await M().post(R).send(body(extra)).expect(status)).body;
  const act = async (r: { id: string; version: number }, action: string, extra: object = {}, status = 200) =>
    (await M().post(`${R}/${r.id}/${action}`).send({ clientRequestId: randomUUID(), version: r.version, ...extra }).expect(status)).body;
  const update = async (r: { id: string; version: number }, extra: object, status = 200) =>
    (await M().put(`${R}/${r.id}`).send({ clientRequestId: randomUUID(), version: r.version, ...extra }).expect(status)).body;
  const get = async (id: string) => (await M().get(`${R}/${id}`).expect(200)).body;
  const ticketOf = async (id: string) => (await M().get('/pos/tickets/' + id).expect(200)).body;
  const open = async (tableId: string, extra: object = {}) => (await M().post('/pos/tickets').send({ clientOpId: randomUUID(), tableId, ...extra }).expect(200)).body.ticket;
  const add = async (t: { id: string; version: number }, quantity = 1) => (await cmd(M(), t, { type: 'ADD_ITEM', menuItemId: item, quantity })).ticket;
  const pay = async (id: string) => cmd(M(), await add(await ticketOf(id)), { type: 'PAY', paymentMethodId: cash });
  const cancelTicket = async (id: string) => cmd(M(), await ticketOf(id), { type: 'CANCEL_TICKET', reason: 'Müşteri ayrıldı' });
  const erase = (id: string, status = 200) => api(A).delete(`${panel()}/guests/${id}`).expect(status);
  /** Adisyonlarda kalan kişisel bilgi. */
  const left = async (...ids: string[]) => (await db.query(`SELECT customer_name AS name, customer_label AS label FROM pos_tickets WHERE id = ANY($1::uuid[]) AND (customer_name IS NOT NULL OR customer_label IS NOT NULL)`, [ids])).rows;
  /** Yanıt kısa sürede geldiyse kendisi, kilit bekliyorsa 'bekliyor'. */
  const soon = <V>(running: Promise<V>) => Promise.race([running, new Promise<'bekliyor'>((r) => setTimeout(() => r('bekliyor'), 1500))]);
  const newMember = async (phone: string, name = 'Ayşe Uzun') => (await api(A).post('/loyalty/members').send({ businessId: A.businessId, name, phone, consent: true }).expect(201)).body;

  beforeAll(async () => {
    app = await createTestApp();
    [db, holder] = [new Client({ connectionString: testEnv().ownerUrl }), new Client({ connectionString: testEnv().ownerUrl })];
    await Promise.all([db.connect(), holder.connect()]);
    A = await signup(app, 'Denetimli Lokanta');
    for (const m of ['POS', 'LOYALTY']) await api(A).put('/modules/' + m).send({ enabled: true }).expect(200);
    manager = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Mine Müdür');
    pin = '8642';
    await api(A).put(`/pos/staff/${manager.membershipId}/pin`).send({ pin }).expect(200);
    item = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Çay', price: 2_000, taxRateBp: 1000 }).expect(201)).body.id;
    areaId = (await api(A).post('/pos/areas').send({ branchId: A.branchId, name: 'Salon', gridRows: 16 }).expect(201)).body.id;
    const tables = Array.from({ length: 160 }, (_, i) => ({ name: `M${i + 1}`, shape: 'RECT', x: i % 10, y: Math.floor(i / 10), w: 1, h: 1, rotation: 0, seats: 4 }));
    for (const t of (await api(A).put(`/pos/areas/${areaId}/layout`).send({ layoutVersion: 1, tables, fixtures: [] }).expect(200)).body.tables) T[t.name] = t.id;
    device = (await pairedTerminal(A, A.branchId, 'Salon 1')).deviceToken;
    device2 = (await pairedTerminal(A, A.branchId, 'Salon 2')).deviceToken;
    session = await login(device, manager.membershipId, pin);
    session2 = await login(device2, manager.membershipId, pin);
    cash = (await api(A).get('/pos/payment-methods').query({ businessId: A.businessId }).expect(200)).body.methods.find((m: any) => m.kind === 'CASH').id;
  });
  afterAll(async () => {
    await db?.end();
    await holder?.end();
    await app?.close();
  });

  describe('silinen misafirin adı adisyonda kalmaz', () => {
    it('oturtulup adisyonu ve rezervasyonu iptal edilen misafir', async () => {
      const seated = await act(await create({ phone: '05331110001', tableIds: [table()] }), 'seat');
      await cancelTicket(seated.ticket.id);
      await act(await get(seated.id), 'cancel');
      await erase(seated.guest.id);
      expect(await left(seated.ticket.id)).toEqual([]);
    });

    it('yeniden oturtulan misafirin eski adisyonu; müşterisi başkası olan adisyona bağlanmış olsa da', async () => {
      const other = await cmd(M(), await open(table()), { type: 'SET_CUSTOMER', customer: '05339990000' });
      const first = await act(await create({ phone: '05331110002', tableIds: [other.ticket.tableId] }), 'seat', { ticketId: other.ticket.id });
      expect((await ticketOf(other.ticket.id)).customerName).toBe('Deniz Misafir');
      await cancelTicket(first.ticket.id);
      const second = await act(await get(first.id), 'seat', { tableIds: [table()] });
      await pay(second.ticket.id);
      await erase(first.guest.id);
      expect((await left(first.ticket.id, second.ticket.id)).map((x) => x.name).filter(Boolean)).toEqual([]);
    });

    it('rezervasyonsuz adisyonda aynı telefon; açık adisyonu olan silinmez', async () => {
      const phone = '05331110003';
      const r = await create({ phone, day: later(1440 * 5).day });
      await act(r, 'cancel');
      const t = (await cmd(M(), await open(table(), { customerName: 'Deniz Misafir' }), { type: 'SET_CUSTOMER', customer: phone })).ticket;
      expect((await erase(r.guest.id, 409)).body.code).toBe('GUEST_BUSY');
      await pay(t.id);
      await erase(r.guest.id);
      expect(await left(t.id)).toEqual([]);
    });

    it('aynı telefonla üye varken de ad silinir; üyenin adisyon bağı kalır', async () => {
      const phone = '05331110004';
      await newMember(phone);
      const seated = await act(await create({ phone, tableIds: [table()] }), 'seat');
      await pay(seated.ticket.id);
      await erase(seated.guest.id);
      expect(await left(seated.ticket.id)).toEqual([]);
      expect((await db.query('SELECT customer_ref FROM pos_tickets WHERE id = $1', [seated.ticket.id])).rows[0].customer_ref).toMatch(/^p:/);
    });

    it('üye silinince: rezervasyonlu, bağı kopmuş ve yalnız üye kartı okutulmuş adisyonlar', async () => {
      const phone = '05331110005';
      const member = await newMember(phone);
      const seated = await act(await create({ phone, tableIds: [table()] }), 'seat');
      await cancelTicket(seated.ticket.id);
      const again = await act(await get(seated.id), 'seat', { tableIds: [table()] });
      await pay(again.ticket.id);
      const walkIn = (await cmd(M(), await open(table(), { customerName: 'Ayşe Uzun' }), { type: 'SET_CUSTOMER', customer: member.code })).ticket;
      expect(walkIn.customerLabel).toContain('Ayşe U.');
      const stranger = (await cmd(M(), await open(table(), { customerName: 'Başka Kişi' }), { type: 'SET_CUSTOMER', customer: '05338880000' })).ticket;
      await api(A).delete('/loyalty/members/' + member.id).expect(200);
      expect(await left(seated.ticket.id, again.ticket.id, walkIn.id)).toEqual([]);
      expect(await left(stranger.id)).toHaveLength(1);
      const refs = (await db.query('SELECT id FROM pos_tickets WHERE id = ANY($1::uuid[]) AND customer_ref IS NOT NULL', [[again.ticket.id, walkIn.id, stranger.id]])).rows;
      expect(refs.map((x) => x.id).sort()).toEqual([walkIn.id, stranger.id].sort());
    });
  });

  it('büyük harfli kimlikler aynı kaydı bulur ve aynı masa kilidini alır', async () => {
    const [x, y] = [table(), table()];
    const up = (s: string) => s.toUpperCase();
    const b = body({ tableIds: [up(x), y], phone: '05331110006', clientRequestId: up(randomUUID()) });
    const [one, two] = await Promise.all([M().post(R).send(b), M2().post(R).send(b)]);
    expect([one.status, two.status]).toEqual([201, 201]);
    expect(one.body.id).toBe(two.body.id);
    await create({ tableIds: [x.toLowerCase(), up(x)] }, 400);
    const guest = `${R}/guests/${up(one.body.guest.id)}`;
    expect((await M().put(guest).send({ block: 'Neden' }).expect(200)).body.guest).toMatchObject({ id: one.body.guest.id, block: { note: 'Neden' } });
    expect((await M().get(`${R}/guests/${one.body.guest.id}`).expect(200)).body.guest.block.note).toBe('Neden');
    // Açma ve masa taşıma, büyük harfli masa kimliğiyle de aynı kilidi bekler.
    for (const start of [
      async (to: string) => () => M().post('/pos/tickets').send({ clientOpId: randomUUID(), tableId: up(to) }),
      async (to: string) => {
        const t = await open(table());
        return () => M().post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: t.version, type: 'MOVE_TABLE', tableId: up(to) });
      },
    ]) {
      const to = table();
      const request = await start(to);
      await holder.query('BEGIN');
      await holder.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`pos-table:${to}`]);
      const running = request().then((r) => r.status);
      expect(await soon(running)).toBe('bekliyor');
      await holder.query('COMMIT');
      expect(await running).toBe(200);
    }
    const seated = await act(one.body, 'seat', { tableIds: [up(x), up(y)], clientRequestId: b.clientRequestId });
    expect(seated.tables.map((t: any) => t.id)).toEqual([x, y]);
  });

  it('birleşmiş adisyondaki iki rezervasyon çakışma sayılmaz: süre uzar, üçüncüsü yine çakışır', async () => {
    const [x, y] = [table(), table()];
    const a = await act(await create({ tableIds: [x] }), 'seat');
    const b = await act(await create({ tableIds: [y] }), 'seat');
    await cmd(M(), await add(await ticketOf(a.ticket.id)), { type: 'MERGE', targetTicketId: b.ticket.id });
    const longer = await update(await get(a.id), { durationMinutes: 180 });
    expect(longer).toMatchObject({ status: 'SEATED', durationMinutes: 180, tables: [{ id: y }] });
    const c = await act(await create({}), 'seat', { ticketId: b.ticket.id });
    expect(c.ticket.id).toBe(b.ticket.id);
    await create({ ...later(200), tableIds: [y] });
    expect((await update(longer, { durationMinutes: 400 }, 409)).code).toBe('RESERVATION_CONFLICT');
  });

  it('satış yapamayan terminal misafiri açık adisyona da bağlayamaz', async () => {
    const t = await open(table());
    const r = await create({ tableIds: [t.tableId] });
    const kds = await pairedTerminal(A, A.branchId, 'Mutfak');
    const s = await login(kds.deviceToken, manager.membershipId, pin);
    const profile = (await api(A).post('/pos/terminal-profiles').send({ businessId: A.businessId, name: 'Mutfak', role: 'KDS' }).expect(201)).body;
    await db.query('UPDATE pos_terminals SET profile_id = $1 WHERE id = $2', [profile.id, kds.id]);
    const res = await terminal(kds.deviceToken, s).post(`${R}/${r.id}/seat`).send({ clientRequestId: randomUUID(), version: 1, ticketId: t.id });
    expect([res.status, res.body.code]).toEqual([403, 'TERMINAL_ROLE']);
    expect((await get(r.id)).status).toBe('CONFIRMED');
  });

  it('oturtma etiketi kasadaki müşteri etiketiyle aynıdır: soyadı kısalır, üye değilse yalnız telefon', async () => {
    await newMember('05331110007');
    const member = await act(await create({ phone: '05331110007', tableIds: [table()] }), 'seat');
    expect((await ticketOf(member.ticket.id)).customerLabel).toBe('Ayşe U. · 0533 *** ** 07');
    const plain = await act(await create({ phone: '05331110008', tableIds: [table()] }), 'seat');
    expect((await ticketOf(plain.ticket.id)).customerLabel).toBe('0533 *** ** 08');
  });

  it('üye silinince ileri tarihli rezervasyonları iptal olur, masa boşalır, işlem kaydı yazılır', async () => {
    const phone = '05331110009';
    const member = await newMember(phone);
    const [tableId, day] = [table(), later(1440 * 6).day];
    const booked = await create({ phone, day, tableIds: [tableId] });
    const pending = await create({ phone, day, status: 'PENDING' });
    const seated = await act(await create({ phone, tableIds: [table()] }), 'seat');
    await api(A).delete('/loyalty/members/' + member.id).expect(200);
    for (const r of [booked, pending]) expect(await get(r.id)).toMatchObject({ status: 'CANCELLED', name: 'Silinmiş misafir', closeReason: 'Üyelik silindi', guest: null });
    expect((await get(seated.id)).status).toBe('SEATED');
    await create({ day, tableIds: [tableId] });
    const logs = (await db.query(`SELECT entity_id, meta::text AS meta FROM audit_logs WHERE action = 'pos.reservation_closed' AND entity_id = ANY($1)`, [[booked.id, pending.id, seated.id]])).rows;
    expect(logs.map((l) => l.entity_id).sort()).toEqual([booked.id, pending.id].sort());
    expect(logs.map((l) => l.meta).join()).not.toMatch(/Ayşe|533111/);
  });

  it('engel notunda kaydedilemeyen karakter 400 alır', async () => {
    const r = await create({ phone: '05331110010', day: later(1440 * 7).day });
    for (const block of ['a\u0000b', 'a\ud83d']) {
      const res = await M().put(`${R}/guests/${r.guest.id}`).set('Content-Type', 'application/json').send(JSON.stringify({ block })).expect(400);
      expect(res.body).toMatchObject({ code: 'TEXT_INVALID', field: 'block' });
    }
    expect((await M().get(`${R}/guests/${r.guest.id}`).expect(200)).body.guest.blocked).toBe(false);
  });

  it('silme ile aynı anda alınan rezervasyon: önce kayıt gelirse silme bekler ve reddedilir, önce silme gelirse yeni kart açılır', async () => {
    const day = later(1440 * 8).day;
    for (const first of ['kayıt', 'silme']) {
      const phone = first === 'kayıt' ? '05331110011' : '05331110012';
      const r = await create({ phone, day });
      await act(r, 'cancel');
      const save = () => M().post(R).send(body({ phone, day }));
      const remove = () => api(A).delete(`${panel()}/guests/${r.guest.id}`);
      const [a, b] = await race(row('pos_customers', r.guest.id), ...(first === 'kayıt' ? [save, remove] : [remove, save]));
      const [saved, removed] = first === 'kayıt' ? [a, b] : [b, a];
      expect(saved.status).toBe(201);
      if (first === 'kayıt') expect([removed.status, removed.body.code]).toEqual([409, 'GUEST_BUSY']);
      else {
        expect(removed.status).toBe(200);
        expect(saved.body.guest.id).not.toBe(r.guest.id);
      }
    }
  });

  it('üye silinirken alınan rezervasyon da iptal olur; adı kalmaz', async () => {
    const [phone, day] = ['05331110013', later(1440 * 9).day];
    const member = await newMember(phone);
    const old = await create({ phone, day });
    const [saved, removed] = await race(row('pos_customers', old.guest.id), () => M().post(R).send(body({ phone, day })), () => api(A).delete('/loyalty/members/' + member.id));
    expect([saved.status, removed.status]).toEqual([201, 200]);
    for (const id of [old.id, saved.body.id]) expect(await get(id)).toMatchObject({ status: 'CANCELLED', name: 'Silinmiş misafir', guest: null });
  });

  describe('masa arşivi', () => {
    const view = async () => (await api(A).get('/pos/floor-plan').query({ branchId: A.branchId }).expect(200)).body.areas.find((a: any) => a.id === areaId);
    const input = (t: any) => ({ id: t.id, name: t.name, shape: t.shape, x: t.x, y: t.y, w: t.w, h: t.h, rotation: t.rotation, seats: t.seats });

    it('yaklaşan rezervasyonu olan masa sorulmadan kaldırılmaz; onaylanınca kalkar ve oturtma başka masa ister', async () => {
      const [x, y] = [table(), table()];
      const [near, far] = [later(1440 * 2), later(1440 * 3)];
      await create({ ...far, tableIds: [x] });
      const r = await create({ ...near, tableIds: [x] });
      const patch = (extra: object = {}) => api(A).patch('/pos/tables/' + x).send({ archived: true, ...extra });
      const refused = (await patch().expect(409)).body;
      expect(refused).toMatchObject({ code: 'POS_TABLE_HAS_RESERVATION', count: 2, nextAt: r.startsAt });
      expect(refused.message).toContain('Önce');
      const area = await view();
      const layout = (extra: object = {}) => api(A).put(`/pos/areas/${areaId}/layout`).send({ layoutVersion: area.layoutVersion, tables: area.tables.filter((t: any) => t.id !== x).map(input), fixtures: [], ...extra });
      expect((await layout().expect(409)).body).toMatchObject({ code: 'POS_TABLE_HAS_RESERVATION', count: 2 });
      expect((await api(A).patch('/pos/areas/' + areaId).send({ archived: true }).expect(409)).body.code).toBe('POS_AREA_HAS_OPEN');
      await layout({ acceptReservations: true }).expect(200);

      // Kaldırılan masa rezervasyonda görünür kalır ama oturtmada sayılmaz.
      expect(await get(r.id)).toMatchObject({ status: 'CONFIRMED', tableRemoved: true });
      const today = await update(r, later(5));
      expect((await act(today, 'seat', {}, 400)).code).toBe('RESERVATION_TABLE_REQUIRED');
      expect(await act(today, 'seat', { tableIds: [y] })).toMatchObject({ status: 'SEATED', tableRemoved: false, tables: [{ id: y }] });
      const two = await create({ tableIds: [table(), table()] });
      await api(A).patch('/pos/tables/' + two.tables[0].id).send({ archived: true, acceptReservations: true }).expect(200);
      expect((await act(two, 'seat')).tables).toEqual([two.tables[1]]);
    });

    it('rezervasyonu biten ya da iptal edilen masa eskisi gibi kaldırılır; bölüm arşivi de sorar', async () => {
      const x = table();
      await act(await create({ ...later(1440), tableIds: [x] }), 'cancel');
      await api(A).patch('/pos/tables/' + x).send({ archived: true }).expect(200);
      const area = (await api(A).post('/pos/areas').send({ branchId: A.branchId, name: 'Bahçe' }).expect(201)).body;
      const t = (await api(A).put(`/pos/areas/${area.id}/layout`).send({ layoutVersion: 1, tables: [{ name: 'B1', shape: 'RECT', x: 0, y: 0, w: 1, h: 1, rotation: 0, seats: 4 }], fixtures: [] }).expect(200)).body.tables[0];
      await create({ ...later(1440), tableIds: [t.id] });
      expect((await api(A).patch('/pos/areas/' + area.id).send({ archived: true }).expect(409)).body.code).toBe('POS_TABLE_HAS_RESERVATION');
      await api(A).patch('/pos/areas/' + area.id).send({ archived: true, acceptReservations: true }).expect(200);
    });
  });

  describe('silme sırası ve sınırı', () => {
    const phoneOf = (n: number) => '0533222' + String(n).padStart(4, '0');
    const drop = (id: string) => api(A).delete('/loyalty/members/' + id);
    const refs = async (id: string) => (await db.query(`SELECT t.customer_ref AS ticket, s.customer_ref AS sale FROM pos_tickets t LEFT JOIN sales s ON s.id = t.sale_id WHERE t.id = $1`, [id])).rows[0];
    /** `held` satırı başka işlemdeyken istek başlar ve bekler; o işlem `next` satırlarını beklemeden alabilmelidir. */
    const order = async (held: [string, string], start: () => PromiseLike<{ status: number }>, ...next: [string, string][]) => {
      const lock = (t: string, extra = '') => `SELECT 1 FROM ${t} WHERE id = $1 FOR UPDATE ${extra}`;
      await holder.query('BEGIN');
      let running: Promise<number>;
      try {
        await holder.query(lock(held[0]), [held[1]]);
        running = Promise.resolve(start()).then((r) => r.status);
        expect(await soon(running)).toBe('bekliyor');
        for (const [t, id] of next) {
          const free = await holder.query(lock(t, 'NOWAIT'), [id]).then(() => true, () => false);
          expect([held[0], t, free]).toEqual([held[0], t, true]);
        }
      } finally {
        await holder.query('ROLLBACK');
      }
      expect(await running).toBe(200);
    };

    it('üye silinirken oturan misafirin kaydı ve adisyonu sürer, adı yine silinir', async () => {
      const [phone, x] = [phoneOf(1), table()];
      const member = await newMember(phone);
      const r = await create({ phone, tableIds: [x] });
      const [seated, removed] = await race({ sql: 'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', params: [`pos-table:${x}`] },
        () => M().post(`${R}/${r.id}/seat`).send({ clientRequestId: randomUUID(), version: r.version }), () => drop(member.id));
      expect([seated.status, removed.status]).toEqual([200, 200]);
      expect(await get(r.id)).toMatchObject({ status: 'SEATED', name: 'Silinmiş misafir', closeReason: null });
      expect(await left(seated.body.ticket.id)).toEqual([]);
    });

    it('üye silme kasayla aynı sırada kilitler: rezervasyon, adisyon, satış, puan hareketi, üye', async () => {
      await api(A).put('/loyalty/program').send({ businessId: A.businessId, active: true, name: 'Kart', type: 'POINTS', earnRateBp: 500 }).expect(200);
      const prepare = async (n: number) => {
        const phone = phoneOf(n);
        const member = await newMember(phone);
        const seated = await act(await create({ phone, tableIds: [table()] }), 'seat');
        await pay(seated.ticket.id);
        const sale = (await db.query('SELECT sale_id FROM pos_tickets WHERE id = $1', [seated.ticket.id])).rows[0].sale_id;
        const move = (await db.query('SELECT id FROM loyalty_transactions WHERE member_id = $1', [member.id])).rows[0].id;
        return { r: seated.id, t: seated.ticket.id, sale, move, member: member.id, start: () => drop(member.id) };
      };
      const [a, b, c] = [await prepare(2), await prepare(3), await prepare(4)];
      await order(['pos_reservations', a.r], a.start, ['pos_tickets', a.t], ['sales', a.sale], ['loyalty_members', a.member]);
      await order(['pos_tickets', b.t], b.start, ['sales', b.sale], ['loyalty_members', b.member], ['loyalty_transactions', b.move]);
      await order(['loyalty_transactions', c.move], c.start, ['loyalty_members', c.member]);
      await api(A).put('/loyalty/program').send({ businessId: A.businessId, active: false, name: 'Kart', type: 'POINTS', earnRateBp: 500 }).expect(200);
    });

    it('üye silme birden çok adisyonu kimlik sırasıyla kilitler: birleştirmeyle çapraz beklemez', async () => {
      const phone = phoneOf(18);
      const member = await newMember(phone);
      // En küçük kimlik ilk açılan olmasın: sırasız kilitleme ilk açılandan başlardı. Kimlikler baştan seçilir;
      // rastgele küçük kimlik beklemek bütün masaları tüketip sonraki sınamaları düşürebiliyordu.
      const ids = [randomUUID(), randomUUID()].sort().reverse();
      for (const id of ids) await cmd(M(), await open(table(), { id }), { type: 'SET_CUSTOMER', customer: phone });
      await order(['pos_tickets', [...ids].sort()[0]], () => drop(member.id), ...ids.filter((x) => x !== [...ids].sort()[0]).map((x): [string, string] => ['pos_tickets', x]));
    });

    it('misafir silme de aynı sırada kilitler; beklerken yeniden oturan misafir silinmez', async () => {
      const seated = await act(await create({ phone: phoneOf(5), tableIds: [table()] }), 'seat');
      await pay(seated.ticket.id);
      const sale = (await db.query('SELECT sale_id FROM pos_tickets WHERE id = $1', [seated.ticket.id])).rows[0].sale_id;
      await order(['pos_reservations', seated.id], () => api(A).delete(`${panel()}/guests/${seated.guest.id}`), ['pos_tickets', seated.ticket.id], ['sales', sale]);

      const x = table();
      const first = await act(await create({ phone: phoneOf(6), tableIds: [x] }), 'seat');
      await cancelTicket(first.ticket.id);
      const now = await get(first.id);
      const [again, removed] = await race({ sql: 'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', params: [`pos-table:${x}`] },
        () => M().post(`${R}/${first.id}/seat`).send({ clientRequestId: randomUUID(), version: now.version }), () => api(A).delete(`${panel()}/guests/${first.guest.id}`));
      expect([again.status, removed.status, removed.body.code]).toEqual([200, 409, 'GUEST_BUSY']);
    });

    it('üyeye elle bağlı başka telefonlu kart başka kişidir: rezervasyonu ve adı kalır, yalnız bağ kopar', async () => {
      const member = await newMember(phoneOf(7));
      const day = later(1440 * 10).day;
      const r = await create({ phone: phoneOf(8), day, name: 'Zeynep Başka' });
      await M().put(`${R}/guests/${r.guest.id}`).send({ note: 'Cam kenarı', block: 'Neden' }).expect(200);
      await db.query('UPDATE pos_customers SET member_id = $1 WHERE id = $2', [member.id, r.guest.id]);
      await drop(member.id).expect(200);
      expect(await get(r.id)).toMatchObject({ status: 'CONFIRMED', name: 'Zeynep Başka', guest: { id: r.guest.id, note: 'Cam kenarı', blocked: true, member: null } });
      expect((await db.query('SELECT member_id FROM pos_customers WHERE id = $1', [r.guest.id])).rows[0].member_id).toBeNull();
    });

    it('bağlanılan adisyonda başkasının adı ve etiketi kalır; silinenin kendi izi başka adla da gider', async () => {
      const other = (n: number) => open(table(), { customerName: 'Mehmet Başka' }).then((t) => cmd(M(), t, { type: 'SET_CUSTOMER', customer: phoneOf(n) }));
      const [one, two] = [await other(20), await other(21)];
      const a = await act(await create({ phone: phoneOf(9), tableIds: [one.ticket.tableId] }), 'seat', { ticketId: one.ticket.id });
      const member = await newMember(phoneOf(10));
      const b = await act(await create({ phone: phoneOf(10), tableIds: [two.ticket.tableId] }), 'seat', { ticketId: two.ticket.id });
      await cancelTicket(a.ticket.id);
      await erase(a.guest.id);
      await drop(member.id).expect(200);
      expect(await left(one.ticket.id)).toEqual([{ name: 'Mehmet Başka', label: '0533 *** ** 20' }]);
      expect(await left(two.ticket.id)).toEqual([{ name: 'Mehmet Başka', label: '0533 *** ** 21' }]);

      // Kartı başka telefonlu üyeye bağlı misafir: adisyonun kimliği üyenindir, ad ve maskeli telefon misafirin.
      const third = await newMember(phoneOf(11), 'Can Üye');
      const r = await create({ phone: phoneOf(12), tableIds: [table()] });
      await db.query('UPDATE pos_customers SET member_id = $1 WHERE id = $2', [third.id, r.guest.id]);
      const seated = await act(r, 'seat');
      expect((await ticketOf(seated.ticket.id)).customerLabel).toBe('Can Ü. · 0533 *** ** 12');
      await pay(seated.ticket.id);
      await erase(r.guest.id);
      expect(await left(seated.ticket.id)).toEqual([]);

      // Telefonsuz oturan, sonradan telefonu ve adı düzeltilen misafir.
      const late = await act(await create({ tableIds: [table()] }), 'seat');
      const named = await update(late, { name: 'Denizcan Misafir', phone: phoneOf(13) });
      await pay(late.ticket.id);
      await erase(named.guest.id);
      expect(await left(late.ticket.id)).toEqual([]);
    });

    it('açık adisyonda üye silinince kampanya kapanışa kadar sürer; kimlik satışa ve kapanan adisyona geri yazılmaz', async () => {
      const coffee = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Kahve', price: 10_000, taxRateBp: 1000 }).expect(201)).body.id;
      await api(A).post('/pos/ops/promotions').send({ businessId: A.businessId, name: 'Bir kez', effectType: 'PERCENT', effectValue: 1000, itemIds: [coffee], customerLimit: 1 }).expect(201);
      for (const [n, end] of [[14, 'PAY'], [15, 'CANCEL_TICKET']] as const) {
        const member = await newMember(phoneOf(n));
        const order = async (t: any) => (await cmd(M(), t, { type: 'ADD_ITEM', menuItemId: coffee, quantity: 1 })).ticket;
        const t = await order((await cmd(M(), await open(table()), { type: 'SET_CUSTOMER', customer: n === 14 ? phoneOf(n) : member.code })).ticket);
        expect(t.total).toBe(9_000);
        await drop(member.id).expect(200);
        expect((await order(await ticketOf(t.id))).total).toBe(18_000);
        expect(await refs(t.id)).toMatchObject({ sale: null });
        const closed = (await cmd(M(), await ticketOf(t.id), end === 'PAY' ? { type: end, paymentMethodId: cash } : { type: end, reason: 'Müşteri ayrıldı' })).ticket;
        expect([closed.status, closed.total]).toEqual([end === 'PAY' ? 'PAID' : 'CANCELLED', 18_000]);
        expect(await refs(t.id)).toEqual({ ticket: null, sale: null });
      }
      // Silmeden sonra seçilen yeni müşteri kendi kimliğiyle kapanır.
      const member = await newMember(phoneOf(16));
      const t = (await cmd(M(), await open(table()), { type: 'SET_CUSTOMER', customer: phoneOf(16) })).ticket;
      await drop(member.id).expect(200);
      await cmd(M(), await ticketOf(t.id), { type: 'SET_CUSTOMER', customer: phoneOf(17) });
      await pay(t.id);
      expect(await refs(t.id)).toEqual({ ticket: expect.stringMatching(/^p:/), sale: expect.stringMatching(/^p:/) });
    });

    const setCustomer = async (t: any, customer: string, extra: object = {}) => (await cmd(M(), t, { type: 'SET_CUSTOMER', customer, ...extra })).ticket;
    const change = (id: string, phone: string | null) => api(A).patch('/loyalty/members/' + id).send({ phone }).expect(200);
    const program = (active: boolean) => api(A).put('/loyalty/program').send({ businessId: A.businessId, active, name: 'Kart', type: 'POINTS', earnRateBp: 500 }).expect(200);
    const saleOf = async (ticketId: string) => (await db.query('SELECT sale_id FROM pos_tickets WHERE id = $1', [ticketId])).rows[0].sale_id;
    const cardOf = async (phone: string) => (await M().post(`${R}/guests/lookup`).send({ phone }).expect(200)).body.guest;
    /** Üye silme, üye satırındaki kilidi beklerken `inside` çalışır. */
    const whileDeleting = async <V>(memberId: string, inside: () => Promise<V>) => {
      await holder.query('BEGIN');
      try {
        await holder.query('SELECT 1 FROM loyalty_members WHERE id = $1 FOR NO KEY UPDATE', [memberId]);
        const removed = drop(memberId).then((r) => r);
        expect(await soon(removed)).toBe('bekliyor');
        const out = await inside();
        return { removed, out, release: () => holder.query('COMMIT') };
      } catch (e) {
        await holder.query('ROLLBACK');
        throw e;
      }
    };

    it('telefonu değişen üye silinince eski telefonuyla yazılmış adisyon, satış ve rezervasyon da temizlenir', async () => {
      const [old, mid, now] = [phoneOf(30), phoneOf(31), phoneOf(32)];
      const member = await newMember(old);
      const paid = await setCustomer(await open(table(), { customerName: 'Ayşe Uzun' }), old);
      await pay(paid.id);
      const seated = await act(await create({ phone: old, tableIds: [table()] }), 'seat');
      const ahead = await create({ phone: old, day: later(1440 * 6).day });
      await M().put(`${R}/guests/${seated.guest.id}`).send({ note: 'Cam kenarı' }).expect(200);
      await change(member.id, mid);
      const second = await setCustomer(await open(table()), mid);
      await pay(second.id);
      await change(member.id, now);
      // Numara başkasına geçti: yeni sahibinin üyeliği, adisyonu ve rezervasyonu kalır.
      const heir = await newMember(old, 'Veli Yeni');
      const his = await setCustomer(await open(table()), old);
      await pay(his.id);
      const booked = await create({ phone: old, name: 'Veli Yeni', day: later(1440 * 7).day });
      await drop(member.id).expect(200);
      expect(await left(paid.id, seated.ticket.id, second.id)).toEqual([]);
      for (const id of [paid.id, second.id]) expect(await refs(id)).toEqual({ ticket: null, sale: null });
      expect((await refs(seated.ticket.id)).sale).toBeNull();
      expect(await get(ahead.id)).toMatchObject({ status: 'CANCELLED', name: 'Silinmiş misafir', guest: null });
      expect((await db.query('SELECT 1 FROM loyalty_member_phones WHERE member_id = $1', [member.id])).rows).toEqual([]);
      expect(await refs(his.id)).toEqual({ ticket: expect.stringMatching(/^p:/), sale: expect.stringMatching(/^p:/) });
      expect(await left(his.id)).toHaveLength(1);
      expect(await get(booked.id)).toMatchObject({ status: 'CONFIRMED', name: 'Veli Yeni' });
      await drop(heir.id).expect(200);
      expect(await refs(his.id)).toEqual({ ticket: null, sale: null });
    });

    it('numaranın yeni sahibi silinince eski sahibinin izleri kalır; eski numaradaki misafir notu da silinir', async () => {
      const [phone, now] = [phoneOf(33), phoneOf(34)];
      const first = await newMember(phone);
      const t = await setCustomer(await open(table()), phone);
      await pay(t.id);
      const r = await create({ phone, day: later(1440 * 6).day });
      await M().put(`${R}/guests/${r.guest.id}`).send({ note: 'Cam kenarı', block: 'Neden' }).expect(200);
      await change(first.id, now);
      const heir = await newMember(phone, 'Veli Yeni');
      await drop(heir.id).expect(200);
      expect(await refs(t.id)).toEqual({ ticket: expect.stringMatching(/^p:/), sale: expect.stringMatching(/^p:/) });
      expect(await get(r.id)).toMatchObject({ status: 'CONFIRMED', name: 'Deniz Misafir' });
      await drop(first.id).expect(200);
      expect(await refs(t.id)).toEqual({ ticket: null, sale: null });
      expect(await get(r.id)).toMatchObject({ status: 'CANCELLED', name: 'Silinmiş misafir' });
      expect(await cardOf(phone)).toMatchObject({ note: null, blocked: false });
    });

    it('telefonu bu düzeltmeden önce değişmiş üyenin izleri puan hareketinden ve sadakat ödemesinden bulunur', async () => {
      await program(true);
      const [old, now] = [phoneOf(35), phoneOf(36)];
      const member = await newMember(old);
      const earned = await setCustomer(await open(table()), old);
      await pay(earned.id);
      // Kazanım yazmayan eski adisyon da aynı numarayla bulunur.
      const plain = await setCustomer(await open(table()), old);
      await cancelTicket(plain.id);
      const spent = await setCustomer(await open(table()), old);
      await api(A).post(`/loyalty/members/${member.id}/adjust`).send({ points: 5_000, note: 'Açılış' }).expect((r) => expect(r.status).toBeLessThan(300));
      const method = (await api(A).post('/pos/payment-methods').send({ businessId: A.businessId, kind: 'LOYALTY', name: 'Sadakat' }).expect(201)).body.id;
      const part = (await cmd(M(), await add(spent, 3), { type: 'PAY', paymentMethodId: method, mode: 'AMOUNT', amount: 1_000 })).ticket;
      expect(part.payments).toHaveLength(1);
      await db.query(`UPDATE loyalty_transactions SET created_at = created_at + interval '1 minute' WHERE member_id = $1`, [member.id]);
      await change(member.id, now);
      await db.query('DELETE FROM loyalty_member_phones WHERE member_id = $1', [member.id]);
      // Numarayı sonradan alan üye, eskisinin izini saklamaz.
      const heir = await newMember(old, 'Veli Yeni');
      await drop(member.id).expect(200);
      expect(await left(earned.id, plain.id, spent.id)).toEqual([]);
      expect(await refs(earned.id)).toEqual({ ticket: null, sale: null });
      expect((await refs(plain.id)).ticket).toBeNull();
      expect((await refs(spent.id)).sale).toBeNull();
      await drop(heir.id).expect(200);
      await program(false);
    });

    it('silme sürerken başka adisyonda, oturtmada ve pakette aynı üye seçilirse kimlik kalmaz', async () => {
      for (const [n, by] of [[37, 'phone'], [38, 'card'], [39, 'seat']] as const) {
        const phone = phoneOf(n);
        const member = await newMember(phone);
        const t = await add(await open(table()));
        // Üyeye elle bağlı, başka telefonlu kart: rezervasyonu silmenin kilitlediği satırlar arasında değildir.
        const linked = by === 'seat' ? await create({ phone: phoneOf(n + 100), tableIds: [table()] }) : null;
        if (linked) await db.query('UPDATE pos_customers SET member_id = $1 WHERE id = $2', [member.id, linked.guest.id]);
        const seatBody = linked && { clientRequestId: randomUUID(), version: linked.version };
        const { removed, out, release } = await whileDeleting(member.id, async () => {
          if (linked) return M2().post(`${R}/${linked.id}/seat`).send(seatBody!).then((r) => r);
          return M2().post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: t.version, type: 'SET_CUSTOMER', customer: by === 'phone' ? phone : member.code }).then((r) => r);
        });
        await release();
        expect((await removed).status).toBe(200);
        const id = linked ? out.body.ticket?.id : t.id;
        if (!id) continue;
        expect(await left(id)).toEqual(linked ? [expect.objectContaining({ name: 'Deniz Misafir' })] : []);
        expect((await refs(id)).sale).toBeNull();
        expect((await db.query('SELECT customer_ref IS NULL OR customer_erased_at IS NOT NULL AS ok FROM pos_tickets WHERE id = $1', [id])).rows[0].ok).toBe(true);
      }
    });

    it('silinirken düzenlenen üyeye ad ve telefon geri yazılmaz', async () => {
      const member = await newMember(phoneOf(55));
      const [removed, saved] = await race(row('loyalty_members', member.id), () => drop(member.id), () => api(A).patch('/loyalty/members/' + member.id).send({ name: 'Geri Gelen', phone: phoneOf(56) }));
      expect([removed.status, saved.status]).toEqual([200, 404]);
      expect((await db.query('SELECT name, phone FROM loyalty_members WHERE id = $1', [member.id])).rows).toEqual([{ name: 'Silinmiş üye', phone: null }]);
      expect((await db.query('SELECT 1 FROM loyalty_member_phones WHERE member_id = $1', [member.id])).rows).toEqual([]);
    });

    it('üyeyi okuyan işlem adisyonunu kilitleyip üyeyi bekler; silme aynı satırda çapraz beklemez', async () => {
      const phone = phoneOf(40);
      const member = await newMember(phone);
      const [mine, other] = [await setCustomer(await open(table()), phone), await add(await open(table()))];
      // Silme üyeyi tutuyormuş gibi: müşteri seçimi kendi adisyonunu tutar, üyeyi bekler, başka satırı tutmaz.
      await holder.query('BEGIN');
      await holder.query('SELECT 1 FROM loyalty_members WHERE id = $1 FOR UPDATE', [member.id]);
      const running = M2().post(`/pos/tickets/${other.id}/commands`).send({ clientOpId: randomUUID(), version: other.version, type: 'SET_CUSTOMER', customer: member.code }).then((r) => r.status);
      expect(await soon(running)).toBe('bekliyor');
      for (const [t, id, free] of [['pos_tickets', mine.id, true], ['pos_tickets', other.id, false], ['sales', await saleOf(other.id), true]] as const) {
        await holder.query('SAVEPOINT s');
        const got = await holder.query(`SELECT 1 FROM ${t} WHERE id = $1 FOR UPDATE NOWAIT`, [id]).then(() => true, () => false);
        await holder.query('ROLLBACK TO SAVEPOINT s');
        expect([t, got]).toEqual([t, free]);
      }
      await holder.query('ROLLBACK');
      expect(await running).toBe(200);
      // İkisi birden, defalarca: kimse kilitte kalmaz, silinenin kimliği satışta durmaz.
      const people = [];
      for (let n = 41; n < 47; n++) people.push({ m: await newMember(phoneOf(n)), a: await add(await open(table())), b: await add(await open(table())) });
      for (const { m, a, b } of people) {
        const pick = (t: any, s: () => any, customer: string) => s().post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: t.version, type: 'SET_CUSTOMER', customer });
        const got = await Promise.all([pick(a, M, m.code), drop(m.id), pick(b, M2, m.code)]);
        expect(got.map((r: any) => r.status)).toEqual([200, 200, 200]);
        for (const t of [a, b]) expect(await refs(t.id)).toMatchObject({ sale: null });
        expect(await left(a.id, b.id)).toEqual([]);
      }
    });

    it('silinmiş üyenin kart koduyla geç gelen çevrimdışı komut kimlik yazmaz', async () => {
      const member = await newMember(phoneOf(47));
      const [empty, named] = [await add(await open(table())), await add(await open(table()))];
      const mine = await setCustomer(named, member.code);
      await drop(member.id).expect(200);
      const late = { offline: true, clientAt: new Date(Date.now() - 60_000).toISOString() };
      const one = await setCustomer(empty, member.code, late);
      expect([one.customerRef ?? null, one.customerLabel]).toEqual([null, null]);
      expect(await refs(empty.id)).toEqual({ ticket: null, sale: null });
      // Aynı üyenin silinirken açık olan adisyonu: işaret ve kampanya hesabı bozulmaz, satışa yine yazılmaz.
      await setCustomer(await ticketOf(mine.id), member.code, late);
      expect(await left(mine.id)).toEqual([]);
      expect(await refs(mine.id)).toMatchObject({ sale: null });
      expect((await db.query('SELECT customer_erased_at IS NOT NULL AS erased FROM pos_tickets WHERE id = $1', [mine.id])).rows[0].erased).toBe(true);
      // Tanınmayan kart kodu eskisi gibi yazılır.
      expect((await setCustomer(await ticketOf(empty.id), 'ZZZZ2222')).customerLabel).toBeTruthy();
    });

    it('üyesi silinmiş açık adisyona bağlanan misafir kendi kimliğiyle yazılır', async () => {
      const member = await newMember(phoneOf(48));
      const t = await setCustomer(await add(await open(table())), member.code);
      await drop(member.id).expect(200);
      const next = await create({ phone: phoneOf(49), name: 'Yeni Misafir', tableIds: [t.tableId] });
      await act(next, 'seat', { ticketId: t.id });
      expect(await left(t.id)).toEqual([{ name: 'Yeni Misafir', label: '0533 *** ** 49' }]);
      const { ticket, sale } = await refs(t.id);
      expect([ticket, sale]).toEqual([expect.stringMatching(/^p:/), ticket]);
      await pay(t.id);
      expect(await refs(t.id)).toEqual({ ticket, sale: ticket });
      expect((await db.query('SELECT customer_erased_at FROM pos_tickets WHERE id = $1', [t.id])).rows[0].customer_erased_at).toBeNull();
    });

    it('silmeden sonra yeniden açılan adisyonda uygulanmış müşteri kampanyası düşmez, toplam artmaz', async () => {
      const type = (await api(A).post('/pos/customer-types').send({ businessId: A.businessId, name: 'Kurumsal' }).expect(201)).body.id;
      for (const [n, rule] of [[50, { customerLimit: 1 }], [51, { customerTypeIds: [type] }], [52, { requireCustomer: true }]] as const) {
        const food = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: `Tatlı ${n}`, price: 10_000, taxRateBp: 1000 }).expect(201)).body.id;
        const buy = async (t: any) => (await cmd(M(), t, { type: 'ADD_ITEM', menuItemId: food, quantity: 1 })).ticket;
        await api(A).post('/pos/ops/promotions').send({ businessId: A.businessId, name: `Müşteriye ${n}`, effectType: 'PERCENT', effectValue: 1000, itemIds: [food], ...rule }).expect(201);
        const member = await newMember(phoneOf(n));
        const guest = (await create({ phone: phoneOf(n), day: later(1440 * 8).day })).guest;
        await db.query('UPDATE pos_customers SET type_id = $1 WHERE id = $2', [type, guest.id]);
        const closed = await buy(await setCustomer(await open(table()), member.code));
        const running = await buy(await setCustomer(await open(table()), n === 50 ? '05338887766' : member.code));
        expect([closed.total, running.total]).toEqual([9_000, 9_000]);
        const paid = (await cmd(M(), closed, { type: 'PAY', paymentMethodId: cash })).ticket;
        await drop(member.id).expect(200);
        // Açık adisyon: kart kodundan türü artık okunamaz, uygulanmış kampanya yine sürer.
        expect((await buy(await ticketOf(running.id))).total).toBe(18_000);
        const reopen = async (id: string) => {
          const again = (await cmd(M(), await ticketOf(id), { type: 'REOPEN', reason: 'Ödeme düzeltme' })).ticket;
          return (await cmd(M(), again, { type: 'PAYMENT_VOID', paymentId: again.payments[0].id, reason: 'Yanlış yöntem' })).ticket;
        };
        const bare = await reopen(paid.id);
        expect([bare.status, bare.total]).toEqual(['OPEN', 9_000]);
        // Silinirken açık olan, sonra kapanıp yeniden açılan adisyonda da sürer.
        await cmd(M(), await ticketOf(running.id), { type: 'PAY', paymentMethodId: cash });
        expect((await reopen(running.id)).total).toBe(18_000);
        const done = (await cmd(M(), bare, { type: 'PAY', paymentMethodId: cash })).ticket;
        expect([done.status, done.total]).toEqual(['PAID', 9_000]);
        expect(await refs(paid.id)).toEqual({ ticket: null, sale: null });
        // Uygulanmamış kampanya silinmiş kimlikle yeni kazanılmaz.
        const none = (await cmd(M(), await ticketOf(running.id), { type: 'SET_CUSTOMER', customer: '' })).ticket;
        expect(none.total).toBe(20_000);
      }
    });

    it('silinenin kimliğini taşıyan adisyonda başka misafirin adı kalır, silineninki gider', async () => {
      const member = await newMember(phoneOf(53));
      const joined = await setCustomer(await open(table()), member.code);
      await act(await create({ phone: phoneOf(54), name: 'Zeynep Başka', tableIds: [joined.tableId] }), 'seat', { ticketId: joined.id });
      const opened = await act(await create({ name: 'Telefonsuz Misafir', tableIds: [table()] }), 'seat');
      await setCustomer(await ticketOf(opened.ticket.id), member.code);
      const own = await setCustomer(await open(table()), member.code);
      await act(await create({ name: 'Ayşe Uzun', tableIds: [own.tableId] }), 'seat', { ticketId: own.id });
      expect(await left(joined.id, opened.ticket.id, own.id)).toHaveLength(3);
      await drop(member.id).expect(200);
      expect(await left(joined.id)).toEqual([{ name: 'Zeynep Başka', label: null }]);
      expect(await left(opened.ticket.id)).toEqual([{ name: 'Telefonsuz Misafir', label: null }]);
      expect(await left(own.id)).toEqual([]);
    });
  });

  it('arşiv önce biterse beklemiş kayıt, düzenleme ve onay kaldırılmış masaya yazılmaz', async () => {
    const day = later(1440 * 11).day;
    const first = async (x: string, start: () => ReturnType<ReturnType<typeof M>['post']>) => {
      const [archived, res] = await race({ sql: 'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', params: [`pos-table:${x}`] },
        () => api(A).patch('/pos/tables/' + x).send({ archived: true, acceptReservations: true }), start);
      expect(archived.status).toBe(200);
      return res;
    };
    const send = (r: { id: string; version: number }, extra: object = {}) => ({ clientRequestId: randomUUID(), version: r.version, ...extra });
    const lost = [400, 'POS_TABLE_NOT_FOUND'];
    let x = table();
    let res = await first(x, () => M().post(R).send(body({ day, tableIds: [x] })));
    expect([res.status, res.body.code]).toEqual(lost);
    x = table();
    const booked = await create({ day });
    res = await first(x, () => M().put(`${R}/${booked.id}`).send(send(booked, { tableIds: [x] })));
    expect([res.status, res.body.code]).toEqual(lost);
    x = table();
    const asked = await create({ day, status: 'PENDING' });
    res = await first(x, () => M().post(`${R}/${asked.id}/confirm`).send(send(asked, { tableIds: [x] })));
    expect([res.status, res.body.code]).toEqual(lost);
    // Masası kendiliğinden gelen onay ve oturtma da kilitten sonraki duruma bakar.
    x = table();
    const own = await create({ day, status: 'PENDING', tableIds: [x] });
    res = await first(x, () => M().post(`${R}/${own.id}/confirm`).send(send(own)));
    expect([res.status, res.body.tableRemoved]).toEqual([200, true]);
    x = table();
    const seat = await create({ tableIds: [x] });
    res = await first(x, () => M().post(`${R}/${seat.id}/seat`).send(send(seat)));
    expect([res.status, res.body.code]).toEqual([400, 'RESERVATION_TABLE_REQUIRED']);
  });

  it('masası kaldırılmış isteğin onayı bunu bildirir; yinelenen yanıt ve kayıt da aynıdır', async () => {
    const [x, y, z] = [table(), table(), table()];
    const r = await create({ status: 'PENDING', tableIds: [x, y] });
    await api(A).patch('/pos/tables/' + x).send({ archived: true }).expect(200);
    const clientRequestId = randomUUID();
    const confirmed = await act(r, 'confirm', { clientRequestId });
    expect(confirmed).toMatchObject({ status: 'CONFIRMED', tableRemoved: true });
    expect(await act(r, 'confirm', { clientRequestId })).toMatchObject({ version: confirmed.version, tableRemoved: true });
    // Kalan masa ayrılmıştır; yeni masa verilince uyarı kalkar.
    await create({ tableIds: [y] }, 409);
    expect(await update(confirmed, { tableIds: [z] })).toMatchObject({ tableRemoved: false, tables: [{ id: z }] });
  });

  it('masaya ürün taşıma masadaki adisyonun satırını masa kilidinden önce bekler; adisyon beklerken değiştiyse yeniden denetir', async () => {
    const [x, y] = [table(), table()];
    const source = await add(await open(x), 5);
    const target = await add(await open(y));
    const line = (t: any, tableId: string) => ({ clientOpId: randomUUID(), version: t.version, type: 'MOVE_LINES', tableId, lines: [{ lineId: t.lines[0].id, quantity: 1 }] });
    const lines = (t: any, tableId: string) => M().post(`/pos/tickets/${t.id}/commands`).send(line(t, tableId));
    const [moved] = await race(row('pos_tickets', target.id), () => lines(source, y));
    expect([moved.status, moved.body.code]).toEqual([200, undefined]);

    // Bakışta boş olan masaya, kaynak satırı beklenirken başka adisyon taşınır; o adisyonun satırı da tutulur.
    const z = table();
    const [from, to] = [await ticketOf(source.id), await ticketOf(target.id)];
    const second = new Client({ connectionString: testEnv().ownerUrl });
    await second.connect();
    try {
      await holder.query('BEGIN');
      const lock = row('pos_tickets', from.id);
      await holder.query(lock.sql, lock.params);
      const running = lines(from, z).then((r) => [r.status, r.body.code]);
      expect(await soon(running)).toBe('bekliyor');
      await cmd(M2(), to, { type: 'MOVE_TABLE', tableId: z });
      await second.query('BEGIN');
      const other = row('pos_tickets', to.id);
      await second.query(other.sql, other.params);
      await holder.query('COMMIT');
      expect(await soon(running)).toEqual([409, 'POS_TARGET_CHANGED']);
    } finally {
      await second.query('ROLLBACK');
      await second.end();
    }
    expect((await lines(from, z)).status).toBe(200);
  });

  it('ürün taşıma ile masa taşıma aynı anda: kimse kilitte kalmaz', async () => {
    const [x, y, z] = [table(), table(), table()];
    let source = await add(await open(x), 200);
    let target = await add(await open(y));
    const seen: unknown[] = [];
    for (let i = 0; i < 30; i++) {
      const to = target.tableId === y ? z : y;
      const op = (t: any, extra: object) => ({ clientOpId: randomUUID(), version: t.version, ...extra });
      const [lines, move] = await Promise.all([
        M().post(`/pos/tickets/${source.id}/commands`).send(op(source, { type: 'MOVE_LINES', tableId: target.tableId, lines: [{ lineId: source.lines[0].id, quantity: 1 }] })),
        M2().post(`/pos/tickets/${target.id}/commands`).send(op(target, { type: 'MOVE_TABLE', tableId: to })),
      ]);
      for (const r of [lines, move]) if (r.status !== 200) seen.push([r.status, r.body.code]);
      // Masa önce boşaldıysa ürün yeni adisyona gitti: o adisyon kapatılır, sıradaki tur temiz başlar.
      const stray = (await db.query(`SELECT id FROM pos_tickets WHERE status = 'OPEN' AND table_id = ANY($1::uuid[]) AND id <> $2`, [[y, z], target.id])).rows;
      for (const s of stray) await cancelTicket(s.id);
      [source, target] = [await ticketOf(source.id), await ticketOf(target.id)];
    }
    expect(seen.filter((s) => (s as [number])[0] !== 409)).toEqual([]);
    expect(seen.length).toBeLessThan(31);
  });
});
