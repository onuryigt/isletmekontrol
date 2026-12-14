import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createTestApp, signup, SignedUp } from './helpers';
import { posKit } from './pos-helpers';

jest.setTimeout(120_000);

describe('G4 · hesap sınırı ve panel işlemleri', () => {
  let app: INestApplication;
  let a: SignedUp;
  let b: SignedUp;
  const { api, invite, pairedTerminal, terminal, login, cmd } = posKit(() => app, () => a);
  beforeAll(async () => {
    app = await createTestApp();
    a = await signup(app, 'Deneme A');
    b = await signup(app, 'Deneme B');
    for (const account of [a, b]) {
      for (const key of ['POS', 'LOYALTY', 'API_ACCESS']) {
        await api(account, account).put('/modules/' + key).send({ enabled: true }).expect(200);
      }
    }
  });
  afterAll(async () => { await app?.close(); });

  it('D·S7/22 ve X-09 özel rol izinleri öteki hesaba geçmez, boş rol boş kalır', async () => {
    const keys = ['POS_MOVE_TABLE', 'POS_MERGE_TABLE', 'POS_MOVE_LINES', 'POS_ORDER_NOTIFY', 'POS_PAYMENT_NOTIFY', 'STOCK_CRITICAL_NOTIFY', 'STOCK_HANDOVER'];
    const permissions = [...keys.map((permission) => ({ permission, scope: 'BRANCH' })), ...['PANO_VIEW', 'BOSS_VIEW'].map((permission) => ({ permission, scope: 'ACCOUNT' }))];
    const role = (await api(a).post('/roles').send({ name: 'Deneme izinleri', permissions }).expect(201)).body;
    expect(role.permissions).toHaveLength(permissions.length);
    await api(b, b).patch('/roles/' + role.id).send({ permissions: [] }).expect(404);
    const empty = (await api(a).post('/roles').send({ name: 'Boş deneme', permissions: [] }).expect(201)).body;
    expect(empty.permissions).toHaveLength(0);
    const person = await invite('Personel', [{ branchId: a.branchId }], 'Görevli');
    await api(person).get('/overview/period').expect(403);
    expect((await api(person).get('/overview/pulse').expect(200)).body).toMatchObject({ inside: null, todayNet: null });
    await api(a).get('/overview/period').query({ branchId: b.branchId }).expect(404);
  });

  it('X-08/05 işletmelerin mola anahtarları bağımsızdır', async () => {
    await api(a).put('/attendance-policy').send({ businessId: a.businessId, breaksEnabled: false }).expect(200);
    expect((await api(a).get('/attendance-policy').query({ businessId: a.businessId }).expect(200)).body.breaksEnabled).toBe(false);
    await api(b, b).put('/attendance-policy').send({ businessId: a.businessId, breaksEnabled: true }).expect(404);
    expect((await api(b, b).get('/attendance-policy').query({ businessId: b.businessId }).expect(200)).body.breaksEnabled).toBe(true);
  });

  it('A·P-129/04, X-08/13, X-09/21–22, X-A01/09 PIN, hak, bildirim ve satış bağlantısı aynı hesapta kalır', async () => {
    const manager = await invite('Şube Müdürü', [{ branchId: a.branchId }], 'Yönetici');
    const pin = '/pos/staff/' + manager.membershipId + '/pin';
    await api(a).put(pin).send({ pin: '8642' }).expect(200);
    const status = (await api(a).get(pin + '-status').expect(200)).body;
    expect(status.hasPin).toBe(true);
    expect(status).not.toHaveProperty('pin');
    expect(status).not.toHaveProperty('pinHash');
    await api(b, b).get(pin + '-status').expect(404);
    const { businessId } = a;
    const item = (await api(a).post('/pos/menu/items').send({ businessId, name: 'Ürün', price: 1000, taxRateBp: 1000 }).expect(201)).body;
    await api(a).put('/pos-admin/staff-points/items/' + item.id).send({ staffAllowed: true, staffPoints: 3 }).expect(200);
    const wallet = '/pos-admin/staff-points/wallets/' + manager.membershipId;
    const body = { businessId, dailyPoints: 0, drinkItemId: item.id, freeItemLimit: 2 };
    await api(a).put(wallet).send(body).expect(200);
    await api(a).put(wallet).send({ ...body, businessId: b.businessId }).expect(404);
    await api(b, b).put(wallet).send({ ...body, businessId: b.businessId }).expect(404);
    const { deviceToken } = await pairedTerminal(a, a.branchId);
    const t = terminal(deviceToken, await login(deviceToken, manager.membershipId, '8642'));
    expect((await t.get('/pos/terminal/settings').expect(200)).body.can.assistant).toBe(false);
    await api(a).put('/modules/AI').send({ enabled: true }).expect(200);
    expect((await t.get('/pos/terminal/settings').expect(200)).body.can.assistant).toBe(true);
    const cash = (await api(a).get('/pos/payment-methods').query({ businessId }).expect(200)).body.methods.find((m: { kind: string }) => m.kind === 'CASH');
    const open = (await t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    const added = (await cmd(t, open, { type: 'ADD_ITEM', menuItemId: item.id, quantity: 1 })).ticket;
    const ready = (await t.post('/pos/tickets/' + added.id + '/unlock').expect(200)).body.ticket;
    await cmd(t, ready, { type: 'PAY', paymentMethodId: cash.id });
    for (const account of [a, b]) {
      const rows = (await api(account, account).get('/notifications?limit=100').expect(200)).body.items;
      for (const key of ['POS_ORDER_NOTIFY', 'POS_PAYMENT_NOTIFY']) {
        expect(rows.filter((r: { kind: string }) => r.kind === key)).toHaveLength(account === a ? 1 : 0);
      }
    }
  });

  it('X-L03/13 ve X-L06/14–15 davet, katılım, arşiv ve geri alma hesapla sınırlıdır', async () => {
    const { businessId } = a;
    const path = '/pos-admin/loyalty';
    const publicPath = '/pos/loyalty-join';
    await api(a).put('/loyalty/program').send({ businessId, active: true, name: 'Üyelik', type: 'STAMP', stampThreshold: 5 }).expect(200);
    const url = (await api(a).get(path).query({ businessId }).expect(200)).body.joinUrl;
    const token = new URL(url).hash.slice(1);
    const client = request(app.getHttpServer());
    await client.get(publicPath).set('x-join-token', token).expect(200);
    await client.get(publicPath).set('x-join-token', token.replace(businessId, b.businessId)).expect(403);
    const join = (consent: boolean) => client.post(publicPath).set('x-join-token', token).send({ name: 'Üye', consent });
    await join(false).expect(400);
    const { code } = (await join(true).expect(201)).body;
    expect(code).toMatch(/^\d{8}$/);
    const cards = async (cardState: string) => (await api(a).get(path + '/records').query({ businessId, view: 'cards', cardState, q: code }).expect(200)).body.items;
    const [card] = await cards('active');
    expect(card).toMatchObject({ name: 'Üye', archivedAt: null, balance: 0 });
    await api(b, b).get(path + '/records').query({ businessId, view: 'cards', cardState: 'all' }).expect(404);
    const member = '/loyalty/members/' + card.id;
    await api(b, b).post(member + '/archive').send({}).expect(404);
    await api(a).post(member + '/archive').send({}).expect(201);
    expect(await cards('active')).toHaveLength(0);
    expect(await cards('archived')).toHaveLength(1);
    await api(a).post(member + '/restore').send({}).expect(201);
    expect(await cards('active')).toHaveLength(1);
    await api(a).put('/loyalty/program').send({ businessId, active: false, name: 'Üyelik', type: 'STAMP' }).expect(200);
    await join(true).expect(404);
  });

  it('X-A01/02 kalan istek hakkı yalnız anahtarın hesabına döner', async () => {
    const path = '/api-access/keys';
    const { id } = (await api(a).post(path).send({ name: 'Deneme', scope: 'READ' }).expect(201)).body;
    const data = (await api(a).get(path).expect(200)).body;
    expect(data.keys).toContainEqual(expect.objectContaining({ id, remainingRequests: data.limits.perMinute || null }));
    expect((await api(b, b).get(path).expect(200)).body.keys).toHaveLength(0);
  });
});
