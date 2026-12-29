/**
 * Ödenecek tutarlar iki para birimini toplamaz: ciro primi, bayi faturasının
 * telif bedeli ve ciroya göre bölünen ortak gider. İşletmenin birimi ay
 * ortasında değiştiyse yalnız bugünkü birimin satışı sayılır, kalanı bildirilir.
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';

import { eskiBirimDegisimi } from './birim-kit';
import { as, createTestApp, signup, SignedUp } from './helpers';

jest.setTimeout(120_000);
const DAY = 86_400_000;
const day = (n: number) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10);

describe('ödenecek tutarlarda para birimi', () => {
  let app: INestApplication;
  let A: SignedUp;
  let second: string;
  let me: string;
  let no = 0;
  const api = () => as(app, A.token, A.accountId);
  const setCurrency = (currency: string, id = A.businessId) => eskiBirimDegisimi(id, currency);

  async function keyFor(branchId: string, businessId = A.businessId) {
    const src = (await api().post('/sales-sources').send({ businessId, name: `Kasa ${++no}`, kind: 'API' }).expect(201)).body.id;
    return (await api().post(`/sales-sources/${src}/keys`).send({ branchId, name: 'Kasa' }).expect(201)).body.key as string;
  }
  const push = (key: string, soldAt: string, total: number) =>
    request(app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${key}`)
      .send({ sales: [{ externalId: `k${++no}`, soldAt, total, items: [{ name: 'Latte', quantity: 1, unitPrice: total }], payments: [{ method: 'Nakit', amount: total }] }] }).expect(200);

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Karışık Prim');
    await api().put('/modules/BONUS').send({ enabled: true }).expect(200);
    await api().put('/modules/FINANCE').send({ enabled: true }).expect(200);
    second = (await api().post('/branches').send({ businessId: A.businessId, name: 'İkinci' }).expect(201)).body.id;
    me = (await api().get('/members').expect(200)).body[0].id;
    const key = await keyFor(A.branchId);
    const other = await keyFor(second);
    // 123,45 TL, sonra birim avroya döner ve 77,77 EUR.
    await push(key, `${day(-3)}T09:00:00Z`, 123.45);
    await push(key, '2027-01-05T09:00:00Z', 1_000);
    await setCurrency('EUR');
    await push(key, `${day(-2)}T09:00:00Z`, 77.77);
    await push(key, '2027-01-20T09:00:00Z', 400);
    await push(other, '2027-01-20T09:00:00Z', 400);
  });
  afterAll(async () => app?.close());

  const plan = async (body: object) => (await api().post('/bonus/plans').send({
    businessId: A.businessId, branchId: A.branchId, kind: 'TARGET', attribution: 'BRANCH', period: 'CUSTOM', startsOn: day(-10), endsOn: day(5), targetScope: 'ALL', memberIds: [me], ...body,
  }).expect(201)).body.id as string;

  it('ciro primi yalnız işletmenin biriminden hesaplanır; sayılmayan birim söylenir', async () => {
    const id = await plan({ name: 'Ciro', metric: 'REVENUE', tiers: [{ min: 0, rate: 10 }] });
    const res = (await api().get(`/bonus/plans/${id}/results`).expect(200)).body;
    expect(res).toMatchObject({ currency: 'EUR', otherCurrencies: ['TRY'], plan: { currency: 'EUR', metricLabel: 'Ciro (EUR)' } });
    expect(res.members[0]).toMatchObject({ value: 77.77, countedValue: 77.77, amount: 7.78 });
    const [listed] = (await api().get('/bonus/plans').expect(200)).body;
    expect(listed).toMatchObject({ currency: 'EUR', current: { otherCurrencies: ['TRY'] } });
  });

  it('fiş sayısı hedefinde para birimi önemsizdir, bütün fişler sayılır', async () => {
    const id = await plan({ name: 'Fiş', metric: 'RECEIPTS', tiers: [{ min: 0, rate: 1 }] });
    const res = (await api().get(`/bonus/plans/${id}/results`).expect(200)).body;
    expect(res.otherCurrencies).toEqual([]);
    expect(res.members[0].value).toBe(2);
  });

  it('bayi faturasının telif bedeli başka birimin cirosundan hesaplanmaz', async () => {
    await api().post('/franchise-office/fees').send({ branchId: A.branchId, kind: 'ROYALTY', name: 'Royalty', basis: 'PERCENT_NET', percent: 10, validFrom: '2026-12-01' }).expect(201);
    const preview = (await api().get('/franchise-office/bills/preview').query({ branchId: A.branchId, month: '2027-01' }).expect(200)).body;
    expect(preview).toMatchObject({ currency: 'EUR', otherCurrencies: ['TRY'], netRevenue: 40_000, total: 4_000 });
    await api().post('/franchise-office/bills/generate').send({ month: '2027-01' }).expect(200);
    const [bill] = (await api().get('/franchise-office/bills').query({ month: '2027-01' }).expect(200)).body;
    // Kesmeden önce taslakta görünür.
    expect(bill).toMatchObject({ status: 'DRAFT', currency: 'EUR', otherCurrencies: ['TRY'], netRevenue: 40_000, total: 4_000 });
    expect((await api().get(`/franchise-office/bills/${bill.id}`).expect(200)).body).toMatchObject({ currency: 'EUR', otherCurrencies: ['TRY'] });
  });

  it('ortak gider ciroya göre ancak tek birimde bölünür', async () => {
    const preview = (from: string, branchIds = [A.branchId, second]) => api().post('/franchise-office/shared-costs/preview').send({ branchIds, amount: 10_000, method: 'REVENUE', revenueFrom: from, revenueTo: '2027-01-31' });
    expect((await preview('2027-01-10').expect(200)).body.rows.map((r: any) => r.amount)).toEqual([5_000, 5_000]);
    expect((await preview('2027-01-01').expect(409)).body).toMatchObject({ code: 'MIXED_CURRENCY', currencies: ['EUR', 'TRY'] });
    const lira = (await api().post('/businesses').send({ name: 'Lira', currency: 'TRY' }).expect(201)).body.id;
    const third = (await api().post('/branches').send({ businessId: lira, name: 'Üçüncü' }).expect(201)).body.id;
    expect((await preview('2027-01-10', [A.branchId, third]).expect(409)).body.code).toBe('MIXED_CURRENCY');
  });
});
