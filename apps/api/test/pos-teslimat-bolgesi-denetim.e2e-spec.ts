/** Teslimat ücretinin ürün sayılmadığı yerler, toplamların tutması ve eşzamanlı sipariş. */
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import { PrismaService } from '../src/db/prisma.service';
import { defaults } from '../src/pos/delivery/settings';
import { PosReceiptsService } from '../src/pos/printing/receipts.service';
import { createTestApp, testEnv } from './helpers';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';

jest.setTimeout(240_000);

describe('teslimat ücreti: ürün değildir, toplamlar tutar', () => {
  let app: INestApplication, db: Client, a: DeliveryKit;
  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    a = await deliveryKit(app, 'Ücret denetimi');
    for (const m of ['FINANCE', 'SALES', 'STOCK']) await a.api.put('/modules/' + m).send({ enabled: true }).expect(200);
    await a.save('/zones', { name: 'Yakın', neighborhoods: ['Caferağa'], fee: 2_993, taxRateBp: 2000 });
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  let phone = 5_310_000_000;
  const home = async (address = 'Caferağa Mah. 1') => {
    const number = '0' + ++phone;
    await a.post('/customer', { name: 'Müşteri', kind: 'Bireysel', phone: number, address });
    const [row] = (await a.post('/customers', { query: number })).body;
    return { customerId: row.id as string, addressId: row.addresses[0].id as string };
  };
  const own = (where: object, extra: object = {}) => a.order({ ...where, orderType: 'DELIVERY', ...extra });
  const deliver = async (id: string) => {
    await a.act(id, 'approve', { minutes: 15 });
    for (const step of ['prepared', 'handover', 'deliver']) await a.act(id, step);
  };

  it('KDV oranı boş gönderilen ücretli bölge %0 ile kaydedilmez', async () => {
    await a.save('/zones', { name: 'Boş oran', neighborhoods: ['Moda'], fee: 100, taxRateBp: null }, 400);
  });

  it('aynı sipariş aynı anda iki kez gelirse tek sipariş ve tek ücret satırı olur', async () => {
    const order = own(await home());
    const answers = await Promise.all([1, 2, 3].map(() => a.t.post(a.root + '/orders').send(order)));
    expect(answers.map(r => r.status)).toEqual([201, 201, 201]);
    expect(answers.filter(r => !r.body.duplicate)).toHaveLength(1);
    const { rows } = await db.query(`SELECT count(*)::int AS n, count(*) FILTER (WHERE l.kind='FEE')::int AS fees FROM pos_ticket_lines l JOIN pos_deliveries d ON d.ticket_id=l.ticket_id WHERE d.branch_id=$1 AND d.client_op_id=$2`, [a.branchId, order.clientOpId]);
    expect(rows[0]).toEqual({ n: 2, fees: 1 });
  });

  it('bölge değişirken gelen sipariş ya eski ya yeni ücreti bütünüyle alır', async () => {
    const zone = (await a.api.get(a.panel + '/zones').expect(200)).body.zones[0];
    const where = await home();
    const put = (fee: number, taxRateBp: number) => a.api.put(`${a.panel}/zones/${zone.id}`).send({ name: zone.name, neighborhoods: zone.neighborhoods, fee, taxRateBp });
    const [first, , second, , third] = await Promise.all([a.post('/orders', own(where)), put(1_001, 1000).expect(200), a.post('/orders', own(where)), put(2_993, 2000).expect(200), a.post('/orders', own(where))]);
    for (const { body } of [first, second, third]) {
      const { rows: [r] } = await db.query(`SELECT d.delivery_fee AS fee, d.delivery_fee_tax AS tax, l.unit_price AS line, l.tax_rate_bp AS rate, t.total FROM pos_deliveries d JOIN pos_tickets t ON t.id=d.ticket_id JOIN pos_ticket_lines l ON l.ticket_id=t.id AND l.kind='FEE' WHERE d.id=$1`, [body.id]);
      expect([[2_993, 499, 2_993, 2000, 12_993], [1_001, 91, 1_001, 1000, 11_001]]).toContainEqual([r.fee, r.tax, r.line, r.rate, r.total]);
    }
    await put(2_993, 2000).expect(200);
  });

  it('servis ücretli ve küsuratlı siparişte fiş, adisyon, satış ve kalem toplamları kuruşuna tutar', async () => {
    const policy = (serviceChargeType: string, serviceChargeValue: number) => a.api.put('/pos/ops/policy').send({ businessId: a.businessId, serviceChargeType, serviceChargeValue, serviceChargeAuto: serviceChargeType !== 'NONE',
      serviceChargeOrderTypes: ['DELIVERY'], allowedDiscountRates: [], onlyDefinedDiscounts: false, accountsEnabled: false }).expect(r => { if (r.status !== 200) throw new Error(JSON.stringify(r.body)); });
    await policy('PERCENT', 333);
    const { id, ticketId, total } = (await a.post('/orders', own(await home(), { items: [{ ...a.line, quantity: 3 }] }))).body;
    expect(total).toBe(30_000 + 999 + 2_993);
    await deliver(id);
    const { rows: [t] } = await db.query(`SELECT t.total, t.tax_total AS tax, s.total AS sale, s.tax_total AS sale_tax, s.id FROM pos_tickets t JOIN sales s ON s.id=t.sale_id WHERE t.id=$1`, [ticketId]);
    expect([t.sale, t.sale_tax]).toEqual([t.total, t.tax]);
    const bill = await app.get(PrismaService).run({ accountId: a.accountId }, tx => app.get(PosReceiptsService).billData(tx, { accountId: a.accountId, businessId: a.businessId, branchId: a.branchId } as never, ticketId, 'RECEIPT'));
    expect((bill.taxes as any[]).reduce((n, r) => n + r.tax, 0)).toBe(t.tax);
    expect((bill.taxes as any[]).reduce((n, r) => n + r.tax + r.base, 0)).toBe(t.total);
    await policy('NONE', 0);
  });

  it('ücret ürün adedine, reçetesiz ürün listesine ve ürün eşlemesine girmez', async () => {
    const other = await deliveryKit(app, 'Ürün adedi');
    for (const m of ['SALES', 'STOCK']) await other.api.put('/modules/' + m).send({ enabled: true }).expect(200);
    await other.save('/zones', { name: 'Tek', neighborhoods: ['Caferağa'], fee: 500, taxRateBp: 2000 });
    await other.post('/customer', { name: 'Müşteri', kind: 'Bireysel', phone: '05320000001', address: 'Caferağa Mah. 1' });
    const [row] = (await other.post('/customers', { query: '05320000001' })).body;
    const { id } = (await other.post('/orders', other.order({ orderType: 'DELIVERY', customerId: row.id, addressId: row.addresses[0].id }))).body;
    await other.act(id, 'approve', { minutes: 15 });
    for (const step of ['prepared', 'handover', 'deliver']) await other.act(id, step);
    const day = (await db.query(`SELECT business_date::text AS d FROM sales WHERE branch_id=$1`, [other.branchId])).rows[0].d;

    const sold = (await other.api.get('/stock/recipes/sale-products').query({ businessId: other.businessId }).expect(200)).body.items;
    expect(sold.map((p: any) => p.name)).toEqual(['Örnek ürün']);
    const links = (await other.api.get('/pos/menu/link-options').query({ businessId: other.businessId }).expect(200)).body.soldProducts;
    expect(links.map((p: any) => p.name)).not.toContain('Teslimat ücreti');
    const staff = (await other.api.get('/sales/breakdown').query({ from: day, to: day }).expect(200)).body.staff;
    expect(staff).toEqual([expect.objectContaining({ net: 10_500, receipts: 1, itemsPerReceipt: 1 })]);
    const matrix = (await other.api.get('/sales-reports/matrix').query({ from: day, to: day, dim: 'channel', bucket: 'day', measure: 'revenue' }).expect(200)).body;
    expect(matrix.rows).toEqual([expect.objectContaining({ total: 10_500, ['pair_b_' + day]: 1 })]);
    const counts = (await other.api.get('/sales-reports/sell-counts').query({ from: day, to: day }).expect(200)).body;
    expect(counts.totals).toMatchObject({ quantity: 1, revenue: 10_500 });
    expect(counts.rows.find((r: any) => r.label === 'Teslimat ücreti')).toMatchObject({ quantity: 0, revenue: 500 });
  });

  it('raporun bozuk süzgeçleri 500 vermez', async () => {
    for (const q of ['courier=a&courier=b', 'from=2024-01-01&from=2024-01-02', 'to[x]=1', 'page=1&page=2', 'courier=%00']) {
      const r = await a.api.get(`${a.panel}/courier-deliveries?${q}`);
      expect([q, r.status < 500]).toEqual([q, true]);
    }
  });

  it('vardiya devri sürerken atama: sınır aşılmaz, kapalı vardiyaya paket yazılmaz', async () => {
    await a.save('/settings', { ...defaults.branch, assign: true, couriers: [a.membershipId], courierLimit: 1 });
    await a.post('/shift/open', { membershipId: a.membershipId });
    const jobs = [];
    for (let i = 0; i < 2; i++) {
      const { id } = (await a.post('/orders', own(await home()))).body;
      await a.act(id, 'approve', { minutes: 15 }); await a.act(id, 'prepared');
      jobs.push(id);
    }
    const [close, ...calls] = await Promise.all([a.t.post(a.root + '/shift/close').send({ membershipId: a.membershipId }), ...jobs.map(id => a.t.post(`${a.root}/orders/${id}`).send({ action: 'call', auto: true }))]);
    expect(close.status).toBeLessThan(500);
    expect(calls.filter(c => c.status === 201).length).toBeLessThanOrEqual(1);
    const { rows } = await db.query(`SELECT c.closed_at IS NULL AS open, count(*)::int AS n FROM pos_deliveries d JOIN pos_courier_shifts c ON c.id=d.shift_id WHERE d.branch_id=$1 AND d.completed_at IS NULL GROUP BY 1`, [a.branchId]);
    expect(rows.every(r => r.open && r.n <= 1)).toBe(true);
  });
});
