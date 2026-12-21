import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import request from 'supertest';

import { signup, SignedUp } from './helpers';
import { posKit } from './pos-helpers';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(180_000);

/**
 * u-sadakat-qr: cüzdan kartında şube harita bağlantısı (15), sadakat
 * adisyonundan üyenin hareketine geçiş ve puanı yazılmamış üyeli adisyon (17),
 * hareketi satırdan düzeltme talebine çevirme (18).
 */
describe('Üstünlük turu · kasada sadakat', () => {
  let app: INestApplication;
  let db: Client;
  let a: SignedUp;
  let b: SignedUp;
  let device: string;
  let session: string;
  let cheap: string;
  let dear: string;
  let cash: string;
  let second: { token: string; membershipId: string; name: string };
  const { api, invite, pairedTerminal, terminal, login, cmd } = posKit(() => app, () => a);
  const pos = () => terminal(device, session);
  const root = '/pos-admin/loyalty';
  const control = root + '/control';
  const records = (query: Record<string, string>) => api(a).get(root + '/records').query({ businessId: a.businessId, ...query });
  const setup = (over: Record<string, unknown> = {}) => ({
    businessId: a.businessId, name: 'Tur kartı', active: true, type: 'POINTS', productMode: false, earnRateBp: 500,
    earn: [], rewards: [], excluded: [], theme: 'Kahve', icon: 'Kahve', location: 'Moda sahili', appleLogo: '', samsungLogo: '',
    samsungColor: '#abcdef', verifyEmail: false, qrTopUp: false, ...over,
  });
  async function customer(name: string) {
    return (await api(a).post('/loyalty/members').send({ businessId: a.businessId, name, consent: true }).expect(201)).body as { id: string; code: string };
  }
  async function paid(item: string, code: string) {
    let t = (await pos().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    t = (await cmd(pos(), t, { type: 'ADD_ITEM', menuItemId: item, quantity: 1 })).ticket;
    t = (await cmd(pos(), t, { type: 'SET_CUSTOMER', customer: code })).ticket;
    t = (await pos().post('/pos/tickets/' + t.id + '/unlock').expect(200)).body.ticket;
    return (await cmd(pos(), t, { type: 'PAY', paymentMethodId: cash })).ticket as { id: string; number: number };
  }

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    a = await signup(app, 'Sadakat tur bir');
    b = await signup(app, 'Sadakat tur iki');
    for (const account of [a, b]) {
      for (const key of ['POS', 'LOYALTY']) await api(account, account).put('/modules/' + key).send({ enabled: true }).expect(200);
    }
    const { businessId } = a;
    second = await invite('İşletme Yöneticisi', [{ businessId }], 'İkinci Yönetici');
    const actor = await invite('Şube Müdürü', [{ branchId: a.branchId }], 'Kasa yetkilisi');
    await api(a).put('/pos/staff/' + actor.membershipId + '/pin').send({ pin: '8642' }).expect(200);
    device = (await pairedTerminal(a, a.branchId)).deviceToken;
    session = await login(device, actor.membershipId, '8642');
    cheap = (await api(a).post('/pos/menu/items').send({ businessId, name: 'Su', price: 1000, taxRateBp: 1000 }).expect(201)).body.id;
    dear = (await api(a).post('/pos/menu/items').send({ businessId, name: 'Menü', price: 60000, taxRateBp: 1000 }).expect(201)).body.id;
    await api(a).put(root).send(setup()).expect(200);
    // Alt tutar sınırı: altındaki adisyon kazanım yazmaz (puansız üyeli adisyon örneği).
    await db.query('UPDATE loyalty_programs SET min_spend=50000 WHERE business_id=$1', [businessId]);
    const methods = (await api(a).get('/pos/payment-methods').query({ businessId }).expect(200)).body.methods;
    cash = methods.find((m: { kind: string }) => m.kind === 'CASH').id;
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('15 · kart konumu seçilen şubenin harita bağlantısıyla verilir; adresi olmayan şube reddedilir', async () => {
    const info = async () => {
      const token = (await api(a).get(root).query({ businessId: a.businessId }).expect(200)).body.joinUrl.split('#')[1];
      return (await request(app.getHttpServer()).get('/pos/loyalty-join').set('x-join-token', token).expect(200)).body;
    };
    expect(await info()).toMatchObject({ location: 'Moda sahili', mapUrl: null });
    const moda = (await api(a).post('/branches').send({ businessId: a.businessId, name: 'Moda', latitude: 40.9853, longitude: 29.0264 }).expect(201)).body.id;
    const branches = (await api(a).get(root).query({ businessId: a.businessId }).expect(200)).body.branches;
    expect(branches).toEqual(expect.arrayContaining([expect.objectContaining({ id: moda, mapUrl: expect.stringContaining('40.985300%2C29.026400') })]));
    expect(branches.find((x: { id: string }) => x.id === a.branchId).mapUrl).toBeNull();
    // Konumu ve adresi olmayan şube harita bağlantısı üretemez.
    expect((await api(a).put(root).send(setup({ locationBranchId: a.branchId })).expect(400)).body.message).toMatch(/adresi ya da konumu yok/);
    // Başka hesabın şubesi seçilemez.
    await api(a).put(root).send(setup({ locationBranchId: b.branchId })).expect(404);
    await api(a).put(root).send(setup({ locationBranchId: moda })).expect(200);
    expect(await info()).toMatchObject({ location: 'Moda sahili', mapUrl: 'https://www.google.com/maps/search/?api=1&query=40.985300%2C29.026400' });
    expect((await api(a).get(root).query({ businessId: a.businessId }).expect(200)).body.rules.locationBranchId).toBe(moda);
  });

  it('17 · üyeli ama puanı yazılmamış adisyon işaretlenir; adisyondan üyenin hareketine süzülür', async () => {
    const m = await customer('Puansız üye');
    const other = await customer('Başka üye');
    const low = await paid(cheap, m.code);
    const high = await paid(dear, m.code);
    await paid(dear, other.code);
    const rows = (await records({ view: 'tickets', q: 'Puansız' }).expect(200)).body.items;
    expect(rows.find((r: { id: string }) => r.id === low.id)).toMatchObject({ memberId: m.id, missingPoints: true });
    expect(rows.find((r: { id: string }) => r.id === high.id)).toMatchObject({ memberId: m.id, missingPoints: false });
    const missing = (await records({ view: 'tickets', missing: 'yes' }).expect(200)).body.items;
    expect(missing.map((r: { id: string }) => r.id)).toEqual([low.id]);
    // Tek üyeye süzme: adisyonlar ve hareketler.
    const own = (await records({ view: 'tickets', memberId: m.id }).expect(200)).body.items;
    expect(own.every((r: { memberId: string }) => r.memberId === m.id)).toBe(true);
    expect(own).toHaveLength(2);
    const history = (await records({ view: 'history', memberId: m.id }).expect(200)).body.items;
    expect(history.length).toBeGreaterThan(0);
    expect(history.every((r: { memberId: string; name: string }) => r.memberId === m.id && r.name === 'Puansız üye')).toBe(true);
    await records({ view: 'tickets', missing: 'no' }).expect(400);
    await records({ view: 'history', memberId: 'üye' }).expect(400);
    // Başka hesap bu işletmenin kayıtlarına ulaşamaz.
    await api(b, b).get(root + '/records').query({ businessId: a.businessId, view: 'history', memberId: m.id }).expect(404);
  });

  it('18 · hareket satırdan düzeltme talebine çevrilir, dört göz onayıyla işlenir, ikinci kez açılamaz', async () => {
    const m = await customer('Düzeltme üyesi');
    await paid(dear, m.code);
    const [earn] = (await records({ view: 'history', memberId: m.id, kind: 'EARN' }).expect(200)).body.items;
    expect(earn).toMatchObject({ kind: 'EARN', status: 'SUCCESS', correction: null });
    expect(earn.points).toBeGreaterThan(0);
    const url = control + '/transactions/' + earn.id + '/correction';
    const body = (points: number, note = 'Yanlış üyeye yazıldı') => ({ businessId: a.businessId, points, note });
    // Aynı yönde, hareketten büyük ya da sıfır düzeltme olmaz.
    await api(a).post(url).send(body(5)).expect(400);
    await api(a).post(url).send(body(-(earn.points + 1))).expect(400);
    await api(a).post(url).send(body(0)).expect(400);
    await api(a).post(url).send(body(-1, '  ')).expect(400);
    await api(b, b).post(url).send(body(-1)).expect(404);
    const req = (await api(a).post(url).send(body(-earn.points)).expect(201)).body;
    expect(req).toMatchObject({ status: 'PENDING', points: -earn.points });
    await api(a).post(url).send(body(-1)).expect(409);
    expect((await records({ view: 'history', memberId: m.id, kind: 'EARN' }).expect(200)).body.items[0].correction).toBe('PENDING');
    const pending = (await api(a).get(control + '/adjust-requests').query({ businessId: a.businessId }).expect(200)).body.items;
    expect(pending.find((r: { id: string }) => r.id === req.id)).toMatchObject({ sourceTransactionId: earn.id, mine: true });
    // Talep eden onaylayamaz; ikinci yönetici onaylar ve bakiye düşer.
    await api(a).post(control + '/adjust-requests/' + req.id + '/approve').send({ businessId: a.businessId }).expect(403);
    expect((await api(second).post(control + '/adjust-requests/' + req.id + '/approve').send({ businessId: a.businessId }).expect(201)).body).toMatchObject({ status: 'APPROVED', balance: 0 });
    expect((await records({ view: 'history', memberId: m.id, kind: 'EARN' }).expect(200)).body.items[0].correction).toBe('APPROVED');
    await api(a).post(url).send(body(-1)).expect(409);
    // Veritabanı da aynı hareket için ikinci açık talebi reddeder.
    await expect(db.query(`INSERT INTO loyalty_adjust_requests (id, account_id, business_id, member_id, points, note, status, requested_by_name, source_transaction_id)
      VALUES ($1, $2, $3, $4, -1, 'el ile', 'PENDING', 'Deneme', $5)`, [randomUUID(), a.accountId, a.businessId, m.id, earn.id])).rejects.toThrow(/loyalty_adjust_requests_source_open_key/);
  });
});
