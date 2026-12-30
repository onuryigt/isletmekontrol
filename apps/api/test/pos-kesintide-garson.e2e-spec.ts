/**
 * Kesintide garson değiştirme (docs/sozlesme/kesintide-garson-degistirme.md): kasanın kendi kuyruğu ve ana kasa
 * aktarımı. Dönüşte uygulanamayan değişiklik düşer; aynı paketteki taşımayı ve nakdi durdurmaz.
 */
import { randomUUID } from 'node:crypto';
import { signOp } from '../src/pos/hub.sign';
import { kitchenApp, kitchenSetup } from './pos6-kit';

jest.setTimeout(240_000);

type Body = Record<string, unknown> & { clientOpId: string };
type Tkt = { id: string; version: number; tableId: string | null; status: string };

describe('Kesintide garson değiştirme', () => {
  let k: Awaited<ReturnType<typeof kitchenApp>>;
  let s: Awaited<ReturnType<typeof kitchenSetup>>;
  let pide: string, cash: string;
  const now = () => new Date().toISOString();
  const body = (version: number, rest: object): Body => ({ clientOpId: randomUUID(), version, offline: true, clientAt: now(), ...rest });
  const assign = (t: Tkt, membershipId: string, extra: object = {}) => body(t.version, { type: 'SET_WAITER', membershipId, ...extra });
  const pay = (version: number) => body(version, { type: 'PAY', paymentMethodId: cash, mode: 'AMOUNT', amount: 3500, expectedRemaining: 3500 });
  const replay = async (who: () => ReturnType<typeof s.M>, ticketId: string, ...bodies: Body[]) =>
    (await who().post('/pos/replay').send({ ops: bodies.map((b) => ({ kind: 'COMMAND', ticketId, body: b })) }).expect(200)).body.results;
  const get = async (id: string) => (await s.M().get(`/pos/tickets/${id}`).expect(200)).body;
  const statuses = (r: { status: string; dropped?: { code: string } }[]) => r.map((x) => [x.status, x.dropped?.code]);

  beforeAll(async () => {
    k = await kitchenApp();
    s = await kitchenSetup(k.app, 'Devreden Lokanta');
    await s.station('Mutfak', { isDefault: true });
    pide = await s.item({ name: 'Pide', price: 3500 });
    const methods = (await s.admin().get('/pos/payment-methods').query({ businessId: s.A.businessId }).expect(200)).body.methods;
    cash = methods.find((m: { kind: string }) => m.kind === 'CASH').id;
    const state = (await s.M().get('/pos/day-end').expect(200)).body;
    if (!state.session) await s.M().post(`/pos/drawers/${state.id}/open`).send({ opening: 0 }).expect(200);
    await s.admin().put('/pos/settings').send({ businessId: s.A.businessId, offline: { moveTable: true } }).expect(200);
  });
  afterAll(async () => { await k?.db.end(); await k?.app.close(); });

  it('kasa yeteneği görür; çevrimdışı satış kapalıysa kapalıdır', async () => {
    const flag = async () => (await s.M().get('/pos/terminal/ops').expect(200)).body.offlineOps.setWaiter;
    expect(await flag()).toBe(true);
    await s.admin().put('/pos/settings').send({ businessId: s.A.businessId, offline: { enabled: false } }).expect(200);
    expect(await flag()).toBe(false);
    await s.admin().put('/pos/settings').send({ businessId: s.A.businessId, offline: { enabled: true } }).expect(200);
  });

  it('dönüşte bir kez uygulanır, ardından nakit işlenir', async () => {
    const t: Tkt = await s.ticket(s.M(), [pide], { table: 'M1' });
    const ops = [assign(t, s.waiter.membershipId), pay(t.version + 1)];
    expect(statuses(await replay(s.M, t.id, ...ops))).toEqual([['ok', undefined], ['ok', undefined]]);
    expect(await get(t.id)).toMatchObject({ status: 'PAID', waiterMembershipId: s.waiter.membershipId });
    expect(statuses(await replay(s.M, t.id, ...ops))).toEqual([['duplicate', undefined], ['duplicate', undefined]]);
  });

  it('şubede çalışmayan kişi ve yetkisiz atama düşer; taşıma ve nakit işlenir', async () => {
    for (const [who, target, code] of [[s.M, randomUUID(), 'POS_WAITER_INVALID'], [s.W, s.manager.membershipId, 'POS_ASSIGN_NOT_ALLOWED']] as const) {
      const t: Tkt & { waiterMembershipId: string } = await s.ticket(who(), [pide], { table: 'M2' });
      const move = who === s.M ? [body(t.version + 1, { type: 'MOVE_TABLE', tableId: s.tables.M3, fromTableId: t.tableId })] : [];
      const r = await replay(who, t.id, assign(t, target), ...move, pay(t.version + 1 + move.length));
      expect(statuses(r)).toEqual([['ok', code], ...move.map(() => ['ok', undefined]), ['ok', undefined]]);
      expect(r[0]).toMatchObject({ dropped: { message: expect.any(String) }, ticket: { version: t.version } });
      expect(await get(t.id)).toMatchObject({ status: 'PAID', waiterMembershipId: t.waiterMembershipId, tableId: move.length ? s.tables.M3 : t.tableId });
    }
  });

  it('iki kez taşınan adisyonda aradaki düşen atama masa düzeltmesini bozmaz', async () => {
    await s.ticket(s.M(), [pide], { table: 'M7' });
    const t: Tkt = await s.ticket(s.M(), [pide], { table: 'M4' });
    const move = (n: number, from: string, to: string) => body(t.version + n, { type: 'MOVE_TABLE', tableId: s.tables[to], fromTableId: s.tables[from] });
    const r = await replay(s.M, t.id, move(0, 'M4', 'M7'), assign({ ...t, version: t.version + 1 }, randomUUID()), move(2, 'M7', 'M5'), pay(t.version + 3));
    expect(statuses(r)).toEqual([['ok', 'TABLE_OCCUPIED'], ['ok', 'POS_WAITER_INVALID'], ['ok', undefined], ['ok', undefined]]);
    expect(await get(t.id)).toMatchObject({ status: 'PAID', tableId: s.tables.M5 });
  });

  it('sürüm değişmişse düşmez, çakışma döner; internet varken ret bugünkü gibi', async () => {
    const t: Tkt = await s.ticket(s.M(), [pide], { table: 'M6' });
    expect((await replay(s.M, t.id, assign({ ...t, version: t.version + 5 }, s.waiter.membershipId)))[0]).toMatchObject({ status: 'error', error: { code: 'TICKET_VERSION' } });
    expect((await replay(s.M, t.id, assign(t, randomUUID(), { offline: false })))[0]).toMatchObject({ status: 'error', error: { code: 'POS_WAITER_INVALID' } });
  });

  it('ikinci kasanın ataması ana kasadan geçer; kesinti dışı atama geçmez', async () => {
    const kasa2 = await s.kit.pairedTerminal(s.A, s.A.branchId, 'Kasa 2');
    await s.kit.login(kasa2.deviceToken, s.manager.membershipId, '8642');
    await s.kit.terminal(s.till.deviceToken).post('/pos/bridge/hello').send({ version: '1.0.0', platform: 'windows kasa', capabilities: { hub: { addresses: ['192.168.1.20'], port: 47820 } } }).expect(200);
    await s.admin().put(`/pos/branches/${s.A.branchId}/hub`).send({ terminalId: s.till.id }).expect(200);
    const key = Buffer.from((await s.kit.terminal(kasa2.deviceToken).get('/pos/hub').expect(200)).body.hub.opKey, 'base64url');
    const membershipId = s.manager.membershipId;
    const relay = async (ticketId: string, ...bodies: Body[]) => (await s.kit.terminal(s.till.deviceToken).post('/pos/hub/replay').send({ ops: bodies.map((b) => ({
      kind: 'COMMAND', ticketId, body: b, origin: { terminalId: kasa2.id, membershipId, staffName: 'Mine Müdür', deviceTime: now(), sig: signOp(key, { opId: b.clientOpId, ticketId, kind: 'COMMAND', membershipId, body: b }) },
    })) }).expect(200)).body.results;
    const t: Tkt = await s.ticket(s.M(), [pide], { table: 'M8' });
    expect((await relay(t.id, assign(t, s.waiter.membershipId, { offline: false })))[0]).toMatchObject({ status: 'error', error: { status: 422, code: 'HUB_ONLINE_ONLY' } });
    expect(statuses(await relay(t.id, assign(t, randomUUID())))).toEqual([['ok', 'POS_WAITER_INVALID']]);
    expect(statuses(await relay(t.id, assign(t, s.waiter.membershipId), pay(t.version + 1)))).toEqual([['ok', undefined], ['ok', undefined]]);
    expect(await get(t.id)).toMatchObject({ status: 'PAID', waiterMembershipId: s.waiter.membershipId });
  });
});
