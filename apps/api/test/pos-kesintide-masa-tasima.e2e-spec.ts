/**
 * Kesintide masa taşıma (docs/sozlesme/kesintide-masa-tasima.md): ayar ve yetenek
 * bayrağı, kasanın kendi kuyruğu ve ana kasa aktarımı. Dönüşte uygulanamayan
 * taşıma düşer; aynı paketteki nakdi durdurmaz.
 */
import { randomUUID } from 'node:crypto';

import { signOp } from '../src/pos/hub.sign';
import { kitchenApp, kitchenSetup } from './pos6-kit';

jest.setTimeout(240_000);

type Body = Record<string, unknown> & { clientOpId: string };
type Tkt = { id: string; version: number; tableId: string | null; status: string };

describe('Kesintide masa taşıma', () => {
  let k: Awaited<ReturnType<typeof kitchenApp>>;
  let s: Awaited<ReturnType<typeof kitchenSetup>>;
  let pide: string;
  let cash: string;

  const now = () => new Date().toISOString();
  const move = (t: Tkt, to: string, extra: Record<string, unknown> = {}): Body =>
    ({ clientOpId: randomUUID(), version: t.version, type: 'MOVE_TABLE', tableId: s.tables[to], fromTableId: t.tableId, offline: true, clientAt: now(), ...extra });
  const pay = (version: number): Body =>
    ({ clientOpId: randomUUID(), version, type: 'PAY', paymentMethodId: cash, mode: 'AMOUNT', amount: 3500, expectedRemaining: 3500, offline: true, clientAt: now() });
  const replay = async (who: () => ReturnType<typeof s.M>, ticketId: string, ...bodies: Body[]) =>
    (await who().post('/pos/replay').send({ ops: bodies.map((body) => ({ kind: 'COMMAND', ticketId, body })) }).expect(200)).body.results;
  const get = async (id: string): Promise<Tkt> => (await s.M().get(`/pos/tickets/${id}`).expect(200)).body;
  const offlineOps = async () => (await s.M().get('/pos/terminal/ops').expect(200)).body.offlineOps;

  beforeAll(async () => {
    k = await kitchenApp();
    s = await kitchenSetup(k.app, 'Taşınan Lokanta');
    await s.station('Mutfak', { isDefault: true });
    pide = await s.item({ name: 'Pide', price: 3500 });
    const methods = (await s.admin().get('/pos/payment-methods').query({ businessId: s.A.businessId }).expect(200)).body.methods;
    cash = methods.find((m: { kind: string }) => m.kind === 'CASH').id;
    const state = (await s.M().get('/pos/day-end').expect(200)).body;
    if (!state.session) await s.M().post(`/pos/drawers/${state.id}/open`).send({ opening: 0 }).expect(200);
  });
  afterAll(async () => {
    await k?.db.end();
    await k?.app.close();
  });

  it('kapalı gelir; ayar açılınca kasa görür, tek satış kasası olup olmadığını da', async () => {
    expect(await offlineOps()).toEqual({ moveTable: false, setWaiter: true, allowed: false, soleTerminal: true });
    await s.admin().put('/pos/settings').send({ businessId: s.A.businessId, offline: { moveTable: true } }).expect(200);
    expect(await offlineOps()).toEqual({ moveTable: true, setWaiter: true, allowed: false, soleTerminal: true });
    // Çevrimdışı satışın kendisi kapalıysa taşıma da kapalıdır.
    await s.admin().put('/pos/settings').send({ businessId: s.A.businessId, offline: { enabled: false } }).expect(200);
    expect((await offlineOps()).moveTable).toBe(false);
    await s.admin().put('/pos/settings').send({ businessId: s.A.businessId, offline: { enabled: true } }).expect(200);
  });

  it('boş masaya taşıma dönüşte bir kez uygulanır, ardından nakit işlenir', async () => {
    const t: Tkt = await s.ticket(s.M(), [pide], { table: 'M1' });
    const ops = [move(t, 'M2'), pay(t.version + 1)];
    const r = await replay(s.M, t.id, ...ops);
    expect(r.map((x: { status: string }) => x.status)).toEqual(['ok', 'ok']);
    expect(r[0].dropped).toBeUndefined();
    expect(await get(t.id)).toMatchObject({ status: 'PAID', tableId: s.tables.M2 });
    expect((await replay(s.M, t.id, ...ops)).map((x: { status: string }) => x.status)).toEqual(['duplicate', 'duplicate']);
  });

  it('dolu masa, başka kasada taşınmış adisyon ve yetkisiz kişi: taşıma düşer, nakit işlenir', async () => {
    await s.ticket(s.M(), [pide], { table: 'M3' });
    for (const [who, to, extra, code] of [
      [s.M, 'M3', {}, 'TABLE_OCCUPIED'],
      [s.M, 'M5', { fromTableId: s.tables.M6 }, 'POS_TABLE_MOVED'],
      [s.W, 'M5', {}, 'POS_APPROVAL_REQUIRED'],
    ] as const) {
      const t: Tkt = await s.ticket(who(), [pide], { table: 'M4' });
      const r = await replay(who, t.id, move(t, to, extra), pay(t.version + 1));
      expect([code, r.map((x: { status: string }) => x.status)]).toEqual([code, ['ok', 'ok']]);
      expect(r[0]).toMatchObject({ dropped: { code, message: expect.any(String) }, ticket: { tableId: s.tables.M4, version: t.version } });
      expect(await get(t.id)).toMatchObject({ status: 'PAID', tableId: s.tables.M4 });
    }
  });

  it('iki kez taşınan adisyonda ilki düşerse ikincisi gerçek masadan uygulanır; yinelenen paket nakdi bir kez yazar', async () => {
    // M3 dolu (önceki deneme).
    const t: Tkt = await s.ticket(s.M(), [pide], { table: 'M4' });
    const ops = [move(t, 'M3'), move({ ...t, version: t.version + 1, tableId: s.tables.M3 }, 'M5'), pay(t.version + 2)];
    const r = await replay(s.M, t.id, ...ops);
    expect(r.map((x: { status: string; dropped?: { code: string } }) => [x.status, x.dropped?.code])).toEqual([['ok', 'TABLE_OCCUPIED'], ['ok', undefined], ['ok', undefined]]);
    expect(await get(t.id)).toMatchObject({ status: 'PAID', tableId: s.tables.M5 });
    // Yanıt kaybolmuş gibi aynı paket: düşen taşıma yeniden düşer, ötekiler tekrar sayılır.
    const again = await replay(s.M, t.id, ...ops);
    expect(again.map((x: { status: string; dropped?: object }) => [x.status, !!x.dropped])).toEqual([['ok', true], ['duplicate', false], ['duplicate', false]]);
    expect((await k.db.query('SELECT count(*)::int AS n FROM pos_ticket_payments WHERE ticket_id = $1', [t.id])).rows[0].n).toBe(1);
    expect(await get(t.id)).toMatchObject({ status: 'PAID', tableId: s.tables.M5 });
  });

  it('adisyon bu arada başka kasada taşınmışsa art arda taşımaların hiçbiri o kararı geri almaz', async () => {
    const t: Tkt = await s.ticket(s.M(), [pide], { table: 'M4' });
    const from = s.tables.M6;
    const r = await replay(s.M, t.id, move(t, 'M2', { fromTableId: from }), move({ ...t, version: t.version + 1, tableId: s.tables.M2 }, 'M5'), pay(t.version + 2));
    expect(r.map((x: { status: string; dropped?: { code: string } }) => [x.status, x.dropped?.code])).toEqual([['ok', 'POS_TABLE_MOVED'], ['ok', 'POS_TABLE_MOVED'], ['ok', undefined]]);
    expect(await get(t.id)).toMatchObject({ status: 'PAID', tableId: s.tables.M4 });
  });

  it('düşen taşımanın masasına sonradan gerçekten geçilirse bir sonraki taşıma o masadan uygulanır', async () => {
    const other: Tkt = await s.ticket(s.M(), [pide], { table: 'M8' });
    const t: Tkt = await s.ticket(s.M(), [pide], { table: 'M4' });
    const at = (n: number, table: string) => ({ ...t, version: t.version + n, tableId: s.tables[table]! });
    const ops = [[t, move(t, 'M8')], [t, move(at(1, 'M8'), 'M5')], [other, move(other, 'M2')], [t, move(at(2, 'M5'), 'M8')], [t, move(at(3, 'M8'), 'M6')], [t, pay(t.version + 4)], [other, pay(other.version + 1)]] as const;
    const r = (await s.M().post('/pos/replay').send({ ops: ops.map(([x, body]) => ({ kind: 'COMMAND', ticketId: x.id, body })) }).expect(200)).body.results;
    expect(r.map((x: { status: string; dropped?: { code: string } }) => [x.status, x.dropped?.code])).toEqual([['ok', 'TABLE_OCCUPIED'], ...Array(6).fill(['ok', undefined])]);
    expect(await get(t.id)).toMatchObject({ status: 'PAID', tableId: s.tables.M6 });
  });

  it('sürüm değişmişse taşıma düşmez, çakışma döner; internet varken ret bugünkü gibi', async () => {
    const t: Tkt = await s.ticket(s.M(), [pide], { table: 'M7' });
    const [stale, next] = await replay(s.M, t.id, move({ ...t, version: t.version - 1 }, 'M8'), pay(t.version));
    expect(stale).toMatchObject({ status: 'error', error: { code: 'TICKET_VERSION' } });
    expect(next.status).toBe('skipped');
    const live = await replay(s.M, t.id, move(t, 'M3', { offline: false }));
    expect(live[0]).toMatchObject({ status: 'error', error: { code: 'TABLE_OCCUPIED' } });
    await s.M().post(`/pos/tickets/${t.id}/commands`).send(move(t, 'M3', { fromTableId: s.tables.M8 })).expect(409).expect((x) => expect(x.body.code).toBe('POS_TABLE_MOVED'));
  });

  it('ikinci kasanın taşıması ana kasadan geçer; onaylı ya da kesinti dışı taşıma geçmez', async () => {
    const kasa2 = await s.kit.pairedTerminal(s.A, s.A.branchId, 'Kasa 2');
    await s.kit.login(kasa2.deviceToken, s.manager.membershipId, '8642');
    expect((await offlineOps()).soleTerminal).toBe(false);
    await s.kit.terminal(s.till.deviceToken).post('/pos/bridge/hello').send({ version: '1.0.0', platform: 'windows kasa', capabilities: { hub: { addresses: ['192.168.1.20'], port: 47820 } } }).expect(200);
    await s.admin().put(`/pos/branches/${s.A.branchId}/hub`).send({ terminalId: s.till.id }).expect(200);
    const key = Buffer.from((await s.kit.terminal(kasa2.deviceToken).get('/pos/hub').expect(200)).body.hub.opKey, 'base64url');
    const membershipId = s.manager.membershipId;
    const relay = async (ticketId: string, ...bodies: Body[]) => (await s.kit.terminal(s.till.deviceToken).post('/pos/hub/replay').send({ ops: bodies.map((body) => ({
      kind: 'COMMAND', ticketId, body, origin: { terminalId: kasa2.id, membershipId, staffName: 'Mine Müdür', deviceTime: now(), sig: signOp(key, { opId: body.clientOpId, ticketId, kind: 'COMMAND', membershipId, body }) },
    })) }).expect(200)).body.results;

    const t: Tkt = await s.ticket(s.M(), [pide], { table: 'M5' });
    for (const extra of [{ offline: false }, { approval: { membershipId: s.waiter.membershipId, pin: '1357' } }]) {
      expect((await relay(t.id, move(t, 'M6', extra)))[0]).toMatchObject({ status: 'error', error: { status: 422, code: 'HUB_ONLINE_ONLY' } });
    }
    const dropped = await relay(t.id, move(t, 'M3'));
    expect(dropped[0]).toMatchObject({ status: 'ok', dropped: { code: 'TABLE_OCCUPIED' } });
    const r = await relay(t.id, move(t, 'M6'), pay(t.version + 1));
    expect(r.map((x: { status: string }) => x.status)).toEqual(['ok', 'ok']);
    expect(await get(t.id)).toMatchObject({ status: 'PAID', tableId: s.tables.M6 });
  });
});
