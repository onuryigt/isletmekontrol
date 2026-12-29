/** Üye tek kullanımlık kodu uygulamadan ekler, kasada okutur (docs/sozlesme/uygulama-kuponlari.md). */
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';

import { MobileKit, mobileKit } from './mobil-tekrar-kit';

jest.setTimeout(180_000);

describe('Müşteri uygulaması · kuponlarım', () => {
  let k: MobileKit;
  const P = '/pos/ops/promotions';
  type Who = Awaited<ReturnType<MobileKit['member']>>;
  const mine = async (m: Who) => (await k.http().get('/mobile-app/coupons').set(m.h).expect(200)).body.items;
  const add = (m: Who, code: string, status = 200) => m.post('/coupons', { code }).expect(status);
  const promo = async (body: object = {}) => (await k.a.api.post(P).send({ businessId: k.a.businessId, name: 'Kahve bizden', applyMode: 'COUPON', couponKind: 'SINGLE', effectType: 'FREE_ITEM', effectValue: 0, itemIds: [k.a.item], ...body }).expect(201)).body.id as string;
  const codes = async (id: string, count: number): Promise<string[]> => {
    await k.a.api.post(`${P}/${id}/coupons`).send({ requestId: randomUUID(), count }).expect(201);
    return (await k.a.api.get(`${P}/${id}/coupons`).query({ status: 'AVAILABLE' }).expect(200)).body.rows.map((r: any) => r.code);
  };

  beforeAll(async () => { k = await mobileKit(); });
  afterAll(async () => { await k?.db.end(); await k?.app.close(); });

  it('kod bir kez eklenir, listede durur, kasada kullanılınca durumu değişir', async () => {
    const id = await promo({ description: 'Personel notu', app: { text: 'Bir kahve' } });
    const [code] = await codes(id, 2);
    const [m, other] = [await k.member('Kodlu Üye'), await k.member('Meraklı Üye')];
    expect(await mine(m)).toEqual([]);
    const all = await Promise.all([0, 1, 2].map(() => m.post('/coupons', { code: code.toLowerCase().replace('-', ' ') })));
    expect(all.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(all.filter((r) => r.body.duplicate)).toHaveLength(2);
    expect(await mine(m)).toMatchObject([{ code, name: 'Kahve bizden', description: 'Bir kahve', freeItem: true, status: 'AVAILABLE', branches: [] }]);
    expect((await add(other, code, 409)).body.code).toBe('APP_COUPON_USED');
    expect((await k.a.api.get(`${P}/${id}/coupons`).query({ q: code }).expect(200)).body.rows[0].claimedAt).toBeTruthy();

    const t = (await k.a.t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    expect((await k.cmd(t.id, { type: 'ADD_ITEM', menuItemId: k.a.item, quantity: 1 })).status).toBe(200);
    expect((await k.cmd(t.id, { type: 'APPLY_PROMOTION', couponCode: code })).status).toBe(200);
    expect((await k.ticket(t.id)).total).toBe(0);
    expect((await mine(m))[0].status).toBe('RESERVED');
    expect((await k.cmd(t.id, { type: 'CLOSE' })).status).toBe(200);
    expect((await mine(m))[0].status).toBe('USED');
  });

  it('kullanılmış, iptal, süresi geçmiş ve herkese açık kod eklenmez; kişiye özel kampanyanın kodu yalnız o üyeye açılır', async () => {
    const m = await k.member('Deneyen Üye');
    const id = await promo();
    const [cancelled, later] = await codes(id, 2);
    const row = (await k.a.api.get(`${P}/${id}/coupons`).query({ q: cancelled }).expect(200)).body.rows[0];
    await k.a.api.post(`${P}/${id}/coupons/cancel`).send({ ids: [row.id] }).expect(200);
    expect((await add(m, cancelled, 409)).body.code).toBe('APP_COUPON_USED');
    await add(m, later);
    await k.db.query(`UPDATE pos_promotions SET ends_at = now() - interval '1 day' WHERE id = $1`, [id]);
    expect((await mine(m))[0].status).toBe('EXPIRED');
    const ended = (await codes(id, 1))[0];
    expect((await add(m, ended, 409)).body.code).toBe('APP_COUPON_ENDED');

    await promo({ couponKind: 'SHARED', couponCode: 'HERKESE', effectType: 'PERCENT', effectValue: 1000 });
    expect((await add(m, 'herkese', 400)).body.code).toBe('APP_COUPON_SHARED');

    const vip = await k.member('Özel Üye');
    const [personal] = await codes(await promo({ memberIds: [vip.id] }), 1);
    await add(m, personal, 409);
    await add(vip, personal);
  });

  it('art arda yanlış kod üyeyi durdurur; başka işletmenin kodu bulunmaz', async () => {
    const [code] = await codes(await promo(), 1);
    const foreign = await k.member('Yabancı Üye', 0, k.b);
    expect((await add(foreign, code, 404)).body.code).toBe('APP_COUPON_NOT_FOUND');
    const m = await k.member('Aceleci');
    for (let i = 0; i < 10; i++) await add(m, 'YANLIS' + i, 404);
    await add(m, 'YANLISX', 429);
    await add(m, code, 429);
    await add(await k.member('Sakin'), code);
    await k.http().get('/mobile-app/coupons').expect(401);
  });
});
