/** Kapanmış adisyonun panelden tek adımda iptali (docs/sozlesme/kapali-adisyon-iptali.md). */
import { randomUUID } from 'node:crypto';

import { PosTicketsService } from '../src/pos/tickets.service';
import { type Till, tillKit } from './pos-kasa-gun-kit';

jest.setTimeout(180_000);

describe('Kapanmış adisyonu tek adımda iptal', () => {
  let k: Till;
  let sessionId: string;
  const REASON = { reason: 'Yanlış adisyon', reasonNote: null };
  const admin = () => k.kit.api(k.A);
  const view = async (id: string) => (await admin().get(`/pos-admin/tickets/${id}`).expect(200)).body;
  const cancel = async (id: string, body: object = {}, status = 200, who: { token: string } = k.A) => {
    const expectedVersion = (await view(id)).ticket.version;
    const res = await k.kit.api(who).post(`/pos-admin/tickets/${id}/cancel`).send({ ...REASON, expectedVersion, ...body });
    if (res.status !== status) throw new Error(`Beklenen ${status}, gelen ${res.status}: ${JSON.stringify(res.body)}`);
    return res.body;
  };
  const row = async (id: string) => (await k.db.query('SELECT status, version, closed_at, cancel_reason, cancel_note FROM pos_tickets WHERE id = $1', [id])).rows[0];
  const payments = async (id: string) => (await k.db.query('SELECT status FROM pos_ticket_payments WHERE ticket_id = $1', [id])).rows.map((r) => r.status);
  /** Yarısı nakit, yarısı yemek kartıyla (elle) ödenmiş adisyon. */
  const mixed = async () => {
    let t = await k.ticketWith(k.M(), [[k.items.cay, 2]]);
    t = await k.pay(t, k.methods.cash, { mode: 'AMOUNT', amount: Math.floor(t.total / 2) });
    t = await k.pay(t, k.methods.meal, { externalCardConfirmed: true, mode: 'AMOUNT', amount: t.total - t.paidTotal });
    expect(t.status).toBe('PAID');
    return t;
  };

  beforeAll(async () => {
    k = await tillKit('Kapalı adisyon iptali');
    sessionId = (await k.open()).id;
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => k?.close());

  it('ödemeleri silinir, adisyon iptal olur, satış cirodan düşer; bütün adımlar günlükte kalır', async () => {
    const t = await mixed();
    const before = await view(t.id);
    expect(before.panel.cancel).toMatchObject({ allowed: true, reason: null });
    expect(before.panel.cancel.reasons.map((r: { name: string }) => r.name)).toContain('Yanlış adisyon');
    const res = await cancel(t.id, { reasonNote: 'Mükerrer girilmiş' });
    expect(res.ticket.status).toBe('CANCELLED');
    expect(await row(t.id)).toMatchObject({ status: 'CANCELLED', cancel_reason: 'Yanlış adisyon', cancel_note: 'Mükerrer girilmiş' });
    expect(await payments(t.id)).toEqual(['VOIDED', 'VOIDED']);
    const types = (await view(t.id)).events.map((e: { type: string }) => e.type);
    expect(types.slice(-5)).toEqual(['REOPEN', 'PAYMENT_VOID', 'PAYMENT_VOID', 'CANCEL_TICKET', 'PANEL_CORRECTION']);
    const sales = await k.rows("SELECT status FROM sales WHERE branch_id = $1 AND external_id LIKE $2 || '%'", [t.id]);
    expect(sales.map((s) => s.status)).not.toContain('COMPLETED');
    // Yanıtı kaybolan istek yinelenirse ikinci kez iptal edilmez.
    expect((await cancel(t.id, {}, 409)).code).toBe('TICKET_CLOSED');
  });

  it('masası yeniden dolmuş olsa da iptal edilir; yeni adisyona dokunulmaz', async () => {
    const area = (await admin().post('/pos/areas').send({ branchId: k.A.branchId, name: 'Salon' }).expect(201)).body;
    const table = (await admin().put(`/pos/areas/${area.id}/layout`).send({ layoutVersion: 1, tables: [{ name: 'M1', shape: 'RECT', x: 0, y: 0, w: 1, h: 1, rotation: 0, seats: 4 }], fixtures: [] }).expect(200)).body.tables[0].id;
    const at = async () => {
      const t = (await k.M().post('/pos/tickets').send({ clientOpId: randomUUID(), tableId: table, guestCount: 2 }).expect(200)).body.ticket;
      return (await k.kit.cmd(k.M(), t, { type: 'ADD_ITEM', menuItemId: k.items.cay })).ticket;
    };
    const old = await k.pay(await at(), k.methods.cash);
    const fresh = await at();
    await cancel(old.id);
    expect((await row(old.id)).status).toBe('CANCELLED');
    expect(await row(fresh.id)).toMatchObject({ status: 'OPEN', version: fresh.version });
  });

  it('mutfağa iptal fişi basılmaz; açık adisyonun iptalinde basılır', async () => {
    const printer = (await admin().post('/pos/printers').send({ branchId: k.A.branchId, name: 'Mutfak', connection: 'NETWORK', host: '10.0.0.9' }).expect(201)).body.id;
    await admin().post('/pos/menu/items/bulk-edit').send({ businessId: k.A.businessId, ids: [k.items.cay], branchId: k.A.branchId, set: { branchPrinterIds: [printer] } }).expect(200);
    await admin().put('/pos/print-settings').send({ businessId: k.A.businessId, values: { quickSaleKitchen: true } }).expect(200);
    const voids = async (id: string) => (await k.db.query("SELECT 1 FROM pos_print_jobs WHERE ticket_id = $1 AND kind = 'VOID'", [id])).rowCount;
    const kitchen = async (id: string) => (await k.db.query('SELECT status FROM pos_kitchen_items WHERE ticket_id = $1', [id])).rows.map((r) => r.status);
    const open = await k.ticketWith(k.M(), [[k.items.cay, 1]]);
    await k.kit.cmd(k.M(), open, { type: 'CANCEL_TICKET', reason: 'Yanlış adisyon' });
    expect(await voids(open.id)).toBe(1);
    const paid = await k.sell(k.items.cay);
    expect(await kitchen(paid.id)).not.toContain('VOIDED');
    await cancel(paid.id);
    expect(await kitchen(paid.id)).toEqual(['VOIDED']);
    expect(await voids(paid.id)).toBe(0);
  });

  it('süresi dolmuş kampanyayla satılmış adisyon, satıldığı tutarla iptal kaydedilir', async () => {
    const promo = (await admin().post('/pos/ops/promotions').send({ businessId: k.A.businessId, name: 'Çayda yarı fiyat', effectType: 'PERCENT', effectValue: 5000, itemIds: [k.items.cay] }).expect(201)).body;
    const amounts = async (id: string) => (await k.db.query('SELECT t.total, t.tax_total, (SELECT sum(promo_discount)::int FROM pos_ticket_lines l WHERE l.ticket_id = t.id) AS promo FROM pos_tickets t WHERE t.id = $1', [id])).rows[0];
    const t = await k.sell(k.items.cay);
    const before = await amounts(t.id);
    expect(before.promo).toBeGreaterThan(0);
    await k.db.query("UPDATE pos_promotions SET ends_at = now() - interval '1 minute' WHERE id = $1", [promo.id]);
    await cancel(t.id);
    expect(await amounts(t.id)).toEqual(before);
    expect((await k.sell(k.items.cay)).total).toBe(before.total + before.promo);
  });

  it('son adım yapılamazsa ödemeler ve kapanış saati eski haline döner', async () => {
    const t = await mixed();
    const before = await row(t.id);
    const tickets = k.app.get(PosTicketsService);
    const events = (await view(t.id)).events.length;
    const engine = tickets as unknown as { apply(...a: unknown[]): Promise<unknown> };
    const real = engine.apply.bind(tickets);
    const seen: string[] = [];
    jest.spyOn(engine, 'apply').mockImplementation((...a) => {
      const { type } = a[3] as { type: string };
      seen.push(type);
      return type === 'CANCEL_TICKET' ? Promise.reject(new Error('kesildi')) : real(...a);
    });
    await cancel(t.id, {}, 500);
    jest.restoreAllMocks();
    expect(seen).toEqual(['REOPEN', 'PAYMENT_VOID', 'PAYMENT_VOID', 'CANCEL_TICKET']);
    expect(await row(t.id)).toEqual(before);
    expect((await view(t.id)).events).toHaveLength(events);
    expect(await payments(t.id)).toEqual(['SUCCESS', 'SUCCESS']);
    await cancel(t.id);
  });

  it('değişmiş adisyon, listede olmayan sebep, yetkisiz kişi: hiçbir şey yazılmaz', async () => {
    const t = await k.sell(k.items.cay);
    const before = await row(t.id);
    expect((await cancel(t.id, { expectedVersion: 1 }, 409)).code).toBe('TICKET_VERSION');
    expect((await cancel(t.id, { reason: 'Uydurma' }, 400)).code).toBe('POS_REASON_INVALID');
    await cancel(t.id, {}, 403, k.cashier);
    expect(await row(t.id)).toEqual(before);
    await cancel(t.id);
  });

  it('ödeme silmede ikinci onay açıksa başka yetkilinin PIN\'i istenir; onaysız hiçbir şey yazılmaz', async () => {
    const boss = await k.kit.invite('İşletme Yöneticisi', [{ businessId: k.A.businessId }], 'Banu Yönetici');
    const rules = (paymentVoidApproval: boolean) => admin().put('/pos/ops/rules').send({ businessId: k.A.businessId, rules: [{ action: 'REFUND', enabled: paymentVoidApproval, threshold: 1000 }], paymentVoidApproval }).expect(200);
    await rules(true);
    const t = await mixed();
    await k.db.query("UPDATE pos_ticket_payments SET created_at = created_at - interval '2 hours' WHERE ticket_id = $1", [t.id]);
    const before = await row(t.id);
    expect(await cancel(t.id, {}, 403, boss)).toMatchObject({ code: 'POS_APPROVAL_REQUIRED', action: 'PAYMENT_DELETE' });
    expect(await row(t.id)).toEqual(before);
    await cancel(t.id, { approval: { membershipId: k.manager.membershipId, pin: '8642' } }, 200, boss);
    expect((await row(t.id)).status).toBe('CANCELLED');
    await rules(false);
  });

  it('mali belgesi kesilmiş, iadesi yapılmış ya da kasası sayılmış adisyon iptal edilmez; nedeni ekranda yazar', async () => {
    const fiscal = await k.sell(k.items.cay);
    await k.db.query("INSERT INTO pos_fiscal_documents (id, account_id, branch_id, ticket_id, key, kind, status, amount, payload, updated_at) VALUES ($1, $2, $3, $4, $5, 'RECEIPT', 'OK', 2000, '{}', now())", [randomUUID(), k.A.accountId, k.A.branchId, fiscal.id, randomUUID()]);
    expect((await view(fiscal.id)).panel.cancel).toMatchObject({ allowed: false, reason: expect.stringContaining('belge') });
    expect((await cancel(fiscal.id, {}, 409)).code).toBe('POS_CANCEL_BLOCKED');

    const refunded = await k.sell(k.items.cay);
    await k.kit.cmd(k.M(), refunded, { type: 'REFUND', reason: 'Müşteri iade etti' });
    expect((await cancel(refunded.id, {}, 409)).code).toBe('POS_CANCEL_BLOCKED');

    const device = await k.sell(k.items.cay, k.methods.card);
    expect((await view(device.id)).panel.cancel).toMatchObject({ allowed: false, reason: expect.stringContaining('cihaz') });
    expect((await cancel(device.id, {}, 409)).code).toBe('POS_CANCEL_BLOCKED');

    const counted = await k.sell(k.items.cay);
    const before = await row(counted.id);
    const { expected: cash } = (await k.M().post(`/pos/drawers/${k.drawerId}/spot-counts`).send({ clientRequestId: randomUUID(), sessionId, cash: 0 }).expect(200)).body;
    await k.count(sessionId, { cash, endDay: false, reason: 'Sayım' });
    expect((await view(counted.id)).panel.cancel).toMatchObject({ allowed: false, reason: expect.stringContaining('iade') });
    expect((await cancel(counted.id, {}, 409)).code).toBe('POS_CANCEL_BLOCKED');
    expect(await row(counted.id)).toEqual(before);
  });
});
