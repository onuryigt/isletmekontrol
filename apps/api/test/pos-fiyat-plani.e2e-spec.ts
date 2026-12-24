/**
 * Toplu fiyat, PostgreSQL'in seçtiği plandan bağımsız hızlı kalmalı.
 *
 * Aynı bağlantıda altıncı kez çalışan sorgu "genel" plana geçebilir: planlayıcı
 * artık kimlik listesinin uzunluğunu görmez, hesabı da ortalama büyüklükte sanır.
 * Çok sayıda küçük işletme varsa ortalama birkaç üründür; `id = ANY(liste)` dizin
 * koşulu değil süzgeç oluyor, metin listesi her satırda yeniden kimliğe
 * çevriliyordu: 5.000 ürünün kilidi 13 ms yerine 9-12 saniye, iki kasa 503.
 *
 * O an burada sabitlenir: istatistik yalnız küçük işletmeler varken alınır.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import request from 'supertest';

import { PrismaService } from '../src/db/prisma.service';
import { lockItems } from '../src/pos/price-writer';
import { createTestApp, testEnv } from './helpers';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';

jest.setTimeout(240_000);

const N = 5_000;
/** Doğru planda en uzun sorgu 0,4 sn sürer; listeyi satır başına tarayan plan 9 saniyeyi geçer. Aradaki pay yüklü makine içindir. */
const LIMIT = '6s';
const TABLES = ['pos_menu_items', 'pos_menu_item_prices', 'pos_menu_price_schedules', 'pos_price_versions', 'pos_price_version_items', 'pos_external_codes'];

