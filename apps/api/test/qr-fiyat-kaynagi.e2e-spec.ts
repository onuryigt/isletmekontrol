/** Seçilen fiyat kaynağı menüde, hesapta ve adisyonda aynı fiyatı verir (QR, kiosk, uygulama). */
import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import type { Client } from 'pg';
import { ContentKit, contentKit, SURFACES } from './qr-icerik-kit';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(240_000);

describe('Misafir menüsünün fiyat kaynağı', () => {
  let app: INestApplication, db: Client, k: ContentKit, b: DeliveryKit;
  const PRICE: Record<string, number> = { BRANCH: 10000, QR_ORDER: 9000, TAKEAWAY: 8000, DINE_IN: 7000, DELIVERY: 6000 };
  const allEqual = async (expected: Record<string, number>) => {
    for (const s of SURFACES) {
      expect([s, (await k.find(s))?.price]).toEqual([s, expected[s]]);
      expect([s, (await k.send(s, 'quote')).total]).toEqual([s, expected[s]]);
      await k.send(s, 'order');
      expect([s, (await k.written()).unit_price]).toEqual([s, expected[s]]);
    }
  };
  const all = (n: number) => ({ QR: n, KIOSK: n, APP: n });

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    k = await contentKit(app, db, 'Fiyat kaynağı');
    b = await deliveryKit(app, 'Öteki işletme');
    for (const [channel, price] of Object.entries(PRICE)) if (channel !== 'BRANCH') await k.save('/prices', { channel, target: 'item:' + k.item, price });
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('kaynak seçilmemişken bugünkü gibi QR kanalının fiyatı geçer ve yanıta yeni alan girmez', async () => {
    await allEqual(all(PRICE.QR_ORDER));
    for (const s of SURFACES) expect((await k.page(s)).style).not.toHaveProperty('priceSource');
    expect((await k.api.get(k.panel).expect(200)).body.priceSources).toEqual(['QR_ORDER', 'BRANCH', 'DINE_IN', 'TAKEAWAY', 'DELIVERY']);
  });

  it.each(['BRANCH', 'DINE_IN', 'TAKEAWAY', 'DELIVERY'])('%s seçilince menü, hesap ve adisyon aynı fiyattır', async (priceSource) => {
    await k.save('/menu', { ...k.menu, priceSource });
    await allEqual(all(PRICE[priceSource]));
  });

  it('alanı göndermeyen ekran kaynağı değiştirmez; null QR kanalına döner; bilinmeyen kaynak reddedilir', async () => {
    await k.save('/menu', { ...k.menu, priceSource: 'DINE_IN' });
    await k.save('/menu', k.menu);
    expect((await k.find('QR'))?.price).toBe(PRICE.DINE_IN);
    await k.save('/menu', { ...k.menu, priceSource: 'GETIR' }, 400);
    await k.save('/menu', { ...k.menu, priceSource: null });
    expect((await k.find('QR'))?.price).toBe(PRICE.QR_ORDER);
  });

  it('kioskun kaynağı ayrı seçilir; boşsa QR menününki geçer', async () => {
    const put = (body: object, status = 200) => k.api.put(k.panel + '/kiosk').send(body).expect(status);
    expect((await put({ priceSource: 'TAKEAWAY' })).body.priceSource).toBe('TAKEAWAY');
    await allEqual({ QR: PRICE.QR_ORDER, KIOSK: PRICE.TAKEAWAY, APP: PRICE.QR_ORDER });
    await put({ priceSource: 'MIGROS' }, 400);
    expect((await put({ priceSource: null })).body.priceSource).toBeNull();
    await allEqual(all(PRICE.QR_ORDER));
  });

  it('garson onayına giden istek de menüdeki kaynaktan yazılır', async () => {
    await k.save('/menu', { ...k.menu, direct: false, priceSource: 'DINE_IN' });
    const { id } = await k.send('QR', 'order');
    await k.post('/qr/' + id, { approve: true });
    expect((await k.written()).unit_price).toBe(PRICE.DINE_IN);
    await k.save('/menu', { ...k.menu, priceSource: null });
  });

  it('kiosk slaytındaki ürün kartı menüdeki fiyatı gösterir', async () => {
    await k.api.post('/pos/slides').send({ businessId: k.businessId, menuItemId: k.item, screen: 'KIOSK' }).expect(201);
    expect((await k.page('KIOSK')).kioskSlides[0].product.price).toBe(PRICE.QR_ORDER);
  });

  it('başka hesap fiyat kaynağını değiştiremez', async () => {
    await b.api.post(k.panel + '/menu').send({ ...k.menu, priceSource: 'BRANCH' }).expect(404);
    await b.api.put(k.panel + '/kiosk').send({ priceSource: 'BRANCH' }).expect(404);
  });
});
