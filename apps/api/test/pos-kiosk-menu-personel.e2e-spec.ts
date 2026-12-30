/**
 * Kioska özel menü (menü görünümü, saatine göre sırayla) ve kioskta personel
 * siparişi: adisyon işletmenin kendi türüyle işaretlenir, fiyatı değişmez.
 */
import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';

import { defaults } from '../src/pos/delivery/settings';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(180000);

describe('Kioska özel menü ve personel siparişi', () => {
  let app: INestApplication, db: Client, a: DeliveryKit, b: DeliveryKit;
  let kiosk: ReturnType<DeliveryKit['kit']['terminal']>;
  const id: Record<string, string> = {};
  const path = '/pos/qr/kiosk';
  const menu = async () => (await kiosk.get(path).expect(200)).body;
  const names = async () => (await menu()).items.map((i: { name: string }) => i.name).sort();
  const setKiosk = async (dto: object, status = 200) => (await a.api.put(a.panel + '/kiosk').send(dto).expect(status)).body;
  const choices = async () => (await a.api.get(a.panel + '/kiosk/choices').expect(200)).body;
  const category = async (name: string) => (await a.api.post('/pos/menu/categories').send({ businessId: a.businessId, name }).expect(201)).body.id as string;
  const item = async (name: string, menuCategoryId: string) =>
    (await a.api.post('/pos/menu/items').send({ businessId: a.businessId, name, price: 1000, taxRateBp: 1000, menuCategoryId }).expect(201)).body.id as string;
  const view = async (k: DeliveryKit, name: string, extra: object = {}) =>
    (await k.api.post(k.panel + '/qr-menu/views').send({ name, active: true, categoryIds: [], itemIds: [], areaIds: [], tableIds: [], days: [], ...extra }).expect(201)).body.id as string;
  const send = async (menuItemId: string, extra: object = {}, status = 201, kind = 'order') => {
    const m = await menu();
    return (await kiosk.post(path + '/' + kind).send({ session: m.session, ticketToken: m.ticketToken, requestId: randomUUID(), lines: [{ menuItemId, quantity: 1 }], ...extra }).expect(status)).body;
  };
  const lastTicket = async () => (await db.query('SELECT id, type_name, order_type FROM pos_tickets WHERE branch_id = $1 ORDER BY opened_at DESC LIMIT 1', [a.branchId])).rows[0];

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    a = await deliveryKit(app, 'Kiosk menü A');
    b = await deliveryKit(app, 'Kiosk menü B');
    const stationId = (await a.api.post('/pos/stations').send({ businessId: a.businessId, name: 'Mutfak', isDefault: true }).expect(201)).body.id;
    await a.api.post('/pos/printers').send({ branchId: a.branchId, name: 'Mutfak', kind: 'KDS', connection: 'NONE', stationId }).expect(201);
    await a.save('/menu', { ...defaults.qr, published: true, orders: true, kiosk: true, direct: true });
    id.food = await category('Yemekler');
    id.drinks = await category('İçecekler');
    id.burger = await item('Burger', id.food);
    id.cola = await item('Kola', id.drinks);
    const t = await a.kit.pairedTerminal(a.owner, a.branchId, 'KIOSK');
    const profile = (await a.api.post('/pos/terminal-profiles').send({ businessId: a.businessId, name: 'Kiosk', role: 'KIOSK' }).expect(201)).body;
    await a.api.patch('/pos/terminals/' + t.id).send({ profileId: profile.id }).expect(200);
    kiosk = a.kit.terminal(t.deviceToken);
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('kioska seçilen ilk açık menü gösterilir ve sipariş yalnız ondan alınır; seçim yoksa bütün menü açıktır', async () => {
    const all = await names();
    expect(all).toEqual(expect.arrayContaining(['Burger', 'Kola']));
    const today = (await db.query("SELECT extract(isodow FROM now() AT TIME ZONE 'Europe/Istanbul')::int AS d")).rows[0].d as number;
    const other = await view(a, 'Başka gün', { categoryIds: [id.food], days: [(today + 2) % 7 + 1] });
    const drinks = await view(a, 'Kiosk içecek', { categoryIds: [id.drinks] });
    const saved = await setKiosk({ menuIds: [other, drinks] });
    expect(saved.menuIds).toEqual([other, drinks]);
    expect((await choices()).menus).toEqual(expect.arrayContaining([{ id: other, name: 'Başka gün' }, { id: drinks, name: 'Kiosk içecek' }]));
    expect(await names()).toEqual(['Kola']);
    await send(id.cola);
    await send(id.burger, {}, 400);
    await send(id.burger, {}, 400, 'quote');
    // Hiçbiri şu an açık değilse ya da kaldırıldıysa kiosk boş kalmaz.
    await setKiosk({ menuIds: [other] });
    expect(await names()).toEqual(all);
    await setKiosk({ menuIds: [drinks] });
    await a.api.post(a.panel + '/qr-menu/views/' + drinks + '/archive').expect(200);
    expect(await names()).toEqual(all);
    expect((await a.api.get(a.panel + '/kiosk').expect(200)).body.menuIds).toEqual([]);
  });

  it('başka şubenin menüsü kioska bağlanamaz', async () => {
    expect((await setKiosk({ menuIds: [await view(b, 'Yabancı')] }, 400)).code).toBe('POS_KIOSK_REFERENCE');
  });

  it('personel siparişi yalnız ayar açıkken seçilir; adisyon türüyle işaretlenir, fiyatı müşterininkiyle aynıdır', async () => {
    await setKiosk({ staffOrderType: 'Personel' }, 400);
    await a.api.put('/pos/settings').send({ businessId: a.businessId, settings: { orderTypes: ['Personel'] } }).expect(200);
    // Personel türüne bağlı ucuz liste kioskta uygulanmaz: seçimi yapanın kim olduğu bilinmez.
    const list = (await db.query(`INSERT INTO pos_price_lists (id, account_id, business_id, name, order_types, updated_by_name)
      SELECT gen_random_uuid(), account_id, id, 'Personel', '{Personel}', 'Test' FROM businesses WHERE id = $1 RETURNING id, account_id`, [a.businessId])).rows[0];
    await db.query('INSERT INTO pos_price_list_prices (id, account_id, list_id, target, price) VALUES (gen_random_uuid(), $1, $2, $3, 100)', [list.account_id, list.id, 'item:' + id.burger]);

    await setKiosk({ staffOrderType: 'personel', askPlace: false });
    expect((await menu()).kioskSettings?.staffOrder).toBeUndefined();
    const saved = await setKiosk({ askPlace: true });
    expect(saved).toMatchObject({ staffOrderType: 'Personel' });
    expect((await choices()).orderTypes).toEqual(['Personel']);
    expect((await menu()).kioskSettings).toMatchObject({ askPlace: true, staffOrder: true });

    expect(await send(id.burger, { place: 'STAFF' }, 201, 'quote')).toMatchObject({ total: 1000 });
    await send(id.burger, { place: 'STAFF' });
    const t = await lastTicket();
    expect(t).toMatchObject({ type_name: 'Personel', order_type: 'TAKEAWAY' });
    expect((await a.t.get('/pos/tickets/' + t.id).expect(200)).body).toMatchObject({ total: 1000, typeName: 'Personel' });
    await send(id.burger, { place: 'HERE' });
    expect(await lastTicket()).toMatchObject({ type_name: null, order_type: 'DINE_IN' });

    // Tür listeden kalkınca seçenek kendiliğinden kapanır.
    await a.api.put('/pos/settings').send({ businessId: a.businessId, settings: { orderTypes: [] } }).expect(200);
    expect((await menu()).kioskSettings.staffOrder).toBeUndefined();
    expect((await send(id.burger, { place: 'STAFF' }, 400)).code).toBe('POS_KIOSK_STAFF_OFF');
    expect((await a.api.get(a.panel + '/kiosk').expect(200)).body.staffOrderType).toBeNull();
  });
});
