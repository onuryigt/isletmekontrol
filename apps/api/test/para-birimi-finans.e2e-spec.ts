/**
 * Finans, personel ve genel merkez ekranları iki para birimini toplamaz.
 * Kapsamda iki birim varsa rapor 409 `MIXED_CURRENCY` ile durur ya da tutar
 * yalnız bir birimden sayılır ve sayılmayan birim `otherCurrencies` ile söylenir.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { eskiBirimDegisimi } from './birim-kit';
import { as, createTestApp, signup, SignedUp, testEnv } from './helpers';

jest.setTimeout(120_000);
const DAY = 86_400_000;
const day = (n: number) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10);
const monday = () => { const d = new Date(Date.now()); return day(((8 - d.getUTCDay()) % 7) || 7); };

describe('finans ve personel ekranlarında para birimi', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let me: string;
  let mixedDay: string; // aynı gün iki birim
  let lira: { businessId: string; branchId: string };
  let no = 0;
  const api = () => as(app, A.token, A.accountId);
  const get = (path: string, q: object = {}) => api().get(path).query(q);
  const both = { from: day(-3), to: day(-2) };
  const euro = { from: day(-2), to: day(-2) };
  const mixed = (body: unknown) => expect(body).toMatchObject({ code: 'MIXED_CURRENCY', currencies: ['EUR', 'TRY'] });

  async function keyFor(branchId: string, businessId: string) {
    const src = (await api().post('/sales-sources').send({ businessId, name: `Kasa ${++no}`, kind: 'API' }).expect(201)).body.id;
    return (await api().post(`/sales-sources/${src}/keys`).send({ branchId, name: 'Kasa' }).expect(201)).body.key as string;
  }
  const push = (key: string, soldAt: string, total: number) =>
    request(app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${key}`)
      .send({ sales: [{ externalId: `k${++no}`, soldAt, total, items: [{ name: 'Latte', quantity: 1, unitPrice: total }], payments: [{ method: 'Nakit', amount: total }] }] }).expect(200);

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Karışık Finans');
    await api().put('/modules/FINANCE').send({ enabled: true }).expect(200);
    me = (await api().get('/members').expect(200)).body[0].id;
    mixedDay = day(-6);
    const key = await keyFor(A.branchId, A.businessId);
    await push(key, `${day(-3)}T09:00:00Z`, 123.45);
    await push(key, `${mixedDay}T09:00:00Z`, 50);
    await eskiBirimDegisimi(A.businessId, 'EUR');
    await push(key, `${day(-2)}T09:00:00Z`, 77.77);
    await push(key, `${mixedDay}T10:00:00Z`, 20);
    await db.query('UPDATE sales SET staff_membership_id = $2 WHERE account_id = $1', [A.accountId, me]);
    const categoryId = (await api().post('/finance/categories').send({ businessId: A.businessId, name: 'Deneme' }).expect(201)).body.id;
    await api().post('/finance/expenses').send({ branchId: A.branchId, businessDate: day(-2), categoryId, amount: 1_000, paymentMethod: 'CASH_REGISTER' }).expect(201);
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it.each([['daily', {}], ['expenses', { groupBy: 'day' }], ['profit', { groupBy: 'day' }], ['closing-expenses', {}]])('/finance/reports/%s iki birimi toplamaz, dosyası da durur; tek birimde birimi söyler', async (name, extra) => {
    mixed((await get(`/finance/reports/${name}`, { ...both, ...extra }).expect(409)).body);
    await get(`/finance/reports/${name}/export`, { ...both, ...extra, format: 'csv' }).expect(409);
    const res = (await get(`/finance/reports/${name}`, { ...euro, ...extra }).expect(200)).body;
    expect(res.currency).toBe('EUR');
    if (name !== 'closing-expenses') expect(res.total.revenue).toBe(7_777);
    const file = (await get(`/finance/reports/${name}/export`, { ...euro, ...extra, format: 'csv' }).expect(200)).text;
    expect(file).toContain('(EUR)');
    expect(file).not.toContain('(TL)');
  });

  it('önceki dönem başka birimdeyse gelir değişimi hesaplanmaz', async () => {
    const res = (await get('/finance/reports/expenses', { ...euro, groupBy: 'day' }).expect(200)).body;
    expect(res).toMatchObject({ previousRevenueSources: null, revenueSourceChanges: null });
  });

  it('gün dökümü: tek birim söylenir, karışık günde 409', async () => {
    expect((await get('/finance/reports/daily/day', { branchId: A.branchId, businessDate: day(-3) }).expect(200)).body.currency).toBe('TRY');
    mixed((await get('/finance/reports/daily/day', { branchId: A.branchId, businessDate: mixedDay }).expect(409)).body);
  });

  it('gider listesi açılır; ciro başka birimdeyse oran verilmez', async () => {
    const res = (await get('/finance/expenses', both).expect(200)).body;
    expect(res).toMatchObject({ currency: 'EUR', revenue: null, otherCurrencies: ['TRY'], total: { amount: 1_000 } });
    expect((await get('/finance/expenses', euro).expect(200)).body).toMatchObject({ currency: 'EUR', otherCurrencies: [], revenue: { net: 7_777 } });
    expect((await get('/finance/expenses/export', { ...euro, format: 'csv' }).expect(200)).text).toContain('(EUR)');
  });

  it('kasa kapanışı listesi: her satır kendi biriminde; aynı gün iki birim varsa sistem tutarı verilmez', async () => {
    const res = (await get('/finance/closings', { from: mixedDay, to: day(-2) }).expect(200)).body;
    const row = (d: string) => res.items.find((r: any) => r.businessDate === d);
    expect(row(day(-3))).toMatchObject({ currency: 'TRY', systemTotal: 12_345 });
    expect(row(day(-2))).toMatchObject({ currency: 'EUR', systemTotal: 7_777 });
    expect(row(day(-5))).toMatchObject({ currency: 'EUR', systemTotal: null });
    expect(row(mixedDay)).toMatchObject({ currency: null, currencies: ['EUR', 'TRY'], systemTotal: null });
    const form = (await get('/finance/closings/form', { branchId: A.branchId, businessDate: mixedDay }).expect(200)).body;
    expect(form.system ?? null).toBeNull();
    expect(form.warnings).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'MIXED_CURRENCY', blocksApproval: false })]));
  });

  it('personel maliyeti: başka birimin cirosu orana girmez', async () => {
    const res = (await get('/reports/labor-cost', { ...both, groupBy: 'week' }).expect(200)).body;
    expect(res).toMatchObject({ currency: 'EUR', otherCurrencies: ['TRY'], total: { net: 7_777, ratio: null } });
    expect((await get('/reports/labor-cost', { ...euro, groupBy: 'week' }).expect(200)).body).toMatchObject({ otherCurrencies: [], total: { net: 7_777, ratio: 0 } });
    expect((await get('/reports/labor-cost', { ...both, groupBy: 'week', format: 'csv' }).expect(200)).text).toContain('(EUR)');
  });

  it('vardiya planının beklenen cirosu işletmenin birimindeki satıştan gelir', async () => {
    const res = (await get('/shifts/week-summary', { branchId: A.branchId, weekStart: monday() }).expect(200)).body;
    expect(res).toMatchObject({ currency: 'EUR', otherCurrencies: ['TRY'], totals: { expectedNet: 9_777 } });
  });

  it('personel kartı satışı tek birimde gösterir', async () => {
    const { rows } = await db.query("SELECT DISTINCT to_char(business_date, 'YYYY-MM') AS m FROM sales WHERE account_id = $1 AND currency = 'EUR' ORDER BY 1 DESC", [A.accountId]);
    const res = (await get(`/members/${me}/profile`, { month: rows[0].m }).expect(200)).body.sales;
    expect(res.currency).toBe('EUR');
    const { rows: [sum] } = await db.query("SELECT sum(total)::int AS n FROM sales WHERE account_id = $1 AND currency = 'EUR' AND to_char(business_date, 'YYYY-MM') = $2", [A.accountId, rows[0].m]);
    expect(res.net).toBe(sum.n);
    expect(res.topProducts[0].revenue).toBe(sum.n);
  });

  it('patron uygulaması özeti iki birimi toplamaz', async () => {
    await db.query("UPDATE sales SET sold_at = now() - interval '1 second', source_id = (SELECT id FROM sales_sources WHERE account_id = $1 LIMIT 1) WHERE account_id = $1 AND business_date = $2", [A.accountId, mixedDay]);
    await db.query("UPDATE sales_sources SET kind = 'POS' WHERE account_id = $1", [A.accountId]);
    const res = (await get(`/pos-admin/mobile/${A.branchId}/summary`).expect(200)).body;
    expect(res).toMatchObject({ currency: null, currencies: ['EUR', 'TRY'], revenue: null, receipts: 2 });
  });

  it('iki işletmenin birimi farklıysa ortak toplam verilmez', async () => {
    const businessId = (await api().post('/businesses').send({ name: 'Lira', currency: 'TRY' }).expect(201)).body.id;
    lira = { businessId, branchId: (await api().post('/branches').send({ businessId, name: 'Lira Şube' }).expect(201)).body.id };
    await push(await keyFor(lira.branchId, businessId), `${day(-2)}T09:00:00Z`, 100);
    mixed((await get('/finance/reports/daily', euro).expect(409)).body);
    expect((await get('/finance/reports/daily', { ...euro, businessId }).expect(200)).body).toMatchObject({ currency: 'TRY', total: { revenue: 10_000 } });
    mixed((await get('/reports/labor-cost', euro).expect(409)).body);
    mixed((await get('/network/region-sales', euro).expect(409)).body);
    const list = (await get('/finance/expenses', euro).expect(200)).body;
    expect(list).toMatchObject({ currency: null, currencies: ['EUR', 'TRY'], total: { amount: null, count: 1 }, revenue: null });
    expect(list.items[0].currency).toBe('EUR');
    const closings = (await get('/finance/closings', euro).expect(200)).body;
    expect(closings.items.map((r: any) => r.currency).sort()).toEqual(['EUR', 'TRY']);
    // Tahmini kâr tek şubede çalışır; öteki işletmenin birimi personel maliyetini durdurmaz.
    expect((await get('/finance/reports/profit', { ...euro, branchId: A.branchId }).expect(200)).body).toMatchObject({ currency: 'EUR', staffCostStatus: 'OK' });
  });

  it('bölge cirosu tek birimde; önceki dönem başka birimdeyse değişim hesaplanmaz', async () => {
    await db.query('UPDATE branches SET archived_at = now() WHERE id = $1', [lira.branchId]);
    const res = (await get('/network/region-sales', euro).expect(200)).body;
    expect(res).toMatchObject({ currency: 'EUR', total: 7_777, regions: [{ previous: null, changePct: null }] });
  });
});
