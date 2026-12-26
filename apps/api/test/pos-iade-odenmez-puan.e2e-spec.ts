/**
 * İadede kalemin parası satışta kalanıdır: Ödenmez, personel puanı ve sadakat
 * puanıyla karşılanan pay para olarak geri verilmez, iade fişine de girmez.
 * Harcanan puan üyeye döner. Tam iadeden sonra satış eksi iadeler toplamda,
 * üründe, KDV oranında ve ödeme yönteminde sıfırdır. Önizleme iadenin yapacağının aynısıdır.
 */
import { istDay, Pos5, pos5Setup } from './pos5-kit';

jest.setTimeout(480_000);

function random(seed: number) {
  let x = seed;
  return (n: number) => ((x = (x * 48271) % 2147483647), x % n);
}

describe('iadede Ödenmez, personel puanı ve sadakat payı', () => {
  let k: Pos5;
  let bardak: string;
  let depo: string;
  let latte: string;
  let peynir: string;
  let member: string;
  let partyId: string;
  const method: Record<'account' | 'loyalty' | 'staff', string> = { account: '', loyalty: '', staff: '' };
  const phone = '05321117766';
  const api = () => k.kit.api(k.A);
  const biz = () => ({ businessId: k.A.businessId });
  const cmd = (...a: Parameters<Pos5['kit']['cmd']>) => k.kit.cmd(...a);
  const level = async () => Number((await k.db.query(`SELECT quantity FROM stock_levels WHERE warehouse_id = $1 AND product_id = $2`, [depo, bardak])).rows[0].quantity);
  const lineOf = (t: any, item: string) => t.lines.find((l: any) => l.menuItemId === item);
  const pay = async (t: any, extra: Record<string, unknown> = {}) => (await cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id, ...extra })).ticket;
  const unpaid = (t: any, extra: Record<string, unknown>) => pay(t, { paymentMethodId: k.methods.unpaid.id, reason: 'İşletme hesabı', ...extra });
  const items = (t: any, picks: [string, number][]) => ({ mode: 'ITEMS', lines: picks.map(([id, quantity]) => ({ lineId: lineOf(t, id).id, quantity })) });
  const withMember = async (t: any) => (await cmd(k.M(), t, { type: 'SET_CUSTOMER', customer: phone })).ticket;
  const balance = async () => (await k.db.query(`SELECT balance FROM loyalty_members WHERE id = $1`, [member])).rows[0].balance as number;
  const debt = async () => (await k.M().get(`/pos/accounts/${partyId}`).expect(200)).body.account.balance as number;
  const policy = (extra: Record<string, unknown> = {}) =>
    api().put('/pos/ops/policy').send({ ...biz(), serviceChargeType: 'PERCENT', serviceChargeValue: 1000, serviceChargeAuto: false, serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false, accountsEnabled: true, ...extra }).expect(200);
  const preview = (t: any, lines?: { lineId: string; quantity: number }[]) => k.M().post(`/pos/tickets/${t.id}/refund-preview`).send(lines ? { lines } : {});

  const SALES = `(s.external_id = $1 OR s.external_id LIKE $1 || ':refund:%') AND s.status = 'COMPLETED'`;
  const SIGN = `CASE WHEN s.type = 'RETURN' THEN -1 ELSE 1 END`;
  const net = async (t: any) => (await k.db.query(`SELECT SUM(${SIGN} * s.total)::int AS total, SUM(${SIGN} * s.service_charge)::int AS service, SUM(${SIGN} * s.tax_total)::int AS tax FROM sales s WHERE ${SALES}`, [t.id])).rows[0];
  const byItem = async (t: any, field = 'i.name'): Promise<Record<string, number>> => Object.fromEntries((await k.db.query(
    `SELECT ${field} AS name, SUM(${SIGN} * i.total)::int AS total FROM sale_items i JOIN sales s ON s.id = i.sale_id WHERE ${SALES} GROUP BY 1`, [t.id])).rows.map((r) => [r.name, r.total]));
  const byMethod = async (t: any): Promise<Record<string, number>> => Object.fromEntries((await k.db.query(
    `SELECT p.method, SUM(${SIGN} * p.amount)::int AS total FROM sale_payments p JOIN sales s ON s.id = p.sale_id WHERE ${SALES} GROUP BY 1`, [t.id])).rows.map((r) => [r.method, r.total]));
  const zero = async (t: any) => {
    expect(await net(t)).toEqual({ total: 0, service: 0, tax: 0 });
    for (const totals of [await byItem(t), await byItem(t, 'i.tax_rate_bp::text'), await byMethod(t)]) expect(Object.entries(totals).filter(([, x]) => x)).toEqual([]);
  };
  const returned = async (t: any, seq: number) => (await k.db.query(
    `SELECT i.name, i.quantity::float8 AS q, i.total FROM sale_items i JOIN sales s ON s.id = i.sale_id WHERE s.external_id = $1 ORDER BY i.name`, [`${t.id}:refund:${seq}`])).rows;

  /** İade; önizleme aynı sonucu verir, fiş yalnız dönen parayı ve seçilen kalemleri taşır. */
  const refund = async (t: any, picks?: [string, number][], extra: Record<string, unknown> = {}) => {
    const lines = picks?.map(([id, quantity]) => ({ lineId: lineOf(t, id).id, quantity }));
    const quote = (await preview(t, lines).expect(200)).body;
    const next = (await cmd(k.M(), t, { type: 'REFUND', reason: 'Ürün hatalı', ...(lines ? { lines } : {}), ...extra })).ticket;
    const doc = next.refunds.at(-1);
    expect(quote).toEqual({
      version: t.version, kind: doc.kind, amount: doc.amount, service: doc.service,
      lines: doc.lines.map((l: any) => ({ service: 0, ...l })),
      payments: doc.payments.map((p: any) => ({ paymentId: p.paymentId, kind: p.kind, name: p.name, amount: p.amount })),
    });
    const money = doc.payments.filter((p: any) => p.kind !== 'LOYALTY').reduce((a: number, p: any) => a + p.amount, 0);
    const sale = await k.saleOf(`${t.id}:refund:${doc.seq}`);
    const rows = await returned(t, doc.seq);
    expect(sale.total).toBe(money);
    expect(rows.reduce((a, r) => a + r.total, 0) + sale.service_charge).toBe(money);
    expect((await k.db.query(`SELECT method FROM sale_payments WHERE sale_id = $1`, [sale.id])).rows.map((r) => r.method).sort()).toEqual(doc.payments.filter((p: any) => p.kind !== 'LOYALTY').map((p: any) => p.kind).sort());
    expect([...new Set(rows.map((r) => r.name))].sort()).toEqual([...new Set(doc.lines.map((l: any) => l.name))].sort());
    for (const x of [...Object.values(await byItem(next)), ...Object.values(await byMethod(next)), ...Object.values(await net(next))]) expect(x).toBeGreaterThanOrEqual(0);
    return next;
  };

  beforeAll(async () => {
    k = await pos5Setup('Puanlı İade', ['STOCK', 'LOYALTY', 'SALES', 'FINANCE']);
    const adet = (await api().get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'adet').id;
    depo = (await api().get('/stock/warehouses').expect(200)).body.items.find((w: any) => w.branchId === k.A.branchId && w.isSales).id;
    const cat = (await api().post('/stock/categories').send({ ...biz(), name: 'Ambalaj' }).expect(201)).body.id;
    bardak = (await api().post('/stock/products').send({ ...biz(), categoryId: cat, name: 'Tabak', unitId: adet, type: 'RAW' }).expect(201)).body.id;
    await api().post('/stock/entries').send({ warehouseId: depo, entryDate: istDay(1), lines: [{ productId: bardak, quantity: 1000, unitId: adet, unitPrice: 100 }] }).expect(201);
    const menu = (await api().get('/pos/menu').query(biz()).expect(200)).body;
    await api().post('/stock/recipes').send({ ...biz(), kind: 'MENU', productKey: menu.items.find((i: any) => i.id === k.items.tatli).productKey, name: 'Tatlı', lines: [{ productId: bardak, quantity: 1, unitId: adet }] }).expect(201);
    await api().put('/stock/sale-deduction/settings').send({ ...biz(), saleDeduction: true, allowNegative: true, restockReturns: true }).expect(200);
    const item = async (name: string, price: number, taxRateBp: number) => (await api().post('/pos/menu/items').send({ ...biz(), name, price, taxRateBp }).expect(201)).body.id as string;
    latte = await item('Latte', 8_333, 2000);
    peynir = await item('Peynir (kg)', 47_917, 100);
    await policy();
    const add = async (kind: string, name: string) => (await api().post('/pos/payment-methods').send({ ...biz(), kind, name }).expect(201)).body.id as string;
    method.account = await add('ACCOUNT', 'Cari');
    method.loyalty = await add('LOYALTY', 'Sadakat');
    method.staff = await add('STAFF_POINTS', 'Personel puanı');
    await api().put(`/pos-admin/staff-points/items/${latte}`).send({ staffAllowed: true, staffPoints: 1 }).expect(200);
    await api().put(`/pos-admin/staff-points/wallets/${k.cashier.membershipId}`).send({ ...biz(), dailyPoints: 0 }).expect(200);
    await api().post(`/pos-admin/staff-points/wallets/${k.cashier.membershipId}/grant`).send({ ...biz(), points: 1_000, note: 'Aylık' }).expect(200);
    await api().put('/loyalty/program').send({ ...biz(), type: 'POINTS', active: true, name: 'Puan', earnRateBp: 1000, minSpend: 0 }).expect(200);
    member = (await api().post('/loyalty/members').send({ ...biz(), name: 'Ayşe Üye', phone, consent: true }).expect(201)).body.id;
    await api().post(`/loyalty/members/${member}/adjust`).send({ points: 1_000_000, note: 'açılış' }).expect(201);
    partyId = (await k.M().post('/pos/accounts').send({ name: 'Komşu Ofis', phone: '05320001133' }).expect(200)).body.id;
    await api().patch(`/finance/parties/${partyId}`).send({ allowNegative: true, creditLimit: 100_000_000 }).expect(200);
  });
  afterAll(async () => k?.close());

  it('Ödenmez yazılan tatlı için para dönmez; tam iadede stoğu döner ve her toplam sıfırlanır', async () => {
    const stock = await level();
    let t = await k.ticketWith(k.M(), [[k.items.kebap, 1], [k.items.tatli, 1]]);
    t = await pay(await unpaid(t, items(t, [[k.items.tatli, 1]])));
    expect(lineOf(t, k.items.tatli).refundable).toEqual({ quantity: 1, amount: 0, service: 0 });
    const only = [{ lineId: lineOf(t, k.items.tatli).id, quantity: 1 }];
    expect((await preview(t, only).expect(400)).body.code).toBe('POS_REFUND_INVALID');
    expect((await cmd(k.M(), t, { type: 'REFUND', reason: 'Ürün hatalı', lines: only }, 400)).code).toBe('POS_REFUND_INVALID');
    t = await refund(t);
    expect(t.refundedTotal).toBe(30_000);
    expect(await returned(t, 1)).toEqual([{ name: 'Kebap', q: 1, total: 30_000 }, { name: 'Tatlı', q: 1, total: 0 }]);
    await zero(t);
    expect(await level()).toBe(stock);
  });

  it('Ödenmez kalem, parası alınanla birlikte seçilince 0 tutarla döner', async () => {
    const stock = await level();
    let t = await k.ticketWith(k.M(), [[k.items.kebap, 2], [k.items.tatli, 1]]);
    t = await pay(await unpaid(t, items(t, [[k.items.tatli, 1]])));
    t = await refund(t, [[k.items.kebap, 1], [k.items.tatli, 1]]);
    expect(t.refunds[0]).toMatchObject({ amount: 30_000, lines: [{ name: 'Kebap', amount: 30_000 }, { name: 'Tatlı', amount: 0 }] });
    expect(await level()).toBe(stock);
    await zero(await refund(t));
  });

  it('120 puan + 180 nakit: tam iadede iade fişi 180, puan üyeye döner', async () => {
    const before = await balance();
    let t = await withMember(await k.ticketWith(k.M(), [[k.items.kebap, 1]]));
    t = await pay(await pay(t, { paymentMethodId: method.loyalty, mode: 'AMOUNT', amount: 12_000 }));
    expect((await net(t)).total).toBe(18_000);
    t = await refund(t);
    expect(await returned(t, 1)).toEqual([{ name: 'Kebap', q: 1, total: 18_000 }]);
    await zero(t);
    expect(await balance()).toBe(before);
  });

  it.each([['önce puan', true], ['önce nakit', false]])('puanlı adisyonda kısmi iade (%s): kalemin satışta kalan parası ve puan payı döner', async (_n, first) => {
    const before = await balance();
    let t = await withMember(await k.ticketWith(k.M(), [[k.items.kebap, 1], [k.items.tatli, 1]]));
    const loyalty = { paymentMethodId: method.loyalty, mode: 'AMOUNT', amount: 12_000 };
    t = first ? await pay(await pay(t, loyalty)) : await pay(await pay(t, { mode: 'AMOUNT', amount: 28_000 }), loyalty);
    expect(await byItem(t)).toEqual({ Kebap: 21_000, 'Tatlı': 7_000 });
    t = await refund(t, [[k.items.tatli, 1]]);
    expect(t.refunds[0].amount).toBe(10_000);
    expect(Object.fromEntries(t.refunds[0].payments.map((p: any) => [p.kind, p.amount]))).toEqual({ CASH: 7_000, LOYALTY: 3_000 });
    expect(await byItem(t)).toEqual({ Kebap: 21_000, 'Tatlı': 0 });
    t = await refund(t, [[k.items.kebap, 1]]);
    await zero(t);
    expect(await balance()).toBe(before);
  });

  it('Ödenmezden sonra kalem çıkarılınca satıştaki kesinti neyse iade de odur', async () => {
    let t = await k.ticketWith(k.M(), [[k.items.kebap, 1], [k.items.tatli, 1], [latte, 1]]);
    t = await unpaid(t, { mode: 'AMOUNT', amount: 20_000 });
    t = (await cmd(k.M(), t, { type: 'VOID_LINE', lineId: lineOf(t, k.items.tatli).id, reason: 'Yanlış giriş' })).ticket;
    t = await pay((await k.M().get(`/pos/tickets/${t.id}`).expect(200)).body);
    const sold = await byItem(t);
    expect(lineOf(t, k.items.kebap).refundable.amount).toBe(sold.Kebap);
    expect(lineOf(t, latte).refundable.amount).toBe(sold.Latte);
    t = await refund(t, [[latte, 1]]);
    expect(t.refundedTotal).toBe(sold.Latte);
    await zero(await refund(t, [[k.items.kebap, 1]]));
  });

  it('eski sürümde kalemin netini aşan Ödenmez payı: iade satıştaki tutar kadardır', async () => {
    let t = await k.ticketWith(k.M(), [[k.items.kebap, 1], [k.items.tatli, 1], [k.items.cay, 1]]);
    t = await unpaid(t, { mode: 'AMOUNT', amount: 41_000 });
    const old = [['Kebap', 30_571], ['Tatlı', 10_191], ['Çay', 238]].map(([name, amount]) => ({ lineId: t.lines.find((l: any) => l.name === name).id, name, amount }));
    await k.db.query(`UPDATE pos_ticket_payments SET allocation = $2 WHERE ticket_id = $1`, [t.id, JSON.stringify(old)]);
    t = await pay(t);
    expect(await byItem(t)).toEqual({ Kebap: 0, 'Tatlı': 0, 'Çay': 1_000 });
    expect(lineOf(t, k.items.cay).refundable.amount).toBe(1_000);
    await zero(await refund(t, [[k.items.cay, 1]]));
  });

  it('kart iadesi cihazda reddedilir, sonra onaylanır: puan ve para bir kez döner', async () => {
    const before = await balance();
    let t = await withMember(await k.ticketWith(k.M(), [[k.items.kebap, 1], [k.items.tatli, 2]]));
    t = await unpaid(t, items(t, [[k.items.tatli, 1]]));
    t = await pay(t, { paymentMethodId: method.loyalty, mode: 'AMOUNT', amount: 9_999 });
    t = await pay(t, { paymentMethodId: k.methods.card.id });
    expect(t.status).toBe('PAID');
    const held = await balance();
    k.fake.reset();
    k.fake.queue('DECLINED');
    const failed = (await cmd(k.M(), t, { type: 'REFUND', reason: 'Ürün hatalı', lines: [{ lineId: lineOf(t, k.items.kebap).id, quantity: 1 }] }, 409)).ticket;
    expect(failed).toMatchObject({ refundedTotal: 0, refundableTotal: t.refundableTotal, refundAttempts: [{ status: 'FAILED' }] });
    expect(await balance()).toBe(held);
    expect(lineOf(failed, k.items.kebap).refundable).toEqual(lineOf(t, k.items.kebap).refundable);
    t = await refund(failed, [[k.items.kebap, 1]]);
    t = await refund(t);
    await zero(t);
    expect(await balance()).toBe(before);
    k.fake.reset();
  });

  it('önceki günün puanlı ve bahşişli adisyonu: iade bugüne yazılır, bahşiş geri verilmez', async () => {
    const before = await balance();
    let t = await withMember(await k.ticketWith(k.M(), [[k.items.kebap, 1], [latte, 2]]));
    t = await unpaid(t, items(t, [[latte, 1]]));
    t = await pay(t, { paymentMethodId: method.loyalty, mode: 'AMOUNT', amount: 5_001 });
    t = await pay(t, { tip: 1_500 });
    await k.db.query(`UPDATE pos_tickets SET business_date = $2::date, opened_at = opened_at - INTERVAL '2 days', closed_at = closed_at - INTERVAL '2 days' WHERE id = $1`, [t.id, istDay(2)]);
    await k.db.query(`UPDATE sales SET business_date = $2::date, sold_at = sold_at - INTERVAL '2 days' WHERE external_id = $1`, [t.id, istDay(2)]);
    t = await refund(t, [[latte, 1]]);
    t = await refund(t);
    expect(t.refundedTotal).toBe(30_000 + 8_333);
    const days = (await k.db.query(`SELECT DISTINCT s.type, s.business_date::text AS day FROM sales s WHERE ${SALES} ORDER BY 1`, [t.id])).rows;
    expect(days).toHaveLength(2);
    expect(days.find((d) => d.type === 'SALE').day).toBe(istDay(2));
    expect(days.find((d) => d.type === 'RETURN').day).not.toBe(istDay(2));
    await zero(t);
    expect(await balance()).toBe(before);
  });

  it('eski iade: Ödenmez kaleme para verilmişse kalan iade yalnız kalan tahsilattır', async () => {
    let t = await k.ticketWith(k.M(), [[k.items.kebap, 1], [k.items.tatli, 1]]);
    t = await pay(await unpaid(t, items(t, [[k.items.tatli, 1]])));
    t = await refund(t, [[k.items.kebap, 1]]);
    // Eski kuralın yazdığı durum: tatlı için 100,00 nakit verilmiş, kebap durur.
    const tatli = lineOf(t, k.items.tatli);
    const rf = t.refunds[0];
    await k.db.query(`SET session_replication_role = replica`);
    await k.db.query(`UPDATE pos_refunds SET amount = 10000, lines = $2, payments = jsonb_set(payments, '{0,amount}', '10000') WHERE id = $1`, [rf.id, JSON.stringify([{ lineId: tatli.id, name: 'Tatlı', quantity: 1, amount: 10_000, productKey: 'x', taxRateBp: 1000 }])]);
    await k.db.query(`UPDATE pos_ticket_payments SET refunded_amount = 10000 WHERE ticket_id = $1 AND kind = 'CASH'`, [t.id]);
    await k.db.query(`UPDATE pos_ticket_lines SET refunded_quantity = CASE WHEN id = $2 THEN 1 ELSE 0 END WHERE ticket_id = $1`, [t.id, tatli.id]);
    await k.db.query(`UPDATE pos_tickets SET refunded_total = 10000 WHERE id = $1`, [t.id]);
    await k.db.query(`UPDATE sales SET total = 10000 WHERE external_id = $1`, [`${t.id}:refund:1`]);
    await k.db.query(`SET session_replication_role = DEFAULT`);
    t = (await k.M().get(`/pos/tickets/${t.id}`).expect(200)).body;
    expect(t.refundableTotal).toBe(20_000);
    const quote = (await preview(t).expect(200)).body;
    expect(quote).toMatchObject({ amount: 20_000, lines: [{ name: 'Kebap', amount: 20_000 }] });
    t = (await cmd(k.M(), t, { type: 'REFUND', reason: 'Ürün hatalı' })).ticket;
    expect(t).toMatchObject({ refundedTotal: 30_000, refundableTotal: 0 });
    expect((await net(t)).total).toBe(0);
  });

  it('rastgele adisyonlar: Ödenmez, personel puanı, puan, cari, nakit, kart; indirim, ikram, servis, tartılı; parça parça iade', async () => {
    const r = random(20261223);
    const seen: Record<string, number> = {};
    for (let n = 0; n < 40; n++) {
      const [stock, points, owed] = [await level(), await balance(), await debt()];
      const all: [string, number][] = [[k.items.kebap, 1 + r(3)], [k.items.tatli, 1 + r(3)], [latte, 1 + r(4)], [peynir, (1 + r(2_000)) / 1000], [k.items.cay, 1 + r(5)]];
      const list = all.filter(() => r(3)).concat([all[r(2)]]).filter((x, i, a) => a.findIndex((y) => y[0] === x[0]) === i);
      const loyal = r(2) === 0;
      let t = await k.ticketWith(k.M(), list, false);
      if (loyal) t = await withMember(t);
      else if (r(2)) t = (await cmd(k.M(), t, { type: 'DISCOUNT', discountType: 'PERCENT', discountValue: 1 + r(3_000), reason: 'Sadık müşteri' })).ticket;
      if (r(2)) t = (await cmd(k.M(), t, { type: 'SERVICE_CHARGE', serviceCharge: 'APPLY' })).ticket;
      if (list.length > 2 && r(3) === 0) t = (await cmd(k.M(), t, { type: 'TREAT', lineId: lineOf(t, list[0][0]).id, reason: 'İşletme ikramı' })).ticket;
      const part = () => Math.max(1, Math.floor((t.remaining * (1 + r(60))) / 100));
      const some = () => list.map(([id]) => lineOf(t, id)).filter((l) => l.unpaidNet > 0 && l.unpaidNet <= t.remaining && l.quantity > l.paidQuantity);
      for (let i = 1 + r(4); i > 0 && t.remaining > 100; i--) {
        const kind = ['cash', 'unpaid', 'unpaid-item', 'staff', loyal ? 'loyalty' : 'account', loyal ? 'loyalty' : 'card'][r(6)];
        if (kind === 'cash') t = await pay(t, { mode: 'AMOUNT', amount: part(), tip: r(2) * 500 });
        else if (kind === 'card') t = await pay(t, { mode: 'AMOUNT', amount: part(), paymentMethodId: k.methods.card.id });
        else if (kind === 'account') t = await pay(t, { mode: 'AMOUNT', amount: part(), paymentMethodId: method.account, partyId });
        else if (kind === 'loyalty') t = await pay(t, { mode: 'AMOUNT', amount: part(), paymentMethodId: method.loyalty });
        else if (kind === 'unpaid') t = await unpaid(t, { mode: 'AMOUNT', amount: part() });
        else if (kind === 'unpaid-item') {
          const l = some()[0];
          if (!l) continue;
          t = await unpaid(t, { mode: 'ITEMS', lines: [{ lineId: l.id, quantity: l.quantity - l.paidQuantity >= 1 ? 1 : l.quantity - l.paidQuantity }] });
        } else {
          const l = some().find((x: any) => x.menuItemId === latte);
          if (!l) continue;
          t = await pay(t, { paymentMethodId: method.staff, mode: 'ITEMS', lines: [{ lineId: l.id, quantity: 1 }], staffMembershipId: k.cashier.membershipId, staffPin: '1357' });
        }
        seen[kind] = (seen[kind] ?? 0) + 1;
      }
      if (t.status !== 'PAID') t = await pay(t, r(2) ? { paymentMethodId: k.methods.card.id } : {});
      expect(t.status).toBe('PAID');
      const back = t.payments.filter((p: any) => !['UNPAID', 'STAFF_POINTS'].includes(p.kind)).reduce((a: number, p: any) => a + p.amount, 0);
      expect(t.refundableTotal).toBe(back);
      if (!back) continue;
      for (let i = r(6); i > 0 && t.refundableTotal > 0; i--) {
        const l = t.lines[r(t.lines.length)];
        const open = Math.round((l.quantity - l.refundedQuantity) * 1000) / 1000;
        if (!open || !l.refundable.amount) continue;
        const q = open <= 1 ? (r(2) ? open : Math.max(0.001, Math.round(open * 500) / 1000)) : 1 + r(Math.floor(open));
        const body = [{ lineId: l.id, quantity: q }];
        if ((await preview(t, body)).status === 400) continue;
        t = await refund(t, [[l.menuItemId, q]]);
        seen.partial = (seen.partial ?? 0) + 1;
      }
      if (t.refundableTotal > 0) t = await refund(t);
      expect(t.refundedTotal).toBe(back);
      await zero(t);
      expect([await balance(), await debt()]).toEqual([points, owed]);
      if (t.lines.every((l: any) => l.refundedQuantity === l.quantity)) expect(await level()).toBeCloseTo(stock, 3);
    }
    for (const kind of ['cash', 'card', 'unpaid', 'unpaid-item', 'staff', 'loyalty', 'account', 'partial']) expect(seen[kind] ?? 0).toBeGreaterThan(2);
  });
});
