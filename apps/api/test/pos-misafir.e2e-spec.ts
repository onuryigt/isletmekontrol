import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import request from 'supertest';
import { defaults } from '../src/pos/delivery/settings';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp, kitchenItems } from './pos6-kit';

jest.setTimeout(120000);
describe('E12 · Misafir, kiosk ve numaratör', () => {
  let app: INestApplication, db: Client, a: DeliveryKit, b: DeliveryKit;
  let table: string, token: string, second: string, board: string, boardId: string;
  const session = randomUUID();
  const menu = { ...defaults.qr, published: true, orders: true, kiosk: true, theme: 'OLIVE',
    instagram: 'https://i.invalid', facebook: 'https://f.invalid', website: 'https://w.invalid' };
  const get = () => request(app.getHttpServer()).get('/pos/qr').set('x-menu-token', token).expect(200);
  const guest = (path: string, dto: object, status = 201, code = token) =>
    request(app.getHttpServer()).post('/pos/qr/' + path).set('x-menu-token', code).send({ session, ...dto }).expect(status);
  const lines = () => [a.line, { menuItemId: second, quantity: 2, note: 'Soğuk' }];
  async function device(k: DeliveryKit, role: 'KIOSK' | 'KDS') {
    const t = await k.kit.pairedTerminal(k.owner, k.branchId, role);
    const profile = (await k.api.post('/pos/terminal-profiles').send({ businessId: k.businessId, name: role, role }).expect(201)).body;
    await k.api.patch('/pos/terminals/' + t.id).send({ profileId: profile.id }).expect(200);
    return k.kit.terminal(t.deviceToken);
  }
  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    a = await deliveryKit(app, 'Örnek A'); b = await deliveryKit(app, 'Örnek B');
    const { branchId, businessId } = a;
    second = (await a.api.post('/pos/menu/items').send({ businessId, name: 'Örnek içecek', price: 500, taxRateBp: 1000 }).expect(201)).body.id;
    table = await a.table();
    const stationId = (await a.api.post('/pos/stations').send({ businessId, name: 'Hazırlık', isDefault: true }).expect(201)).body.id;
    await a.api.post('/pos/printers').send({ branchId, name: 'Hazırlık', kind: 'KDS', connection: 'NONE', stationId }).expect(201);
    const screen = (await a.api.post('/pos/order-boards').send({ branchId, name: 'Örnek TV', theme: 'BLUE_ORANGE', channels: ['KIOSK'] }).expect(201)).body;
    board = '/pos/board/' + screen.key;
    boardId = screen.board.id;
    await a.save('/menu', menu);
    token = (await a.api.get(a.panel).expect(200)).body.links.find((l: { id: string }) => l.id === table).url.split('#')[1];
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('E·P-09/20–22 · irtibat şifreli, şube dışına çıkmaz', async () => {
    await a.post('/customer', { ...a.customer, label: 'İş', contact: '05000000001' });
    const [c] = (await a.post('/customers', { query: '500000' })).body;
    expect(c.addresses[0]).toMatchObject({ label: 'İş', contact: '905000000001' });
    expect((await db.query('SELECT contact_cipher FROM pos_addresses WHERE id=$1', [c.addresses[0].id])).rows[0].contact_cipher).not.toContain('500000');
    expect((await b.post('/customers', { query: '500000' })).body).toEqual([]);
    await b.post('/customer', { ...b.customer, addressId: c.addresses[0].id }, 404);
  });

  it('E·P-10/08,09,11,15 ve E·P-11/10–12,16 · hesap görseli, etiket ve tekil kod', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    await a.api.post(a.panel + '/image').expect(400);
    const logo = (await a.api.post(a.panel + '/image').attach('file', png, 'logo.png').expect(201)).body.url;
    await request(app.getHttpServer()).get(logo).expect(200).expect('Content-Type', /png/);
    const cover = '/pos/images/' + a.accountId + '/' + randomUUID() + '.jpg';
    const products = [{ itemId: a.item, tag: 'Yeni', hidden: false, rank: 0, description: '', allergens: '' }];
    await a.save('/menu', { ...menu, logo, cover, products, slides: [cover] });
    const m = (await get()).body;
    expect(m.style).toMatchObject({ theme: 'OLIVE', logo, cover, instagram: menu.instagram, facebook: menu.facebook, website: menu.website });
    expect(m.items.find((i: { id: string }) => i.id === a.item).tag).toBe('Yeni');
    await b.save('/menu', { ...menu, logo }, 400);
    await b.save('/menu', { ...menu, slides: [cover] }, 400);
    await b.api.post(a.panel + '/image').expect(404);
    await a.api.get(a.panel + '/codes?card=' + table).expect(200).expect('Content-Type', /pdf/);
    await b.api.get(b.panel + '/codes?card=' + table).expect(404);
  });

  it('E·P-11/17–20 · tek oturum tek görüş, yabancı hesap okuyamaz veya değiştiremez', async () => {
    await guest('feedback', {}, 400);
    await guest('feedback', { stars: 2 });
    const answers = { stars: 4, mood: 'GOOD', recommend: false, comment: 'Deneme' };
    await guest('feedback', answers);
    await guest('feedback', answers, 403, token.replace(a.accountId, b.accountId));
    expect((await a.api.get(a.panel + '/report')).body.feedback).toEqual([expect.objectContaining(answers)]);
    expect((await b.api.get(b.panel + '/report')).body.feedback).toEqual([]);
  });

  it('E·P-10/18,22,23 · tek karar, ret, tekrar, yabancı kalem, garson ve doğrudan mutfak', async () => {
    await a.api.post('/pos/ops/promotions').send({ businessId: a.businessId, name: 'Örnek indirim', effectType: 'PERCENT', effectValue: 1000, itemIds: [second] }).expect(201);
    const ticket = (await a.t.post('/pos/tickets').send({ tableId: table, clientOpId: randomUUID() }).expect(200)).body.ticket;
    const dto = { ticketToken: (await get()).body.ticketToken, requestId: randomUUID(), lines: lines() };
    await guest('quote', { ...dto, lines: [a.line, b.line] }, 400);
    await guest('order', { ...dto, lines: [a.line, b.line] }, 400);
    await guest('order', { ...dto, lines: [{ ...a.line, price: 1 }] }, 400);
    expect((await guest('quote', dto)).body).toMatchObject({ subtotal: 11000, total: 10900, discount: 100 });
    const first = (await guest('order', dto)).body;
    expect((await guest('order', dto)).body.id).toBe(first.id);
    await guest('order', { ...dto, lines: [a.line] }, 409);
    expect((await a.get('/inbox')).body.requests).toMatchObject([{ lines: lines() }]);
    expect(await kitchenItems(db, ticket.id)).toHaveLength(0);
    await b.post('/qr/' + first.id, { approve: true }, 404);
    await a.post('/qr/' + first.id, { approve: false });
    expect((await guest('track', { id: first.id })).body.status).toBe('REJECTED');
    const { id } = (await guest('order', { ...dto, requestId: randomUUID() })).body;
    await a.post('/qr/' + id, { approve: true });
    expect((await a.t.get('/pos/tickets/' + ticket.id)).body.total).toBe(10900);
    expect(await kitchenItems(db, ticket.id)).toHaveLength(2);
    await guest('track', { id, session: randomUUID() }, 404);
    await a.t.post('/pos/tickets/' + ticket.id + '/unlock').expect(200);
    await a.save('/menu', { ...menu, direct: true });
    const auto = (await guest('order', { ...dto, requestId: randomUUID() })).body;
    expect(auto.status).toBe('APPROVED');
    expect((await guest('track', { id: auto.id })).body.status).toBe('QUEUED');
    expect(await kitchenItems(db, ticket.id)).toHaveLength(4);
    expect((await a.get('/inbox')).body.requests).toHaveLength(0);
  });

  it('E·S-14, X-08/10, C·P3-18/05 · cihaz ve oturum sınırı, tek fiş, aynı numara KDS ve TV’de', async () => {
    const path = '/pos/qr/kiosk';
    const kiosk = await device(a, 'KIOSK'), other = await device(b, 'KIOSK'), kds = await device(a, 'KDS');
    await a.t.get(path).expect(403);
    await b.save('/menu', { ...menu, kiosk: false });
    await other.get(path).expect(403);
    await b.save('/menu', menu);
    const m = (await kiosk.get(path).expect(200)).body;
    const dto = { session: m.session, ticketToken: m.ticketToken, lines: lines(), requestId: randomUUID() };
    await other.post(path + '/quote').send({ ...dto, lines: [b.line] }).expect(403);
    await other.post(path + '/order').send(dto).expect(400);
    await kiosk.post(path + '/order').send({ ...dto, session: randomUUID() }).expect(403);
    // X-08/15 · Kiosk aynı şubenin alt sınırını uygular, fiyat gizliyken de sipariş reddedilir.
    const preview = (await kiosk.post(path + '/quote').send(dto).expect(201)).body;
    await a.save('/settings', { ...defaults.branch, minimum: preview.total + 1 });
    // Ret sepetin tutarını ve eksik kalanı taşır; hesap da sipariş de yine 400'dür.
    const { suggestions: _suggestions, ...cartPrice } = preview;
    for (const action of ['quote', 'order']) {
      expect((await kiosk.post(`${path}/${action}`).send(dto).expect(400)).body).toEqual({
        statusCode: 400, code: 'QR_MINIMUM', message: 'Sepet şubenin alt sınırının altında. Sepete ürün ekleyin.', minimum: preview.total + 1, missing: 1, ...cartPrice,
      });
    }
    // Fiyat gizliyse tutar da sınır da yazılmaz.
    await a.save('/menu', { ...menu, showRequestPrice: false });
    expect((await kiosk.post(path + '/quote').send(dto).expect(400)).body).toEqual({ statusCode: 400, code: 'QR_MINIMUM', message: 'Sepet şubenin alt sınırının altında. Sepete ürün ekleyin.' });
    await kiosk.post(path + '/order').send(dto).expect(400);
    await a.save('/settings', { ...defaults.branch, minimum: preview.total });
    expect((await kiosk.post(path + '/quote').send(dto).expect(201)).body).toEqual({ total: null });
    await a.save('/settings', defaults.branch);
    await a.save('/menu', menu);
    const kitchen = (quickSaleKitchen: boolean) => a.api.put('/pos/print-settings').send({ businessId: a.businessId, values: { quickSaleKitchen } }).expect(200);
    await kitchen(false);
    await kiosk.post(path + '/order').send(dto).expect(409);
    await kitchen(true);
    const [one, two] = await Promise.all([1, 2].map(() => kiosk.post(path + '/order').send(dto).expect(201)));
    expect(one.body).toEqual(two.body);
    await kiosk.post(path + '/order').send({ ...dto, requestId: randomUUID() }).expect(409);
    const track = { session: m.session, id: one.body.id };
    await other.post(path + '/track').send(track).expect(404);
    const tv = async () => (await request(app.getHttpServer()).get(board).expect(200)).body.columns;
    const { queued } = await tv();
    expect(queued).toEqual([expect.objectContaining({ number: one.body.number })]);
    const items = await kitchenItems(db, queued[0].ticketId);
    expect(items).toHaveLength(2);
    for (const item of items) await kds.post('/pos/kds/items/' + item.id + '/status').send({ version: item.version, status: 'READY' }).expect(200);
    expect((await tv()).ready[0].number).toBe(one.body.number);
    expect((await kiosk.post(path + '/track').send(track).expect(201)).body).toEqual({ number: one.body.number, status: 'READY' });
  });

  it('E·P-04/16,17,25 · bağlantı listede yok, yalnız yetkili açar ve yenileyebilir', async () => {
    const path = '/pos/order-boards/' + boardId;
    await b.api.post(path + '/link').expect(404);
    const old = (await a.api.post(path + '/link').expect(200)).body.path;
    expect(old).toBe(board.replace('/pos/board', '/numarator'));
    const list = await a.api.get('/pos/order-boards').query({ branchId: a.branchId }).expect(200);
    expect(list.text).not.toContain(old.split('/').pop());
    const next = (await a.api.post(path + '/rotate-key').expect(200)).body;
    expect((await a.api.post(path + '/link').expect(200)).body.path).toBe(next.path);
    await request(app.getHttpServer()).get(board).expect(404);
  });
});
