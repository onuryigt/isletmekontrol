/**
 * Yerel merkez: ana kasanın aktardığı işlem, adisyonu o an başkası düzenlerken
 * (düzenleme kirası) gelirse (docs/pos-cevrimdisi.md §23.7, §24.2).
 *
 * İki gerçek kasa, iki personel: "Kasa" (ana kasa, Mine) ve "Kasa 2" (Ali).
 * - Aktarılan işlem kira yüzünden reddedilmez; kirayı almaz, uzatmaz, bırakmaz.
 * - Kasa farkına alınmış nakit sonradan aynı işlemle adisyona işlenirse fark
 *   izi kalarak bir kez kapanır: aynı para iki kez sayılmaz.
 */
import { randomUUID } from 'node:crypto';

import { signOp } from '../src/pos/hub.sign';
import { signup } from './helpers';
import { posKit } from './pos-helpers';
import { kitchenApp, kitchenItems, kitchenSetup } from './pos6-kit';

jest.setTimeout(240_000);

type Body = Record<string, unknown> & { clientOpId: string };
type Tkt = { id: string; version: number; total: number; status: string; lines: { id: string; name: string; quantity: number; menuItemId: string }[] };

describe('Aktarılan işlem ve düzenleme kirası', () => {
  let k: Awaited<ReturnType<typeof kitchenApp>>;
  let s: Awaited<ReturnType<typeof kitchenSetup>>;
  let kasa2: { id: string; deviceToken: string };
  let ali2: string;
  let pide: string;
  let ayran: string;
  let cash: string;
  let k2Key: Buffer;
  let drawerSessionId: string;

  const now = () => new Date().toISOString();
  const b64 = (x: string) => Buffer.from(x, 'base64url');
  const Ali = () => s.kit.terminal(kasa2.deviceToken, ali2);

  function op(kind: 'OPEN' | 'COMMAND', ticketId: string, body: Body, sent?: Body) {
    const membershipId = s.waiter.membershipId;
    const sig = signOp(k2Key, { opId: body.clientOpId, ticketId, kind, membershipId, body });
    return { kind, ...(kind === 'COMMAND' ? { ticketId } : {}), body: sent ?? body, origin: { terminalId: kasa2.id, membershipId, staffName: 'Ali Garson', deviceTime: now(), sig } };
  }
  const relay = (ops: unknown[]) => s.kit.terminal(s.till.deviceToken).post('/pos/hub/replay').send({ ops }).expect(200);
  const one = async (o: unknown) => (await relay([o])).body.results[0];
  const direct = async (ticketId: string, body: Body) => (await Ali().post('/pos/replay').send({ ops: [{ kind: 'COMMAND', ticketId, body }] }).expect(200)).body.results[0];
  const command = (ticketId: string, body: Body) => Ali().post(`/pos/tickets/${ticketId}/commands`).send(body);

  const pay = (t: Pick<Tkt, 'version'>, amount: number, expectedRemaining: number, extra: Record<string, unknown> = {}): Body => ({
    clientOpId: randomUUID(), version: t.version, type: 'PAY', paymentMethodId: cash, mode: 'AMOUNT', amount, expectedRemaining, offline: true, clientAt: now(), ...extra,
  });
  const add = (t: Pick<Tkt, 'version'>, menuItemId: string, extra: Record<string, unknown> = {}): Body => ({ clientOpId: randomUUID(), version: t.version, type: 'ADD_ITEM', menuItemId, offline: true, clientAt: now(), ...extra });

  const get = async (id: string): Promise<Tkt> => (await s.M().get(`/pos/tickets/${id}`).expect(200)).body;
  const release = (id: string) => s.M().post(`/pos/tickets/${id}/unlock`).expect(200);
  /** Mine'nin ana kasada açıp kaydettiği ve şu an düzenlediği (kirası onda) adisyon. */
  async function held(items: string[]): Promise<Tkt> {
    const t = await s.ticket(s.M(), items);
    return s.relock(s.M(), t.id);
  }
  const lockOf = async (id: string) =>
    (await k.db.query(`SELECT lock_membership_id, lock_terminal_id, lock_name, lock_since, lock_expires_at FROM pos_tickets WHERE id = $1`, [id])).rows[0];
  const payments = async (ticketId: string): Promise<number[]> =>
    (await k.db.query(`SELECT amount FROM pos_ticket_payments WHERE ticket_id = $1 AND status = 'SUCCESS' ORDER BY created_at`, [ticketId])).rows.map((r) => r.amount);
  const diffs = async (ticketId: string) =>
    (await k.db.query(`SELECT id, amount, resolution, reason, note, client_op_id FROM pos_cash_diffs WHERE ticket_id = $1 ORDER BY created_at`, [ticketId])).rows;
  /** Hâlâ açık duran (kasada fazla) fark toplamı. */
  const openDiff = async (ticketId: string) => (await diffs(ticketId)).filter((d) => d.resolution === 'KEPT').reduce((a, d) => a + d.amount, 0);
  const audits = async (action: string, clientOpId: string) =>
    (await k.db.query(`SELECT entity_id, meta FROM audit_logs WHERE action = $1 AND meta->>'clientOpId' = $2`, [action, clientOpId])).rows;

  /** Kasa oturumu yokken aktarılan nakit: gerçek yoldan yazılmış, ödeme satırı olmayan kasa farkı. */
  async function heldByDrawer(t: Tkt, body: Body) {
    await k.db.query(`UPDATE pos_drawer_sessions SET business_date = business_date - 30 WHERE id = $1`, [drawerSessionId]);
    try {
      const r = await one(op('COMMAND', t.id, body));
      expect(r).toMatchObject({ status: 'ok', held: { applied: 0, reason: 'DRAWER_REQUIRED', resolution: 'KEPT' } });
    } finally {
      await k.db.query(`UPDATE pos_drawer_sessions SET business_date = business_date + 30 WHERE id = $1`, [drawerSessionId]);
    }
  }
  /** Düzeltmeden önceki sürümün kirada yazdığı kayıt: REJECTED kasa farkı + denetim izi (cause TICKET_LOCKED). */
  async function heldByOldLock(t: Tkt, body: Body) {
    const id = randomUUID();
    const amount = (body.amount as number) + ((body.tip as number) ?? 0);
    await k.db.query(
      `INSERT INTO pos_cash_diffs (id, account_id, business_id, branch_id, terminal_id, ticket_id, client_op_id, payment_method_id, amount, resolution, reason, note, membership_id, staff_name)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'KEPT', 'REJECTED', 'Eski kayıt.', $10, 'Ali Garson')`,
      [id, s.A.accountId, s.A.businessId, s.A.branchId, kasa2.id, t.id, body.clientOpId, cash, amount, s.waiter.membershipId],
    );
    await k.db.query(
      `INSERT INTO audit_logs (id, account_id, action, entity_type, entity_id, meta) VALUES ($1, $2, 'pos.hub_pay_held', 'PosCashDiff', $3, $4)`,
      [randomUUID(), s.A.accountId, id, JSON.stringify({ clientOpId: body.clientOpId, amount, applied: 0, reason: 'REJECTED', cause: 'TICKET_LOCKED' })],
    );
    return id;
  }

  beforeAll(async () => {
    k = await kitchenApp();
    s = await kitchenSetup(k.app, 'Kilitli Aktarım Lokantası');
    await s.station('Mutfak', { isDefault: true });
    pide = await s.item({ name: 'Pide', price: 3500 });
    ayran = await s.item({ name: 'Ayran', price: 2500 });
    const methods = (await s.admin().get('/pos/payment-methods').query({ businessId: s.A.businessId }).expect(200)).body.methods;
    cash = methods.find((m: { kind: string }) => m.kind === 'CASH').id;
    kasa2 = await s.kit.pairedTerminal(s.A, s.A.branchId, 'Kasa 2');
    ali2 = await s.kit.login(kasa2.deviceToken, s.waiter.membershipId, '1357');
    await s.kit.terminal(s.till.deviceToken).post('/pos/bridge/hello').send({ version: '1.0.0', platform: 'windows kasa', capabilities: { hub: { addresses: ['192.168.1.20'], port: 47820 } } }).expect(200);
    await s.admin().put(`/pos/branches/${s.A.branchId}/hub`).send({ terminalId: s.till.id }).expect(200);
    k2Key = b64((await s.kit.terminal(kasa2.deviceToken).get('/pos/hub').expect(200)).body.hub.opKey);
    const state = (await s.M().get('/pos/day-end').expect(200)).body;
    drawerSessionId = state.session?.id ?? (await s.M().post(`/pos/drawers/${state.id}/open`).send({ opening: 0 }).expect(200)).body.id;
  });
  afterAll(async () => {
    await k?.db.end();
    await k?.app.close();
  });

  describe('görülen dört durum', () => {
    it('kısmi ödemeli adisyonun kalan nakdi: ödeme işlenir, fark yazılmaz, adisyon kapanır', async () => {
      const t = await held([pide, ayran]);
      const first = (await s.cmd(s.M(), t, { type: 'PAY', paymentMethodId: cash, mode: 'AMOUNT', amount: 3500 })).ticket as Tkt;
      const r = await one(op('COMMAND', t.id, pay(first, 2500, 2500)));
      expect(r.held).toBeUndefined();
      expect(r).toMatchObject({ status: 'ok', ticket: { status: 'PAID' } });
      expect(await payments(t.id)).toEqual([3500, 2500]);
      expect(await diffs(t.id)).toEqual([]);
    });

    it('hiç ödemesi olmayan adisyon: nakit ödeme olarak yazılır', async () => {
      const t = await held([pide]);
      const r = await one(op('COMMAND', t.id, pay(t, 3500, 3500, { tendered: 5000 })));
      expect(r.held).toBeUndefined();
      expect(r.ticket.status).toBe('PAID');
      expect(await payments(t.id)).toEqual([3500]);
      expect(await diffs(t.id)).toEqual([]);
    });

    it('farka alınmış ödeme sonradan aynı işlemle kabul edilince fark izi kalarak bir kez kapanır (para iki kez sayılmaz)', async () => {
      const t = await s.ticket(s.M(), [pide, ayran]);
      const body = pay(t, 2500, 6000);
      await heldByDrawer(t, body);
      expect(await openDiff(t.id)).toBe(2500);
      // Ali adisyonu kendi kasasında alıp aynı ödemeyi yeniden gönderir.
      await Ali().post(`/pos/tickets/${t.id}/lock`).send({}).expect(200);
      await command(t.id, body).expect(200);
      expect(await payments(t.id)).toEqual([2500]);
      expect(await openDiff(t.id)).toBe(0);
      const [d] = await diffs(t.id);
      expect(d).toMatchObject({ amount: 2500, resolution: 'APPLIED', reason: 'DRAWER_REQUIRED' });
      expect(d.note).toContain('adisyona işlendi');
      expect(await audits('pos.hub_pay_held_applied', body.clientOpId)).toEqual([expect.objectContaining({ entity_id: d.id, meta: expect.objectContaining({ before: 2500, after: 0 }) })]);
      // Tekrarlar yeni kayıt doğurmaz.
      expect((await command(t.id, body).expect(200)).body.duplicate).toBe(true);
      const again = await one(op('COMMAND', t.id, body));
      expect(again).toMatchObject({ status: 'duplicate' });
      expect(again.held).toBeUndefined();
      expect(await payments(t.id)).toEqual([2500]);
      expect(await diffs(t.id)).toHaveLength(1);
      expect(await audits('pos.hub_pay_held_applied', body.clientOpId)).toHaveLength(1);
      // Raporda açık fark sayılmaz, satır iziyle durur; istemci de açık fark görmez.
      const rep = (await s.admin().get('/pos-admin/reports/cash-diffs').query({ businessId: s.A.businessId }).expect(200)).body;
      expect(rep.rows.find((x: { id: string }) => x.id === d.id)).toMatchObject({ resolution: 'APPLIED', resolutionLabel: 'Adisyona işlendi (fark kapandı)' });
      expect(rep.totals.APPLIED).toBeUndefined();
      expect((await Ali().get(`/pos/ops/${body.clientOpId}`).expect(200)).body).toMatchObject({ applied: true, cashDiff: null });
      expect((await Ali().post('/pos/offline/cash-diffs').send({ clientOpId: body.clientOpId, ticketId: t.id, paymentMethodId: cash, amount: 2500, resolution: 'KEPT', reason: 'OVERPAID' }).expect(409)).body.code).toBe('POS_OP_APPLIED');
    });

    it('mutfağa gönderilmiş ürünler: hesaba ve mutfağa bir kez girer', async () => {
      const t = await held([pide]);
      const a = add(t, ayran, { quantity: 2 });
      const send: Body = { clientOpId: randomUUID(), version: t.version + 1, type: 'SEND', holdCourses: false, offline: true, clientAt: now() };
      const ops = [op('COMMAND', t.id, a), op('COMMAND', t.id, send)];
      for (const want of ['ok', 'duplicate']) {
        expect((await relay(ops)).body.results.map((r: { status: string }) => r.status)).toEqual([want, want]);
      }
      const cur = await get(t.id);
      expect(cur.total).toBe(8500);
      expect(cur.lines.map((l) => [l.name, l.quantity])).toEqual([['Pide', 1], ['Ayran', 2]]);
      expect((await kitchenItems(k.db, t.id)).filter((i) => i.name === 'Ayran').map((i) => i.quantity)).toEqual([2]);
    });
  });

  describe('kira', () => {
    it('kiranın sahibi değişmeden çalışır: aktarılan işlem kirayı almaz, uzatmaz, bırakmaz', async () => {
      const t = await held([pide]);
      const before = await lockOf(t.id);
      expect(before.lock_membership_id).toBe(s.manager.membershipId);
      let r = await one(op('COMMAND', t.id, add(t, ayran)));
      expect(r.status).toBe('ok');
      expect(await lockOf(t.id)).toEqual(before);
      r = await one(op('COMMAND', t.id, pay(r.ticket, 1000, 6000)));
      expect(r.status).toBe('ok');
      expect(await lockOf(t.id)).toEqual(before);
      // Mine kendi kasasında sürdürür; Ali doğrudan (ana kasasız) hâlâ giremez.
      const mine = await s.cmd(s.M(), r.ticket, { type: 'ADD_ITEM', menuItemId: pide });
      expect(mine.ticket.total).toBe(9500);
      expect((await command(t.id, add(mine.ticket, ayran, { offline: undefined, clientAt: undefined })).expect(409)).body.code).toBe('TICKET_LOCKED');
    });

    it('işlemi yapanın kendi kirası da aktarımla uzamaz', async () => {
      const t = await s.ticket(s.M(), [pide]);
      await Ali().post(`/pos/tickets/${t.id}/lock`).send({}).expect(200);
      const before = await lockOf(t.id);
      expect((await one(op('COMMAND', t.id, add(t, ayran)))).status).toBe('ok');
      expect(await lockOf(t.id)).toEqual(before);
    });

    it('kimsede kira yokken aktarım kira almaz: ana kasadaki personelin kendi işlemi beklemeden girer', async () => {
      const id = randomUUID();
      let r = await one(op('OPEN', id, { clientOpId: randomUUID(), id, offline: true, clientAt: now() }));
      expect(r.status).toBe('ok');
      expect(r.ticket.lock).toBeNull();
      // Yalın ürün iki kez: kasanın gösterdiği gibi tek kalemde 2; sonra adet 1'e iner.
      r = await one(op('COMMAND', id, add(r.ticket, ayran)));
      r = await one(op('COMMAND', id, add(r.ticket, ayran)));
      expect(r.ticket.lines.map((l: Tkt['lines'][number]) => l.quantity)).toEqual([2]);
      r = await one(op('COMMAND', id, { clientOpId: randomUUID(), version: r.ticket.version, type: 'SET_QUANTITY', lineId: r.ticket.lines[0].id, quantity: 1, offline: true, clientAt: now() }));
      expect(r).toMatchObject({ status: 'ok', ticket: { total: 2500, lock: null } });
      await s.cmd(s.M(), r.ticket, { type: 'ADD_ITEM', menuItemId: pide });
    });

    it('kira sahibinin o an yazdığı taslak, aktarılan eski "mutfağa gönder" ile gitmez', async () => {
      const t = await held([pide]);
      const at = new Date(Date.now() - 60_000).toISOString();
      const fresh = (await s.cmd(s.M(), t, { type: 'ADD_ITEM', menuItemId: ayran })).ticket as Tkt;
      const a = add(fresh, ayran, { quantity: 3, clientAt: at });
      const send: Body = { clientOpId: randomUUID(), version: fresh.version + 1, type: 'SEND', holdCourses: false, offline: true, clientAt: at };
      expect((await relay([op('COMMAND', t.id, a), op('COMMAND', t.id, send)])).body.results.map((r: { status: string }) => r.status)).toEqual(['ok', 'ok']);
      const ayranlar = async () => (await kitchenItems(k.db, t.id)).filter((i) => i.name === 'Ayran').map((i) => i.quantity).sort();
      expect(await ayranlar()).toEqual([3]);
      // Mine bırakınca kendi taslağı da bir kez gider.
      await release(t.id);
      expect(await ayranlar()).toEqual([1, 3]);
    });

    it('cihazın kendi kuyruğu (ana kasasız) kiraya uyar: 409, ödeme de fark da yazılmaz; kira bırakılınca işlenir', async () => {
      const t = await held([pide]);
      const body = pay(t, 3500, 3500);
      expect((await direct(t.id, body)).error).toMatchObject({ status: 409, code: 'TICKET_LOCKED' });
      expect(await payments(t.id)).toEqual([]);
      expect(await diffs(t.id)).toEqual([]);
      await release(t.id);
      expect((await direct(t.id, body)).status).toBe('ok');
      expect(await payments(t.id)).toEqual([3500]);
      expect(await diffs(t.id)).toEqual([]);
    });
  });

  describe('para', () => {
    it('aynı paket iki kez, sonra iki kasadan aynı anda: her işlem bir kez', async () => {
      const t = await held([pide, ayran]);
      const a = add(t, ayran);
      const p = pay({ version: t.version + 1 }, 4000, 8500);
      const ops = [op('COMMAND', t.id, a), op('COMMAND', t.id, p)];
      expect((await relay(ops)).body.results.map((r: { status: string }) => r.status)).toEqual(['ok', 'ok']);
      expect((await relay(ops)).body.results.map((r: { status: string }) => r.status)).toEqual(['duplicate', 'duplicate']);
      const rest = pay({ version: t.version + 2 }, 4500, 4500);
      const res = await Promise.all([one(op('COMMAND', t.id, rest)), one(op('COMMAND', t.id, rest)), direct(t.id, rest)]);
      for (const r of res) expect(r.held).toBeUndefined();
      expect(res.filter((r) => r.status === 'ok')).toHaveLength(1);
      expect(await payments(t.id)).toEqual([4000, 4500]);
      expect(await diffs(t.id)).toEqual([]);
      expect((await get(t.id)).status).toBe('PAID');
    });

    it('fazla tahsilat kilitliyken de tek kasa farkıyla biter; tekrarında artmaz', async () => {
      const t = await held([pide]);
      const first = await one(op('COMMAND', t.id, pay(t, 3000, 3500)));
      expect(first.status).toBe('ok');
      const over = pay(t, 3500, 3500);
      const r = await one(op('COMMAND', t.id, over));
      expect(r).toMatchObject({ status: 'ok', held: { applied: 500, amount: 3000, reason: 'OVERPAID', resolution: 'KEPT' } });
      await one(op('COMMAND', t.id, over));
      expect(await payments(t.id)).toEqual([3000, 500]);
      expect(await diffs(t.id)).toEqual([expect.objectContaining({ amount: 3000, resolution: 'KEPT', reason: 'OVERPAID' })]);
    });

    it.each(['ana kasa', 'cihazın kendi kuyruğu'])('eski sürümün kilit yüzünden yazdığı fark: aynı ödeme yeniden gelince (%s) adisyona işlenir, fark kapanır', async (way) => {
      const t = way === 'ana kasa' ? await held([pide, ayran]) : await s.ticket(s.M(), [pide, ayran]);
      const body = pay(t, 2500, 6000);
      const id = await heldByOldLock(t, body);
      const r = way === 'ana kasa' ? await one(op('COMMAND', t.id, body)) : await direct(t.id, body);
      expect(r.status).toBe('ok');
      expect(r.held).toBeUndefined();
      expect(await payments(t.id)).toEqual([2500]);
      expect(await diffs(t.id)).toEqual([expect.objectContaining({ id, amount: 2500, resolution: 'APPLIED' })]);
      expect(await audits('pos.hub_pay_held_applied', body.clientOpId)).toHaveLength(1);
    });

    it('eski fark, adisyon kapanmışsa olduğu gibi kalır; kalan azsa yalnız işlenen kadar azalır', async () => {
      const closed = await held([pide]);
      const late = pay(closed, 3500, 3500);
      await heldByOldLock(closed, late);
      await s.cmd(s.M(), closed, { type: 'PAY', paymentMethodId: cash, mode: 'FULL' });
      expect((await one(op('COMMAND', closed.id, late))).held).toMatchObject({ applied: 0, amount: 3500, resolution: 'KEPT' });
      expect((await direct(closed.id, late)).held).toMatchObject({ applied: 0, amount: 3500, resolution: 'KEPT' });
      expect(await payments(closed.id)).toEqual([3500]);
      expect(await diffs(closed.id)).toEqual([expect.objectContaining({ amount: 3500, resolution: 'KEPT', reason: 'REJECTED' })]);

      const t = await held([pide, ayran]);
      const body = pay(t, 6000, 6000, { tip: 0 });
      await heldByOldLock(t, body);
      await s.cmd(s.M(), t, { type: 'PAY', paymentMethodId: cash, mode: 'AMOUNT', amount: 4000 });
      const r = await one(op('COMMAND', t.id, body));
      expect(r.held).toMatchObject({ applied: 2000, amount: 4000, resolution: 'KEPT' });
      expect(await payments(t.id)).toEqual([4000, 2000]);
      expect(await diffs(t.id)).toEqual([expect.objectContaining({ amount: 4000, resolution: 'KEPT', reason: 'OVERPAID' })]);
      await one(op('COMMAND', t.id, body));
      expect(await openDiff(t.id)).toBe(4000);
    });

    it('kabul iki kez aynı anda gelse de fark bir kez kapanır', async () => {
      const t = await s.ticket(s.M(), [pide, ayran]);
      const body = pay(t, 2500, 6000);
      await heldByDrawer(t, body);
      const res = await Promise.all([command(t.id, body), command(t.id, body), command(t.id, body)]);
      expect(res.map((r) => r.status)).toEqual([200, 200, 200]);
      expect(await payments(t.id)).toEqual([2500]);
      expect(await openDiff(t.id)).toBe(0);
      expect(await audits('pos.hub_pay_held_applied', body.clientOpId)).toHaveLength(1);
    });

    it('yöneticinin çözdüğü fark (müşteriye iade) değişmez ve ödeme bir daha adisyona işlenmez', async () => {
      const t = await s.ticket(s.M(), [pide, ayran]);
      const body = pay(t, 2500, 6000);
      await heldByDrawer(t, body);
      await k.db.query(`UPDATE pos_cash_diffs SET resolution = 'REFUNDED' WHERE client_op_id = $1`, [body.clientOpId]);
      const before = await diffs(t.id);
      const r = await command(t.id, body).expect(409);
      expect(r.body).toMatchObject({ code: 'POS_PAYMENT_HELD_RESOLVED', cashDiff: { amount: 2500, resolution: 'REFUNDED' } });
      expect((await direct(t.id, body)).held).toMatchObject({ applied: 0, amount: 2500, resolution: 'REFUNDED' });
      expect((await one(op('COMMAND', t.id, body))).held).toMatchObject({ applied: 0, amount: 2500, resolution: 'REFUNDED' });
      expect(await payments(t.id)).toEqual([]);
      expect(await diffs(t.id)).toEqual(before);
      expect(await audits('pos.hub_pay_held_applied', body.clientOpId)).toEqual([]);
    });
  });

  describe('ikinci inceleme: iki yoldan gelen para ve gecikmiş gönderim', () => {
    it('başka adisyonda farka alınmış nakit aynı işlemle bu adisyona işlenirse o fark kapanır', async () => {
      const a = await s.ticket(s.M(), [pide, ayran]);
      const b = await s.ticket(s.M(), [pide, ayran]);
      const body = pay(a, 2500, 6000);
      await heldByDrawer(a, body);
      await command(b.id, { ...body, version: b.version }).expect(200);
      expect(await payments(b.id)).toEqual([2500]);
      expect(await diffs(a.id)).toEqual([expect.objectContaining({ amount: 2500, resolution: 'APPLIED' })]);
      expect((await audits('pos.hub_pay_held_applied', body.clientOpId)).map((x) => x.meta.ticketId)).toEqual([b.id]);
    });

    it('kasiyer parayı cihazda iade ederken aktarım da gelirse: ya ödeme ya fark, ikisi birden değil', async () => {
      const seen = new Set<string>();
      for (let i = 0; i < 16; i++) {
        const t = await held([pide, ayran]);
        const body = pay(t, 2500, 6000);
        const refund = async () => {
          await new Promise((done) => setTimeout(done, i * 4));
          return Ali().post('/pos/offline/cash-diffs').send({ clientOpId: body.clientOpId, ticketId: t.id, paymentMethodId: cash, amount: 2500, resolution: 'REFUNDED', reason: 'AMOUNT_CHANGED' });
        };
        const [d, r] = await Promise.all([refund(), one(op('COMMAND', t.id, body))]);
        const paid = await payments(t.id);
        const rows = await diffs(t.id);
        expect(paid.length + rows.length).toBe(1);
        expect(['ok', 'duplicate']).toContain(r.status);
        if (paid.length) expect(d.body.code).toBe('POS_OP_APPLIED');
        else expect(rows[0]).toMatchObject({ amount: 2500, resolution: 'REFUNDED' });
        seen.add(paid.length ? 'ödeme' : 'fark');
      }
      expect(seen.size).toBeGreaterThan(0);
    });

    it('cihazda çözülmüş para: denetimden sonra yazılmış farkı ödeme işlemi de görür', async () => {
      // Yarışın kesin hali: fark, adisyon satırı kilitliyken (ödeme beklerken) yazılır.
      const t = await held([pide, ayran]);
      const body = pay(t, 2500, 6000);
      await k.db.query('BEGIN');
      let sent: Promise<{ status: string; held?: unknown }>;
      try {
        await k.db.query(`SELECT id FROM pos_tickets WHERE id = $1 FOR UPDATE`, [t.id]);
        sent = one(op('COMMAND', t.id, body));
        await new Promise((done) => setTimeout(done, 1500));
        await Ali().post('/pos/offline/cash-diffs').send({ clientOpId: body.clientOpId, ticketId: t.id, paymentMethodId: cash, amount: 2500, resolution: 'REFUNDED', reason: 'AMOUNT_CHANGED' }).expect(201);
      } finally {
        await k.db.query('COMMIT');
      }
      expect(await sent).toMatchObject({ status: 'duplicate', held: { applied: 0, amount: 2500, resolution: 'REFUNDED' } });
      expect(await payments(t.id)).toEqual([]);
      expect(await diffs(t.id)).toEqual([expect.objectContaining({ amount: 2500, resolution: 'REFUNDED' })]);
    });

    it.each([false, true])('ürünü kira sahibi bırakınca mutfağa gitmiş aktarım: "gönder" takılmaz, arkasındaki ödeme işlenir (seçili kalem: %s)', async (picked) => {
      const t = await held([pide]);
      const added = await one(op('COMMAND', t.id, add(t, ayran)));
      expect(added.status).toBe('ok');
      await release(t.id);
      const { version } = await get(t.id);
      const send: Body = { clientOpId: randomUUID(), version, type: 'SEND', holdCourses: false, offline: true, clientAt: now(), ...(picked ? { lineIds: added.addedLineIds } : {}) };
      const res = (await relay([op('COMMAND', t.id, send), op('COMMAND', t.id, pay({ version: version + 1 }, 6000, 6000))])).body.results;
      expect(res.map((r: { status: string }) => r.status)).toEqual(['ok', 'ok']);
      expect(await payments(t.id)).toEqual([6000]);
      expect((await kitchenItems(k.db, t.id)).map((i) => [i.name, i.quantity])).toEqual([['Pide', 1], ['Ayran', 1]]);
      // Cihazın kendi (aktarılmayan) boş gönderimi eskisi gibi reddedilir.
      const t2 = await s.ticket(s.M(), [pide]);
      expect((await command(t2.id, { clientOpId: randomUUID(), version: t2.version, type: 'SEND' }).expect(400)).body.code).toBe('POS_NOTHING_TO_SEND');
    });

    it('"ödeme için kaydedilmiş olmalı" ayarında kira sahibinin taslağı aktarılan nakdi farka düşürmez', async () => {
      const put = (payRequiresSaved: boolean | null) => s.admin().put('/pos/settings').send({ businessId: s.A.businessId, settings: { payRequiresSaved } }).expect(200);
      await put(true);
      try {
        const t = await held([pide]);
        const mine = (await s.cmd(s.M(), t, { type: 'ADD_ITEM', menuItemId: ayran })).ticket as Tkt;
        const r = await one(op('COMMAND', t.id, pay(mine, 3500, 3500)));
        expect(r).toMatchObject({ status: 'ok', ticket: { status: 'OPEN' } });
        expect(r.held).toBeUndefined();
        expect(await payments(t.id)).toEqual([3500]);
        expect(await diffs(t.id)).toEqual([]);
        // Taslak Mine'nindir: mutfağa gitmez, doğrudan ödeme ayara uymayı sürdürür.
        expect((await kitchenItems(k.db, t.id)).map((i) => i.name)).toEqual(['Pide']);
        await s.M().post(`/pos/tickets/${t.id}/commands`).send(pay(r.ticket, 2500, 2500)).expect(409).expect((x: { body: { code: string } }) => expect(x.body.code).toBe('POS_DRAFT_LINES'));
      } finally {
        await put(null);
      }
    });
  });

  describe('sahtecilik ve yalıtım', () => {
    it('normal istemci kirayı aşamaz: ek alan, köken, ana kasa ucu, bozuk imza', async () => {
      const t = await held([pide]);
      const lock = await lockOf(t.id);
      const body = add(t, ayran);
      for (const extra of [{}, { relayed: true }, { relay: { at: null } }, { relayedAt: now() }]) {
        const r = await command(t.id, { ...body, clientOpId: randomUUID(), ...extra });
        expect([400, 409]).toContain(r.status);
        if (r.status === 409) expect(r.body.code).toBe('TICKET_LOCKED');
      }
      const signed = op('COMMAND', t.id, body);
      expect((await Ali().post('/pos/replay').send({ ops: [signed] }).expect(200)).body.results[0].error.code).toBe('HUB_ORIGIN_NOT_ALLOWED');
      expect((await Ali().post('/pos/hub/replay').send({ ops: [signed] }).expect(403)).body.code).toBe('HUB_NOT_HUB');
      expect((await one({ ...signed, origin: { ...signed.origin, sig: 'A'.repeat(43) } })).error.code).toBe('HUB_SIG_INVALID');
      expect((await one({ kind: 'COMMAND', ticketId: t.id, body })).error.code).toBe('HUB_ORIGIN_REQUIRED');
      expect((await one(op('COMMAND', t.id, body, { ...body, quantity: 9 }))).error.code).toBe('HUB_SIG_INVALID');
      expect((await get(t.id)).version).toBe(t.version);
      expect(await lockOf(t.id)).toEqual(lock);
    });

    it('başka şube ve başka hesap: ne adisyon ne kasa farkı değişir', async () => {
      // Aynı hesabın ikinci şubesi.
      const b2 = (await s.admin().post('/branches').send({ businessId: s.A.businessId, name: 'İkinci Şube' }).expect(201)).body.id as string;
      const kasaB2 = await s.kit.pairedTerminal(s.A, b2, 'Şube 2 Kasa');
      const owner = (await k.db.query(`SELECT m.id FROM memberships m WHERE m.account_id = $1 AND m.id NOT IN ($2, $3)`, [s.A.accountId, s.waiter.membershipId, s.manager.membershipId])).rows[0].id as string;
      await s.admin().put(`/pos/staff/${owner}/pin`).send({ pin: '9182' }).expect(200);
      const o2 = s.kit.terminal(kasaB2.deviceToken, await s.kit.login(kasaB2.deviceToken, owner, '9182'));
      let t2 = (await o2.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket as Tkt;
      t2 = (await s.kit.cmd(o2, t2, { type: 'ADD_ITEM', menuItemId: pide })).ticket;
      const lock = await lockOf(t2.id);
      for (const body of [add(t2, ayran), pay(t2, 3500, 3500)]) {
        expect((await one(op('COMMAND', t2.id, body))).error).toMatchObject({ status: 404 });
      }
      expect(await lockOf(t2.id)).toEqual(lock);
      expect(await payments(t2.id)).toEqual([]);
      expect(await diffs(t2.id)).toEqual([]);

      // Başka hesap: aynı işlem kimliğiyle duran fark kapanmaz, adisyonuna girilemez.
      const B = await signup(k.app, 'Komşu Lokanta');
      const kitB = posKit(() => k.app, () => B);
      await kitB.api(B).put('/modules/POS').send({ enabled: true }).expect(200);
      const tillB = await kitB.pairedTerminal(B, B.branchId, 'Komşu Kasa');
      const t = await held([pide]);
      const body = pay(t, 3500, 3500);
      await k.db.query(
        `INSERT INTO pos_cash_diffs (id, account_id, business_id, branch_id, client_op_id, amount, resolution, reason, staff_name) VALUES ($1, $2, $3, $4, $5, 3500, 'KEPT', 'REJECTED', 'Komşu')`,
        [randomUUID(), B.accountId, B.businessId, B.branchId, body.clientOpId],
      );
      expect((await kitB.terminal(tillB.deviceToken).post('/pos/hub/replay').send({ ops: [op('COMMAND', t.id, body)] })).status).toBe(403);
      expect(await payments(t.id)).toEqual([]);
      expect((await one(op('COMMAND', t.id, body))).status).toBe('ok');
      expect(await payments(t.id)).toEqual([3500]);
      expect((await k.db.query(`SELECT resolution, amount FROM pos_cash_diffs WHERE account_id = $1`, [B.accountId])).rows).toEqual([{ resolution: 'KEPT', amount: 3500 }]);
    });
  });
});
