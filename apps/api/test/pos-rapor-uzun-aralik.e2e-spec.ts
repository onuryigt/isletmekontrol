/**
 * Kasa raporu en uzun aralıkta (92 gün) yoğun şubede de açılır. İlişkileri
 * kimlik listesiyle okuyan sorgu bu büyüklükte parametre ya da yığın sınırına
 * takılıyordu.
 */
import { randomUUID } from 'node:crypto';
import { istDay, Pos5, pos5Setup } from './pos5-kit';

jest.setTimeout(300000);
const TICKETS = 17_500;
const ITEMS = 4;
const DELIVERIES = 13_000;
const REFUNDS = 200;

describe('92 günlük kasa raporu, yoğun şube', () => {
  let k: Pos5;
  const range = { from: istDay(91) + 'T00:00', to: istDay(-1) + 'T00:00' };

  beforeAll(async () => {
    k = await pos5Setup('Yoğun şube');
    // Gerçek bir satış: kaynak, terminal ve kişi kimlikleri buradan alınır.
    const open = await k.ticketWith(k.M(), [[k.items.cay, 1]], false);
    await k.kit.cmd(k.M(), open, { type: 'PAY', paymentMethodId: k.methods.card.id });
    const run = (sql: string, ...values: unknown[]) => k.db.query(sql, [open.id, ...values]);
    const day = `now() AT TIME ZONE 'UTC' - n % 89 * interval '1 day' - interval '1 hour'`;
    await run(`INSERT INTO pos_tickets (id, account_id, business_id, branch_id, terminal_id, number, status, opened_by_membership_id, opened_by_name, opened_at, closed_at, total, paid_total, updated_at)
      SELECT md5('fis' || n)::uuid, account_id, business_id, branch_id, terminal_id, 100000 + n, 'PAID', opened_by_membership_id, opened_by_name, ${day}, ${day}, 4000, 4000, now()
      FROM pos_tickets, generate_series(1, $2::int) n WHERE id = $1`, TICKETS);
    await run(`INSERT INTO sales (id, account_id, business_id, branch_id, source_id, external_id, sold_at, closed_at, total, staff_name, staff_membership_id, updated_at)
      SELECT md5('satis' || n)::uuid, account_id, business_id, branch_id, source_id, md5('fis' || n)::uuid::text, ${day}, ${day}, 4000, staff_name, staff_membership_id, now()
      FROM sales, generate_series(1, $2::int) n WHERE external_id = $1::text`, TICKETS);
    await run(`INSERT INTO sale_items (id, account_id, sale_id, product_key, name, category, quantity, unit_price, total)
      SELECT gen_random_uuid(), account_id, md5('satis' || n)::uuid, 'urun-' || i, 'Ürün ' || i, 'Kahve', 1, 1000, 1000
      FROM pos_tickets, generate_series(1, $2::int) n, generate_series(1, $3::int) i WHERE id = $1`, TICKETS, ITEMS);
    await run(`INSERT INTO sale_payments (id, account_id, sale_id, method, amount)
      SELECT gen_random_uuid(), account_id, md5('satis' || n)::uuid, 'CARD', 4000 FROM pos_tickets, generate_series(1, $2::int) n WHERE id = $1`, TICKETS);
    await run(`INSERT INTO pos_ticket_payments (id, account_id, ticket_id, kind, name, amount, taken_by_membership_id, taken_by_name, created_at, settled_at)
      SELECT gen_random_uuid(), p.account_id, md5('fis' || n)::uuid, 'CARD', p.name, 4000, p.taken_by_membership_id, p.taken_by_name, ${day}, ${day}
      FROM pos_ticket_payments p, generate_series(1, $2::int) n WHERE p.ticket_id = $1`, TICKETS);
    await run(`INSERT INTO pos_courier_shifts (id, account_id, branch_id, membership_id, name, cash) SELECT md5('vardiya')::uuid, account_id, branch_id, opened_by_membership_id, 'Kurye', 500 FROM pos_tickets WHERE id = $1`);
    await run(`INSERT INTO pos_deliveries (id, account_id, branch_id, ticket_id, shift_id, client_op_id, channel, courier, status, payment_channel, items, note, timeline, commission_bp, created_at, completed_at)
      SELECT gen_random_uuid(), account_id, branch_id, md5('fis' || n)::uuid, CASE WHEN n % 2 = 0 THEN md5('vardiya')::uuid END, gen_random_uuid(), 'PHONE', 'OWN', 'DELIVERED', 'CARD', '[]', '', '[]', 0, ${day} - interval '20 minutes', ${day}
      FROM pos_tickets, generate_series(1, $2::int) n WHERE id = $1`, DELIVERIES);
    await run(`INSERT INTO sales (id, account_id, business_id, branch_id, source_id, external_id, type, sold_at, total, updated_at)
      SELECT md5('iade' || n)::uuid, account_id, business_id, branch_id, source_id, md5('fis' || n)::uuid || ':refund:1', 'RETURN', ${day}, 1000, now()
      FROM sales, generate_series(1, $2::int) n WHERE external_id = $1::text`, REFUNDS);
    await run(`INSERT INTO sale_items (id, account_id, sale_id, product_key, name, category, quantity, unit_price, total)
      SELECT gen_random_uuid(), account_id, md5('iade' || n)::uuid, 'urun-1', 'Ürün 1', 'Kahve', 1, 1000, 1000 FROM pos_tickets, generate_series(1, $2::int) n WHERE id = $1`, REFUNDS);
    await k.db.query('ANALYZE');
  });
  afterAll(async () => k?.close());

  const check = (r: any) => {
    const revenue = TICKETS * 4000 + 2000 - REFUNDS * 1000;
    expect(r.revenue).toBe(revenue);
    expect(r.receipts).toBe(TICKETS + 1);
    expect(r.payments).toHaveLength(TICKETS + 1);
    expect(r.payments.filter((p: any) => p.courierShift)).toHaveLength(DELIVERIES / 2);
    expect(r.products).toMatchObject({ pieces: TICKETS * ITEMS + 1, reconcile: { revenue, returned: REFUNDS * 1000, difference: 0 } });
    expect(r.products.categories.find((c: any) => c.name === 'Kahve').products.map((p: any) => p.quantity)).toEqual(Array(ITEMS).fill(TICKETS));
    expect(r.couriers.rows.map((c: any) => [c.kind, c.delivered, c.total, c.averageMinutes, c.returnedTotal])).toEqual([
      ['MEMBER', DELIVERIES / 2, DELIVERIES * 2000, 20, REFUNDS * 500], ['UNASSIGNED', DELIVERIES / 2, DELIVERIES * 2000, 20, REFUNDS * 500]]);
  };

  it('X raporu bütün satışları, ödemeleri ve teslimatları sayar', async () => {
    const { body, status } = await k.M().get('/pos/reports/x').query({ scope: 'branch', ...range });
    expect(status).toBe(200);
    check(body);
  });

  it('kişi süzgeci fişleri tahsil edene göre ayırır', async () => {
    const one = (memberId: string) => k.M().get('/pos/reports/x').query({ scope: 'branch', ...range, memberId }).expect(200);
    expect((await one(k.manager.membershipId)).body.receipts).toBe(TICKETS + 1);
    expect((await one(k.cashier.membershipId)).body).toMatchObject({ receipts: 0, products: { categories: [] } });
  });

  it('panel aynı aralığı açar', async () => {
    const { body, status } = await k.kit.api(k.A).get('/pos-admin/drawers/' + k.A.branchId).query(range);
    expect(status).toBe(200);
    check(body.stats);
    expect(body.issues).toEqual([]);
  });

  it('fiş basılır', async () => {
    await k.kit.api(k.A).post('/pos/printers').send({ branchId: k.A.branchId, name: 'Kasa', connection: 'CLOUD', isDefault: true }).expect(201);
    const sections = ['SUMMARY', 'PRODUCTS', 'COURIERS'];
    const { body, status } = await k.M().post('/pos/reports/x/print').send({ clientRequestId: randomUUID(), sections, scope: 'branch', ...range });
    expect(status).toBe(200);
    expect(body).toMatchObject({ duplicate: false, printerName: 'Kasa' });
  });
});
