/**
 * isletme-157/160: işletme hangi ürün ya da kategorinin damga ve puan
 * kazandıracağını, hangisinin ödül olabileceğini seçer. Seçim yapılmadıkça
 * bugünkü kural sürer. İptal edilen kalem, bölünmüş ödeme, kalem taşıma,
 * seçenek, menü, kısmi iade, sonradan eşitlenen satış ve açık adisyondayken
 * değişen kural doğru damga, puan ve ödülü verir.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import request from 'supertest';

import { defaults } from '../src/pos/delivery/settings';
import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(180_000);

describe('Sadakat: kazandıran ve ödül olabilen ürünler', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let db: Client;
  let manager: Person;
  let device: string;
  let session: string;
  let drinks: string; // Üst kategori: İçecek
  let hot: string; // Alt kategori: Sıcak
  let food: string;
  let latte: string; // İçecek > Sıcak, 100,00
  let cola: string; // İçecek, 40,00
  let cake: string; // Yiyecek, 200,00
  let loyalty: string;
  let cash: string;
  let member: { id: string; code: string };
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login, cmd } = kit;
  const M = () => terminal(device, session);
  const http = () => request(app.getHttpServer());
  const DRINKS = () => ({ itemIds: [], categoryIds: [drinks] });

  const program = async (body: Record<string, unknown>, status = 200) => (await api(A).put('/loyalty/program').send({ businessId: A.businessId, active: true, name: 'Kart', ...body }).expect(status)).body;
  const balance = async () => (await db.query(`SELECT balance FROM loyalty_members WHERE id = $1`, [member.id])).rows[0].balance as number;
  const zero = async (points = 0) => {
    const now = await balance();
    if (now) await api(A).post(`/loyalty/members/${member.id}/adjust`).send({ points: -now, note: 'sıfırla' }).expect(201);
    if (points) await api(A).post(`/loyalty/members/${member.id}/adjust`).send({ points, note: 'açılış' }).expect(201);
  };
  const open = async (items: [string, number][], customer: string | null = null) => {
    let t = (await M().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    for (const [menuItemId, quantity] of items) t = (await cmd(M(), t, { type: 'ADD_ITEM', menuItemId, quantity })).ticket;
    t = (await cmd(M(), t, { type: 'SET_CUSTOMER', customer: customer ?? member.code })).ticket;
    return (await M().post(`/pos/tickets/${t.id}/unlock`).expect(200)).body.ticket;
  };
  const pay = async (t: any, extra: Record<string, unknown> = {}) => (await cmd(M(), t, { type: 'PAY', paymentMethodId: cash, ...extra })).ticket;
  const lineOf = (t: any, id: string) => t.lines.find((l: any) => l.menuItemId === id && !l.removedAt);
  const quote = async (t: any) => (await M().get(`/pos/tickets/${t.id}/loyalty`).expect(200)).body;
  const earned = async (t: any) => (await db.query(
    `SELECT x.points, x.amount FROM loyalty_transactions x JOIN sales s ON s.id = x.sale_id WHERE s.external_id = $1 AND x.kind = 'EARN' AND x.reversed_at IS NULL`, [t.id])).rows;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Kapsam Kafe');
    B = await signup(app, 'Komşu Kafe');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    await api(A).put('/modules/LOYALTY').send({ enabled: true }).expect(200);
    manager = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Mine Müdür');
    await api(A).put(`/pos/staff/${manager.membershipId}/pin`).send({ pin: '8642' }).expect(200);
    const businessId = A.businessId;
    const category = async (name: string, parentId?: string) => (await api(A).post('/pos/menu/categories').send({ businessId, name, ...(parentId ? { parentId } : {}) }).expect(201)).body.id as string;
    const item = async (name: string, price: number, menuCategoryId: string, extra: object = {}) =>
      (await api(A).post('/pos/menu/items').send({ businessId, name, price, taxRateBp: 1000, menuCategoryId, ...extra }).expect(201)).body.id as string;
    drinks = await category('İçecek');
    hot = await category('Sıcak', drinks);
    food = await category('Yiyecek');
    latte = await item('Latte', 10_000, hot);
    cola = await item('Kola', 4_000, drinks);
    cake = await item('Pasta', 20_000, food);
    loyalty = (await api(A).post('/pos/payment-methods').send({ businessId, kind: 'LOYALTY', name: 'Sadakat' }).expect(201)).body.id;
    cash = (await api(A).get('/pos/payment-methods').query({ businessId }).expect(200)).body.methods.find((m: any) => m.kind === 'CASH').id;
    await program({ type: 'POINTS', earnRateBp: 1000 });
    const m = (await api(A).post('/loyalty/members').send({ businessId, name: 'Ayşe Üye', phone: '05321234567', consent: true }).expect(201)).body;
    member = { id: m.id, code: m.code };
    device = (await pairedTerminal(A, A.branchId, 'Kasa')).deviceToken;
    session = await login(device, manager.membershipId, '8642');
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('seçim yapılmadıkça her ürün kazandırır ve ödül olabilir; başka işletmenin ürünü seçilemez', async () => {
    const view = (await api(A).get('/loyalty/program').query({ businessId: A.businessId }).expect(200)).body;
    expect(view.products).toEqual({ mode: 'ALL', earn: { all: true, items: [], categories: [] }, reward: { all: true, items: [], categories: [] } });
    const t = await open([[latte, 1], [cake, 1]]);
    const all = (await quote(t)).products;
    expect(all.mode).toBe('ALL');
    // Satırların sırası sözleşmenin parçası değil; küme aynı olmalı.
    expect([...all.earnLineIds].sort()).toEqual([lineOf(t, latte).id, lineOf(t, cake).id].sort());
    expect(await earned(await pay(t))).toEqual([{ points: 3_000, amount: 30_000 }]);
    const foreign = (await api(B, B).put('/modules/POS').send({ enabled: true }).expect(200), await api(B, B).post('/pos/menu/items').send({ businessId: B.businessId, name: 'Yabancı', price: 100, taxRateBp: 1000 }).expect(201)).body.id;
    const base = { type: 'POINTS', earnRateBp: 1000 };
    await program({ ...base, earnScope: { itemIds: [foreign], categoryIds: [] } }, 400);
    await program({ ...base, rewardScope: { itemIds: [], categoryIds: [randomUUID()] } }, 400);
    await program({ ...base, earnScope: { itemIds: [latte, latte], categoryIds: [] } }, 400);
  });

  it('puan: yalnız seçilen kategori (alt kategorisiyle) kazandırır; bölünmüş ödeme, iptal ve kalem taşıma', async () => {
    const saved = await program({ type: 'POINTS', earnRateBp: 1000, earnScope: DRINKS() });
    expect(saved.products).toMatchObject({ mode: 'SELECTED', earn: { all: false, items: [], categories: [{ id: drinks, name: 'İçecek' }] }, reward: { all: true } });
    // Alanı göndermeyen bugünkü ekran seçimi silmez.
    expect((await program({ type: 'POINTS', earnRateBp: 1000 })).products.mode).toBe('SELECTED');

    let t = await open([[latte, 1], [cake, 1], [cola, 2]]);
    expect((await quote(t)).products.earnLineIds.sort()).toEqual([lineOf(t, latte).id, lineOf(t, cola).id].sort());
    t = (await cmd(M(), t, { type: 'VOID_LINE', lineId: lineOf(t, cola).id, quantity: 1, reason: 'Yanlış giriş' })).ticket;
    t = await pay(t, { mode: 'ITEMS', lines: [{ lineId: lineOf(t, cake).id }] });
    t = await pay(t);
    expect(t.status).toBe('PAID');
    expect(await earned(t)).toEqual([{ points: 1_400, amount: 34_000 }]);

    // Kazandıran kalem başka adisyona taşınınca puan da oraya gider.
    const from = await open([[latte, 1], [cake, 1]]);
    const to = await open([[cake, 1]]);
    await cmd(M(), from, { type: 'MOVE_LINES', targetTicketId: to.id, lines: [{ lineId: lineOf(from, latte).id }] });
    const fresh = async (id: string) => (await M().get(`/pos/tickets/${id}`).expect(200)).body;
    expect(await earned(await pay(await fresh(from.id)))).toEqual([{ points: 0, amount: 20_000 }]);
    expect(await earned(await pay(await fresh(to.id)))).toEqual([{ points: 1_000, amount: 30_000 }]);
  });

  it('kısmi iade: kazandırmayan ürünün iadesi puan almaz, kazandıranın iadesi kendi puanını alır', async () => {
    await zero();
    let t = await pay(await open([[latte, 2], [cake, 1]]));
    expect(await balance()).toBe(2_000);
    t = (await cmd(M(), t, { type: 'REFUND', reason: 'Müşteri iade etti', lines: [{ lineId: lineOf(t, cake).id }] })).ticket;
    expect(await balance()).toBe(2_000);
    t = (await cmd(M(), t, { type: 'REFUND', reason: 'Müşteri iade etti', lines: [{ lineId: lineOf(t, latte).id, quantity: 1 }] })).ticket;
    expect(await balance()).toBe(1_000);
    await cmd(M(), t, { type: 'REFUND', reason: 'Müşteri iade etti' });
    expect(await balance()).toBe(0);
    // Satış yeniden yazılsa da kazanım hareketi tektir; geri alınmış eş kayıt birikmez.
    const rows = await db.query(`SELECT count(*)::int n FROM loyalty_transactions x JOIN sales s ON s.id = x.sale_id WHERE s.external_id = $1 AND x.kind = 'EARN'`, [t.id]);
    expect(rows.rows[0].n).toBe(1);
  });

  it('seçenek ve menü: ek ücret ana ürünle sayılır; menüde menünün kendisi seçilmiş olmalı', async () => {
    const businessId = A.businessId;
    await zero();
    const group = (await api(A).post('/pos/option-groups').send({ businessId, name: 'Süt', options: [{ name: 'Yulaf', priceDelta: 500 }] }).expect(201)).body;
    const milky = (await api(A).post('/pos/menu/items').send({ businessId, name: 'Sütlü kahve', price: 9_500, taxRateBp: 1000, menuCategoryId: hot }).expect(201)).body.id;
    await api(A).put(`/pos/menu/items/${milky}/option-groups`).send({ groupIds: [group.id] }).expect(200);
    const optionId = (await api(A).get('/pos/option-groups').query({ businessId }).expect(200)).body.groups.find((g: any) => g.id === group.id).options[0].id;
    let t = await open([[cake, 1]]);
    t = (await cmd(M(), t, { type: 'ADD_ITEM', menuItemId: milky, options: [{ optionId }] })).ticket;
    expect(await earned(await pay(t))).toEqual([{ points: 1_000, amount: 30_000 }]);

    const slot = (await api(A).post('/pos/set-slots').send({ businessId, name: 'İçecek', items: [{ menuItemId: latte, isDefault: true }] }).expect(201)).body.id;
    const set = async (name: string, menuCategoryId: string) => {
      const id = (await api(A).post('/pos/menu/items').send({ businessId, name, price: 15_000, taxRateBp: 1000, kind: 'SET', menuCategoryId }).expect(201)).body.id;
      await api(A).put(`/pos/menu/items/${id}/set-slots`).send({ slots: [{ slotId: slot }] }).expect(200);
      return id as string;
    };
    const component = { components: [{ slotId: slot, menuItemId: latte }] };
    for (const [id, points] of [[await set('Yemek menüsü', food), 0], [await set('Kahve menüsü', hot), 1_500]] as const) {
      const s = (await cmd(M(), await open([]), { type: 'ADD_ITEM', menuItemId: id, ...component })).ticket;
      expect(await earned(await pay(s))).toEqual([{ points, amount: 15_000 }]);
    }
  });

  it('kural adisyon açıkken değişirse adisyonun açıldığı andaki seçim geçerli; sonradan eşitlenen satış kesintideki seçimi alır', async () => {
    const t = await open([[latte, 1], [cake, 1]]);
    await program({ type: 'POINTS', earnRateBp: 1000, earnScope: { itemIds: [cake], categoryIds: [] } });
    expect((await quote(t)).products.earnLineIds).toEqual([lineOf(t, latte).id]);
    expect(await earned(await pay(t))).toEqual([{ points: 1_000, amount: 30_000 }]);
    expect(await earned(await pay(await open([[latte, 1], [cake, 1]])))).toEqual([{ points: 2_000, amount: 30_000 }]);

    // Pasta seçimi 30 dakika önce yapılmış say: 40 dakika önce kesintide açılan satış eski seçimle hesaplanır.
    await db.query(`UPDATE loyalty_scopes SET valid_from = now() - interval '2 days' WHERE business_id = $1`, [A.businessId]);
    await db.query(`UPDATE loyalty_scopes SET valid_from = now() - interval '30 minutes' WHERE id = (SELECT id FROM loyalty_scopes WHERE business_id = $1 ORDER BY created_at DESC LIMIT 1)`, [A.businessId]);
    const ago = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
    const offline = async (at: number) => {
      const id = randomUUID();
      const op = (version: number, m: number, body: object) => ({ kind: 'COMMAND', ticketId: id, body: { clientOpId: randomUUID(), version, offline: true, clientAt: ago(m), ...body } });
      const ops = [
        { kind: 'OPEN', body: { clientOpId: randomUUID(), id, offline: true, clientAt: ago(at), tempNumber: 1 } },
        op(1, at - 1, { type: 'ADD_ITEM', menuItemId: latte }), op(2, at - 1, { type: 'ADD_ITEM', menuItemId: cake }),
        op(3, at - 2, { type: 'SET_CUSTOMER', customer: member.code }),
        op(4, at - 3, { type: 'PAY', paymentMethodId: cash, mode: 'AMOUNT', amount: 30_000, tendered: 30_000, expectedRemaining: 30_000 }),
      ];
      const results = (await M().post('/pos/replay').send({ ops }).expect(200)).body.results;
      expect(results.map((r: any) => [r.status, r.error?.code])).toEqual(ops.map(() => ['ok', undefined]));
      return earned({ id });
    };
    expect(await offline(40)).toEqual([{ points: 1_000, amount: 30_000 }]);
    expect(await offline(20)).toEqual([{ points: 2_000, amount: 30_000 }]);
  });

  it('damga: ödül yalnız seçilen ürüne gider, pahalı ürüne değil; ödül iadesi damgayı geri verir', async () => {
    await zero();
    await program({ type: 'STAMP', stampThreshold: 2, stampReward: 'Bedava kahve', earnScope: DRINKS(), rewardScope: { itemIds: [latte], categoryIds: [] } });
    await zero(4);
    let t = await open([[latte, 1], [cake, 1]]);
    const q = await quote(t);
    expect(q).toMatchObject({ canPay: true, suggestedAmount: 10_000, suggestedLineId: lineOf(t, latte).id });
    expect(q.products).toMatchObject({ mode: 'SELECTED', rewardLines: [{ lineId: lineOf(t, latte).id, name: 'Latte', amount: 10_000 }] });
    expect(q.rewards).toBeUndefined();
    const reward = { type: 'PAY', paymentMethodId: loyalty };
    expect((await cmd(M(), t, { ...reward, mode: 'AMOUNT', amount: 20_000 }, 422)).code).toBe('LOYALTY_STAMP_ONE_ITEM');
    expect((await cmd(M(), t, { ...reward, mode: 'ITEMS', lines: [{ lineId: lineOf(t, cake).id, quantity: 1 }] }, 422)).code).toBe('LOYALTY_REWARD_SCOPE');
    t = (await cmd(M(), t, { ...reward, mode: 'AMOUNT', amount: 10_000 })).ticket;
    expect(await balance()).toBe(2);
    // Tek latte ödül oldu: ikinci damga ödülü pastaya kaymaz.
    expect((await quote(t)).canPay).toBe(false);
    expect((await cmd(M(), t, { ...reward, mode: 'AMOUNT', amount: 5_000 }, 422)).code).toBe('LOYALTY_REWARD_SCOPE');
    t = await pay(t);
    const rows = (await db.query(`SELECT i.name, i.total FROM sale_items i JOIN sales s ON s.id = i.sale_id WHERE s.external_id = $1 ORDER BY i.name`, [t.id])).rows;
    expect(rows).toEqual([{ name: 'Latte', total: 0 }, { name: 'Pasta', total: 20_000 }]);
    // Ödül verilen latte ve kapsam dışı pasta damga kazandırmaz.
    expect(await earned(t)).toEqual([{ points: 0, amount: 20_000 }]);
    t = (await cmd(M(), t, { type: 'REFUND', reason: 'Müşteri iade etti', lines: [{ lineId: lineOf(t, latte).id }] })).ticket;
    expect(await balance()).toBe(4);
    expect(t.payments.find((p: any) => p.kind === 'CASH').refundedAmount).toBe(0);
  });

  it('damga kazanımı: pastanın iadesi damgayı almaz, tek içeceğin iadesi alır', async () => {
    await zero();
    let t = await pay(await open([[cola, 1], [cake, 1]]));
    expect(await balance()).toBe(1);
    t = (await cmd(M(), t, { type: 'REFUND', reason: 'Müşteri iade etti', lines: [{ lineId: lineOf(t, cake).id }] })).ticket;
    expect(await balance()).toBe(1);
    await cmd(M(), t, { type: 'REFUND', reason: 'Müşteri iade etti', lines: [{ lineId: lineOf(t, cola).id }] });
    expect(await balance()).toBe(0);
  });

  it('para puan ve üye indirimi yalnız seçilen ürünlerin tutarında kullanılır', async () => {
    await zero();
    await program({ type: 'POINTS', earnRateBp: 1000, earnScope: null, rewardScope: { itemIds: [latte], categoryIds: [] } });
    await zero(50_000);
    let t = await open([[latte, 1], [cake, 1]]);
    expect(await quote(t)).toMatchObject({ canPay: true, suggestedAmount: 10_000 });
    expect(await cmd(M(), t, { type: 'PAY', paymentMethodId: loyalty, mode: 'AMOUNT', amount: 12_000 }, 422)).toMatchObject({ code: 'LOYALTY_REWARD_SCOPE', maxAmount: 10_000 });
    t = (await cmd(M(), t, { type: 'PAY', paymentMethodId: loyalty, mode: 'AMOUNT', amount: 6_000 })).ticket;
    expect((await quote(t)).suggestedAmount).toBe(4_000);
    t = await pay(t);
    const cut = (await db.query(`SELECT i.name, i.total FROM sale_items i JOIN sales s ON s.id = i.sale_id WHERE s.external_id = $1 ORDER BY i.name`, [t.id])).rows;
    expect(cut).toEqual([{ name: 'Latte', total: 4_000 }, { name: 'Pasta', total: 20_000 }]);
    expect(await earned(t)).toEqual([{ points: 2_400, amount: 24_000 }]);

    await zero();
    await program({ type: 'DISCOUNT', discountRateBp: 1000, discountFrequency: 'UNLIMITED' });
    t = await open([[latte, 1], [cake, 1]]);
    expect((await quote(t)).suggestedAmount).toBe(1_000);
    expect(await cmd(M(), t, { type: 'PAY', paymentMethodId: loyalty, mode: 'AMOUNT', amount: 3_000 }, 422)).toMatchObject({ expected: 1_000 });
    t = await pay((await cmd(M(), t, { type: 'PAY', paymentMethodId: loyalty, mode: 'AMOUNT', amount: 1_000 })).ticket);
    expect((await db.query(`SELECT i.name, i.total FROM sale_items i JOIN sales s ON s.id = i.sale_id WHERE s.external_id = $1 ORDER BY i.name`, [t.id])).rows)
      .toEqual([{ name: 'Latte', total: 9_000 }, { name: 'Pasta', total: 20_000 }]);
    const only = await open([[cake, 1]]);
    expect(await quote(only)).toMatchObject({ canPay: false, suggestedAmount: 0, products: { rewardLines: [] } });
  });

  it('ödül iki ürüne dağıldıysa parça parça iadede puan ve nakit kendi kalemine göre döner', async () => {
    await zero();
    await program({ type: 'POINTS', earnRateBp: 1000, earnScope: { itemIds: [cake], categoryIds: [] }, rewardScope: DRINKS() });
    await zero(14_000);
    // İki latte (200,00) ve iki kola (80,00): 140,00 puan latte'ye 100,00, kolaya 40,00 düşer.
    let t = await open([[latte, 2], [cola, 2]]);
    t = await pay((await cmd(M(), t, { type: 'PAY', paymentMethodId: loyalty, mode: 'AMOUNT', amount: 14_000 })).ticket);
    expect(await balance()).toBe(0);
    const refund = async (id: string) => { t = (await cmd(M(), t, { type: 'REFUND', reason: 'Müşteri iade etti', lines: [{ lineId: lineOf(t, id).id, quantity: 1 }] })).ticket; };
    await refund(latte);
    expect(await balance()).toBe(10_000);
    await refund(latte);
    expect(await balance()).toBe(10_000);
    expect(t.payments.find((p: any) => p.kind === 'CASH').refundedAmount).toBe(10_000);
    await refund(cola);
    await refund(cola);
    expect(await balance()).toBe(14_000);
    expect(t.payments.find((p: any) => p.kind === 'CASH').refundedAmount).toBe(14_000);
  });

  it('indirim, ikram, yeniden açma ve aynı anda gelen ödüller', async () => {
    await zero();
    await program({ type: 'POINTS', earnRateBp: 1000, earnScope: DRINKS(), rewardScope: null });
    // 3 latte + pasta = 500,00; %10 adisyon indirimi: lattelerin payı 270,00 → 27,00 puan.
    let t = await open([[latte, 3], [cake, 1]]);
    t = (await cmd(M(), t, { type: 'DISCOUNT', discountType: 'PERCENT', discountValue: 1000, reason: 'Sadık müşteri' })).ticket;
    t = await pay(t);
    expect(await earned(t)).toEqual([{ points: 2_700, amount: 45_000 }]);
    // Yeniden açılıp seçim değişmişken kapanınca açılıştaki seçim ve tek kazanım kalır.
    await program({ type: 'POINTS', earnRateBp: 1000, earnScope: { itemIds: [cake], categoryIds: [] } });
    t = (await cmd(M(), t, { type: 'REOPEN', reason: 'Yanlış kapatıldı' })).ticket;
    expect(await balance()).toBe(0);
    for (const p of t.payments.filter((x: any) => x.status === 'SUCCESS')) t = (await cmd(M(), t, { type: 'PAYMENT_VOID', paymentId: p.id, reason: 'Yanlış yöntem' })).ticket;
    t = await pay(t);
    expect(await earned(t)).toEqual([{ points: 2_700, amount: 45_000 }]);
    expect(await balance()).toBe(2_700);

    await zero();
    await program({ type: 'STAMP', stampThreshold: 3, earnScope: DRINKS(), rewardScope: DRINKS() });
    await zero(3);
    let treat = await open([[latte, 1], [cake, 1]]);
    treat = (await cmd(M(), treat, { type: 'TREAT', lineId: lineOf(treat, latte).id, reason: 'İşletme ikramı' })).ticket;
    expect((await quote(treat)).canPay).toBe(false);
    expect(await earned(await pay(treat))).toEqual([{ points: 0, amount: 20_000 }]);
    // Bakiye tek ödüle yeter: iki adisyonda aynı anda istenince biri alır; tekrar gönderilen istek ikinci kez düşmez.
    const two = [await open([[latte, 1], [cake, 1]]), await open([[latte, 1], [cake, 1]])];
    const ops = two.map((x) => ({ x, body: { clientOpId: randomUUID(), version: x.version, type: 'PAY', paymentMethodId: loyalty, mode: 'AMOUNT', amount: 10_000 } }));
    const send = ({ x, body }: (typeof ops)[number]) => M().post(`/pos/tickets/${x.id}/commands`).send(body);
    const res = await Promise.all(ops.map(send));
    expect(res.map((r) => r.status).sort()).toEqual([200, 422]);
    expect(await balance()).toBe(0);
    expect((await send(ops[res.findIndex((r) => r.status === 200)])).status).toBe(200);
    expect(await balance()).toBe(0);
  });

  it('silinmiş ürün bir tarafta kaldıysa öbür tarafın kaydı takılmaz; aynı anda gelen kayıtlar bozulmaz', async () => {
    const gone = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Geçici', price: 100, taxRateBp: 1000, menuCategoryId: food }).expect(201)).body.id;
    await program({ type: 'STAMP', stampThreshold: 3, earnScope: null, rewardScope: { itemIds: [gone], categoryIds: [] } });
    await db.query('DELETE FROM pos_menu_items WHERE id = $1', [gone]);
    expect((await program({ type: 'STAMP', stampThreshold: 3, earnScope: DRINKS() })).products).toMatchObject({ earn: { all: false }, reward: { all: false, items: [] } });
    const save = (earnScope: object) => api(A).put('/loyalty/program').send({ businessId: A.businessId, active: true, name: 'Kart', type: 'STAMP', stampThreshold: 3, earnScope });
    const res = await Promise.all([save({ itemIds: [latte], categoryIds: [] }), save({ itemIds: [cola], categoryIds: [] })]);
    expect(res.map((r) => r.status)).toEqual([200, 200]);
  });

  it('başka kasadan gelen satışta yalnız eşleşen seçili ürünün tutarı kazandırır', async () => {
    await zero();
    await program({ type: 'POINTS', earnRateBp: 1000, earnScope: DRINKS(), rewardScope: null });
    const source = (await api(A).post('/sales-sources').send({ businessId: A.businessId, name: 'Dış kasa', kind: 'API' }).expect(201)).body;
    const { key } = (await api(A).post(`/sales-sources/${source.id}/keys`).send({ branchId: A.branchId, name: 'Kasa 9' }).expect(201)).body;
    await http().post('/integrations/sales').set('Authorization', `Bearer ${key}`)
      .send({ sales: [{ externalId: 'DIS-1', soldAt: new Date(Date.now() + 1).toISOString(), total: 320, customer: member.code, items: [{ name: 'Latte', quantity: 1, unitPrice: 100 }, { name: 'Pasta', quantity: 1, unitPrice: 200 }, { name: 'Bilinmeyen', quantity: 1, unitPrice: 20 }] }] })
      .expect((r) => { if (r.status >= 300) throw new Error(JSON.stringify(r.body)); });
    expect(await balance()).toBe(1_000);
  });

  it('QR menü, müşteri uygulaması ve katılım sayfası hangi ürünün saydığını söyler', async () => {
    await zero();
    await program({ type: 'STAMP', stampThreshold: 5, earnScope: DRINKS(), rewardScope: { itemIds: [latte], categoryIds: [] } });
    await api(A).post(`/pos/delivery/${A.branchId}/menu`).send({ ...defaults.qr, published: true }).expect(201);
    const panel = (await api(A).get(`/pos/delivery/${A.branchId}`).expect(200)).body;
    const token = (panel.links.find((l: any) => !l.id) ?? panel.links[0]).url.split('#')[1];
    const menu = (await http().get('/pos/qr').set('x-menu-token', token).expect(200)).body;
    const flags = Object.fromEntries(menu.items.map((i: any) => [i.name, i.loyalty]));
    expect(flags).toMatchObject({ Latte: { earn: true, reward: true }, Kola: { earn: true, reward: false }, Pasta: { earn: false, reward: false } });
    expect(menu.loyalty).toEqual({ type: 'STAMP', name: 'Kart', mode: 'SELECTED' });
    const products = { mode: 'SELECTED', earn: { all: false, items: [], categories: [{ id: drinks, name: 'İçecek' }] }, reward: { all: false, items: [{ id: latte, name: 'Latte' }], categories: [] } };

    const appToken = (await api(A).get('/mobile-admin').query({ businessId: A.businessId }).expect(200)).body.appToken;
    const joined = (await http().post('/mobile-app/join').set('x-app-token', appToken).send({ name: 'Uygulama Üyesi', consent: true }).expect(201)).body;
    const me = (await http().get('/mobile-app/me').set('x-member-session', joined.session).expect(200)).body;
    expect(me.program.products).toEqual(products);

    const joinUrl = (await api(A).get('/pos-admin/loyalty').query({ businessId: A.businessId }).expect(200)).body.joinUrl;
    const info = (await http().get('/pos/loyalty-join').set('x-join-token', joinUrl.split('#')[1]).expect(200)).body;
    expect(info.products).toEqual(products);
  });

  it('kurulum sıfırlanınca seçim de sıfırlanır; kapsam satırları hesaplar arasında görünmez', async () => {
    await api(A).post('/pos-admin/loyalty/control/reset').send({ businessId: A.businessId }).expect(201);
    expect((await api(A).get('/loyalty/program').query({ businessId: A.businessId }).expect(200)).body.products.mode).toBe('ALL');
    expect((await db.query(`SELECT count(*)::int n FROM loyalty_scopes WHERE account_id = $1`, [B.accountId])).rows[0].n).toBe(0);
  });
});
