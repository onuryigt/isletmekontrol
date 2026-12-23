/**
 * Kurye vardiyası kapanırken ödeme düzeltmesi ve ekranda onaylanan vardiya ile
 * tutarın zor durumları. Sıra şansa bırakılmaz: bir satır ayrı bağlantıdan
 * kilitlenir, ilk istek o satırda beklerken ikincisi gönderilir.
 */
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { defaults } from '../src/pos/delivery/settings';
import { createTestApp, testEnv } from './helpers';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';

jest.setTimeout(240000);

type Answer = { status: number; body: any };
type Terminal = DeliveryKit['t'];

describe('kurye devri ve ödeme düzeltmesi', () => {
  let app: INestApplication;
  let db: Client;
  let holder: Client;
  let a: DeliveryKit;
  let where: { customerId: string; addressId: string };
  const root = '/pos/terminal/delivery';

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    holder = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    await holder.connect();
  });
  afterAll(async () => { await holder?.end(); await db?.end(); await app?.close(); });

  beforeEach(async () => {
    a = await deliveryKit(app, 'Kurye düzeltme');
    await a.save('/settings', { ...defaults.branch, assign: true, couriers: [a.membershipId] });
    where = await a.address();
  });
  afterEach(() => holder.query('ROLLBACK'));

  const open = async (membershipId = a.membershipId) => (await a.post('/shift/open', { membershipId })).body.id as string;
  const delivered = async (shiftId: string, paymentChannel: string) => {
    const { id } = (await a.post('/orders', a.order({ ...where, orderType: 'DELIVERY', paymentChannel }))).body;
    await a.act(id, 'approve', { minutes: 15 });
    await a.act(id, 'prepared');
    await a.act(id, 'call', { shiftId });
    await a.act(id, 'handover');
    await a.act(id, 'deliver');
    return id as string;
  };
  const send = (body: object, t: Terminal = a.t): Promise<Answer> =>
    t.post(root + '/shift/close').send({ membershipId: a.membershipId, ...body }).then((r: Answer) => r);
  const correct = (id: string, paymentChannel: string): Promise<Answer> =>
    a.api.post(`${a.panel}/history/${id}/payment`).send({ paymentChannel }).then((r: Answer) => r);
  const row = async (id: string) => (await db.query('SELECT cash, closed_at IS NOT NULL AS closed, closed_at FROM pos_courier_shifts WHERE id=$1', [id])).rows[0];
  /** Tahsilat satırı, satış ödemesi ve sipariş aynı yöntemi göstermeli. */
  const methods = async (id: string) => (await db.query(`SELECT d.payment_channel AS channel, p.kind::text AS ticket, s.method::text AS sale
    FROM pos_deliveries d JOIN pos_tickets t ON t.id=d.ticket_id JOIN pos_ticket_payments p ON p.ticket_id=t.id AND p.status='SUCCESS'
    JOIN sale_payments s ON s.sale_id=t.sale_id WHERE d.id=$1`, [id])).rows;
  const waiting = async () => (await db.query(`SELECT count(*)::int AS n FROM pg_stat_activity
    WHERE datname=current_database() AND wait_event_type='Lock'`)).rows[0].n as number;
  const until = async (ready: () => boolean | Promise<boolean>) => {
    for (let i = 0; i < 400; i++) {
      if (await ready()) return;
      await new Promise(r => setTimeout(r, 20));
    }
    throw new Error('Beklenen sıra kurulamadı.');
  };
  /** Satır kilitliyken ilk isteği bekletir, ikincisi yanıtlanınca ya da o da bekleyince kilidi bırakır. */
  const forced = async (lock: string, id: string, first: () => Promise<Answer>, second: () => Promise<Answer>) => {
    await holder.query('BEGIN');
    await holder.query(lock, [id]);
    const one = first();
    await until(async () => await waiting() === 1);
    let answered = false;
    const two = second().finally(() => { answered = true; });
    await until(async () => answered || await waiting() === 2);
    await holder.query('ROLLBACK');
    return Promise.all([one, two]);
  };
  const PAYMENT = 'SELECT p.id FROM pos_ticket_payments p JOIN pos_deliveries d ON d.ticket_id=p.ticket_id WHERE d.id=$1 FOR UPDATE OF p';
  const SHIFT = 'SELECT id FROM pos_courier_shifts WHERE id=$1 FOR UPDATE';

  describe.each([['CASH', 'CARD', 20_000, 10_000], ['CARD', 'CASH', 10_000, 20_000]])('%s yerine %s', (from, to, before, after) => {
    let shift: string;
    let order: string;
    beforeEach(async () => {
      shift = await open();
      await delivered(shift, 'CASH');
      order = await delivered(shift, from);
      expect(await row(shift)).toMatchObject({ cash: before, closed: false });
    });

    it('düzeltme sürerken gelen kapanış yeni tutarı devralır', async () => {
      const [fixed, closed] = await forced(PAYMENT, order, () => correct(order, to), () => send({}));
      expect([fixed.status, closed.status]).toEqual([200, 201]);
      expect(closed.body).toMatchObject({ id: shift, cash: after });
      expect(await row(shift)).toMatchObject({ cash: after, closed: true });
      expect(await methods(order)).toEqual([{ channel: to, ticket: to, sale: to }]);
    });

    it('düzeltme sürerken eski tutar onaylandıysa vardiya kapanmaz', async () => {
      const [fixed, closed] = await forced(PAYMENT, order, () => correct(order, to), () => send({ shiftId: shift, expectedCash: before }));
      expect(fixed.status).toBe(200);
      expect(closed).toMatchObject({ status: 409, body: { code: 'POS_COURIER_SHIFT_CHANGED' } });
      expect(await row(shift)).toMatchObject({ cash: after, closed: false });
      expect((await send({ shiftId: shift, expectedCash: after })).status).toBe(201);
    });

    it('kapanış sürerken gelen düzeltme reddedilir, hiçbir kayıt değişmez', async () => {
      const [closed, fixed] = await forced(SHIFT, shift, () => send({ shiftId: shift, expectedCash: before }), () => correct(order, to));
      expect(closed).toMatchObject({ status: 201, body: { id: shift, cash: before } });
      expect(fixed).toMatchObject({ status: 409, body: { code: 'DELIVERY_PAYMENT_LOCKED' } });
      expect(await row(shift)).toMatchObject({ cash: before, closed: true });
      expect(await methods(order)).toEqual([{ channel: from, ticket: from, sale: from }]);
      expect(await send({ shiftId: shift, expectedCash: before })).toMatchObject({ status: 201, body: { alreadyClosed: true } });
    });
  });

  it('teslim, düzeltme ve kapanış birlikte gelince kilitlenme olmaz, vardiya nakdi tahsilatla tutar', async () => {
    for (let turn = 0; turn < 4; turn++) {
      const shift = await open();
      const orders = await Promise.all(['CASH', 'CARD', 'CASH'].map(kind => delivered(shift, kind)));
      const answers = await Promise.all([
        correct(orders[0], 'CARD'), correct(orders[1], 'CASH'), correct(orders[2], 'CARD'), send({}), correct(orders[0], 'CASH'), correct(orders[1], 'CARD'),
      ]);
      expect(answers[3].status).toBe(201);
      for (const r of answers) expect([200, 201, 409]).toContain(r.status);
      const [{ cash }] = (await db.query(`SELECT coalesce(sum(p.amount) FILTER (WHERE p.kind='CASH'),0)::int AS cash FROM pos_deliveries d
        JOIN pos_ticket_payments p ON p.ticket_id=d.ticket_id AND p.status='SUCCESS' WHERE d.shift_id=$1`, [shift])).rows;
      expect(await row(shift)).toMatchObject({ cash, closed: true });
      expect(answers[3].body.cash).toBe(cash);
    }
  });

  describe('ekranda onaylanan vardiya ve tutar', () => {
    it('tutar arada düzeltildiyse eski onay geçmez, düzeltme geri alınırsa geçer', async () => {
      const shift = await open();
      const order = await delivered(shift, 'CASH');
      expect((await correct(order, 'CARD')).status).toBe(200);
      expect(await send({ shiftId: shift, expectedCash: 10_000 })).toMatchObject({ status: 409, body: { code: 'POS_COURIER_SHIFT_CHANGED' } });
      expect((await correct(order, 'CASH')).status).toBe(200);
      expect(await send({ shiftId: shift, expectedCash: 10_000 })).toMatchObject({ status: 201, body: { cash: 10_000 } });
    });

    it('sıfır tutar da denetlenir', async () => {
      const shift = await open();
      const order = await delivered(shift, 'CARD');
      expect((await correct(order, 'CASH')).status).toBe(200);
      expect((await send({ shiftId: shift, expectedCash: 0 })).status).toBe(409);
      expect((await correct(order, 'CARD')).status).toBe(200);
      expect(await send({ shiftId: shift, expectedCash: 0 })).toMatchObject({ status: 201, body: { cash: 0 } });
      const next = await open();
      expect(await send({ shiftId: shift, expectedCash: 0 })).toMatchObject({ status: 201, body: { id: shift, alreadyClosed: true } });
      expect(await row(next)).toMatchObject({ closed: false });
    });

    it('alanlardan yalnız biri gelirse yalnız o denetlenir', async () => {
      const first = await open();
      await delivered(first, 'CASH');
      expect((await send({ expectedCash: 0 })).status).toBe(409);
      expect(await send({ expectedCash: 10_000 })).toMatchObject({ status: 201, body: { id: first } });
      // Açık vardiya yokken yalnız tutar bilinen bir kapanışı bulamaz.
      expect((await send({ expectedCash: 10_000 })).status).toBe(409);
      const next = await open();
      expect(await send({ shiftId: first })).toMatchObject({ status: 201, body: { id: first, alreadyClosed: true } });
      expect(await row(next)).toMatchObject({ closed: false });
      expect(await send({ shiftId: next })).toMatchObject({ status: 201, body: { id: next, cash: 0 } });
      // Boş (null) gönderilen alan onay sayılmaz.
      const last = await open();
      expect((await send({ shiftId: last, expectedCash: null })).status).toBe(409);
      expect(await row(last)).toMatchObject({ closed: false });
    });

    it('başka şubenin vardiyası kapanmaz ve içeriği dönmez', async () => {
      const mine = await open();
      const b = await deliveryKit(app, 'Başka hesap');
      await b.save('/settings', { ...defaults.branch, assign: true, couriers: [b.membershipId] });
      const theirs = (await b.post('/shift/open', { membershipId: b.membershipId })).body.id as string;
      const branch = (await a.api.post('/branches').send({ businessId: a.businessId, name: 'İkinci şube' }).expect(201)).body.id as string;
      const [{ id: sibling }] = (await db.query(`INSERT INTO pos_courier_shifts(id,account_id,branch_id,membership_id,name,cash,closed_at)
        VALUES(gen_random_uuid(),$1,$2,$3,'Öteki',700,now()) RETURNING id`, [a.accountId, branch, a.membershipId])).rows;
      for (const shiftId of [theirs, sibling]) {
        const r = await send({ shiftId });
        expect(r).toMatchObject({ status: 409, body: { code: 'POS_COURIER_SHIFT_CHANGED' } });
        expect(r.body).not.toHaveProperty('cash');
      }
      expect(await row(theirs)).toMatchObject({ closed: false });
      expect(await row(mine)).toMatchObject({ closed: false });
    });

    it('yönetici olmayan kurye başkasının vardiya kimliğiyle ne kapatır ne okur', async () => {
      await a.api.post('/roles').send({ name: 'Yalnız kurye', permissions: [{ permission: 'POS_SELL', scope: 'BRANCH' }] }).expect(201);
      const rider = await a.kit.invite('Yalnız kurye', [{ branchId: a.branchId }], 'Yalın Kurye');
      await a.api.put(`/pos/staff/${rider.membershipId}/pin`).send({ pin: '9753' }).expect(200);
      await a.save('/settings', { ...defaults.branch, assign: true, couriers: [a.membershipId, rider.membershipId] });
      const theirs = await open(), mine = await open(rider.membershipId);
      await delivered(theirs, 'CASH');
      await delivered(mine, 'CASH');
      const phone = await a.kit.pairedTerminal(a.owner, a.branchId, 'Kurye telefonu');
      const r = a.kit.terminal(phone.deviceToken, await a.kit.login(phone.deviceToken, rider.membershipId, '9753'));
      expect((await send({ shiftId: theirs, expectedCash: 10_000 }, r)).status).toBe(403);
      expect((await send({ shiftId: mine, expectedCash: 10_000 }, r)).status).toBe(403);
      const wrong = await send({ membershipId: rider.membershipId, shiftId: theirs, expectedCash: 10_000 }, r);
      expect(wrong).toMatchObject({ status: 409, body: { code: 'POS_COURIER_SHIFT_CHANGED' } });
      expect(await row(theirs)).toMatchObject({ closed: false });
      expect(await row(mine)).toMatchObject({ closed: false });
      expect((await send({ shiftId: theirs })).status).toBe(201);
      expect((await send({ membershipId: rider.membershipId, shiftId: theirs }, r)).status).toBe(409);
      expect(await send({ membershipId: rider.membershipId, shiftId: mine, expectedCash: 10_000 }, r)).toMatchObject({ status: 201, body: { id: mine } });
    });
  });
});
