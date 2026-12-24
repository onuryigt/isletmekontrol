import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { MobileKit, mobileKit } from './mobil-tekrar-kit';

jest.setTimeout(180_000);

/** Bakiye gönderme ve hediye alma: yanıtı kaybolan istek ikinci kez puan düşürmez, eşzamanlı istekler sınırı aşmaz. */
describe('Müşteri uygulaması · hediyede istek tekrarı', () => {
  let k: MobileKit;
  const balance = async (m: { me: () => Promise<{ member: { balance: number } }> }) => (await m.me()).member.balance;
  const statuses = (r: { status: number }[]) => r.map((x) => x.status).sort();
  beforeAll(async () => { k = await mobileKit(); });
  afterAll(async () => { await k?.db.end(); await k?.app.close(); });

  it('aynı kimlikle yinelenen puan hediyesi tek kayıttır; içerik ya da kişi değişirse reddedilir', async () => {
    const [from, to, third] = [await k.member('Gönderen Üye', 1000), await k.member('Alan Üye'), await k.member('Üçüncü Üye', 1000)];
    const clientRequestId = randomUUID();
    const body = { toCode: to.code, points: 100, note: 'Kahve', clientRequestId };
    // Aynı anda dört kez.
    const all = await Promise.all([0, 1, 2, 3].map(() => from.post('/gifts', body)));
    expect(statuses(all)).toEqual([201, 201, 201, 201]);
    expect(new Set(all.map((r) => r.body.id))).toEqual(new Set([clientRequestId]));
    expect(all.filter((r) => r.body.duplicate)).toHaveLength(3);
    expect([await balance(from), await balance(to)]).toEqual([900, 100]);
    // Sonradan yineleme de ilk kaydı döndürür.
    expect((await from.post('/gifts', body).expect(201)).body).toMatchObject({ id: clientRequestId, duplicate: true, balance: 900 });
    for (const [who, change] of [[from, { points: 200 }], [from, { note: 'Çay' }], [from, { toCode: third.code }], [third, {}]] as const) {
      expect((await who.post('/gifts', { ...body, ...change }).expect(409)).body.code).toBe('REQUEST_ID_REUSED');
    }
    // Başka hesabın üyesi kimliğin kullanıldığını bu iletiden öteye öğrenemez.
    const [x, y] = [await k.member('Başka Hesap', 1000, k.b), await k.member('Başka Alan', 0, k.b)];
    expect((await x.post('/gifts', { ...body, toCode: y.code }).expect(409)).body.code).toBe('REQUEST_ID_REUSED');
    expect(await balance(x)).toBe(1000);
    // Reddedilen istek kimliği tüketmez; kimliksiz (eski ekran) ve boş kimlikli istek olağan yazılır.
    const later = randomUUID();
    await from.post('/gifts', { toCode: to.code, points: 5000, clientRequestId: later }).expect(400);
    expect((await from.post('/gifts', { toCode: to.code, points: 50, clientRequestId: later }).expect(201)).body).toMatchObject({ id: later, balance: 850 });
    expect((await from.post('/gifts', { toCode: to.code, points: 50, clientRequestId: null }).expect(201)).body.duplicate).toBeUndefined();
    // Günlük sınır dolduktan sonra yanıtı kaybolan istek yine ilk sonucu alır.
    await from.post('/gifts', { toCode: to.code, points: 1 }).expect(429);
    expect((await from.post('/gifts', body).expect(201)).body.duplicate).toBe(true);
    expect((await from.me()).acceptsRequestId).toBe(true);
  });

  it('birbirine aynı anda hediye gönderen üyeler kilitlenmez; aynı anda gelen hediyeler günlük sınırı ve bakiyeyi aşmaz', async () => {
    const [x, y] = [await k.member('Karşılıklı Bir', 10_000), await k.member('Karşılıklı İki', 10_000)];
    for (let i = 0; i < 3; i++) {
      const both = await Promise.all([x.post('/gifts', { toCode: y.code, points: 10 }), y.post('/gifts', { toCode: x.code, points: 10 })]);
      expect(statuses(both)).toEqual([201, 201]);
    }
    const z = await k.member('Aceleci Üye', 10_000);
    expect(statuses(await Promise.all([0, 1, 2, 3, 4].map(() => z.post('/gifts', { toCode: y.code, points: 10 }))))).toEqual([201, 201, 201, 429, 429]);
    const poor = await k.member('Az Puanlı', 15);
    expect(statuses(await Promise.all([0, 1].map(() => poor.post('/gifts', { toCode: y.code, points: 10 }))))).toEqual([201, 400]);
    expect(await balance(poor)).toBe(5);
  });

  it('hediye kodu: aynı istek tek kod verir, üye sınırı eşzamanlı istekte aşılmaz, iptalin tekrarı puanı ikinci kez geri vermez', async () => {
    const gift = async (extra: object) => (await k.a.api.post('/mobile-admin/catalog').query(k.q).send({ name: 'Hediye ' + randomUUID().slice(0, 4), points: 100, ...extra }).expect(201)).body.id as string;
    const [plain, once] = [await gift({ stock: 10 }), await gift({ perMemberLimit: 1 })];
    const m = await k.member('Kod Alan', 1000);
    const clientRequestId = randomUUID();
    const all = await Promise.all([0, 1, 2].map(() => m.post('/redemptions', { productId: plain, clientRequestId })));
    expect(statuses(all)).toEqual([201, 201, 201]);
    expect(new Set(all.map((r) => r.body.id + r.body.code)).size).toBe(1);
    expect(all[0].body.id).toBe(clientRequestId);
    expect(await balance(m)).toBe(900);
    expect((await m.post('/redemptions', { productId: once, clientRequestId }).expect(409)).body.code).toBe('REQUEST_ID_REUSED');
    expect((await (await k.member('Kod Çalan', 500)).post('/redemptions', { productId: plain, clientRequestId }).expect(409)).body.code).toBe('REQUEST_ID_REUSED');

    expect(statuses(await Promise.all([0, 1, 2].map(() => m.post('/redemptions', { productId: once }))))).toEqual([201, 409, 409]);
    expect(await balance(m)).toBe(800);

    const cancels = await Promise.all([0, 1, 2].map(() => m.post(`/redemptions/${clientRequestId}/cancel`)));
    expect(cancels.map((r) => [r.status, r.body.balance])).toEqual([[200, 900], [200, 900], [200, 900]]);
    expect(cancels.filter((r) => r.body.duplicate)).toHaveLength(2);
    expect((await k.rows('SELECT stock FROM mobile_gift_products WHERE id = $1', plain))[0].stock).toBe(10);
    // İptal edilen kodun isteği yinelenirse yeni kod çıkmaz.
    expect((await m.post('/redemptions', { productId: plain, clientRequestId }).expect(201)).body).toMatchObject({ duplicate: true, status: 'CANCELLED', code: null });
    expect(await balance(m)).toBe(900);
  });

  it('kasada teslim edilen kod: yanıtı kaybolan istek aynı adisyonda ilk sonucu döndürür; aynı anda iki teslimden biri geçer', async () => {
    const productId = (await k.a.api.post('/mobile-admin/catalog').query(k.q).send({ name: 'Kasada hediye', points: 100, menuItemId: k.a.item }).expect(201)).body.id;
    const m = await k.member('Teslim Alan', 1000);
    const code = (await m.post('/redemptions', { productId }).expect(201)).body.code;
    const open = async () => (await k.a.t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket.id as string;
    const [t1, t2] = [await open(), await open()];
    const body = { code, clientRequestId: randomUUID() };
    const first = (await k.a.t.post(`/pos/tickets/${t1}/mobile-gift`).send(body).expect(200)).body;
    const again = (await k.a.t.post(`/pos/tickets/${t1}/mobile-gift`).send(body).expect(200)).body;
    expect(again).toMatchObject({ lineId: first.lineId, productName: 'Kasada hediye', duplicate: true });
    expect((await k.rows('SELECT count(*)::int AS n FROM pos_ticket_lines WHERE ticket_id = $1', t1))[0].n).toBe(1);
    await k.a.t.post(`/pos/tickets/${t2}/mobile-gift`).send(body).expect(404);

    const next = (await m.post('/redemptions', { productId }).expect(201)).body.code;
    const both = await Promise.all([0, 1].map(() => k.a.api.post('/mobile-admin/redeem').send({ ...k.q, code: next })));
    expect(both.map((r) => r.status).filter((s) => s === 200)).toHaveLength(1);
  });
});
