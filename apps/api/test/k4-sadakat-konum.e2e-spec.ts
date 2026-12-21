import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import type { Client } from 'pg';
import request from 'supertest';

import { DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(180_000);

/**
 * k4-sadakat 15 · kartta konum: üyenin uygulaması şube listesini koordinat ve
 * harita bağlantısıyla, kart ayarında seçili şubeyle birlikte alır. Mesafe
 * istemcide hesaplanır; uç konum almaz, kişisel veri döndürmez.
 */
describe('Kapatma turu · kartta konum', () => {
  let app: INestApplication, db: Client, a: DeliveryKit, b: DeliveryKit;
  let appToken: string;
  const http = () => request(app.getHttpServer());
  const card = (over: Record<string, unknown> = {}) => ({
    businessId: a.businessId, name: 'Kart', active: true, type: 'POINTS', productMode: false, earnRateBp: 500,
    earn: [], rewards: [], excluded: [], theme: 'Kahve', icon: 'Kahve', location: 'Sahil tarafı', appleLogo: '', samsungLogo: '',
    samsungColor: '#abcdef', verifyEmail: false, qrTopUp: false, ...over,
  });
  const list = async () => (await http().get('/mobile-app/branches').set({ 'x-app-token': appToken }).expect(200)).body as {
    items: { id: string; name: string; latitude: number | null; longitude: number | null; mapUrl: string | null }[];
    card: { location: string; branchId: string | null };
  };

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    a = await deliveryKit(app, 'Konum A');
    b = await deliveryKit(app, 'Konum B');
    await a.api.put('/modules/LOYALTY').send({ enabled: true }).expect(200);
    await a.api.put('/loyalty/program').send({ businessId: a.businessId, type: 'POINTS', active: true, name: 'Puan', earnRateBp: 500, expiryDays: 90 }).expect(200);
    appToken = (await a.api.get('/mobile-admin').query({ businessId: a.businessId }).expect(200)).body.appToken;
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('şube listesi koordinat ve harita bağlantısıyla gelir; kart şubesi işaretli; arşivli ve başka hesabın şubesi yok', async () => {
    const moda = (await a.api.post('/branches').send({ businessId: a.businessId, name: 'Moda', latitude: 40.9853, longitude: 29.0264 }).expect(201)).body.id as string;
    const levent = (await a.api.post('/branches').send({ businessId: a.businessId, name: 'Levent', latitude: 41.0813, longitude: 29.0107 }).expect(201)).body.id as string;
    const old = (await a.api.post('/branches').send({ businessId: a.businessId, name: 'Eski', latitude: 41, longitude: 29 }).expect(201)).body.id as string;
    await db.query('UPDATE branches SET archived_at = now() WHERE id = $1', [old]);

    // Kart ayarı yokken: seçili şube yok, liste yine gelir.
    let r = await list();
    expect(r.card).toEqual({ location: '', branchId: null });
    expect(r.items.find((x) => x.id === moda)).toMatchObject({ name: 'Moda', latitude: 40.9853, longitude: 29.0264, mapUrl: 'https://www.google.com/maps/search/?api=1&query=40.985300%2C29.026400' });
    expect(r.items.find((x) => x.id === old)).toBeUndefined();
    expect(r.items.find((x) => x.id === b.branchId)).toBeUndefined();

    await a.api.put('/pos-admin/loyalty').send(card({ locationBranchId: levent })).expect(200);
    r = await list();
    expect(r.card).toEqual({ location: 'Sahil tarafı', branchId: levent });
    expect(r.items.find((x) => x.id === levent)?.mapUrl).toContain('41.081300%2C29.010700');

    // Seçili şube arşivlenince işaret düşer, metin kalır.
    await db.query('UPDATE branches SET archived_at = now() WHERE id = $1', [levent]);
    r = await list();
    expect(r.card).toEqual({ location: 'Sahil tarafı', branchId: null });

    // Yanıtta kişisel ya da iç veri yok.
    const keys = new Set(r.items.flatMap((x) => Object.keys(x)));
    for (const k of ['businessId', 'accountId', 'archivedAt', 'timezone']) expect(keys.has(k)).toBe(false);
  });

  it('geçersiz uygulama belirteci şube listesini alamaz', async () => {
    const res = await http().get('/mobile-app/branches').set({ 'x-app-token': 'bozuk' });
    expect(res.status).toBeGreaterThanOrEqual(400);
  });
});
