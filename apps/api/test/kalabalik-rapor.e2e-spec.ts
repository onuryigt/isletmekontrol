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
    await db.query(`INSERT INTO pos_tickets (id, account_id, business_id, branch_id, number, status, order_type, opened_by_name, opened_at, closed_at, business_date, total, subtotal, paid_total, tip_total, updated_at)
      SELECT gen_random_uuid(), $1, $2, $3, 100000 + n, 'PAID', 'DELIVERY', 'Deneme', now() - interval '2 hours', now() - interval '1 hour', (now() AT TIME ZONE 'Europe/Istanbul')::date, 10000, 10000, 10000, 500, now() FROM generate_series(1, ${COUNT}) n`, ids);
    await db.query(`INSERT INTO pos_deliveries (id, account_id, branch_id, ticket_id, client_op_id, channel, courier, status, payment_channel, collected, items, note, timeline, commission_bp, created_at, completed_at)
      SELECT gen_random_uuid(), account_id, branch_id, id, gen_random_uuid(), 'PHONE', 'OWN', 'DELIVERED', 'CASH', true, '[]', '', '[]', 0, now() - interval '2 hours', now() - interval '1 hour' FROM pos_tickets WHERE account_id = $1 AND number > 100000`, [k.accountId]);
    await db.query(`INSERT INTO pos_ticket_payments (id, account_id, ticket_id, payment_method_id, kind, name, amount, tip, taken_by_name, created_at, settled_at)
      SELECT gen_random_uuid(), account_id, id, $2, 'CASH', 'Nakit', 10500, 500, 'Deneme', now() - interval '1 hour', now() - interval '1 hour' FROM pos_tickets WHERE account_id = $1 AND number > 100000`, [k.accountId, method]);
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
});
