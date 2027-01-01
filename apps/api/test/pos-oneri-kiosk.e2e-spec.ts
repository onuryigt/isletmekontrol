/**
 * Ürünün yanında öneri (QR menü ve kiosk), kioskta işaretçi numarası,
 * hizmet dışı, boşta süresi, kioska özel kategori sırası ve ana sayfa.
 */
import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import request from 'supertest';
import { PrismaService } from '../src/db/prisma.service';
import { PosReceiptsService } from '../src/pos/printing/receipts.service';
import { defaults } from '../src/pos/delivery/settings';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { posKit } from './pos-helpers';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(180000);

type Row = { id: string; categoryPath: string[]; suggestions?: string[] };

describe('QR ve kioskta öneri, kiosk ayarları', () => {
  let app: INestApplication, db: Client, a: DeliveryKit, b: DeliveryKit;
  let tableId: string, token: string, qrTicket: string;
  let kiosk: ReturnType<DeliveryKit['kit']['terminal']>;
  const id: Record<string, string> = {};
  const session = randomUUID();
  const menu = { ...defaults.qr, published: true, orders: true, kiosk: true, direct: true };
  const path = '/pos/qr/kiosk';

  const page = async () => (await request(app.getHttpServer()).get('/pos/qr').set('x-menu-token', token).expect(200)).body;
  const kioskMenu = async () => (await kiosk.get(path).expect(200)).body;
  const suggestions = (m: { items: Row[] }, item: string) => m.items.find((i) => i.id === item)?.suggestions;
  const lines = (...ids: string[]) => ids.map((menuItemId) => ({ menuItemId, quantity: 1 }));
  const quote = async (...ids: string[]) =>
    (await request(app.getHttpServer()).post('/pos/qr/quote').set('x-menu-token', token)
      .send({ session, ticketToken: qrTicket, requestId: randomUUID(), lines: lines(...ids) }).expect(201)).body;
  const category = async (name: string) => (await a.api.post('/pos/menu/categories').send({ businessId: a.businessId, name }).expect(201)).body.id as string;
  const item = async (name: string, menuCategoryId: string, extra: object = {}) =>
    (await a.api.post('/pos/menu/items').send({ businessId: a.businessId, name, price: 1000, taxRateBp: 1000, menuCategoryId, ...extra }).expect(201)).body.id as string;
  const suggest = (ids: string[], status = 200) => a.api.patch('/pos/menu/items/' + id.burger).send({ suggestedItemIds: ids }).expect(status);
  const setKiosk = async (dto: object, status = 200) => (await a.api.put(a.panel + '/kiosk').send(dto).expect(status)).body;
  /** Yeni oturumla kiosk siparişi. */
  const kioskOrder = async (extra: object = {}, status = 201, kind = 'order', device = kiosk) => {
    const m = (await device.get(path).expect(200)).body;
    const dto = { session: m.session, ticketToken: m.ticketToken, requestId: randomUUID(), lines: lines(id.burger), ...extra };
    return { dto, body: (await device.post(path + '/' + kind).send(dto).expect(status)).body };
  };
  async function kioskDevice(k: DeliveryKit) {
    const t = await k.kit.pairedTerminal(k.owner, k.branchId, 'KIOSK ' + randomUUID().slice(0, 4));
    const profile = (await k.api.post('/pos/terminal-profiles').send({ businessId: k.businessId, name: 'Kiosk ' + randomUUID().slice(0, 4), role: 'KIOSK' }).expect(201)).body;
    await k.api.patch('/pos/terminals/' + t.id).send({ profileId: profile.id }).expect(200);
    return k.kit.terminal(t.deviceToken);
  }

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    a = await deliveryKit(app, 'Öneri A');
    b = await deliveryKit(app, 'Öneri B');
    tableId = await a.table();
    const stationId = (await a.api.post('/pos/stations').send({ businessId: a.businessId, name: 'Mutfak', isDefault: true }).expect(201)).body.id;
    await a.api.post('/pos/printers').send({ branchId: a.branchId, name: 'Mutfak', kind: 'KDS', connection: 'NONE', stationId }).expect(201);
    await a.save('/menu', menu);
    token = (await a.api.get(a.panel).expect(200)).body.links.find((l: { id: string }) => l.id === tableId).url.split('#')[1];
    id.food = await category('Yemekler');
    id.drinks = await category('İçecekler');
    id.sweets = await category('Tatlılar');
    id.burger = await item('Burger', id.food);
    id.wrap = await item('Dürüm', id.food);
    for (const [key, name] of [['cola', 'Kola'], ['ayran', 'Ayran'], ['water', 'Su'], ['tea', 'Çay']]) id[key] = await item(name, id.drinks);
    id.cake = await item('Pasta', id.sweets);
    id.open = await item('Açık fiyatlı', id.sweets, { openPrice: true });
    kiosk = await kioskDevice(a);
    await a.t.post('/pos/tickets').send({ tableId, clientOpId: randomUUID() }).expect(200);
    qrTicket = (await page()).ticketToken;
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('ayar ve öneri yokken yanıtta yeni alan yoktur; eski sipariş aynen geçer', async () => {
    const [m, k] = [await page(), await kioskMenu()];
    for (const row of [...m.items, ...k.items]) expect(row).not.toHaveProperty('suggestions');
    expect(k).not.toHaveProperty('kioskSettings');
    expect(m.style).not.toHaveProperty('suggestions');
    expect(k.open).toBe(true);
    expect(await quote(id.burger)).not.toHaveProperty('suggestions');
    const { body } = await kioskOrder();
    expect(Object.keys(body).sort()).toEqual(['id', 'number', 'status']);
    expect((await a.api.get(a.panel).expect(200)).body).toMatchObject({ acceptsKioskSettings: true });
    expect((await a.api.get('/pos/menu').query({ businessId: a.businessId }).expect(200)).body).toMatchObject({ suggestionLimit: 5 });
  });

  it('kasa menüsünde ürünün önerileri sırasıyla gelir; şubede satılmayan öneri ve önerisiz ürün yazılmaz', async () => {
    const till = async () => (await a.t.get('/pos/menu/terminal').expect(200)).body as { version: string; items: { id: string; suggestedItemIds?: string[] }[] };
    const before = await till();
    expect(before.items.every((i) => !('suggestedItemIds' in i))).toBe(true);
    await suggest([id.cola, id.ayran, id.tea]);
    await a.api.put(`/pos/menu/items/${id.ayran}/branches/${a.branchId}`).send({ available: false }).expect(200);
    const after = await till();
    expect(after.version).not.toBe(before.version);
    expect(after.items.find((i) => i.id === id.burger)?.suggestedItemIds).toEqual([id.cola, id.tea]);
    expect(after.items.filter((i) => 'suggestedItemIds' in i)).toHaveLength(1);
    await a.api.put(`/pos/menu/items/${id.ayran}/branches/${a.branchId}`).send({ available: true }).expect(200);
    await suggest([]);
  });

  it('en çok 5 öneri sırasıyla QR ve kiosk menüsünde döner; kurala aykırı liste yazılmaz', async () => {
    const five = [id.tea, id.cola, id.ayran, id.water, id.cake];
    await suggest(five);
    expect(suggestions(await page(), id.burger)).toEqual(five);
    expect(suggestions(await kioskMenu(), id.burger)).toEqual(five);
    expect(suggestions(await page(), id.wrap)).toBeUndefined();
    const admin = async () => (await a.api.get('/pos/menu').query({ businessId: a.businessId }).expect(200)).body.items.find((i: Row) => i.id === id.burger).suggestedItemIds;
    expect(await admin()).toEqual(five);
    await suggest([...five, id.wrap], 400);
    expect((await suggest([id.burger], 400)).body.code).toBe('POS_SUGGESTION_INVALID');
    expect((await suggest([randomUUID()], 400)).body.code).toBe('POS_SUGGESTION_INVALID');
    // Başka hesabın ürünü bağlanamaz, başka hesap bu ürünü değiştiremez.
    await suggest([b.item], 400);
    await b.api.patch('/pos/menu/items/' + id.burger).send({ suggestedItemIds: [b.item] }).expect(404);
    // Alanı göndermeyen eski ekran listeyi silmez; tekrar eden kimlik bir kez yazılır.
    await a.api.patch('/pos/menu/items/' + id.burger).send({ favorite: true }).expect(200);
    expect(await admin()).toEqual(five);
    await suggest([id.cola, id.cola, id.tea]);
    expect(await admin()).toEqual([id.cola, id.tea]);
    await suggest([]);
    expect(await admin()).toEqual([]);
  });

  it('başka işletmenin ürünü önerilemez; kopya önerileri taşır; eşzamanlı kayıt bozulmaz', async () => {
    const second = (await a.api.post('/businesses').send({ name: 'İkinci işletme ' + randomUUID().slice(0, 4) }).expect(201)).body.id;
    const foreign = (await a.api.post('/pos/menu/categories').send({ businessId: second, name: 'K' }).expect(201)).body.id;
    const other = (await a.api.post('/pos/menu/items').send({ businessId: second, name: 'Yabancı', price: 100, menuCategoryId: foreign }).expect(201)).body.id;
    await suggest([other], 400);
    await Promise.all([suggest([id.cola, id.tea]), suggest([id.tea, id.cola]), suggest([id.water])]);
    await suggest([id.cola, id.tea]);
    const copy = (await a.api.post(`/pos/menu/items/${id.burger}/copy`).expect(201)).body;
    expect((await db.query('SELECT suggested_item_id FROM pos_item_suggestions WHERE item_id=$1 ORDER BY sort_order', [copy.id])).rows.map((r) => r.suggested_item_id)).toEqual([id.cola, id.tea]);
    await a.api.patch('/pos/menu/items/' + copy.id).send({ archived: true }).expect(200);
    const created = await item('Önerili yeni', id.food, { suggestedItemIds: [id.water] });
    expect(suggestions(await page(), created)).toEqual([id.water]);
  });

  it('tükenen, gizli, kapalı, açık fiyatlı ve sepetteki ürün önerilmez', async () => {
    await suggest([id.cola, id.ayran, id.water, id.open, id.cake]);
    expect((await quote(id.burger)).suggestions).toEqual([id.cola, id.ayran, id.water, id.cake]);
    expect((await quote(id.burger, id.ayran)).suggestions).toEqual([id.cola, id.water, id.cake]);
    // Tükendi.
    await a.t.put('/pos/stock-outs').send({ menuItemId: id.cola, out: true }).expect(200);
    // QR ayarında gizli.
    await a.save('/menu', { ...menu, products: [{ itemId: id.ayran, hidden: true, rank: 0, description: '', allergens: '' }] });
    expect(suggestions(await page(), id.burger)).toEqual([id.water, id.cake]);
    expect(suggestions(await kioskMenu(), id.burger)).toEqual([id.water, id.cake]);
    expect((await quote(id.burger)).suggestions).toEqual([id.water, id.cake]);
    // Kategori yalnız kioskta kapalı: iki kanal ayrı süzülür.
    await a.api.patch('/pos/menu/categories/' + id.sweets).send({ showOnKiosk: false }).expect(200);
    expect(suggestions(await kioskMenu(), id.burger)).toEqual([id.water]);
    expect((await kioskOrder({}, 201, 'quote')).body.suggestions).toEqual([id.water]);
    expect(suggestions(await page(), id.burger)).toEqual([id.water, id.cake]);
    await a.api.patch('/pos/menu/categories/' + id.sweets).send({ showOnKiosk: true }).expect(200);
    // Şubede satışa kapalı ve arşivli.
    await a.api.put(`/pos/menu/items/${id.water}/branches/${a.branchId}`).send({ available: false }).expect(200);
    await a.api.patch('/pos/menu/items/' + id.cake).send({ archived: true }).expect(200);
    expect(suggestions(await page(), id.burger)).toBeUndefined();
    expect(await quote(id.burger)).not.toHaveProperty('suggestions');
    // Arşivdeki ürün listede kalabilir (eski liste geri yazılır) ama yeni eklenemez.
    await suggest([id.water, id.cake]);
    await suggest([id.water]);
    await suggest([id.water, id.cake], 400);
    await a.api.patch('/pos/menu/items/' + id.cake).send({ archived: false }).expect(200);
    await a.api.put(`/pos/menu/items/${id.water}/branches/${a.branchId}`).send({ available: true }).expect(200);
    await a.t.put('/pos/stock-outs').send({ menuItemId: id.cola, out: false }).expect(200);
    await a.save('/menu', menu);
  });

  it('öneri QR ve kioskta ayrı kapanır; alanı göndermeyen eski ekran ayarı bozmaz', async () => {
    await suggest([id.cola]);
    await a.save('/menu', { ...menu, suggestions: false });
    await a.save('/menu', menu);
    expect((await a.api.get(a.panel).expect(200)).body.qr.suggestions).toBe(false);
    expect(suggestions(await page(), id.burger)).toBeUndefined();
    expect((await page()).style).not.toHaveProperty('suggest');
    expect(await quote(id.burger)).not.toHaveProperty('suggestions');
    expect(suggestions(await kioskMenu(), id.burger)).toEqual([id.cola]);
    await a.save('/menu', { ...menu, suggestions: true });
    expect((await page()).style).toMatchObject({ suggest: true });
    expect((await kioskMenu()).style).not.toHaveProperty('suggest');
    await setKiosk({ suggestions: false });
    expect(suggestions(await kioskMenu(), id.burger)).toBeUndefined();
    expect((await kioskOrder({}, 201, 'quote')).body).not.toHaveProperty('suggestions');
    expect(suggestions(await page(), id.burger)).toEqual([id.cola]);
    await setKiosk({ suggestions: null });
    expect(suggestions(await kioskMenu(), id.burger)).toEqual([id.cola]);
  });

  it('önerinin sonucu: gösterilen ve alınan sipariş, ödenen tutar; uydurma kimlik yazılmaz, ürün süzgecinde yoktur', async () => {
    const report = async (query = '') => (await a.api.get(a.panel + '/report' + query).expect(200)).body.offers;
    expect(await report()).toBeNull();
    await suggest([id.cola, id.ayran]);
    expect((await kioskMenu()).offerStats).toBe(true);
    // Öneri olmayan ürün ve sepette olmayan "alındı" sayılmaz.
    const offers = { shown: [id.cola, id.ayran, id.cake, randomUUID()], taken: [id.cola, id.ayran] };
    const one = await kioskOrder({ lines: lines(id.burger, id.cola), offers });
    await kioskOrder({ offers: { shown: [id.cola], taken: [] } });
    await kioskOrder();
    await kioskOrder({ offers: { shown: ['x'], taken: [] } }, 400);
    const row = (itemId: string, name: string, shown: number, taken: number, revenue: number) => ({ itemId, name, shown, taken, revenue, ignored: false, beside: [{ itemId: id.burger, name: 'Burger' }] });
    expect(await report()).toEqual({ channels: [{ kiosk: true, orders: 2, taken: 1 }], revenue: 0, products: [row(id.cola, 'Kola', 2, 1, 0), row(id.ayran, 'Ayran', 1, 0, 0)] });
    await db.query("UPDATE pos_tickets SET status = 'PAID' WHERE id = (SELECT ticket_id FROM pos_qr_requests WHERE id = $1)", [one.body.id]);
    expect(await report()).toMatchObject({ revenue: 1000, products: [{ name: 'Kola', revenue: 1000 }, { revenue: 0 }] });
    // Başka ürünün iadesi öneriyi düşürmez, kendi iadesi düşürür.
    const sold = (await db.query('SELECT l.id, l.menu_item_id AS item, t.id AS ticket FROM pos_ticket_lines l JOIN pos_tickets t ON t.id = l.ticket_id JOIN pos_qr_requests r ON r.ticket_id = t.id WHERE r.id = $1', [one.body.id])).rows as { id: string; item: string; ticket: string }[];
    const refund = async (itemId: string, seq: number) => {
      const l = sold.find(x => x.item === itemId)!;
      await db.query(`INSERT INTO pos_refunds (id, account_id, business_id, branch_id, ticket_id, seq, kind, lines, amount, payments, reason, by_name) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, 'PARTIAL', $6, 1000, '[]', 'Deneme', 'Kasa')`, [a.accountId, a.businessId, a.branchId, l.ticket, seq, JSON.stringify([{ lineId: l.id, quantity: 1, amount: 1000 }])]);
      await db.query('UPDATE pos_tickets SET refunded_total = refunded_total + 1000 WHERE id = $1', [l.ticket]);
    };
    await refund(id.burger, 1);
    expect((await report()).revenue).toBe(1000);
    await refund(id.cola, 2);
    expect((await report()).revenue).toBe(0);
    expect(await report('?items=' + id.cola)).toBeNull();
    // Yirmi siparişte gösterilip hiç alınmayan öneri işaretlenir.
    await db.query(`INSERT INTO pos_qr_requests (id, account_id, branch_id, ticket_id, request_id, item_id, selection, session_hash, status, kiosk, offers_shown)
      SELECT gen_random_uuid(), account_id, branch_id, ticket_id, gen_random_uuid(), item_id, selection, session_hash, 'APPROVED', false, ARRAY[$2::uuid] FROM pos_qr_requests, generate_series(1, 19) WHERE id = $1`, [one.body.id, id.ayran]);
    const all = await report();
    expect(all.channels).toEqual([{ kiosk: false, orders: 19, taken: 0 }, { kiosk: true, orders: 2, taken: 1 }]);
    expect(all.products.map((p: { name: string; shown: number; ignored: boolean }) => [p.name, p.shown, p.ignored])).toEqual([['Kola', 2, false], ['Ayran', 20, true]]);
    await db.query('DELETE FROM pos_qr_requests WHERE kiosk = false AND branch_id = $1', [a.branchId]);
    await suggest([]);
  });

  it('hizmet dışı kiosk siparişi ve hesabı reddeder, QR menü ve gönderilmiş sipariş etkilenmez', async () => {
    const placed = await kioskOrder();
    const ready = (await kiosk.get(path).expect(200)).body;
    await setKiosk({ outOfService: true });
    const m = await kioskMenu();
    // Bugünkü ekran `open` ile başlat düğmesini gizler.
    expect(m).toMatchObject({ open: false, kioskSettings: { outOfService: true } });
    for (const kind of ['order', 'quote']) {
      const dto = { session: ready.session, ticketToken: ready.ticketToken, requestId: randomUUID(), lines: lines(id.burger) };
      expect((await kiosk.post(path + '/' + kind).send(dto).expect(403)).body.code).toBe('POS_KIOSK_OUT_OF_SERVICE');
    }
    expect((await page()).open).toBe(true);
    await quote(id.burger);
    // Yanıtı kaybolan sipariş yinelenince aynı sonucu alır, takip sürer.
    expect((await kiosk.post(path + '/order').send(placed.dto).expect(201)).body).toEqual(placed.body);
    await kiosk.post(path + '/track').send({ session: placed.dto.session, id: placed.body.id }).expect(201);
    await setKiosk({ outOfService: false });
    expect(await kioskMenu()).toMatchObject({ open: true });
    await kioskOrder();
  });

  it('boşta süresi 15-600 sn; boşsa alan yoktur; renk ve tema yalnız kioskta değişir', async () => {
    for (const idleSeconds of [14, 601, 30.5]) await setKiosk({ idleSeconds }, 400);
    await setKiosk({ idleSeconds: 15, theme: 'DARK', color: '#112233' });
    const m = await kioskMenu();
    expect(m.kioskSettings).toEqual({ idleSeconds: 15 });
    expect(m.style).toMatchObject({ theme: 'DARK', color: '#112233' });
    expect((await page()).style).toMatchObject({ theme: menu.theme, color: menu.color });
    await setKiosk({ idleSeconds: 600 });
    expect((await kioskMenu()).kioskSettings).toEqual({ idleSeconds: 600 });
    // Gönderilmeyen alan kalır, null siler.
    expect((await a.api.get(a.panel + '/kiosk').expect(200)).body).toMatchObject({ idleSeconds: 600, theme: 'DARK' });
    await setKiosk({ idleSeconds: null, theme: null, color: null });
    expect(await kioskMenu()).not.toHaveProperty('kioskSettings');
    // QR menü ayarını kaydetmek kiosk ayarını silmez.
    await setKiosk({ idleSeconds: 45 });
    await a.save('/menu', menu);
    await a.save('/settings', defaults.branch);
    expect((await kioskMenu()).kioskSettings).toEqual({ idleSeconds: 45 });
    await setKiosk({ idleSeconds: null });
  });

  it('kiosk kategori sırası ve ana sayfası QR menüyü değiştirmez', async () => {
    const order = (m: { items: Row[] }) => [...new Set(m.items.map((i) => i.categoryPath[0]))].filter(Boolean);
    const before = (await page()).items.map((i: Row) => i.id);
    await setKiosk({ categoryIds: [id.sweets, id.drinks], home: [{ kind: 'CATEGORY', id: id.drinks }, { kind: 'ITEM', id: id.burger }, { kind: 'CATEGORY', id: id.sweets }] });
    const m = await kioskMenu();
    expect(order(m)).toEqual(['Tatlılar', 'İçecekler', 'Yemekler']);
    expect(m.kioskSettings.home).toEqual([
      { kind: 'CATEGORY', id: id.drinks, name: 'İçecekler', path: ['İçecekler'], imageUrl: null },
      { kind: 'ITEM', id: id.burger },
      { kind: 'CATEGORY', id: id.sweets, name: 'Tatlılar', path: ['Tatlılar'], imageUrl: null },
    ]);
    const qr = await page();
    expect(qr.items.map((i: Row) => i.id)).toEqual(before);
    expect(qr).not.toHaveProperty('kioskSettings');
    // Kioskta gizlenen kategori ana sayfadan da düşer; kayıt durur.
    await a.api.patch('/pos/menu/categories/' + id.sweets).send({ showOnKiosk: false }).expect(200);
    expect((await kioskMenu()).kioskSettings.home.map((h: { id: string }) => h.id)).toEqual([id.drinks, id.burger]);
    expect((await a.api.get(a.panel + '/kiosk').expect(200)).body.home).toHaveLength(3);
    await a.api.patch('/pos/menu/categories/' + id.sweets).send({ showOnKiosk: true }).expect(200);
    await setKiosk({ home: Array.from({ length: 10 }, () => ({ kind: 'ITEM', id: id.burger })) }, 400);
    await setKiosk({ home: [{ kind: 'ITEM', id: b.item }] }, 400);
    await setKiosk({ categoryIds: [randomUUID()] }, 400);
    await setKiosk({ categoryIds: null, home: [] });
    expect(await kioskMenu()).not.toHaveProperty('kioskSettings');
  });

  it('işaretçi numarası adisyona, mutfağa, fişe ve takibe geçer; aynı numara iki kez alınmaz', async () => {
    expect((await kioskOrder({ callNumber: '17' }, 400)).body.code).toBe('POS_KIOSK_CALL_NUMBER_OFF');
    await setKiosk({ callNumber: 'REQUIRED' });
    expect((await kioskMenu()).kioskSettings).toEqual({ callNumber: { required: true, kind: 'MARKER', maxLength: 12 } });
    expect((await kioskOrder({}, 400)).body.code).toBe('POS_KIOSK_CALL_NUMBER_REQUIRED');
    await kioskOrder({}, 201, 'quote');
    await kioskOrder({ callNumber: '1/7' }, 400);
    const { dto, body } = await kioskOrder({ callNumber: ' 17 ' });
    expect(body.number).toBe('17');
    const ticket = (await db.query('SELECT t.id, t.number, t.call_number FROM pos_qr_requests r JOIN pos_tickets t ON t.id=r.ticket_id WHERE r.id=$1', [body.id])).rows[0];
    expect(ticket.call_number).toBe('17');
    expect(body.orderNumber).toBe(String(ticket.number));
    expect((await db.query('SELECT DISTINCT call_number FROM pos_kitchen_orders WHERE ticket_id=$1', [ticket.id])).rows).toEqual([{ call_number: '17' }]);
    const bill = await app.get(PrismaService).run({ accountId: a.accountId }, (tx) => app.get(PosReceiptsService).billData(tx, { accountId: a.accountId, businessId: a.businessId, branchId: a.branchId }, ticket.id, 'BILL'));
    expect(bill.callNumber).toBe('17');
    expect((await kiosk.post(path + '/track').send({ session: dto.session, id: body.id }).expect(201)).body.number).toBe('17');
    expect((await kiosk.post(path + '/order').send(dto).expect(201)).body).toEqual(body);
    // Açık adisyondaki numara hesapta da siparişte de reddedilir; iki kiosk aynı anda alamaz.
    expect((await kioskOrder({ callNumber: '17' }, 409, 'quote')).body.code).toBe('POS_CALL_NUMBER_TAKEN');
    expect((await kioskOrder({ callNumber: '17' }, 409)).body.code).toBe('POS_CALL_NUMBER_TAKEN');
    const second = await kioskDevice(a);
    const race = await Promise.all([kiosk, second].map(async (d) => {
      const m = (await d.get(path).expect(200)).body;
      return (await d.post(path + '/order').send({ session: m.session, ticketToken: m.ticketToken, requestId: randomUUID(), lines: lines(id.burger), callNumber: '18' })).status;
    }));
    expect(race.sort()).toEqual([201, 409]);
    // Masa numarasında aynı masadan ikinci sipariş alınır.
    await setKiosk({ callNumber: 'OPTIONAL', callNumberKind: 'TABLE' });
    await kioskOrder({ callNumber: '17' });
    const plain = (await kioskOrder()).body;
    expect(plain).not.toHaveProperty('orderNumber');
    // QR siparişinde bu alan yoktur.
    await request(app.getHttpServer()).post('/pos/qr/order').set('x-menu-token', token)
      .send({ session, ticketToken: qrTicket, requestId: randomUUID(), lines: lines(id.burger), callNumber: '5' }).expect(400);
    await setKiosk({ callNumber: 'OFF', callNumberKind: null });
    expect(await kioskMenu()).not.toHaveProperty('kioskSettings');
  });

  it('salon planı: masa numarası sorulurken bölümler ve masalar yerleriyle gelir; adı boşluklu masa da seçilir', async () => {
    const area = async (name: string, tables: object[], fixtures: object[] = []) => {
      const row = (await a.api.post('/pos/areas').send({ branchId: a.branchId, name }).expect(201)).body;
      await a.api.put('/pos/areas/' + row.id + '/layout').send({ layoutVersion: 1, tables, fixtures }).expect(200);
      return row.id as string;
    };
    const box = { shape: 'RECT', w: 1, h: 1, rotation: 0, seats: 4 };
    const garden = await area('Bahçe', [{ ...box, name: 'Köşe masa 1', x: 1, y: 2, w: 2, rotation: 90 }, { ...box, name: 'B7', x: 5, y: 0, shape: 'ROUND' }], [{ id: 'f1', kind: 'DOOR_OPEN', x: 0, y: 0, w: 1, h: 1, rotation: 0 }]);
    const terrace = await area('Teras', [{ ...box, name: 'T1', x: 0, y: 0 }]);
    await setKiosk({ callNumber: 'REQUIRED', tablePlan: true });
    // İşaretçi numarasında plan yoktur.
    expect((await kioskMenu()).kioskSettings.callNumber).toEqual({ required: true, kind: 'MARKER', maxLength: 12 });
    await setKiosk({ callNumberKind: 'TABLE' });
    expect((await a.api.get(a.panel + '/kiosk').expect(200)).body.tablePlan).toBe(true);
    const plan = (await kioskMenu()).kioskSettings.callNumber.plan as { name: string; tables: object[] }[];
    const of = (name: string) => plan.find((p) => p.name === name)!;
    expect(of('Bahçe')).toEqual({
      name: 'Bahçe', cols: 10, rows: 5, places: [{ kind: 'DOOR_OPEN', x: 0, y: 0, w: 1, h: 1 }],
      tables: expect.arrayContaining([{ name: 'Köşe masa 1', x: 1, y: 2, w: 1, h: 2 }, { name: 'B7', x: 5, y: 0, w: 1, h: 1, round: true }]),
    });
    expect(of('Teras').tables).toEqual([{ name: 'T1', x: 0, y: 0, w: 1, h: 1 }]);
    expect((await kioskOrder({ callNumber: 'Köşe masa 1' })).body.number).toBe('Köşe masa 1');
    expect((await kioskOrder({ callNumber: 'köşe masa 1' })).body.number).toBe('Köşe masa 1');
    // Boşluksuz ya da çift boşluklu yazılan ad da o masadır; adisyona masadaki yazılışıyla geçer.
    expect((await kioskOrder({ callNumber: 'köşemasa1' })).body.number).toBe('Köşe masa 1');
    expect((await kioskOrder({ callNumber: 'Olmayan uzun masa' }, 400)).body).toMatchObject({ code: 'POS_CALL_NUMBER_INVALID', message: 'Bu masa artık yok. Masanızı yeniden seçin.' });
    // Planda olmayan ama yazılabilen numara bugünkü gibi geçer; bilinmeyen uzun ad geçmez.
    await kioskOrder({ callNumber: '44' });
    expect((await kioskOrder({ callNumber: 'Olmayan masa' }, 400)).body.code).toBe('POS_CALL_NUMBER_INVALID');
    await setKiosk({ tablePlan: false });
    expect((await kioskMenu()).kioskSettings.callNumber).not.toHaveProperty('plan');
    expect((await kioskOrder({ callNumber: 'Köşe masa 1' }, 400)).body.code).toBe('POS_CALL_NUMBER_INVALID');
    await setKiosk({ callNumber: null, callNumberKind: null, tablePlan: null });
    for (const id of [garden, terrace]) await a.api.patch('/pos/areas/' + id).send({ archived: true }).expect(200);
  });

  it('kiosk ayarı yetki ister; başka hesap ve başka şube göremez, ayar şubeye özeldir', async () => {
    await b.api.get(a.panel + '/kiosk').expect(404);
    await b.api.put(a.panel + '/kiosk').send({ outOfService: true }).expect(404);
    const kit = posKit(() => app, () => a.owner);
    const other = (await a.api.post('/branches').send({ businessId: a.businessId, name: 'İkinci şube' }).expect(201)).body.id as string;
    const cashier = await kit.invite('Personel', [{ branchId: a.branchId }], 'Kasiyer Kiosk');
    await kit.api(cashier).put(a.panel + '/kiosk').send({ outOfService: true }).expect(403);
    const manager = await kit.invite('Şube Müdürü', [{ branchId: other }], 'Öteki Müdür');
    await kit.api(manager).put(a.panel + '/kiosk').send({ outOfService: true }).expect(403);
    await kit.api(manager).put(`/pos/delivery/${other}/kiosk`).send({ outOfService: true }).expect(200);
    expect(await kioskMenu()).toMatchObject({ open: true });
    await setKiosk({ bilinmeyen: 1 }, 400);
    expect((await db.query("SELECT 1 FROM audit_logs WHERE account_id=$1 AND action='pos.kiosk_settings'", [a.accountId])).rowCount).toBeGreaterThan(0);
  });

  it('işaretçi numarasını kasa ile kiosk aynı anda alamaz; büyük küçük harf ayrı numara sayılmaz', async () => {
    const settings = (values: object) => a.api.put('/pos/print-settings').send({ businessId: a.businessId, values }).expect(200);
    await settings({ callNumberMode: 'MANUAL' });
    await setKiosk({ callNumber: 'OPTIONAL' });
    const tickets = await Promise.all(Array.from({ length: 6 }, async () => (await a.t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket));
    for (const [i, t] of tickets.entries()) {
      const callNumber = 'Y' + i;
      const m = (await kiosk.get(path).expect(200)).body;
      const both = await Promise.all([
        kiosk.post(path + '/order').send({ session: m.session, ticketToken: m.ticketToken, requestId: randomUUID(), lines: lines(id.burger), callNumber }),
        a.t.post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: t.version, type: 'SET_CALL_NUMBER', callNumber }),
      ]);
      expect(both.filter((r) => r.status === 409)).toHaveLength(1);
      expect((await db.query("SELECT count(*)::int n FROM pos_tickets WHERE branch_id=$1 AND status='OPEN' AND call_number=$2", [a.branchId, callNumber])).rows[0].n).toBe(1);
    }
    await kioskOrder({ callNumber: 'A7' });
    expect((await kioskOrder({ callNumber: 'a7' }, 409)).body.code).toBe('POS_CALL_NUMBER_TAKEN');
    await settings({ callNumberMode: 'TICKET' });
    await setKiosk({ callNumber: 'OFF' });
  });

  it('büyük harfli kimlik aynı ürünü gösterir: kendisi yine önerilemez, tekrarı bir kez yazılır', async () => {
    expect((await suggest([id.burger.toUpperCase()], 400)).body.code).toBe('POS_SUGGESTION_INVALID');
    await suggest([id.cola.toUpperCase(), id.cola]);
    expect(suggestions(await page(), id.burger)).toEqual([id.cola]);
  });

  it('masanın görünümü dışındaki, saati dışındaki ve sepetteki menünün içindeki ürün önerilmez', async () => {
    await suggest([id.cola, id.ayran, id.cake]);
    const view = (await a.api.post(a.panel + '/qr-menu/views').send({ name: 'Yemek ve içecek', active: true, categoryIds: [id.food, id.drinks], itemIds: [], areaIds: [], tableIds: [tableId], days: [] }).expect(201)).body;
    expect(suggestions(await page(), id.burger)).toEqual([id.cola, id.ayran]);
    expect((await quote(id.burger)).suggestions).toEqual([id.cola, id.ayran]);
    expect(suggestions(await kioskMenu(), id.burger)).toEqual([id.cola, id.ayran, id.cake]);
    await a.api.post(a.panel + '/qr-menu/views/' + view.id + '/archive').expect(200);
    // Bugün satılmayan ürün menüde görünür ama önerilmez.
    const other = (new Date().getDay() + 3) % 7 + 1;
    await a.save('/menu', { ...menu, products: [{ itemId: id.ayran, hidden: false, rank: 0, description: '', allergens: '', days: [other] }] });
    expect((await page()).items.map((i: Row) => i.id)).toContain(id.ayran);
    expect(suggestions(await page(), id.burger)).toEqual([id.cola, id.cake]);
    expect((await quote(id.burger)).suggestions).toEqual([id.cola, id.cake]);
    await a.save('/menu', menu);
    // Menü ürününün içinde seçilen kola da sepettedir.
    const slotId = (await a.api.post('/pos/set-slots').send({ businessId: a.businessId, name: 'İçecek', items: [{ menuItemId: id.cola }, { menuItemId: id.water }] }).expect(201)).body.id;
    const set = await item('Öğle menüsü', id.food, { kind: 'SET', suggestedItemIds: [id.cola, id.cake] });
    await a.api.put(`/pos/menu/items/${set}/set-slots`).send({ slots: [{ slotId }] }).expect(200);
    const withDrink = async (menuItemId: string) => (await request(app.getHttpServer()).post('/pos/qr/quote').set('x-menu-token', token)
      .send({ session, ticketToken: qrTicket, requestId: randomUUID(), lines: [{ menuItemId: set, quantity: 1, components: [{ slotId, menuItemId }] }] }).expect(201)).body.suggestions;
    expect(await withDrink(id.cola)).toEqual([id.cake]);
    expect(await withDrink(id.water)).toEqual([id.cola, id.cake]);
    await suggest([]);
  });

  it('burada ya da paket: seçim sipariş türü olur; ayar kapalıyken sorulmaz ve kabul edilmez', async () => {
    const type = async (n: string) => (await db.query('SELECT order_type FROM pos_tickets WHERE branch_id = $1 AND number = $2', [a.branchId, Number(n)])).rows[0].order_type;
    expect((await kioskMenu()).kioskSettings?.askPlace).toBeUndefined();
    expect(await type((await kioskOrder()).body.number)).toBe('TAKEAWAY');
    expect((await kioskOrder({ place: 'HERE' }, 400)).body.code).toBe('POS_KIOSK_PLACE_OFF');
    await setKiosk({ askPlace: true });
    expect((await kioskMenu()).kioskSettings.askPlace).toBe(true);
    expect((await kioskOrder({}, 400)).body.code).toBe('POS_KIOSK_PLACE_REQUIRED');
    await kioskOrder({}, 201, 'quote');
    expect(await type((await kioskOrder({ place: 'HERE' })).body.number)).toBe('DINE_IN');
    expect(await type((await kioskOrder({ place: 'TAKEAWAY' })).body.number)).toBe('TAKEAWAY');
    await request(app.getHttpServer()).post('/pos/qr/quote').set('x-menu-token', token)
      .send({ session, ticketToken: qrTicket, requestId: randomUUID(), lines: lines(id.burger), place: 'HERE' }).expect(400);
    await setKiosk({ askPlace: null });
  });

  it('değişmeyen kiosk ayarını yeniden kaydetmek denetim izi yazmaz', async () => {
    const traces = async () => (await db.query("SELECT count(*)::int n FROM audit_logs WHERE account_id=$1 AND action='pos.kiosk_settings'", [a.accountId])).rows[0].n;
    await setKiosk({ home: [{ kind: 'ITEM', id: id.burger }], idleSeconds: 60 });
    const before = await traces();
    const saved = (await a.api.get(a.panel + '/kiosk').expect(200)).body;
    await setKiosk(saved);
    expect(await traces()).toBe(before);
    await setKiosk({ home: null, idleSeconds: null });
  });
});
