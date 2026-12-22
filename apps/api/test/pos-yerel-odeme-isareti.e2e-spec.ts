/**
 * İkinci kasada kesintide alınan nakit: ürün mutfağa ayrıca gönderilmeden hesap
 * kapanırsa cihaz aynı ödemede mutfak fişini, hesap fişini basar ve çekmeceyi açar.
 * Üç işaret birlikte, ana kasa üzerinden ve kendi kuyruğundan gelse de tek ödeme
 * olur; fiş ve çekmece ikinci kez çıkmaz, kayıt asıl kasa ve kasiyerde kalır.
 */
import { randomUUID } from 'node:crypto';

import { signOp } from '../src/pos/hub.sign';
import { kitchenApp, kitchenSetup, printJobs } from './pos6-kit';

jest.setTimeout(180_000);

type Body = Record<string, unknown> & { clientOpId: string };
type Tkt = { id: string; version: number };

describe('İkinci kasada ödemeyle birlikte basılan fişler', () => {
  let k: Awaited<ReturnType<typeof kitchenApp>>;
  let s: Awaited<ReturnType<typeof kitchenSetup>>;
  let kasa2: { id: string; deviceToken: string };
  let key: Buffer;
  let pide: string;
  let cash: string;
  let ovenPrinter: string;
  let billPrinter: string;
  const now = () => new Date().toISOString();

  beforeAll(async () => {
    k = await kitchenApp();
    s = await kitchenSetup(k.app, 'İki Kasalı Lokanta');
    pide = await s.item({ name: 'Pide', price: 12000 });
    const oven = await s.station('Fırın');
    ovenPrinter = await s.printer('Fırın yazıcısı', { connection: 'NETWORK', host: '10.0.0.9', stationId: oven });
    billPrinter = await s.printer('Kasa 2 yazıcısı', { connection: 'NETWORK', host: '10.0.0.10' });
    await s.admin().put('/pos/routes').send({ businessId: s.A.businessId, items: [{ menuItemId: pide, stationIds: [oven] }] }).expect(200);
    await s.printSettings({ printOnCloseQuick: true, quickSaleKitchen: true });
    cash = (await s.admin().get('/pos/payment-methods').query({ businessId: s.A.businessId }).expect(200)).body.methods.find((m: { kind: string }) => m.kind === 'CASH').id;
    kasa2 = await s.kit.pairedTerminal(s.A, s.A.branchId, 'Kasa 2');
    for (const id of [s.till.id, kasa2.id]) {
      await s.admin().put('/pos/printer-terminals/' + id).send({ branchId: s.A.branchId, billPrinterId: billPrinter, printBridgeId: null, paymentDrawerEnabled: true }).expect(200);
    }
    await s.kit.login(kasa2.deviceToken, s.manager.membershipId, '8642');
    await s.kit.terminal(s.till.deviceToken).post('/pos/bridge/hello').send({ version: '1.0.0', platform: 'windows kasa', capabilities: { hub: { addresses: ['192.168.1.20'], port: 47820 } } }).expect(200);
    await s.admin().put(`/pos/branches/${s.A.branchId}/hub`).send({ terminalId: s.till.id }).expect(200);
    key = Buffer.from((await s.kit.terminal(kasa2.deviceToken).get('/pos/hub').expect(200)).body.hub.opKey, 'base64url');
  });
  afterAll(async () => {
    await k?.db.end();
    await k?.app.close();
  });

  /** Kasa 2 işareti imzalamaz (zarf alanı); ana kasa işlemi işaretiyle taşır. */
  const relay = async (kind: 'OPEN' | 'COMMAND', ticketId: string, body: Body) => {
    const { localPrinted: _marks, ...signed } = body;
    const sig = signOp(key, { opId: body.clientOpId, ticketId, kind, membershipId: s.manager.membershipId, body: signed });
    const r = await s.kit.terminal(s.till.deviceToken).post('/pos/hub/replay').send({ ops: [{
      kind, ...(kind === 'COMMAND' ? { ticketId } : {}), body,
      origin: { terminalId: kasa2.id, membershipId: s.manager.membershipId, staffName: 'Mine Müdür', deviceTime: now(), sig },
    }] }).expect(200);
    return r.body.results[0];
  };
  const own = async (ticketId: string, body: Body) => {
    const token = await s.kit.login(kasa2.deviceToken, s.manager.membershipId, '8642');
    return (await s.kit.terminal(kasa2.deviceToken, token).post('/pos/replay').send({ ops: [{ kind: 'COMMAND', ticketId, body }] }).expect(200)).body.results[0];
  };
  const order = async (quantity = 1): Promise<Tkt> => {
    const id = randomUUID();
    const open = await relay('OPEN', id, { clientOpId: randomUUID(), id, offline: true, clientAt: now() });
    expect(open.status).toBe('ok');
    const add = await relay('COMMAND', id, { clientOpId: randomUUID(), version: open.ticket.version, type: 'ADD_ITEM', menuItemId: pide, quantity, offline: true, clientAt: now() });
    expect(add.status).toBe('ok');
    return add.ticket;
  };
  const pay = (t: Tkt, amount: number, remaining: number, marks: string[]): Body => ({
    clientOpId: randomUUID(), version: t.version, type: 'PAY', paymentMethodId: cash, amount, mode: 'AMOUNT', tendered: amount, expectedRemaining: remaining, offline: true, clientAt: now(), localPrinted: marks,
  });
  const kitchen = (n = 1) => `${ovenPrinter}:KITCHEN:${n * 1000}`;
  const receipt = () => `${billPrinter}:RECEIPT`;
  const jobs = async (id: string) => (await printJobs(k.db, id)).map((j) => [j.kind, j.status]).sort();
  /** Sunucunun çekmece isteği cihaz komutudur; ödeme kaydedildikten SONRA, arkadan yazılır. */
  const drawers = async (bekle = 1500) => {
    await new Promise((r) => setTimeout(r, bekle));
    return (await k.db.query(`SELECT count(*)::int AS n FROM pos_device_commands WHERE branch_id = $1 AND type = 'DRAWER_OPEN'`, [s.A.branchId])).rows[0].n as number;
  };
  const payments = async (id: string) => (await k.db.query(
    `SELECT p.amount::int AS amount, p.status, e.terminal_id, e.membership_id FROM pos_ticket_payments p
     JOIN pos_ticket_events e ON e.ticket_id = p.ticket_id AND e.type = 'PAY' AND e.payload->>'paymentId' = p.id::text
     WHERE p.ticket_id = $1 ORDER BY p.created_at`, [id])).rows;
  const mine = (amount: number) => ({ amount, status: 'SUCCESS', terminal_id: kasa2.id, membership_id: s.manager.membershipId });
  const BOTH = [['KITCHEN', 'PRINTED'], ['RECEIPT', 'PRINTED']];

  it.each([['ana kasa', true], ['kendi kuyruğu', false]] as const)('üç işaret birlikte, önce %s: tek ödeme, ikinci fiş ve çekmece yok', async (_ad, hubFirst) => {
    const t = await order();
    const before = await drawers();
    const body = pay(t, 12000, 12000, [kitchen(), receipt(), 'DRAWER']);
    const first = hubFirst ? await relay('COMMAND', t.id, body) : await own(t.id, body);
    expect(first).toMatchObject({ status: 'ok', ticket: { status: 'PAID' } });
    const second = hubFirst ? await own(t.id, body) : await relay('COMMAND', t.id, body);
    expect(second.status).toBe('duplicate');
    expect(await payments(t.id)).toEqual([mine(12000)]);
    expect(await jobs(t.id)).toEqual(BOTH);
    expect(await drawers()).toBe(before);
  });

  it('parçalı ödeme: mutfak fişi ilk payda, hesap fişi son payda bir kez', async () => {
    const t = await order();
    const before = await drawers();
    const a = await relay('COMMAND', t.id, pay(t, 5000, 12000, [kitchen(), 'DRAWER']));
    expect(a.status).toBe('ok');
    expect(await jobs(t.id)).toEqual([['KITCHEN', 'PRINTED']]);
    const b = await relay('COMMAND', t.id, pay(a.ticket, 7000, 7000, [receipt(), 'DRAWER']));
    expect(b).toMatchObject({ status: 'ok', ticket: { status: 'PAID' } });
    expect(await payments(t.id)).toEqual([mine(5000), mine(7000)]);
    expect(await jobs(t.id)).toEqual(BOTH);
    expect(await drawers()).toBe(before);
  });

  it('basılamayan fişi sunucu basar: mutfak işareti yoksa ya da adet tutmuyorsa yalnız mutfak fişi', async () => {
    for (const marks of [[receipt(), 'DRAWER'], [kitchen(1), receipt(), 'DRAWER']]) {
      const t = await order(2);
      expect((await relay('COMMAND', t.id, pay(t, 24000, 24000, marks))).status).toBe('ok');
      const rows = await jobs(t.id);
      expect(rows.map((r) => r[0])).toEqual(['KITCHEN', 'RECEIPT']);
      expect(rows[0][1]).not.toBe('PRINTED');
      expect(rows[1][1]).toBe('PRINTED');
    }
  });
  it('çekmece işareti yoksa sunucu çekmeceyi ister (yukarıdaki "açılmadı" denetiminin sağlaması)', async () => {
    const t = await order();
    const before = await drawers(0);
    expect((await relay('COMMAND', t.id, pay(t, 12000, 12000, [kitchen(), receipt()]))).status).toBe('ok');
    expect(await drawers()).toBe(before + 1);
  });
});
