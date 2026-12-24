import { INestApplication } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { SALE_MEMBER_ID, SALE_MEMBER_JOIN } from '../src/loyalty/sale-member';
import { discountSplit, PRODUCT_DISCOUNT } from '../src/pos/loyalty-records';
import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { posKit } from './pos-helpers';

jest.setTimeout(180_000);

/** Üye raporlarının uçları: büyük tutar, sadakatsiz adisyon, yazılmamış kazanım, satış yetkisi olmayan yönetici, rastgele iade payları. */
describe('Üye raporları: sınırlar', () => {
  let app: INestApplication;
  let db: Client;
  let a: SignedUp;
  let till: ReturnType<ReturnType<typeof posKit>['terminal']>;
  let tea: string;
  let cash: string;
  const { api, invite, pairedTerminal, terminal, login, cmd } = posKit(() => app, () => a);
  const root = '/pos-admin/loyalty';
  const customer = async (name: string) => (await api(a).post('/loyalty/members').send({ businessId: a.businessId, name, consent: true }).expect(201)).body as { id: string; code: string };
  async function sell(code?: string) {
    let t = (await till.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    t = (await cmd(till, t, { type: 'ADD_ITEM', menuItemId: tea, quantity: 1 })).ticket;
    if (code) t = (await cmd(till, t, { type: 'SET_CUSTOMER', customer: code })).ticket;
    t = (await till.post(`/pos/tickets/${t.id}/unlock`).expect(200)).body.ticket;
    return (await cmd(till, t, { type: 'PAY', paymentMethodId: cash })).ticket;
  }
  const detail = (id: string) => api(a).get(`${root}/records/tickets/${id}`).query({ businessId: a.businessId });

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    a = await signup(app, 'Üye raporu sınır');
    const { businessId } = a;
    for (const key of ['POS', 'LOYALTY']) await api(a).put('/modules/' + key).send({ enabled: true }).expect(200);
    const p = await invite('Şube Müdürü', [{ branchId: a.branchId }], 'Sınır Müdür');
    await api(a).put(`/pos/staff/${p.membershipId}/pin`).send({ pin: '8642' }).expect(200);
    const { deviceToken } = await pairedTerminal(a, a.branchId, 'Kasa');
    till = terminal(deviceToken, await login(deviceToken, p.membershipId, '8642'));
    tea = (await api(a).post('/pos/menu/items').send({ businessId, name: 'Çay', price: 2_000, taxRateBp: 1000 }).expect(201)).body.id;
    await api(a).put('/loyalty/program').send({ businessId, type: 'POINTS', active: true, name: 'Kart', earnRateBp: 1_000 }).expect(200);
    const { methods } = (await api(a).get('/pos/payment-methods').query({ businessId }).expect(200)).body;
    cash = methods.find((m: { kind: string }) => m.kind === 'CASH').id;
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('üyenin toplamı 32 bit sınırını aşsa da rapor ve seri doğru döner', async () => {
    const m = await customer('Toptancı');
    for (let i = 0; i < 3; i += 1) await db.query(`INSERT INTO loyalty_transactions (id, account_id, business_id, member_id, branch_id, kind, points, amount, created_by_name) VALUES (gen_random_uuid(), $1, $2, $3, $4, 'EARN', 2000000000, 2000000000, 'Deneme')`, [a.accountId, a.businessId, m.id, a.branchId]);
    const body = (await api(a).get('/loyalty/member-report').query({ businessId: a.businessId, q: 'Toptancı' }).expect(200)).body;
    expect(body.items[0]).toMatchObject({ earned: 6e9, manualSpend: 6e9, manualVisits: 3 });
    expect((await api(a).get(`/loyalty/members/${m.id}/series`).expect(200)).body.totals).toMatchObject({ earned: 6e9, manualSpend: 6e9, visits: 3 });
  });

  it('adisyon dökümü listedeki adisyonu aynı üyeyle açar; sadakatle ilgisiz adisyonu açmaz', async () => {
    const m = await customer('Puansız kalan');
    const t = await sell(m.code);
    // Kazanımı yazılmamış kapalı adisyon (program kapalıyken satılmış).
    await db.query('DELETE FROM loyalty_transactions WHERE member_id = $1', [m.id]);
    await db.query('UPDATE pos_tickets SET loyalty_snapshot = NULL WHERE id = $1', [t.id]);
    const row = (await api(a).get(root + '/records').query({ businessId: a.businessId, view: 'tickets', memberId: m.id }).expect(200)).body.items[0];
    expect(row).toMatchObject({ id: t.id, name: 'Puansız kalan', missingPoints: true });
    expect((await detail(t.id).expect(200)).body).toMatchObject({ memberId: m.id, name: 'Puansız kalan', amount: 0, movements: [] });
    await detail((await sell()).id).expect(404);
  });

  it('satış yetkisi olmayan yönetici işletmenin cirosunu göremez', async () => {
    await api(a).post('/roles').send({ name: 'Yalnız sadakat', permissions: [{ permission: 'LOYALTY_MANAGE', scope: 'BUSINESS' }] }).expect(201);
    const p = await invite('Yalnız sadakat', [{ businessId: a.businessId }], 'Sadakat sorumlusu');
    const { sales } = (await api(p).get('/loyalty/member-report').query({ businessId: a.businessId }).expect(200)).body;
    expect(Object.keys(sales)).toEqual(['members']);
  });

  it('ürün indirimi veritabanında ve dökümde aynı kuruşa yuvarlanır', async () => {
    const rnd = (n: number) => Math.floor(Math.random() * n);
    const sample = Array.from({ length: 400 }, () => {
      const parts = Array.from({ length: 1 + rnd(4) }, (_, i) => ({ lineId: String(i), name: 'x', amount: 1 + rnd(5_000), ...(rnd(2) ? { quantity: 1 } : {}) }));
      const amount = parts.reduce((n, r) => n + r.amount, 0);
      return { amount, refundedAmount: rnd(amount + 1), allocation: parts };
    });
    const { rows } = await db.query(`SELECT x.i, (${PRODUCT_DISCOUNT.sql})::int AS product FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY x(v, i)
      CROSS JOIN LATERAL (SELECT (x.v->>'amount')::int AS amount, (x.v->>'refundedAmount')::int AS refunded_amount, x.v->'allocation' AS allocation) p ORDER BY 1`, [JSON.stringify(sample)]);
    sample.forEach((p, i) => {
      const split = discountSplit(p);
      const own = split.find((d) => d.type === 'PRODUCT');
      expect(own?.net ?? 0).toBe(rows[i].product);
      expect(own?.products.reduce((n, r) => n + r.amount, 0) ?? 0).toBe(own?.net ?? 0);
      expect(split.reduce((n, d) => n + d.net, 0)).toBe(p.amount - p.refundedAmount);
    });
  });

  it('üyeyi bulan sorgu fiş başına tablo taramaz (satır güvenliği açıkken)', async () => {
    const m = await customer('Hız örneği');
    const t = await sell(m.code);
    const clone = (table: string, where: string, set: string, from: string, value: string) => db.query(`INSERT INTO ${table} SELECT z.* FROM (SELECT * FROM ${table} WHERE ${where} LIMIT 1) b
      CROSS JOIN ${from} CROSS JOIN LATERAL jsonb_populate_record(NULL::${table}, to_jsonb(b) || jsonb_build_object(${set})) z`, [value]);
    await db.query('BEGIN');
    try {
      await db.query('SET LOCAL session_replication_role = replica');
      await db.query("CREATE TEMP TABLE many ON COMMIT DROP AS SELECT i, gen_random_uuid() AS ticket, gen_random_uuid() AS sale, gen_random_uuid() AS member FROM generate_series(1, 4000) i");
      await clone('loyalty_members', 'id = $1', "'id', many.member, 'code', 'HIZ' || many.i", 'many', m.id);
      await clone('pos_tickets', 'id = $1', "'id', many.ticket, 'number', 100000 + many.i, 'sale_id', many.sale, 'customer_ref', 'c:HIZ' || many.i, 'loyalty_snapshot', NULL", 'many', t.id);
      await clone('sales', 'external_id = $1', "'id', many.sale, 'external_id', many.ticket, 'customer_ref', 'c:HIZ' || many.i", 'many', t.id);
      await clone('loyalty_transactions', "member_id = $1 AND kind = 'EARN'", "'id', gen_random_uuid(), 'sale_id', many.sale, 'member_id', many.member", 'many', m.id);
      for (const table of ['loyalty_members', 'pos_tickets', 'sales', 'loyalty_transactions']) await db.query(`ANALYZE ${table}`);
      await db.query('SET LOCAL ROLE isletme_app_test');
      await db.query("SELECT set_config('app.account_id', $1, true)", [a.accountId]);
      const sql = Prisma.sql`EXPLAIN (ANALYZE, FORMAT JSON) SELECT ${SALE_MEMBER_ID}, sum(s.total) FROM sales s ${SALE_MEMBER_JOIN} WHERE s.branch_id = ${a.branchId}::uuid GROUP BY 1`;
      const plan = (await db.query(sql.text, sql.values)).rows[0]['QUERY PLAN'][0].Plan;
      const repeated: string[] = [];
      const walk = (n: any) => {
        if (n['Node Type'] === 'Seq Scan' && n['Actual Loops'] > 10 && n['Relation Name'] !== 'sales_sources') repeated.push(n['Relation Name']);
        (n.Plans ?? []).forEach(walk);
      };
      walk(plan);
      expect(repeated).toEqual([]);
      expect(plan['Actual Rows']).toBeGreaterThanOrEqual(4000);
    } finally {
      await db.query('ROLLBACK');
    }
  });
});
