/**
 * POS-5: sadakatle ödeme uçtan uca — para puan (POINTS) bakiyeyi düşer,
 * ödeme silinince ve iade edilince geri gelir; elle indirimli adisyonda 422
 * LOYALTY_WITH_DISCOUNT; sadakatli adisyonda `loyaltyAllowed=false` yöntem
 * 422 METHOD_NOT_LOYALTY; damga (STAMP) ödülü tek adet; yüzde indirim
 * (DISCOUNT) tutar sınırı ve sıklık; satış kaydında sadakat indirimi
 * kalemlere dağıtılmış ve kazanım indirim sonrası tutardan; Loyalty ürünleri
 * raporu.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(120_000);

describe('POS-5 sadakatle ödeme', () => {
  let app: INestApplication;
  let A: SignedUp;
  let db: Client;
  let manager: Person;
  let deviceToken: string;
  let sM: string;
  let kebapId: string;
  let ayranId: string;
  let loyaltyMethod: string;
  let cashMethod: string;
  let mealMethod: string;
  let member: { id: string; code: string };
  const PHONE = '05321234567';
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login, cmd } = kit;
  const M = () => terminal(deviceToken, sM);

  async function ticketWith(items: [string, number][], customer: string | null = PHONE) {
    let tk = (await M().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    for (const [id, quantity] of items) tk = (await cmd(M(), tk, { type: 'ADD_ITEM', menuItemId: id, quantity })).ticket;
    if (customer) tk = (await cmd(M(), tk, { type: 'SET_CUSTOMER', customer })).ticket;
    return (await M().post(`/pos/tickets/${tk.id}/unlock`).expect(200)).body.ticket;
  }
  const balance = async (id = member.id) => (await db.query(`SELECT balance FROM loyalty_members WHERE id = $1`, [id])).rows[0].balance as number;
  const program = (body: Record<string, unknown>) => api(A).put('/loyalty/program').send({ businessId: A.businessId, active: true, name: 'Kart', ...body }).expect(200);
  const zero = async () => {
    const rows = (await db.query(`SELECT id, balance FROM loyalty_members WHERE business_id = $1 AND balance <> 0`, [A.businessId])).rows;
    for (const r of rows) await api(A).post(`/loyalty/members/${r.id}/adjust`).send({ points: -r.balance, note: 'sıfırla' }).expect(201);
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Sadakat Kafe');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    await api(A).put('/modules/LOYALTY').send({ enabled: true }).expect(200);
    manager = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Mine Müdür');
    await api(A).put(`/pos/staff/${manager.membershipId}/pin`).send({ pin: '8642' }).expect(200);
    kebapId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Kebap', price: 10_000, taxRateBp: 1000 }).expect(201)).body.id;
    ayranId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Ayran', price: 3_000, taxRateBp: 1000 }).expect(201)).body.id;
    loyaltyMethod = (await api(A).post('/pos/payment-methods').send({ businessId: A.businessId, kind: 'LOYALTY', name: 'Sadakat' }).expect(201)).body.id;
    mealMethod = (await api(A).post('/pos/payment-methods').send({ businessId: A.businessId, kind: 'OTHER', name: 'Hediye çeki', loyaltyAllowed: false }).expect(201)).body.id;
    cashMethod = (await api(A).get('/pos/payment-methods').query({ businessId: A.businessId }).expect(200)).body.methods.find((m: any) => m.kind === 'CASH').id;
    await program({ type: 'POINTS', earnRateBp: 1000 });
    const m = (await api(A).post('/loyalty/members').send({ businessId: A.businessId, name: 'Ayşe Üye', phone: PHONE, consent: true }).expect(201)).body;
    member = { id: m.id, code: m.code };
    await api(A).post(`/loyalty/members/${member.id}/adjust`).send({ points: 5_000, note: 'açılış' }).expect(201);
    deviceToken = (await pairedTerminal(A, A.branchId, 'Kasa')).deviceToken;
    sM = await login(deviceToken, manager.membershipId, '8642');
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('para puan: ödeme puanı düşer; satış kaydında indirim kalemlere dağıtılır, kazanım indirim sonrası tutardan', async () => {
    const t = await ticketWith([[kebapId, 1], [ayranId, 1]]);
    const q = (await M().get(`/pos/tickets/${t.id}/loyalty`).expect(200)).body;
    expect(q).toMatchObject({ canPay: true, suggestedAmount: 5_000, member: { id: member.id, balance: 5_000 }, verification: 'SMS_OR_STAFF' });
    expect((await cmd(M(), t, { type: 'PAY', paymentMethodId: loyaltyMethod, mode: 'AMOUNT', amount: 6_000 }, 422)).code).toBe('LOYALTY_NOT_ENOUGH');
    const r = await cmd(M(), t, { type: 'PAY', paymentMethodId: loyaltyMethod, mode: 'AMOUNT', amount: 2_600 });
    expect(await balance()).toBe(2_400);
    const redeem = (await db.query(`SELECT points, amount, verified_by FROM loyalty_transactions WHERE member_id = $1 AND kind = 'REDEEM'`, [member.id])).rows;
    expect(redeem).toEqual([{ points: -2_600, amount: 2_600, verified_by: 'POS_STAFF' }]);
    const done = await cmd(M(), r.ticket, { type: 'PAY', paymentMethodId: cashMethod });
    expect(done.ticket.status).toBe('PAID');
    const sale = (await db.query(`SELECT id, total, discount_total FROM sales WHERE external_id = $1`, [t.id])).rows[0];
    expect(sale).toMatchObject({ total: 10_400, discount_total: 2_600 });
    const items = (await db.query(`SELECT name, total, discount_total, discount_name FROM sale_items WHERE sale_id = $1 ORDER BY name`, [sale.id])).rows;
    expect(items.map((i: any) => i.discount_name)).toEqual(['Sadakat', 'Sadakat']);
    expect(items.reduce((a: number, i: any) => a + i.discount_total, 0)).toBe(2_600);
    expect(items.reduce((a: number, i: any) => a + i.total, 0)).toBe(10_400);
    const earn = (await db.query(`SELECT points, amount FROM loyalty_transactions WHERE member_id = $1 AND kind = 'EARN' AND reversed_at IS NULL`, [member.id])).rows;
    expect(earn).toEqual([{ points: 1_040, amount: 10_400 }]);
    expect(await balance()).toBe(3_440);
  });

  it('ödeme silinince puan geri gelir', async () => {
    const before = await balance();
    const t = await ticketWith([[kebapId, 1]]);
    const r = await cmd(M(), t, { type: 'PAY', paymentMethodId: loyaltyMethod, mode: 'AMOUNT', amount: 1_000 });
    expect(await balance()).toBe(before - 1_000);
    const pid = r.ticket.payments.find((p: any) => p.kind === 'LOYALTY').id;
    await cmd(M(), r.ticket, { type: 'PAYMENT_VOID', paymentId: pid, reason: 'Yanlış yöntem' });
    expect(await balance()).toBe(before);
  });

  it('iade edilince sadakat kullanımı geri alınır', async () => {
    const t = await ticketWith([[kebapId, 1]]);
    const r = await cmd(M(), t, { type: 'PAY', paymentMethodId: loyaltyMethod, mode: 'AMOUNT', amount: 2_000 });
    const before = await balance();
    const paid = await cmd(M(), r.ticket, { type: 'PAY', paymentMethodId: cashMethod });
    expect(paid.ticket.status).toBe('PAID');
    const afterEarn = await balance();
    expect(afterEarn).toBe(before + 800);
    await cmd(M(), paid.ticket, { type: 'REFUND', reason: 'Müşteri iade etti' });
    const redeem = (await db.query(`SELECT reversed_at IS NOT NULL AS r FROM loyalty_transactions WHERE member_id = $1 AND kind = 'REDEEM' AND amount = 2000`, [member.id])).rows;
    expect(redeem).toEqual([{ r: true }]);
    // Kullanılan 2.000 puan geri gelir; kazanım iadeyle geri alınır.
    expect(await balance()).toBe(before + 2_000);
  });

  it('elle indirimli adisyonda 422 LOYALTY_WITH_DISCOUNT; sadakatli adisyonda izinsiz yöntem 422 METHOD_NOT_LOYALTY', async () => {
    const t = await ticketWith([[kebapId, 1]]);
    const d = await cmd(M(), t, { type: 'DISCOUNT', discountType: 'PERCENT', discountValue: 1000, reason: 'Sadık müşteri' });
    expect((await cmd(M(), d.ticket, { type: 'PAY', paymentMethodId: loyaltyMethod, mode: 'AMOUNT', amount: 1_000 }, 422)).code).toBe('LOYALTY_WITH_DISCOUNT');
    const t2 = await ticketWith([[kebapId, 1]]);
    expect((await cmd(M(), t2, { type: 'PAY', paymentMethodId: mealMethod }, 422)).code).toBe('METHOD_NOT_LOYALTY');
    // Müşterisiz adisyonda aynı yöntem serbest; sadakat ödemesi üye ister.
    const t3 = await ticketWith([[kebapId, 1]], null);
    expect((await cmd(M(), t3, { type: 'PAY', paymentMethodId: loyaltyMethod, mode: 'AMOUNT', amount: 100 }, 400)).code).toBe('LOYALTY_NO_MEMBER');
    expect((await cmd(M(), t3, { type: 'PAY', paymentMethodId: mealMethod })).ticket.status).toBe('PAID');
  });

  it('Loyalty ürünleri raporu: ürün, adet, toplam sadakat indirimi ve ürün cirosuna oranı', async () => {
    const rep = (await api(A).get('/pos-admin/reports/loyalty-products').query({ businessId: A.businessId }).expect(200)).body;
    const kebap = rep.rows.find((r: any) => r.name === 'Kebap');
    expect(kebap).toMatchObject({ quantity: expect.any(Number), discount: expect.any(Number), productRevenue: expect.any(Number) });
    expect(kebap.discount).toBeGreaterThan(0);
    expect(kebap.ratio).toEqual(expect.any(Number));
    expect(rep.totals.discount).toBe(rep.rows.reduce((a: number, r: any) => a + r.discount, 0));
  });

  it('damga: ödül tek ürün adedini karşılar; kart koduyla tanınan üyede CARD doğrulaması', async () => {
    await zero();
    await program({ type: 'STAMP', stampThreshold: 2, stampReward: 'Bedava kebap' });
    await api(A).post(`/loyalty/members/${member.id}/adjust`).send({ points: 3, note: 'damga' }).expect(201);
    const t = await ticketWith([[kebapId, 2], [ayranId, 1]], member.code);
    expect((await cmd(M(), t, { type: 'PAY', paymentMethodId: loyaltyMethod, mode: 'AMOUNT', amount: 15_000 }, 422)).code).toBe('LOYALTY_STAMP_ONE_ITEM');
    const kebap = t.lines.find((l: any) => l.name === 'Kebap');
    const r = await cmd(M(), t, { type: 'PAY', paymentMethodId: loyaltyMethod, mode: 'ITEMS', lines: [{ lineId: kebap.id, quantity: 1 }] });
    expect(r.ticket.payments.find((p: any) => p.kind === 'LOYALTY').amount).toBe(10_000);
    expect(await balance()).toBe(1);
    const tx = (await db.query(`SELECT points, verified_by FROM loyalty_transactions WHERE member_id = $1 AND kind = 'REDEEM' ORDER BY created_at DESC LIMIT 1`, [member.id])).rows[0];
    expect(tx).toEqual({ points: -2, verified_by: 'CARD' });
    // Bir damga kaldı: ikinci ödül yok.
    expect((await cmd(M(), r.ticket, { type: 'PAY', paymentMethodId: loyaltyMethod, mode: 'AMOUNT', amount: 3_000 }, 422)).code).toBe('LOYALTY_NOT_ENOUGH');
  });

  it('yüzde indirim: tutar oran × kalanı aşamaz; günde bir', async () => {
    await zero();
    await program({ type: 'DISCOUNT', discountRateBp: 1000, discountFrequency: 'DAILY' });
    const t = await ticketWith([[kebapId, 1]]);
    expect((await M().get(`/pos/tickets/${t.id}/loyalty`).expect(200)).body.suggestedAmount).toBe(1_000);
    expect((await cmd(M(), t, { type: 'PAY', paymentMethodId: loyaltyMethod, mode: 'AMOUNT', amount: 2_000 }, 422))).toMatchObject({ code: 'LOYALTY_NOT_ENOUGH', expected: 1_000 });
    await cmd(M(), t, { type: 'PAY', paymentMethodId: loyaltyMethod, mode: 'AMOUNT', amount: 1_000 });
    const t2 = await ticketWith([[kebapId, 1]]);
    expect((await cmd(M(), t2, { type: 'PAY', paymentMethodId: loyaltyMethod, mode: 'AMOUNT', amount: 1_000 }, 422)).code).toBe('LOYALTY_FREQUENCY');
  });

  it('adisyonun sadakat yanıtı bu alışverişte ne kazanılacağını ve ne eksik olduğunu söyler; kapanışla aynıdır', async () => {
    await zero();
    await program({ type: 'STAMP', stampThreshold: 3, stampReward: 'Kahve', minSpend: 12_000 });
    const quote = async (t: { id: string }) => (await M().get(`/pos/tickets/${t.id}/loyalty`).expect(200)).body;
    let t = await ticketWith([[kebapId, 1]]);
    expect((await quote(t)).earn).toEqual({ type: 'STAMP', points: 0, missing: 2_000 });
    t = (await cmd(M(), t, { type: 'ADD_ITEM', menuItemId: ayranId, quantity: 1 })).ticket;
    expect((await quote(t)).earn).toEqual({ type: 'STAMP', points: 1, left: 2 });
    await api(A).post(`/loyalty/members/${member.id}/adjust`).send({ points: 2, note: 'iki damga' }).expect(201);
    expect((await quote(t)).earn).toEqual({ type: 'STAMP', points: 1, left: 0 });
    t = (await M().post(`/pos/tickets/${t.id}/unlock`).expect(200)).body.ticket;
    await cmd(M(), t, { type: 'PAY', paymentMethodId: cashMethod });
    expect(await balance()).toBe(3);
    // Üyesi olmayan ve hakkı kullanılan adisyonda söz verilmez.
    expect((await quote(await ticketWith([[kebapId, 2]], null))).earn).toBeNull();
    const used = await ticketWith([[kebapId, 2]]);
    await cmd(M(), used, { type: 'PAY', paymentMethodId: loyaltyMethod, mode: 'AMOUNT', amount: 10_000 });
    expect((await quote(used)).earn).toBeNull();
  });
});