describe('Toplu fiyat: küçük işletmelerin istatistiğiyle büyük katalog', () => {
  let app: INestApplication;
  let db: Client;
  let k: DeliveryKit;
  let second: string;
  let ids: string[];
  let biz: { businessId: string };
  const small: string[] = [];
  const count = async (sql: string, args: unknown[] = []) => (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${sql}`, args)).rows[0].n;
  const priced = (price: number) => count("pos_menu_items WHERE business_id = $1 AND code LIKE 'P-%' AND price = $2", [biz.businessId, price]);
  const branchPriced = (price: number) => count('pos_menu_item_prices WHERE branch_id = $1 AND price = $2', [second, price]);
  const waiting = () => count('pos_menu_price_schedules WHERE business_id = $1 AND applied_at IS NULL AND cancelled_at IS NULL', [biz.businessId]);
  const upload = (price: string, extra: object = {}) => k.api.post('/pos/menu/price-import').send({ ...biz, dryRun: false, rows: ids.map((id, i) => ({ row: i + 2, id, price })), ...extra });
  const tomorrow = () => new Date(Date.now() + 86_400_000).toISOString();
  const due = async () => {
    await db.query("UPDATE pos_menu_price_schedules SET effective_from = now() - interval '1 minute' WHERE business_id = $1 AND applied_at IS NULL AND cancelled_at IS NULL", [biz.businessId]);
    await db.query("UPDATE pos_price_versions SET effective_at = now() - interval '1 minute' WHERE business_id = $1 AND status = 'SCHEDULED'", [biz.businessId]);
  };
  const role = () => new URL(testEnv().appUrl).username;

  beforeAll(async () => {
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    // Genel plan altıncı çalıştırmada değil baştan kullanılır; takılan sorgu dakikalarca beklenmez.
    const name = new URL(testEnv().ownerUrl).pathname.slice(1);
    await db.query(`ALTER ROLE "${role()}" IN DATABASE "${name}" SET plan_cache_mode = force_generic_plan`);
    await db.query(`ALTER ROLE "${role()}" IN DATABASE "${name}" SET statement_timeout = '${LIMIT}'`);
    app = await createTestApp();
    k = await deliveryKit(app, 'Büyük Market');
    biz = { businessId: k.businessId };
    second = (await k.api.post('/branches').send({ ...biz, name: 'İkinci' }).expect(201)).body.id;

    // Birer satırlık 6.000 küçük işletme: yalnız istatistik için, bağlı kayıtları yoktur.
    small.push(...Array.from({ length: 6_000 }, () => randomUUID()));
    const from = 'FROM unnest($1::uuid[]) a';
    await db.query('SET session_replication_role = replica');
    await db.query(`INSERT INTO pos_menu_items (id, account_id, business_id, name, product_key, price, updated_at) SELECT gen_random_uuid(), a, a, 'Ürün', 'u', 1, now() ${from}`, [small]);
    await db.query(`INSERT INTO pos_menu_item_prices (id, account_id, item_id, branch_id, price, updated_at) SELECT gen_random_uuid(), a, gen_random_uuid(), a, 1, now() ${from}`, [small]);
    await db.query(`INSERT INTO pos_menu_price_schedules (id, account_id, business_id, item_id, price, effective_from, applied_at) SELECT gen_random_uuid(), a, a, gen_random_uuid(), 1, now(), now() ${from}`, [small]);
    await db.query(`INSERT INTO pos_price_version_items (id, account_id, version_id, item_id, old_price, new_price) SELECT gen_random_uuid(), a, a, gen_random_uuid(), 1, 2 ${from}`, [small]);
    await db.query(`INSERT INTO pos_external_codes (id, account_id, kind, scope_id, external_id, item_id) SELECT gen_random_uuid(), a, 'ITEM', a, 'D-1', gen_random_uuid() ${from}`, [small]);
    await db.query('SET session_replication_role = DEFAULT');
    await db.query(`ANALYZE ${TABLES.join(', ')}`);

    await db.query(`INSERT INTO pos_menu_items (id, account_id, business_id, name, code, product_key, price, updated_at)
      SELECT gen_random_uuid(), $1, $2, 'Fiyat ' || n, 'P-' || n, 'p-' || n, 1000, now() FROM generate_series(1, $3::int) n`, [k.accountId, k.businessId, N]);
    ids = (await db.query<{ id: string }>("SELECT id FROM pos_menu_items WHERE business_id = $1 AND code LIKE 'P-%'", [k.businessId])).rows.map((r) => r.id);
  });

  afterAll(async () => {
    await db.query(`ALTER ROLE "${role()}" IN DATABASE "${new URL(testEnv().ownerUrl).pathname.slice(1)}" RESET ALL`);
    await app?.close();
    await db.query('SET session_replication_role = replica');
    for (const t of TABLES) await db.query(`DELETE FROM ${t} WHERE account_id = ANY($1::uuid[])`, [small]);
    await db.query('SET session_replication_role = DEFAULT');
    await db.query(`ANALYZE ${TABLES.join(', ')}`);
    await db.end();
  });

  it('PostgreSQL planı kendisi seçerken aynı bağlantıdaki sekizinci kilit de ilki kadar hızlıdır', async () => {
    await app.get(PrismaService).run({ accountId: k.accountId }, async (tx) => {
      await tx.$executeRaw`SET LOCAL plan_cache_mode = auto`;
      for (let i = 0; i < 8; i++) await lockItems(tx, k.accountId, ids);
    }, { timeoutMs: 60_000 });
  });

  it('fiyat dosyası hemen, ileri tarihte ve geri alınarak yazılır', async () => {
    expect((await upload('20').expect(200)).body.applied).toBe(N);
    expect(await priced(2_000)).toBe(N);
    const { batchId } = (await upload('30').expect(200)).body;
    expect((await k.api.post(`/pos/menu/price-batches/${batchId}/undo`).send({}).expect(200)).body.prices).toBe(N);
    expect(await priced(2_000)).toBe(N);

    expect((await upload('40', { effectiveFrom: tomorrow() }).expect(200)).body.applied).toBe(N);
    await due();
    await k.t.get('/pos/menu/terminal').expect(200);
    expect(await priced(4_000)).toBe(N);
    expect(await waiting()).toBe(0);
  });

  it('dış program ürünleri bağlar, varsayılan ve şube fiyatını yazar', async () => {
    for (const m of ['SALES', 'API_ACCESS']) await k.api.put('/modules/' + m).send({ enabled: true }).expect(200);
    const key = (await k.api.post('/api-access/keys').send({ name: 'Program', scope: 'READ_WRITE', dataGroups: ['CATALOG_WRITE'] }).expect(201)).body.key;
    const post = async (path: string, body: object) => (await request(app.getHttpServer()).post('/v1/catalog/' + path).set('Authorization', `Bearer ${key}`).send(body).expect(200)).body;
    const [byBiz, byBranch] = [`?businessId=${k.businessId}`, `?branchId=${second}`];
    const prices = (price: number) => ({ prices: ids.map((_, i) => ({ externalId: `D-${i}`, price })) });
    expect(await post('items' + byBiz, { items: ids.map((id, i) => ({ externalId: `D-${i}`, id, taxRate: 20 })) })).toMatchObject({ updated: N, failed: 0 });
    expect(await post('prices' + byBiz, prices(41))).toMatchObject({ updated: N });
    expect(await post('prices' + byBranch, prices(42))).toMatchObject({ updated: N });
    expect([await priced(4_100), await branchPriced(4_200)]).toEqual([N, N]);
  });

  it('sürüm zamanlanır, geri çekilir, yeniden zamanlanıp kasada geçer', async () => {
    await k.api.put('/pos/price-versions/setting').send({ ...biz, enabled: true }).expect(200);
    const id = (await k.api.post('/pos/price-versions').send(biz).expect(201)).body.id;
    await db.query(`INSERT INTO pos_price_version_items (id, account_id, version_id, item_id, branch_id, old_price, new_price)
      SELECT gen_random_uuid(), $1, $2, i, b, 0, CASE WHEN b IS NULL THEN 5000 ELSE 6000 END FROM unnest($3::uuid[]) i CROSS JOIN (VALUES (NULL::uuid), ($4::uuid)) v(b)`, [k.accountId, id, ids, second]);
    const at = tomorrow();
    await k.api.post(`/pos/price-versions/${id}/publish`).send({ at }).expect(200);
    expect(await waiting()).toBe(2 * N);
    await k.api.post(`/pos/price-versions/${id}/unschedule`).send({}).expect(200);
    expect(await waiting()).toBe(0);
    // Geri çekilen kayıtlar durur; aynı ana yeniden yazılan fiyatlar onlardan ayrıdır.
    await k.api.post(`/pos/price-versions/${id}/publish`).send({ at }).expect(200);
    await due();
    await k.t.get('/pos/menu/terminal').expect(200);
    expect([await priced(5_000), await branchPriced(6_000), await waiting()]).toEqual([N, N, 0]);
    const detail = (await k.api.get(`/pos/price-versions/${id}`).expect(200)).body;
    expect(detail.version).toMatchObject({ status: 'PUBLISHED', itemCount: 2 * N });
    expect(detail.items.every((l: { schedule: string }) => l.schedule === 'APPLIED')).toBe(true);
  });
});
