/**
 * Yanıtı kaybolan harici kartın sonradan yazılması (docs/sozlesme/uygulanan-islemler.md):
 * kartı başka personel çektiyse gönderenin onay yetkisi ya da PIN onayı gerekir, kayıtta üç kişi de görünür.
 */
import { randomUUID } from 'node:crypto';

import { Pos5, pos5Setup } from './pos5-kit';

jest.setTimeout(180_000);

describe('Başka personelin çektiği kartı kaydetme', () => {
  let k: Pos5;
  type T = { id: string; version: number };
  const ticket = () => k.ticketWith(k.W(), [[k.items.cay, 1]]);
  const record = (t: T, op: string, more = {}, c = k.W()) => c.post(`/pos/tickets/${t.id}/commands`).send({
    clientOpId: op, version: t.version, type: 'PAY', paymentMethodId: k.methods.meal.id, mode: 'AMOUNT', amount: 2_000, externalCardConfirmed: true, ...more });
  const rows = async (sql: string, ...args: unknown[]) => (await k.db.query(sql, args)).rows;
  const event = async (op: string) => (await rows('SELECT payload, approval_id FROM pos_ticket_events WHERE client_op_id = $1', op))[0];
  const approvals = (t: T) => rows('SELECT * FROM pos_approvals WHERE ticket_id = $1', t.id);
  const by = () => ({ startedByMembershipId: k.manager.membershipId });

  beforeAll(async () => { k = await pos5Setup('Çekilen Kart Lokantası'); });
  afterAll(async () => { await k?.close(); });

  it('onaysız yazılmaz; PIN onayıyla yazılır, başlatan, kaydeden ve onaylayan kayda geçer', async () => {
    const t = await ticket();
    const op = randomUUID();
    expect((await k.W().get(`/pos/ops/${op}`).expect(200)).body).toMatchObject({ applied: false, acceptsStartedBy: true });
    expect((await record(t, op, by()).expect(403)).body.code).toBe('POS_CHARGE_APPROVAL_REQUIRED');
    expect(await event(op)).toBeUndefined();
    expect(await approvals(t)).toEqual([]);

    const list = (await k.W().get('/pos/terminal/approvers').query({ action: 'CHARGE_RECORD' }).expect(200)).body as { membershipId: string }[];
    expect(list.map(x => x.membershipId)).toContain(k.manager.membershipId);
    const paid = (await record(t, op, { startedByMembershipId: k.manager.membershipId.toUpperCase(), ...k.approve() }).expect(200)).body.ticket;
    expect(paid.payments).toEqual([expect.objectContaining({ amount: 2_000, status: 'SUCCESS', takenByName: 'Ali Kasa' })]);
    const e = await event(op);
    expect(e.payload).toMatchObject({ startedBy: k.manager.membershipId, startedByName: 'Mine Müdür', declared: ['startedBy'], approvedBy: 'Mine Müdür', amount: 2_000 });
    expect(await approvals(t)).toEqual([expect.objectContaining({ id: e.approval_id, action: 'CHARGE_RECORD', status: 'APPROVED', method: 'PIN', amount: 2_000, approver_name: 'Mine Müdür', requested_by_name: 'Ali Kasa' })]);
    const history = (await k.kit.api(k.A).get('/pos/ops/approvals').query({ businessId: k.A.businessId, action: 'CHARGE_RECORD' }).expect(200)).body;
    expect(history.items).toEqual([expect.objectContaining({ actionLabel: 'Başkasının aldığı ödemeyi kaydetme' })]);

    // Aynı istek yinelenirse ikinci ödeme de ikinci onay da oluşmaz.
    expect((await record(t, op, { ...by(), ...k.approve() }).expect(200)).body.ticket.payments).toHaveLength(1);
    expect(await approvals(t)).toHaveLength(1);
  });

  it('kendi çektiği kartta ve onay yetkisi olan kişide PIN istenmez', async () => {
    const own = await ticket();
    const a = randomUUID();
    await record(own, a, { startedByMembershipId: k.cashier.membershipId.toUpperCase() }).expect(200);
    expect((await event(a)).payload.startedBy).toBeUndefined();

    const other = await k.ticketWith(k.M(), [[k.items.cay, 1]]);
    const b = randomUUID();
    await record(other, b, { startedByMembershipId: k.cashier.membershipId }, k.M()).expect(200);
    expect(await event(b)).toMatchObject({ approval_id: null, payload: { startedByName: 'Ali Kasa', approvedBy: null } });
  });

  it('hatalı PIN, tanınmayan kişi ve kuyruktan gelen alan reddedilir; para yazılmaz', async () => {
    const t = await ticket();
    const op = randomUUID();
    expect((await record(t, op, { ...by(), approval: { membershipId: k.manager.membershipId, pin: '0000' } }).expect(403)).body.code).toBe('POS_APPROVER_PIN_INVALID');
    expect(await approvals(t)).toEqual([expect.objectContaining({ action: 'CHARGE_RECORD', status: 'PIN_FAILED' })]);
    expect((await record(t, op, { startedByMembershipId: randomUUID(), ...k.approve() }).expect(400)).body.code).toBe('POS_ABANDON_STARTER_INVALID');
    expect((await record(t, op, { ...by(), ...k.approve(), paymentMethodId: k.methods.card.id, externalCardConfirmed: undefined }).expect(400)).body.code).toBe('POS_STARTER_NOT_ALLOWED');
    // Kalan yetmiyorsa onay kaydı da geri alınır.
    expect((await record(t, op, { ...by(), ...k.approve(), amount: 2_001 }).expect(422)).body.code).toBe('PAYMENT_EXCEEDS_REMAINING');
    expect(await event(op)).toBeUndefined();
    expect(await approvals(t)).toHaveLength(1);
    expect((await k.W().get(`/pos/tickets/${t.id}`).expect(200)).body.payments).toEqual([]);
  });

  it('alan başka komuta eklenirse hatalı PIN denemesi yine o komutun adıyla kayda geçer', async () => {
    const t = await ticket();
    await k.W().post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: t.version, type: 'CANCEL_TICKET', reason: 'Deneme', ...by(), approval: { membershipId: k.manager.membershipId, pin: '0000' } }).expect(403);
    expect(await approvals(t)).toEqual([expect.objectContaining({ action: 'CANCEL_TICKET', status: 'PIN_FAILED' })]);
  });

  describe('Alınmış nakit', () => {
    const cash = (t: T, op: string, more = {}, c = k.W()) => record(t, op, { paymentMethodId: k.methods.cash.id, externalCardConfirmed: undefined, ...more }, c);
    const payments = async (t: T) => (await k.W().get(`/pos/tickets/${t.id}`).expect(200)).body.payments;

    it('onaysız yazılmaz; PIN onayıyla bir kez yazılır ve kaydeden kasaya girer', async () => {
      const t = await ticket();
      const op = randomUUID();
      expect((await k.W().get(`/pos/ops/${op}`).expect(200)).body).toMatchObject({ applied: false, acceptsCashStarter: true });
      const refused = (await cash(t, op, by()).expect(403)).body;
      expect(refused).toMatchObject({ code: 'POS_CHARGE_APPROVAL_REQUIRED', message: expect.stringContaining('nakdi') });
      expect(await payments(t)).toEqual([]);

      const paid = (await cash(t, op, { ...by(), ...k.approve(), tendered: 5_000 }).expect(200)).body.ticket;
      expect(paid.payments).toEqual([expect.objectContaining({ kind: 'CASH', amount: 2_000, change: 3_000, takenByName: 'Ali Kasa' })]);
      const e = await event(op);
      expect(e.payload).toMatchObject({ startedByName: 'Mine Müdür', declared: ['startedBy'], approvedBy: 'Mine Müdür' });
      expect(await approvals(t)).toEqual([expect.objectContaining({ id: e.approval_id, action: 'CHARGE_RECORD', amount: 2_000, summary: 'Alınmış nakit kaydedildi. Alan: Mine Müdür' })]);
      const [row] = await rows('SELECT drawer_session_id FROM pos_ticket_payments WHERE client_op_id = $1', op);
      expect(row.drawer_session_id).not.toBeNull();

      // Asıl istek geç gelirse var olan ödemeyi alır.
      expect((await cash(t, op, { mode: 'FULL', amount: undefined }, k.M()).expect(200)).body).toMatchObject({ duplicate: true });
      expect(await payments(t)).toHaveLength(1);
    });

    it('asıl istekle aynı anda gelirse tek ödeme yazılır', async () => {
      for (let i = 0; i < 5; i++) {
        const t = await ticket();
        const op = randomUUID();
        const both = await Promise.all([cash(t, op, { ...by(), ...k.approve() }), cash(t, op, {}, k.M())]);
        expect(both.map((r) => r.status)).toEqual([200, 200]);
        expect(both.filter((r) => r.body.duplicate)).toHaveLength(1);
        expect(await payments(t)).toHaveLength(1);
      }
    });

    it('kalem, kişi ve eşit payla da yazılır', async () => {
      const items = await k.ticketWith(k.W(), [[k.items.cay, 2]]);
      expect((await cash(items, randomUUID(), { ...by(), ...k.approve(), mode: 'ITEMS', lines: [{ lineId: items.lines[0].id, quantity: 1 }] }).expect(200)).body.ticket).toMatchObject({ paidTotal: 2_000, remaining: 2_000 });

      const equal = await k.ticketWith(k.W(), [[k.items.cay, 2]]);
      const halves = (await k.kit.cmd(k.W(), equal, { type: 'SET_SPLIT', split: { mode: 'EQUAL', parts: 2 } })).ticket;
      expect((await cash(halves, randomUUID(), { ...by(), ...k.approve(), mode: 'SPLIT' }).expect(200)).body.result).toMatchObject({ splitPart: 1, splitOf: 2, startedByName: 'Mine Müdür' });

      const people = await k.ticketWith(k.W(), [[k.items.cay, 2]]);
      const lineId = people.lines[0].id;
      const groups = ['1. kişi', '2. kişi'].map((label) => ({ label, lines: [{ lineId, quantity: 1 }] }));
      const shared = (await k.kit.cmd(k.W(), people, { type: 'SET_SPLIT', split: { mode: 'ITEMS', groups } })).ticket;
      expect((await cash(shared, randomUUID(), { ...by(), ...k.approve(), mode: 'SPLIT', splitLabel: '2. kişi', lines: [{ lineId, quantity: 1 }] }).expect(200)).body.result).toMatchObject({ splitLabel: '2. kişi', amount: 2_000 });
    });

    it('adisyon değiştiyse başka tutar yazılmaz; kuyruktan gelen alan reddedilir', async () => {
      const t = await k.ticketWith(k.W(), [[k.items.cay, 2]]);
      const op = randomUUID();
      expect((await cash(t, op, { ...by(), ...k.approve(), mode: 'FULL', amount: 2_000 }).expect(409)).body).toMatchObject({ code: 'POS_CASH_AMOUNT_CHANGED', amount: 4_000 });
      expect((await cash(t, op, { ...by(), ...k.approve(), mode: 'FULL', amount: undefined }).expect(409)).body.code).toBe('POS_CASH_AMOUNT_CHANGED');
      expect((await cash(t, op, { ...by(), ...k.approve(), offline: true }).expect(400)).body.code).toBe('POS_STARTER_NOT_ALLOWED');
      expect(await approvals(t)).toEqual([]);
      expect(await payments(t)).toEqual([]);
      // Kendi aldığı nakitte alan etkisizdir.
      await cash(t, op, { startedByMembershipId: k.cashier.membershipId, mode: 'FULL', amount: undefined }).expect(200);
      expect((await event(op)).payload.startedBy).toBeUndefined();
    });
  });
});
