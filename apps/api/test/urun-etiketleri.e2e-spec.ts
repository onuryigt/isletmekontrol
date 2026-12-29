/** Ürün etiketleri: tanım, ürün bağı, katalog süzgeci ve misafir menüsündeki çok dilli liste. */
import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { ContentKit, contentKit, SURFACES } from './qr-icerik-kit';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';
import { as } from './helpers';

jest.setTimeout(240_000);

describe('Ürün etiketleri', () => {
  let app: INestApplication, db: Client, k: ContentKit, b: DeliveryKit, garson: string, mudur: string;
  const id: Record<string, string> = {};
  const tag = async (name: string, extra: object = {}, status = 201) => (await k.api.post('/pos/item-tags').send({ businessId: k.businessId, name, ...extra }).expect(status)).body;
  const patch = async (tagId: string, body: object, status = 200) => (await k.api.patch('/pos/item-tags/' + tagId).send(body).expect(status)).body;
  const list = async () => (await k.api.get('/pos/item-tags').query({ businessId: k.businessId }).expect(200)).body;
  const catalog = async (query: object = {}) => (await k.api.get('/pos/menu').query({ businessId: k.businessId, ...query }).expect(200)).body;
  const setTags = (item: string, tagIds: string[], status = 200) => k.api.patch('/pos/menu/items/' + item).send({ tagIds }).expect(status);

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    k = await contentKit(app, db, 'Etiketli işletme');
    b = await deliveryKit(app, 'Öteki işletme');
    garson = (await k.kit.invite('Personel', [{ branchId: k.branchId }], 'Etiketsiz Garson')).token;
    mudur = (await k.kit.invite('Şube Müdürü', [{ branchId: k.branchId }], 'Şube Müdürü')).token;
    id.salad = (await k.api.post('/pos/menu/items').send({ businessId: k.businessId, name: 'Salata', price: 5000, taxRateBp: 1000 }).expect(201)).body.id;
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('etiket yokken katalog ve misafir yanıtı bugünkü gibidir; hazır etiketler altı dilde gelir', async () => {
    for (const s of SURFACES) {
      expect(await k.page(s)).not.toHaveProperty('tags');
      expect(await k.find(s)).not.toHaveProperty('tagIds');
    }
    const { presets, limits, canEdit } = await list();
    expect(canEdit).toBe(true);
    expect(limits).toEqual({ tags: 100, perItem: 10, quick: 3 });
    for (const p of presets) for (const l of ['en', 'de', 'fr', 'es', 'ru', 'ar']) expect([p.name, l, p.nameI18n[l]?.length > 0, p.groupI18n[l]?.length > 0]).toEqual([p.name, l, true, true]);
    expect((await catalog()).tags).toEqual([]);
  });

  it('ürün birden çok etiket alır; menü listeyi altı dilde ve ürün bağlarını döner, eski tag alanı değişmez', async () => {
    id.vegan = (await tag('Vegan', { quick: true })).id;
    id.hot = (await tag('Bizim acılı', { nameI18n: { en: 'Our spicy', es: 'Nuestro picante' }, group: 'Lezzet' })).id;
    id.unused = (await tag('Kullanılmayan')).id;
    await setTags(k.item, [id.hot, id.vegan]);
    await k.save('/menu', { ...k.menu, products: [k.product({ tag: 'Haftanın ürünü' })] });
    for (const s of SURFACES) {
      const page = await k.page(s);
      expect(page.tags).toEqual([
        { id: id.vegan, name: 'Vegan', quick: true, names: { en: 'Vegan', de: 'Vegan', fr: 'Végan', es: 'Vegano', ru: 'Веганское', ar: 'نباتي صرف' } },
        { id: id.hot, name: 'Bizim acılı', quick: false, names: { en: 'Our spicy', es: 'Nuestro picante' }, group: 'Lezzet', groupNames: { en: 'Taste', de: 'Geschmack', fr: 'Goût', es: 'Sabor', ru: 'Вкус', ar: 'المذاق' } },
      ]);
      expect(await k.find(s)).toMatchObject({ tag: 'Haftanın ürünü', tagIds: [id.vegan, id.hot] });
      expect(await k.find(s, id.salad)).not.toHaveProperty('tagIds');
    }
    // İşletmenin yazdığı çeviri hazır olanın yerine geçer.
    await patch(id.vegan, { nameI18n: { de: 'Rein pflanzlich' } });
    expect((await k.page('QR')).tags[0].names).toMatchObject({ de: 'Rein pflanzlich', en: 'Vegan' });
  });

  it('adı ya da grubu değişen etikette eski çeviri kalmaz; yalnız harf büyüklüğü değişirse kalır', async () => {
    const t = await tag('Yer fıstıksız', { nameI18n: { en: 'Peanut-free' }, group: 'Uyarı', groupI18n: { en: 'Notice' } });
    const seen = async () => (await list()).tags.find((x: { id: string }) => x.id === t.id);
    await patch(t.id, { name: 'YER FISTIKSIZ' });
    expect(await seen()).toMatchObject({ nameI18n: { en: 'Peanut-free' }, groupI18n: { en: 'Notice' } });
    await patch(t.id, { name: 'Yer fıstıklı', group: 'Baharat' });
    const renamed = await seen();
    expect([renamed.name, renamed.nameI18n, renamed.group, renamed.groupI18n]).toEqual(['Yer fıstıklı', {}, 'Baharat', {}]);
    await patch(t.id, { name: 'Glutensiz', nameI18n: { de: 'Ohne Gluten' } });
    expect((await seen()).nameI18n).toMatchObject({ en: 'Gluten-free', de: 'Ohne Gluten' });
    await patch(t.id, { archived: true });
  });

  it('katalogda etiketle süzülür; alanı göndermeyen kayıt etiketi silmez, kopya etiketleri taşır', async () => {
    const names = async (tagId: string) => (await catalog({ tagId })).items.map((i: { name: string }) => i.name);
    expect(await names(id.vegan)).toEqual(['Örnek ürün']);
    expect(await names(id.unused)).toEqual([]);
    expect((await catalog()).items).toHaveLength(2);
    expect((await catalog()).tags.map((t: { name: string }) => t.name)).toEqual(['Vegan', 'Bizim acılı', 'Kullanılmayan']);
    await k.api.patch('/pos/menu/items/' + k.item).send({ name: 'Örnek ürün' }).expect(200);
    const copy = (await k.api.post(`/pos/menu/items/${k.item}/copy`).send({}).expect(201)).body.id;
    const row = (await catalog()).items.find((i: { id: string }) => i.id === copy);
    expect(row.tagIds).toEqual([id.vegan, id.hot]);
    await k.api.patch('/pos/menu/items/' + copy).send({ archived: true }).expect(200);
    const born = (await k.api.post('/pos/menu/items').send({ businessId: k.businessId, name: 'Etiketli yeni', price: 100, tagIds: [id.hot] }).expect(201)).body.id;
    expect(await names(id.hot)).toEqual(expect.arrayContaining(['Etiketli yeni', 'Örnek ürün']));
    await setTags(born, []);
    expect(await names(id.hot)).not.toContain('Etiketli yeni');
    expect((await k.audits('pos.item_updated')).at(-1).changes).toHaveProperty('tags');
    await k.api.get('/pos/menu').query({ businessId: k.businessId, tagId: 'x' }).expect(400);
  });

  it('en çok 3 hızlı süzgeç ve tekil ad; aynı anda gelen istekler sınırı aşamaz', async () => {
    expect((await tag(' vegan ', {}, 409)).code).toBe('POS_TAG_EXISTS');
    const results = await Promise.all(['Hızlı 1', 'Hızlı 2', 'Hızlı 3', 'Hızlı 4'].map((name) => k.api.post('/pos/item-tags').send({ businessId: k.businessId, name, quick: true })));
    expect(results.map((r) => r.status).sort()).toEqual([201, 201, 400, 400]);
    expect(results.find((r) => r.status === 400)!.body.code).toBe('POS_TAG_QUICK_LIMIT');
    expect((await list()).tags.filter((t: { quick: boolean }) => t.quick)).toHaveLength(3);
    expect((await patch(id.unused, { quick: true }, 400)).code).toBe('POS_TAG_QUICK_LIMIT');
    await patch(results.find((r) => r.status === 201)!.body.id, { archived: true });
    await patch(id.unused, { quick: true });
    await patch(id.unused, { quick: false });
    for (const bad of [{ name: '' }, { name: 'x'.repeat(41) }, { name: 'Dil', nameI18n: { xx: 'a' } }, { name: 'Dil', nameI18n: { en: 'x'.repeat(41) } }]) await tag(bad.name, bad, 400);
  });

  it('arşivlenen etiket menüden ve katalogdan düşer, geri alınınca ürünleriyle döner; sıra menüye geçer', async () => {
    await patch(id.vegan, { archived: true });
    expect((await k.find('QR'))?.tagIds).toEqual([id.hot]);
    expect((await catalog()).items.find((i: { id: string }) => i.id === k.item).tagIds).toEqual([id.hot]);
    expect((await setTags(k.item, [id.vegan], 400)).body.code).toBe('POS_TAG_INVALID');
    await setTags(k.item, [id.hot]);
    await patch(id.vegan, { archived: false });
    expect((await k.find('QR'))?.tagIds).toEqual([id.vegan, id.hot]);
    await k.api.put('/pos/item-tags/order').send({ businessId: k.businessId, ids: [id.hot, id.vegan] }).expect(200);
    expect((await k.find('QR'))?.tagIds).toEqual([id.hot, id.vegan]);
  });

  it('etiket birçok ürüne birden eklenir ve kaldırılır', async () => {
    const items = async (body: object, status = 200) => (await k.api.post(`/pos/item-tags/${id.unused}/items`).send(body).expect(status)).body;
    expect(await items({ add: [k.item, id.salad] })).toEqual({ added: 2, removed: 0 });
    expect(await items({ add: [k.item, id.salad] })).toEqual({ added: 0, removed: 0 });
    expect((await list()).tags.find((t: { id: string }) => t.id === id.unused).itemCount).toBe(2);
    expect(await items({ remove: [k.item, id.salad] })).toEqual({ added: 0, removed: 2 });
    await items({ add: [b.item] }, 400);
    await items({ add: [randomUUID()] }, 400);
  });

  it('başka hesap, garson ve şube müdürü etiketi değiştiremez; başka işletmenin etiketi ürüne verilemez', async () => {
    const foreign = (await b.api.post('/pos/item-tags').send({ businessId: b.businessId, name: 'Vegan' }).expect(201)).body.id;
    expect((await setTags(k.item, [foreign], 400)).body.code).toBe('POS_TAG_INVALID');
    await b.api.get('/pos/item-tags').query({ businessId: k.businessId }).expect(404);
    await b.api.post('/pos/item-tags').send({ businessId: k.businessId, name: 'Sızma' }).expect(404);
    await b.api.patch('/pos/item-tags/' + id.vegan).send({ name: 'Sızma' }).expect(404);
    await b.api.post(`/pos/item-tags/${id.vegan}/items`).send({ add: [] }).expect(404);
    await k.api.put('/pos/item-tags/order').send({ businessId: k.businessId, ids: [foreign] }).expect(400);
    const waiter = as(app, garson, k.accountId), manager = as(app, mudur, k.accountId);
    await waiter.get('/pos/item-tags').query({ businessId: k.businessId }).expect(403);
    expect((await manager.get('/pos/item-tags').query({ businessId: k.businessId }).expect(200)).body.canEdit).toBe(false);
    await manager.post('/pos/item-tags').send({ businessId: k.businessId, name: 'Müdürün' }).expect(403);
    await manager.patch('/pos/item-tags/' + id.vegan).send({ quick: false }).expect(403);
  });
});
