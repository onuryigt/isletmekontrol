/**
 * Yerel merkez üzerinden nakit ödeme (docs/pos-cevrimdisi.md §24): ikinci
 * kasanın kesintide aldığı nakit ana kasa üzerinden aktarılır.
 *
 * - Kabul: ödeme asıl cihaz ve personel adına, çevrimdışı işaretli, para üstüyle.
 * - İmza: tutar ya da alınan nakit değiştirilirse ret, ödeme yazılmaz.
 * - Tek ödeme: aynı ödeme iki yoldan (ana kasa + cihazın kendi kuyruğu) gelirse.
 * - Kart / "sonra eşle" ana kasadan geçmez.
 * - Fazla tahsilat: ikinci ödeme sessizce düşmez; adisyona işlenemeyen tutar kasa
 *   farkına "iade/kontrol gerekli" notuyla yazılır, panel raporunda görünür.
 *   Kalan değişmiş ama yetiyorsa ödeme adisyona işlenir; kısmen yetiyorsa bölünür.
 * - Yetki: ödeme alamayan cihazdan gelen nakit kasa farkına (yetki kontrolü) düşer.
 */
import { randomUUID } from 'node:crypto';

import { signOp } from '../src/pos/hub.sign';
import { kitchenApp, kitchenSetup } from './pos6-kit';

jest.setTimeout(180_000);

type Body = Record<string, unknown> & { clientOpId: string };
type Tkt = { id: string; version: number; total: number; status: string };

