/**
 * Kesintide indirim, ikram, kalem iptali ve zayi (docs/sozlesme/kesintide-indirim-ve-iptal.md):
 * ayar kapalı gelir; ekrandaki tutar sunucununkiyle aynıysa uygulanır, arkasındaki nakit
 * işlenir. Onay ve günlük sınır kesintide de geçerlidir ve işlemin yapıldığı günden sayılır.
 */
import { randomUUID } from 'node:crypto';

import { signOp } from '../src/pos/hub.sign';
import { kitchenApp, kitchenSetup } from './pos6-kit';

jest.setTimeout(240_000);

type Body = Record<string, unknown> & { clientOpId: string };
type Tkt = { id: string; version: number; status: string; total: number; paidTotal: number; lines: { id: string; quantity: number; treat: boolean; removedAt?: string | null }[] };
type Result = { status: string; error?: { status: number; code?: string; details?: Record<string, unknown> } };

describe('Kesintide indirim, ikram ve iptal', () => {
  let k: Awaited<ReturnType<typeof kitchenApp>>;
  let s: Awaited<ReturnType<typeof kitchenSetup>>;
  let pide: string;
  let cash: string;
  let roleId: string;
  let S: () => ReturnType<typeof s.M>;
  let seniorId: string;

  const iso = (ms = 0) => new Date(Date.now() + ms).toISOString();
  const op = (t: Tkt, type: string, offlineAmount: number | undefined, extra: Record<string, unknown> = {}): Body =>
    ({ clientOpId: randomUUID(), version: t.version, type, offline: true, clientAt: iso(), ...(offlineAmount === undefined ? {} : { offlineAmount }), ...extra });
  const pay = (version: number, amount: number): Body =>
    ({ clientOpId: randomUUID(), version, type: 'PAY', paymentMethodId: cash, mode: 'AMOUNT', amount, expectedRemaining: amount, offline: true, clientAt: iso() });
  const replay = async (who: () => ReturnType<typeof s.M>, ticketId: string, ...bodies: Body[]): Promise<Result[]> =>
    (await who().post('/pos/replay').send({ ops: bodies.map((body) => ({ kind: 'COMMAND', ticketId, body })) }).expect(200)).body.results;
  const get = async (id: string): Promise<Tkt> => (await s.M().get(`/pos/tickets/${id}`).expect(200)).body;
  const ops = async (who = s.M) => (await who().get('/pos/terminal/ops').expect(200)).body;
  const allow = (allowOps: boolean) => s.admin().put('/pos/settings').send({ businessId: s.A.businessId, offline: { allowOps } }).expect(200);
  const limits = (v: object) => s.admin().put('/pos/ops/limits').send({ businessId: s.A.businessId, limits: [{ roleId, maxTreatDaily: null, maxVoidCountDaily: null, maxVoidAmountDaily: null, ...v }] }).expect(200);
  const TREAT = { reason: 'İşletme ikramı' }, VOID = { reason: 'Yanlış giriş' };
  const states = (r: Result[]) => r.map((x) => [x.status, x.error?.code]);

  beforeAll(async () => {
    k = await kitchenApp();
    s = await kitchenSetup(k.app, 'Kesintili Lokanta');
    await s.station('Mutfak', { isDefault: true });
    pide = await s.item({ name: 'Pide', price: 5000 });
    const methods = (await s.admin().get('/pos/payment-methods').query({ businessId: s.A.businessId }).expect(200)).body.methods;
    cash = methods.find((m: { kind: string }) => m.kind === 'CASH').id;
    const state = (await s.M().get('/pos/day-end').expect(200)).body;
    if (!state.session) await s.M().post(`/pos/drawers/${state.id}/open`).send({ opening: 0 }).expect(200);
    roleId = (await s.admin().post('/roles').send({ name: 'Kıdemli Garson', permissions: ['POS_SELL', 'POS_DISCOUNT', 'POS_TREAT', 'POS_VOID', 'POS_WASTE'].map((permission) => ({ permission, scope: 'BRANCH' })) }).expect(201)).body.id;
    const senior = await s.kit.invite('Kıdemli Garson', [{ branchId: s.A.branchId }], 'Can Kıdemli');
    seniorId = senior.membershipId;
    await s.admin().put(`/pos/staff/${seniorId}/pin`).send({ pin: '2468' }).expect(200);
    const session = await s.kit.login(s.till.deviceToken, seniorId, '2468');
    S = () => s.kit.terminal(s.till.deviceToken, session);
  });
  afterAll(async () => {
    await k?.db.end();
    await k?.app.close();
  });

  it('kapalı gelir; kapalıyken işlem reddedilir, arkasındaki nakit beklemede kalır', async () => {
    expect((await ops()).offlineOps.allowed).toBe(false);
    const t: Tkt = await s.ticket(s.M(), [[pide, 2]]);
    const r = await replay(s.M, t.id, op(t, 'DISCOUNT', 1000, { discountType: 'PERCENT', discountValue: 1000, reason: 'Sadık müşteri' }), pay(t.version + 1, 9000));
    expect(states(r)).toEqual([['error', 'POS_OFFLINE_OPS_DISABLED'], ['skipped', undefined]]);
    expect(await get(t.id)).toMatchObject({ status: 'OPEN', total: 10_000, paidTotal: 0 });
    await allow(true);
    expect((await ops()).offlineOps.allowed).toBe(true);
  });

  it('indirim, ikram, iptal ve zayi ekrandaki tutarla bir kez uygulanır; nakit hesabı kapatır', async () => {
    const reason = (await ops()).reasons.DISCOUNT[0].name as string;
    const waste = (await ops()).reasons.WASTE.find((r: { needsNote: boolean }) => !r.needsNote).name as string;
    const a: Tkt = await s.ticket(s.M(), [[pide, 2]]);
    const pack = [op(a, 'DISCOUNT', 1000, { discountType: 'PERCENT', discountValue: 1000, reason }), pay(a.version + 1, 9000)];
    expect(states(await replay(s.M, a.id, ...pack))).toEqual([['ok', undefined], ['ok', undefined]]);
    expect(await get(a.id)).toMatchObject({ status: 'PAID', total: 9000, paidTotal: 9000 });
    expect((await replay(s.M, a.id, ...pack)).map((x) => x.status)).toEqual(['duplicate', 'duplicate']);
    expect(await get(a.id)).toMatchObject({ total: 9000, paidTotal: 9000 });

    for (const [type, extra] of [['TREAT', TREAT], ['VOID_LINE', VOID], ['WASTE_LINE', { reason: waste }]] as const) {
      const t: Tkt = await s.ticket(s.M(), [[pide, 3]]);
      const r = await replay(s.M, t.id, op(t, type, 5000, { lineId: t.lines[0]!.id, quantity: 1, ...extra }), pay(t.version + 1, 10_000));
      expect([type, states(r)]).toEqual([type, [['ok', undefined], ['ok', undefined]]]);
      expect(await get(t.id)).toMatchObject({ status: 'PAID', total: 10_000, paidTotal: 10_000 });
    }
  });

  it('tutar farklıysa hiçbir şey yazılmaz; iki tutar da döner', async () => {
    const t: Tkt = await s.ticket(s.M(), [[pide, 3]]);
    const line = t.lines[0]!.id;
    for (const [type, extra] of [['TREAT', TREAT], ['VOID_LINE', VOID], ['DISCOUNT', { discountType: 'AMOUNT', discountValue: 5000, reason: (await ops()).reasons.DISCOUNT[0].name }]] as const) {
      const [r, next] = await replay(s.M, t.id, op(t, type, 4000, { lineId: line, quantity: type === 'DISCOUNT' ? undefined : 1, ...extra }), pay(t.version + 1, 11_000));
      expect(r).toMatchObject({ status: 'error', error: { status: 409, code: 'POS_OFFLINE_AMOUNT_CHANGED', details: { expectedAmount: 4000, amount: 5000 } } });
      expect(next!.status).toBe('skipped');
    }
    const after = await get(t.id);
    expect(after).toMatchObject({ version: t.version, total: 15_000 });
    expect(after.lines).toHaveLength(1);
    // Birden çok kalemde toplam karşılaştırılır.
    const two: Tkt = await s.ticket(s.M(), [pide, { menuItemId: pide, note: 'acısız' }]);
    const lineIds = two.lines.map((l) => l.id);
    expect(lineIds).toHaveLength(2);
    expect(states(await replay(s.M, two.id, op(two, 'TREAT', 5000, { lineIds, ...TREAT })))).toEqual([['error', 'POS_OFFLINE_AMOUNT_CHANGED']]);
    expect(states(await replay(s.M, two.id, op(two, 'TREAT', 10_000, { lineIds, ...TREAT })))).toEqual([['ok', undefined]]);
  });

  it('kesinti onay yerine geçmez: yetkisiz işlem PIN ister, aynı işlem PIN ile uygulanır ve nakit sürer', async () => {
    const t: Tkt = await s.ticket(s.W(), [[pide, 2]]);
    const body = op(t, 'TREAT', 5000, { lineId: t.lines[0]!.id, quantity: 1, ...TREAT });
    const cashOp = pay(t.version + 1, 5000);
    expect(states(await replay(s.W, t.id, body, cashOp))).toEqual([['error', 'POS_APPROVAL_REQUIRED'], ['skipped', undefined]]);
    const ok = (await s.W().post(`/pos/tickets/${t.id}/commands`).send({ ...body, approval: { membershipId: s.manager.membershipId, pin: '8642' } }).expect(200)).body;
    expect(ok.ticket.total).toBe(5000);
    expect(states(await replay(s.W, t.id, body, cashOp))).toEqual([['duplicate', undefined], ['ok', undefined]]);
    expect(await get(t.id)).toMatchObject({ status: 'PAID', paidTotal: 5000 });
  });

  it('tutar yalnız kesintideki dört işlemde ve komutun kendi içinde gönderilir', async () => {
    const t: Tkt = await s.ticket(s.M(), [[pide, 2]]);
    const line = t.lines[0]!.id;
    for (const b of [op(t, 'TREAT', 10_000, { lineId: line, ...TREAT, offline: false }), op(t, 'REMOVE_LINE', 0, { lineId: line })]) {
      expect(states(await replay(s.M, t.id, b))).toEqual([['error', 'POS_COMMAND_INVALID']]);
    }
    const r = (await s.M().post('/pos/replay').send({ ops: [{ kind: 'COMMAND', ticketId: t.id, body: op(t, 'TREAT', 10_000, { lineId: line, ...TREAT }), approval: { membershipId: s.manager.membershipId, pin: '8642' } }] }).expect(200)).body.results;
    expect(states(r)).toEqual([['error', 'HUB_APPROVAL_NOT_ALLOWED']]);
  });

  it('günlük sınır işlemin yapıldığı günden sayılır; geri alınmış cihaz saati sınırı yenilemez', async () => {
    // Şube saatinde gece 03 olsun: dört saat önce dünün işidir ve 12 saat sınırının içindedir.
    const offset = (3 - new Date().getUTCHours() + 36) % 24 - 12;
    const tz = offset === 0 ? 'UTC' : `Etc/GMT${offset > 0 ? '-' : '+'}${Math.abs(offset)}`;
    const before = (await k.db.query('SELECT timezone FROM branches WHERE id = $1', [s.A.branchId])).rows[0].timezone;
    await k.db.query('UPDATE branches SET timezone = $2 WHERE id = $1', [s.A.branchId, tz]);
    try {
      await limits({ maxTreatDaily: 5000 });
      const old = async (hours: number) => {
        const t: Tkt = await s.ticket(S(), [[pide, 2]]);
        await k.db.query(`UPDATE pos_tickets SET opened_at = now() - ($2 || ' hours')::interval WHERE id = $1`, [t.id, hours]);
        return t;
      };
      const treat = (t: Tkt, clientAt = iso()) => op(t, 'TREAT', 5000, { lineId: t.lines[0]!.id, quantity: 1, ...TREAT, clientAt });
      const HOUR = 3_600_000;
      // Dünün ikramı bugünün hakkını yemez; dünün ikincisi dünün sınırına takılır.
      const [a, b, c, d] = [await old(6), await old(6), await old(0), await old(0)];
      expect(states(await replay(S, a.id, treat(a, iso(-4 * HOUR))))).toEqual([['ok', undefined]]);
      expect((await ops(S)).usage).toMatchObject({ treatAmount: 0 });
      expect(states(await replay(S, b.id, treat(b, iso(-4 * HOUR))))).toEqual([['error', 'POS_APPROVAL_REQUIRED']]);
      // Adisyon bugün açılmış: dünü gösteren saat inandırıcı değildir, bugünün hakkından düşer.
      expect(states(await replay(S, c.id, treat(c, iso(-4 * HOUR))))).toEqual([['ok', undefined]]);
      expect((await ops(S)).usage).toMatchObject({ day: new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date()), treatAmount: 5000, voidCount: 0, voidAmount: 0 });
      expect(states(await replay(S, d.id, treat(d)))).toEqual([['error', 'POS_APPROVAL_REQUIRED']]);
      // Üç gün öncesini gösteren saat de bugünden sayılır.
      const e = await old(96);
      expect(states(await replay(S, e.id, treat(e, iso(-72 * HOUR))))).toEqual([['error', 'POS_APPROVAL_REQUIRED']]);
    } finally {
      await limits({});
      await k.db.query('UPDATE branches SET timezone = $2 WHERE id = $1', [s.A.branchId, before]);
    }
  });

  it('ikinci kasanın işlemi ana kasadan geçer; tutar imzalıdır, PIN gövdenin dışındadır', async () => {
    const kasa2 = await s.kit.pairedTerminal(s.A, s.A.branchId, 'Kasa 2');
    await s.kit.login(kasa2.deviceToken, s.waiter.membershipId, '1357');
    await s.kit.login(kasa2.deviceToken, s.manager.membershipId, '8642');
    await s.kit.terminal(s.till.deviceToken).post('/pos/bridge/hello').send({ version: '1.0.0', platform: 'windows kasa', capabilities: { hub: { addresses: ['192.168.1.20'], port: 47820 } } }).expect(200);
    await s.admin().put(`/pos/branches/${s.A.branchId}/hub`).send({ terminalId: s.till.id }).expect(200);
    const key = Buffer.from((await s.kit.terminal(kasa2.deviceToken).get('/pos/hub').expect(200)).body.hub.opKey, 'base64url');
    const relay = async (membershipId: string, ticketId: string, body: Body, sent: object = {}, outer: object = {}): Promise<Result[]> => (await s.kit.terminal(s.till.deviceToken).post('/pos/hub/replay').send({ ops: [{
      kind: 'COMMAND', ticketId, body: { ...body, ...sent }, ...outer,
      origin: { terminalId: kasa2.id, membershipId, staffName: 'Kasa 2', deviceTime: iso(), sig: signOp(key, { opId: body.clientOpId, ticketId, kind: 'COMMAND', membershipId, body }) },
    }] }).expect(200)).body.results;
    const manager = s.manager.membershipId, waiter = s.waiter.membershipId;
    const approval = { membershipId: manager, pin: '8642' };

    const t: Tkt = await s.ticket(s.M(), [[pide, 3]]);
    const line = { lineId: t.lines[0]!.id, quantity: 1 };
    const one = op(t, 'VOID_LINE', 5000, { ...line, ...VOID });
    expect(states(await relay(manager, t.id, one, { offlineAmount: 4000 }))).toEqual([['error', 'HUB_SIG_INVALID']]);
    for (const bad of [op(t, 'VOID_LINE', undefined, { ...line, ...VOID }), op(t, 'VOID_LINE', 5000, { ...line, ...VOID, offline: false }), op(t, 'VOID_LINE', 5000, { ...line, ...VOID, approval }), op(t, 'CANCEL_TICKET', undefined, VOID)]) {
      expect(states(await relay(manager, t.id, bad))).toEqual([['error', 'HUB_ONLINE_ONLY']]);
    }
    expect(states(await relay(manager, t.id, one))).toEqual([['ok', undefined]]);
    const u = await get(t.id);
    expect(u.total).toBe(10_000);

    const two = op(u, 'TREAT', 5000, { ...line, ...TREAT });
    expect(states(await relay(waiter, t.id, two))).toEqual([['error', 'POS_APPROVAL_REQUIRED']]);
    expect(states(await relay(waiter, t.id, two, {}, { approval: { ...approval, pin: '0000' } }))).toEqual([['error', 'POS_APPROVER_PIN_INVALID']]);
    expect(states(await relay(waiter, t.id, two, {}, { approval }))).toEqual([['ok', undefined]]);
    expect((await get(t.id)).total).toBe(5000);
    const row = (await k.db.query(`SELECT requested_by_membership_id AS by, approver_membership_id AS ok FROM pos_approvals WHERE ticket_id = $1 AND status = 'APPROVED'`, [t.id])).rows;
    expect(row).toEqual([{ by: waiter, ok: manager }]);
  });
});
