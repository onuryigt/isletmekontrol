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
    expect(history.items).toEqual([expect.objectContaining({ actionLabel: 'Başkasının çektiği kartı kaydetme' })]);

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

  it('hatalı PIN, tanınmayan kişi ve harici kart dışındaki ödeme reddedilir; para yazılmaz', async () => {
    const t = await ticket();
    const op = randomUUID();
    expect((await record(t, op, { ...by(), approval: { membershipId: k.manager.membershipId, pin: '0000' } }).expect(403)).body.code).toBe('POS_APPROVER_PIN_INVALID');
    expect(await approvals(t)).toEqual([expect.objectContaining({ action: 'CHARGE_RECORD', status: 'PIN_FAILED' })]);
    expect((await record(t, op, { startedByMembershipId: randomUUID(), ...k.approve() }).expect(400)).body.code).toBe('POS_ABANDON_STARTER_INVALID');
    expect((await record(t, op, { ...by(), ...k.approve(), paymentMethodId: k.methods.cash.id, externalCardConfirmed: undefined }).expect(400)).body.code).toBe('POS_STARTER_NOT_ALLOWED');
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
});
