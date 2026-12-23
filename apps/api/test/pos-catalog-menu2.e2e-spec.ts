import type { INestApplication } from '@nestjs/common';
import { createTestApp, signup, type SignedUp } from './helpers';
import { posKit } from './pos-helpers';

jest.setTimeout(120_000);

/** PNG imzası taşıyan en küçük görsel (sunucu imzaya bakar). */
const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');

describe('menu2: derin kategori ağacı ve yeni katalog alanları', () => {
  let app: INestApplication;
  let a: SignedUp;
  const { api, invite, pairedTerminal, terminal, login } = posKit(() => app, () => a);
  const panel = () => api(a, a);
  const cat = async (name: string, parentId: string | null = null, extra: Record<string, unknown> = {}) =>
    (await panel().post('/pos/menu/categories').send({ businessId: a.businessId, name, parentId, ...extra }).expect(201)).body.id as string;
  const menu = async () => (await panel().get('/pos/menu').query({ businessId: a.businessId }).expect(200)).body;

  beforeAll(async () => {
    app = await createTestApp();
    a = await signup(app, 'Deneme menü iki');
    await panel().put('/modules/POS').send({ enabled: true }).expect(200);
  });
  afterAll(async () => {
    await app?.close();
  });

  it('5 seviyeye kadar kategori açar; 6. seviyeyi, döngüyü ve sınırı aşan taşımayı 400 ile reddeder', async () => {
    const l1 = await cat('Yiyecek');
    const l2 = await cat('Sıcak', l1);
    const l3 = await cat('Çorba', l2);
    const l4 = await cat('Mercimek', l3);
    const l5 = await cat('Süzme', l4);
    const sixth = await panel().post('/pos/menu/categories').send({ businessId: a.businessId, name: 'Altıncı', parentId: l5 }).expect(400);
    expect(sixth.body.code).toBe('POS_CATEGORY_INVALID');
    expect(sixth.body.message).toMatch(/en çok 5 seviye/);

    // Döngü: kategori kendi alt ağacına (ya da kendisine) taşınamaz.
    const loop = await panel().patch('/pos/menu/categories/' + l2).send({ parentId: l4 }).expect(400);
    expect(loop.body.message).toMatch(/kendi alt ağacına/);
    await panel().patch('/pos/menu/categories/' + l3).send({ parentId: l3 }).expect(400);

    // Alt ağacıyla taşıma: l2 (3 seviyelik değil, 4 seviyelik alt ağaç) başka bir 2. seviyenin altına inerse 6 olur.
    const other = await cat('İçecek');
    const otherSub = await cat('Soğuk', other);
    const deep = await panel().patch('/pos/menu/categories/' + l2).send({ parentId: otherSub }).expect(400);
    expect(deep.body.message).toMatch(/6\. seviyeye iner/);
    // Kökün altına taşımak sınırı aşmaz (2 + 3 = 5).
    await panel().patch('/pos/menu/categories/' + l3).send({ parentId: other }).expect(200);

    const m = await menu();
    const byId = new Map<string, { path: string; depth: number; parentId: string | null }>(m.categories.map((c: { id: string }) => [c.id, c]));
    expect(byId.get(l5)).toMatchObject({ path: 'İçecek › Çorba › Mercimek › Süzme', depth: 4 });
    expect(byId.get(l2)).toMatchObject({ path: 'Yiyecek › Sıcak', depth: 2 });

    // Alt kategorisi açık olan kategori arşivlenemez (her seviyede aynı kural).
    await panel().patch('/pos/menu/categories/' + l4).send({ archived: true }).expect(400);
    await panel().patch('/pos/menu/categories/' + l5).send({ archived: true }).expect(200);
    await panel().patch('/pos/menu/categories/' + l4).send({ archived: true }).expect(200);
    // Üstü arşivdeyken alt kategori geri alınamaz.
    await panel().patch('/pos/menu/categories/' + l5).send({ archived: false }).expect(400);
  });

  it('kategori ve ürünün yeni alanlarını yazar, okur ve denetim kaydına geçirir', async () => {
    const root = await cat('Ana yemek', null, { courseNo: 2, showOnQr: false });
    const sub = await cat('Izgara', root, { showOnKiosk: false });
    await panel().post('/pos/menu/categories').send({ businessId: a.businessId, name: 'Hatalı', courseNo: 10 }).expect(400);

    const created = (
      await panel()
        .post('/pos/menu/items')
        .send({
          businessId: a.businessId,
          menuCategoryId: sub,
          name: 'Adana',
          price: 45000,
          description: 'Acılı, közde',
          descriptionI18n: { en: 'Spicy kebab', fr: 'x' },
        })
        .expect(400)
    ).body;
    expect(created.message).toMatch(/Desteklenmeyen dil/);

    const item = (
      await panel()
        .post('/pos/menu/items')
        .send({ businessId: a.businessId, menuCategoryId: sub, name: 'Adana', price: 45000, description: 'Acılı, közde', descriptionI18n: { en: 'Spicy kebab' }, allergens: ['MILK', 'GLUTEN', 'MILK'], calories: 650, favorite: true })
        .expect(201)
    ).body;
    expect(item).toMatchObject({ favorite: true, calories: 650, allergens: ['GLUTEN', 'MILK'], courseNo: null });

    const unknown = await panel().patch('/pos/menu/items/' + item.id).send({ allergens: ['GLUTEN', 'HONEY'] }).expect(400);
    expect(unknown.body.code).toBe('POS_ALLERGEN_UNKNOWN');
    expect(unknown.body.message).toMatch(/HONEY/);
    await panel().patch('/pos/menu/items/' + item.id).send({ calories: 20001 }).expect(400);
    await panel().patch('/pos/menu/items/' + item.id).send({ courseNo: 0 }).expect(400);

    await panel().patch('/pos/menu/items/' + item.id).send({ courseNo: 3, favorite: false, allergens: ['SESAME'], description: '' }).expect(200);
    await panel().patch('/pos/menu/categories/' + sub).send({ showOnKiosk: true, showOnQr: false, courseNo: 1 }).expect(200);

    const m = await menu();
    expect(m.categories.find((c: { id: string }) => c.id === root)).toMatchObject({ courseNo: 2, showOnQr: false, showOnKiosk: true });
    expect(m.categories.find((c: { id: string }) => c.id === sub)).toMatchObject({ courseNo: 1, showOnQr: false, showOnKiosk: true, path: 'Ana yemek › Izgara', depth: 2 });
    expect(m.items.find((i: { id: string }) => i.id === item.id)).toMatchObject({
      courseNo: 3,
      favorite: false,
      description: null,
      descriptionI18n: { en: 'Spicy kebab' },
      allergens: ['SESAME'],
      calories: 650,
      kioskImageUrl: null,
    });

    const log = (await panel().get('/audit-trail').query({ entityId: item.id }).expect(200)).body;
    const rows: { action: string; meta: { changes?: Record<string, { before: unknown; after: unknown }> } }[] = log.items;
    const upd = rows.find((r) => r.action === 'pos.item_updated' && r.meta?.changes);
    expect(upd?.meta.changes).toMatchObject({ courseNo: { before: null, after: 3 }, favorite: { before: true, after: false }, allergens: { before: ['GLUTEN', 'MILK'], after: ['SESAME'] } });
  });

  it('alerjen ve kalori kasanın satış paketine girer; girilmemiş bilgi alan olarak gitmez', async () => {
    const c = await cat('Kasa bilgisi');
    const add = async (name: string, extra: Record<string, unknown> = {}) =>
      (await panel().post('/pos/menu/items').send({ businessId: a.businessId, menuCategoryId: c, name, price: 5000, ...extra }).expect(201)).body.id as string;
    const full = await add('Tahinli', { allergens: ['SESAME', 'GLUTEN'], calories: 410 });
    const zero = await add('Soda', { calories: 0 });
    const blank = await add('Bilgisiz');

    const till = await pairedTerminal(a, a.branchId);
    const manager = await invite('İşletme Yöneticisi', [{ businessId: a.businessId }], 'Deneme Yönetici');
    await panel().put('/pos/staff/' + manager.membershipId + '/pin').send({ pin: '8642' }).expect(200);
    const session = await login(till.deviceToken, manager.membershipId, '8642');
    const t = terminal(till.deviceToken, session);
    const first = await t.get('/pos/menu/terminal').expect(200);
    const find = (body: { items: { id: string }[] }, id: string) => body.items.find((i) => i.id === id)!;
    expect(find(first.body, full)).toMatchObject({ allergens: ['GLUTEN', 'SESAME'], calories: 410 });
    expect(find(first.body, zero)).toMatchObject({ calories: 0 });
    expect(find(first.body, zero)).not.toHaveProperty('allergens');
    expect(find(first.body, blank)).not.toHaveProperty('allergens');
    expect(find(first.body, blank)).not.toHaveProperty('calories');

    // Yalnız alerjen değişse de kasa eski paketle kalmaz.
    await t.get('/pos/menu/terminal').set('If-None-Match', first.headers.etag).expect(304);
    await panel().patch('/pos/menu/items/' + blank).send({ allergens: ['NUTS'] }).expect(200);
    const second = await t.get('/pos/menu/terminal').set('If-None-Match', first.headers.etag).expect(200);
    expect(find(second.body, blank)).toMatchObject({ allergens: ['NUTS'] });
  });

  it('konaklama (gece) birimi: menü ürünü olamaz, ürün olarak yazılır', async () => {
    const c = await cat('Odalar');
    await panel().post('/pos/menu/items').send({ businessId: a.businessId, menuCategoryId: c, name: 'Suit', price: 300000, saleUnit: 'NIGHT' }).expect(400);
    await panel().post('/pos/menu/items').send({ businessId: a.businessId, menuCategoryId: c, name: 'Paket oda', price: 300000, saleUnit: 'LODGING', kind: 'SET' }).expect(400);
    const room = (await panel().post('/pos/menu/items').send({ businessId: a.businessId, menuCategoryId: c, name: 'Suit', price: 300000, saleUnit: 'LODGING' }).expect(201)).body;
    expect(room.saleUnit).toBe('LODGING');
  });

  it('kiosk görselini ürün görselinden ayrı yükler ve kaldırır', async () => {
    const c = await cat('Tatlı');
    const item = (await panel().post('/pos/menu/items').send({ businessId: a.businessId, menuCategoryId: c, name: 'Künefe', price: 22000 }).expect(201)).body;
    const up = await panel().post(`/pos/menu/items/${item.id}/kiosk-image`).attach('file', PNG, { filename: 'k.png', contentType: 'image/png' }).expect(200);
    expect(up.body.kioskImageUrl).toMatch(/^\/pos\/images\//);
    await panel().post(`/pos/menu/items/${item.id}/kiosk-image`).attach('file', Buffer.from('düz metin'), { filename: 'k.png', contentType: 'image/png' }).expect(400);
    let m = await menu();
    expect(m.items.find((i: { id: string }) => i.id === item.id)).toMatchObject({ kioskImageUrl: up.body.kioskImageUrl, imageUrl: null });
    await panel().delete(`/pos/menu/items/${item.id}/kiosk-image`).expect(200);
    m = await menu();
    expect(m.items.find((i: { id: string }) => i.id === item.id).kioskImageUrl).toBeNull();
  });

  it('dışa aktarma çok seviyeli yolu ve yeni sütunları yazar; içe aktarma yolu geri okur', async () => {
    const root = await cat('Kahvaltı');
    const l2 = await cat('Serpme', root);
    const l3 = await cat('Peynirler', l2);
    await panel().post('/pos/menu/items').send({ businessId: a.businessId, menuCategoryId: l3, name: 'Ezine', price: 9000, allergens: ['MILK'], calories: 120, courseNo: 1, favorite: true, description: 'Tam yağlı' }).expect(201);
    const csv = (await panel().get('/pos/menu/export').query({ businessId: a.businessId, format: 'csv' }).expect(200)).text;
    const lines = csv.replace(/^\uFEFF/, '').split(/\r?\n/);
    const head = lines[0].split(';');
    const row = lines.find((l) => l.includes('Ezine'))!.split(';');
    const col = (h: string) => row[head.indexOf(h)]?.replace(/^"|"$/g, '');
    expect([col('Üst kategori'), col('Alt kategori'), col('Alerjenler'), col('Kalori (kcal)'), col('Servis sırası'), col('Favori'), col('Açıklama')]).toEqual(['Kahvaltı', 'Serpme > Peynirler', 'Süt (laktoz dahil)', '120', '1', 'Evet', 'Tam yağlı']);

    const dry = (
      await panel()
        .post('/pos/menu/items-import')
        .send({ businessId: a.businessId, dryRun: false, rows: [{ row: 2, category: 'Kahvaltı', subCategory: 'Serpme > Peynirler > Keçi', name: 'Keçi peyniri', price: '95' }] })
        .expect(200)
    ).body;
    expect(dry.rows[0]).toMatchObject({ status: 'create', category: 'Kahvaltı › Serpme › Peynirler › Keçi' });
    const m = await menu();
    const keci = m.categories.find((c: { name: string }) => c.name === 'Keçi');
    expect(keci).toMatchObject({ parentId: l3, depth: 4 });
  });
});
