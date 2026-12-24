/**
 * Gerçek hacimde rapor sorguları. Prisma'nın iç içe yüklemesi (hesap, fiş)
 * çiftlerini tek tek listeler; birkaç bin fişte PostgreSQL "stack depth
 * limit exceeded" ile düşüyordu (prim sonuçları ekranı, demo verisi).
 * Burada 9.000 fiş ve 18.000 kalemle uçların çalıştığı denenir.
 *
 * Tablo istatistiği bilerek eski bırakılır: satışlarını yeni aktaran işletme
 * istatistikte yoktur. O durumda prim sonuçları 49 saniye sürüp 503 veriyordu.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv } from './helpers';

const DAY = 86_400_000;
const monday = (() => {
  const d = new Date(Date.now() - 14 * DAY);
  d.setUTCHours(0, 0, 0, 0);
  return new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * DAY);
})();
const day = (n: number) => new Date(monday.getTime() + n * DAY).toISOString().slice(0, 10);

describe('büyük hacim', () => {
  let app: INestApplication;
  let A: SignedUp;
  const SALES = 9_000;
  let owner: Client | undefined;
  const autoAnalyze = async (db: Client, on: boolean) => {
    for (const t of ['sales', 'sale_items', 'sale_payments']) await db.query(`ALTER TABLE ${t} ${on ? 'RESET (autovacuum_enabled)' : 'SET (autovacuum_enabled = false)'}`);
  };

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Hacimli Kafe');
    const api = as(app, A.token, A.accountId);
    await api.put('/modules/SALES').send({ enabled: true }).expect(200);
    await api.put('/modules/BONUS').send({ enabled: true }).expect(200);
    const keyOf = async (k: SignedUp) => {
      const src = await as(app, k.token, k.accountId).post('/sales-sources').send({ businessId: k.businessId, name: 'Kasa', kind: 'API' }).expect(201);
      return (await as(app, k.token, k.accountId).post(`/sales-sources/${src.body.id}/keys`).send({ branchId: k.branchId, name: 'Kasa 1' }).expect(201)).body.key as string;
    };
    const send = (key: string, sales: object[]) => request(app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${key}`).send({ sales }).expect(200);

    // İstatistik yalnız başka işletmelerin satışlarını bilir.
    for (let n = 0; n < 3; n++) {
      const other = await signup(app, `Öteki Kafe ${n}`);
      await as(app, other.token, other.accountId).put('/modules/SALES').send({ enabled: true }).expect(200);
      await send(await keyOf(other), Array.from({ length: 400 }, (_, i) => ({
        externalId: `o${i}`, soldAt: new Date(monday.getTime() + (i % 7) * DAY + 8 * 3_600_000).toISOString(), total: 200,
        items: [{ name: 'Latte', quantity: 1, unitPrice: 100 }, { name: 'Tost', quantity: 1, unitPrice: 100 }],
      })));
    }
    owner = new Client({ connectionString: testEnv().ownerUrl });
    await owner.connect();
    await autoAnalyze(owner, false);
    await owner.query('ANALYZE sales, sale_items, sale_payments');

    const key = await keyOf(A);
    const batch = 500;
    for (let b = 0; b < SALES / batch; b++) {
      const sales = Array.from({ length: batch }, (_, i) => {
        const n = b * batch + i;
        // Haftaya yayılır: 7 gün × 08:00–22:00 arası.
        const soldAt = new Date(monday.getTime() + (n % 7) * DAY + (5 + (n % 14)) * 3_600_000 + (n % 60) * 60_000).toISOString();
        return {
          externalId: `h${n}`,
          soldAt,
          total: 25_000,
          items: [
            { name: 'Latte', quantity: 2, unitPrice: 9_000 },
            { name: 'Tost', quantity: 1, unitPrice: 7_000 },
          ],
        };
      });
      await send(key, sales);
    }
  }, 600_000);
  afterAll(async () => {
    // Kurulum yarıda kalsa da ortak veritabanının ayarı geri alınır, bağlantılar kapanır.
    try {
      if (owner) await autoAnalyze(owner, true);
    } finally {
      await owner?.end();
      await app?.close();
    }
  });

  it('prim sonuçları binlerce fiş ve kalemle hesaplanır', async () => {
    const api = as(app, A.token, A.accountId);
    const plan = await api
      .post('/bonus/plans')
      .send({
        businessId: A.businessId,
        branchId: A.branchId,
        name: 'Latte puanı',
        kind: 'POINTS',
        period: 'WEEKLY',
        attribution: 'BRANCH',
        productPoints: [{ match: ['latte'], points: 1 }],
        rewards: [{ points: 100, label: 'Kahve' }],
      })
      .expect(201);
    const res = await api.get(`/bonus/plans/${plan.body.id}/results?day=${day(2)}`).expect(200);
    const total = res.body.members.reduce((t: number, m: any) => t + (m.salesPoints ?? 0), 0) + (res.body.unattributed ?? 0);
    // Her fişte 2 latte = 2 puan.
    expect(Math.round(total)).toBe(SALES * 2);

    const target = await api
      .post('/bonus/plans')
      .send({ businessId: A.businessId, branchId: A.branchId, name: 'Adet', kind: 'TARGET', period: 'WEEKLY', metric: 'QUANTITY', productMatch: ['tost'], attribution: 'BRANCH', tiers: [{ min: 1, rate: 1 }] })
      .expect(201);
    await api.get(`/bonus/plans/${target.body.id}/results?day=${day(2)}`).expect(200);
  }, 120_000);

  it('satış özetleri ve fiş listesi aynı hacimde çalışır', async () => {
    const api = as(app, A.token, A.accountId);
    const summary = await api.get(`/sales/summary?from=${day(0)}&to=${day(6)}`).expect(200);
    expect(JSON.stringify(summary.body)).toMatch(/\d{4,}/);
    const list = await api.get(`/sales?from=${day(0)}&to=${day(6)}&limit=50`);
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(SALES);
    expect(list.body.sums.total).toBe(25_000 * 100 * SALES); // Entegrasyon TL alır, rapor kuruş döner.
    expect(list.body.rows).toHaveLength(50);
    expect(list.body.rows.map((r: { itemCount: number }) => r.itemCount)).toEqual(Array(50).fill(2));
    await api.get(`/reports/labor-cost?from=${day(0)}&to=${day(6)}`).then((r) => expect(r.status).toBeLessThan(500));
  }, 120_000);
});
