/**
 * Eşleme satırları (`pos_mappings`) üzerinde kilitlenme (40P01): aynı kaynağa yazan iki işlem
 * eşlemeleri birden çok adımda kilitler (adisyon eşlemesi, keşif, elle düzeltme). Ortak kural:
 * kaynağın eşlemelerine dokunan işlem önce kaynağın eşleme kilidini alır.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { PrismaService } from '../src/db/prisma.service';
import { ensurePosSource, seedMappings } from '../src/pos/sales-bridge';
import type { NormalizedSale } from '../src/sales/normalized';
import { upsert } from '../src/sales/sales-writer';
import { as, createTestApp, signup, SignedUp, testEnv } from './helpers';
import { raceKit } from './yaris-kit';

jest.setTimeout(120_000);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('eşleme satırlarının kilit sırası', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let db: Client;
  let holder: Client;
  let A: SignedUp;
  let sourceId: string;
  const ctx = () => ({ accountId: A.accountId, branchId: A.branchId });
  const products = (...names: string[]) => ({ products: names.map((n) => ({ productKey: `c:${n}`, label: n, productCategoryId: null })), payments: [], staff: [] });
  const sale = (externalId: string, product: string): NormalizedSale => ({
    externalId, branchId: A.branchId, soldAt: new Date(), type: 'SALE', status: 'COMPLETED', total: 1000, discountTotal: 0, taxTotal: 0,
    items: [{ name: product, category: 'İçecek', quantity: 1, unitPrice: 1000, total: 1000, productKey: `c:${product}`, taxLabel: '%10', taxRateBp: 1000 }],
    payments: [{ method: 'CASH', label: 'Nakit', amount: 1000 }],
  } as unknown as NormalizedSale);
  const target = () => ({ accountId: A.accountId, businessId: A.businessId, sourceId, currency: 'TRY' });

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    db = new Client({ connectionString: testEnv().ownerUrl });
    holder = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    await holder.connect();
    A = await signup(app, 'Eşleme Kilidi');
    await as(app, A.token, A.accountId).put('/modules/POS_HUB').send({ enabled: true }).expect(200);
    sourceId = await prisma.run(ctx(), (tx) => ensurePosSource(tx, A.accountId, A.businessId, A.branchId));
  });
  afterAll(async () => {
    await holder?.end();
    await db?.end();
    await app?.close();
  });

  it('iki adisyonu birlikte yazan işlemler (taşıma, bölme) aynı ürünleri ters sırayla kilitlese de ikisi de yazılır', async () => {
    const work = (first: string, second: string) =>
      prisma.run(ctx(), async (tx) => {
        await seedMappings(tx, A.accountId, sourceId, products(first));
        await sleep(300);
        await seedMappings(tx, A.accountId, sourceId, products(second));
      });
    const done = await Promise.allSettled([work('çay', 'kahve'), work('kahve', 'çay')]);
    expect(done.map((d) => (d.status === 'rejected' ? (d.reason as Error).message : 'yazıldı'))).toEqual(['yazıldı', 'yazıldı']);
  });

  it('adisyon eşlemesinde olmayan değeri keşifte ekleyen satışlar birbirini kilitlemez', async () => {
    // İlk satış "ayran"ı, ikincisi "limonata"yı eşler; satırlarında öbürünün ürünü de vardır.
    const both = (id: string): NormalizedSale => { const a = sale(id, 'ayran'); return { ...a, total: 2000, items: [...a.items, ...sale(id, 'limonata').items] }; };
    const work = (seed: string) =>
      prisma.run(ctx(), async (tx) => {
        await seedMappings(tx, A.accountId, sourceId, products(seed));
        await sleep(300);
        await upsert(tx, target(), [both(randomUUID())]);
      });
    const done = await Promise.allSettled([work('ayran'), work('limonata')]);
    expect(done.map((d) => (d.status === 'rejected' ? (d.reason as Error).message : 'yazıldı'))).toEqual(['yazıldı', 'yazıldı']);
  });

  it('eşlemeyi elle düzelten kişi ile aynı fişi yeniden gönderen kasa birbirini kilitlemez', async () => {
    const id = randomUUID();
    await prisma.run(ctx(), (tx) => upsert(tx, target(), [sale(id, 'simit')]));
    const m = (await db.query(`SELECT id FROM pos_mappings WHERE source_id = $1 AND kind = 'PRODUCT' AND external_key = 'c:simit'`, [sourceId])).rows[0];
    const { race, row } = raceKit(() => db, () => holder);
    const again = () => prisma.run(ctx(), (tx) => upsert(tx, target(), [sale(id, 'simit')])).then(() => ({ status: 200, body: {} }), (e: Error) => ({ status: 500, body: { message: e.message } }));
    const res = await race(row('pos_mappings', m.id),
      () => as(app, A.token, A.accountId).patch(`/pos-hub/sources/${sourceId}/mappings/${m.id}`).send({ ignored: true }),
      again as never);
    expect(res.map((r) => [r.status, r.body.message])).toEqual([[200, undefined], [200, undefined]]);
  });
});
