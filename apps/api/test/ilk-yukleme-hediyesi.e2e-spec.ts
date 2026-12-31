/**
 * Karta ilk bakiye yüklemesinde hediye ürün (docs/sozlesme/hediye-karti.md): kartın sahibi üyeye
 * bir kez puansız hediye kodu verilir; yükleme geri alınınca kullanılmamış kod düşer.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { posKit } from './pos-helpers';

jest.setTimeout(180_000);

describe('ilk yükleme hediyesi', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let db: Client;
  let device: string;
  let session: string;
  let group: string;
  let gift: string;
  let n = 0;
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login } = kit;
  const T = () => terminal(device, session);
  const URL = '/loyalty/first-load-gift';
  const save = (body: object, s = A) => api(s, s).put(URL).send({ businessId: s.businessId, ...body });
  const phone = () => `0533 ${String(1_000_000 + ++n).slice(-7)}`;
  const member = async (name: string, tel: string) => (await api(A).post('/loyalty/members').send({ businessId: A.businessId, name, phone: tel, consent: true }).expect(201)).body as { id: string; code: string };
  async function card(owner: { number?: string; phone?: string }, groupId = group) {
    const number = owner.number ?? `HK${String(100_000 + ++n)}`;
    const { batchId } = (await api(A).post('/finance/gift-cards/cards/import').send({ requestId: randomUUID(), groupId, cards: [{ number, ...(owner.phone ? { phone: owner.phone } : {}) }] }).expect(201)).body;
    return (await api(A).get('/finance/gift-cards/cards').query({ businessId: A.businessId, batchId }).expect(200)).body.items[0].id as string;
  }
  const load = (id: string, amount: number, clientRequestId = randomUUID()) => T().post(`/pos/gift-cards/${id}/load`).send({ clientRequestId, method: 'CASH', amount });
  const reverse = (id: string) => T().post(`/pos/gift-cards/loads/${id}/reverse`).send({ reason: 'Yanlış tutar' }).expect(200);
  const codes = async (memberId: string) => (await db.query('SELECT status, points, code, load_id FROM mobile_gift_redemptions WHERE member_id = $1 ORDER BY created_at', [memberId])).rows;
  const stock = async () => (await db.query('SELECT stock FROM mobile_gift_products WHERE id = $1', [gift])).rows[0].stock;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Hediyeli Kafe');
    B = await signup(app, 'Başka Kafe');
    for (const s of [A, B]) {
      for (const m of ['POS', 'FINANCE', 'LOYALTY']) await api(s, s).put(`/modules/${m}`).send({ enabled: true }).expect(200);
      await api(s, s).put('/loyalty/program').send({ businessId: s.businessId, type: 'POINTS', active: true, name: 'Puan', earnRateBp: 500 }).expect(200);
    }
    const manager = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Mine Müdür');
    await api(A).put(`/pos/staff/${manager.membershipId}/pin`).send({ pin: '8642' }).expect(200);
    device = (await pairedTerminal(A, A.branchId, 'Kasa')).deviceToken;
    session = await login(device, manager.membershipId, '8642');
    group = (await api(A).post('/finance/gift-cards/groups').send({ businessId: A.businessId, name: 'Ön ödemeli' }).expect(201)).body.id;
    gift = (await api(A).post('/mobile-admin/catalog').query({ businessId: A.businessId }).send({ name: 'Cheesecake', points: 500, stock: 3, validDays: 14 }).expect(201)).body.id;
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('ayar kapalı gelir; başka işletmenin hediyesi seçilemez', async () => {
    const get = async (s = A) => (await api(s, s).get(URL).query({ businessId: s.businessId }).expect(200)).body;
    expect(await get()).toEqual({ businessId: A.businessId, programSaved: true, programType: 'POINTS', giftProductId: null, minAmount: 0, giftProducts: [{ id: gift, name: 'Cheesecake' }] });
    await save({ giftProductId: gift, minAmount: 10_000 }, B).expect(400);
    await api(B, B).get(URL).query({ businessId: A.businessId }).expect(404);
    for (const minAmount of [-1, 1.5]) await save({ giftProductId: gift, minAmount }).expect(400);
    // Ayar kapalıyken yükleme hediye vermez.
    const tel = phone();
    const m = await member('Ayarsız', tel);
    expect((await load(await card({ phone: tel }), 50_000).expect(200)).body.gift).toBeNull();
    expect(await codes(m.id)).toEqual([]);
    await save({ giftProductId: gift, minAmount: 20_000 }).expect(200);
    expect(await get()).toMatchObject({ giftProductId: gift, minAmount: 20_000 });
  });

  it('eşiği geçen ilk yükleme kodu verir; tekrar ve ikinci yükleme vermez', async () => {
    const tel = phone();
    const m = await member('Ayşe', tel);
    const c = await card({ phone: tel });
    const id = randomUUID();
    const r = (await load(c, 20_000, id).expect(200)).body;
    const [row] = await codes(m.id);
    expect(row).toMatchObject({ status: 'ISSUED', points: 0, load_id: id });
    expect(r.gift).toEqual({ name: 'Cheesecake', code: row.code, expiresAt: expect.any(String) });
    expect(await stock()).toBe(2);
    expect((await load(c, 20_000, id).expect(200)).body).toMatchObject({ duplicate: true, gift: { code: row.code } });
    expect((await T().get(`/pos/gift-cards/loads/${id}`).expect(200)).body).toMatchObject({ recorded: true, gift: { code: row.code } });
    // Üyenin başka kartına yükleme de ikinci yüklemedir.
    expect((await load(await card({ number: m.code }), 90_000).expect(200)).body.gift).toBeNull();
    expect(await codes(m.id)).toHaveLength(1);
  });

  it('eşiğin altındaki ilk yükleme ve üyesi olmayan kart hediye almaz', async () => {
    const tel = phone();
    const m = await member('Az Yükleyen', tel);
    const c = await card({ phone: tel });
    expect((await load(c, 19_999).expect(200)).body.gift).toBeNull();
    expect((await load(c, 50_000).expect(200)).body.gift).toBeNull();
    expect(await codes(m.id)).toEqual([]);
    expect((await load(await card({}), 50_000).expect(200)).body.gift).toBeNull();
    expect((await load(await card({ phone: phone() }), 50_000).expect(200)).body.gift).toBeNull();
  });

  it('yükleme geri alınınca kullanılmamış kod ve stok geri döner, yeniden yükleme yine hediye verir; kullanılmış hediye ikinci kez verilmez', async () => {
    const tel = phone();
    const m = await member('Geri Alan', tel);
    const c = await card({ phone: tel });
    const first = randomUUID();
    const before = await stock();
    await load(c, 30_000, first).expect(200);
    expect(await stock()).toBe(before - 1);
    await reverse(first);
    await reverse(first);
    expect(await codes(m.id)).toMatchObject([{ status: 'CANCELLED' }]);
    expect(await stock()).toBe(before);
    expect((await T().get(`/pos/gift-cards/loads/${first}`).expect(200)).body).toMatchObject({ reversed: true, gift: null });

    const second = randomUUID();
    const code = (await load(c, 30_000, second).expect(200)).body.gift.code;
    await db.query(`UPDATE mobile_gift_redemptions SET status = 'REDEEMED' WHERE code = $1 AND member_id = $2`, [code, m.id]);
    await reverse(second);
    expect((await codes(m.id)).map((x) => x.status)).toEqual(['CANCELLED', 'REDEEMED']);
    expect((await load(c, 30_000).expect(200)).body.gift).toBeNull();
    expect((await db.query('SELECT balance FROM loyalty_members WHERE id = $1', [m.id])).rows[0].balance).toBe(0);
  });

  it('üyenin iki kartına aynı anda yükleme tek hediye verir; biten stok yüklemeyi durdurmaz', async () => {
    const other = (await api(A).post('/finance/gift-cards/groups').send({ businessId: A.businessId, name: 'İkinci grup' }).expect(201)).body.id;
    const tel = phone();
    const m = await member('Hızlı', tel);
    const ids = [await card({ phone: tel }), await card({ phone: tel }, other)];
    const all = await Promise.all(ids.map((id) => load(id, 40_000)));
    expect(all.map((r) => r.status)).toEqual([200, 200]);
    expect(all.filter((r) => r.body.gift)).toHaveLength(1);
    expect(await codes(m.id)).toHaveLength(1);

    await db.query('UPDATE mobile_gift_products SET stock = 0 WHERE id = $1', [gift]);
    const last = phone();
    await member('Geç Kalan', last);
    expect((await load(await card({ phone: last }), 40_000).expect(200)).body).toMatchObject({ gift: null, card: { balance: 40_000 } });
  });

  it('ayarı yalnız işletmenin tamamında yetkili kişi değiştirir; şube müdürü görür', async () => {
    const boss = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Tek Şube');
    const mine = api(boss, A);
    const before = (await mine.get(URL).query({ businessId: A.businessId }).expect(200)).body;
    await mine.put(URL).send({ businessId: A.businessId, giftProductId: null, minAmount: 0 }).expect(403);
    await mine.put('/loyalty/birthday/settings').send({ businessId: A.businessId, enabled: true }).expect(403);
    expect((await mine.get(URL).query({ businessId: A.businessId }).expect(200)).body).toEqual(before);
  });

  it('arşivlenmiş üyeye ve sadakat modülü kapalıyken hediye verilmez', async () => {
    await db.query('UPDATE mobile_gift_products SET stock = 5 WHERE id = $1', [gift]);
    const [old, off] = [phone(), phone()];
    const m = await member('Arşivli', old);
    await db.query('UPDATE loyalty_members SET archived_at = now() WHERE id = $1', [m.id]);
    expect((await load(await card({ phone: old }), 40_000).expect(200)).body.gift).toBeNull();
    await member('Modülsüz', off);
    const id = await card({ phone: off });
    await api(A).put('/modules/LOYALTY').send({ enabled: false }).expect(200);
    expect((await load(id, 40_000).expect(200)).body.gift).toBeNull();
    await api(A).put('/modules/LOYALTY').send({ enabled: true }).expect(200);
    const tel = phone();
    await member('Karşılaştırma', tel);
    expect((await load(await card({ phone: tel }), 40_000).expect(200)).body.gift).toMatchObject({ name: 'Cheesecake' });
  });
});
