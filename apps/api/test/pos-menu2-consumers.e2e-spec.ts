/**
 * menu2 tüketen taraf: QR/kioskta kategori görünürlüğü (M22, ata zinciriyle),
 * derin kategori yolu (M11), katalog açıklama/alerjen/kalori geri düşüşü (M31),
 * kiosk görseli (M40), varsayılan marş (M23) ve fişte gece birimi (M26).
 */
import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import request from 'supertest';
import { defaults } from '../src/pos/delivery/settings';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp, kitchenSetup } from './pos6-kit';

jest.setTimeout(180000);

describe('menu2 · QR, kiosk ve adisyonda yeni katalog alanları', () => {
  let app: INestApplication, db: Client, a: DeliveryKit;
  let tableId: string, token: string;
  const id: Record<string, string> = {};
  const session = randomUUID();
  const menu = { ...defaults.qr, published: true, orders: true, kiosk: true, direct: true };
  const guest = (path: string, body: object, status = 201) =>
    request(app.getHttpServer()).post('/pos/qr/' + path).set('x-menu-token', token).send({ session, ...body }).expect(status);
  const page = async () => (await request(app.getHttpServer()).get('/pos/qr').set('x-menu-token', token).expect(200)).body;
  const category = async (name: string, parentId?: string) =>
    (await a.api.post('/pos/menu/categories').send({ businessId: a.businessId, name, ...(parentId ? { parentId } : {}) }).expect(201)).body.id as string;
  const item = async (name: string, menuCategoryId?: string, extra: object = {}) =>
    (await a.api.post('/pos/menu/items').send({ businessId: a.businessId, name, price: 1000, taxRateBp: 1000, ...(menuCategoryId ? { menuCategoryId } : {}), ...extra }).expect(201)).body.id as string;
  async function kioskDevice() {
    const t = await a.kit.pairedTerminal(a.owner, a.branchId, 'KIOSK');
    const profile = (await a.api.post('/pos/terminal-profiles').send({ businessId: a.businessId, name: 'Kiosk', role: 'KIOSK' }).expect(201)).body;
    await a.api.patch('/pos/terminals/' + t.id).send({ profileId: profile.id }).expect(200);
    return a.kit.terminal(t.deviceToken);
  }

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    a = await deliveryKit(app, 'Örnek menu2');
    tableId = await a.table();
    const stationId = (await a.api.post('/pos/stations').send({ businessId: a.businessId, name: 'Hazırlık', isDefault: true }).expect(201)).body.id;
    await a.api.post('/pos/printers').send({ branchId: a.branchId, name: 'Hazırlık', kind: 'KDS', connection: 'NONE', stationId }).expect(201);
    await a.save('/menu', menu);
    token = (await a.api.get(a.panel).expect(200)).body.links.find((l: { id: string }) => l.id === tableId).url.split('#')[1];
    // İçecekler › Sıcak › Kahve (3 seviye); Gizli › Alt (QR'de kapalı); Kiosk dışı (yalnız kioskta kapalı).
    id.drinks = await category('İçecekler');
    id.hot = await category('Sıcak', id.drinks);
    id.coffee = await category('Kahve', id.hot);
    id.secret = await category('Gizli');
    id.secretSub = await category('Gizli alt', id.secret);
    id.noKiosk = await category('Kiosk dışı');
    await db.query('UPDATE pos_menu_categories SET show_on_qr = false WHERE id = $1', [id.secret]);
    await db.query('UPDATE pos_menu_categories SET show_on_kiosk = false WHERE id = $1', [id.noKiosk]);
    id.latte = await item('Latte', id.coffee);
    id.hidden = await item('Gizli ürün', id.secretSub);
    id.counter = await item('Kasada satılır', id.noKiosk);
    await db.query(
      `UPDATE pos_menu_items SET description = 'Katalog açıklaması', description_i18n = '{"en":"Catalog text"}', allergens = ARRAY['GLUTEN','MILK'], calories = 120,
       image_key = 'pos-items/x/ana.webp', kiosk_image_key = 'pos-items/x/kiosk.webp' WHERE id = $1`, [id.latte]);
    await a.t.post('/pos/tickets').send({ tableId, clientOpId: randomUUID() }).expect(200);
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('M22/M11 · QR\'de kapalı kategori ve bütün alt ağacı listelenmez, siparişte ve teklifte reddedilir; ürün kategori yoluyla gelir', async () => {
    const m = await page();
    const ids = m.items.map((i: { id: string }) => i.id);
    expect(ids).not.toContain(id.hidden);
    expect(ids).toContain(id.counter);
    expect(m.items.find((i: { id: string }) => i.id === id.latte).categoryPath).toEqual(['İçecekler', 'Sıcak', 'Kahve']);
    const dto = { ticketToken: m.ticketToken, requestId: randomUUID(), lines: [{ menuItemId: id.hidden, quantity: 1 }] };
    await guest('quote', dto, 400);
    await guest('order', dto, 400);
    await guest('visit', { itemId: id.hidden }, 400);
    // Ata açılınca alt kategorinin ürünü görünür ve sipariş edilebilir.
    await db.query('UPDATE pos_menu_categories SET show_on_qr = true WHERE id = $1', [id.secret]);
    expect((await page()).items.map((i: { id: string }) => i.id)).toContain(id.hidden);
    expect((await guest('quote', { ...dto, requestId: randomUUID() })).body.total).toBe(1000);
    await db.query('UPDATE pos_menu_categories SET show_on_qr = false WHERE id = $1', [id.secret]);
    // Ürün bazındaki şube QR gizlemesi korunur.
    await a.save('/menu', { ...menu, products: [{ itemId: id.counter, hidden: true, rank: 1, description: '', allergens: '' }] });
    expect((await page()).items.map((i: { id: string }) => i.id)).not.toContain(id.counter);
    await a.save('/menu', menu);
  });

  it('M31 · şube metni boşsa katalogdaki açıklama, çeviri, alerjen kodları ve kalori; doluysa şube metni', async () => {
    let latte = (await page()).items.find((i: { id: string }) => i.id === id.latte);
    expect(latte).toMatchObject({ description: 'Katalog açıklaması', descriptions: { en: 'Catalog text' }, allergenCodes: ['GLUTEN', 'MILK'], calories: 120, imageUrl: '/pos/images/x/ana.webp' });
    expect(latte.allergens).toBeUndefined();
    await a.save('/menu', { ...menu, products: [{ itemId: id.latte, hidden: false, rank: 1, description: 'Şube metni', allergens: 'Süt', calories: 90 }] });
    latte = (await page()).items.find((i: { id: string }) => i.id === id.latte);
    expect(latte).toMatchObject({ description: 'Şube metni', allergens: 'Süt', calories: 90 });
    expect(latte).not.toHaveProperty('descriptions');
    expect(latte).not.toHaveProperty('allergenCodes');
    await a.save('/menu', menu);
  });

  it('M22/M40 · kiosk ayrı bayrağa bakar ve kiosk görselini kullanır', async () => {
    const kiosk = await kioskDevice();
    const m = (await kiosk.get('/pos/qr/kiosk').expect(200)).body;
    const ids = m.items.map((i: { id: string }) => i.id);
    expect(ids).not.toContain(id.counter);
    // QR'de kapalı kategori kioskta açık.
    expect(ids).toContain(id.hidden);
    expect(m.items.find((i: { id: string }) => i.id === id.latte).imageUrl).toBe('/pos/images/x/kiosk.webp');
    const dto = { session: m.session, ticketToken: m.ticketToken, requestId: randomUUID(), lines: [{ menuItemId: id.counter, quantity: 1 }] };
    await kiosk.post('/pos/qr/kiosk/quote').send(dto).expect(400);
    await kiosk.post('/pos/qr/kiosk/order').send(dto).expect(400);
  });
});

