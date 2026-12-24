/**
 * Farklı para birimleri toplanmaz ama ayrı ayrı gösterilebilir: satış özeti
 * istenirse birim başına ayrı toplam döner, veri API'si satışın kendi birimini
 * yazar. Eski istemcinin gördüğü 409 değişmez.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, setBusinessModel, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

jest.setTimeout(240_000);

const DAY = '2024-03-03';
const PREV = '2024-03-02';
const RANGE = { from: DAY, to: DAY };

describe('para birimi başına ayrı toplam', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let O: SignedUp;
  let euro: { businessId: string; branchId: string };
  const api = (s: SignedUp, token = s.token) => as(app, token, s.accountId);
  const http = () => request(app.getHttpServer());

  async function push(s: SignedUp, branch: { businessId: string; branchId: string }, sales: object[]) {
    const src = await api(s).post('/sales-sources').send({ businessId: branch.businessId, name: 'Kasa', kind: 'API' }).expect(201);
    const key = (await api(s).post(`/sales-sources/${src.body.id}/keys`).send({ branchId: branch.branchId, name: 'K' }).expect(201)).body.key;
    await http().post('/integrations/sales').set('Authorization', `Bearer ${key}`).send({ sales }).expect(200);
  }
  const sale = (externalId: string, day: string, total: number, name: string) => ({
    externalId, soldAt: `${day}T12:00:00+03:00`, total, items: [{ name, quantity: 1, unitPrice: total, total }], payments: [{ method: 'CASH', amount: total }],
  });
  const v1Key = async (s: SignedUp, body: object = {}) => (await api(s).post('/api-access/keys').send({ name: 'Rapor', scope: 'READ', ...body }).expect(201)).body.key as string;
  const v1 = async (key: string, q: object = RANGE) => (await http().get('/v1/sales/summary').set('Authorization', `Bearer ${key}`).query(q).expect(200)).body;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'İki Ülke');
    O = await signup(app, 'Yalnız Lira');
    for (const s of [A, O]) {
      await setBusinessModel(s.accountId, 'FRANCHISE');
      for (const m of ['SALES', 'API_ACCESS']) await api(s).put(`/modules/${m}`).send({ enabled: true });
    }
    const b = await api(A).post('/businesses').send({ name: 'Atina', currency: 'EUR' }).expect(201);
    const branchId = (await api(A).post('/branches').send({ businessId: b.body.id, name: 'Atina Merkez' }).expect(201)).body.id;
    euro = { businessId: b.body.id, branchId };
    await push(A, A as { businessId: string; branchId: string }, [sale('t0', PREV, 100, 'Çay'), sale('t1', DAY, 200, 'Çay'), sale('t2', DAY, 100, 'Çay')]);
    await push(A, euro, [sale('e0', PREV, 10, 'Kahve'), sale('e1', DAY, 40, 'Kahve')]);
    await push(O, O as { businessId: string; branchId: string }, [sale('o1', DAY, 50, 'Çay')]);
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  describe('satış özeti', () => {
    const get = (q: object, s = A) => api(s).get('/sales/summary').query({ ...RANGE, ...q });

    it('istenmedikçe karışık kapsam 409 döner', async () => {
      expect((await get({}).expect(409)).body).toMatchObject({ code: 'MIXED_CURRENCY', currencies: ['EUR', 'TRY'] });
      expect((await get({ byCurrency: '0' }).expect(400)).body.statusCode).toBe(400);
    });

    it('istenince her birim kendi toplamı, şubesi, ürünü ve karşılaştırmasıyla gelir', async () => {
      const body = (await get({ byCurrency: '1', compare: 'previous' }).expect(200)).body;
      expect(body).toMatchObject({ period: RANGE, currency: null, currencies: ['EUR', 'TRY'] });
      expect(body.totals).toBeUndefined();
      const [eur, tl] = body.byCurrency;
      expect(eur).toMatchObject({ currency: 'EUR', totals: { net: 4000, receipts: 1 }, compare: { totals: { net: 1000 }, change: { net: 300 } } });
      expect(tl).toMatchObject({ currency: 'TRY', totals: { net: 30000, receipts: 2, avgBasket: 15000 }, compare: { totals: { net: 10000 } } });
      expect(eur.branches.map((b: { branchId: string }) => b.branchId)).toEqual([euro.branchId]);
      expect(tl.branches.map((b: { branchId: string }) => b.branchId)).toEqual([A.branchId]);
      expect(eur.businesses).toEqual([expect.objectContaining({ businessId: euro.businessId, net: 4000 })]);
      expect(eur.products.map((p: { name: string }) => p.name)).toEqual(['Kahve']);
      expect(tl.payments).toEqual([expect.objectContaining({ method: 'CASH', amount: 30000, share: 100 })]);
      expect(tl.days).toEqual([{ day: DAY, net: 30000, receipts: 2 }]);
    });

    it('her birimin gövdesi, o işletme tek başına istendiğindeki özetle aynıdır', async () => {
      const body = (await get({ byCurrency: '1' }).expect(200)).body;
      const alone = (await get({ businessId: euro.businessId }).expect(200)).body;
      const { period, currency, currencies, ...rest } = alone;
      expect({ period, currency, currencies }).toMatchObject({ currency: 'EUR', currencies: ['EUR'] });
      expect(body.byCurrency[0]).toEqual({ currency: 'EUR', ...rest });
    });

    it('ayarı sonradan değişen şube iki birimde de görünür, tutarlar karışmaz', async () => {
      await db.query("UPDATE sales SET currency = 'EUR' WHERE account_id = $1 AND external_id = 't2'", [A.accountId]);
      try {
        const [eur, tl] = (await get({ byCurrency: '1', businessId: A.businessId }).expect(200)).body.byCurrency;
        expect([eur.totals.net, tl.totals.net]).toEqual([10000, 20000]);
        expect([eur.branches[0].branchId, tl.branches[0].branchId]).toEqual([A.branchId, A.branchId]);
      } finally {
        await db.query("UPDATE sales SET currency = 'TRY' WHERE account_id = $1 AND external_id = 't2'", [A.accountId]);
      }
    });

    it('tek birimli ve satışsız kapsamda bugünkü gövdeye yalnız ayrı toplam eklenir', async () => {
      const plain = (await get({}, O).expect(200)).body;
      const { byCurrency, ...rest } = (await get({ byCurrency: '1' }, O).expect(200)).body;
      expect(rest).toEqual(plain);
      expect(byCurrency).toEqual([expect.objectContaining({ currency: 'TRY', totals: plain.totals })]);
      const empty = (await get({ byCurrency: '1', from: '2024-01-01', to: '2024-01-01' }).expect(200)).body;
      expect(empty).toMatchObject({ currency: null, currencies: [], byCurrency: [], totals: { net: 0 } });
    });

    it('yetki: yalnız kendi şubesinin birimini görür, başka hesabın şubesi yoktur', async () => {
      const role = (await api(A).get('/roles').expect(200)).body.find((r: { name: string }) => r.name === 'Şube Müdürü').id;
      const inv = await api(A).post('/invitations').send({ email: uniqueEmail('birim'), roleId: role, units: [{ branchId: euro.branchId }] }).expect(201);
      const m = (await http().post('/invitations/accept').send({ token: inv.body.token, fullName: 'Atina', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200)).body;
      const q = { ...RANGE, byCurrency: '1' };
      const mine = (await api(A, m.accessToken).get('/sales/summary').query(q).expect(200)).body;
      expect(mine.byCurrency.map((x: { currency: string }) => x.currency)).toEqual(['EUR']);
      await api(A, m.accessToken).get('/sales/summary').query({ ...q, businessId: A.businessId }).expect(403);
      await api(A).get('/sales/summary').query({ ...q, businessId: O.businessId }).expect(404);
    });
  });

  describe("veri API'si özeti", () => {
    it('lira hesabında birim TRY kalır', async () => {
      const body = await v1(await v1Key(O));
      expect(body).toMatchObject({ currency: 'TRY', currencies: ['TRY'], items: [{ currency: 'TRY', grossTotal: 50 }] });
    });

    it('avro işletmenin özeti EUR yazar, satışsız dönemde de', async () => {
      const key = await v1Key(A, { branchIds: [euro.branchId] });
      expect(await v1(key)).toMatchObject({ currency: 'EUR', items: [{ branchId: euro.branchId, currency: 'EUR', grossTotal: 40 }] });
      expect(await v1(key, { from: '2024-01-01', to: '2024-01-02' })).toMatchObject({ currency: 'EUR', items: [] });
    });

    it('karışık hesapta her satır kendi biriminde, üst birim boştur', async () => {
      const key = await v1Key(A);
      const body = await v1(key);
      expect(body).toMatchObject({ currency: null, currencies: ['EUR', 'TRY'] });
      const of = (branchId: string) => body.items.filter((x: { branchId: string }) => x.branchId === branchId).map((x: { currency: string; grossTotal: number }) => [x.currency, x.grossTotal]);
      expect(of(euro.branchId)).toEqual([['EUR', 40]]);
      expect(of(A.branchId!)).toEqual([['TRY', 300]]);
      // Aynı şube ve günde birim değişmişse satırlar birleşmez.
      await db.query("UPDATE sales SET currency = 'EUR' WHERE account_id = $1 AND external_id = 't2'", [A.accountId]);
      expect((await v1(key, { ...RANGE, branchId: A.branchId })).items.map((x: { currency: string; grossTotal: number }) => [x.currency, x.grossTotal])).toEqual([['EUR', 100], ['TRY', 200]]);
      await db.query("UPDATE sales SET currency = 'TRY' WHERE account_id = $1 AND external_id = 't2'", [A.accountId]);
    });
  });
});
