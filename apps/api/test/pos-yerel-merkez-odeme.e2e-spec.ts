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
import { remainingPaymentKey } from '../src/pos/offline.service';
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

  function op(key: Buffer, originId: string, kind: 'OPEN' | 'COMMAND', ticketId: string, body: Body, sent?: Body, extra: Record<string, unknown> = {}) {
    const membershipId = s.waiter.membershipId;
    const sig = signOp(key, { opId: body.clientOpId, ticketId, kind, membershipId, body });
    return { kind, ...(kind === 'COMMAND' ? { ticketId } : {}), body: sent ?? body, origin: { terminalId: originId, membershipId, staffName: 'Ali Garson', deviceTime: now(), sig, ...extra } };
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

  it('cihazdan iade edildiği beyan edilen kimlikle ana kasadan gelen nakit adisyona işlenmez, bir kez farka yazılır', async () => {
    const t = await ticketWith([pide]);
    const body = pay(t, 12000, 12000);
    await s.M().post(`/pos/ops/${body.clientOpId}/abandon`).send({
      ticketId: t.id, startedByMembershipId: s.waiter.membershipId, amount: 12000, returnedOnDevice: true, approval: { membershipId: s.manager.membershipId, pin: '8642' },
    }).expect(200);
    for (let i = 0; i < 2; i++) expect(await one(k2Pay(t, body))).toMatchObject({ status: 'ok', ticket: { status: 'OPEN', paidTotal: 0 } });
    expect(await payments(t.id)).toEqual([]);
    // Nakit kaybolmaz: denetlenmek üzere bir kez farka yazılır.
    expect(await diffs(body.clientOpId)).toEqual([expect.objectContaining({ amount: 12000, resolution: 'KEPT', reason: 'PAYMENT_ABANDONED' })]);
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
    const viaHub = await one(k2Pay(t, body));
    expect(viaHub.status).toBe('ok');
    // İkinci kasa kendi kuyruğundaki ödemeyi bu kimlikten tanır: sunucudaki adisyona girmiş.
    expect(viaHub.ticket.appliedOps).toContain(body.clientOpId);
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
    // Tamamı kasa farkına yazılan ödeme adisyona girmedi.
    expect(r.ticket.appliedOps).toContain(first.clientOpId);
    expect(r.ticket.appliedOps).not.toContain(second.clientOpId);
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

  it('"alınmadı" diye kapatılan nakdin ana kasa kopyası ayrı nedenle farka yazılır: kim, ne zaman, olası mükerrer', async () => {
    const sW2 = await s.kit.login(kasa2.deviceToken, s.waiter.membershipId, '1357');
    const own = s.kit.terminal(kasa2.deviceToken, sW2);
    const t = await ticketWith([pide]);
    const body = pay(t, 12000, 12000);
    await own.post(`/pos/ops/${body.clientOpId}/abandon`).send({ ticketId: t.id, startedByMembershipId: s.waiter.membershipId, amount: 12000 }).expect(200);
    // Hesap, müdür tarafından yeniden tahsil edildi.
    await s.M().post(`/pos/tickets/${t.id}/lock`).send({ takeover: true }).expect(200);
    const again = (await s.M().post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: t.version, type: 'PAY', paymentMethodId: cash, mode: 'AMOUNT', amount: 12000 }).expect(200)).body.ticket;
    const r = await one(k2Pay(t, body));
    expect(r).toMatchObject({ status: 'ok', held: { applied: 0, amount: 12000, reason: 'PAYMENT_ABANDONED' } });
    const [d] = await diffs(body.clientOpId);
    expect(d).toMatchObject({ amount: 12000, resolution: 'KEPT', reason: 'PAYMENT_ABANDONED' });
    expect(d.note).toMatch(/Ali Garson bu ödemeyi \d{2}\.\d{2}\.\d{4} \d{2}:\d{2} saatinde "alınmadı" diye kapatmıştı/);
    expect(d.note).toMatch(/para gerçekten alındı mı kontrol edin/);
    expect(d.note).toMatch(/Olası mükerrer/);
    expect(d.note).toContain(`12000 kuruş, ödeme ${again.payments[0].id.slice(0, 8)}`);
    // İki bilgi birlikte döner; kasa farkı önceliklidir. Tekrar yeni kayıt açmaz.
    expect((await own.get(`/pos/ops/${body.clientOpId}`).expect(200)).body).toMatchObject({ applied: false, abandoned: { byName: 'Ali Garson' }, cashDiff: { amount: 12000, reason: 'PAYMENT_ABANDONED' } });
    expect((await one(k2Pay(t, body))).held).toMatchObject({ reason: 'PAYMENT_ABANDONED' });
    expect(await diffs(body.clientOpId)).toHaveLength(1);
    expect((await k.db.query(`SELECT count(*)::int AS n FROM audit_logs WHERE action = 'pos.payment_abandoned_late' AND meta->>'clientOpId' = $1`, [body.clientOpId])).rows[0].n).toBe(1);
    const report = (await s.admin().get('/pos-admin/reports/cash-diffs').query({ businessId: s.A.businessId }).expect(200)).body;
    expect(report.rows).toContainEqual(expect.objectContaining({ reason: 'PAYMENT_ABANDONED', reasonLabel: '"Alınmadı" diye kapatılan ödeme sonradan geldi' }));
  });

  it('kapatma ile ana kasa kopyası aynı anda gelirse tek fark yazılır', async () => {
    const sW2 = await s.kit.login(kasa2.deviceToken, s.waiter.membershipId, '1357');
    for (let i = 0; i < 6; i++) {
      const t = await ticketWith([pide]);
      await one(k2Pay(t, pay(t, 12000, 12000)));
      const body = pay(t, 12000, 12000);
      const [h, a] = await Promise.all([one(k2Pay(t, body)), s.kit.terminal(kasa2.deviceToken, sW2).post(`/pos/ops/${body.clientOpId}/abandon`).send({ ticketId: t.id, startedByMembershipId: s.waiter.membershipId, amount: 12000 })]);
      expect([h.status, a.status]).toEqual(['ok', 200]);
      const [d, more] = await diffs(body.clientOpId);
      expect(more).toBeUndefined();
      // Kapatma önce kazandıysa neden onu söyler; fark önce yazıldıysa ilk neden kalır. Kimlik iki durumda da kapanır.
      expect(h.held.reason).toBe(d.reason);
      expect(a.body.abandoned).toBeTruthy();
      expect(a.body.cashDiff ? d.reason !== 'PAYMENT_ABANDONED' : d.reason === 'PAYMENT_ABANDONED').toBe(true);
    }
  });

  it('kısmi farkla kapatılmış kimliğin ana kasa kopyasında kalan nakit ikinci farka yazılır; tekrarı yenisini açmaz', async () => {
    const sW2 = await s.kit.login(kasa2.deviceToken, s.waiter.membershipId, '1357');
    const own = s.kit.terminal(kasa2.deviceToken, sW2);
    const all = async (ticketId: string) => (await k.db.query('SELECT id, client_op_id, amount, resolution, reason, note FROM pos_cash_diffs WHERE ticket_id = $1 ORDER BY created_at', [ticketId])).rows;
    const partial = async (extra: Record<string, unknown> = {}) => {
      const t = await ticketWith([pide]);
      const body = pay(t, 12000, 12000, { tendered: 20000, ...extra });
      await own.post('/pos/offline/cash-diffs').send({ clientOpId: body.clientOpId, ticketId: t.id, paymentMethodId: cash, amount: 2000, resolution: 'REFUNDED', reason: 'OVERPAID' }).expect(201);
      await own.post(`/pos/ops/${body.clientOpId}/abandon`).send({ ticketId: t.id, startedByMembershipId: s.waiter.membershipId, amount: 12000 }).expect(200);
      return { t, body };
    };
    for (const tip of [0, 500]) {
      const { t, body } = await partial(tip ? { tip } : {});
      const r = await one(k2Pay(t, body));
      // Alınan 20 000 = fark (2 000 + kalan) + para üstü; adisyona hiçbir şey işlenmedi.
      const held = { applied: 0, amount: 12000 + tip, reason: 'PAYMENT_ABANDONED', tendered: 20000, tip: 0, change: 8000 - tip };
      expect(r).toMatchObject({ status: 'ok', held });
      const rows = await all(t.id);
      expect(rows).toEqual([
        expect.objectContaining({ client_op_id: body.clientOpId, amount: 2000, resolution: 'REFUNDED', reason: 'OVERPAID' }),
        expect.objectContaining({ id: r.held.cashDiffId, amount: 10000 + tip, resolution: 'KEPT', reason: 'PAYMENT_ABANDONED' }),
      ]);
      expect(rows[1].note).toMatch(/"alınmadı" diye kapatmıştı.*Daha önce 2000 kuruş kasa farkına yazılmıştı/);
      expect(await payments(t.id)).toEqual([]);
      // Ana kasadan art arda ve aynı anda, sonra cihazın kuyruğundan tekrar: aynı kayıt.
      const again = [await one(k2Pay(t, body)), ...(await Promise.all([one(k2Pay(t, body)), one(k2Pay(t, body))]))];
      again.push((await own.post('/pos/replay').send({ ops: [{ kind: 'COMMAND', ticketId: t.id, body }] }).expect(200)).body.results[0]);
      for (const x of again) expect(x).toMatchObject({ status: 'ok', held: { ...held, cashDiffId: r.held.cashDiffId } });
      expect(await all(t.id)).toHaveLength(2);
      // Durum ucu ilk farkı ve kalanı birlikte gösterir.
      expect((await own.get(`/pos/ops/${body.clientOpId}`).expect(200)).body).toMatchObject({ applied: false, abandoned: { byName: 'Ali Garson' }, cashDiff: { amount: 2000 }, cashDiffRest: { id: r.held.cashDiffId, amount: 10000 + tip, reason: 'PAYMENT_ABANDONED' } });
      // Panel raporu iki satırı da sayar.
      const report = (await s.admin().get('/pos-admin/reports/cash-diffs').query({ businessId: s.A.businessId }).expect(200)).body;
      expect(report.rows.filter((x: { ticketId: string }) => x.ticketId === t.id).map((x: { amount: number }) => x.amount).sort()).toEqual([10000 + tip, 2000].sort());
    }
    // İlk gelişler aynı anda: tek kalan farkı.
    const race = await partial();
    const got = await Promise.all([1, 2, 3].map(() => one(k2Pay(race.t, race.body))));
    for (const x of got) expect(x).toMatchObject({ status: 'ok', held: { amount: 12000, change: 8000 } });
    expect(new Set(got.map((x) => x.held.cashDiffId)).size).toBe(1);
    expect(await all(race.t.id)).toHaveLength(2);
    // Kapatılmamış kısmi farkta kalanı cihaz kendisi işler: yeni fark yok, para üstü yalnız verilendir.
    const open = await ticketWith([pide]);
    const body = pay(open, 12000, 12000, { tendered: 20000 });
    await own.post('/pos/offline/cash-diffs').send({ clientOpId: body.clientOpId, ticketId: open.id, paymentMethodId: cash, amount: 2000, resolution: 'REFUNDED', reason: 'OVERPAID' }).expect(201);
    expect(await one(k2Pay(open, body))).toMatchObject({ status: 'duplicate', held: { applied: 0, amount: 2000, change: 8000 } });
    expect(await all(open.id)).toHaveLength(1);
  });

  describe('kalanı farka yazılan kimliğin türetilmiş "kalanı işle" ödemesi', () => {
    type Client = ReturnType<typeof s.kit.terminal>;
    let own: Client;
    beforeAll(async () => { own = s.kit.terminal(kasa2.deviceToken, await s.kit.login(kasa2.deviceToken, s.waiter.membershipId, '1357')); });
    const next = (id: string) => remainingPaymentKey(id)!;
    const diff = (t: Tkt, clientOpId: string, amount: number, status = 201) =>
      own.post('/pos/offline/cash-diffs').send({ clientOpId, ticketId: t.id, paymentMethodId: cash, amount, resolution: 'REFUNDED', reason: 'OVERPAID' }).expect(status);
    const abandon = (t: Tkt, clientOpId: string, amount: number) =>
      own.post(`/pos/ops/${clientOpId}/abandon`).send({ ticketId: t.id, startedByMembershipId: s.waiter.membershipId, amount }).expect(200);
    /** 12 000 alındı, 2 000'i farka yazıldı, kimlik kapatıldı; `rest` cihazın kalan 10 000 için türettiği ödeme. */
    const partial = async () => {
      const t = await ticketWith([pide]);
      const body = pay(t, 12000, 12000, { tendered: 12000 });
      await diff(t, body.clientOpId, 2000);
      await abandon(t, body.clientOpId, 12000);
      const rest: Body = { ...body, clientOpId: next(body.clientOpId), amount: 10000, tendered: 10000 };
      return { t, body, rest };
    };
    const direct = (t: Tkt, body: Body) => own.post(`/pos/tickets/${t.id}/commands`).send({ ...body, offline: undefined, expectedRemaining: undefined, clientAt: undefined });
    const queue = async (t: Tkt, body: Body) => (await own.post('/pos/replay').send({ ops: [{ kind: 'COMMAND', ticketId: t.id, body }] }).expect(200)).body.results[0];
    /** Adisyondaki ödemeler ve farklar: toplamı alınan nakittir. */
    const money = async (t: Tkt) => ({
      paid: (await payments(t.id)).map((p: { amount: number }) => p.amount),
      diffs: (await k.db.query('SELECT amount FROM pos_cash_diffs WHERE ticket_id = $1 ORDER BY created_at', [t.id])).rows.map((d: { amount: number }) => d.amount),
    });

    it('ana kasa kopyasından sonra işlenmez: doğrudan 409, kuyruktan ve ana kasadan çözülmüş', async () => {
      const { t, body, rest } = await partial();
      const r = await one(k2Pay(t, body));
      expect(r.held).toMatchObject({ applied: 0, amount: 12000 });
      const refused = (await direct(t, rest).expect(409)).body;
      expect(refused.code).toBe('POS_PAYMENT_ABANDONED');
      // Nakit zaten farkta: ileti yeniden girmeye çağırmaz.
      expect(refused.message).toMatch(/kasa farkına yazılmış.*yeniden girmeyin/);
      const held = { applied: 0, amount: 10000, reason: 'PAYMENT_ABANDONED', cashDiffId: r.held.cashDiffId };
      expect(await queue(t, rest)).toMatchObject({ status: 'ok', held });
      expect(await one(k2Pay(t, rest))).toMatchObject({ status: 'ok', held });
      // Durum ucu parayı farkta gösterir; aynı nakit için ikinci fark da açılmaz.
      expect((await own.get(`/pos/ops/${rest.clientOpId}`).expect(200)).body).toMatchObject({ applied: false, abandoned: { byName: 'Ali Garson' }, cashDiff: { id: r.held.cashDiffId, amount: 10000 } });
      expect((await diff(t, rest.clientOpId, 1000, 409)).body.code).toBe('POS_OP_APPLIED');
      expect((await one(k2Pay(t, body))).held).toMatchObject({ applied: 0, amount: 12000 });
      expect(await money(t)).toEqual({ paid: [], diffs: [2000, 10000] });
      // Hesap yeni kimlikle tahsil edilebilir.
      await direct(t, pay(t, 12000, 12000)).expect(200);
    });

    it('önce işlendiyse ödeme kalır, ana kasa kopyası fark yazmaz', async () => {
      const { t, body, rest } = await partial();
      expect((await queue(t, rest)).status).toBe('ok');
      expect((await one(k2Pay(t, body))).status).toBe('duplicate');
      expect(await money(t)).toEqual({ paid: [10000], diffs: [2000] });
      expect((await queue(t, rest)).status).toBe('duplicate');
    });

    it('türetilmiş ödeme de bölündüyse zincirin tamamı sayılır ve kapanır', async () => {
      // 10 000'in 1 000'i daha iade edildi; sıradaki 9 000.
      const a = await partial();
      await diff(a.t, a.rest.clientOpId, 1000);
      const last = { ...a.rest, clientOpId: next(a.rest.clientOpId), amount: 9000, tendered: 9000 };
      expect((await one(k2Pay(a.t, a.body))).held).toMatchObject({ applied: 0, amount: 12000 });
      expect((await direct(a.t, last).expect(409)).body.code).toBe('POS_PAYMENT_ABANDONED');
      expect((await direct(a.t, a.rest).expect(409)).body.code).toBe('POS_PAYMENT_ABANDONED');
      expect(await queue(a.t, last)).toMatchObject({ status: 'ok', held: { applied: 0, amount: 9000 } });
      expect(await money(a.t)).toEqual({ paid: [], diffs: [2000, 1000, 9000] });
      // Aradaki kimliğin kendi farkı da var: durum ucu ikisini ayrı, kuyruk toplamını verir.
      const held = { applied: 0, amount: 10000, reason: 'PAYMENT_ABANDONED' };
      expect(await queue(a.t, a.rest)).toMatchObject({ status: 'ok', held });
      expect(await one(k2Pay(a.t, a.rest))).toMatchObject({ status: 'ok', held });
      const st = (await own.get(`/pos/ops/${a.rest.clientOpId}`).expect(200)).body;
      expect(st).toMatchObject({ applied: false, abandoned: { byName: 'Ali Garson' }, cashDiff: { amount: 1000, reason: 'OVERPAID' }, cashDiffRest: { amount: 9000, reason: 'PAYMENT_ABANDONED' } });
      // Kendi farkı olmayan son kimlikte tek fark kalan farktır.
      const end = (await own.get(`/pos/ops/${last.clientOpId}`).expect(200)).body;
      expect(end.cashDiff).toEqual(st.cashDiffRest);
      expect(end).not.toHaveProperty('cashDiffRest');
      // Zincirin sonu ödenmişse yazılacak kalan yoktur.
      const b = await partial();
      await diff(b.t, b.rest.clientOpId, 1000);
      expect((await queue(b.t, { ...b.rest, clientOpId: next(b.rest.clientOpId), amount: 9000, tendered: 9000 })).status).toBe('ok');
      await one(k2Pay(b.t, b.body));
      expect(await money(b.t)).toEqual({ paid: [9000], diffs: [2000, 1000] });
      // Zincirin sonu ödenmiş, yalnız bahşiş kalmışsa: aradaki kimlik işleneni ve farkların toplamını birlikte verir.
      const c = await partial();
      await diff(c.t, c.rest.clientOpId, 1000);
      expect((await queue(c.t, { ...c.rest, clientOpId: next(c.rest.clientOpId), amount: 9000, tendered: 9000 })).status).toBe('ok');
      await one(k2Pay(c.t, { ...c.body, tip: 500, tendered: 12500 }));
      expect(await money(c.t)).toEqual({ paid: [9000], diffs: [2000, 1000, 500] });
      expect(await queue(c.t, c.rest)).toMatchObject({ status: 'ok', held: { applied: 9000, amount: 1500 } });
    });

    it('kapanan kimlikle gelen kasa farkı çözülmüş döner, yeni fark açmaz; kasiyerin başka kararı farkın notunda kalır', async () => {
      const { t, body, rest } = await partial();
      const { cashDiffId } = (await one(k2Pay(t, body))).held;
      const send = (extra: Record<string, unknown>) =>
        own.post('/pos/offline/cash-diffs').send({ clientOpId: rest.clientOpId, ticketId: t.id, paymentMethodId: cash, amount: 10000, resolution: 'KEPT', reason: 'TICKET_CLOSED', ...extra }).expect(409);
      const said = async () => (await k.db.query(`SELECT meta FROM audit_logs WHERE action = 'pos.cash_diff_declared' AND entity_id = $1 ORDER BY created_at`, [cashDiffId])).rows.map((r: { meta: object }) => r.meta);
      const note = async () => (await k.db.query('SELECT note FROM pos_cash_diffs WHERE id = $1', [cashDiffId])).rows[0].note as string;
      const first = await note();
      // Kayıttakiyle aynı karar: eklenecek bilgi yok.
      const same = (await send({})).body;
      expect(same).toMatchObject({ code: 'POS_OP_APPLIED', cashDiffId, amount: 10000 });
      expect(same.message).toMatch(/kasa farkına yazılmış/);
      expect([await note(), await said()]).toEqual([first, []]);
      // Başka tutar ya da iade: karar kaybolmaz; aynı istek (aynı anda da) bir kez yazılır.
      const other = { amount: 7000, resolution: 'REFUNDED' };
      await Promise.all([send(other), send(other)]);
      expect((await send(other)).body.code).toBe('POS_OP_APPLIED');
      expect(await said()).toEqual([expect.objectContaining({ clientOpId: rest.clientOpId, amount: 7000, resolution: 'REFUNDED', recordedAmount: 10000, recordedResolution: 'KEPT', staff: 'Ali Garson' })]);
      const after = await note();
      expect(after.startsWith(first)).toBe(true);
      expect(after.slice(first.length)).toMatch(/^ Kasada başka karar yazıldı: Ali Garson, 7000 kuruş müşteriye iade edildi\./);
      const report = (await s.admin().get('/pos-admin/reports/cash-diffs').query({ businessId: s.A.businessId }).expect(200)).body;
      expect(report.rows.find((x: { id: string }) => x.id === cashDiffId)).toMatchObject({ amount: 10000, resolution: 'KEPT', note: after });
      // Ödeme başka adisyona taşınmış olsa da aynı nakittir.
      expect((await send({ ...other, ticketId: (await ticketWith([pide])).id })).body.code).toBe('POS_OP_APPLIED');
      // Başka yöntem aynı nakit değildir: kuyruktan silme talimatı verilmez.
      expect((await send({ paymentMethodId: randomUUID() })).body.code).toBe('POS_CASH_DIFF_CONFLICT');
      // Bir kimlik notu sınırsız büyütemez.
      for (let i = 1; i <= 8; i++) await send({ amount: i });
      expect(await said()).toHaveLength(5);
      expect(await money(t)).toEqual({ paid: [], diffs: [2000, 10000] });
    });

    it('türetilmiş kimlik de "alınmadı" diye kapatılmışsa iki kopya hangi sırayla gelirse gelsin nakit bir kez farka yazılır', async () => {
      for (const order of [['body', 'rest'], ['rest', 'body']] as const) {
        const x = await partial();
        await abandon(x.t, x.rest.clientOpId, 10000);
        for (const which of order) expect((await one(k2Pay(x.t, x[which]))).status).not.toBe('error');
        expect(await money(x.t)).toEqual({ paid: [], diffs: [2000, 10000] });
      }
    });

    it('iki yol aynı anda gelirse nakit ya ödemede ya farktadır', async () => {
      const seen = new Set<string>();
      for (let i = 0; i < 18; i++) {
        const { t, body, rest } = await partial();
        const send = [() => direct(t, rest), () => queue(t, rest), () => one(k2Pay(t, rest))][i % 3];
        const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
        // Sıra her turda biraz kayar: iki kazanan da görülsün.
        const late = (i % 6) * 25;
        const [r, h] = await Promise.all([wait(i < 9 ? late : 0).then(send), wait(i < 9 ? 0 : late).then(() => one(k2Pay(t, body)))]);
        const got = await money(t);
        const paid = got.paid.length > 0;
        seen.add(paid ? 'ödeme' : 'fark');
        expect(got).toEqual(paid ? { paid: [10000], diffs: [2000] } : { paid: [], diffs: [2000, 10000] });
        expect(h.status).toBe(paid ? 'duplicate' : 'ok');
        if (i % 3) {
          expect(r.status).toBe('ok');
          if (paid) expect(r.held).toBeUndefined();
          else expect(r.held).toMatchObject({ applied: 0, amount: 10000, reason: 'PAYMENT_ABANDONED' });
        } else expect([r.status, r.body.code]).toEqual(paid ? [200, undefined] : [409, 'POS_PAYMENT_ABANDONED']);
      }
      expect([...seen].sort()).toEqual(['fark', 'ödeme']);
    });

    /** Cihazın kasa farkı isteği; `ticketId` verilmezse cihaz adisyonu tanımıyordur. */
    const declare = (clientOpId: string, extra: Record<string, unknown> = {}) =>
      own.post('/pos/offline/cash-diffs').send({ clientOpId, paymentMethodId: cash, amount: 10000, resolution: 'KEPT', reason: 'TICKET_CLOSED', ...extra });
    const total = async (...ids: string[]) =>
      (await k.db.query('SELECT coalesce(sum(amount), 0)::int AS n FROM pos_cash_diffs WHERE ticket_id = ANY($1::uuid[]) OR client_op_id = ANY($1::uuid[])', [ids])).rows[0].n as number;

    it('farkı ana kasa kopyası yazdıysa cihazın kasa farkı isteği çözülmüş döner; cihazın kendi yazdığı farkta eşitlik aranır', async () => {
      // Kapatılmış türetilmiş kimliğin kendi kopyası önce geldi: fark doğrudan o kimlikle yazıldı.
      const a = await partial();
      await abandon(a.t, a.rest.clientOpId, 10000);
      const wrote = (await one(k2Pay(a.t, a.rest))).held;
      expect(wrote).toMatchObject({ applied: 0, amount: 10000 });
      await one(k2Pay(a.t, a.body));
      for (const extra of [{}, { resolution: 'REFUNDED' }, { ticketId: a.t.id, amount: 7000 }]) {
        const r = await declare(a.rest.clientOpId, extra).expect(409);
        expect(r.body).toMatchObject({ code: 'POS_OP_APPLIED', cashDiffId: wrote.cashDiffId, amount: 10000 });
      }
      expect((await declare(a.rest.clientOpId, { paymentMethodId: card }).expect(409)).body.code).toBe('POS_CASH_DIFF_CONFLICT');
      expect(await money(a.t)).toEqual({ paid: [], diffs: [2000, 10000] });
      // Kapatma yok: adisyon ödenmişti, nakdin tamamı ana kasadan farka yazıldı; kasiyer iade ettiğini söylüyor.
      const t = await ticketWith([pide]);
      await one(k2Pay(t, pay(t, 12000, 12000)));
      const late = pay(t, 12000, 12000);
      const { cashDiffId } = (await one(k2Pay(t, late))).held;
      const say = { ticketId: t.id, amount: 12000, resolution: 'REFUNDED' };
      const both = await Promise.all([declare(late.clientOpId, say), declare(late.clientOpId, say)]);
      expect(both.map((r) => [r.status, r.body.code])).toEqual([[409, 'POS_OP_APPLIED'], [409, 'POS_OP_APPLIED']]);
      expect((await k.db.query(`SELECT meta FROM audit_logs WHERE action = 'pos.cash_diff_declared' AND entity_id = $1`, [cashDiffId])).rows).toHaveLength(1);
      expect(await money(t)).toEqual({ paid: [12000], diffs: [12000] });
      // Bir kısmı adisyona işlendi, fazlası ana kasadan farkta: "kalanı işle" isteği yeni ödeme türetmesin diye yine 409.
      const u = await ticketWith([pide, ayran]);
      await one(k2Pay(u, pay(u, 10000, 15000)));
      const over = pay(u, 12000, 15000);
      expect((await one(k2Pay(u, over))).held).toMatchObject({ applied: 5000, amount: 7000 });
      expect((await declare(over.clientOpId, { ticketId: u.id, amount: 7000, resolution: 'REFUNDED', reason: 'OVERPAID' }).expect(409)).body.code).toBe('POS_OP_APPLIED');
      // Cihazın kendi yazdığı fark: başka tutar ya da karar hâlâ çakışmadır.
      const w = await ticketWith([pide]);
      const mine = randomUUID();
      await declare(mine, { ticketId: w.id }).expect(201);
      expect((await declare(mine, { ticketId: w.id }).expect(201)).body.duplicate).toBe(true);
      expect((await declare(mine, { ticketId: w.id, resolution: 'REFUNDED' }).expect(409)).body.code).toBe('POS_CASH_DIFF_CONFLICT');
    });

    it('adisyonsuz ya da başka adisyonla gelen kasa farkı, asıl kimliğin ana kasa kopyasıyla aynı anda gelse de nakit bir kez yazılır', async () => {
      const other = await ticketWith([pide]);
      const got: number[] = [];
      for (let i = 0; i < 24; i++) {
        const { t, body, rest } = await partial();
        const [d, h] = await Promise.all([
          new Promise((r) => setTimeout(r, (i % 8) * 3)).then(() => declare(rest.clientOpId, i % 2 ? { ticketId: other.id } : {})),
          one(k2Pay(t, body)),
        ]);
        expect([201, 409]).toContain(d.status);
        if (d.status === 409) expect(d.body.code).toBe('POS_OP_APPLIED');
        expect(['ok', 'duplicate']).toContain(h.status);
        got.push(await total(t.id, rest.clientOpId));
      }
      expect(got).toEqual(got.map(() => 12000));
    });

    it('aynı kimliğin ödemesi, kapatması ve adisyonsuz kasa farkı aynı anda gelirse nakit bir yerdedir ve istek hata vermez', async () => {
      const other = await ticketWith([pide]);
      for (let i = 0; i < 16; i++) {
        const t = await ticketWith([pide]);
        const body = pay(t, 12000, 12000, { tendered: 12000 });
        const [p, d] = await Promise.all([
          queue(t, body),
          new Promise((r) => setTimeout(r, (i % 8) * 3)).then(() => declare(body.clientOpId, { amount: 12000 })),
        ]);
        expect([p.status, d.status]).toEqual(['ok', d.status === 201 ? 201 : 409]);
        expect([(await money(t)).paid, await total(body.clientOpId)]).toEqual(d.status === 201 ? [[], 12000] : [[12000], 0]);
        // Türetilmiş kimlik başka adisyonda kapatılırken asıl kimliğin kopyası gelir.
        const x = await partial();
        const [a, h] = await Promise.all([
          own.post(`/pos/ops/${x.rest.clientOpId}/abandon`).send({ ticketId: other.id, startedByMembershipId: s.waiter.membershipId, amount: 10000 }),
          new Promise((r) => setTimeout(r, (i % 4) * 4)).then(() => one(k2Pay(x.t, x.body))),
        ]);
        expect([a.status, h.status]).toEqual([200, 'ok']);
        expect(await money(x.t)).toEqual({ paid: [], diffs: [2000, 10000] });
      }
    });

    it('kapatılmamış ödemenin kısmi farkı ile ana kasa kopyası aynı anda gelirse nakit bir kez sayılır, kopya hata dönmez', async () => {
      const seen = new Set<string>();
      for (let i = 0; i < 30; i++) {
        // Adisyonda alınandan az kalmış: kasiyer cihazda "kalanı işle, fazlasını iade et" seçiyor.
        const left = i % 2 ? 10000 : 5000;
        const t = await ticketWith([pide]);
        await one(k2Pay(t, pay(t, 12000 - left, 12000)));
        const body = pay(t, 12000, 12000, { tendered: 12000 });
        const [d, h] = await Promise.all([
          new Promise((r) => setTimeout(r, (i % 10) * 25)).then(() => declare(body.clientOpId, { ticketId: t.id, amount: 12000 - left, resolution: 'REFUNDED', reason: 'OVERPAID' })),
          one(k2Pay(t, body)),
        ]);
        expect([201, 409]).toContain(d.status);
        expect(['ok', 'duplicate']).toContain(h.status);
        if (d.status === 201) {
          // Kalanı cihaz türetilmiş kimlikle kendisi işler.
          const rest = { ...body, clientOpId: next(body.clientOpId), amount: left, tendered: left, expectedRemaining: left };
          expect((await queue(t, rest)).status).toBe('error'); // eski sürüm; istemci güncel sürümle yineler
          const version = (await k.db.query('SELECT version FROM pos_tickets WHERE id = $1', [t.id])).rows[0].version;
          expect((await queue(t, { ...rest, version })).status).toBe('ok');
          expect((await one(k2Pay(t, body))).status).toBe('duplicate');
        }
        seen.add(d.status === 201 ? 'cihaz' : 'kopya');
        expect(await money(t)).toEqual({ paid: [12000 - left, left], diffs: [12000 - left] });
      }
      expect([...seen].sort()).toEqual(['cihaz', 'kopya']);
    });

    it('tamamı kasa farkına yazılmış ödeme geç ve doğrudan gelirse işlenmez', async () => {
      for (const extra of [{}, { mode: 'FULL', amount: undefined }]) {
        const t = await ticketWith([pide]);
        const body = pay(t, 12000, 12000, { tendered: 12000 });
        await declare(body.clientOpId, { ticketId: t.id, amount: 12000 }).expect(201);
        const refused = (await direct(t, { ...body, ...extra }).expect(409)).body;
        expect(refused.code).toBe('POS_PAYMENT_ABANDONED');
        expect(refused.message).toMatch(/kasa farkına yazılmış/);
        expect(await money(t)).toEqual({ paid: [], diffs: [12000] });
      }
    });

    it('kimliğin hem kendi kalan farkı hem asıl kimliğin kalan farkı varsa toplam hepsini sayar', async () => {
      const { t, body, rest } = await partial();
      await diff(t, rest.clientOpId, 1000);
      await abandon(t, rest.clientOpId, 10000);
      expect((await one(k2Pay(t, rest))).held).toMatchObject({ applied: 0, amount: 10000 });
      expect((await one(k2Pay(t, { ...body, tip: 500, tendered: 12500 }))).held).toMatchObject({ applied: 0, amount: 12500 });
      expect(await money(t)).toEqual({ paid: [], diffs: [2000, 1000, 9000, 500] });
      const held = { applied: 0, amount: 10500, reason: 'PAYMENT_ABANDONED' };
      expect((await queue(t, rest)).held).toMatchObject(held);
      expect((await one(k2Pay(t, rest))).held).toMatchObject(held);
    });

    it('türetilmiş kimlik başka adisyonda elle kapatılmışsa da nakit asıl kimliğin kalan farkındadır', async () => {
      const { t, body, rest } = await partial();
      const moved = await ticketWith([pide]);
      await abandon(moved, rest.clientOpId, 10000);
      const { cashDiffId } = (await one(k2Pay(t, body))).held;
      for (const extra of [{ ticketId: moved.id }, {}, { ticketId: moved.id, resolution: 'REFUNDED' }])
        expect((await declare(rest.clientOpId, extra).expect(409)).body).toMatchObject({ code: 'POS_OP_APPLIED', cashDiffId, amount: 10000 });
      const held = { applied: 0, amount: 10000, cashDiffId };
      expect(await queue(moved, rest)).toMatchObject({ status: 'ok', held });
      expect(await one(k2Pay(moved, rest))).toMatchObject({ status: 'ok', held });
      expect((await own.get(`/pos/ops/${rest.clientOpId}`).expect(200)).body).toMatchObject({ applied: false, cashDiff: { id: cashDiffId, amount: 10000 } });
      // Doğrudan gelirse ileti parayı yeniden girmeye çağırmaz.
      const refused = (await direct(moved, rest).expect(409)).body;
      expect(refused.code).toBe('POS_PAYMENT_ABANDONED');
      expect(refused.message).toMatch(/kasa farkına yazılmış.*yeniden girmeyin/);
      expect([await money(t), await money(moved)]).toEqual([{ paid: [], diffs: [2000, 10000] }, { paid: [], diffs: [] }]);
    });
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
  /** Alınan nakdin her kuruşu: adisyona işlenen + bahşiş + para üstü + kasa farkı = alınan. */
  async function money(clientOpId: string) {
    const p = (await k.db.query(`SELECT amount, tip, tendered, change FROM pos_ticket_payments WHERE client_op_id = $1 AND status = 'SUCCESS'`, [clientOpId])).rows;
    const d = (await k.db.query(`SELECT amount FROM pos_cash_diffs WHERE client_op_id = $1`, [clientOpId])).rows;
    const a = (await k.db.query(`SELECT meta FROM audit_logs WHERE action = 'pos.hub_pay_held' AND meta->>'clientOpId' = $1`, [clientOpId])).rows;
    expect(p.length).toBeLessThanOrEqual(1);
    expect(d.length).toBeLessThanOrEqual(1);
    const paid = p[0] ?? { amount: 0, tip: 0, change: 0 };
    // Ödeme satırı yoksa verilen para üstü kasa farkının denetim kaydındadır.
    const change = p[0] ? paid.change : (a[0]?.meta.change ?? 0);
    return { applied: paid.amount, tip: paid.tip, change, diff: d[0]?.amount ?? 0 };
  }

  it('para değişmezi: bahşişli/bahşişsiz × kalan tam/kısmi/sıfır — adisyon + bahşiş + para üstü + fark = alınan', async () => {
    const tendered = 20000;
    for (const tip of [0, 1000]) {
      for (const state of ['tam', 'kısmi', 'sıfır'] as const) {
        const t = await ticketWith([pide]);
        let seen: Pick<Tkt, 'version'> = t;
        if (state !== 'tam') {
          const first = await one(k2Pay(t, pay(t, state === 'kısmi' ? 5000 : 12000, 12000)));
          expect(first.status).toBe('ok');
          seen = first.ticket;
        }
        // İkinci kasa eski hali (kalan 12 000) görüp 20 000 aldı, bahşiş `tip`.
        const body = pay(seen, 12000, 12000, { tendered, ...(tip ? { tip } : {}) });
        const r = await one(k2Pay(t, body));
        expect(r.status).toBe('ok');
        const m = await money(body.clientOpId);
        expect({ state, tip, sum: m.applied + m.tip + m.change + m.diff }).toEqual({ state, tip, sum: tendered });
        expect(m.change).toBe(tendered - 12000 - tip);
        if (state === 'tam') expect(m).toMatchObject({ applied: 12000, tip, diff: 0 });
        if (state === 'kısmi') {
          expect(m).toMatchObject({ applied: 7000, tip, diff: 5000 });
          expect(r.held).toMatchObject({ applied: 7000, amount: 5000, tip, tendered, change: tendered - 12000 - tip });
        }
        if (state === 'sıfır') {
          expect(m).toMatchObject({ applied: 0, tip: 0, diff: 12000 + tip });
          expect(r.held).toMatchObject({ applied: 0, amount: 12000 + tip, tendered });
        }
        // Aynı ödeme tekrar gelir (ana kasa ya da cihazın kuyruğu): değişmez, yeni kayıt yok.
        expect(['ok', 'duplicate']).toContain((await one(k2Pay(t, body))).status);
        expect(await money(body.clientOpId)).toEqual(m);
      }
    }
  });

  it('eşzamanlı iki yol (ana kasa iki kez + cihazın kendi kuyruğu): tek ödeme, tek fark, paket durmaz', async () => {
    const sW2 = await s.kit.login(kasa2.deviceToken, s.waiter.membershipId, '1357');
    const direct = s.kit.terminal(kasa2.deviceToken, sW2);
    for (const prior of [5000, 12000]) {
      const t = await ticketWith([pide]);
      const first = await one(k2Pay(t, pay(t, prior, 12000)));
      const body = pay(t, 12000, 12000, { tendered: 20000, tip: 500 });
      const other = await ticketWith([ayran]);
      const after = pay(other, 3000, 3000);
      const res = await Promise.all([
        relay([k2Pay(t, body), k2Pay(other, after)]),
        relay([k2Pay(t, body)]),
        direct.post('/pos/replay').send({ ops: [{ kind: 'COMMAND', ticketId: t.id, body: { ...body, version: first.ticket.version } }] }).expect(200),
      ]);
      const statuses = res.map((x) => x.body.results[0].status);
      expect(statuses).not.toContain('skipped');
      for (const x of res) expect(x.body.results[0].error?.status ?? 200).not.toBe(500);
      // Paketteki sonraki adisyon durmadı.
      expect(res[0].body.results[1].status).toBe('ok');
      const m = await money(body.clientOpId);
      // Yarışta düşen yol yeniden dener; sonunda ödeme kaybolmaz.
      if (m.applied + m.diff === 0) expect((await one(k2Pay(t, body))).status).toMatch(/ok|duplicate/);
      const end = await money(body.clientOpId);
      expect(end.applied + end.tip + end.change + end.diff).toBe(20000);
    }
  });

  it('kasa oturumu kapalıyken gelen nakit kaybolmaz: kasa farkı (DRAWER_REQUIRED)', async () => {
    const t = await ticketWith([pide]);
    const body = pay(t, 12000, 12000, { tendered: 12000 });
    // Bugünün kasa oturumu yok (oturum başka güne taşınır; kapalı oturum değil, o DAY_CLOSED olur).
    await k.db.query(`UPDATE pos_drawer_sessions SET business_date = business_date - 30 WHERE id = $1`, [drawerSessionId]);
    try {
      const r = await one(k2Pay(t, body));
      expect(r).toMatchObject({ status: 'ok', held: { applied: 0, amount: 12000, reason: 'DRAWER_REQUIRED' } });
    } finally {
      await k.db.query(`UPDATE pos_drawer_sessions SET business_date = business_date + 30 WHERE id = $1`, [drawerSessionId]);
    }
    expect(await payments(t.id)).toEqual([]);
    expect((await diffs(body.clientOpId))[0]).toMatchObject({ amount: 12000, reason: 'DRAWER_REQUIRED', resolution: 'KEPT' });
    expect(JSON.stringify((await s.admin().get('/pos-admin/reports/cash-diffs').query({ businessId: s.A.businessId }).expect(200)).body)).toContain('Kasa oturumu kapalıydı');
  });

  it('kaldırılan kasa: iptalden önce alınan nakit işlenir; iptalden sonraki ret denetim kaydında tutarıyla görünür', async () => {
    const kasa3 = await s.kit.pairedTerminal(s.A, s.A.branchId, 'Kasa 3');
    await s.kit.login(kasa3.deviceToken, s.waiter.membershipId, '1357');
    const k3 = b64((await s.kit.terminal(kasa3.deviceToken).get('/pos/hub').expect(200)).body.hub.opKey);
    const epoch = (await s.kit.terminal(s.till.deviceToken).get('/pos/hub').expect(200)).body.hub.epoch as number;
    const t = await ticketWith([pide], { key: k3, id: kasa3.id });
    const soldAt = Date.now() - 60_000;
    await s.admin().delete(`/pos/terminals/${kasa3.id}`).expect(200);
    const before = pay(t, 5000, 12000, { clientAt: new Date(soldAt).toISOString() });
    const ok = await one(op(k3, kasa3.id, 'COMMAND', t.id, before, undefined, { hubAt: soldAt, hubEpoch: epoch }));
    expect(ok.status).toBe('ok');
    expect((await payments(t.id)).map((p: { amount: number }) => p.amount)).toEqual([5000]);
    const late = pay(ok.ticket, 7000, 7000, { tendered: 10000 });
    const no = await one(op(k3, kasa3.id, 'COMMAND', t.id, late, undefined, { hubAt: Date.now() + 120_000, hubEpoch: epoch }));
    expect(no.error).toMatchObject({ status: 403, code: 'HUB_TERMINAL_REVOKED' });
    const audits = (await k.db.query(`SELECT meta FROM audit_logs WHERE action = 'pos.hub_relay_rejected' AND meta->>'clientOpId' = $1`, [late.clientOpId])).rows;
    expect(audits[0].meta.pay).toMatchObject({ amount: 7000, tendered: 10000 });
  });
  it('imzası geçerli ama personeli kalıcı reddedilen nakit kasa farkına yazılır (UNAUTHORIZED); imza geçersizse yazılmaz', async () => {
    // Personelin bu cihazda PIN girişi yok: kalıcı ret (HUB_STAFF_NOT_ALLOWED).
    const kasa4 = await s.kit.pairedTerminal(s.A, s.A.branchId, 'Kasa 4');
    const k4 = b64((await s.kit.terminal(kasa4.deviceToken).get('/pos/hub').expect(200)).body.hub.opKey);
    const t = await ticketWith([pide]);
    const body = pay(t, 12000, 12000, { tendered: 15000, tip: 500 });
    // Sahte kayıt (gönderilen gövde imzalanandan farklı): ret, kasa farkı yok.
    const forged = await one(op(k4, kasa4.id, 'COMMAND', t.id, body, { ...body, amount: 90000 }));
    expect(forged.error).toMatchObject({ status: 403, code: 'HUB_SIG_INVALID' });
    expect(await diffs(body.clientOpId)).toEqual([]);
    const r = await one(op(k4, kasa4.id, 'COMMAND', t.id, body));
    expect(r).toMatchObject({ status: 'ok', held: { applied: 0, amount: 12500, reason: 'UNAUTHORIZED' } });
    expect(await payments(t.id)).toEqual([]);
    expect((await diffs(body.clientOpId))[0]).toMatchObject({ amount: 12500, reason: 'UNAUTHORIZED', terminal_id: kasa4.id });
    // Kesin sonuç: tekrar gelirse aynı fark, yeni kayıt yok.
    expect((await one(op(k4, kasa4.id, 'COMMAND', t.id, body))).held).toMatchObject({ amount: 12500 });
    expect(await diffs(body.clientOpId)).toHaveLength(1);
  });

  it('kasiyer çakışmayı cihazda çözdüyse (güvenilir bağ) ana kasa kopyası fark yazmaz; bağ yoksa fark "olası mükerrer" notuyla', async () => {
    const sW2 = await s.kit.login(kasa2.deviceToken, s.waiter.membershipId, '1357');
    const direct = s.kit.terminal(kasa2.deviceToken, sW2);
    // a) Cihaz kendi kasa farkını yazdı (para geri verildi): ana kasa kopyası yeniden işlenmez.
    const t = await ticketWith([pide]);
    const first = await one(k2Pay(t, pay(t, 12000, 12000)));
    const old = pay(t, 12000, 12000, { tendered: 12000 });
    await direct.post('/pos/offline/cash-diffs').send({ clientOpId: old.clientOpId, ticketId: t.id, paymentMethodId: cash, amount: 12000, resolution: 'REFUNDED', reason: 'TICKET_CLOSED' }).expect(201);
    const ra = await one(k2Pay(t, old));
    expect(['ok', 'duplicate']).toContain(ra.status);
    expect(await diffs(old.clientOpId)).toEqual([expect.objectContaining({ amount: 12000, resolution: 'REFUNDED' })]);
    expect(await payments(t.id)).toHaveLength(1);
    expect(first.ticket.status).toBe('PAID');
    // b) "Kalanı işle, fazlasını iade et": kalan türetilmiş anahtarla ödendi; ana kasa kopyası işlenmez.
    const u = await ticketWith([pide, ayran]);
    await one(k2Pay(u, pay(u, 10000, 15000)));
    const orig = pay(u, 10000, 15000, { tendered: 10000 });
    await direct.post('/pos/offline/cash-diffs').send({ clientOpId: orig.clientOpId, ticketId: u.id, paymentMethodId: cash, amount: 5000, resolution: 'REFUNDED', reason: 'OVERPAID' }).expect(201);
    const cur = (await s.kit.terminal(kasa2.deviceToken, sW2).get(`/pos/tickets/${u.id}`).expect(200)).body;
    const rest = { ...orig, clientOpId: remainingPaymentKey(orig.clientOpId as string), version: cur.version, amount: 5000, tendered: 5000, expectedRemaining: 5000 };
    expect((await direct.post('/pos/replay').send({ ops: [{ kind: 'COMMAND', ticketId: u.id, body: rest }] }).expect(200)).body.results[0].status).toBe('ok');
    const rb = await one(k2Pay(u, orig));
    expect(['ok', 'duplicate']).toContain(rb.status);
    expect((await payments(u.id)).map((p: { amount: number }) => p.amount)).toEqual([10000, 5000]);
    expect(await diffs(orig.clientOpId)).toEqual([expect.objectContaining({ amount: 5000, resolution: 'REFUNDED' })]);
    // c) Bağ yok (cihaz yeni anahtarla yeniden aldı): fark yazılır ama notu karşılaştırma ister.
    const w = await ticketWith([pide]);
    const again = pay(w, 12000, 12000);
    expect((await one(k2Pay(w, again))).status).toBe('ok');
    const lost = pay(w, 12000, 12000);
    const rc = await one(k2Pay(w, lost));
    expect(rc.held).toMatchObject({ amount: 12000 });
    expect((await diffs(lost.clientOpId))[0].note).toMatch(/Olası mükerrer: aynı adisyonda aynı personelin ödemesiyle karşılaştırın/);
  });

  describe('iki kasada iki ayrı personel (düzenleme kirası)', () => {
    const own = (t: { id: string }, body: Record<string, unknown>) => s.M().post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), offline: true, clientAt: now(), ...body });
    let third: ReturnType<typeof s.M>;
    let thirdToken: string;
    beforeAll(async () => {
      const till = await s.kit.pairedTerminal(s.A, s.A.branchId, 'Kasa 3');
      thirdToken = till.deviceToken;
      third = s.kit.terminal(till.deviceToken, await s.kit.login(till.deviceToken, s.manager.membershipId, '8642'));
    });
    const status = async (id: string) => (await k.db.query(`SELECT status, total, paid_total, lock_terminal_id FROM pos_tickets WHERE id = $1`, [id])).rows[0];

    it('ana kasanın kendi ödemeleri arasında taşıdığı nakit kiraya takılmaz: hepsi adisyona işlenir, kasa farkı yazılmaz', async () => {
      const t = (await s.M().post('/pos/tickets').send({ clientOpId: randomUUID(), offline: true, clientAt: now() }).expect(200)).body.ticket as Tkt;
      const v2 = (await own(t, { version: 1, type: 'ADD_ITEM', menuItemId: pide }).expect(200)).body.ticket as Tkt;
      const v3 = (await own(t, { ...pay(v2, 2000, 12000), version: v2.version }).expect(200)).body.ticket as Tkt;
      const k2 = pay(v3, 500, 10000);
      const r = await one(k2Pay(v3, k2));
      expect(r.held).toBeUndefined();
      expect(r).toMatchObject({ status: 'ok', ticket: { paidTotal: 2500 } });
      // Kira ana kasanın ekranında kalır.
      expect((await status(t.id)).lock_terminal_id).toBe(s.till.id);
      const last = await own(t, { ...pay(r.ticket, 9500, 9500), version: r.ticket.version });
      expect([last.status, last.body.ticket?.status]).toEqual([200, 'PAID']);
      expect((await payments(t.id)).map((p) => p.amount)).toEqual([2000, 500, 9500]);
      expect(await diffs(k2.clientOpId)).toEqual([]);
    });

    it('üçüncü kasanın ekranı kirayı tutsa da taşınan nakit işlenir', async () => {
      const t = await ticketWith([ayran]);
      await third.post(`/pos/tickets/${t.id}/lock`).send({}).expect(200);
      const r = await one(k2Pay(t, pay(t, 3000, 3000)));
      expect(r.held).toBeUndefined();
      expect(r.ticket.status).toBe('PAID');
    });

    it('taşınan açılış ve ürün kira almaz: ana kasanın kendi ürünü ve ödemesi ardından işlenir', async () => {
      const t = await ticketWith([pide]);
      expect((await status(t.id)).lock_terminal_id).toBeNull();
      const mine = await own(t, { version: t.version, type: 'ADD_ITEM', menuItemId: ayran });
      expect(mine.status).toBe(200);
      // Kira artık ana kasada: ikinci kasanın sonraki ürünü yine işlenir.
      const r = await one(op(k2Key, kasa2.id, 'COMMAND', t.id, { clientOpId: randomUUID(), version: mine.body.ticket.version, type: 'ADD_ITEM', menuItemId: ayran, offline: true, clientAt: now() }));
      expect(r).toMatchObject({ status: 'ok', ticket: { total: 18000 } });
      const last = await own(t, { ...pay(r.ticket, 18000, 18000), version: r.ticket.version });
      expect([last.status, last.body.ticket?.status]).toEqual([200, 'PAID']);
    });

    it('kasanın kendi kuyruğundaki kesinti nakdi başka personelin kirasına takılmaz; kira ekrandaki kişide kalır', async () => {
      const t = await ticketWith([pide]);
      const ali = s.kit.terminal(thirdToken, await s.kit.login(thirdToken, s.waiter.membershipId, '1357'));
      await ali.post(`/pos/tickets/${t.id}/lock`).send({}).expect(200);
      const holder = (await status(t.id)).lock_terminal_id;
      const first = await own(t, { ...pay(t, 2000, 12000), version: t.version });
      expect([first.status, first.body.ticket?.paidTotal]).toEqual([200, 2000]);
      expect((await status(t.id)).lock_terminal_id).toBe(holder);
      // Kalanı değişmiş hesapta tutar denetimi sürer.
      const stale = await own(t, { ...pay(first.body.ticket, 500, 12000), version: first.body.ticket.version });
      expect([stale.status, stale.body.code]).toEqual([409, 'POS_OFFLINE_PAY_STALE']);
      // Çevrimiçi tahsilat başkasının ekranındaki hesapta bugünkü gibi durur.
      const live = pay(first.body.ticket, 10000, 10000);
      delete live.expectedRemaining;
      const online = await own(t, { ...live, version: first.body.ticket.version, offline: false });
      expect([online.status, online.body.code]).toEqual([409, 'TICKET_LOCKED']);
      expect((await payments(t.id)).map((p) => p.amount)).toEqual([2000]);
    });

    it('ürün ekleme, ana kasadan başka bir kasanın kirasında yine durur', async () => {
      const t = await ticketWith([pide]);
      await third.post(`/pos/tickets/${t.id}/lock`).send({}).expect(200);
      const r = await one(op(k2Key, kasa2.id, 'COMMAND', t.id, { clientOpId: randomUUID(), version: t.version, type: 'ADD_ITEM', menuItemId: ayran, offline: true, clientAt: now() }));
      expect(r).toMatchObject({ status: 'error', error: { status: 409, code: 'TICKET_LOCKED' } });
    });
  });

  // §25: ikinci kasa indirimli saatte satar, ana kasa saat bittikten sonra aktarır.
  it('ikinci kasanın indirimli saatte sattığı ürün geç aktarılınca indirimini korur; ana kasanın alma anından ileri beyan sayılmaz', async () => {
    const MIN = 60_000;
    const at = (minutes: number) => new Date(Date.now() - minutes * MIN);
    await k.db.query(`UPDATE pos_terminals SET paired_at = now() - interval '2 days' WHERE id = $1`, [kasa2.id]);
    await k.db.query(`UPDATE pos_staff_logins SET last_at = now() - interval '3 hours', recent = ARRAY[now() - interval '3 hours']::timestamp[] WHERE terminal_id = $1`, [kasa2.id]);
    const promo = async (start: Date, end: Date) => {
      const promoId = (await s.admin().post('/pos/ops/promotions').send({ businessId: s.A.businessId, name: 'Saatli', effectType: 'PERCENT', effectValue: 5000, itemIds: [pide], startsAt: start.toISOString(), endsAt: end.toISOString() }).expect(201)).body.id;
      // Kampanya dünden beri var: otomatik kampanya, açılmadan önce verilmiş siparişe uygulanmaz.
      await k.db.query(`UPDATE pos_promotions SET created_at = created_at - interval '1 day' WHERE id = $1`, [promoId]);
      return promoId;
    };
    const skew = 20 * MIN; // Ana kasanın saati 20 dk ileri.
    const send = async (o: unknown) => (await s.kit.terminal(s.till.deviceToken).post('/pos/hub/replay').send({ ops: [o], sentAt: Date.now() + skew }).expect(200)).body.results[0];
    const sale = async (clientAt: Date, hubAt: Date) => {
      const id = randomUUID();
      const extra = { hubAt: hubAt.getTime() + skew };
      expect((await send(op(k2Key, kasa2.id, 'OPEN', id, { clientOpId: randomUUID(), id, offline: true, clientAt: at(100).toISOString() }, undefined, { hubAt: at(100).getTime() + skew }))).status).toBe('ok');
      const r = await send(op(k2Key, kasa2.id, 'COMMAND', id, { clientOpId: randomUUID(), version: 1, type: 'ADD_ITEM', menuItemId: pide, offline: true, clientAt: clientAt.toISOString() }, undefined, extra));
      expect(r).toMatchObject({ status: 'ok' });
      return r.ticket;
    };
    const ended = await promo(at(60), at(30));
    // Cihaz 31. dakikada sattı (geçerli), ana kasa 29. dakikada aldı: cihazın gösterdiği fiyat kalır.
    const t = await sale(at(31), at(29));
    expect(t.total).toBe(6000);
    const paid = pay(t, 6000, 6000, { clientAt: at(28).toISOString() });
    expect((await send(op(k2Key, kasa2.id, 'COMMAND', t.id, paid, undefined, { hubAt: at(28).getTime() + skew }))).ticket).toMatchObject({ status: 'PAID', total: 6000 });
    await s.admin().patch(`/pos/ops/promotions/${ended}`).send({ archived: true }).expect(200);
    // Cihaz saati ileri: ana kasa işlemi 80 dk önce almış, cihaz 45 dk önce diyor. Alma anı geçerli.
    await promo(at(60), at(30));
    expect((await sale(at(45), at(80))).total).toBe(12000);
  });
});
