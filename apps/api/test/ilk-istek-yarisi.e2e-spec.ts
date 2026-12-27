/**
 * Yeni işletmenin hazır kayıtları (ödeme yöntemleri, gider kalemleri, zayi nedenleri …) ilk okumada açılır. Birkaç cihaz ya da
 * sekme aynı anda ilk kez okursa hepsi yanıt almalı ve kayıtlar bir kez açılmalı. Gerçek PostgreSQL ile.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { posKit } from './pos-helpers';

jest.setTimeout(120_000);

const PARALLEL = 6;

describe('yeni işletmede aynı anda gelen ilk istekler', () => {
  let app: INestApplication, db: Client, A: SignedUp;
  const { api, invite, pairedTerminal, terminal, login } = posKit(() => app, () => A);
  const together = async (send: () => PromiseLike<{ status: number; body: unknown }>) => {
    const all = await Promise.all(Array.from({ length: PARALLEL }, send));
    expect(all.map((r) => r.status)).toEqual(all.map(() => 200));
    return all.map((r) => r.body);
  };
  const twice = async (table: string) => (await db.query(`SELECT count(*)::int AS n, count(DISTINCT lower(name))::int AS names FROM ${table} WHERE business_id = $1`, [A.businessId])).rows[0] as { n: number; names: number };

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('satış paketi bütün cihazlara ödeme yöntemleriyle gelir; yöntemler çoğalmaz', async () => {
    for (let round = 0; round < 3; round++) {
      A = await signup(app, 'Yeni Lokanta ' + round);
      await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
      const m = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Müdür ' + round);
      await api(A).put(`/pos/staff/${m.membershipId}/pin`).send({ pin: '8642' }).expect(200);
      const device = (await pairedTerminal(A, A.branchId, 'Kasa')).deviceToken;
      const T = terminal(device, await login(device, m.membershipId, '8642'));
      // Cihaz eşlenirken de açılabilir; yarış, paket ilk okuyan olunca denenir.
      await db.query('DELETE FROM pos_payment_methods WHERE business_id = $1', [A.businessId]);
      const packages = await together(() => T.get('/pos/menu/terminal')) as { paymentMethods: { id: string }[] }[];
      const ids = packages.map((p) => p.paymentMethods.map((x) => x.id));
      expect(ids[0]!.length).toBeGreaterThan(0);
      expect(ids).toEqual(ids.map(() => ids[0]));
      const after = await twice('pos_payment_methods');
      expect(after.n).toBe(after.names);
    }
  });

  it('panelin ilk okuduğu hazır listeler de çoğalmaz', async () => {
    A = await signup(app, 'Panelden Başlayan');
    for (const k of ['POS', 'FINANCE', 'STOCK']) await api(A).put('/modules/' + k).send({ enabled: true }).expect(200);
    for (const [path, table] of [
      ['/pos/payment-methods', 'pos_payment_methods'], ['/finance/categories', 'expense_categories'], ['/finance/payment-lines', 'closing_payment_lines'],
      ['/stock/waste-reasons', 'stock_waste_reasons'], ['/finance/vat-groups', 'vat_groups'],
    ] as const) {
      await together(() => api(A).get(path).query({ businessId: A.businessId }));
      const { n, names } = await twice(table);
      expect([table, n > 0, n === names]).toEqual([table, true, true]);
    }
  });
});
