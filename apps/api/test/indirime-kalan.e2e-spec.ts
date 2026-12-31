/** Sepet kampanyanın alt sınırına yakınsa misafire ne kadar eksik kaldığı söylenir: QR menü, kiosk ve üye uygulaması. */
import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import type { Client } from 'pg';
import { contentKit, type ContentKit, SURFACES } from './qr-icerik-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(180_000);
describe('Kampanyaya kalan tutar', () => {
  let app: INestApplication, db: Client, k: ContentKit, id: string;
  const promo = (extra: object = {}) => ({ name: '150 TL üstü', effectType: 'PERCENT', effectValue: 1000, scope: 'TICKET', minSubtotal: 15000, ...extra });
  const put = (extra: object = {}) => k.a.api.put('/pos/ops/promotions/' + id).send(promo(extra)).expect(200);
  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    k = await contentKit(app, db, 'Kalan Tutar');
    id = (await k.a.api.post('/pos/ops/promotions').send({ businessId: k.a.businessId, ...promo() }).expect(201)).body.id;
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it.each(SURFACES)('%s: 100 TL sepette 50 TL eksik der, sınır geçilince indirim gelir ve cümle gider', async (s) => {
    const one = await k.send(s, 'quote');
    expect(one).toMatchObject({ subtotal: 10000, discount: 0, nextOffer: { missing: 5000, gain: 1000 } });
    const two = await k.send(s, 'quote', [{ ...k.a.line, quantity: 2 }]);
    expect(two).toMatchObject({ subtotal: 20000, discount: 2000 });
    expect(two.nextOffer).toBeUndefined();
  });

  it('müşteriye gizlenen kampanya ve önerileri kapalı menü söylemez', async () => {
    await put({ app: { hidden: true, featured: false, pin: null, text: null, imageUrl: null } });
    for (const s of SURFACES) expect((await k.send(s, 'quote')).nextOffer).toBeUndefined();
    await put({ app: { hidden: false, featured: false, pin: null, text: null, imageUrl: null } });
    await k.a.save('/menu', { ...k.menu, suggestions: false });
    for (const s of ['QR', 'APP'] as const) expect((await k.send(s, 'quote')).nextOffer).toBeUndefined();
    await k.a.save('/menu', k.menu);
  });

  it('masada başka sipariş varken yazılmaz: eksik tutar masanın toplamını ele verirdi', async () => {
    await k.send('QR', 'order');
    expect((await k.send('QR', 'quote')).nextOffer).toBeUndefined();
    // Yeni sipariş indirimi yine alır.
    expect((await k.send('QR', 'quote')).discount).toBeGreaterThan(0);
  });
});
