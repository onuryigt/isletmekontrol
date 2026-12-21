/**
 * İşletme ayarı "Cari ödemeler ve ikramlar ortalamaya katılmasın": anasayfadaki
 * ortalama sepet cari hesaba yazılan ve tamamı ikram (sıfır tutarlı) adisyonlar
 * olmadan hesaplanır; ciro ve adisyon sayısı değişmez. Ayar yalnız işletme
 * katmanındadır ve başka işletmeyi etkilemez.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv } from './helpers';

const DAY = 86_400_000;
const TZ = 'Europe/Istanbul';
const istDay = (back: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - back * DAY));
const ist = (day: string, hm: string) => new Date(`${day}T${hm}:00+03:00`).toISOString();

describe('ortalama sepetten cari ve ikram adisyonlarını hariç tutma', () => {
  let app: INestApplication;
  let A: SignedUp;
  const api = () => as(app, A.token, A.accountId);
  const D = istDay(1);

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Ortalama Kafe');
    await api().put('/modules/POS').send({ enabled: true }).expect(200);
    const src = await api().post('/sales-sources').send({ businessId: A.businessId, name: 'Kasa', kind: 'API' }).expect(201);
    const key = await api().post(`/sales-sources/${src.body.id}/keys`).send({ branchId: A.branchId, name: 'Kasa 1' }).expect(201);
    const sale = (id: string, hm: string, total: number) => ({ externalId: id, soldAt: ist(D, hm), total, payments: total ? [{ method: 'CASH', amount: total }] : [] });
    await request(app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${key.body.key}`)
      .send({ sales: [sale('N1', '12:00', 300), sale('N2', '13:00', 100), sale('C1', '14:00', 800), sale('T1', '15:00', 0)] })
      .expect(200);
    // Cari hesaba yazılan satış yalnız satış ekranından gelir; testte ödemeyi doğrudan cariye çeviriyoruz.
    const db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    try {
      const r = await db.query(
        `UPDATE sale_payments p SET method = 'ACCOUNT' FROM sales s WHERE p.sale_id = s.id AND s.account_id = $1 AND s.external_id = 'C1'`,
        [A.accountId],
      );
      expect(r.rowCount).toBe(1);
    } finally {
      await db.end();
    }
  });
  afterAll(async () => {
    await app.close();
  });

  it('kapalıyken bütün adisyonlar, açıkken yalnız sıradan adisyonlar ortalamaya girer', async () => {
    const before = (await api().get(`/overview/daily?day=${D}`).expect(200)).body.sales.total.day;
    expect(before).toMatchObject({ gross: 120_000, receipts: 4, avgBasket: 30_000 });

    await api().put('/pos/settings').send({ businessId: A.businessId, settings: { averageExcludesAccountAndTreat: true } }).expect(200);
    const after = (await api().get(`/overview/daily?day=${D}`).expect(200)).body.sales.total.day;
    // Ciro ve adisyon sayısı aynı; ortalama yalnız N1 ve N2'den: (300 + 100) / 2.
    expect(after).toMatchObject({ gross: 120_000, receipts: 4, avgBasket: 20_000 });
    expect(Object.keys(after).sort()).toEqual(Object.keys(before).sort());

    await api().put('/pos/settings').send({ businessId: A.businessId, settings: {} }).expect(200);
    expect((await api().get(`/overview/daily?day=${D}`).expect(200)).body.sales.total.day.avgBasket).toBe(30_000);
  });
});
