/**
 * POS-5: iade uçtan uca — kısmi ve tam iade, ödenmiş adisyon silinemez
 * (yalnız iade), ayrı RETURN satış kaydı, stoğa geri alma (restockReturns;
 * "stoğa alma" kapalıysa stok dönmez), sadakat kazanımının geri alınması,
 * onay kuralı REFUND ve kart iadesinin terminale gitmesi.
 */
import { pos5Setup, istDay, Pos5 } from './pos5-kit';
import { Person } from './pos-helpers';

jest.setTimeout(120_000);

describe('POS-5 iade', () => {
  let k: Pos5;
  let bardak: string;
  let depo: string;
  let memberId: string;
  let chief: Person;
  let sC: string;
  const phone = '0532 444 55 66';
  const cmd = (...a: Parameters<Pos5['kit']['cmd']>) => k.kit.cmd(...a);
  const C = () => k.kit.terminal(k.deviceToken, sC);
  const level = async () => (await k.db.query(`SELECT quantity::float8 AS q FROM stock_levels WHERE warehouse_id = $1 AND product_id = $2`, [depo, bardak])).rows[0]?.q ?? 0;
  const balance = async () => (await k.kit.api(k.A).get(`/loyalty/members/${memberId}`).expect(200)).body.balance as number;

  beforeAll(async () => {
    k = await pos5Setup('İadeli Lokanta', ['STOCK', 'LOYALTY']);
    const { api } = k.kit;
    const A = k.A;
    // Stok: Çay reçetesinde bir bardak; satıştan düşüm ve iadede stoğa geri alma açık.
    const units = (await api(A).get('/stock/units').expect(200)).body.items;
    const adet = units.find((u: any) => u.abbreviation === 'adet').id;
    depo = (await api(A).get('/stock/warehouses').expect(200)).body.items.find((w: any) => w.branchId === A.branchId && w.isSales).id;
    const cat = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Ambalaj' }).expect(201)).body.id;
    bardak = (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name: 'Çay bardağı', unitId: adet, type: 'RAW' }).expect(201)).body.id;
    await api(A).post('/stock/entries').send({ warehouseId: depo, entryDate: istDay(1), lines: [{ productId: bardak, quantity: 100, unitId: adet, unitPrice: 100 }] }).expect(201);
    const menu = (await api(A).get('/pos/menu').query({ businessId: A.businessId }).expect(200)).body;
    const key = menu.items.find((i: any) => i.id === k.items.cay).productKey;
    await api(A).post('/stock/recipes').send({ businessId: A.businessId, kind: 'MENU', productKey: key, name: 'Çay', lines: [{ productId: bardak, quantity: 1, unitId: adet }] }).expect(201);
    await api(A).put('/stock/sale-deduction/settings').send({ businessId: A.businessId, saleDeduction: true, allowNegative: true, restockReturns: true }).expect(200);
    // Sadakat: %5 puan.
    await api(A).put('/loyalty/program').send({ businessId: A.businessId, type: 'POINTS', active: true, name: 'Puan', earnRateBp: 500, minSpend: 0 }).expect(200);
    memberId = (await api(A).post('/loyalty/members').send({ businessId: A.businessId, name: 'Deniz Yılmaz', phone, consent: true }).expect(201)).body.id;
    // İade yetkisi olan ama onaycı olmayan kasa şefi (onay kuralı için).
    await api(A).post('/roles').send({ name: 'Kasa Şefi', permissions: ['POS_SELL', 'POS_TAKE_PAYMENT', 'POS_REFUND'].map((permission) => ({ permission, scope: 'BRANCH' })) }).expect(201);
    chief = await k.kit.invite('Kasa Şefi', [{ branchId: A.branchId }], 'Can Şef');
    await api(A).put(`/pos/staff/${chief.membershipId}/pin`).send({ pin: '2468' }).expect(200);
    sC = await k.kit.login(k.deviceToken, chief.membershipId, '2468');
  });
  afterAll(async () => k?.close());

  it('ödenmiş adisyon silinemez, yalnız iade; kısmi ve tam iade, RETURN satış kaydı, stok ve sadakat geri alınır', async () => {
    let t = await k.ticketWith(k.W(), [[k.items.kebap, 1], [k.items.cay, 2]]);
    t = (await cmd(k.W(), t, { type: 'SET_CUSTOMER', customer: phone })).ticket;
    t = (await cmd(k.W(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id, mode: 'AMOUNT', amount: 14_000 })).ticket;
    t = (await cmd(k.W(), t, { type: 'PAY', paymentMethodId: k.methods.card.id })).ticket;
    expect(t).toMatchObject({ status: 'PAID', paidTotal: 34_000 });
    expect(await level()).toBe(98);
    expect(await balance()).toBe(1_700);
    const card = t.payments.find((p: any) => p.kind === 'CARD');
    // Kapanmış adisyon iptal edilemez, ödemesi silinemez.
    expect((await cmd(k.W(), t, { type: 'CANCEL_TICKET', reason: 'Müşteri ayrıldı' }, 409)).code).toBe('TICKET_CLOSED');
    expect((await cmd(k.W(), t, { type: 'PAYMENT_VOID', paymentId: card.id, reason: 'Yanlış tutar' }, 409)).code).toBe('TICKET_CLOSED');
    // İade: sebep zorunlu; kasiyerin yetkisi yok → yönetici onayı.
    const cay = t.lines.find((l: any) => l.menuItemId === k.items.cay);
    expect((await cmd(k.W(), t, { type: 'REFUND', lines: [{ lineId: cay.id, quantity: 1 }] }, 400)).code).toBe('POS_REASON_REQUIRED');
    expect((await cmd(k.W(), t, { type: 'REFUND', lines: [{ lineId: cay.id, quantity: 1 }], reason: 'Ürün hatalı' }, 403)).action).toBe('REFUND');
    expect((await cmd(k.W(), t, { type: 'REFUND', lines: [{ lineId: cay.id, quantity: 3 }], reason: 'Ürün hatalı', ...k.approve() }, 400)).code).toBe('POS_REFUND_INVALID');
    k.fake.reset();
    let r = await cmd(k.W(), t, { type: 'REFUND', lines: [{ lineId: cay.id, quantity: 1 }], reason: 'Ürün hatalı', ...k.approve() });
    t = r.ticket;
    expect(t).toMatchObject({ status: 'PAID', refundedTotal: 2_000 });
    expect(t.lines.find((l: any) => l.id === cay.id).refundedQuantity).toBe(1);
    expect(t.refunds).toEqual([expect.objectContaining({ seq: 1, kind: 'PARTIAL', amount: 2_000, reason: 'Ürün hatalı', restock: true, lines: [{ lineId: cay.id, name: 'Çay', quantity: 1, amount: 2_000 }] })]);
    // Kart son ödemedir: iade önce ona, terminalden.
    expect(t.refunds[0].payments).toEqual([expect.objectContaining({ kind: 'CARD', amount: 2_000, status: 'SUCCESS' })]);
    expect(k.fake.calls).toEqual([expect.objectContaining({ op: 'refund', paymentId: card.id, amount: 2_000 })]);
    expect(t.payments.find((p: any) => p.id === card.id).refundedAmount).toBe(2_000);
    const ret = await k.saleOf(`${t.id}:refund:1`);
    expect(ret).toMatchObject({ type: 'RETURN', status: 'COMPLETED', total: 2_000, receipt_no: `${t.number}-İ1` });
    const items = (await k.db.query(`SELECT name, quantity::float8 AS q, total FROM sale_items WHERE sale_id = $1`, [ret.id])).rows;
    expect(items).toEqual([{ name: 'Çay', q: 1, total: 2_000 }]);
    // Asıl satış kaydı değişmez; stok geri gelir; sadakat kazanımı orantılı geri alınır.
    expect((await k.saleOf(t.id)).total).toBe(34_000);
    expect(await level()).toBe(99);
    expect(await balance()).toBe(1_600);

    // Tam iade, stoğa alınmadan: kalan tahsilatın tamamı, sondan başa (kart sonra nakit).
    r = await cmd(k.W(), t, { type: 'REFUND', reason: 'Hatalı tahsilat', restock: false, ...k.approve() });
    t = r.ticket;
    expect(t.refundedTotal).toBe(34_000);
    expect(t.refunds[1]).toMatchObject({ seq: 2, kind: 'FULL', amount: 32_000, restock: false });
    expect(t.refunds[1].payments.map((p: any) => [p.kind, p.amount])).toEqual([['CARD', 18_000], ['CASH', 14_000]]);
    const ret2 = await k.saleOf(`${t.id}:refund:2`);
    expect(ret2.total).toBe(32_000);
    const items2 = (await k.db.query(`SELECT name, quantity::float8 AS q FROM sale_items WHERE sale_id = $1 ORDER BY name`, [ret2.id])).rows;
    expect(items2).toEqual(expect.arrayContaining([{ name: 'Çay', q: 0 }, { name: 'Kebap', q: 0 }]));
    expect(items2).toHaveLength(2);
    expect(await level()).toBe(99);
    expect(await balance()).toBe(0);
    // Tahsilat kalmadı.
    expect((await cmd(k.W(), t, { type: 'REFUND', reason: 'Hatalı tahsilat', ...k.approve() }, 400)).code).toBe('POS_REFUND_INVALID');
    // Olay günlüğü parasal etkiyle.
    const ev = (await k.db.query(`SELECT amount, approval_id FROM pos_ticket_events WHERE ticket_id = $1 AND type = 'REFUND' ORDER BY created_at`, [t.id])).rows;
    expect(ev.map((e) => e.amount)).toEqual([2_000, 32_000]);
    expect(ev.every((e) => !!e.approval_id)).toBe(true);
  });

  it('açık adisyonda iade yok (ödeme silinir); onay kuralı REFUND eşik üstünde yetkili kişiye de onay sorar', async () => {
    const open = await k.ticketWith(k.W(), [[k.items.cay, 1]]);
    expect((await cmd(k.W(), open, { type: 'REFUND', reason: 'Ürün hatalı' }, 400)).code).toBe('POS_REFUND_INVALID');
    await k.kit.api(k.A).put('/pos/ops/rules').send({ businessId: k.A.businessId, rules: [{ action: 'REFUND', enabled: true, threshold: 5_000 }] }).expect(200);
    let t = await k.ticketWith(C(), [[k.items.kebap, 1], [k.items.cay, 1]]);
    t = (await cmd(C(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id })).ticket;
    const cay = t.lines.find((l: any) => l.menuItemId === k.items.cay);
    // Eşik altı: onaysız.
    t = (await cmd(C(), t, { type: 'REFUND', lines: [{ lineId: cay.id }], reason: 'Ürün hatalı' })).ticket;
    expect(t.refundedTotal).toBe(2_000);
    // Eşik üstü: kural onayı.
    const need = await cmd(C(), t, { type: 'REFUND', reason: 'Ürün hatalı' }, 403);
    expect(need).toMatchObject({ code: 'POS_APPROVAL_REQUIRED', action: 'REFUND', amount: 30_000, reasons: ['RULE'] });
    t = (await cmd(C(), t, { type: 'REFUND', reason: 'Ürün hatalı', ...k.approve() })).ticket;
    expect(t.refundedTotal).toBe(32_000);
    expect(t.refunds[1].payments).toEqual([expect.objectContaining({ kind: 'CASH', amount: 30_000, status: 'SUCCESS' })]);
    await k.kit.api(k.A).put('/pos/ops/rules').send({ businessId: k.A.businessId, rules: [{ action: 'REFUND', enabled: false, threshold: 0 }] }).expect(200);
  });

  it('eski kasa günü kapalıyken iki kart iadesini açık işlem gününe yazar', async () => {
    let ticket = await k.ticketWith(k.M(), [[k.items.cay, 2]]);
    ticket = (await cmd(k.M(), ticket, { type: 'PAY', mode: 'AMOUNT', amount: 2_000, paymentMethodId: k.methods.card.id })).ticket;
    ticket = (await cmd(k.M(), ticket, { type: 'PAY', paymentMethodId: k.methods.card.id })).ticket;
    expect(ticket).toMatchObject({ status: 'PAID', paidTotal: 4_000 });

    const oldDay = istDay(2);
    await k.db.query(`UPDATE pos_tickets
      SET business_date = $2::date, opened_at = $2::date + INTERVAL '12 hours', closed_at = $2::date + INTERVAL '13 hours'
      WHERE id = $1`, [ticket.id, oldDay]);
    const history = await k.db.query(`INSERT INTO pos_drawer_sessions
      (id, account_id, branch_id, drawer_id, terminal_id, business_date, cashier_id, cashier, opened_at, opened_by, opening, closed_at, closed_by)
      SELECT gen_random_uuid(), account_id, branch_id, drawer_id, terminal_id, $2::date, cashier_id, cashier,
        $2::date + INTERVAL '10 hours', opened_by, 0, $2::date + INTERVAL '23 hours', cashier
      FROM pos_drawer_sessions WHERE branch_id = $1 AND closed_at IS NULL
      RETURNING id`, [k.A.branchId, oldDay]);
    expect(history.rowCount).toBe(1);
    // Kapanan günü artık gün satırı bildirir.
    await k.db.query(`INSERT INTO pos_drawer_days(id, account_id, branch_id, business_date, closed_at, closed_by)
      VALUES (gen_random_uuid(), $1, $2, $3::date, $3::date + INTERVAL '23 hours', 'Mine Müdür')`, [k.A.accountId, k.A.branchId, oldDay]);

    k.fake.reset();
    const { ticket: refunded } = await cmd(k.M(), ticket, { type: 'REFUND', reason: 'Hatalı tahsilat', restock: false });
    expect(refunded).toMatchObject({ refundedTotal: 4_000, refundableTotal: 0, refundAttempts: [] });
    expect(refunded.refunds[0].payments).toEqual([
      expect.objectContaining({ amount: 2_000, status: 'SUCCESS' }),
      expect.objectContaining({ amount: 2_000, status: 'SUCCESS' }),
    ]);
    expect(k.fake.calls.filter(c => c.op === 'refund')).toHaveLength(2);
    const sale = await k.saleOf(`${ticket.id}:refund:1`);
    const dates = await k.db.query(`SELECT s.business_date::text AS sale_day, d.business_date::text AS drawer_day
      FROM sales s JOIN pos_drawer_sessions d ON d.branch_id = s.branch_id AND d.closed_at IS NULL
      WHERE s.id = $1`, [sale.id]);
    expect(dates.rows[0].sale_day).toBe(dates.rows[0].drawer_day);
    expect(dates.rows[0].sale_day).not.toBe(oldDay);
  });
});
