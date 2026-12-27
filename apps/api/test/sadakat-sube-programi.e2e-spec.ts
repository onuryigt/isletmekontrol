/**
 * isletme-162: ayrılan şubenin satışı yalnız kendi sadakat programına yazılır.
 * Ayırmadan önce etkilenen kart ve bakiye gösterilir; hiçbir adımda bakiye
 * kaybolmaz ya da iki kez sayılmaz, şube geri dönünce programlar birleşir.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import request from 'supertest';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(180_000);

describe('Şubenin kendi sadakat programı', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let db: Client;
  let kadikoy: string;
  let manager: Person;
  const keys: Record<string, string> = {};
  const T: Record<string, ReturnType<typeof terminalOf>> = {};
  let food: string;
  let cash: string;
  let loyalty: string;
  /** Yalnız Kadıköy, iki şube, yalnız Merkez, Kadıköy'de açılmış ama hiç kullanılmamış. */
  const m: Record<'k' | 'both' | 'main' | 'fresh', { id: string; code: string }> = {} as never;
  const { api, invite, pairedTerminal, terminal, login, cmd } = posKit(() => app, () => A);
  const terminalOf = (device: string, session: string) => terminal(device, session);
  const base = '/loyalty/branch-programs';
  const newMember = async (name: string, branchId?: string) => (await api(A).post('/loyalty/members').send({ businessId: A.businessId, name, consent: true, branchId }).expect(201)).body as { id: string; code: string };
  const push = (branchId: string, externalId: string, total: number, code: string) =>
    request(app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${keys[branchId]}`)
      .send({ sales: [{ externalId, soldAt: new Date().toISOString(), total, customer: code, items: [{ name: 'Yemek', quantity: 1, unitPrice: total }] }] }).expect(200);
  const member = async (id: string) => (await api(A).get(`/loyalty/members/${id}`).expect(200)).body;
  const own = async (id: string) => (await member(id)).branchBalances.map((b: any) => [b.branchId, b.balance]);
  const total = async () => (await api(A).get('/loyalty/report').query({ businessId: A.businessId }).expect(200)).body.outstandingBalance;
  /** Her üyenin her programdaki bakiyesi, o programdaki hareketlerinin toplamıdır. */
  const consistent = async () => expect((await db.query(`
    SELECT m.id FROM loyalty_members m WHERE m.account_id = $1 AND m.balance <> COALESCE((SELECT SUM(x.points) FROM loyalty_transactions x WHERE x.member_id = m.id AND x.program_branch_id IS NULL AND x.reversed_at IS NULL), 0)
    UNION ALL SELECT w.member_id FROM loyalty_branch_wallets w WHERE w.account_id = $1 AND w.balance <> COALESCE((SELECT SUM(x.points) FROM loyalty_transactions x WHERE x.member_id = w.member_id AND x.program_branch_id = w.branch_id AND x.reversed_at IS NULL), 0)`, [A.accountId])).rows).toEqual([]);
  const open = async (t: ReturnType<typeof terminalOf>, code: string) => {
    let x = (await t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    x = (await cmd(t, x, { type: 'ADD_ITEM', menuItemId: food, quantity: 1 })).ticket;
    return (await cmd(t, x, { type: 'SET_CUSTOMER', customer: code })).ticket;
  };
  const quote = async (t: ReturnType<typeof terminalOf>, id: string) => (await t.get(`/pos/tickets/${id}/loyalty`).expect(200)).body;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'İki Şube Kafe');
    B = await signup(app, 'Komşu Kafe');
    for (const k of ['POS', 'LOYALTY']) await api(A).put('/modules/' + k).send({ enabled: true }).expect(200);
    await api(B, B).put('/modules/LOYALTY').send({ enabled: true }).expect(200);
    const businessId = A.businessId;
    kadikoy = (await api(A).post('/branches').send({ businessId, name: 'Kadıköy' }).expect(201)).body.id;
    const source = (await api(A).post('/sales-sources').send({ businessId, name: 'Kasa', kind: 'API' }).expect(201)).body.id;
    for (const id of [A.branchId, kadikoy]) keys[id] = (await api(A).post(`/sales-sources/${source}/keys`).send({ branchId: id, name: 'Kasa' }).expect(201)).body.key;
    manager = await invite('Şube Müdürü', [{ branchId: kadikoy }], 'Kadıköy Müdürü');
    const other = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Merkez Müdürü');
    food = (await api(A).post('/pos/menu/items').send({ businessId, name: 'Yemek', price: 10_000, taxRateBp: 1000 }).expect(201)).body.id;
    loyalty = (await api(A).post('/pos/payment-methods').send({ businessId, kind: 'LOYALTY', name: 'Sadakat' }).expect(201)).body.id;
    cash = (await api(A).get('/pos/payment-methods').query({ businessId }).expect(200)).body.methods.find((x: any) => x.kind === 'CASH').id;
    for (const [id, who] of [[A.branchId, other], [kadikoy, manager]] as const) {
      await api(A).put(`/pos/staff/${who.membershipId}/pin`).send({ pin: '8642' }).expect(200);
      const device = (await pairedTerminal(A, id, 'Kasa ' + id.slice(0, 4))).deviceToken;
      T[id] = terminalOf(device, await login(device, who.membershipId, '8642'));
    }
    await api(A).put('/loyalty/program').send({ businessId, active: true, name: 'Ortak Kart', type: 'POINTS', earnRateBp: 1_000 }).expect(200);
    m.k = await newMember('Kadıköylü');
    m.both = await newMember('İki Şubeli');
    m.main = await newMember('Merkezli');
    m.fresh = await newMember('Yeni Kart', kadikoy);
    await push(kadikoy, 'S-1', 1_000, m.k.code);
    await push(kadikoy, 'S-2', 500, m.both.code);
    await push(A.branchId, 'S-3', 500, m.both.code);
    await push(A.branchId, 'S-4', 200, m.main.code);
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });
  afterEach(consistent);

  it('ayırmadan önce etkilenen kart ve bakiye görünür; yetki ve onay denetlenir', async () => {
    expect((await api(A).get('/loyalty/scope').expect(200)).body.branchPrograms).toBe(true);
    expect((await api(A).get(base).query({ businessId: A.businessId }).expect(200)).body).toMatchObject({ programType: 'POINTS', canMove: true, items: [{ own: null }, { own: null }] });
    const p = (await api(A).get(`${base}/${kadikoy}/preview`).expect(200)).body;
    expect(p).toEqual({ branchId: kadikoy, branchName: 'Kadıköy', action: 'SPLIT', moving: { cards: 2, balance: 10_000 }, staying: { cards: 1, balance: 10_000 }, blocked: null });
    // Şube yetkilisi kendi şubesini görür ama bütün işletmeyi etkileyen taşımayı yapamaz.
    expect((await api(manager).get(base).query({ businessId: A.businessId }).expect(200)).body).toMatchObject({ canMove: false, items: [{ branchId: kadikoy }] });
    await api(manager).get(`${base}/${kadikoy}/preview`).expect(403);
    await api(manager).post(`${base}/${kadikoy}/split`).send({ confirm: p.moving }).expect(403);
    await api(B, B).get(base).query({ businessId: A.businessId }).expect(404);
    for (const res of [await api(B, B).get(`${base}/${kadikoy}/preview`), await api(B, B).post(`${base}/${kadikoy}/split`).send({ confirm: p.moving }), await api(B, B).post(`${base}/${kadikoy}/join`).send({ confirm: p.moving }), await api(B, B).put(`${base}/${kadikoy}`).send({ name: 'X', active: true })]) expect(res.status).toBe(404);
    await api(A).post(`${base}/${kadikoy}/split`).send({}).expect(400);
    const wrong = await api(A).post(`${base}/${kadikoy}/split`).send({ confirm: { cards: 2, balance: 1 } }).expect(409);
    expect(wrong.body).toMatchObject({ code: 'LOYALTY_MOVE_CHANGED', moving: p.moving });
    for (const [url, body] of [[`${base}/${kadikoy}/join`, { confirm: p.moving }]] as const) expect((await api(A).post(url).send(body).expect(409)).body.code).toBe('NO_OWN_PROGRAM');
    expect((await api(A).get('/loyalty/tiers').query({ businessId: A.businessId, branchId: kadikoy }).expect(409)).body.code).toBe('NO_OWN_PROGRAM');
    expect(await own(m.k.id)).toEqual([]);
  });

  it('açık adisyonda sadakat ödemesi varken ayrılmaz', async () => {
    const t = T[kadikoy];
    const x = (await cmd(t, await open(t, m.k.code), { type: 'PAY', paymentMethodId: loyalty, mode: 'AMOUNT', amount: 1_000 })).ticket;
    const p = (await api(A).get(`${base}/${kadikoy}/preview`).expect(200)).body;
    expect(p).toMatchObject({ moving: { cards: 2, balance: 9_000 }, blocked: { code: 'LOYALTY_OPEN_TICKETS', tickets: 1 } });
    expect((await api(A).post(`${base}/${kadikoy}/split`).send({ confirm: p.moving }).expect(409)).body.code).toBe('LOYALTY_OPEN_TICKETS');
    await cmd(t, x, { type: 'PAY', paymentMethodId: cash });
  });

  it('ayrılan şubenin satışı yalnız kendi programına yazılır; toplam bakiye korunur', async () => {
    const before = await total();
    const { moving } = (await api(A).get(`${base}/${kadikoy}/preview`).expect(200)).body;
    const r = (await api(A).post(`${base}/${kadikoy}/split`).send({ confirm: moving }).expect(200)).body;
    expect(r).toMatchObject({ moved: moving, program: { name: 'Ortak Kart', earnRateBp: 1_000, active: true } });
    expect(await total()).toBe(before);
    expect(await member(m.k.id)).toMatchObject({ balance: 0, branchBalances: [{ branchId: kadikoy, branchName: 'Kadıköy', balance: moving.balance }] });
    expect(await member(m.both.id)).toMatchObject({ balance: 10_000, branchBalances: [] });
    expect((await api(A).post(`${base}/${kadikoy}/split`).send({ confirm: moving }).expect(409)).body.code).toBe('LOYALTY_ALREADY_SPLIT');
    // Ortak programda son şube kalır.
    expect((await api(A).get(`${base}/${A.branchId}/preview`).expect(200)).body.blocked.code).toBe('LOYALTY_LAST_BRANCH');
    // Şube yetkilisi kendi programını yazar; ortak oran değişmez.
    expect((await api(manager).put(`${base}/${kadikoy}`).send({ name: 'Kadıköy Kart', active: true, earnRateBp: 2_000 }).expect(200)).body).toMatchObject({ name: 'Kadıköy Kart', earnRateBp: 2_000 });
    expect((await api(A).get('/loyalty/program').query({ businessId: A.businessId }).expect(200)).body).toMatchObject({ name: 'Ortak Kart', earnRateBp: 1_000 });
    await push(kadikoy, 'S-5', 100, m.both.code);
    await push(A.branchId, 'S-6', 100, m.both.code);
    expect(await member(m.both.id)).toMatchObject({ balance: 11_000, visitCount: 4 });
    expect(await own(m.both.id)).toEqual([[kadikoy, 2_000]]);
    // Ayrılmadan önceki fiş yeniden gelince puanı yazıldığı programda, kendi oranıyla kalır.
    await push(kadikoy, 'S-2', 400, m.both.code);
    expect(await member(m.both.id)).toMatchObject({ balance: 10_000 });
    expect((await api(A).get(base).query({ businessId: A.businessId }).expect(200)).body.items).toEqual(expect.arrayContaining([expect.objectContaining({ branchId: kadikoy, own: expect.objectContaining({ cards: 3 }) })]));
    const list = (await api(A).get('/loyalty/members').query({ businessId: A.businessId, branchId: kadikoy, q: m.both.code }).expect(200)).body;
    expect(list.items[0]).toMatchObject({ balance: 2_000, branchBalances: [{ balance: 2_000 }] });
  });

  it('kasa, şubenin programındaki bakiyeyi gösterir ve harcar; iade aynı bakiyeye döner', async () => {
    const k = await open(T[kadikoy], m.both.code);
    const c = await open(T[A.branchId], m.both.code);
    expect(await quote(T[kadikoy], k.id)).toMatchObject({ program: { name: 'Kadıköy Kart' }, suggestedAmount: 2_000 });
    expect(await quote(T[A.branchId], c.id)).toMatchObject({ program: { name: 'Ortak Kart' }, suggestedAmount: 10_000 });
    expect((await cmd(T[kadikoy], k, { type: 'PAY', paymentMethodId: loyalty, mode: 'AMOUNT', amount: 2_001 }, 422)).code).toBe('LOYALTY_NOT_ENOUGH');
    let x = (await cmd(T[kadikoy], k, { type: 'PAY', paymentMethodId: loyalty, mode: 'AMOUNT', amount: 1_500 })).ticket;
    expect(await own(m.both.id)).toEqual([[kadikoy, 500]]);
    x = (await cmd(T[kadikoy], x, { type: 'PAY', paymentMethodId: cash })).ticket;
    expect(await own(m.both.id)).toEqual([[kadikoy, 500 + 1_700]]);
    await cmd(T[kadikoy], x, { type: 'REFUND', reason: 'Müşteri iade etti' });
    expect(await own(m.both.id)).toEqual([[kadikoy, 2_000]]);
    expect((await member(m.both.id)).balance).toBe(10_000);
    await cmd(T[A.branchId], c, { type: 'PAY', paymentMethodId: cash });
  });

  it('elle puan, ödül ve düzeltme de şubenin programına gider; tür değişmez', async () => {
    await api(manager).post(`/loyalty/members/${m.main.id}/earn`).send({ branchId: kadikoy, amount: 10_000 }).expect(201);
    expect(await member(m.main.id)).toMatchObject({ balance: 2_000, branchBalances: [{ balance: 2_000 }] });
    await api(A).post(`/loyalty/members/${m.main.id}/adjust`).send({ branchId: kadikoy, points: -3_000, note: 'fazla' }).expect(400);
    await api(A).post(`/loyalty/members/${m.main.id}/adjust`).send({ branchId: A.branchId, points: 1, note: 'ortak' }).expect(400);
    await api(A).post(`/loyalty/members/${m.main.id}/adjust`).send({ branchId: kadikoy, points: -500, note: 'fazla' }).expect(201);
    expect(await own(m.main.id)).toEqual([[kadikoy, 1_500]]);
    await api(A).put('/loyalty/program').send({ businessId: A.businessId, active: true, name: 'Ortak Kart', type: 'STAMP' }).expect(409);
    expect((await api(A).get('/loyalty/scope').expect(200)).body.items.map((x: any) => [x.branchId, x.ownProgram?.name ?? null])).toEqual(expect.arrayContaining([[kadikoy, 'Kadıköy Kart'], [A.branchId, null]]));
  });

  it('yinelenen istek ikinci hareketi yazmaz ve şubenin kendi bakiyesini döndürür', async () => {
    const [before] = await own(m.k.id);
    for (const [path, body] of [['earn', { branchId: kadikoy, amount: 1_000 }], ['adjust', { branchId: kadikoy, points: 70, note: 'Yineleme denemesi' }]] as const) {
      const req = { ...body, clientRequestId: randomUUID() };
      const url = `/loyalty/members/${m.k.id}/${path}`;
      const first = (await api(A).post(url).send(req).expect((r) => expect(r.status).toBeLessThan(300))).body;
      const again = (await api(A).post(url).send(req).expect((r) => expect(r.status).toBeLessThan(300))).body;
      expect(again.duplicate).toBe(true);
      expect((again.member ?? again).balance).toBe((first.member ?? first).balance);
      expect((again.member ?? again).balance).toBe((await own(m.k.id))[0][1]);
    }
    const points = (await own(m.k.id))[0][1] - before![1];
    expect(points).toBeGreaterThan(70);
    // Sonraki testler eski bakiyeyle sürer.
    await api(A).post(`/loyalty/members/${m.k.id}/adjust`).send({ branchId: kadikoy, points: -points, note: 'Deneme geri alındı' }).expect((r) => expect(r.status).toBeLessThan(300));
    expect(await own(m.k.id)).toEqual([before]);
  });

  it('hareketin düzeltmesi, hareketin yazıldığı programa gider', async () => {
    const line = (await db.query(`SELECT id FROM loyalty_transactions WHERE member_id = $1 AND program_branch_id = $2 AND kind = 'EARN'`, [m.main.id, kadikoy])).rows[0].id;
    const second = await invite('İşletme Yöneticisi', [{ businessId: A.businessId }], 'İkinci Yönetici');
    const req = (await api(second).post(`/pos-admin/loyalty/control/transactions/${line}/correction`).send({ businessId: A.businessId, points: -500, note: 'yanlış tutar' }).expect(201)).body;
    const wait = (await api(A).get('/pos-admin/loyalty/control/adjust-requests').query({ businessId: A.businessId }).expect(200)).body.items.find((x: any) => x.id === req.id);
    expect(wait).toMatchObject({ balance: 1_500, programBranchId: kadikoy, programBranchName: 'Kadıköy' });
    expect((await api(A).post(`/pos-admin/loyalty/control/adjust-requests/${req.id}/approve`).send({ businessId: A.businessId }).expect(201)).body.balance).toBe(1_000);
    expect(await member(m.main.id)).toMatchObject({ balance: 2_000, branchBalances: [{ balance: 1_000 }] });
  });

  it('kullanım süresi şubenin kendi kuralıyla dolar, ortak bakiyeye dokunmaz', async () => {
    const x = await newMember('Uzak Üye');
    for (const branchId of [kadikoy, A.branchId]) await api(A).post(`/loyalty/members/${x.id}/earn`).send({ branchId, amount: 10_000 }).expect(201);
    await api(manager).put(`${base}/${kadikoy}`).send({ name: 'Kadıköy Kart', active: true, earnRateBp: 2_000, expiryDays: 30 }).expect(200);
    await db.query(`UPDATE loyalty_branch_wallets SET last_activity_at = now() - interval '31 days' WHERE member_id = $1`, [x.id]);
    await db.query(`UPDATE loyalty_members SET last_activity_at = now() - interval '31 days' WHERE id = $1`, [x.id]);
    expect(await member(x.id)).toMatchObject({ balance: 1_000, branchBalances: [{ balance: 0 }] });
  });

  it('kademeler programa göre ayrı yazılır; harcama yalnız o programda sayılır', async () => {
    const items = [{ name: 'Yerli', threshold: 0, rateBp: 100 }, { name: 'Semt', threshold: 30_000, rateBp: 3_000 }];
    const body = { businessId: A.businessId, enabled: true, items };
    await api(manager).put('/loyalty/tiers').send(body).expect(403);
    await api(manager).put('/loyalty/tiers').send({ ...body, branchId: A.branchId }).expect(403);
    await api(manager).put('/loyalty/tiers').send({ ...body, branchId: kadikoy }).expect(200);
    expect((await api(A).get('/loyalty/tiers').query({ businessId: A.businessId }).expect(200)).body).toMatchObject({ branchId: null, enabled: false, items: [] });
    const x = await open(T[kadikoy], m.both.code);
    expect(await quote(T[kadikoy], x.id)).toMatchObject({ memberTier: { name: 'Yerli', spend: 10_000 } });
    const y = await open(T[kadikoy], m.k.code);
    expect(await quote(T[kadikoy], y.id)).toMatchObject({ memberTier: { name: 'Semt' } });
    const z = await open(T[A.branchId], m.both.code);
    expect((await quote(T[A.branchId], z.id)).memberTier).toBeNull();
  });

  it('ortak programa dönünce bakiyeler birleşir, hiçbiri kaybolmaz', async () => {
    const before = await total();
    const sums = Object.fromEntries(await Promise.all(Object.values(m).map(async (x) => { const v = await member(x.id); return [x.id, v.balance + v.branchBalances.reduce((a: number, b: any) => a + b.balance, 0)]; })));
    const p = (await api(A).get(`${base}/${kadikoy}/preview`).expect(200)).body;
    expect(p).toMatchObject({ action: 'JOIN', staying: null, blocked: null });
    expect((await api(A).post(`${base}/${kadikoy}/join`).send({ confirm: { ...p.moving, cards: 99 } }).expect(409)).body.code).toBe('LOYALTY_MOVE_CHANGED');
    expect((await api(A).post(`${base}/${kadikoy}/join`).send({ confirm: p.moving }).expect(200)).body.moved).toEqual(p.moving);
    expect(await total()).toBe(before);
    for (const x of Object.values(m)) expect(await member(x.id)).toMatchObject({ balance: sums[x.id], branchBalances: [] });
    await push(kadikoy, 'S-7', 100, m.k.code);
    expect((await member(m.k.id)).balance).toBe(sums[m.k.id] + 1_000);
    // İkinci kez ayrılabilir.
    const again = (await api(A).get(`${base}/${kadikoy}/preview`).expect(200)).body;
    await api(A).post(`${base}/${kadikoy}/split`).send({ confirm: again.moving }).expect(200);
    expect(await own(m.k.id)).toEqual([[kadikoy, sums[m.k.id] + 1_000]]);
  });
});
