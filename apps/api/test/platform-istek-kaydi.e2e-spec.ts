/** Yemek platformu istek kaydı: ne zaman, hangi sipariş, neden olmadı (docs/sozlesme/platform-istek-kaydi.md). */
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { ApiAccessScheduler } from '../src/api-access/api-access.scheduler';
import { PrismaService } from '../src/db/prisma.service';
import { createTestApp, setBusinessModel, testEnv } from './helpers';
import { type DeliveryKit, deliveryKit } from './pos-delivery-kit';

jest.setTimeout(180_000);

describe('yemek platformu istek kaydı', () => {
  let app: INestApplication;
  let db: Client;
  let A: DeliveryKit, B: DeliveryKit;
  let second: string;
  const old = process.env.POS_DELIVERY_DEMO;
  const requests = async (query = '', by: any = A.api, status = 200) => {
    await app.get(PrismaService).settleBackground();
    return (await by.get('/pos/delivery-platforms/requests' + query).expect(status)).body;
  };
  const pull = (externalId: string, extra: object = {}, status = 201) =>
    A.post('/pull', A.order({ platform: 'GETIR', externalId, paymentChannel: 'ONLINE', ...extra }), status);

  beforeAll(async () => {
    process.env.POS_DELIVERY_DEMO = '1';
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    [A, B] = [await deliveryKit(app, 'Kayıtlı Pide'), await deliveryKit(app, 'Yandaki Pide')];
    await setBusinessModel(A.accountId, 'MULTI_BRANCH');
    second = (await A.api.post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
  });
  afterAll(async () => {
    if (old === undefined) delete process.env.POS_DELIVERY_DEMO; else process.env.POS_DELIVERY_DEMO = old;
    await db?.end();
    await app?.close();
  });

  it('sınama, gelen sipariş ve onay sipariş numarasıyla yazılır; geri alınan işlemin denemesi de kalır', async () => {
    expect((await A.api.get('/pos/delivery-platforms').expect(200)).body.requestLog).toBe(true);
    // Sınama başarısız: ayar kaydedilmez ama deneme görünür.
    await A.platform({ key: 'hata' }).then(() => { throw new Error('kaydedilmemeliydi'); }, () => undefined);
    expect((await requests()).items).toMatchObject([{ branchId: A.branchId, platform: 'GETIR', kind: 'TEST', ok: false, code: 'TEST_FAILED', reason: 'Bağlantı sınaması başarısız.', orders: [] }]);
    await A.platform();
    const order = (await pull('G-77')).body;
    await A.act(order.id ?? order.orderId, 'approve', { minutes: 20 });
    const r = await requests();
    expect(r.items.map((i: any) => [i.kind, i.ok, i.orders])).toEqual([['ACCEPT', true, ['G-77']], ['ORDERS', true, ['G-77']], ['TEST', true, []], ['TEST', false, []]]);
    expect(r).toMatchObject({ total: 4, errors: 1, page: 1 });
    expect(r.items[0]).toMatchObject({ branchName: expect.any(String), kindLabel: 'Sipariş onayı', code: null, reason: null, repeats: 1, durationMs: expect.any(Number) });
    expect(JSON.stringify(r)).not.toMatch(/deneme-anahtar|secret|Deneme müşteri/);
  });

  it('aynı hata tek satırda sayılır, nedeni istek dilinde gelir', async () => {
    for (let n = 0; n < 3; n++) await pull('G-78', { productCode: 'bilinmeyen' }, 400);
    const [row, before] = (await requests('?platform=GETIR&kind=ORDERS')).items;
    expect(row).toMatchObject({ ok: false, code: 'REFUSED', reason: 'Platform ürününü katalogla eşleyin.', repeats: 3 });
    expect(new Date(row.lastAt).getTime()).toBeGreaterThanOrEqual(new Date(row.firstAt).getTime());
    expect(before).toMatchObject({ ok: true, orders: ['G-77'] });
    await app.get(PrismaService).settleBackground();
    const en = (await A.api.get('/pos/delivery-platforms/requests?kind=TEST&result=error').set('Accept-Language', 'en').expect(200)).body.items[0];
    expect(en).toMatchObject({ reason: 'Connection test failed.', kindLabel: 'Connection test' });
  });

  it('gün, platform, tür, sonuç ve sipariş numarasıyla süzülür; sayfalanır', async () => {
    const rows = [['TRENDYOL', 'ORDERS', true, null, ['T-1', 'T-2'], '2027-03-05 21:30'], ['TRENDYOL', 'STATUS', false, 'HTTP_503', ['T-1'], '2027-03-06 09:00'], ['MIGROS', 'ORDERS', false, 'TIMEOUT', [], '2027-03-06 10:00']];
    for (const [platform, kind, ok, code, refs, at] of rows) await db.query(
      `INSERT INTO pos_channel_requests (account_id, branch_id, platform, kind, ok, code, order_refs, duration_ms, created_at, last_at) VALUES ($1,$2,$3,$4,$5,$6,$7,12,$8,$8)`,
      [A.accountId, second, platform, kind, ok, code, refs, at]);
    const MART = '?from=2027-03-06&to=2027-03-06';
    // 5 Mart 21.30 UTC, İstanbul'da 6 Mart 00.30'dur.
    expect((await requests(MART)).items.map((i: any) => [i.platform, i.kind])).toEqual([['MIGROS', 'ORDERS'], ['TRENDYOL', 'STATUS'], ['TRENDYOL', 'ORDERS']]);
    expect((await requests(`${MART}&order=T-1`)).items.map((i: any) => i.kind)).toEqual(['STATUS', 'ORDERS']);
    expect((await requests(`${MART}&result=error&platform=TRENDYOL`)).items).toMatchObject([{ reason: 'Platform isteği 503 koduyla geri çevirdi.' }]);
    expect(await requests(`${MART}&pageSize=2&page=2`)).toMatchObject({ total: 3, errors: 2, page: 2, items: [{ platform: 'TRENDYOL', kind: 'ORDERS' }] });
    expect((await requests(`${MART}&branchId=${A.branchId}`)).total).toBe(0);
    for (const q of ['?from=2027-02-31', '?platform=YOK', '?kind=YOK', '?result=belki', '?branchId=x', '?pageSize=500']) await requests(q, A.api, 400);
  });

  it('yetkili yalnız kendi şubesini, hesap yalnız kendi kaydını görür', async () => {
    const manager = await A.kit.invite('Şube Müdürü', [{ branchId: second }], 'Kadıköy Müdürü');
    const mine = A.kit.api(manager);
    expect(new Set((await requests('?from=2027-03-01&to=2027-03-31', mine)).items.map((i: any) => i.branchId))).toEqual(new Set([second]));
    expect((await requests('', mine)).items.every((i: any) => i.branchId === second)).toBe(true);
    await requests('?branchId=' + A.branchId, mine, 404);
    expect((await requests('?from=2027-03-01&to=2027-03-31', B.api)).total).toBe(0);
  });

  it('boş sorgu yazılmaz, hata sonrası ilk düzelme yazılır; eski kayıt 30 gün sonra silinir', async () => {
    const log = A.drivers.record!;
    const s = { accountId: A.accountId, branchId: second };
    const poll = (ok: boolean, code: string | null = null) => log(s, 'YEMEKSEPETI', { kind: 'ORDERS', ok, code, message: null, orders: [], durationMs: 5 });
    poll(true); poll(true); poll(false, 'TIMEOUT'); poll(false, 'TIMEOUT'); poll(true); poll(true);
    expect((await requests('?platform=YEMEKSEPETI')).items.map((i: any) => [i.ok, i.code, i.repeats])).toEqual([[true, null, 1], [false, 'TIMEOUT', 2]]);
    await db.query(`UPDATE pos_channel_requests SET created_at = now() - interval '31 days', last_at = now() - interval '31 days' WHERE branch_id = $1 AND NOT ok`, [second]);
    expect(await app.get(ApiAccessScheduler).pruneChannelRequests()).toBeGreaterThanOrEqual(1);
    expect((await db.query(`SELECT ok FROM pos_channel_requests WHERE branch_id = $1 AND platform = 'YEMEKSEPETI'`, [second])).rows).toEqual([{ ok: true }]);
  });
});
