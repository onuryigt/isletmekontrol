/**
 * Gece yarısından sonra nakit (docs/pos-8.md). Uygulamanın saati (Date) sahtedir,
 * zamanlayıcılar gerçektir. Veritabanının now() değeri sahte olamaz; bu yüzden
 * "şimdi" hep gerçek andır: şubenin saat dilimi, orada saat 01 olacak biçimde
 * seçilir ve kasa sahte saatle geçmişte açılır. Test günün her saatinde aynı çalışır.
 */
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { createTestApp, testEnv } from './helpers';
import { deliveryKit } from './pos-delivery-kit';
import { setup as fiscalSetup } from './pos9-kit';
import { Pos5, pos5Setup } from './pos5-kit';

jest.setTimeout(240000);

const HOUR = 3600_000;
const REAL = ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback',
  'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] as const;

/** Şu an yerel saatin `hour` olduğu sabit farklı dilim ve oradaki gün hesabı. */
function zoneAt(hour: number) {
  let offset = (hour - new Date().getUTCHours() + 24) % 24;
  if (offset > 12) offset -= 24;
  const local = (at: number) => new Date(at + offset * HOUR);
  const today = local(Date.now()).toISOString().slice(0, 10);
  /** `ago` gün önce, yerel saat `h`. */
  const at = (ago: number, h: number) => new Date(Date.parse(today + 'T00:00:00Z') - ago * 24 * HOUR + (h - offset) * HOUR);
  const day = (ago = 0) => new Date(Date.parse(today + 'T00:00:00Z') - ago * 24 * HOUR).toISOString().slice(0, 10);
  return { name: `Etc/GMT${offset > 0 ? '-' : '+'}${Math.abs(offset)}`, at, day };
}

async function during<T>(at: Date, run: () => Promise<T>): Promise<T> {
  jest.useFakeTimers({ now: at, doNotFake: [...REAL] });
  try { return await run(); } finally { jest.useRealTimers(); }
}

