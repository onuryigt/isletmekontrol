/**
 * Üye silinirken (KVKK) aynı üyeye sipariş yazan yollar: uygulamadan masa ve gel-al siparişi, kiosk, telefon siparişi.
 * Hepsi silmeyle aynı sırada kilitler; silme önce biterse kimlik yazılmaz, sonra biterse yazılan kimlik de silinir.
 */
import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { defaults } from '../src/pos/delivery/settings';
import { testEnv, uniquePhone } from './helpers';
import { mobileKit } from './mobil-tekrar-kit';

jest.setTimeout(240_000);

type Reply = { status: number; body: any };
/** Bir sipariş yolu: `lock` siparişin üyeden önce kilitlemesi gereken satırıdır. */
interface Way {
  name: string;
  memberId: string;
  lock?: [table: string, id: string];
  send: () => PromiseLike<Reply>;
}

describe('üye silinirken gelen sipariş', () => {
  let kit: Awaited<ReturnType<typeof mobileKit>>;
  let app: INestApplication, db: Client, holder: Client;
  let kiosk: ReturnType<typeof kit.a.kit.terminal>;

  const drop = (id: string) => kit.a.api.delete('/loyalty/members/' + id);
  const soon = <V>(running: Promise<V>) => Promise.race([running, new Promise<'bekliyor'>((r) => setTimeout(() => r('bekliyor'), 1500))]);
  const asked = (w: Way) => Promise.resolve(w.send()).then((r) => ({ status: r.status, body: r.body }));
  /** Silinen üyenin kimliğini gösteren adisyon ve satışlar; işaretli açık adisyonun kimliği yalnız kampanya hesabı içindir. */
  const traces = async (m: { code: string; hash: string | null }) => (await db.query(`
    SELECT 'adisyon' AS yer, customer_ref AS ref, customer_label AS label FROM pos_tickets WHERE customer_ref = ANY($1) AND (customer_erased_at IS NULL OR customer_label IS NOT NULL)
    UNION ALL SELECT 'satış', customer_ref, NULL FROM sales WHERE customer_ref = ANY($1)`, [[`c:${m.code}`, ...(m.hash ? [`p:${m.hash}`] : [])]])).rows;
  const identity = async (id: string) => (await db.query('SELECT code, phone_hash AS hash FROM loyalty_members WHERE id = $1', [id])).rows[0] as { code: string; hash: string | null };

  const ways: Record<string, () => Promise<Way>> = {
    async masa() {
      const [m, o] = [await kit.member('Masa Üyesi'), await kit.tableOrder()];
      // Günün ilk isteği: oturumun son görülmesi ve etkin üye satırı da yazılır.
      await db.query('UPDATE mobile_member_sessions SET last_seen_at = NULL WHERE member_id = $1', [m.id]);
      await db.query('DELETE FROM mobile_activity_days WHERE member_id = $1', [m.id]);
      return { name: 'masa', memberId: m.id, lock: ['pos_tickets', o.ticketId], send: () => o.link(m, 'CASHIER') };
    },
    async gelal() {
      const m = await kit.member('Gelal Üyesi');
      const o = await kit.pickup(m, { payMode: 'CASHIER' });
      return { name: 'gelal', memberId: m.id, send: o.send };
    },
    async kiosk() {
      const m = await kit.member('Kiosk Üyesi');
      const menu = (await kiosk.get('/pos/qr/kiosk').expect(200)).body;
      const s = { session: menu.session, ticketToken: menu.ticketToken };
      await kiosk.post('/pos/qr/kiosk/member/card').send({ ...s, code: m.code }).expect(200);
      const login = (await db.query('SELECT id FROM pos_kiosk_members WHERE member_id = $1', [m.id])).rows[0].id;
      const body = { ...s, requestId: randomUUID(), member: true, lines: [kit.a.line] };
      return { name: 'kiosk', memberId: m.id, lock: ['pos_kiosk_members', login], send: () => kiosk.post('/pos/qr/kiosk/order').send(body) };
    },
    async telefon() {
      const phone = uniquePhone();
      const m = (await kit.a.api.post('/loyalty/members').send({ businessId: kit.a.businessId, name: 'Telefon Üyesi', phone, consent: true }).expect(201)).body;
      await kit.a.post('/customer', { ...kit.a.customer, phone });
      const [card] = (await kit.a.post('/customers', { query: phone })).body;
      const body = kit.a.order({ customerId: card.id });
      return { name: 'telefon', memberId: m.id, lock: ['pos_customers', card.id], send: () => kit.a.t.post(kit.a.root + '/orders').send(body) };
    },
  };

  beforeAll(async () => {
    kit = await mobileKit();
    ({ app, db } = kit);
    holder = new Client({ connectionString: testEnv().ownerUrl });
    await holder.connect();
    const { a } = kit;
    const stationId = (await a.api.post('/pos/stations').send({ businessId: a.businessId, name: 'Kiosk mutfağı', isDefault: true })).body.id;
    if (stationId) await a.api.post('/pos/printers').send({ branchId: a.branchId, name: 'Kiosk mutfağı', kind: 'KDS', connection: 'NONE', stationId });
    await a.save('/menu', { ...defaults.qr, published: true, orders: true, kiosk: true, showRequestPrice: true });
    const t = await a.kit.pairedTerminal(a.owner, a.branchId, 'KIOSK');
    const profile = (await a.api.post('/pos/terminal-profiles').send({ businessId: a.businessId, name: 'Kiosk', role: 'KIOSK' }).expect(201)).body;
    await a.api.patch('/pos/terminals/' + t.id).send({ profileId: profile.id }).expect(200);
    await a.api.put(a.panel + '/kiosk').send({ memberLogin: 'BOTH' }).expect(200);
    kiosk = a.kit.terminal(t.deviceToken);
  });
  afterAll(async () => {
    await holder?.end();
    await db?.end();
    await app?.close();
  });

  it.each(Object.keys(ways))('%s: silme sürerken bekler, silme bitince kimliği yazmaz', async (key) => {
    const w = await ways[key]();
    const m = await identity(w.memberId);
    await holder.query('BEGIN');
    let running: Promise<Reply>;
    try {
      await holder.query('SELECT 1 FROM loyalty_members WHERE id = $1 FOR UPDATE', [w.memberId]);
      running = asked(w);
      expect(await soon(running)).toBe('bekliyor');
      await holder.query('UPDATE loyalty_members SET deleted_at = now(), archived_at = now(), phone = NULL, phone_hash = NULL WHERE id = $1', [w.memberId]);
      await holder.query('COMMIT');
    } catch (e) {
      await holder.query('ROLLBACK');
      throw e;
    }
    const { status } = await running;
    // Üyesi kalmayan uygulama ve kiosk siparişi reddedilir; telefon siparişi üyesiz açılır.
    expect([key, status]).toEqual([key, { masa: 401, gelal: 401, kiosk: 409, telefon: 201 }[key]]);
    expect((await traces(m)).filter((x) => key !== 'telefon' || x.ref.startsWith('c:'))).toEqual([]);
  });

  it.each(['masa', 'kiosk', 'telefon'])('%s: üyeyi kendi satırından sonra kilitler', async (key) => {
    const w = await ways[key]();
    await holder.query('BEGIN');
    let running: Promise<Reply>;
    try {
      await holder.query(`SELECT 1 FROM ${w.lock![0]} WHERE id = $1 FOR UPDATE`, [w.lock![1]]);
      running = asked(w);
      expect(await soon(running)).toBe('bekliyor');
      // Silme bu satırı tutarken üyeyi alabilmelidir; alamasaydı ikisi birbirini beklerdi.
      expect(await holder.query('SELECT 1 FROM loyalty_members WHERE id = $1 FOR UPDATE NOWAIT', [w.memberId]).then(() => true, () => false)).toBe(true);
    } finally {
      await holder.query('ROLLBACK');
    }
    expect((await running).status).toBe(201);
  });

  it('aynı anda, defalarca: kimse kilitte kalmaz, silinenin kimliği hiçbir yerde durmaz', async () => {
    for (let round = 0; round < 4; round++) {
      for (const key of Object.keys(ways)) {
        const w = await ways[key]();
        const m = await identity(w.memberId);
        const late = round % 2 ? new Promise((r) => setTimeout(r, 15 * round)) : null;
        const [removed, sent] = await Promise.all([Promise.resolve(late).then(() => drop(w.memberId)), asked(w)]);
        expect([key, removed.status]).toEqual([key, 200]);
        expect([key, sent.status < 500]).toEqual([key, true]);
        // Silinmiş numara yeniden verilmiş olabilir: telefon siparişi silmeden sonra başladıysa numara üyesiz müşterinindir.
        expect([key, (await traces(m)).filter((x) => key !== 'telefon' || x.ref.startsWith('c:'))]).toEqual([key, []]);
      }
    }
  });

  it('silme, üyeyi okumuş süren siparişi bekler', async () => {
    const m = await kit.member('Okunan Üye');
    await holder.query('BEGIN');
    await holder.query('SELECT 1 FROM loyalty_members WHERE id = $1 FOR KEY SHARE', [m.id]);
    const removed = drop(m.id).then((r) => r.status);
    const seen = await soon(removed);
    await holder.query('COMMIT');
    expect([seen, await removed]).toEqual(['bekliyor', 200]);
  });

  it('aynı üyeyle iki kiosk aynı anda sipariş verir: birbirini beklemede kalmaz', async () => {
    const m = await kit.member('Çift Kiosk');
    const orders = [];
    for (let i = 0; i < 6; i++) {
      const menu = (await kiosk.get('/pos/qr/kiosk').expect(200)).body;
      const s = { session: menu.session, ticketToken: menu.ticketToken };
      await kiosk.post('/pos/qr/kiosk/member/card').send({ ...s, code: m.code }).expect(200);
      orders.push({ ...s, requestId: randomUUID(), member: true, lines: [kit.a.line] });
    }
    expect((await Promise.all(orders.map((o) => kiosk.post('/pos/qr/kiosk/order').send(o)))).map((r) => r.status)).toEqual(orders.map(() => 201));
  });

  it('üyesi silinmiş adisyona uygulamadan sipariş bağlanır: yeni üyenin kimliği yazılır, işaret kalkar', async () => {
    const [first, next] = [await kit.member('Giden Üye'), await kit.member('Gelen Üye')];
    const o = await kit.tableOrder();
    await kit.cmd(o.ticketId, { type: 'SET_CUSTOMER', customer: first.code });
    await drop(first.id).expect(200);
    expect((await o.link(next, 'CASHIER')).body.cardLinked).toBe(true);
    expect((await db.query('SELECT customer_ref AS ref, customer_erased_at AS erased FROM pos_tickets WHERE id = $1', [o.ticketId])).rows).toEqual([{ ref: `c:${next.code}`, erased: null }]);
  });

  it('uygulamadan bağlanan yeni üye silinenin donmuş kampanyasını devralmaz: kasadaki müşteri seçimiyle aynı hesap; ödeme alınmışsa kimlik değişmez', async () => {
    const { a } = kit;
    const type = (await a.api.post('/pos/customer-types').send({ businessId: a.businessId, name: 'Kurumsal' }).expect(201)).body.id;
    await a.api.post('/pos/ops/promotions').send({ businessId: a.businessId, name: 'Kurumsala yarı', effectType: 'PERCENT', effectValue: 5000, customerTypeIds: [type] }).expect(201);
    const cash = (await a.api.get('/pos/payment-methods').query({ businessId: a.businessId }).expect(200)).body.methods.find((x: { kind: string }) => x.kind === 'CASH').id;
    const other = await kit.member('Sıradan Üye');
    const state = async (id: string) => (await kit.rows('SELECT total, customer_ref AS ref, customer_erased_at IS NOT NULL AS erased FROM pos_tickets WHERE id = $1', id))[0];
    /** Silinen üyenin kampanyası donmuş açık adisyon. */
    const frozen = async () => {
      const phone = uniquePhone();
      const m = (await a.api.post('/loyalty/members').send({ businessId: a.businessId, name: 'Kurumsal Üye', phone, consent: true }).expect(201)).body;
      await a.post('/customer', { ...a.customer, phone });
      const [card] = (await a.post('/customers', { query: phone })).body;
      await kit.rows('UPDATE pos_customers SET type_id = $1 WHERE id = $2', type, card.id);
      const o = await kit.tableOrder(2);
      const full = (await state(o.ticketId)).total;
      expect((await kit.cmd(o.ticketId, { type: 'SET_CUSTOMER', customer: phone })).status).toBe(200);
      await a.api.delete('/loyalty/members/' + m.id).expect(200);
      expect(await state(o.ticketId)).toMatchObject({ total: full / 2, erased: true });
      return { ...o, full };
    };
    const [app, till, paid] = [await frozen(), await frozen(), await frozen()];
    expect((await app.link(other, 'CASHIER').expect(201)).body.cardLinked).toBe(true);
    expect((await kit.cmd(till.ticketId, { type: 'SET_CUSTOMER', customer: other.code })).status).toBe(200);
    const linked = await state(app.ticketId);
    expect(linked).toEqual({ total: app.full, ref: 'c:' + other.code, erased: false });
    expect(linked).toEqual(await state(till.ticketId));
    // Satış kaydı ve sonraki ödeme de aynı hesaptadır.
    expect(await kit.rows('SELECT s.total, s.customer_ref AS ref FROM pos_tickets t JOIN sales s ON s.id = t.sale_id WHERE t.id = $1', app.ticketId)).toEqual([{ total: app.full, ref: 'c:' + other.code }]);
    expect((await kit.cmd(app.ticketId, { type: 'PAY', paymentMethodId: cash })).body.ticket).toMatchObject({ status: 'PAID', total: app.full });

    expect((await kit.cmd(paid.ticketId, { type: 'PAY', paymentMethodId: cash, mode: 'AMOUNT', amount: 100 })).status).toBe(200);
    const before = await state(paid.ticketId);
    expect((await paid.link(other, 'CASHIER').expect(201)).body.cardLinked).toBe(false);
    expect(await state(paid.ticketId)).toEqual(before);
  });

  it('adisyonu kilitlenmemiş satışı tutmaz: silme üyeyi beklerken kasa o satışı yazabilir', async () => {
    const m = await kit.member('Satışlı Üye');
    const { code } = await identity(m.id);
    const [one, two] = [await kit.tableOrder(), await kit.tableOrder()];
    await one.link(m, 'CASHIER');
    const second = new Client({ connectionString: testEnv().ownerUrl });
    await second.connect();
    try {
      await holder.query('BEGIN');
      await holder.query('SELECT 1 FROM pos_tickets WHERE id = $1 FOR UPDATE', [one.ticketId]);
      await second.query('BEGIN');
      await second.query('SELECT 1 FROM loyalty_members WHERE id = $1 FOR NO KEY UPDATE', [m.id]);
      const removed = drop(m.id).then((r) => r);
      expect(await soon(removed)).toBe('bekliyor');
      expect((await kit.cmd(two.ticketId, { type: 'SET_CUSTOMER', customer: code })).status).toBe(200);
      const sale = (await db.query('SELECT s.id, s.customer_ref AS ref FROM sales s JOIN pos_tickets t ON t.sale_id = s.id WHERE t.id = $1', [two.ticketId])).rows[0];
      expect(sale.ref).toBe(`c:${code}`);
      await holder.query('COMMIT');
      expect(await soon(removed)).toBe('bekliyor');
      expect(await holder.query('SELECT 1 FROM sales WHERE id = $1 FOR UPDATE NOWAIT', [sale.id]).then(() => true, () => false)).toBe(true);
      await second.query('COMMIT');
      expect((await removed).status).toBe(200);
      expect(await traces({ code, hash: null })).toEqual([]);
    } finally {
      for (const h of [holder, second]) await h.query('ROLLBACK');
      await second.end();
    }
  });

  it('silme üyeyi beklerken her denemede yeni iz yazılırsa üç denemeden sonra vazgeçer; hiçbir şey yarım kalmaz', async () => {
    const m = await kit.member('Israrlı Üye');
    const { code } = await identity(m.id);
    const orders = [await kit.tableOrder(), await kit.tableOrder(), await kit.tableOrder()];
    const lock = 'SELECT 1 FROM loyalty_members WHERE id = $1 FOR NO KEY UPDATE';
    const second = new Client({ connectionString: testEnv().ownerUrl });
    await second.connect();
    const holders = [holder, second];
    try {
      await holders[0].query('BEGIN');
      await holders[0].query(lock, [m.id]);
      const removed = drop(m.id).then((r) => r);
      for (const [i, o] of orders.entries()) {
        expect(await soon(removed)).toBe('bekliyor');
        expect((await o.link(m, 'CASHIER')).status).toBe(201);
        const [now, next] = [holders[i % 2], holders[(i + 1) % 2]];
        // Sıradaki deneme de beklesin: öteki bağlantı üyeyi silmenin arkasından ister, bu deneme geri alınınca alır.
        const queued = i < 2 ? next.query('BEGIN').then(() => next.query(lock, [m.id])) : null;
        if (queued) expect(await soon(queued)).toBe('bekliyor');
        await now.query('COMMIT');
        await queued;
      }
      const r = await removed;
      expect([r.status, r.body.code]).toEqual([503, 'BUSY']);
    } finally {
      for (const h of holders) await h.query('ROLLBACK');
      await second.end();
    }
    expect((await db.query('SELECT deleted_at FROM loyalty_members WHERE id = $1', [m.id])).rows[0].deleted_at).toBeNull();
    await drop(m.id).expect(200);
    expect(await traces({ code, hash: null })).toEqual([]);
  });
});
