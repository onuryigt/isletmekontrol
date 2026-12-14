/**
 * POS-3: adisyon düzenleme kirası (kilit) uçtan uca: aynı şubede iki
 * terminal ve farklı personel; kirası başkasında olan adisyona komut ve
 * kilit isteği 409 TICKET_LOCKED, eşzamanlı kilit yarışı, aynı kişinin
 * başka terminale geçişi, devralma yetkisi (olay günlüğü ve işlem kaydı),
 * yalnız sahibinin bırakabilmesi, kira süresinin dolması ve ödemede temizlenme.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(120_000);

describe('POS-3 düzenleme kirası', () => {
  let app: INestApplication;
  let A: SignedUp;
  let db: Client;
  let ali: Person;
  let veli: Person;
  let selin: Person;
  let t1: { id: string; deviceToken: string };
  let t2: { id: string; deviceToken: string };
  const s: Record<string, string> = {};
  let cayId: string;
  let cash: { id: string };
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login, cmd } = kit;
  /** Ali kasa 1'de, Veli kasa 2'de; Selin (Vardiya Sorumlusu) iki terminalde de; Ali kasa 2'de de. */
  const AliT1 = () => terminal(t1.deviceToken, s.ali1);
  const AliT2 = () => terminal(t2.deviceToken, s.ali2);
  const VeliT2 = () => terminal(t2.deviceToken, s.veli2);
  const SelinT1 = () => terminal(t1.deviceToken, s.selin1);
  const SelinT2 = () => terminal(t2.deviceToken, s.selin2);

  const open = async (t = AliT1()) => (await t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
  const send = (t: ReturnType<typeof terminal>, ticket: { id: string; version: number }, body: Record<string, unknown>) =>
    t.post(`/pos/tickets/${ticket.id}/commands`).send({ clientOpId: randomUUID(), version: ticket.version, ...body });
  const get = async (id: string) => (await AliT1().get(`/pos/tickets/${id}`).expect(200)).body;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Kilitli Kafe');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    ali = await invite('Personel', [{ branchId: A.branchId }], 'Ali Garson');
    veli = await invite('Personel', [{ branchId: A.branchId }], 'Veli Garson');
    selin = await invite('Vardiya Sorumlusu', [{ branchId: A.branchId }], 'Selin Sorumlu');
    for (const [p, pin] of [[ali, '1357'], [veli, '2468'], [selin, '9753']] as const) await api(A).put(`/pos/staff/${p.membershipId}/pin`).send({ pin }).expect(200);
    cayId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Çay', price: 2_000, taxRateBp: 1000 }).expect(201)).body.id;
    cash = (await api(A).get('/pos/payment-methods').query({ businessId: A.businessId }).expect(200)).body.methods.find((m: any) => m.kind === 'CASH');
    t1 = await pairedTerminal(A, A.branchId, 'Kasa 1');
    t2 = await pairedTerminal(A, A.branchId, 'Kasa 2');
    s.ali1 = await login(t1.deviceToken, ali.membershipId, '1357');
    s.ali2 = await login(t2.deviceToken, ali.membershipId, '1357');
    s.veli2 = await login(t2.deviceToken, veli.membershipId, '2468');
    s.selin1 = await login(t1.deviceToken, selin.membershipId, '9753');
    s.selin2 = await login(t2.deviceToken, selin.membershipId, '9753');
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('açan kirayı alır; başkasının komutu ve kilit isteği 409 TICKET_LOCKED (kim, terminal, güncel adisyon)', async () => {
    const t = await open();
    expect(t.lock).toMatchObject({ membershipId: ali.membershipId, name: 'Ali Garson', terminalId: t1.id, terminalName: 'Kasa 1' });
    const r = await send(VeliT2(), t, { type: 'ADD_ITEM', menuItemId: cayId }).expect(409);
    expect(r.body).toMatchObject({ code: 'TICKET_LOCKED', lock: { name: 'Ali Garson', terminalName: 'Kasa 1', membershipId: ali.membershipId } });
    expect(r.body.ticket).toMatchObject({ id: t.id, version: t.version, lines: [] });
    expect(r.body.message).toContain('Ali Garson');
    const l = await VeliT2().post(`/pos/tickets/${t.id}/lock`).send({}).expect(409);
    expect(l.body).toMatchObject({ code: 'TICKET_LOCKED', lock: { name: 'Ali Garson' } });
    expect(l.body.ticket.id).toBe(t.id);
    // Sahibi komut gönderebilir; kira yenilenir.
    const before = new Date(t.lock.expiresAt).getTime();
    const after = (await cmd(AliT1(), t, { type: 'ADD_ITEM', menuItemId: cayId })).ticket;
    expect(new Date(after.lock.expiresAt).getTime()).toBeGreaterThanOrEqual(before);
    expect(after.lock.since).toBe(t.lock.since);
  });

  it('kirasız adisyonda eşzamanlı iki kilit isteği: biri 200, diğeri 409', async () => {
    const t = await open();
    const rel = (await AliT1().post(`/pos/tickets/${t.id}/unlock`).expect(200)).body;
    expect(rel.released).toBe(true);
    expect(rel.ticket.lock).toBeNull();
    const [a, b] = await Promise.all([VeliT2().post(`/pos/tickets/${t.id}/lock`).send({}), SelinT1().post(`/pos/tickets/${t.id}/lock`).send({})]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const winner = a.status === 200 ? veli : selin;
    const loser = a.status === 200 ? b : a;
    expect(loser.body.code).toBe('TICKET_LOCKED');
    expect(loser.body.lock.membershipId).toBe(winner.membershipId);
    expect((await get(t.id)).lock.membershipId).toBe(winner.membershipId);
  });

  it('aynı kişi başka terminalde kilit alınca kira o terminale geçer', async () => {
    const t = await open();
    const moved = (await AliT2().post(`/pos/tickets/${t.id}/lock`).send({}).expect(200)).body.ticket;
    expect(moved.lock).toMatchObject({ membershipId: ali.membershipId, terminalId: t2.id, terminalName: 'Kasa 2' });
    // Eski terminaldeki "bırak" başkasının (kendi başka terminalindeki) kirasına dokunmaz.
    const rel = (await AliT1().post(`/pos/tickets/${t.id}/unlock`).expect(200)).body;
    expect(rel.released).toBe(false);
    expect((await get(t.id)).lock.terminalId).toBe(t2.id);
    // Devralma olayı yazılmaz (aynı kişi).
    expect((await db.query(`SELECT count(*)::int AS n FROM pos_ticket_events WHERE ticket_id = $1 AND type = 'TAKEOVER'`, [t.id])).rows[0].n).toBe(0);
  });

  it('devralma: Personel 403 POS_TAKEOVER_NOT_ALLOWED; Vardiya Sorumlusu devralır, eski sahip 409; olay günlüğü ve işlem kaydı', async () => {
    let t = await open();
    t = (await cmd(AliT1(), t, { type: 'ADD_ITEM', menuItemId: cayId })).ticket;
    const denied = await VeliT2().post(`/pos/tickets/${t.id}/lock`).send({ takeover: true }).expect(403);
    expect(denied.body.code).toBe('POS_TAKEOVER_NOT_ALLOWED');
    const taken = (await SelinT2().post(`/pos/tickets/${t.id}/lock`).send({ takeover: true }).expect(200)).body.ticket;
    expect(taken.lock).toMatchObject({ membershipId: selin.membershipId, name: 'Selin Sorumlu', terminalId: t2.id });
    // Devralma sürümü değiştirmez.
    expect(taken.version).toBe(t.version);
    const lost = await send(AliT1(), taken, { type: 'ADD_ITEM', menuItemId: cayId }).expect(409);
    expect(lost.body).toMatchObject({ code: 'TICKET_LOCKED', lock: { name: 'Selin Sorumlu', terminalName: 'Kasa 2' } });
    const ev = (await db.query(`SELECT payload, actor_name, terminal_id FROM pos_ticket_events WHERE ticket_id = $1 AND type = 'TAKEOVER'`, [t.id])).rows;
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ actor_name: 'Selin Sorumlu', terminal_id: t2.id, payload: { from: { membershipId: ali.membershipId, name: 'Ali Garson', terminalId: t1.id, terminalName: 'Kasa 1' } } });
    const log = (await db.query(`SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'pos.ticket_takeover' AND entity_id = $2`, [A.accountId, t.id])).rows;
    expect(log).toHaveLength(1);
    expect(log[0].meta).toMatchObject({ from: 'Ali Garson', fromTerminal: 'Kasa 1', terminal: 'Kasa 2', number: t.number });
    // Selin devraldıktan sonra komut gönderebilir.
    await cmd(SelinT2(), taken, { type: 'ADD_ITEM', menuItemId: cayId });
  });

  it('kirayı yalnız sahibi bırakır', async () => {
    const t = await open(VeliT2());
    const other = (await AliT1().post(`/pos/tickets/${t.id}/unlock`).expect(200)).body;
    expect(other.released).toBe(false);
    expect(other.ticket.lock.membershipId).toBe(veli.membershipId);
    const mine = (await VeliT2().post(`/pos/tickets/${t.id}/unlock`).expect(200)).body;
    expect(mine.released).toBe(true);
    expect(mine.ticket.lock).toBeNull();
    // Kirasız adisyona başkası komut gönderebilir ve kirayı alır.
    const r = (await cmd(AliT1(), t, { type: 'ADD_ITEM', menuItemId: cayId })).ticket;
    expect(r.lock).toMatchObject({ membershipId: ali.membershipId, terminalId: t1.id });
  });

  it('kira süresi dolunca başkası komut gönderebilir; ödeme kirayı temizler', async () => {
    let t = await open();
    t = (await cmd(AliT1(), t, { type: 'ADD_ITEM', menuItemId: cayId })).ticket;
    await send(VeliT2(), t, { type: 'ADD_ITEM', menuItemId: cayId }).expect(409);
    await db.query(`UPDATE pos_tickets SET lock_expires_at = (now() AT TIME ZONE 'UTC') - interval '1 second' WHERE id = $1`, [t.id]);
    expect((await get(t.id)).lock).toBeNull();
    t = (await cmd(VeliT2(), t, { type: 'ADD_ITEM', menuItemId: cayId })).ticket;
    expect(t.lock).toMatchObject({ membershipId: veli.membershipId, terminalId: t2.id });
    // POS-4: başkasının (ya da kayda geçmiş) kalemiyle birleşmez; yeni taslak kalem açılır.
    expect(t.lines.map((l: any) => l.quantity)).toEqual([1, 1]);
    // Personel rolü ödeme alabilir (kasa terminali); ödeme sonrası kira boş.
    const paid = (await cmd(VeliT2(), t, { type: 'PAY', paymentMethodId: cash.id })).ticket;
    expect(paid).toMatchObject({ status: 'PAID', lock: null });
    const row = (await db.query(`SELECT lock_membership_id, lock_terminal_id, lock_expires_at FROM pos_tickets WHERE id = $1`, [t.id])).rows[0];
    expect(row).toEqual({ lock_membership_id: null, lock_terminal_id: null, lock_expires_at: null });
    // Kapanmış adisyona kilit istenemez.
    expect((await AliT1().post(`/pos/tickets/${t.id}/lock`).send({}).expect(409)).body.code).toBe('TICKET_CLOSED');
  });
});
