/**
 * Zamanlanmış fiyat sürümü, istatistiğin alındığı andan bağımsız hızlı geri çekilmeli.
 *
 * Uygulanan fiyatlardan boşalan bekleyenler dizini, başka işletmelerin birkaç bekleyen
 * fiyatıyla "çok sayfa, iki kayıt" görünür. Planlayıcı onu pahalı, sonucunu tek satır
 * sanıyor, kimlik listesini her satır için baştan tarıyordu: 35.000 fiyat iki dakika, 503.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { createTestApp, testEnv } from './helpers';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';

jest.setTimeout(240_000);

const N = 5_000;
/** Doğru planda sorgu 1 sn'yi bulmaz; listeyi satır başına tarayan plan 10 saniyeyi geçer. Aradaki pay yüklü makine içindir. */
const LIMIT = '6s';

describe('Fiyat sürümünü geri çekme: bekleyenler dizini boşken alınan istatistik', () => {
  let app: INestApplication;
  let db: Client;
  let k: DeliveryKit;
  const others = Array.from({ length: 2 }, () => randomUUID());
  const setting = () => `ALTER ROLE "${new URL(testEnv().appUrl).username}" IN DATABASE "${new URL(testEnv().ownerUrl).pathname.slice(1)}"`;
  /** Bağlı kayıtları olmayan fiyat satırları; yalnız istatistik ve dizin için. */
  const history = (account: string, n: number, state: 'PENDING' | 'APPLIED') =>
    db.query(`INSERT INTO pos_menu_price_schedules (id, account_id, business_id, item_id, price, effective_from, applied_at)
      SELECT gen_random_uuid(), $1, $1, gen_random_uuid(), 1, now() + interval '30 days', CASE WHEN $3 THEN now() END FROM generate_series(1, $2::int)`, [account, n, state === 'APPLIED']);

  beforeAll(async () => {
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    await db.query(`${setting()} SET statement_timeout = '${LIMIT}'`);
    app = await createTestApp();
    k = await deliveryKit(app, 'Büyük Market');
    await db.query('SET session_replication_role = replica');
  });
  afterAll(async () => {
    await db.query(`${setting()} RESET ALL`);
    await app?.close();
    await db.query('DELETE FROM pos_menu_price_schedules WHERE account_id = ANY($1::uuid[])', [[...others, k.accountId]]);
    await db.query('VACUUM ANALYZE pos_menu_price_schedules');
    await db.end();
  });

  it('10.000 kalemlik sürüm zamanlanır ve hemen geri çekilir', async () => {
    const at = [k.accountId];
    const waiting = async () => (await db.query('SELECT count(*)::int AS n FROM pos_menu_price_schedules WHERE account_id = $1 AND applied_at IS NULL AND cancelled_at IS NULL', at)).rows[0].n;
    // Geçmiş: bu hesabın 15.000, başka hesabın 12.000 fiyatı uygulandı; başka hesaplarda iki fiyat bekliyor.
    await history(k.accountId, 3 * N, 'PENDING');
    await db.query("UPDATE pos_menu_price_schedules SET effective_from = now() - interval '1 minute' WHERE account_id = $1", at);
    await db.query('UPDATE pos_menu_price_schedules SET applied_at = now() WHERE account_id = $1', at);
    await history(others[0], 12_000, 'APPLIED');
    for (const o of others) await history(o, 1, 'PENDING');
    await db.query('VACUUM ANALYZE pos_menu_price_schedules');

    const biz = { businessId: k.businessId };
    const branch = (await k.api.post('/branches').send({ ...biz, name: 'İkinci' }).expect(201)).body.id;
    await db.query(`INSERT INTO pos_menu_items (id, account_id, business_id, name, code, product_key, price, updated_at)
      SELECT gen_random_uuid(), $1, $2, 'Fiyat ' || n, 'P-' || n, 'p-' || n, 1000, now() FROM generate_series(1, $3::int) n`, [k.accountId, k.businessId, N]);
    await k.api.put('/pos/price-versions/setting').send({ ...biz, enabled: true }).expect(200);
    const id = (await k.api.post('/pos/price-versions').send(biz).expect(201)).body.id;
    await db.query(`INSERT INTO pos_price_version_items (id, account_id, version_id, item_id, branch_id, old_price, new_price)
      SELECT gen_random_uuid(), $1, $2, i.id, b, 0, 7000 FROM pos_menu_items i CROSS JOIN (VALUES (NULL::uuid), ($3::uuid)) v(b) WHERE i.account_id = $1 AND i.code LIKE 'P-%'`, [k.accountId, id, branch]);

    await k.api.post(`/pos/price-versions/${id}/publish`).send({ at: new Date(Date.now() + 86_400_000).toISOString() }).expect(200);
    expect(await waiting()).toBe(2 * N);
    await k.api.post(`/pos/price-versions/${id}/unschedule`).send({}).expect(200);
    expect(await waiting()).toBe(0);
  });
});
