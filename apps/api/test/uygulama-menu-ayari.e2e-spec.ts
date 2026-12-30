/** Üye uygulamasına özel menü ayarı: gel-al anahtarı, görsel, fiyat kaynağı ve üründe görünürlük. */
import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { ContentKit, contentKit } from './qr-icerik-kit';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(240_000);

describe('Üye uygulaması menü ayarı', () => {
  let app: INestApplication, db: Client, k: ContentKit, b: DeliveryKit, garson: string;
  const put = async (body: object, status = 200) => (await k.api.put(k.panel + '/app').send(body).expect(status)).body;

  const listed = async () => (await k.http().get('/mobile-app/branches').set('x-app-token', k.appToken).expect(200)).body.items.find((x: { id: string }) => x.id === k.branchId).pickup;

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    k = await contentKit(app, db, 'Uygulama menüsü');
    b = await deliveryKit(app, 'Öteki işletme');
    garson = (await k.kit.invite('Personel', [{ branchId: k.branchId }], 'Ayarsız Garson')).token;
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('ayar yokken davranış bugünkü gibidir; bayrak ve varsayılanlar döner', async () => {
    expect((await k.api.get(k.panel).expect(200)).body.acceptsAppSettings).toBe(true);
    expect((await k.api.get(k.panel + '/app').expect(200)).body).toMatchObject({ pickup: true, hideImages: false, priceSource: null, discounts: [] });
    expect(await listed()).toBe(true);
    expect((await k.send('APP', 'order')).status).toBe('PENDING');
  });

  it('gel-al anahtarı kapanınca menü, hesap ve sipariş sunucuda reddedilir; verilmiş sipariş, telefon ve QR etkilenmez', async () => {
    const { ticketToken } = await k.page('APP');
    const body = { session: randomUUID(), ticketToken, requestId: randomUUID(), lines: [k.line] };
    const call = (kind: string, dto: object) => k.http().post(`/mobile-app/pickup/${k.branchId}/${kind}`).set('x-member-session', k.memberSession).send(dto);
    const placed = (await call('order', body).expect(201)).body;
    await put({ pickup: false });
    expect(await listed()).toBe(false);
    const menu = await k.http().get('/mobile-app/pickup/' + k.branchId).set('x-member-session', k.memberSession).expect(403);
    expect(menu.body.code).toBe('APP_PICKUP_OFF');
    for (const kind of ['quote', 'order']) expect((await call(kind, { ...body, requestId: randomUUID() }).expect(403)).body.code).toBe('APP_PICKUP_OFF');
    expect((await call('order', body).expect(201)).body.id).toBe(placed.id);
    await k.post('/orders', k.order());
    expect((await k.page('QR')).items).toHaveLength(1);
    await k.save('/menu', k.menu);
    expect((await k.api.get(k.panel + '/app').expect(200)).body.pickup).toBe(false);
    await put({ pickup: null });
    await k.send('APP', 'order');
  });

  it('görsel gizlenince uygulama menüsünde görsel yoktur, QR menü ve kioskta durur', async () => {
    const url = await k.upload();
    const key = url.replace('/pos/images/', 'pos-items/');
    await db.query('UPDATE pos_menu_items SET image_key=$2 WHERE id=$1', [k.item, key]);
    await k.save('/menu', { ...k.menu, logo: url, cover: url });
    expect((await k.find('APP'))?.imageUrl).toBe(url);
    await put({ hideImages: true });
    expect(JSON.stringify(await k.page('APP'))).not.toContain('/pos/images/');
    for (const s of ['QR', 'KIOSK'] as const) expect((await k.find(s))?.imageUrl).toBe(url);
    await put({ hideImages: false });
    expect((await k.find('APP'))?.imageUrl).toBe(url);
    await k.save('/menu', k.menu);
  });

  it('uygulamanın fiyat kaynağı ayrı seçilir; menü, hesap ve adisyon aynıdır', async () => {
    await k.save('/prices', { channel: 'TAKEAWAY', target: 'item:' + k.item, price: 7700 });
    await put({ priceSource: 'TAKEAWAY' });
    expect((await k.find('APP'))?.price).toBe(7700);
    expect((await k.send('APP', 'quote')).total).toBe(7700);
    await k.send('APP', 'order');
    expect((await k.written()).unit_price).toBe(7700);
    expect((await k.find('QR'))?.price).toBe(10000);
    await put({ priceSource: 'GETIR' }, 400);
    await put({ priceSource: null });
    expect((await k.find('APP'))?.price).toBe(10000);
  });

  describe('uygulamadan gel-al indirimi', () => {
    const rule = (target: string, percentBp: number) => ({ target, percentBp });
    const set = (target: string, percentBp: number | null) => put({ discount: { target, percentBp } });
    afterEach(async () => {
      for (const r of (await k.api.get(k.panel + '/app').expect(200)).body.discounts) await set(r.target, null);
      await put({ priceSource: null });
    });

    it('ürüne verilen yüzde menüde, hesapta ve adisyonda aynıdır; normal fiyat yanında döner, QR menü ve kiosk değişmez', async () => {
      expect(await set('item:' + k.item, 1500)).toMatchObject({ discounts: [rule('item:' + k.item, 1500)] });
      expect(await k.find('APP')).toMatchObject({ price: 8500, discount: 1500 });
      expect((await k.send('APP', 'quote')).total).toBe(8500);
      await k.send('APP', 'order');
      expect((await k.written()).unit_price).toBe(8500);
      for (const s of ['QR', 'KIOSK'] as const) expect(await k.find(s)).toMatchObject({ price: 10000, discount: 0 });
      await set('item:' + k.item, null);
      expect(await k.find('APP')).toMatchObject({ price: 10000, discount: 0 });
    });

    it('indirim seçilen fiyat kaynağının üstüne uygulanır', async () => {
      await k.save('/prices', { channel: 'TAKEAWAY', target: 'item:' + k.item, price: 7700 });
      await put({ priceSource: 'TAKEAWAY', discount: rule('item:' + k.item, 1000) });
      expect(await k.find('APP')).toMatchObject({ price: 6930, discount: 770 });
      await k.send('APP', 'order');
      expect((await k.written()).unit_price).toBe(6930);
      await k.save('/prices', { channel: 'TAKEAWAY', target: 'item:' + k.item, price: null });
    });

    it('kategori indirimi alt kategoriye de geçer; en yakın kategori, sonra ürünün kendi oranı üstün gelir, sıfır indirimsiz bırakır', async () => {
      const category = async (body: object) => (await k.api.post('/pos/menu/categories').send({ businessId: k.businessId, ...body }).expect(201)).body.id as string;
      const root = await category({ name: 'Tatlılar' }), leaf = await category({ name: 'Sütlü', parentId: root });
      const id = (await k.api.post('/pos/menu/items').send({ businessId: k.businessId, name: 'Sütlaç', price: 2000, menuCategoryId: leaf }).expect(201)).body.id;
      const price = async () => (await k.find('APP', id))?.price;
      await set('category:' + root, 1000);
      expect(await price()).toBe(1800);
      expect((await k.find('APP'))?.price).toBe(10000);
      await set('category:' + leaf, 2000);
      expect(await price()).toBe(1600);
      await set('item:' + id, 0);
      expect(await price()).toBe(2000);
    });

    it('her istek tek hedefi değiştirir: eski ekrandan eklenen indirim, bu sırada kaldırılmış olanı geri getirmez', async () => {
      const other = (await k.api.post('/pos/menu/items').send({ businessId: k.businessId, name: 'Su', price: 1000 }).expect(201)).body.id as string;
      await set('item:' + k.item, 5000);
      await set('item:' + k.item, null);
      expect((await set('item:' + other, 2000)).discounts).toEqual([rule('item:' + other, 2000)]);
      expect((await k.find('APP'))?.price).toBe(10000);
      // Aynı anda gelen iki değişiklik birbirini ezmez.
      await Promise.all([set('item:' + k.item, 1000), set('item:' + other, 3000)]);
      const now = (await k.api.get(k.panel + '/app').expect(200)).body.discounts;
      expect(now).toHaveLength(2);
      expect(now).toEqual(expect.arrayContaining([rule('item:' + k.item, 1000), rule('item:' + other, 3000)]));
    });

    it('başka işletmenin ürünü, bilinmeyen hedef, bütün liste ve sınır dışı oran reddedilir', async () => {
      await put({ discount: rule('item:' + b.item, 1000) }, 400);
      await put({ discount: rule('option:' + k.item, 1000) }, 400);
      await put({ discounts: [rule('item:' + k.item, 1000)] }, 400);
      for (const bp of [-1, 9001, 10.5]) await put({ discount: rule('item:' + k.item, bp) }, 400);
      expect((await k.find('APP'))?.price).toBe(10000);
    });
  });

  it('uygulamada gizlenen ürün uygulamada görünmez ve sipariş edilemez, QR menü ve kioskta kalır', async () => {
    await k.save('/menu', { ...k.menu, products: [k.product({ showOnApp: false })] });
    expect(await k.find('APP')).toBeUndefined();
    for (const kind of ['quote', 'order'] as const) await k.send('APP', kind, [k.line], 400);
    for (const s of ['QR', 'KIOSK'] as const) {
      const row = await k.find(s);
      expect(row?.name).toBe('Örnek ürün');
      expect(row).not.toHaveProperty('showOnApp');
      await k.send(s, 'order');
    }
    // Alanı göndermeyen eski ekran seçimi bozmaz.
    await k.save('/menu', { ...k.menu, products: [k.product({ description: 'Yeni açıklama' })] });
    expect(await k.find('APP')).toBeUndefined();
    expect((await k.find('QR'))?.description).toBe('Yeni açıklama');
    // null: yine QR menüdeki ayar geçer.
    await k.save('/menu', { ...k.menu, products: [k.product({ showOnApp: null })] });
    expect(await k.find('APP')).toBeDefined();
    await k.save('/menu', { ...k.menu, products: [k.product({ hidden: true })] });
    for (const s of ['QR', 'KIOSK', 'APP'] as const) expect(await k.find(s)).toBeUndefined();
    await k.save('/menu', { ...k.menu, products: [k.product({ hidden: true, showOnApp: true })] });
    expect(await k.find('QR')).toBeUndefined();
    await k.send('APP', 'order');
    await k.save('/menu', k.menu);
  });

  it('kategori yalnız uygulamada kapatılır; alt kategorideki ürün de gizlenir, kopya ayarı taşır', async () => {
    const category = async (body: object) => (await k.api.post('/pos/menu/categories').send({ businessId: k.businessId, ...body }).expect(201)).body.id as string;
    const root = await category({ name: 'İçecekler' }), leaf = await category({ name: 'Sıcak', parentId: root });
    const tea = (await k.api.post('/pos/menu/items').send({ businessId: k.businessId, name: 'Uygulama çayı', price: 500, menuCategoryId: leaf }).expect(201)).body.id;
    const line = { menuItemId: tea, quantity: 1 };
    const patch = (body: object) => k.api.patch('/pos/menu/categories/' + root).send(body).expect(200);
    expect(await k.find('APP', tea)).toBeDefined();
    await patch({ showOnApp: false });
    expect(await k.find('APP', tea)).toBeUndefined();
    await k.send('APP', 'order', [line], 400);
    expect(await k.find('QR', tea)).toBeDefined();
    const cats = (await k.api.get('/pos/menu').query({ businessId: k.businessId }).expect(200)).body.categories;
    expect(cats.map((c: { id: string; showOnApp: boolean | null }) => [c.id === root, c.showOnApp])).toEqual(expect.arrayContaining([[true, false], [false, null]]));
    const copy = (await k.api.post(`/pos/menu/categories/${root}/copy`).send({ withItems: false }).expect(201)).body;
    expect(copy.showOnApp).toBe(false);
    await patch({ showOnApp: null, showOnQr: false });
    expect(await k.find('APP', tea)).toBeUndefined();
    await patch({ showOnApp: true });
    expect(await k.find('APP', tea)).toBeDefined();
    expect(await k.find('QR', tea)).toBeUndefined();
    await patch({ showOnApp: null, showOnQr: true });
  });

  it('uygulamanın "yeni dene" önerisi gizlenen ürünü göstermez', async () => {
    const source = (await db.query(`INSERT INTO sales_sources (id, account_id, business_id, name, kind, updated_at) VALUES (gen_random_uuid(), $1, $2, 'Öneri kaynağı', 'FILE', now()) RETURNING id`, [k.accountId, k.businessId])).rows[0].id;
    const sale = (await db.query(`INSERT INTO sales (id, account_id, business_id, branch_id, source_id, external_id, sold_at, total, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, 'oneri-1', now() AT TIME ZONE 'UTC', 1000, now()) RETURNING id`, [k.accountId, k.businessId, k.branchId, source])).rows[0].id;
    await db.query(`INSERT INTO sale_items (id, account_id, sale_id, name, quantity, unit_price, total) VALUES (gen_random_uuid(), $1, $2, 'Örnek ürün', 5, 200, 1000)`, [k.accountId, sale]);
    const discover = async () => (await k.http().get('/mobile-app/extras').set('x-member-session', k.memberSession).expect(200)).body.suggestions.discover.map((d: { name: string }) => d.name);
    expect(await discover()).toContain('Örnek ürün');
    await k.save('/menu', { ...k.menu, products: [k.product({ showOnApp: false })] });
    expect(await discover()).not.toContain('Örnek ürün');
    await k.save('/menu', k.menu);
  });

  it('yalnız değişen ayar denetim izine yazılır; başka hesap ve yetkisiz üye ulaşamaz', async () => {
    const before = (await k.audits('pos.app_menu_settings')).length;
    await put({ pickup: true, hideImages: false });
    expect(await k.audits('pos.app_menu_settings')).toHaveLength(before);
    await put({ hideImages: true });
    expect((await k.audits('pos.app_menu_settings')).at(-1)).toMatchObject({ changed: ['hideImages'] });
    await put({ hideImages: null });
    await b.api.get(k.panel + '/app').expect(404);
    await b.api.put(k.panel + '/app').send({ pickup: false }).expect(404);
    await k.http().put(k.panel + '/app').set('Authorization', 'Bearer ' + garson).set('x-account-id', k.accountId).send({ pickup: false }).expect(403);
  });
});
