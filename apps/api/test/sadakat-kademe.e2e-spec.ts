/**
 * isletme-159: işletme kademe adını, harcama sınırını ve oranını yazar. Puan
 * satış anındaki kademeyle hesaplanır; oran ya da kademe sonradan değişince
 * yazılmış puan değişmez, geç gelen satış yapıldığı andaki kuralla hesaplanır.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import request from 'supertest';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(180_000);

describe('Sadakat kademeleri', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let db: Client;
  let key: string;
  let manager: Person;
  let device: string;
  let session: string;
  let food: string;
  let cash: string;
  let loyalty: string;
  let member: { id: string; code: string };
  const { api, invite, pairedTerminal, terminal, login, cmd } = posKit(() => app, () => A);
  const M = () => terminal(device, session);
  const TIERS = [
    { name: 'Dost', threshold: 0, rateBp: 100 },
    { name: 'Müdavim', threshold: 100_000, rateBp: 500 },
    { name: 'Yıldız', threshold: 300_000, rateBp: 1_000, cap: 15_000 },
  ];
  const program = (body: object) => api(A).put('/loyalty/program').send({ businessId: A.businessId, active: true, name: 'Kart', ...body }).expect(200);
  const tiers = (body: object = {}, status = 200) => api(A).put('/loyalty/tiers').send({ businessId: A.businessId, enabled: true, resetMonths: null, items: TIERS, ...body }).expect(status);
  const newMember = async (name: string) => (await api(A).post('/loyalty/members').send({ businessId: A.businessId, name, consent: true }).expect(201)).body as { id: string; code: string };
  /** Başka kasadan gelen fiş (TL). */
  const push = (externalId: string, total: number, extra: object = {}) =>
    request(app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${key}`)
      .send({ sales: [{ externalId, soldAt: new Date().toISOString(), total, customer: member.code, items: [{ name: 'Yemek', quantity: 1, unitPrice: total }], ...extra }] }).expect(200);
  const earned = async (externalId: string) => (await db.query(
    `SELECT x.points, x.earn_rule->>'tier' AS tier FROM loyalty_transactions x JOIN sales s ON s.id = x.sale_id WHERE s.account_id = $1 AND s.external_id = $2 AND x.kind = 'EARN' AND x.reversed_at IS NULL`, [A.accountId, externalId])).rows;
  const open = async (quantity = 1) => {
    let t = (await M().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    t = (await cmd(M(), t, { type: 'ADD_ITEM', menuItemId: food, quantity })).ticket;
    return (await cmd(M(), t, { type: 'SET_CUSTOMER', customer: member.code })).ticket;
  };
  const quote = async (t: { id: string }) => (await M().get(`/pos/tickets/${t.id}/loyalty`).expect(200)).body;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Kademe Kafe');
    B = await signup(app, 'Komşu Kafe');
    for (const k of ['POS', 'LOYALTY']) await api(A).put('/modules/' + k).send({ enabled: true }).expect(200);
    await api(B, B).put('/modules/LOYALTY').send({ enabled: true }).expect(200);
    const source = (await api(A).post('/sales-sources').send({ businessId: A.businessId, name: 'Kasa', kind: 'API' }).expect(201)).body.id;
    key = (await api(A).post(`/sales-sources/${source}/keys`).send({ branchId: A.branchId, name: 'Kasa 1' }).expect(201)).body.key;
    manager = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Mine Müdür');
    await api(A).put(`/pos/staff/${manager.membershipId}/pin`).send({ pin: '8642' }).expect(200);
    const businessId = A.businessId;
    food = (await api(A).post('/pos/menu/items').send({ businessId, name: 'Yemek', price: 50_000, taxRateBp: 1000 }).expect(201)).body.id;
    loyalty = (await api(A).post('/pos/payment-methods').send({ businessId, kind: 'LOYALTY', name: 'Sadakat' }).expect(201)).body.id;
    cash = (await api(A).get('/pos/payment-methods').query({ businessId }).expect(200)).body.methods.find((m: any) => m.kind === 'CASH').id;
    device = (await pairedTerminal(A, A.branchId, 'Kasa')).deviceToken;
    session = await login(device, manager.membershipId, '8642');
    await program({ type: 'POINTS', earnRateBp: 300 });
    member = await newMember('Ayşe Üye');
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('kademe yazılmadıkça bugünkü oran ve sabit kademe sürer', async () => {
    expect((await api(A).get('/loyalty/scope').expect(200)).body.tiers).toBe(true);
    expect((await api(A).get('/loyalty/tiers').query({ businessId: A.businessId }).expect(200)).body).toMatchObject({ enabled: false, items: [], supported: true, canEdit: true });
    await push('KD-0', 100);
    expect(await earned('KD-0')).toEqual([{ points: 300, tier: null }]);
    expect(await quote(await open())).toMatchObject({ tier: { name: 'Bronz' }, memberTier: null });
  });

  it('ad, sınır ve oran denetlenir; şube yetkilisi ve başka işletme yazamaz', async () => {
    const bad = (items: object[]) => tiers({ items }, 400);
    await bad([]);
    await bad([{ name: 'Tek', threshold: 10, rateBp: 100 }]);
    await bad([TIERS[0], { name: 'DOST', threshold: 5, rateBp: 100 }]);
    await bad([TIERS[0], { name: 'Başka', threshold: 0, rateBp: 100 }]);
    await bad([TIERS[0], { name: 'Çok', threshold: 5, rateBp: 5_001 }]);
    await bad([{ ...TIERS[0], name: '  ' }]);
    await bad(Array.from({ length: 11 }, (_, i) => ({ name: 'K' + i, threshold: i, rateBp: 1 })));
    const body = { businessId: A.businessId, enabled: true, items: TIERS };
    await api(manager).put('/loyalty/tiers').send(body).expect(403);
    await api(B, B).put('/loyalty/tiers').send(body).expect(404);
    await api(B, B).get('/loyalty/tiers').query({ businessId: A.businessId }).expect(404);
    expect((await api(A).get('/loyalty/tiers').query({ businessId: A.businessId }).expect(200)).body.items).toEqual([]);
  });

  it('puan satış anındaki kademeyle yazılır; satışın kendisi kademeyi yükseltmez, tavan aşılmaz', async () => {
    member = await newMember('Bora Üye');
    const saved = (await tiers({ items: [...TIERS].reverse() })).body;
    expect(saved.items.map((x: any) => [x.name, x.threshold, x.rateBp, x.cap])).toEqual([['Dost', 0, 100, null], ['Müdavim', 100_000, 500, null], ['Yıldız', 300_000, 1_000, 15_000]]);
    await push('KD-1', 1_000);
    expect(await earned('KD-1')).toEqual([{ points: 1_000, tier: 'Dost' }]);
    await push('KD-2', 2_000);
    expect(await earned('KD-2')).toEqual([{ points: 10_000, tier: 'Müdavim' }]);
    await push('KD-3', 2_000);
    expect(await earned('KD-3')).toEqual([{ points: 15_000, tier: 'Yıldız' }]);
    const view = (await api(A).get('/loyalty/tiers').query({ businessId: A.businessId }).expect(200)).body;
    expect(view.items.map((x: any) => x.members)).toEqual([1, 0, 1]);
    expect((await api(A).get(`/loyalty/members/${member.id}`).expect(200)).body.tier).toMatchObject({ name: 'Yıldız', spend: 500_000, next: null });
    const insights = (await api(A).get('/pos-admin/loyalty/control/insights').query({ businessId: A.businessId }).expect(200)).body;
    expect(insights.tiers.map((x: any) => [x.name, x.members])).toEqual([['Dost', 1], ['Müdavim', 0], ['Yıldız', 1]]);
  });

  it('oran ve kademe değişince geçmiş puan değişmez; satış yeniden yazılınca kendi kuralıyla hesaplanır', async () => {
    const balance = async () => (await api(A).get(`/loyalty/members/${member.id}`).expect(200)).body.balance;
    const before = await balance();
    await tiers({ items: [{ name: 'Yeni', threshold: 0, rateBp: 2_000 }] });
    await program({ type: 'POINTS', earnRateBp: 5_000 });
    expect(await balance()).toBe(before);
    // Aynı fiş kasadan yeniden gelir: puan oynamaz.
    await push('KD-2', 2_000);
    expect(await earned('KD-2')).toEqual([{ points: 10_000, tier: 'Müdavim' }]);
    // Fişin tutarı düzelir: puan o günkü oranla düzelir.
    await push('KD-2', 1_000);
    expect(await earned('KD-2')).toEqual([{ points: 5_000, tier: 'Müdavim' }]);
    expect(await balance()).toBe(before - 5_000);
  });

  it('geç gelen satış, yapıldığı andaki tablo ve harcamayla hesaplanır', async () => {
    member = await newMember('Can Üye');
    await tiers();
    const early = new Date().toISOString();
    await push('KD-4', 4_000);
    await tiers({ items: [{ name: 'Yeni', threshold: 0, rateBp: 2_000 }] });
    await push('KD-5', 1_000, { soldAt: early });
    expect(await earned('KD-5')).toEqual([{ points: 1_000, tier: 'Dost' }]);
  });

  it('sıfırlama dönemi: eski harcama sayılmaz; kapatılan kademeler silinmez', async () => {
    member = await newMember('Deniz Üye');
    await tiers();
    await push('KD-6', 2_000);
    await db.query(`UPDATE loyalty_transactions SET created_at = created_at - interval '7 months' WHERE member_id = $1`, [member.id]);
    const tier = async () => (await api(A).get(`/loyalty/members/${member.id}`).expect(200)).body.tier;
    expect(await tier()).toMatchObject({ name: 'Müdavim', next: { name: 'Yıldız', left: 100_000 } });
    // Gönderilmeyen alan aynen kalır.
    expect((await tiers({ resetMonths: 6, items: undefined })).body).toMatchObject({ resetMonths: 6, items: [{ name: 'Dost' }, { name: 'Müdavim' }, { name: 'Yıldız' }] });
    expect(await tier()).toMatchObject({ name: 'Dost', spend: 0, resetMonths: 6 });
    expect((await tiers({ enabled: false, resetMonths: undefined, items: undefined })).body).toMatchObject({ enabled: false, resetMonths: 6, items: [{ name: 'Dost' }, { name: 'Müdavim' }, { name: 'Yıldız' }] });
    expect(await tier()).toBeNull();
  });

  it('kademesi düşecek üye gününü ve kalması için gereken tutarı, yükselmek üzere olan kalanını söyler', async () => {
    const moves = async (who = api(A), status = 200) => (await who.get('/loyalty/tiers/moves').query({ businessId: A.businessId }).expect(status)).body;
    await tiers({ enabled: false });
    expect(await moves()).toEqual({ days: 30, fallingTotal: 0, nearTotal: 0, falling: [], near: [] });
    await db.query('DELETE FROM loyalty_transactions WHERE business_id = $1', [A.businessId]);
    expect((await tiers({ resetMonths: 6 })).body.moves).toBe(true);
    const [fall, near, frozen] = [await newMember('Gül Üye'), await newMember('Hakan Üye'), await newMember('Işık Üye')];
    const buy = async (id: string, amount: number, when: string) => db.query(`INSERT INTO loyalty_transactions (id, account_id, business_id, member_id, kind, points, amount, created_by_name, created_at) VALUES (gen_random_uuid(), $1, $2, $3, 'EARN', 1, $4, 'Deneme', (now() AT TIME ZONE 'UTC') + $5::interval)`, [A.accountId, A.businessId, id, amount, when]);
    // 1.200 TL'nin 700'ü on gün içinde süresi dolup toplamdan çıkar.
    for (const m of [fall, frozen]) { await buy(m.id, 70_000, '-6 months 9 days 12 hours'); await buy(m.id, 50_000, '-1 day'); }
    for (const n of [1, 2, 3]) await buy(near.id, 30_000, `-${n} days`);
    await api(A).post(`/pos-admin/loyalty/control/members/${frozen.id}/freeze`).send({ businessId: A.businessId, reason: 'Şüpheli kullanım' }).expect(201);
    // Düşme günü alışverişin süresinin dolduğu gündür; sayfanın açıldığı saat değiştirmez.
    const on = (await db.query(`SELECT ((created_at + interval '6 months') AT TIME ZONE 'UTC' AT TIME ZONE 'Europe/Istanbul')::date::text AS d FROM loyalty_transactions WHERE member_id = $1 ORDER BY created_at LIMIT 1`, [fall.id])).rows[0].d;
    expect(await moves()).toEqual({ days: 30, fallingTotal: 1, nearTotal: 1,
      falling: [{ id: fall.id, name: 'Gül Üye', code: fall.code, tier: 'Müdavim', to: 'Dost', amount: 50_000, on }],
      near: [{ id: near.id, name: 'Hakan Üye', code: near.code, tier: 'Dost', to: 'Müdavim', amount: 10_000 }] });
    // Harcamanın süresi dolmayan programda kimse düşmez.
    await tiers({ resetMonths: null });
    expect(await moves()).toMatchObject({ falling: [], nearTotal: 1 });
    await moves(api(manager), 403);
    await moves(api(B, B), 404);
    await db.query('DELETE FROM loyalty_transactions WHERE business_id = $1', [A.businessId]);
  });

  it('kasada: adisyon kademeyle puan yazar, iade harcamadan düşer', async () => {
    member = await newMember('Ece Üye');
    await program({ type: 'POINTS', earnRateBp: 300 });
    await tiers();
    const paid = (await cmd(M(), await open(2), { type: 'PAY', paymentMethodId: cash })).ticket;
    const t = await open(1);
    expect(await quote(t)).toMatchObject({ tier: null, memberTier: { name: 'Müdavim', rateBp: 500, spend: 100_000, next: { name: 'Yıldız', left: 200_000 } }, program: { type: 'POINTS' } });
    await cmd(M(), t, { type: 'PAY', paymentMethodId: cash });
    expect(await earned(t.id)).toEqual([{ points: 2_500, tier: 'Müdavim' }]);
    await cmd(M(), paid, { type: 'REFUND', reason: 'Müşteri iade etti' });
    expect((await api(A).get(`/loyalty/members/${member.id}`).expect(200)).body).toMatchObject({ balance: 2_500, tier: { name: 'Dost', spend: 50_000 } });
  });

  it('yüzde indirimde oran ve tavan kademeden gelir; tür değişince kademeler kapanır', async () => {
    member = await newMember('Filiz Üye');
    for (const m of (await db.query(`SELECT id, balance FROM loyalty_members WHERE business_id = $1 AND balance <> 0`, [A.businessId])).rows) await api(A).post(`/loyalty/members/${m.id}/adjust`).send({ points: -m.balance, note: 'sıfırla' }).expect(201);
    await program({ type: 'DISCOUNT', discountRateBp: 200 });
    expect((await api(A).get('/loyalty/tiers').query({ businessId: A.businessId }).expect(200)).body).toMatchObject({ enabled: false, supported: true, items: [{ name: 'Dost' }, {}, {}] });
    expect((await quote(await open())).suggestedAmount).toBe(1_000);
    await tiers({ items: [{ name: 'Dost', threshold: 0, rateBp: 1_000 }, { name: 'Yıldız', threshold: 45_000, rateBp: 2_000, cap: 7_000 }] });
    const t = await open();
    expect(await quote(t)).toMatchObject({ suggestedAmount: 5_000, program: { discountRateBp: 1_000 }, memberTier: { name: 'Dost' } });
    expect((await cmd(M(), t, { type: 'PAY', paymentMethodId: loyalty, mode: 'AMOUNT', amount: 5_001 }, 422)).code).toBe('LOYALTY_NOT_ENOUGH');
    const half = (await cmd(M(), t, { type: 'PAY', paymentMethodId: loyalty, mode: 'AMOUNT', amount: 5_000 })).ticket;
    await cmd(M(), half, { type: 'PAY', paymentMethodId: cash });
    expect(await quote(await open())).toMatchObject({ suggestedAmount: 7_000, memberTier: { name: 'Yıldız' } });
    await program({ type: 'STAMP' });
    expect((await tiers({}, 409)).body.code).toBe('TIERS_NOT_SUPPORTED');
  });
});
