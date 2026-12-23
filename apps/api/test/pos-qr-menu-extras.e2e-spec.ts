import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import request from 'supertest';
import { defaults } from '../src/pos/delivery/settings';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(120000);
describe('QR menü ekleri · ad, ürün saati, görünüm, adres, PDF, çeviri', () => {
  let app: INestApplication, db: Client, a: DeliveryKit, b: DeliveryKit;
  let table: string, token: string, ticketToken: string, category: string, drink: string;
  const session = randomUUID();
  const menu = { ...defaults.qr, published: true, orders: true };
  const http = () => request(app.getHttpServer());
  const guestMenu = async (code = token) => (await http().get('/pos/qr').set('x-menu-token', code).expect(200)).body;
  const order = (dto: object, status = 201, code = token) =>
    http().post('/pos/qr/order').set('x-menu-token', code).send({ session, ticketToken, requestId: randomUUID(), lines: [a.line], ...dto }).expect(status);
  const qrMenu = (k: DeliveryKit, branch = k.branchId) => '/pos/delivery/' + branch + '/qr-menu';
  const audits = async (action: string) => (await db.query('SELECT 1 FROM audit_logs WHERE account_id=$1 AND action=$2', [a.accountId, action])).rowCount;
  const view = (extra: object = {}) => ({ name: 'Öğle menüsü', active: true, categoryIds: [], itemIds: [], areaIds: [], tableIds: [], startTime: null, endTime: null, days: [], ...extra });

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    a = await deliveryKit(app, 'Örnek A'); b = await deliveryKit(app, 'Örnek B');
    category = (await a.api.post('/pos/menu/categories').send({ businessId: a.businessId, name: 'İçecekler', nameI18n: { en: 'Drinks' } }).expect(201)).body.id;
    drink = (await a.api.post('/pos/menu/items').send({ businessId: a.businessId, name: 'Çay', price: 500, taxRateBp: 1000, menuCategoryId: category, nameI18n: { en: 'Tea' } }).expect(201)).body.id;
    table = await a.table();
    await a.save('/menu', menu);
    token = (await a.api.get(a.panel).expect(200)).body.links.find((l: { id: string }) => l.id === table).url.split('#')[1];
    await a.t.post('/pos/tickets').send({ tableId: table, clientOpId: randomUUID() }).expect(200);
    ticketToken = (await guestMenu()).ticketToken;
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('ad zorunluysa sunucu doğrular; ad notta ve gelen kutusunda görünür', async () => {
    await a.save('/menu', { ...menu, requireName: true });
    expect((await guestMenu()).style.requireName).toBe(true);
    expect((await order({}, 400)).body.message).toMatch(/adınızı yazın/);
    await order({ guestName: '0532 111 22 33' }, 400);
    const placed = (await order({ guestName: '  Ayşe ', lines: [{ ...a.line, note: 'Acısız' }] })).body;
    const [request] = (await a.get('/inbox')).body.requests;
    expect(request).toMatchObject({ guestName: 'Ayşe', lines: [expect.objectContaining({ note: 'Ad: Ayşe · Acısız' })] });
    expect((await db.query('SELECT guest_name FROM pos_qr_requests WHERE id=$1', [placed.id])).rows[0].guest_name).toBe('Ayşe');
    await a.post('/qr/' + placed.id, { approve: false });
    await a.save('/menu', menu);
    await order({ requestId: randomUUID() }).then(r => a.post('/qr/' + r.body.id, { approve: false }));
    expect(await audits('pos.qr_menu_settings')).toBeGreaterThan(0);
  });

  it('saat dışındaki ürün “şu saatlerde” notuyla görünür, sipariş reddedilir', async () => {
    const today = new Set([new Date().getUTCDay(), new Date(Date.now() + 3 * 3600_000).getUTCDay()].map(d => d === 0 ? 7 : d));
    const days = [1, 2, 3, 4, 5, 6, 7].filter(d => !today.has(d));
    await a.save('/menu', { ...menu, products: [{ itemId: a.item, hidden: false, rank: 0, description: '', allergens: '', days }] });
    const item = (await guestMenu()).items.find((i: { id: string }) => i.id === a.item);
    expect(item.availableAt).toBeTruthy();
    expect((await order({}, 400)).body.message).toMatch(/yalnız şu saatlerde/);
    // Yarım aralık (yalnız başlangıç) kısıt sayılmaz; ürün her saat açık kalır.
    await a.save('/menu', { ...menu, products: [{ itemId: a.item, hidden: false, rank: 0, description: '', allergens: '', from: '08:00' }] });
    expect((await guestMenu()).items.find((i: { id: string }) => i.id === a.item).availableAt).toBeUndefined();
    await a.save('/menu', { ...menu, products: [{ itemId: a.item, hidden: false, rank: 0, description: '', allergens: '', from: '8:00', to: '12:00' }] }, 400);
    await a.save('/menu', menu);
    expect((await guestMenu()).items.find((i: { id: string }) => i.id === a.item).availableAt).toBeUndefined();
  });

  it('kategori saati dışında ürün not ile görünür ve QR siparişi reddedilir; saat içinde kabul edilir', async () => {
    // Şube saatiyle (İstanbul) şu andan saat farkı; aralık gece yarısını geçebilir.
    const hour = (plus: number) => new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(Date.now() + plus * 3600_000));
    const setWindow = (visibleFrom: string | null, visibleTo: string | null) => a.api.patch('/pos/menu/categories/' + category).send({ visibleFrom, visibleTo }).expect(200);
    const lines = [{ ...a.line, menuItemId: drink }];
    const [from, to] = [hour(2), hour(4)];
    await setWindow(from, to);
    expect((await guestMenu()).items.find((i: { id: string }) => i.id === drink).availableAt).toBe(`${from}–${to}`);
    expect((await order({ lines }, 400)).body.message).toContain(`${from}–${to}`);
    // Başka kategorideki (saatsiz) ürün etkilenmez; aralık içinde içecek de alınır.
    await order({}).then(r => a.post('/qr/' + r.body.id, { approve: false }));
    await setWindow(hour(-2), hour(2));
    await order({ lines }).then(r => a.post('/qr/' + r.body.id, { approve: false }));
    await setWindow(null, null);
  });

  it('seçenek grubu sorusu ve seçenek adları misafir menüsünde çeviriyle gelir', async () => {
    const group = (await a.api.post('/pos/option-groups').send({
      businessId: a.businessId, name: 'Şeker', prompt: 'Şeker ister misiniz?', nameI18n: { en: 'Sugar' }, promptI18n: { en: 'Would you like sugar?' },
      options: [{ name: 'Şekerli', nameI18n: { en: 'With sugar' } }, { name: 'Şekersiz' }],
    }).expect(201)).body;
    await a.api.put(`/pos/menu/items/${drink}/option-groups`).send({ groupIds: [group.id] }).expect(200);
    const tea = (await guestMenu()).items.find((i: { id: string }) => i.id === drink);
    expect(tea).toMatchObject({ names: { en: 'Tea' }, categoryNames: { en: 'Drinks' } });
    expect(tea.groups[0]).toMatchObject({ nameI18n: { en: 'Sugar' }, promptI18n: { en: 'Would you like sugar?' } });
    expect(tea.groups[0].options.find((o: { name: string }) => o.name === 'Şekerli').names).toEqual({ en: 'With sugar' });
  });

  it('masaya bağlı menü görünümü süzer; görünüm dışı ürün siparişi reddedilir', async () => {
    await a.api.post(qrMenu(a) + '/views').send(view({ startTime: '08:00' })).expect(400);
    await a.api.post(qrMenu(a) + '/views').send(view({ tableIds: [randomUUID()] })).expect(400);
    const created = (await a.api.post(qrMenu(a) + '/views').send(view({ categoryIds: [category], tableIds: [table] })).expect(201)).body;
    const overview = (await a.api.get(qrMenu(a)).expect(200)).body;
    expect(overview.views).toEqual([expect.objectContaining({ id: created.id, itemCount: 1, categoryCount: 1 })]);
    expect((await guestMenu()).items.map((i: { id: string }) => i.id)).toEqual([drink]);
    expect((await order({}, 400)).body.message).toMatch(/bu menüde yok/);
    await b.api.post(qrMenu(b, a.branchId) + '/views/' + created.id).send(view()).expect(404);
    await b.api.post(qrMenu(b) + '/views/' + created.id).send(view()).expect(404);
    await a.api.post(qrMenu(a) + '/views/' + created.id).send(view({ name: 'Pasif', active: false, categoryIds: [category], tableIds: [table] })).expect(200);
    expect((await guestMenu()).items.length).toBeGreaterThan(1);
    await a.api.post(qrMenu(a) + '/views/' + created.id + '/archive').expect(200);
    expect((await a.api.get(qrMenu(a)).expect(200)).body.views).toEqual([]);
    expect(await audits('pos.qr_view_created')).toBe(1);
    expect(await audits('pos.qr_view_archived')).toBe(1);
  });

  it('özel menü adresi: kurallı, tekil, eskisi yönlendirir, siparişe kapalı', async () => {
    const tag = randomUUID().slice(0, 8);
    const first = 'ornek-' + tag, next = 'yeni-' + tag;
    expect((await a.api.get(qrMenu(a)).expect(200)).body.suggestion).toBeTruthy();
    await a.api.post(qrMenu(a) + '/slug').send({ slug: 'Panel' }).expect(400);
    await a.api.post(qrMenu(a) + '/slug').send({ slug: 'panel' }).expect(400);
    await a.api.post(qrMenu(a) + '/slug').send({ slug: first }).expect(200);
    await b.api.post(qrMenu(b) + '/slug').send({ slug: first }).expect(409);
    const opened = (await http().get('/pos/qr/m/' + first).expect(200)).body;
    expect(opened).toMatchObject({ slug: first, token: expect.any(String) });
    expect(opened.items.length).toBeGreaterThan(0);
    await http().post('/pos/qr/order').set('x-menu-token', opened.token)
      .send({ session, ticketToken, requestId: randomUUID(), lines: [a.line] }).expect(403);
    await a.api.post(qrMenu(a) + '/slug').send({ slug: next }).expect(200);
    expect((await http().get('/pos/qr/m/' + first).expect(200)).body).toEqual({ redirect: next });
    await http().get('/pos/qr/m/' + next).expect(200);
    await http().get('/pos/qr/m/yok-' + tag).expect(404);
    // Eski adres yalnız sahibi tarafından yeniden alınabilir.
    await b.api.post(qrMenu(b) + '/slug').send({ slug: first }).expect(409);
    expect(await audits('pos.qr_slug_changed')).toBe(2);
    // Masa QR bağlantısı değişmez.
    expect((await guestMenu()).table).toBeTruthy();
  });

  it('eski adres 90 gün yönlenir, süre dolunca bulunamaz; yeni adres açık kalır', async () => {
    const tag = randomUUID().slice(0, 8);
    const old = 'eski-' + tag, next = 'guncel-' + tag;
    for (const slug of [old, next]) await a.api.post(qrMenu(a) + '/slug').send({ slug }).expect(200);
    const retire = (ago: string) => db.query('UPDATE pos_qr_menu_slugs SET retired_at = now() - $2::interval WHERE slug = $1', [old, ago]);
    const forwarding = async () => (await a.api.get(qrMenu(a)).expect(200)).body.slugs.some((s: { slug: string; active: boolean }) => s.slug === old && !s.active);
    await retire('89 days 23 hours');
    expect((await http().get('/pos/qr/m/' + old).expect(200)).body).toEqual({ redirect: next });
    expect(await forwarding()).toBe(true);
    await retire('90 days 1 minute');
    await http().get('/pos/qr/m/' + old).expect(404);
    expect(await forwarding()).toBe(false);
    await http().get('/pos/qr/m/' + next).expect(200);
  });

  it('vurgu rengi ve yorum bağlantısı misafir menüsüne gider; geçersizi kaydedilmez', async () => {
    const reviews = 'https://g.page/r/ornek/review';
    await a.save('/menu', { ...menu, color: '#C2410C', reviews });
    expect((await guestMenu()).style).toMatchObject({ color: '#C2410C', reviews });
    for (const bad of [{ color: 'kırmızı' }, { color: '#fff' }, { reviews: 'http://g.page/r' }, { reviews: 'javascript:alert(1)' }]) await a.save('/menu', { ...menu, ...bad }, 400);
    // Reddedilen kayıt yayındaki ayarı bozmaz.
    expect((await guestMenu()).style).toMatchObject({ color: '#C2410C', reviews });
    await a.save('/menu', menu);
  });

  it('beş tema misafir menüsüne gider; bilinmeyen tema ve dış adresteki görsel kaydedilmez', async () => {
    for (const theme of ['LIGHT', 'DARK', 'OLIVE', 'SEA', 'SPICE']) {
      await a.save('/menu', { ...menu, theme });
      expect((await guestMenu()).style.theme).toBe(theme);
    }
    for (const bad of [{ theme: 'PEMBE' }, { logo: 'https://ornek.invalid/l.png' }, { cover: 'https://ornek.invalid/k.png' }]) await a.save('/menu', { ...menu, ...bad }, 400);
    await a.save('/menu', menu);
  });

  it('konum sınırı açıkken sipariş ve garson çağrısı yalnız şube yarıçapı içinden kabul edilir', async () => {
    await db.query('UPDATE branches SET latitude = 41, longitude = 29, geofence_radius_m = 200 WHERE id = $1', [a.branchId]);
    await a.api.put('/pos/settings').send({ businessId: a.businessId, settings: { waiterCalls: true } }).expect(200);
    await a.save('/menu', { ...menu, calls: true, gps: true });
    const call = (where: object, status: number) => http().post('/pos/qr/call').set('x-menu-token', token).send({ session, kind: 'WAITER', ...where }).expect(status);
    // 0,001 derece enlem yaklaşık 111 m, 0,003 derece yaklaşık 334 m.
    const near = { latitude: 41.001, longitude: 29 }, far = { latitude: 41.003, longitude: 29 };
    for (const [where, message] of [[{}, /konum izni/], [far, /hizmet alanı dışında/]] as const) {
      expect((await order(where, 403)).body.message).toMatch(message);
      expect((await call(where, 403)).body.message).toMatch(message);
    }
    const placed = (await order(near)).body;
    await a.post('/qr/' + placed.id, { approve: false });
    await call(near, 201);
    // Sınır kapanınca konum istenmez; çağrı kapanınca çağrı reddedilir.
    await a.save('/menu', { ...menu, calls: false, gps: false });
    await a.post('/qr/' + (await order({})).body.id, { approve: false });
    await call(near, 403);
    await a.save('/menu', menu);
  });

  it('rapor: farklı oturum, tıklama, kategori payı ve saatlik yoğunluk ziyaretlerden hesaplanır', async () => {
    const { businessId } = b;
    const cat = async (name: string) => (await b.api.post('/pos/menu/categories').send({ businessId, name }).expect(201)).body.id as string;
    const food = async (name: string, menuCategoryId: string) => (await b.api.post('/pos/menu/items').send({ businessId, name, price: 1000, taxRateBp: 1000, menuCategoryId }).expect(201)).body.id as string;
    const drinks = await cat('Sıcak içecek');
    const [tea, coffee, cake] = [await food('Bitki çayı', drinks), await food('Kahve', drinks), await food('Kek', await cat('Tatlı'))];
    await b.save('/menu', menu);
    const code = (await b.api.get(b.panel).expect(200)).body.links.find((l: { id: string | null }) => l.id === null).url.split('#')[1];
    const visit = (who: string, itemId?: string) => http().post('/pos/qr/visit').set('x-menu-token', code).send({ session: who, ...(itemId ? { itemId } : {}) }).expect(201);
    const [first, second] = [randomUUID(), randomUUID()];
    // Dün 09.30 ve 10.30 UTC (İstanbul'da 12.30 ve 13.30).
    const at = (hour: number) => new Date(new Date(Date.now() - 86_400_000).setUTCHours(hour, 30, 0, 0)).toISOString();
    const stamp = (hour: number) => db.query("UPDATE pos_qr_visits SET created_at = $2 WHERE account_id = $1 AND created_at > now() - interval '5 minutes'", [b.accountId, at(hour)]);
    // Birinci misafir menüyü iki kez açar: iki açılış, tek oturum. İkinci misafir bir saat sonra gelir.
    for (const itemId of [undefined, undefined, tea, tea, coffee]) await visit(first, itemId);
    await stamp(9);
    for (const itemId of [undefined, cake, b.item, tea]) await visit(second, itemId);
    await stamp(10);

    const r = (await b.api.get(b.panel + '/report').expect(200)).body;
    expect(r.timezone).toBe('Europe/Istanbul');
    expect(r.totals).toMatchObject({ opens: 3, clicks: 6, sessions: 2 });
    expect(r.categories).toHaveLength(3);
    expect(r.categories[0]).toEqual({ name: 'Sıcak içecek', clicks: 4, shareBp: 6667 });
    expect(r.categories).toEqual(expect.arrayContaining([{ name: 'Tatlı', clicks: 1, shareBp: 1667 }, { name: null, clicks: 1, shareBp: 1667 }]));
    expect(r.products.find((p: { name: string }) => p.name === 'Bitki çayı')).toMatchObject({ clicks: 3, views: 2, category: 'Sıcak içecek' });
    expect(r.hours.filter((h: { opens: number; clicks: number }) => h.opens || h.clicks).map(({ hour, opens, clicks, shareBp }: Record<string, number>) => ({ hour, opens, clicks, shareBp }))).toEqual([
      { hour: 12, opens: 2, clicks: 3, shareBp: 5556 }, { hour: 13, opens: 1, clicks: 3, shareBp: 4444 },
    ]);
  });

  it('rapor: ürüne bakan iki misafirden ödemesi alınan bir alım oranı yarıya indirir; ödenmemiş sipariş sayılmaz', async () => {
    const own = randomUUID(), other = randomUUID();
    const visit = (who: string) => http().post('/pos/qr/visit').set('x-menu-token', token).send({ session: who, itemId: a.item }).expect(201);
    await visit(own); await visit(own); await visit(other);
    const row = async () => (await a.api.get(a.panel + '/report').expect(200)).body.products.find((p: { name: string }) => p.name === 'Örnek ürün');
    const placed = (await order({ session: own })).body;
    await a.post('/qr/' + placed.id, { approve: true });
    expect(await row()).toMatchObject({ clicks: 3, views: 2, bought: 0, missedBp: 10000 });
    const { ticket_id: id } = (await db.query('SELECT ticket_id FROM pos_qr_requests WHERE id = $1', [placed.id])).rows[0];
    const ticket = (await a.t.get('/pos/tickets/' + id).expect(200)).body;
    const cash = (await a.api.get('/pos/payment-methods').query({ businessId: a.businessId }).expect(200)).body.methods.find((m: { kind: string }) => m.kind === 'CASH').id;
    expect((await a.kit.cmd(a.t, ticket, { type: 'PAY', paymentMethodId: cash })).ticket.status).toBe('PAID');
    expect(await row()).toMatchObject({ clicks: 3, views: 2, bought: 1, missedBp: 5000 });
  });

  it('basılı menü PDF; yabancı hesap okuyamaz', async () => {
    const res = await a.api.get(qrMenu(a) + '/pdf?lang=en&qr=1&calories=1').expect(200);
    expect(res.headers['content-type']).toMatch(/pdf/);
    expect(res.headers['content-disposition']).toMatch(/menu-.*-en\.pdf/);
    await a.api.get(qrMenu(a) + '/pdf?lang=xx').expect(400);
    await b.api.get(qrMenu(b, a.branchId) + '/pdf').expect(404);
    await b.api.get(qrMenu(b, a.branchId)).expect(404);
    expect(await audits('pos.qr_menu_printed')).toBe(1);
  });
});
