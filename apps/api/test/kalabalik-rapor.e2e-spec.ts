import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';

import { PrismaService } from '../src/db/prisma.service';
import { deliveryKit, DeliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(180_000);

const COUNT = 10_000;

/**
 * Kayıt ilişkileri (hesap, kimlik) çiftiyle bağlıdır. 7 bin dolayında çiftten sonra PostgreSQL sorguyu
 * "stack depth limit exceeded" diye reddediyordu; kalabalık dönemin raporu hiç açılmıyordu.
 */
describe('kalabalık dönemin raporları', () => {
  let app: INestApplication, db: Client, k: DeliveryKit;
  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    k = await deliveryKit(app, 'Kalabalık Dönem');
    const method = (await db.query("SELECT id FROM pos_payment_methods WHERE account_id = $1 AND kind = 'CASH' LIMIT 1", [k.accountId])).rows[0].id;
    const ids = [k.accountId, k.businessId, k.branchId];
    // Gece yarısından az sonra "iki saat önce" dünde kalır, günün raporuna girmez; en erken bugünün başı.
    const ago = (hours: number) => `GREATEST(now() - interval '${hours} hours', date_trunc('day', now() AT TIME ZONE 'Europe/Istanbul') AT TIME ZONE 'Europe/Istanbul')`;
    await db.query(`INSERT INTO pos_tickets (id, account_id, business_id, branch_id, number, status, order_type, opened_by_name, opened_at, closed_at, business_date, total, subtotal, paid_total, tip_total, updated_at)
      SELECT gen_random_uuid(), $1, $2, $3, 100000 + n, 'PAID', 'DELIVERY', 'Deneme', ${ago(2)}, ${ago(1)}, (now() AT TIME ZONE 'Europe/Istanbul')::date, 10000, 10000, 10000, 500, now() FROM generate_series(1, ${COUNT}) n`, ids);
    await db.query(`INSERT INTO pos_deliveries (id, account_id, branch_id, ticket_id, client_op_id, channel, courier, status, payment_channel, collected, items, note, timeline, commission_bp, created_at, completed_at)
      SELECT gen_random_uuid(), account_id, branch_id, id, gen_random_uuid(), 'PHONE', 'OWN', 'DELIVERED', 'CASH', true, '[]', '', '[]', 0, ${ago(2)}, ${ago(1)} FROM pos_tickets WHERE account_id = $1 AND number > 100000`, [k.accountId]);
    await db.query(`INSERT INTO pos_ticket_payments (id, account_id, ticket_id, payment_method_id, kind, name, amount, tip, taken_by_name, created_at, settled_at)
      SELECT gen_random_uuid(), account_id, id, $2, 'CASH', 'Nakit', 10500, 500, 'Deneme', ${ago(1)}, ${ago(1)} FROM pos_tickets WHERE account_id = $1 AND number > 100000`, [k.accountId, method]);
    const source = (await db.query("INSERT INTO sales_sources (id, account_id, business_id, name, kind, updated_at) VALUES (gen_random_uuid(), $1, $2, 'Kalabalık', 'API', now()) RETURNING id", [k.accountId, k.businessId])).rows[0].id;
    await db.query(`INSERT INTO sales (id, account_id, business_id, branch_id, source_id, external_id, sold_at, business_date, total, updated_at)
      SELECT gen_random_uuid(), $1, $2, $3, $4, 'F' || n, now(), (now() AT TIME ZONE 'Europe/Istanbul')::date, 10000, now() FROM generate_series(1, ${COUNT}) n`, [...ids, source]);
    await db.query("INSERT INTO sale_payments (id, account_id, sale_id, method, amount) SELECT gen_random_uuid(), account_id, id, 'CASH', total FROM sales WHERE source_id = $1", [source]);
    await k.api.put('/modules/LOYALTY').send({ enabled: true }).expect(200);
    await k.api.put('/loyalty/program').send({ businessId: k.businessId, type: 'POINTS', active: true, name: 'Puan', earnRateBp: 500 }).expect(200);
    await db.query(`INSERT INTO loyalty_members (id, account_id, business_id, code, name, consent_at, created_by_name, updated_at)
      SELECT gen_random_uuid(), $1, $2, 'K' || n, 'Üye ' || n, now(), 'Deneme', now() FROM generate_series(1, ${COUNT}) n`, [k.accountId, k.businessId]);
    await db.query(`INSERT INTO loyalty_transactions (id, account_id, business_id, member_id, kind, points, created_by_name)
      SELECT gen_random_uuid(), account_id, business_id, id, 'ADJUST', 5, 'Deneme' FROM loyalty_members WHERE account_id = $1`, [k.accountId]);
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  const today = () => new Date().toLocaleDateString('sv', { timeZone: 'Europe/Istanbul' });

  it('ilişkili okumada bütün kayıtlar, sırası ve ilişkisi doğru gelir', async () => {
    const rows = await app.get(PrismaService).run({ accountId: k.accountId }, (tx) => tx.posDelivery.findMany({
      where: { branchId: k.branchId }, orderBy: { ticket: { number: 'desc' } }, select: { status: true, ticket: { select: { number: true, payments: { select: { amount: true } } } } },
    }), { timeoutMs: 60_000 });
    expect(rows.map((r) => r.ticket.number)).toEqual(Array.from({ length: COUNT }, (_, i) => 100_000 + COUNT - i));
    expect(rows.every((r) => r.ticket.payments.length === 1)).toBe(true);
    expect(Object.keys(rows[0]).sort()).toEqual(['status', 'ticket']);
  });

  it('bahşiş raporu açılır', async () => {
    const r = (await k.api.get('/pos-admin/reports/tips').query({ branchId: k.branchId, from: today(), to: today() }).expect(200)).body;
    expect(JSON.stringify(r)).toContain(String(COUNT * 500));
  });

  it('paket geçmişi, dosyası ve kanal özeti açılır', async () => {
    const q = { from: today(), to: today() };
    expect((await k.api.get(`${k.panel}/history`).query(q).expect(200)).body.stats).toMatchObject({ count: COUNT, revenue: COUNT * 10_000 });
    await k.api.get(`${k.panel}/history/export`).query(q).expect(200);
    expect((await k.api.get(`${k.panel}/orders`).query(q).expect(200)).body.channels).toMatchObject([{ channel: 'PHONE', count: COUNT, gross: COUNT * 10_000 }]);
  });

  it('patron satış özeti açılır', async () => {
    const r = (await k.api.get(`/pos-admin/mobile/${k.branchId}/sales`).query({ period: 'today' }).expect(200)).body;
    expect(r.orders).toHaveLength(COUNT);
    expect(r.payments).toHaveLength(COUNT);
  });

  it('bir yılın kasa kapanışları: günlük rapor, kapanış giderleri ve dosyaları açılır', async () => {
    await k.api.put('/modules/FINANCE').send({ enabled: true }).expect(200);
    await db.query(`INSERT INTO branches (id, account_id, business_id, name, updated_at) SELECT gen_random_uuid(), $1, $2, 'Zincir ' || n, now() FROM generate_series(1, 25) n`, [k.accountId, k.businessId]);
    await db.query(`INSERT INTO cash_closings (id, account_id, business_id, branch_id, business_date, status, created_by_name, updated_at)
      SELECT gen_random_uuid(), b.account_id, b.business_id, b.id, (now() AT TIME ZONE 'Europe/Istanbul')::date - n, 'APPROVED', 'Deneme', now() FROM branches b, generate_series(0, 364) n WHERE b.account_id = $1`, [k.accountId]);
    const q = { businessId: k.businessId, from: new Date(Date.now() - 360 * 86_400_000).toISOString().slice(0, 10), to: today() };
    for (const path of ['daily', 'daily/export', 'closing-expenses', 'closing-expenses/export']) {
      const t0 = Date.now(), r = await k.api.get(`/finance/reports/${path}`).query(q);
      process.env.HIZ && require('node:fs').appendFileSync('/tmp/hiz.txt', `${path} ${r.status} ${Date.now() - t0}\n`);
      expect([path, r.status]).toEqual([path, 200]);
    }
  });

  const lines = (text: string) => text.trim().split(/\r?\n/).length;
  it('ödemeler ve satış fişi dosyaları iner', async () => {
    const q = { branchId: k.branchId, from: today(), to: today() };
    expect(lines((await k.api.get('/pos-admin/reports/payments').query({ ...q, format: 'csv' }).expect(200)).text)).toBeGreaterThanOrEqual(COUNT + 1);
    expect(lines((await k.api.get('/sales/receipts/export').query(q).expect(200)).text)).toBeGreaterThanOrEqual(COUNT + 1);
  });

  it('sadakat kartları ve hareketleri dosyaları iner', async () => {
    for (const view of ['cards', 'history']) {
      expect(lines((await k.api.get('/pos-admin/loyalty/records/export').query({ businessId: k.businessId, view, format: 'csv' }).expect(200)).text)).toBeGreaterThanOrEqual(COUNT + 1);
    }
  });
});
