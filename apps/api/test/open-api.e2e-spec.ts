import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';
import { hashApiKey } from '../src/sales/sources.service';
import { as, createTestApp, signup as baseSignup, setBusinessModel, testEnv } from './helpers';

// Şube ayarları tek işletmeli hesapta kapalı; bu testler çok şubeli hesapla çalışır.
const signup = async (...args: Parameters<typeof baseSignup>) => {
  const who = await baseSignup(...args);
  await setBusinessModel(who.accountId, 'MULTI_BRANCH');
  return who;
};

describe('Tek şube dış okuma API’si', () => {
  let app: INestApplication;
  beforeAll(async () => { app = await createTestApp(); });
  afterAll(async () => { await app?.close(); });

  it('yalnız izinli veriyi verir, diğer anahtar türlerini, farklı hesapları ve kapalı şubeyi ayırır', async () => {
    const owner = await signup(app);
    const other = await signup(app);
    const { accountId, businessId, branchId } = owner;
    const api = as(app, owner.token, accountId);
    const foreign = as(app, other.token, other.accountId);
    const path = '/open-api/branches/' + branchId + '/keys';
    const read = (route: string, key: string) => request(app.getHttpServer()).get('/external/v1/' + route).set('Authorization', 'Bearer ' + key);
    const body = { name: 'Şube raporu', scopes: ['sales:read'], expiresInDays: 30 };
    await api.post(path).send(body).expect(403);
    await api.put('/modules/POS').send({ enabled: true }).expect(200);
    for (const actor of [api, foreign]) await actor.put('/modules/API_ACCESS').send({ enabled: true }).expect(200);
    await foreign.post(path).send(body).expect(404);
    await api.post(path).send({ ...body, scopes: ['sales:write'] }).expect(400);
    await api.post(path).send({ ...body, expiresInDays: 366 }).expect(400);
    const created = await api.post(path).send(body).expect(201);
    const { key, item } = created.body;
    expect(created.headers['cache-control']).toBe('no-store');
    expect(key).toMatch(/^iko_[\w-]{43}$/);
    expect(item.prefix).toBe(key.slice(0, 12));
    const list = await api.get(path).expect(200);
    expect(list.body.items).toEqual([item]);
    expect(list.text).not.toContain(key);
    expect(list.text).not.toContain(hashApiKey(key));
    expect((await foreign.get(path).expect(200)).body.items).toEqual([]);
    await foreign.delete(path + '/' + item.id).expect(404);
    const summary = await read('summary', key).expect(200);
    expect(summary.headers['cache-control']).toBe('no-store');
    expect(summary.body).toEqual({ branchId, currency: 'TRY', receipts: 0, revenue: 0,
      localFrom: expect.any(String), localTo: expect.any(String) });
    await read('summary', key).query({ branchId: other.branchId }).expect(400);
    await read('products', key).expect(403);
    await read('summary', owner.token).expect(401);
    await as(app, key).get('/v1/pos/catalog').query({ branchId }).expect(401);
    const products = (await api.post(path).send({ ...body, scopes: ['products:read'] }).expect(201)).body;
    await read('summary', products.key).expect(403);
    await read('products', products.key).query({ limit: 101 }).expect(400);
    const itemId = (await api.post('/pos/menu/items').send({ businessId, name: 'Çay', price: 3000, taxRateBp: 1000 }).expect(201)).body.id;
    await api.put('/pos/menu/items/' + itemId + '/branches/' + branchId).send({ price: 3400 }).expect(200);
    expect((await read('products', products.key).expect(200)).body).toEqual({
      branchId, currency: 'TRY', nextCursor: null, items: [{ id: itemId, category: null, name: 'Çay', price: 3400 }],
    });
    const client = new Client({ connectionString: testEnv().ownerUrl });
    await client.connect();
    try {
      const row = (await client.query('SELECT digest FROM open_api_keys WHERE id=$1', [item.id])).rows[0];
      expect(row.digest).toBe(hashApiKey(key));
      await client.query("UPDATE open_api_keys SET created_at=now()-interval '2 days',expires_at=now()-interval '1 day' WHERE id=$1", [products.item.id]);
      await read('products', products.key).expect(401);
    } finally { await client.end(); }
    await api.put('/modules/branches/' + branchId + '/policy').send({ revision: 0, blocked: ['API_ACCESS'] }).expect(200);
    await read('summary', key).expect(403);
    await api.post(path).send(body).expect(403);
    await api.delete(path + '/' + item.id).expect(200);
    await read('summary', key).expect(401);
  });
});
