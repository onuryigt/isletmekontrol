/** Misafir menüsünde ürünün hazırlama süresi ve kanala özel adı, görseli. */
import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import type { Client } from 'pg';
import { ContentKit, contentKit, PNG, SURFACES } from './qr-icerik-kit';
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

  it('kanala yazılan ad ve görsel yalnız o kanalda görünür; adisyon, mutfak ve rapor asıl adı kullanır', async () => {
    const [qrImage, appImage, kioskImage] = [await k.upload(), await k.upload(), await k.upload()];
    await k.save('/menu', { ...k.menu, products: [k.product({ channels: {
      QR: { name: 'Masa adı', names: { en: 'Table name' }, imageUrl: qrImage }, APP: { name: 'Uygulama adı', imageUrl: appImage }, KIOSK: { name: 'Kiosk adı', imageUrl: kioskImage },
    } })] });
    const expected = { QR: ['Masa adı', qrImage], APP: ['Uygulama adı', appImage], KIOSK: ['Kiosk adı', kioskImage] };
    for (const s of SURFACES) {
      const row = await k.find(s);
      expect([row?.name, row?.imageUrl]).toEqual(expected[s]);
      expect(row).not.toHaveProperty('channels');
      await k.send(s, 'order');
      expect(await k.written()).toMatchObject({ name: 'Örnek ürün', menu_item_id: k.item });
    }
    expect((await k.find('QR'))?.names).toEqual({ en: 'Table name' });
    expect((await k.find('APP'))?.names).toBeNull();
    const kitchen = await db.query('SELECT DISTINCT name FROM pos_kitchen_items WHERE account_id=$1', [k.accountId]);
    expect(kitchen.rows).toEqual([{ name: 'Örnek ürün' }]);
    expect((await catalog()).name).toBe('Örnek ürün');
    // Saat uyarısı misafirin gördüğü adla yazılır; alanı göndermeyen ekran içeriği silmez.
    const today = new Set([new Date().getUTCDay(), new Date(Date.now() + 3 * 3600_000).getUTCDay()].map((d) => d || 7));
    await k.save('/menu', { ...k.menu, products: [k.product({ days: [1, 2, 3, 4, 5, 6, 7].filter((d) => !today.has(d)) })] });
    expect((await k.send('APP', 'quote', [k.line], 400)).message).toContain('"Uygulama adı"');
    await k.save('/menu', { ...k.menu, products: [k.product()] });
    expect((await k.find('KIOSK'))?.name).toBe('Kiosk adı');
  });

  it('yalnız bir kanal yazılınca öbürleri ürünün adını ve görselini gösterir; boş değer kaldırır', async () => {
    await k.save('/menu', { ...k.menu, products: [k.product({ channels: { APP: { name: '  Uygulama adı  ' }, QR: { name: ' ', names: { en: 'Yalnız çeviri' } } } })] });
    expect((await k.find('APP'))?.name).toBe('Uygulama adı');
    for (const s of ['QR', 'KIOSK'] as const) expect(await k.find(s)).toMatchObject({ name: 'Örnek ürün', imageUrl: null });
    const { qr, contentChannels } = (await k.api.get(k.panel).expect(200)).body;
    expect(qr.products[0].channels).toEqual({ APP: { name: 'Uygulama adı' } });
    expect(contentChannels).toEqual(['QR', 'APP', 'KIOSK']);
    await k.save('/menu', { ...k.menu, products: [k.product({ channels: null })] });
    expect((await k.find('APP'))?.name).toBe('Örnek ürün');
  });

  it('kanala yazılan sıra yalnız o menüde geçer; boş kanal ortak sırayı izler, eksi sayı reddedilir', async () => {
    const other = (await k.api.post('/pos/menu/items').send({ businessId: k.businessId, name: 'İkinci ürün', price: 100, taxRateBp: 1000 }).expect(201)).body.id;
    const rows = (rank?: number | null) => [k.product({ rank: 0, channels: { APP: { rank, name: 'Uygulama adı' } } }), { ...k.product({ rank: 1 }), itemId: other }];
    const order = async (s: (typeof SURFACES)[number]) => (await k.page(s)).items.map((i: { id: string }) => i.id).filter((id: string) => [k.item, other].includes(id));
    await k.save('/menu', { ...k.menu, products: rows(7) });
    expect(await order('APP')).toEqual([other, k.item]);
    for (const s of ['QR', 'KIOSK'] as const) expect(await order(s)).toEqual([k.item, other]);
    const { qr, channelRank } = (await k.api.get(k.panel).expect(200)).body;
    expect(channelRank).toBe(true);
    expect(qr.products.find((p: { itemId: string }) => p.itemId === k.item).channels).toEqual({ APP: { name: 'Uygulama adı', rank: 7 } });
    await k.save('/menu', { ...k.menu, products: rows(null) });
    expect(await order('APP')).toEqual([k.item, other]);
    await k.save('/menu', { ...k.menu, products: rows(-1) }, 400);
    await k.save('/menu', k.menu);
  });

  it('menü bileşeninde de kanal adı görünür', async () => {
    const part = (await k.api.post('/pos/menu/items').send({ businessId: k.businessId, name: 'Bileşen', price: 100, taxRateBp: 1000 }).expect(201)).body.id;
    const set = (await k.api.post('/pos/menu/items').send({ businessId: k.businessId, name: 'Kahvaltı menüsü', price: 5000, taxRateBp: 1000, kind: 'SET' }).expect(201)).body.id;
    const slot = (await k.api.post('/pos/set-slots').send({ businessId: k.businessId, name: 'İçecek', items: [{ menuItemId: part }] }).expect(201)).body.id;
    await k.api.put(`/pos/menu/items/${set}/set-slots`).send({ slots: [{ slotId: slot }] }).expect(200);
    await k.save('/menu', { ...k.menu, products: [{ ...k.product({ channels: { QR: { name: 'Masada bileşen' } } }), itemId: part }] });
    const component = async (s: 'QR' | 'APP') => (await k.find(s, set))?.slots[0].components[0].name;
    expect(await component('QR')).toBe('Masada bileşen');
    expect(await component('APP')).toBe('Bileşen');
    await k.save('/menu', k.menu);
  });

  it('geniş görsel üç menüde de döner; göndermeyen ekran silmez, null kaldırır, görseller gizliyse gelmez', async () => {
    const wide = await k.upload();
    expect((await k.api.get(k.panel).expect(200)).body.acceptsWideImage).toBe(true);
    for (const s of SURFACES) expect(await k.find(s)).not.toHaveProperty('wideImageUrl');
    await k.save('/menu', { ...k.menu, products: [k.product({ wideImageUrl: wide })] });
    for (const s of SURFACES) expect(await k.find(s)).toMatchObject({ wideImageUrl: wide, imageUrl: null });
    await k.save('/menu', { ...k.menu, products: [k.product()] });
    expect((await k.find('QR'))?.wideImageUrl).toBe(wide);
    await k.api.put(k.panel + '/app').send({ hideImages: true }).expect(200);
    expect(await k.find('APP')).not.toHaveProperty('wideImageUrl');
    expect((await k.find('QR'))?.wideImageUrl).toBe(wide);
    await k.api.put(k.panel + '/app').send({ hideImages: null }).expect(200);
    const foreign = (await b.api.post(b.panel + '/image').attach('file', PNG, 'g.png').expect(201)).body.url;
    for (const bad of [foreign, wide.replace('.png', '.svg'), 'https://ornek.com/a.png', 5])
      await k.save('/menu', { ...k.menu, products: [k.product({ wideImageUrl: bad })] }, 400);
    await k.save('/menu', { ...k.menu, products: [k.product({ wideImageUrl: null })] });
    expect(await k.find('QR')).not.toHaveProperty('wideImageUrl');
  });

  it('başka hesabın görseli, bilinmeyen dil ve kanal reddedilir', async () => {
    const own = await k.upload();
    const foreign = (await b.api.post(b.panel + '/image').attach('file', PNG, 'g.png').expect(201)).body.url;
    const save = (channels: object, status = 400) => k.save('/menu', { ...k.menu, products: [k.product({ channels })] }, status);
    await save({ QR: { imageUrl: foreign } });
    await save({ QR: { imageUrl: own.replace('.png', '.svg') } });
    await save({ QR: { name: 'Ad', names: { xx: 'Name' } } });
    await save({ QR: { name: 'x'.repeat(121) } });
    await save({ GETIR: { name: 'Ad' } });
    await save({ QR: { imageUrl: own } }, 201);
    await b.api.post(k.panel + '/menu').send(k.menu).expect(404);
    await k.save('/menu', k.menu);
  });
});
