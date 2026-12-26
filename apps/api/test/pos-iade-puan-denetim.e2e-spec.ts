/**
 * Puanlı ve Ödenmezli adisyonda iadenin kenar durumları: aynı anda iki iade,
 * yinelenen istek kimliği, yetki, ödül ürünü, uzaktan onay kartındaki dağılım.
 */
import { randomUUID } from 'node:crypto';

import { signup } from './helpers';
import { Pos5, pos5Setup } from './pos5-kit';

jest.setTimeout(240_000);

describe('puanlı iade: eşzamanlılık, yetki, ödül ürünü, onay kartı', () => {
  let k: Pos5;
  let loyalty: string;
  let member: string;
  const phone = '05321117755';
  const api = () => k.kit.api(k.A);
  const biz = () => ({ businessId: k.A.businessId });
  const cmd = (...a: Parameters<Pos5['kit']['cmd']>) => k.kit.cmd(...a);
  const lineOf = (t: any, item: string) => t.lines.find((l: any) => l.menuItemId === item);
  const pick = (t: any, item: string, quantity = 1) => [{ lineId: lineOf(t, item).id, quantity }];
  const balance = async () => (await k.db.query(`SELECT balance FROM loyalty_members WHERE id = $1`, [member])).rows[0].balance as number;
  const get = async (t: any) => (await k.M().get(`/pos/tickets/${t.id}`).expect(200)).body;
  const send = (t: any, body: Record<string, unknown>, id: string = randomUUID()) =>
    k.M().post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: id, version: t.version, type: 'REFUND', reason: 'Ürün hatalı', ...body });
  const net = async (t: any) => Object.fromEntries((await k.db.query(
    `SELECT i.name, SUM(CASE WHEN s.type = 'RETURN' THEN -1 ELSE 1 END * i.total)::int AS total FROM sale_items i JOIN sales s ON s.id = i.sale_id
     WHERE s.external_id = $1 OR s.external_id LIKE $1 || ':refund:%' GROUP BY 1`, [t.id])).rows.map((r) => [r.name, r.total]));
  const parts = (doc: any) => Object.fromEntries(doc.payments.map((p: any) => [p.kind, p.amount]));
  /** Kebap 300 + Tatlı 100: 120 puan, 280 nakit. Satışta Kebap 210, Tatlı 70 kalır. */
  const mixed = async () => {
    let t = await k.ticketWith(k.M(), [[k.items.kebap, 1], [k.items.tatli, 1]]);
    t = (await cmd(k.M(), t, { type: 'SET_CUSTOMER', customer: phone })).ticket;
    t = (await cmd(k.M(), t, { type: 'PAY', paymentMethodId: loyalty, mode: 'AMOUNT', amount: 12_000 })).ticket;
    return (await cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id })).ticket;
  };

  const start = async (rewards: boolean) => {
    k = await pos5Setup('Puanlı İade Denetimi', ['LOYALTY', 'SALES']);
    if (rewards) {
      await api().put('/pos-admin/loyalty').send({ ...biz(), name: 'Ödül', active: true, type: 'POINTS', productMode: true, earnRateBp: 500, earn: [{ itemId: k.items.kebap, points: 3 }],
        rewards: [{ itemId: k.items.tatli, points: 10 }], excluded: [], theme: 'Lavanta', icon: 'Kahve', location: '', appleLogo: '', samsungLogo: '', samsungColor: '#abcdef', verifyEmail: false, qrTopUp: false, codeFormat: 'BARCODE' }).expect(200);
    } else await api().put('/loyalty/program').send({ ...biz(), type: 'POINTS', active: true, name: 'Puan', earnRateBp: 1000, minSpend: 0 }).expect(200);
    loyalty = (await api().post('/pos/payment-methods').send({ ...biz(), kind: 'LOYALTY', name: 'Sadakat' }).expect(201)).body.id;
    member = (await api().post('/loyalty/members').send({ ...biz(), name: 'Ayşe Üye', phone, consent: true }).expect(201)).body.id;
    await api().post(`/loyalty/members/${member}/adjust`).send({ points: 1_000_000, note: 'açılış' }).expect(201);
  };
  afterEach(async () => k?.close());

  it('aynı anda iki iade: biri geçer, para ve puan bir kez döner', async () => {
    await start(false);
    const before = await balance();
    let t = await mixed();
    const res = await Promise.all([send(t, { lines: pick(t, k.items.tatli) }), send(t, { lines: pick(t, k.items.kebap) }), send(t, {})]);
    expect(res.filter((r) => r.status === 200)).toHaveLength(1);
    expect(res.filter((r) => r.status === 409).map((r) => r.body.code)).toEqual(['TICKET_VERSION', 'TICKET_VERSION']);
    t = await get(t);
    expect(t.refunds).toHaveLength(1);
    if (t.refundableTotal) t = (await send(t, {}).expect(200)).body.ticket;
    expect(t.refundedTotal).toBe(40_000);
    expect(await net(t)).toEqual({ Kebap: 0, 'Tatlı': 0 });
    expect(await balance()).toBe(before);
  });

  it('aynı istek kimliği üç kez gelirse iade bir kez yapılır', async () => {
    await start(false);
    let t = await mixed();
    const held = await balance();
    const id = randomUUID();
    const body = { lines: pick(t, k.items.tatli) };
    const res = await Promise.all([send(t, body, id), send(t, body, id)]);
    res.push(await send(t, body, id));
    expect(res.map((r) => [r.status, r.body.ticket.refundedTotal])).toEqual([[200, 10_000], [200, 10_000], [200, 10_000]]);
    t = await get(t);
    expect(t.refunds.map(parts)).toEqual([{ CASH: 7_000, LOYALTY: 3_000 }]);
    expect(await net(t)).toEqual({ Kebap: 21_000, 'Tatlı': 0 });
    // 30 puan döner; 280 liranın kazanımından iade payı (400'de 100) düşer.
    const earned = (await k.db.query(`SELECT points FROM loyalty_transactions WHERE sale_id = (SELECT sale_id FROM pos_tickets WHERE id = $1) AND kind = 'EARN'`, [t.id])).rows[0].points;
    expect(await balance()).toBe(held + 3_000 - Math.round(earned / 4));
  });

  it('puanla dönen iade kasanın payını ve gün farkını değiştirmez', async () => {
    await start(false);
    const t = await mixed();
    expect(parts((await send(t, { lines: pick(t, k.items.tatli) }).expect(200)).body.ticket.refunds[0])).toEqual({ CASH: 7_000, LOYALTY: 3_000 });
    const s = (await k.M().get('/pos/day-end').expect(200)).body;
    const cash = s.session.opening + 21_000;
    const res = await k.M().post(`/pos/drawers/${s.id}/close`).send({ sessionId: s.session.id, cash, banks: [], mobile: 0, carryOver: 0 });
    expect(res.body).toMatchObject({ dayEnded: true, totalDiff: 0, dayDifference: 0, z: { total: 21_000 }, tills: [{ share: { total: 21_000, cash: 21_000, other: 0, refund: 7_000 } }] });
    const lines = (await k.db.query(`SELECT kind, SUM(declared_amount)::int AS total FROM cash_closing_lines WHERE closing_id = $1 GROUP BY 1 HAVING SUM(declared_amount) <> 0`, [res.body.closingId])).rows;
    expect(lines).toEqual([]);
  });

  it('kasiyer onaysız iade edemez, yanlış PIN ve başka işletme geçmez; onay tutarı puan dahil iade tutarıdır', async () => {
    await start(false);
    let t = await mixed();
    const held = await balance();
    const body = { type: 'REFUND', reason: 'Ürün hatalı', lines: pick(t, k.items.tatli) };
    expect(await cmd(k.W(), t, body, 403)).toMatchObject({ action: 'REFUND', amount: 10_000 });
    await cmd(k.W(), t, { ...body, ...k.approve('0000') }, 403);
    const B = await signup(k.app, 'Başka İşletme');
    await k.kit.api(B, B).put('/modules/POS').send({ enabled: true }).expect(200);
    const boss = await k.kit.invite('Şube Müdürü', [{ branchId: B.branchId }], 'Yabancı Müdür', B);
    await k.kit.api(B, B).put(`/pos/staff/${boss.membershipId}/pin`).send({ pin: '2468' }).expect(200);
    const { deviceToken } = await k.kit.pairedTerminal(B, B.branchId, 'Yabancı');
    const X = k.kit.terminal(deviceToken, await k.kit.login(deviceToken, boss.membershipId, '2468'));
    await X.post(`/pos/tickets/${t.id}/refund-preview`).send({}).expect(404);
    await cmd(X, t, body, 404);
    t = await get(t);
    expect(t.refunds).toEqual([]);
    expect(await balance()).toBe(held);
    t = (await cmd(k.W(), t, { ...body, ...k.approve() })).ticket;
    expect(parts(t.refunds[0])).toEqual({ CASH: 7_000, LOYALTY: 3_000 });
  });

  it('uzaktan onay kartı iadenin yapacağı dağılımı gösterir', async () => {
    await start(false);
    const t = await mixed();
    await k.W().post(`/pos/terminal/approvals/ticket/${t.id}`).set('X-Pos-Version', '2').send({ clientOpId: randomUUID(), version: t.version, type: 'REFUND', reason: 'Ürün hatalı', lines: pick(t, k.items.tatli) }).expect(201);
    const row = (await k.db.query(`SELECT id, amount, snapshot FROM pos_approval_requests WHERE ticket_id = $1`, [t.id])).rows[0];
    expect(row.amount).toBe(10_000);
    expect(row.snapshot.payments.map((p: any) => [p.name, p.kind, p.selected, p.requestedRefund]).sort()).toEqual([['Nakit', 'CASH', true, 7_000], ['Sadakat', 'LOYALTY', true, 3_000]]);
    expect((await k.kit.api(k.manager).post(`/pos/approvals/${row.id}/decision`).send({ decision: 'APPROVED' }).expect(200)).body.result).toBe('APPLIED');
    expect((await get(t)).refunds.map(parts)).toEqual([{ CASH: 7_000, LOYALTY: 3_000 }]);
  });

  it('ödül ürünü: önce ödül adedi puanıyla döner, para ikinci adette döner', async () => {
    await start(true);
    const before = await balance();
    let t = await k.ticketWith(k.M(), [[k.items.kebap, 1], [k.items.tatli, 2]]);
    t = (await cmd(k.M(), t, { type: 'SET_CUSTOMER', customer: phone })).ticket;
    t = (await cmd(k.M(), t, { type: 'PAY', paymentMethodId: loyalty, mode: 'ITEMS', lines: pick(t, k.items.tatli) })).ticket;
    t = (await cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id })).ticket;
    expect(await net(t)).toEqual({ Kebap: 30_000, 'Tatlı': 10_000 });
    expect(await balance()).toBe(before - 10 + 3);
    t = (await send(t, { lines: pick(t, k.items.tatli) }).expect(200)).body.ticket;
    expect(parts(t.refunds[0])).toEqual({ LOYALTY: 10_000 });
    expect(await balance()).toBe(before + 3);
    expect(await net(t)).toEqual({ Kebap: 30_000, 'Tatlı': 10_000 });
    t = (await send(t, { lines: pick(t, k.items.tatli) }).expect(200)).body.ticket;
    expect(parts(t.refunds[1])).toEqual({ CASH: 10_000 });
    t = (await send(t, {}).expect(200)).body.ticket;
    expect(await net(t)).toEqual({ Kebap: 0, 'Tatlı': 0 });
    expect(await balance()).toBe(before);
  });
});