describe('gece yarısından sonra nakit', () => {
  const zone = zoneAt(1);
  let k: Pos5;
  let drawer: string;
  let sessionId: string;
  const pay = (kind: 'cash' | 'card' = 'cash', extra: Record<string, unknown> = {}) => ({ type: 'PAY', paymentMethodId: k.methods[kind].id, ...extra });
  const sell = async (t = k.W(), kind: 'cash' | 'card' = 'cash') => (await k.kit.cmd(t, await k.ticketWith(t, [[k.items.cay, 1]]), pay(kind))).ticket;
  const days = async () => (await k.db.query(`SELECT s.business_date::text AS day, sum(CASE WHEN s.type='RETURN' THEN -s.total ELSE s.total END)::int AS total
    FROM sales s WHERE s.branch_id=$1 AND s.status='COMPLETED' GROUP BY 1 ORDER BY 1`, [k.A.branchId])).rows;
  /** Çevrimdışı alınmış 100 TL'lik nakit satış sonradan gönderilir. */
  const offline = async (t: ReturnType<Pos5['M']>, clientAt: string) => {
    const id = randomUUID();
    const op = (body: Record<string, unknown>, version: number) => ({ kind: 'COMMAND', ticketId: id, body: { clientOpId: randomUUID(), offline: true, clientAt, version, ...body } });
    const { results } = (await t.post('/pos/replay').send({ ops: [
      { kind: 'OPEN', body: { clientOpId: randomUUID(), id, offline: true, clientAt, tempNumber: 1 } },
      op({ type: 'ADD_ITEM', menuItemId: k.items.tatli }, 1),
      op(pay('cash', { mode: 'AMOUNT', amount: 10_000, expectedRemaining: 10_000 }), 2),
    ] }).expect(200)).body;
    expect(results.map((r: any) => r.error ?? r.status)).toEqual(['ok', 'ok', 'ok']);
  };
  const setup = async (name: string) => {
    k = await pos5Setup(name, ['FINANCE'], false);
    await k.db.query('UPDATE branches SET timezone=$2 WHERE id=$1', [k.A.branchId, zone.name]);
    drawer = '/pos/drawers/' + (await k.M().get('/pos/day-end').expect(200)).body.id;
  };
  const login = async () => {
    // Gün sonu PIN'e döndürür.
    const s = await k.kit.login(k.deviceToken, k.manager.membershipId, '8642');
    return () => k.kit.terminal(k.deviceToken, s);
  };

  describe('kasa dün açıldı, bugün hâlâ açık', () => {
    let late: any;
    beforeAll(async () => {
      await setup('Gece barı');
      await during(zone.at(1, 18), async () => {
        sessionId = (await k.M().post(drawer + '/open').send({ opening: 10_000 }).expect(200)).body.id;
      });
      await during(zone.at(1, 23), async () => {
        late = await k.ticketWith(k.W(), [[k.items.kebap, 1]]);
        await sell(k.W(), 'card');
      });
    });
    afterAll(async () => k?.close());

    it('dünden açık kalan masa ve yeni satış nakit alınır, kasa açık görünür', async () => {
      const paid = (await k.kit.cmd(k.W(), late, pay())).ticket;
      expect(paid).toMatchObject({ status: 'PAID' });
      expect(String(paid.businessDate)).toContain(zone.day(1));
      expect((await sell()).status).toBe('PAID');
      expect((await k.W().get('/pos/drawers/status').expect(200)).body).toMatchObject({ open: true, expired: false, businessDate: zone.day(1) });
      expect((await k.M().get('/pos/day-end').expect(200)).body).toMatchObject({ day: zone.day(1), till: { expired: false, acceptsUntil: zone.at(-1, 0).toISOString() } });
    });

    it('ikinci terminal, iade, giriş, çıkış, gider ve cari nakdi aynı kasaya yazılır', async () => {
      const { api, pairedTerminal, terminal, login: pin } = k.kit;
      const second = await pairedTerminal(k.A, k.A.branchId, 'Kasa 2');
      const session = await pin(second.deviceToken, k.manager.membershipId, '8642');
      const two = () => terminal(second.deviceToken, session);
      const sold = await sell(two());
      await k.kit.cmd(two(), sold, { type: 'REFUND', reason: 'Hatalı tahsilat', restock: false });
      await k.M().post(drawer + '/movements').send({ kind: 'IN', amount: 700, reason: 'Bozuk para' }).expect(200);
      await k.M().post(drawer + '/movements').send({ kind: 'OUT', amount: 500, reason: 'Taksi' }).expect(200);
      const { categories } = (await k.M().get('/pos/day-end').expect(200)).body;
      await k.M().post(drawer + '/expenses').send({ categoryId: categories[0].id, amount: 300, description: 'Buz' }).expect(200);
      await api(k.A).put('/pos/ops/policy').send({ businessId: k.A.businessId, serviceChargeType: 'NONE', serviceChargeValue: 0, serviceChargeAuto: false,
        serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false, accountsEnabled: true }).expect(200);
      const party = (await k.M().post('/pos/accounts').send({ name: 'Gece müşterisi', phone: '0532 111 22 33' }).expect(200)).body;
      await k.M().post(`/pos/accounts/${party.id}/collect`).send({ amount: 900, method: 'CASH' }).expect(200);
      expect((await k.db.query(`SELECT DISTINCT business_date::text AS day FROM pos_account_entries WHERE branch_id=$1`, [k.A.branchId])).rows).toEqual([{ day: zone.day(1) }]);
    });

    it('gün sonu gece alınan bütün parayı bir kez sayar; sonraki satış ve geç gelen çevrimdışı ödeme yeni güne düşer', async () => {
      const beforeClose = new Date(Date.now() - 60_000).toISOString();
      // Nakit satış 30000 + 2000 (iade edilen 2000 sayılmaz); kart 2000.
      const cash = 10_000 + 30_000 + 2_000 + 700 - 500 - 300 + 900;
      const x = (await k.M().get('/pos/reports/x?scope=branch').expect(200)).body;
      expect(x.revenue).toBe(34_000);
      const done = (await k.M().post('/pos/day-end').send({ sessionId, cash, banks: [{ name: 'Banka', amount: 2_000 }], mobile: 0, carryOver: 5_000 }).expect(200)).body;
      expect(done).toMatchObject({ totalDiff: 0, carriedTickets: 0, system: { cash, card: 2_000 }, z: { total: 34_000 } });
      expect(await days()).toEqual([{ day: zone.day(1), total: 34_000 }]);
      expect((await k.db.query(`SELECT DISTINCT business_date::text AS day FROM pos_tickets WHERE branch_id=$1`, [k.A.branchId])).rows).toEqual([{ day: zone.day(1) }]);

      const M = await login();
      const refused = await k.kit.cmd(M(), await k.ticketWith(M(), [[k.items.cay, 1]]), pay(), 409);
      expect(refused).toMatchObject({ code: 'DRAWER_REQUIRED', reason: 'NOT_OPENED' });
      expect((await M().get('/pos/day-end').expect(200)).body).toMatchObject({ day: zone.day(), session: null, closed: false, suggested: 5_000 });
      sessionId = (await M().post(drawer + '/open').send({ opening: 5_000 }).expect(200)).body.id;
      await sell(M());

      await offline(M(), beforeClose);
      expect(await days()).toEqual([{ day: zone.day(1), total: 34_000 }, { day: zone.day(), total: 12_000 }]);
      const next = (await M().get('/pos/reports/x?scope=branch').expect(200)).body;
      expect(next).toMatchObject({ revenue: 12_000 });
      const closing = await k.db.query(`SELECT business_date::text AS day, counted_cash FROM cash_closings WHERE branch_id=$1`, [k.A.branchId]);
      expect(closing.rows).toEqual([{ day: zone.day(1), counted_cash: cash }]);

      // Kapanan kasanın gününde tarihlenen para da reddedilir.
      const open = (await k.db.query(`SELECT id FROM pos_tickets WHERE branch_id=$1 AND status='OPEN' LIMIT 1`, [k.A.branchId])).rows[0];
      await expect(k.db.query(`INSERT INTO pos_ticket_payments (id,account_id,ticket_id,payment_method_id,kind,name,amount,status,source,settled_at)
        SELECT gen_random_uuid(),$1,$2,$3,'CASH','Nakit',1,'SUCCESS','MANUAL',$4::timestamptz AT TIME ZONE 'UTC'`, [k.A.accountId, open.id, k.methods.cash.id, beforeClose]))
        .rejects.toThrow('POS8_DAY_CLOSED:' + zone.day(1));
    });
  });

  describe('kasa üç gün önce açık unutuldu', () => {
    let forgotten: any;
    beforeAll(async () => {
      await setup('Unutulan kasa');
      await during(zone.at(3, 12), async () => {
        sessionId = (await k.M().post(drawer + '/open').send({ opening: 0 }).expect(200)).body.id;
        forgotten = await k.ticketWith(k.W(), [[k.items.kebap, 1]]);
      });
      // Adisyonun açılış anını veritabanı istemcisi gerçek saatten yazar.
      await k.db.query('UPDATE pos_tickets SET opened_at=$2 WHERE id=$1', [forgotten.id, zone.at(3, 12)]);
    });
    afterAll(async () => k?.close());

    it('nakit almaz; neden, gün ve yapılacak iş yanıtta yazar', async () => {
      const expired = { code: 'DRAWER_REQUIRED', reason: 'EXPIRED', businessDate: zone.day(3) };
      const refused = await k.kit.cmd(k.W(), forgotten, pay(), 409);
      expect(refused).toMatchObject(expired);
      expect(refused.message).toContain(zone.day(3).split('-').reverse().join('.'));
      expect(refused.message).toContain('gün sonunu alın');
      expect((await k.M().post(drawer + '/movements').send({ kind: 'IN', amount: 100, reason: 'Bozuk' }).expect(409)).body).toMatchObject(expired);
      expect((await k.M().post(drawer + '/open').send({ opening: 0 }).expect(409)).body).toMatchObject({ code: 'ALREADY_OPEN', expired: true, businessDate: zone.day(3), cashier: 'Mine Müdür' });
      expect((await k.W().get('/pos/drawers/status').expect(200)).body).toMatchObject({ open: false, expired: true, businessDate: zone.day(3) });
      const { results } = (await k.W().post('/pos/replay').send({ ops: [{ kind: 'COMMAND', ticketId: forgotten.id,
        body: { clientOpId: randomUUID(), version: forgotten.version, offline: true, clientAt: new Date().toISOString(), ...pay('cash', { mode: 'AMOUNT', amount: 30_000, expectedRemaining: 30_000 }) } }] }).expect(200)).body;
      expect(results[0].error).toMatchObject({ status: 409, code: 'DRAWER_REQUIRED', details: { reason: 'EXPIRED', businessDate: zone.day(3) } });
      const english = await k.W().post(`/pos/tickets/${forgotten.id}/commands`).set('Accept-Language', 'en').send({ clientOpId: randomUUID(), version: forgotten.version, ...pay() });
      expect(english.body.message).toContain('The register has been open since');
    });

    it('gün sonu açık masayı beklemez; masa yeni kasada bir kez tahsil edilir', async () => {
      const done = (await k.M().post('/pos/day-end').send({ sessionId, cash: 0, banks: [], mobile: 0, carryOver: 0 }).expect(200)).body;
      expect(done).toMatchObject({ carriedTickets: 1, z: { total: 0 } });
      const M = await login();
      await M().post(drawer + '/open').send({ opening: 0 }).expect(200);
      const fresh = (await M().get('/pos/tickets/' + forgotten.id).expect(200)).body;
      const paid = (await k.kit.cmd(M(), fresh.ticket ?? fresh, pay())).ticket;
      expect(paid.status).toBe('PAID');
      expect(await days()).toEqual([{ day: zone.day(), total: 30_000 }]);
      expect((await M().get('/pos/reports/x?scope=branch').expect(200)).body.revenue).toBe(30_000);
      // Kasa açılmamış dünden gelen çevrimdışı nakit, parasını sayan bugünkü kasanın gününe yazılır.
      await offline(M(), zone.at(1, 23).toISOString());
      expect(await days()).toEqual([{ day: zone.day(), total: 40_000 }]);
      // Süren günde açık adisyon yine gün sonunu durdurur.
      await k.ticketWith(M(), [[k.items.cay, 1]]);
      const s = (await M().get('/pos/day-end').expect(200)).body.session;
      expect((await M().post('/pos/day-end').send({ sessionId: s.id, cash: 40_000, banks: [], mobile: 0, carryOver: 0 }).expect(409)).body.code).toBe('OPEN_TICKETS');
    });
  });

  describe('kapanış anı', () => {
    beforeEach(async () => {
      await setup('Gece kapanışı');
      await during(zone.at(1, 18), async () => {
        sessionId = (await k.M().post(drawer + '/open').send({ opening: 0 }).expect(200)).body.id;
      });
    });
    afterEach(async () => k?.close());
    const end = (t: ReturnType<Pos5['M']>, cash: number, reason?: string) =>
      t.post('/pos/day-end').send({ sessionId, cash, banks: [], mobile: 0, carryOver: 0, reason });

    it('sonradan alınan mali Z yalnız kapanan kasanın fişlerini sayar', async () => {
      const fiscal = await fiscalSetup(k);
      await fiscal.pay(await fiscal.sale());
      await fiscal.set('OFFLINE');
      const closed = (await end(k.M(), 2_000).expect(200)).body;
      expect(closed.fiscalZ).toMatchObject({ status: 'ERROR', expected: 2_000 });
      expect(+new Date(closed.fiscalZ.to)).toBeLessThanOrEqual(Date.now());
      await fiscal.set('OK');
      const M = await login();
      await M().post(drawer + '/open').send({ opening: 0 }).expect(200);
      await sell(M());
      const z = (await k.kit.api(k.A).post(`/pos-admin/drawers/${k.A.branchId}/sessions/${sessionId}/z`).send({}).expect(200)).body;
      expect(z).toMatchObject({ status: 'OK', expected: 2_000, amount: 2_000, difference: 0 });
    });

    it('kapanışla aynı anda gelen nakit ya bu kasada sayılır ya da reddedilir', async () => {
      await k.kit.api(k.A).put('/pos/ops/policy').send({ businessId: k.A.businessId, serviceChargeType: 'NONE', serviceChargeValue: 0, serviceChargeAuto: false,
        serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false, accountsEnabled: true }).expect(200);
      const party = (await k.M().post('/pos/accounts').send({ name: 'Eşzamanlı müşteri' }).expect(200)).body;
      const wait = (ms: number) => new Promise(done => setTimeout(done, ms));
      const collects = Array.from({ length: 24 }, async (_, i) => {
        await wait(i * 20);
        return k.M().post(`/pos/accounts/${party.id}/collect`).send({ amount: 100, method: 'CASH' });
      });
      await wait(200);
      const closed = (await end(k.M(), 0, 'Eşzamanlı deneme').expect(200)).body;
      const answers = await Promise.all(collects);
      const taken = answers.filter(r => r.status === 200).length;
      // Kapanış kasiyerin oturumunu da bitirir; sonra ulaşan istek 401 alır. Hiçbir ret kayıt bırakmaz (aşağıda sayılır).
      for (const r of answers.filter(a => a.status !== 200)) {
        expect([[409, 'DAY_CLOSED'], [409, 'DRAWER_REQUIRED'], [401, 'POS_SESSION_REQUIRED']]).toContainEqual([r.status, r.body.code]);
      }
      expect(closed.system.cash).toBe(taken * 100);
      const { rows } = await k.db.query(`SELECT e.business_date::text AS day, count(*)::int AS n, bool_and(e.created_at < s.covers_until) AS inside
        FROM pos_account_entries e JOIN pos_drawer_sessions s ON s.id=$2 WHERE e.branch_id=$1 GROUP BY 1`, [k.A.branchId, sessionId]);
      expect(rows).toEqual(taken ? [{ day: zone.day(1), n: taken, inside: true }] : []);
    });
  });

  it('süresi dolan kasada bir kısmı ödenmiş masanın parası iki günde birer kez sayılır', async () => {
    await setup('Kısmi ödeme');
    try {
      // Nakit kapısı veritabanının saatine bakar: kısmi ödeme şimdi alınır, sonra kasayla birlikte üç gün geriye taşınır.
      sessionId = (await k.M().post(drawer + '/open').send({ opening: 0 }).expect(200)).body.id;
      const table = (await k.kit.cmd(k.M(), await k.ticketWith(k.M(), [[k.items.kebap, 1]]), pay('cash', { mode: 'AMOUNT', amount: 10_000 }))).ticket;
      await k.db.query('UPDATE pos_drawer_sessions SET business_date=$2, opened_at=$3 WHERE id=$1', [sessionId, zone.day(3), zone.at(3, 11)]);
      await k.db.query('UPDATE pos_tickets SET opened_at=$2 WHERE id=$1', [table.id, zone.at(3, 12)]);
      await k.db.query('UPDATE pos_ticket_payments SET settled_at=$2, created_at=$2 WHERE ticket_id=$1', [table.id, zone.at(3, 13)]);
      const end = (t: ReturnType<Pos5['M']>, id: string, cash: number) => t.post('/pos/day-end').send({ sessionId: id, cash, banks: [], mobile: 0, carryOver: 0 }).expect(200);
      const first = (await end(k.M(), sessionId, 10_000)).body;
      expect(first).toMatchObject({ totalDiff: 0, carriedTickets: 1, z: { total: 0, cashTotal: 10_000 } });
      const M = await login();
      const next = (await M().post(drawer + '/open').send({ opening: 0 }).expect(200)).body.id;
      expect((await k.kit.cmd(M(), table, pay())).ticket.status).toBe('PAID');
      expect((await end(M(), next, 20_000)).body).toMatchObject({ totalDiff: 0, z: { total: 30_000, cashTotal: 20_000 } });
      expect(await days()).toEqual([{ day: zone.day(), total: 30_000 }]);
    } finally { await k.close(); }
  });

  it('gece yarısından sonra teslim edilen paketin nakdi dünkü kasaya yazılır', async () => {
    const app = await createTestApp();
    const db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    try {
      const a = await deliveryKit(app, 'Gece paketi');
      await db.query('UPDATE branches SET timezone=$2 WHERE id=$1', [a.branchId, zone.name]);
      await db.query('UPDATE pos_drawer_sessions SET business_date=$2, opened_at=$3 WHERE branch_id=$1', [a.branchId, zone.day(1), zone.at(1, 18)]);
      const { id } = (await a.post('/orders', a.order())).body;
      await a.act(id, 'approve', { minutes: 10 });
      await a.act(id, 'prepared');
      await a.act(id, 'deliver');
      const { rows } = await db.query(`SELECT p.source, p.amount, t.business_date::text AS day FROM pos_ticket_payments p JOIN pos_tickets t ON t.id=p.ticket_id WHERE t.branch_id=$1`, [a.branchId]);
      expect(rows).toEqual([{ source: 'DELIVERY', amount: 10_000, day: zone.day(1) }]);
    } finally { await db.end(); await app.close(); }
  });
});