describe('Yerel merkez: ana kasa üzerinden nakit ödeme', () => {
  let k: Awaited<ReturnType<typeof kitchenApp>>;
  let s: Awaited<ReturnType<typeof kitchenSetup>>;
  let kasa2: { id: string; deviceToken: string };
  let siparis: { id: string; deviceToken: string };
  let pide: string;
  let ayran: string;
  let cash: string;
  let card: string;
  let k2Key: Buffer;
  let sipKey: Buffer;
  let drawerSessionId: string;

  const now = () => new Date().toISOString();
  const b64 = (x: string) => Buffer.from(x, 'base64url');
  const hello = (token: string, capabilities: Record<string, unknown>) =>
    s.kit.terminal(token).post('/pos/bridge/hello').send({ version: '1.0.0', platform: 'windows kasa', capabilities }).expect(200);

  function op(key: Buffer, originId: string, kind: 'OPEN' | 'COMMAND', ticketId: string, body: Body, sent?: Body) {
    const membershipId = s.waiter.membershipId;
    const sig = signOp(key, { opId: body.clientOpId, ticketId, kind, membershipId, body });
    return { kind, ...(kind === 'COMMAND' ? { ticketId } : {}), body: sent ?? body, origin: { terminalId: originId, membershipId, staffName: 'Ali Garson', deviceTime: now(), sig } };
  }
  const relay = (ops: unknown[]) => s.kit.terminal(s.till.deviceToken).post('/pos/hub/replay').send({ ops }).expect(200);
  const one = async (o: unknown) => (await relay([o])).body.results[0];

  /** Kasa 2'de açılıp ana kasa üzerinden aktarılmış, ürünlü adisyon. */
  async function ticketWith(items: string[], from: { key: Buffer; id: string } = { key: k2Key, id: kasa2.id }): Promise<Tkt> {
    const id = randomUUID();
    let r = await one(op(from.key, from.id, 'OPEN', id, { clientOpId: randomUUID(), id, offline: true, clientAt: now() }));
    expect(r.status).toBe('ok');
    let t: Tkt = r.ticket;
    for (const menuItemId of items) {
      r = await one(op(from.key, from.id, 'COMMAND', id, { clientOpId: randomUUID(), version: t.version, type: 'ADD_ITEM', menuItemId, offline: true, clientAt: now() }));
      expect(r.status).toBe('ok');
      t = r.ticket;
    }
    return t;
  }
  const pay = (t: Pick<Tkt, 'version'>, amount: number, expectedRemaining: number, extra: Record<string, unknown> = {}): Body => ({
    clientOpId: randomUUID(), version: t.version, type: 'PAY', paymentMethodId: cash, mode: 'AMOUNT', amount, expectedRemaining, offline: true, clientAt: now(), ...extra,
  });
  const k2Pay = (t: Tkt, body: Body, sent?: Body) => op(k2Key, kasa2.id, 'COMMAND', t.id, body, sent);
  const payments = async (ticketId: string) =>
    (await k.db.query(`SELECT amount, tendered, change, kind, offline, taken_by_membership_id, client_op_id FROM pos_ticket_payments WHERE ticket_id = $1 AND status = 'SUCCESS' ORDER BY created_at`, [ticketId])).rows;
  const diffs = async (clientOpId: string) =>
    (await k.db.query(`SELECT amount, resolution, reason, note, terminal_id, membership_id, ticket_id FROM pos_cash_diffs WHERE client_op_id = $1`, [clientOpId])).rows;

  beforeAll(async () => {
    k = await kitchenApp();
    s = await kitchenSetup(k.app, 'Kesintide Ödeyen Lokanta');
    pide = await s.item({ name: 'Pide', price: 12000 });
    ayran = await s.item({ name: 'Ayran', price: 3000 });
    const methods = (await s.admin().get('/pos/payment-methods').query({ businessId: s.A.businessId }).expect(200)).body.methods;
    cash = methods.find((m: { kind: string }) => m.kind === 'CASH').id;
    card = methods.find((m: { kind: string }) => m.kind === 'CARD').id;
    kasa2 = await s.kit.pairedTerminal(s.A, s.A.branchId, 'Kasa 2');
    await s.kit.login(kasa2.deviceToken, s.waiter.membershipId, '1357');
    // Ödeme alamayan sipariş terminali (rol: ORDER).
    siparis = await s.kit.pairedTerminal(s.A, s.A.branchId, 'Sipariş');
    const profile = (await s.admin().post('/pos/terminal-profiles').send({ businessId: s.A.businessId, name: 'Sipariş', role: 'ORDER' }).expect(201)).body;
    await s.admin().patch(`/pos/terminals/${siparis.id}`).send({ profileId: profile.id }).expect(200);
    await s.kit.login(siparis.deviceToken, s.waiter.membershipId, '1357');
    await hello(s.till.deviceToken, { hub: { addresses: ['192.168.1.20'], port: 47820 } });
    await s.admin().put(`/pos/branches/${s.A.branchId}/hub`).send({ terminalId: s.till.id }).expect(200);
    k2Key = b64((await s.kit.terminal(kasa2.deviceToken).get('/pos/hub').expect(200)).body.hub.opKey);
    sipKey = b64((await s.kit.terminal(siparis.deviceToken).get('/pos/hub').expect(200)).body.hub.opKey);
    // POS-8: günün kasası açılır (şube kasası, iş günü başına tek oturum).
    const state = (await s.M().get('/pos/day-end').expect(200)).body;
    drawerSessionId = state.session?.id ?? (await s.M().post(`/pos/drawers/${state.id}/open`).send({ opening: 0 }).expect(200)).body.id;
  });
  afterAll(async () => {
    await k?.db.end();
    await k?.app.close();
  });

  it('ikinci kasanın nakdi asıl cihaz ve personel adına işlenir; para üstü, çevrimdışı işaret, ana kasa taşıyan', async () => {
    const t = await ticketWith([pide]);
    const body = pay(t, 12000, 12000, { tendered: 20000 });
    const r = await one(k2Pay(t, body));
    expect(r).toMatchObject({ status: 'ok' });
    expect(r.held).toBeUndefined();
    expect(r.ticket.status).toBe('PAID');
    expect(await payments(t.id)).toEqual([{ amount: 12000, tendered: 20000, change: 8000, kind: 'CASH', offline: true, taken_by_membership_id: s.waiter.membershipId, client_op_id: body.clientOpId }]);
    const ev = (await k.db.query(
      `SELECT e.terminal_id, e.membership_id, r.relay_terminal_id FROM pos_ticket_events e
       LEFT JOIN pos_relayed_ops r ON r.account_id = e.account_id AND r.client_op_id = e.client_op_id WHERE e.client_op_id = $1`,
      [body.clientOpId],
    )).rows;
    expect(ev).toEqual([{ terminal_id: kasa2.id, membership_id: s.waiter.membershipId, relay_terminal_id: s.till.id }]);
    // Para ALAN cihazın ve personelin kasasına yazılır: günün açık kasa oturumu, X raporunda alan personelin nakdi.
    expect(drawerSessionId).toBeTruthy();
    const session = (await k.db.query(`SELECT id FROM pos_drawer_sessions WHERE id = $1 AND closed_at IS NULL`, [drawerSessionId])).rows;
    expect(session).toHaveLength(1);
    const mine = (await s.M().get('/pos/reports/x').query({ scope: 'branch', memberId: s.waiter.membershipId }).expect(200)).body;
    expect(JSON.stringify(mine)).toContain('12000');
    const hubStaff = (await s.M().get('/pos/reports/x').query({ scope: 'branch', memberId: s.manager.membershipId }).expect(200)).body;
    expect(JSON.stringify(hubStaff)).not.toContain('"amount":12000');
  });

  it('tutar, alınan nakit ya da yöntem değiştirilirse imza tutmaz; kart ve "sonra eşle" ana kasadan geçmez', async () => {
    const t = await ticketWith([pide]);
    const body = pay(t, 12000, 12000, { tendered: 20000 });
    for (const sent of [{ ...body, amount: 1000 }, { ...body, tendered: 50000 }, { ...body, expectedRemaining: 1000 }, { ...body, paymentMethodId: card }]) {
      expect(await one(k2Pay(t, body, sent))).toMatchObject({ status: 'error', error: { status: 403, code: 'HUB_SIG_INVALID' } });
    }
    expect(await payments(t.id)).toEqual([]);
    const later = pay(t, 12000, 12000, { paymentMethodId: card, matchLater: true });
    expect((await one(k2Pay(t, later))).error).toMatchObject({ status: 422, code: 'HUB_ONLINE_ONLY' });
    const online = pay(t, 12000, 12000, { offline: false });
    expect((await one(k2Pay(t, online))).error).toMatchObject({ status: 422, code: 'HUB_ONLINE_ONLY' });
    const byCard = pay(t, 12000, 12000, { paymentMethodId: card });
    expect((await one(k2Pay(t, byCard))).error).toMatchObject({ code: 'POS_OFFLINE_PAYMENT_KIND' });
    expect(await payments(t.id)).toEqual([]);
  });

  it('aynı ödeme iki yoldan (ana kasa + cihazın kendi kuyruğu) gelirse tek ödeme olur', async () => {
    const sW2 = await s.kit.login(kasa2.deviceToken, s.waiter.membershipId, '1357');
    const direct = s.kit.terminal(kasa2.deviceToken, sW2);
    const t = await ticketWith([pide]);
    const body = pay(t, 5000, 12000);
    expect((await one(k2Pay(t, body))).status).toBe('ok');
    const again = await direct.post('/pos/replay').send({ ops: [{ kind: 'COMMAND', ticketId: t.id, body }] }).expect(200);
    expect(again.body.results[0].status).toBe('duplicate');
    expect((await one(k2Pay(t, body))).status).toBe('duplicate');
    expect((await payments(t.id)).map((p: { amount: number }) => p.amount)).toEqual([5000]);
  });

  it('iki kasadan aynı adisyona: ikinci ödeme düşmez, işlenemeyen tutar kasa farkına (iade/kontrol gerekli) yazılır; tekrar gelirse yeniden işlenmez', async () => {
    const t = await ticketWith([pide]);
    const first = pay(t, 12000, 12000);
    expect((await one(k2Pay(t, first))).ticket.status).toBe('PAID');
    // Ana kasaya ulaşamayan başka bir cihazın gördüğü eski hal: aynı adisyonun tamamı.
    const second = pay(t, 12000, 12000, { tendered: 15000 });
    const r = await one(k2Pay(t, second));
    expect(r).toMatchObject({ status: 'ok', held: { applied: 0, amount: 12000 } });
    expect(['OVERPAID', 'TICKET_CLOSED']).toContain(r.held.reason);
    expect(await payments(t.id)).toHaveLength(1);
    const d = await diffs(second.clientOpId);
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({ amount: 12000, resolution: 'KEPT', terminal_id: kasa2.id, membership_id: s.waiter.membershipId, ticket_id: t.id });
    expect(d[0].note).toMatch(/iade\/kontrol gerekli/);
    // Aynı ödeme cihazın kendi kuyruğundan da gelir: yeni ödeme ya da ikinci fark yok.
    const sW2 = await s.kit.login(kasa2.deviceToken, s.waiter.membershipId, '1357');
    const own = await s.kit.terminal(kasa2.deviceToken, sW2).post('/pos/replay').send({ ops: [{ kind: 'COMMAND', ticketId: t.id, body: { ...second, version: r.ticket.version } }] }).expect(200);
    expect(own.body.results[0]).toMatchObject({ status: 'ok', held: { cashDiffId: r.held.cashDiffId } });
    expect(await payments(t.id)).toHaveLength(1);
    expect(await diffs(second.clientOpId)).toHaveLength(1);
    // Yönetici ekranı: panelde Kasa farkı raporu.
    const report = await s.admin().get('/pos-admin/reports/cash-diffs').query({ businessId: s.A.businessId });
    expect(report.status).toBe(200);
    expect(JSON.stringify(report.body)).toContain('iade/kontrol gerekli');
  });

  it('kalan kısmen yetiyorsa kalan kadarı adisyona, fazlası kasa farkına; kalan değişip yetiyorsa ödeme işlenir', async () => {
    const t = await ticketWith([pide, ayran]);
    expect(t.total).toBe(15000);
    const a = pay(t, 10000, 15000);
    const ra = await one(k2Pay(t, a));
    expect(ra.status).toBe('ok');
    // İkinci kasa eski kalanı (15 000) görüp 10 000 aldı: 5 000 işlenir, 5 000 fark.
    const b = pay(ra.ticket, 10000, 15000, { tendered: 10000 });
    const rb = await one(k2Pay(t, b));
    expect(rb).toMatchObject({ status: 'ok', held: { applied: 5000, amount: 5000, reason: 'OVERPAID' } });
    expect((await payments(t.id)).map((p: { amount: number }) => p.amount)).toEqual([10000, 5000]);
    expect(rb.ticket.status).toBe('PAID');
    expect((await diffs(b.clientOpId))[0]).toMatchObject({ amount: 5000, reason: 'OVERPAID', resolution: 'KEPT' });

    // Kalan arttı (başka cihaz ürün ekledi), alınan yine yetiyor: ödeme adisyona işlenir, fark yok.
    const u = await ticketWith([pide]);
    const add = await one(op(k2Key, kasa2.id, 'COMMAND', u.id, { clientOpId: randomUUID(), version: u.version, type: 'ADD_ITEM', menuItemId: ayran, offline: true, clientAt: now() }));
    const c = pay(add.ticket, 12000, 12000);
    const rc = await one(k2Pay(u, c));
    expect(rc).toMatchObject({ status: 'ok', rebased: { amount: 12000, expectedRemaining: 12000, remaining: 15000, change: 0 } });
    expect(rc.held).toBeUndefined();
    expect((await payments(u.id)).map((p: { amount: number }) => p.amount)).toEqual([12000]);
    expect(await diffs(c.clientOpId)).toEqual([]);
  });

  it('ödeme alamayan cihazdan gelen nakit reddedilip kaybolmaz: kasa farkı, yetki kontrolü gerekli', async () => {
    const t = await ticketWith([pide], { key: sipKey, id: siparis.id });
    const body = pay(t, 12000, 12000);
    const r = await one(op(sipKey, siparis.id, 'COMMAND', t.id, body));
    expect(r).toMatchObject({ status: 'ok', held: { applied: 0, amount: 12000, reason: 'UNAUTHORIZED' } });
    expect(await payments(t.id)).toEqual([]);
    const d = await diffs(body.clientOpId);
    expect(d[0]).toMatchObject({ amount: 12000, reason: 'UNAUTHORIZED', terminal_id: siparis.id, membership_id: s.waiter.membershipId });
    expect(d[0].note).toMatch(/yetki kontrolü gerekli/);
    expect(d[0].note).toContain('Personel: Ali Garson');
    const panel = JSON.stringify((await s.admin().get('/pos-admin/reports/cash-diffs').query({ businessId: s.A.businessId }).expect(200)).body);
    expect(panel).toContain('Ödeme alma yetkisi yok');
    expect(panel).toContain('Ali Garson');
  });
});
