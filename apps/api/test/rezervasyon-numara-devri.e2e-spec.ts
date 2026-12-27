/**
 * Telefon numarası el değiştirince üye silme (KVKK): silinenin izi temizlenir, numaranın yeni sahibinin adisyonuna,
 * puanına, notuna ve engeline dokunulmaz. Ayrıca aynı üyenin eşzamanlı ödemeleri birbirini kilitlemez. Gerçek PostgreSQL ile.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';
import { codes, raceKit } from './yaris-kit';

jest.setTimeout(240_000);

const dayAfter = (days: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date(Date.now() + days * 86_400_000));

describe('numara el değiştirince üye silme', () => {
  let app: INestApplication, A: SignedUp, db: Client, holder: Client, manager: Person;
  let device: string, session: string, cash: string, loyal: string, item: string;
  const T: string[] = [];
  const { api, invite, pairedTerminal, terminal, login, cmd } = posKit(() => app, () => A);
  const { race, row } = raceKit(() => db, () => holder);
  const M = () => terminal(device, session);
  const R = '/pos/terminal/reservations';
  let phones = 0;
  const phone = () => '0534' + String(6660000 + ++phones);

  const member = async (p: string, name: string) => (await api(A).post('/loyalty/members').send({ businessId: A.businessId, name, phone: p, consent: true }).expect(201)).body;
  const change = (id: string, p: string) => api(A).patch('/loyalty/members/' + id).send({ phone: p }).expect(200);
  const drop = (id: string) => api(A).delete('/loyalty/members/' + id).expect(200);
  const ticketOf = async (id: string) => (await M().get('/pos/tickets/' + id).expect(200)).body;
  const open = async () => (await M().post('/pos/tickets').send({ clientOpId: randomUUID(), tableId: T.pop() }).expect(200)).body.ticket;
  const add = async (t: any, quantity = 1) => (await cmd(M(), t, { type: 'ADD_ITEM', menuItemId: item, quantity })).ticket;
  const choose = async (t: any, customer: string) => (await cmd(M(), t, { type: 'SET_CUSTOMER', customer })).ticket;
  const send = (t: { id: string; version: number }, body: object) => M().post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: t.version, ...body });
  const pay = async (id: string) => (await cmd(M(), await ticketOf(id), { type: 'PAY', paymentMethodId: cash })).ticket;
  const spend = { type: 'PAY', mode: 'AMOUNT', amount: 1_000 };
  const adjust = (id: string, points: number) => api(A).post(`/loyalty/members/${id}/adjust`).send({ points, note: 'Açılış' }).expect((r) => expect(r.status).toBeLessThan(300));
  const refs = async (id: string) => (await db.query('SELECT t.customer_ref AS ticket, s.customer_ref AS sale, t.customer_label AS label FROM pos_tickets t LEFT JOIN sales s ON s.id = t.sale_id WHERE t.id = $1', [id])).rows[0];
  const points = async (id: string) => (await db.query('SELECT balance, earned_total AS earned, visit_count AS visits FROM loyalty_members WHERE id = $1', [id])).rows[0];
  const mine = { ticket: expect.stringMatching(/^p:/), sale: expect.stringMatching(/^p:/) };
  /** Satışı yeniden yazdırır: yeniden açılır, ödeme silinir, nakit alınır. */
  const repay = async (id: string) => {
    const again = (await cmd(M(), await ticketOf(id), { type: 'REOPEN', reason: 'Ödeme düzeltme' })).ticket;
    await cmd(M(), again, { type: 'PAYMENT_VOID', paymentId: again.payments.find((p: any) => p.status === 'SUCCESS').id, reason: 'Yanlış yöntem' });
    await pay(id);
  };
  /** Adisyon açıkken numara eski üyeden yeni üyeye geçer. */
  const handover = async (before?: (t: any, p: string) => Promise<unknown>) => {
    const p = phone();
    const old = await member(p, 'Eski Sahip');
    const t = await add(await open());
    await before?.(t, p);
    await change(old.id, phone());
    return { p, old, t, heir: await member(p, 'Yeni Sahip') };
  };

  beforeAll(async () => {
    app = await createTestApp();
    [db, holder] = [new Client({ connectionString: testEnv().ownerUrl }), new Client({ connectionString: testEnv().ownerUrl })];
    await Promise.all([db.connect(), holder.connect()]);
    A = await signup(app, 'Devirli Lokanta');
    for (const m of ['POS', 'LOYALTY']) await api(A).put('/modules/' + m).send({ enabled: true }).expect(200);
    manager = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Mine Müdür');
    await api(A).put(`/pos/staff/${manager.membershipId}/pin`).send({ pin: '8642' }).expect(200);
    item = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Çay', price: 2_000, taxRateBp: 1000 }).expect(201)).body.id;
    const areaId = (await api(A).post('/pos/areas').send({ branchId: A.branchId, name: 'Salon', gridRows: 16 }).expect(201)).body.id;
    const tables = Array.from({ length: 80 }, (_, i) => ({ name: `M${i + 1}`, shape: 'RECT', x: i % 10, y: Math.floor(i / 10), w: 1, h: 1, rotation: 0, seats: 4 }));
    T.push(...(await api(A).put(`/pos/areas/${areaId}/layout`).send({ layoutVersion: 1, tables, fixtures: [] }).expect(200)).body.tables.map((t: { id: string }) => t.id));
    device = (await pairedTerminal(A, A.branchId, 'Salon 1')).deviceToken;
    session = await login(device, manager.membershipId, '8642');
    cash = (await api(A).get('/pos/payment-methods').query({ businessId: A.businessId }).expect(200)).body.methods.find((m: any) => m.kind === 'CASH').id;
    await api(A).put('/loyalty/program').send({ businessId: A.businessId, active: true, name: 'Kart', type: 'POINTS', earnRateBp: 500 }).expect(200);
    loyal = (await api(A).post('/pos/payment-methods').send({ businessId: A.businessId, kind: 'LOYALTY', name: 'Sadakat' }).expect(201)).body.id;
  });
  afterAll(async () => {
    await db?.end();
    await holder?.end();
    await app?.close();
  });

  describe('adisyon numara değişmeden önce açıldı, müşteri sonra yazıldı', () => {
    it('eski üye silinince yeni üyenin satış bağı ve puanı durur; satış yeniden yazılınca da', async () => {
      const { p, old, t, heir } = await handover();
      await choose(t, p);
      await pay(t.id);
      const before = [await refs(t.id), await points(heir.id)];
      expect(before).toEqual([{ ...mine, label: expect.stringContaining('Yeni S.') }, { balance: 100, earned: 100, visits: 1 }]);
      await drop(old.id);
      expect([await refs(t.id), await points(heir.id)]).toEqual(before);
      await repay(t.id);
      expect([await refs(t.id), await points(heir.id)]).toEqual(before);
    });

    it('yeni üye silinince kendi adı ve numarası gider; aynı numara yeniden seçilmişse de', async () => {
      const { p, t, heir, old } = await handover((x, q) => choose(x, q));
      expect((await refs(t.id)).label).toContain('Eski S.');
      await choose(await ticketOf(t.id), p);
      await pay(t.id);
      await drop(heir.id);
      expect(await refs(t.id)).toEqual({ ticket: null, sale: null, label: null });
      await drop(old.id);
    });

    it('iki üyenin de izi olan satış: silinenin adı gider, ötekinin puanı kalır', async () => {
      // Müşteri eski üye olarak seçildi, adisyon numara değiştikten sonra kapandı: puan numaranın yeni sahibine yazıldı.
      const { old, t, heir } = await handover((x, q) => choose(x, q));
      await pay(t.id);
      expect((await points(heir.id)).balance).toBe(100);
      await drop(old.id);
      expect(await refs(t.id)).toEqual({ ...mine, label: null });
      await repay(t.id);
      expect((await points(heir.id)).balance).toBe(100);
    });

    it('kapanmış satışın puanı numara devredilse de eski sahibinde kalır; yeniden seçilen müşteri geçerlidir', async () => {
      const p = phone();
      const old = await member(p, 'Eski Sahip');
      const close = async (quantity: number) => pay((await add(await choose(await open(), p), quantity)).id);
      const refunded = await close(2), again = await close(1), chosen = await close(1);
      expect(await points(old.id)).toEqual({ balance: 400, earned: 400, visits: 3 });
      await change(old.id, phone());
      const heir = await member(p, 'Yeni Sahip');
      // İade yalnız eski sahibinin puanını, iade edilen kadar düşer.
      await cmd(M(), refunded, { type: 'REFUND', lines: [{ lineId: refunded.lines[0].id, quantity: 1 }], reason: 'Müşteri iade etti' });
      expect([(await points(old.id)).balance, (await points(heir.id)).balance]).toEqual([300, 0]);
      await repay(again.id);
      expect([(await points(old.id)).balance, (await points(heir.id)).balance]).toEqual([300, 0]);
      // Kasiyer yeniden açılan adisyonda müşteriyi yeniden seçerse adisyon numaranın bugünkü sahibinindir.
      let t = (await cmd(M(), await ticketOf(chosen.id), { type: 'REOPEN', reason: 'Ödeme düzeltme' })).ticket;
      t = (await cmd(M(), t, { type: 'PAYMENT_VOID', paymentId: t.payments[0].id, reason: 'Yanlış yöntem' })).ticket;
      await choose(t, p);
      await pay(t.id);
      expect([(await points(old.id)).balance, (await points(heir.id)).balance]).toEqual([200, 100]);
    });

    it('kesintide yapılıp sonradan işlenen satışta da puan eski sahibinde kalır: iade, yeniden açma, yeniden seçme', async () => {
      const p = phone();
      const old = await member(p, 'Eski Sahip');
      const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
      const offline = async () => {
        const id = randomUUID();
        const op = (version: number, minutes: number, body: object) => ({ kind: 'COMMAND', ticketId: id, body: { clientOpId: randomUUID(), version, offline: true, clientAt: ago(minutes), ...body } });
        const ops = [
          { kind: 'OPEN', body: { clientOpId: randomUUID(), id, tableId: T.pop(), offline: true, clientAt: ago(9) } },
          op(1, 8, { type: 'ADD_ITEM', menuItemId: item, quantity: 2 }), op(2, 7, { type: 'SET_CUSTOMER', customer: p }), op(3, 6, { type: 'PAY', paymentMethodId: cash, mode: 'FULL' }),
        ];
        const { results } = (await M().post('/pos/replay').send({ ops }).expect(200)).body;
        expect(results.map((r: any) => r.status)).toEqual(['ok', 'ok', 'ok', 'ok']);
        return ticketOf(id);
      };
      const refunded = await offline(), again = await offline(), chosen = await offline();
      expect((await points(old.id)).balance).toBe(600);
      await change(old.id, phone());
      const heir = await member(p, 'Yeni Sahip');
      const both = async () => [(await points(old.id)).balance, (await points(heir.id)).balance];
      await cmd(M(), refunded, { type: 'REFUND', lines: [{ lineId: refunded.lines[0].id, quantity: 1 }], reason: 'Müşteri iade etti' });
      expect(await both()).toEqual([500, 0]);
      await repay(again.id);
      await repay(again.id);
      expect(await both()).toEqual([500, 0]);
      // Yeniden seçilen müşteri numaranın bugünkü sahibidir; numara bir daha devredilse de puanı onda kalır.
      let t = (await cmd(M(), await ticketOf(chosen.id), { type: 'REOPEN', reason: 'Ödeme düzeltme' })).ticket;
      t = (await cmd(M(), t, { type: 'PAYMENT_VOID', paymentId: t.payments[0].id, reason: 'Yanlış yöntem' })).ticket;
      await choose(t, p);
      t = await pay(t.id);
      expect(await both()).toEqual([300, 200]);
      await change(heir.id, phone());
      const third = await member(p, 'Üçüncü Sahip');
      await cmd(M(), t, { type: 'REFUND', lines: [{ lineId: t.lines[0].id, quantity: 1 }], reason: 'Müşteri iade etti' });
      expect([...(await both()), (await points(third.id)).balance]).toEqual([300, 100, 0]);
      await repay(again.id);
      expect([...(await both()), (await points(third.id)).balance]).toEqual([300, 100, 0]);
    });

    it('yeniden açılan adisyonu yeni sahibi kendi puanıyla öderse kazanım da onundur', async () => {
      const p = phone();
      const old = await member(p, 'Eski Sahip');
      const closed = await pay((await add(await choose(await open(), p), 2)).id);
      await change(old.id, phone());
      const heir = await member(p, 'Yeni Sahip');
      await adjust(heir.id, 1_000);
      let t = (await cmd(M(), await ticketOf(closed.id), { type: 'REOPEN', reason: 'Ödeme düzeltme' })).ticket;
      t = (await cmd(M(), t, { type: 'PAYMENT_VOID', paymentId: t.payments[0].id, reason: 'Yanlış yöntem' })).ticket;
      t = (await cmd(M(), t, { ...spend, paymentMethodId: loyal })).ticket;
      await pay(t.id);
      expect((await points(old.id)).balance).toBe(0);
      const earned = (await db.query("SELECT points FROM loyalty_transactions WHERE member_id = $1 AND kind = 'EARN' AND reversed_at IS NULL", [heir.id])).rows;
      expect(earned).toHaveLength(1);
      expect((await points(heir.id)).balance).toBe(1_000 - 1_000 + earned[0].points);
    });

    it('iade fişi asıl adisyonun sahibini izler', async () => {
      const p = phone();
      const old = await member(p, 'Eski Sahip');
      const t = await add(await choose(await open(), p), 2);
      const paid = await pay(t.id);
      await cmd(M(), paid, { type: 'REFUND', lines: [{ lineId: paid.lines[0].id, quantity: 1 }], reason: 'Müşteri iade etti' });
      await change(old.id, phone());
      const heir = await member(p, 'Yeni Sahip');
      const back = async () => (await db.query('SELECT s.customer_ref AS ref FROM pos_refunds r JOIN sales s ON s.id = r.sale_id WHERE r.ticket_id = $1', [t.id])).rows;
      await drop(heir.id);
      expect(await back()).toEqual([{ ref: mine.sale }]);
      await drop(old.id);
      expect(await back()).toEqual([{ ref: null }]);
      expect(await refs(t.id)).toEqual({ ticket: null, sale: null, label: null });
    });

    it('rezervasyona sonradan yazılan numara: yeni sahibinin kaydı iptal edilmez', async () => {
      const body = { clientRequestId: randomUUID(), name: 'Yeni Sahip', partySize: 2, day: dayAfter(6), time: '19:00' };
      const r = (await M().post(R).send(body).expect(201)).body;
      const { p, old, heir } = await handover();
      await M().put(`${R}/${r.id}`).send({ clientRequestId: randomUUID(), version: r.version, phone: p }).expect(200);
      const get = async () => (await M().get(`${R}/${r.id}`).expect(200)).body;
      await drop(old.id);
      expect(await get()).toMatchObject({ status: 'CONFIRMED', name: 'Yeni Sahip' });
      await drop(heir.id);
      expect(await get()).toMatchObject({ status: 'CANCELLED', name: 'Silinmiş misafir' });
    });

    it('kimin olduğu bilinemeyen kayıt korunur: eski sürümün oturtma olayı, devir sırasında açık kalan dış satış', async () => {
      const event = (id: string) => db.query(`INSERT INTO pos_ticket_events (id, account_id, ticket_id, type, payload, version_after, actor_name, created_at)
        SELECT gen_random_uuid(), account_id, ticket_id, 'RESERVATION', '{"reservationId":"x"}', version_after, actor_name, now() AT TIME ZONE 'UTC' FROM pos_ticket_events WHERE ticket_id = $1 LIMIT 1`, [id]);
      const seated = await handover((x, q) => choose(x, q));
      await event(seated.t.id);
      const before = await refs(seated.t.id);
      await drop(seated.old.id);
      expect(await refs(seated.t.id)).toEqual(before);

      // Adisyonu ve kazanımı olmayan iki satış: biri numara değişirken açıktı, öteki değişmeden kapanmıştı.
      const sales: string[] = [];
      const { old } = await handover(async (_t, q) => {
        for (let i = 0; i < 2; i++) {
          const t = await add(await choose(await open(), q));
          await pay(t.id);
          const { sale_id: sale } = (await db.query('SELECT sale_id FROM pos_tickets WHERE id = $1', [t.id])).rows[0];
          await db.query('UPDATE pos_tickets SET sale_id = NULL, customer_ref = NULL WHERE id = $1', [t.id]);
          await db.query('DELETE FROM loyalty_transactions WHERE sale_id = $1', [sale]);
          sales.push(sale);
        }
      });
      await db.query(`UPDATE sales SET sold_at = now() AT TIME ZONE 'UTC' WHERE id = $1`, [sales[0]]);
      await drop(old.id);
      const left = (await db.query('SELECT id, customer_ref IS NOT NULL AS kept FROM sales WHERE id = ANY($1::uuid[])', [sales])).rows;
      expect(new Map(left.map((r) => [r.id, r.kept]))).toEqual(new Map([[sales[0], true], [sales[1], false]]));
    });

    it('masaya oturtmayla yazılan müşteri, yazıldığı andaki üyenindir', async () => {
      const { p, old, t, heir } = await handover();
      const r = (await M().post(R).send({ clientRequestId: randomUUID(), name: 'Yeni Sahip', partySize: 2, day: dayAfter(0), time: '23:59', phone: p, tableIds: [t.tableId] }).expect(201)).body;
      await M().post(`${R}/${r.id}/seat`).send({ clientRequestId: randomUUID(), version: r.version, ticketId: t.id }).expect(200);
      const before = await refs(t.id);
      expect(before).toMatchObject(mine);
      await drop(old.id);
      expect(await refs(t.id)).toEqual(before);
      await drop(heir.id);
      expect((await refs(t.id)).label).toBeNull();
    });
  });

  describe('paket kartındaki not ve engel', () => {
    /** Rezervasyonu olmayan kart: yalnız paket müşterisi. */
    const card = async (p: string) => {
      const r = (await M().post(R).send({ clientRequestId: randomUUID(), name: 'Kart', partySize: 2, day: dayAfter(9), time: '12:00', phone: p }).expect(201)).body;
      await db.query('DELETE FROM pos_reservations WHERE id = $1', [r.id]);
      return r.guest.id as string;
    };
    const write = (id: string, body: object) => M().put(`${R}/guests/${id}`).send(body).expect(200);
    const look = async (p: string) => {
      const { note, blocked, block } = (await M().post(`${R}/guests/lookup`).send({ phone: p }).expect(200)).body.guest;
      return { note, blocked, why: block?.note ?? null };
    };

    it('yeni sahibinin notu ve engeli kalır', async () => {
      const { p, old, heir } = await handover();
      const id = await card(p);
      await write(id, { note: 'Yeni sahibin notu', block: 'Kapıda ödemedi' });
      const before = await look(p);
      expect(before).toEqual({ note: 'Yeni sahibin notu', blocked: true, why: 'Kapıda ödemedi' });
      await drop(old.id);
      expect(await look(p)).toEqual(before);
      await drop(heir.id);
      expect(await look(p)).toEqual({ note: null, blocked: false, why: null });
    });

    it('eski sahibinin notu gider, yeni sahibine konan engel kalır; değişmeden kaydedilen not eskisinindir', async () => {
      let id = '';
      const { p, old } = await handover(async (_t, q) => { id = await card(q); await write(id, { note: 'Fıstık alerjisi' }); });
      await write(id, { note: 'Fıstık alerjisi', block: 'Gelmedi' });
      await drop(old.id);
      expect(await look(p)).toEqual({ note: null, blocked: true, why: 'Gelmedi' });
    });

    it('eski sahibinin engeli değişmeden yeniden kaydedilse de onunla gider; açılamayan engel kaldırılabilir', async () => {
      let id = '';
      const { p, old } = await handover(async (_t, q) => { id = await card(q); await write(id, { note: 'Eski not', block: 'Eski engel' }); });
      await write(id, { note: 'Eski not', block: 'Eski engel' });
      await drop(old.id);
      expect(await look(p)).toEqual({ note: null, blocked: false, why: null });

      await write(id, { block: 'Yeni engel' });
      await db.query("UPDATE pos_customers SET block_cipher = 'bozuk' WHERE id = $1", [id]);
      expect(await look(p)).toEqual({ note: null, blocked: true, why: null });
      await write(id, { block: null });
      expect(await look(p)).toEqual({ note: null, blocked: false, why: null });
    });

    it('üyeliği olmayan yeni sahibin engeli de kalır; ne zaman yazıldığı bilinmeyen not korunur', async () => {
      const p = phone();
      const old = await member(p, 'Eski Sahip');
      const id = await card(p);
      await write(id, { note: 'Zamanı bilinmiyor' });
      await db.query('UPDATE pos_customers SET guest_note_at = NULL WHERE id = $1', [id]);
      await change(old.id, phone());
      await write(id, { block: 'Kapıda ödemedi' });
      await drop(old.id);
      expect(await look(p)).toEqual({ note: 'Zamanı bilinmiyor', blocked: true, why: 'Kapıda ödemedi' });
    });
  });

  describe('aynı üyenin aynı andaki ödemeleri', () => {
    const deadlocks = async () => Number((await db.query('SELECT pg_stat_force_next_flush(), deadlocks FROM pg_stat_database WHERE datname = current_database()')).rows[0].deadlocks);
    const ready = async (id: string, code: string, quantity = 3) => { void id; return add(await choose(await open(), code), quantity); };

    it('puan ödemesi, puan ödemesini silme ve iade, nakit kapanışla karşılıklı beklemez', async () => {
      const from = await deadlocks();
      const m = await member(phone(), 'Eşzamanlı Üye');
      await adjust(m.id, 20_000);
      const used = { ...spend, paymentMethodId: loyal };
      const first = async () => ready(m.id, m.code);
      const half = (await cmd(M(), await first(), used)).ticket;
      const closed = (await cmd(M(), await first(), { ...used, amount: 6_000 })).ticket;
      expect(closed.status).toBe('PAID');
      const jobs: [string, { id: string; version: number }, object][] = [
        ['puan', await first(), used],
        ['silme', half, { type: 'PAYMENT_VOID', paymentId: half.payments[0].id, reason: 'Yanlış yöntem' }],
        ['iade', closed, { type: 'REFUND', lines: [{ lineId: closed.lines[0].id, quantity: 1 }], reason: 'Müşteri iade etti' }],
      ];
      for (const [name, t, body] of jobs) {
        const other = await first();
        const done = await race(row('loyalty_members', m.id), () => send(t, body), () => send(other, { type: 'PAY', paymentMethodId: cash }));
        expect([name, codes(done), done.map((r) => r.body.code)]).toEqual([name, [200, 200], [undefined, undefined]]);
      }
      const { rows: [sum] } = await db.query('SELECT coalesce(sum(points), 0)::int AS n FROM loyalty_transactions WHERE member_id = $1 AND reversed_at IS NULL', [m.id]);
      expect((await points(m.id)).balance).toBe(sum.n);
      expect(await deadlocks()).toBe(from);
    });

    it('üç kasa aynı anda, defalarca: hiçbir ödeme meşgul yanıtı almaz, puan bir kez harcanır', async () => {
      const from = await deadlocks();
      for (let k = 0; k < 6; k++) {
        const m = await member(phone(), 'Yoğun Üye');
        await adjust(m.id, 1_500);
        const [a, b, c] = [await ready(m.id, m.code), await ready(m.id, m.code), await ready(m.id, m.code)];
        const [x, y, z] = await Promise.all([send(a, { ...spend, paymentMethodId: loyal }), send(b, { ...spend, paymentMethodId: loyal }), send(c, { type: 'PAY', paymentMethodId: cash })]);
        expect([...codes([x, y]).sort(), z.status]).toEqual([200, 422, 200]);
        // Nakit 6.000 kuruşun kazancı 300.
        expect((await points(m.id)).balance).toBe(1_500 - 1_000 + 300);
      }
      expect(await deadlocks()).toBe(from);
    });
  });

  it('müşterisi silinmiş açık adisyon numaranın yeni sahibini getirmez: sadakat teklifi, ödemesi ve müşteri kartı', async () => {
    const p = phone();
    const old = await member(p, 'Eski Sahip');
    const t = await add(await choose(await open(), p), 5);
    await drop(old.id);
    const heir = await member(p, 'Yeni Sahip');
    await adjust(heir.id, 5_000);
    expect((await M().get(`/pos/tickets/${t.id}/loyalty`).expect(200)).body).toMatchObject({ member: null, canPay: false, verification: null });
    const refused = await send(await ticketOf(t.id), { ...spend, paymentMethodId: loyal });
    expect([refused.status, refused.body.code]).toEqual([400, 'LOYALTY_NO_MEMBER']);
    expect((await points(heir.id)).balance).toBe(5_000);
    // Yeni sahibi kasada seçilirse adisyon onundur.
    await choose(await ticketOf(t.id), p);
    expect((await M().get(`/pos/tickets/${t.id}/loyalty`).expect(200)).body.member).toMatchObject({ id: heir.id });
  });
});
