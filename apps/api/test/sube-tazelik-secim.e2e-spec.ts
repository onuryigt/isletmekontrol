/**
 * Son satış bilgisi: 50'den çok şubede ekranda görünen şubeler `branchIds` ile
 * istenir. Yetki kapsamı aynı kalır, kapsam dışındaki şube yanıtta hiç geçmez.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

jest.setTimeout(180_000);

describe('seçilen şubelerin veri tazeliği', () => {
  let app: INestApplication;
  let owner: Client;
  let A: SignedUp;
  let B: SignedUp;
  let manager: string;
  let ids: string[];
  const soldAt = new Date(Date.now() - 3_600_000).toISOString();
  const get = (token: string, q: object, status = 200) =>
    as(app, token, A.accountId).get('/overview/freshness').query(q).expect(status).then((r) => r.body);

  beforeAll(async () => {
    app = await createTestApp();
    owner = new Client({ connectionString: testEnv().ownerUrl });
    await owner.connect();
    A = await signup(app, 'Büyük Zincir');
    B = await signup(app, 'Komşu Zincir');
    // Deneme hesabının şube sınırı bu testin konusu değil.
    await owner.query("UPDATE accounts SET status = 'ACTIVE' WHERE id = $1", [A.accountId]);
    for (let i = 1; i <= 54; i++) await as(app, A.token, A.accountId).post('/branches').send({ businessId: A.businessId, name: `Şube ${String(i).padStart(2, '0')}` }).expect(201);
    ids = (await owner.query('SELECT id FROM branches WHERE business_id = $1 ORDER BY name', [A.businessId])).rows.map((r) => r.id);
    const roles = (await as(app, A.token, A.accountId).get('/roles').expect(200)).body;
    const inv = await as(app, A.token, A.accountId).post('/invitations')
      .send({ email: uniqueEmail('tazelik'), roleId: roles.find((r: any) => r.name === 'Şube Müdürü').id, units: [{ branchId: ids[0] }] }).expect(201);
    manager = (await request(app.getHttpServer()).post('/invitations/accept')
      .send({ token: inv.body.token, fullName: 'Tek Şube Müdürü', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200)).body.accessToken;
  });
  afterAll(async () => {
    await owner?.end();
    await app?.close();
  });

  it('ilk 50 satırın dışında kalan şubenin son satışı seçilince gelir; sayılar bütün şubelerdendir', async () => {
    const all = await get(A.token, {});
    expect(all).toMatchObject({ branchTotal: 55 });
    expect(all.branches).toHaveLength(50);
    const shown = new Set(all.branches.map((b: any) => b.branchId));
    const missing = ids.filter((id) => !shown.has(id));
    expect(missing).toHaveLength(5);

    const src = (await as(app, A.token, A.accountId).post('/sales-sources').send({ businessId: A.businessId, name: 'Kasa', kind: 'API' }).expect(201)).body.id;
    const key = (await as(app, A.token, A.accountId).post(`/sales-sources/${src}/keys`).send({ branchId: missing[0], name: 'Kasa 1' }).expect(201)).body.key;
    await request(app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${key}`)
      .send({ sales: [{ externalId: 's1', soldAt, total: 100 }] }).expect(200);

    const some = await get(A.token, { branchIds: missing.join(',') });
    expect(some.branches.map((b: any) => b.branchId).sort()).toEqual([...missing].sort());
    expect(some.branches.find((b: any) => b.branchId === missing[0])).toMatchObject({ lastSaleAt: soldAt });
    expect(some.branches.filter((b: any) => b.lastSaleAt)).toHaveLength(1);
    const { branches: _a, asOf: _b, ...rest } = some;
    const { branches: _c, asOf: _d, ...full } = await get(A.token, {});
    expect(rest).toEqual(full);
    // Bir sayfada 100 şube istenebilir: 50 sınırı seçime uygulanmaz.
    expect((await get(A.token, { branchIds: ids.join(',') })).branches).toHaveLength(55);
  });

  it('yetki kapsamı ve öteki süzgeçler genişlemez; tekrar eden kimlik tek satırdır', async () => {
    const own = await get(manager, { branchIds: [ids[0], ids[0], ids[1], B.branchId].join(',') });
    expect(own.branches.map((b: any) => b.branchId)).toEqual([ids[0]]);
    expect(own.branchTotal).toBe(1);
    expect(JSON.stringify(own)).not.toContain(ids[1]);
    expect((await get(A.token, { branchIds: B.branchId })).branches).toEqual([]);
    expect((await get(A.token, { branchId: ids[2], branchIds: ids[3] })).branches).toEqual([]);
  });

  it('bozuk ya da çok uzun liste reddedilir; boş liste bugünkü yanıttır', async () => {
    await get(A.token, { branchIds: 'degil' }, 400);
    await get(A.token, { branchIds: Array(101).fill(ids[0]).join(',') }, 400);
    expect((await get(A.token, { branchIds: '' })).branches).toHaveLength(50);
  });
});
