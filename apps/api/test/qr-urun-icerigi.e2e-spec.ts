/** Misafir menüsünde ürünün hazırlama süresi ve kanala özel adı, görseli. */
import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import type { Client } from 'pg';
import { ContentKit, contentKit, SURFACES } from './qr-icerik-kit';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(240_000);

describe('Misafir menüsünde ürün içeriği', () => {
  let app: INestApplication, db: Client, k: ContentKit, b: DeliveryKit;
  const patch = (body: object, status = 200) => k.api.patch('/pos/menu/items/' + k.item).send(body).expect(status);
  const catalog = async (id = k.item) => (await k.api.get('/pos/menu').query({ businessId: k.businessId }).expect(200)).body.items.find((i: { id: string }) => i.id === id);

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    k = await contentKit(app, db, 'Ürün içeriği');
    b = await deliveryKit(app, 'Öteki işletme');
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('hazırlama süresi yazılınca üç menüde döner, boşsa alan hiç gelmez', async () => {
    for (const s of SURFACES) expect(await k.find(s)).not.toHaveProperty('prepMinutes');
    expect((await catalog()).prepMinutes).toBeNull();
    await patch({ prepMinutes: 12 });
    expect((await catalog()).prepMinutes).toBe(12);
    for (const s of SURFACES) expect((await k.find(s))?.prepMinutes).toBe(12);
    // Şubeye özel süre katalogdakinin yerine geçer; alanı bilmeyen ekran onu silmez.
    await k.save('/menu', { ...k.menu, products: [k.product({ prepMinutes: 20 })] });
    await k.save('/menu', { ...k.menu, products: [k.product()] });
    expect((await k.find('QR'))?.prepMinutes).toBe(20);
    await k.save('/menu', { ...k.menu, products: [k.product({ prepMinutes: null })] });
    expect((await k.find('QR'))?.prepMinutes).toBe(12);
    const copy = (await k.api.post(`/pos/menu/items/${k.item}/copy`).send({}).expect(201)).body;
    expect((await catalog(copy.id)).prepMinutes).toBe(12);
    await patch({ name: 'Örnek ürün' });
    expect((await catalog()).prepMinutes).toBe(12);
    for (const bad of [0, 601, 1.5, 'on']) await patch({ prepMinutes: bad }, 400);
    await patch({ prepMinutes: null });
    expect(await k.find('QR')).not.toHaveProperty('prepMinutes');
    expect((await k.audits('pos.item_updated')).some((m) => m.changes?.prepMinutes)).toBe(true);
    await b.api.patch('/pos/menu/items/' + k.item).send({ prepMinutes: 5 }).expect(404);
  });
});