describe('M23 · varsayılan marş', () => {
  let app: INestApplication, db: Client;
  let S: Awaited<ReturnType<typeof kitchenSetup>>;
  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    S = await kitchenSetup(app, 'Marş varsayılanı');
    await S.printer('Sıcak yazıcı', { stationId: await S.station('Sıcak', { isDefault: true }) });
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('ürünün servis sırası, yoksa en yakın atanınki; marş sistemi kapalıyken ya da masasız adisyonda atanmaz; sonra değiştirilebilir', async () => {
    const mains = await S.category('Ana yemekler');
    const grill = await S.category('Izgara', mains);
    const kebab = await S.item({ name: 'Kebap', price: 30000, menuCategoryId: grill });
    const soup = await S.item({ name: 'Çorba', price: 8000, menuCategoryId: grill });
    const tea = await S.item({ name: 'Çay', price: 2000 });
    await db.query('UPDATE pos_menu_categories SET course_no = 2 WHERE id = $1', [mains]);
    await db.query('UPDATE pos_menu_items SET course_no = 1 WHERE id = $1', [soup]);
    const lineCourses = async (ticketId: string) => Object.fromEntries((await db.query('SELECT menu_item_id, course FROM pos_ticket_lines WHERE ticket_id = $1 AND parent_line_id IS NULL', [ticketId])).rows.map((r) => [r.menu_item_id, r.course]));

    // Marş sistemi kapalı: hiçbir kaleme marş atanmaz.
    let t = await S.ticket(S.W(), [kebab, soup], { table: 'M1', save: false });
    expect(await lineCourses(t.id)).toEqual({ [kebab]: null, [soup]: null });

    await S.printSettings({ coursesEnabled: true });
    t = await S.ticket(S.W(), [kebab, soup, tea], { table: 'M2', save: false });
    expect(await lineCourses(t.id)).toEqual({ [kebab]: 2, [soup]: 1, [tea]: null });
    // Masasız (hızlı satış) adisyonda marş işlemez.
    const quick = await S.ticket(S.W(), [kebab], { save: false });
    expect(await lineCourses(quick.id)).toEqual({ [kebab]: null });
    // Kullanıcı varsayılanı değiştirebilir.
    const kebabLine = t.lines.find((l: { menuItemId: string }) => l.menuItemId === kebab).id;
    t = (await S.cmd(S.W(), t, { type: 'ASSIGN_COURSE', lineIds: [kebabLine], course: 3 })).ticket;
    expect((await lineCourses(t.id))[kebab]).toBe(3);
  });
});
