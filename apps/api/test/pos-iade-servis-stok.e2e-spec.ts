/**
 * Provada bulunan iade hataları: kasada seçilen "stoğa geri al" işletme
 * ayarına takılmaz ve rapor gerçekten olanı yazar; kısmi iade kalemin servis
 * payını da verir, hangi sırayla iade edilirse edilsin toplam kuruşu kuruşuna
 * ödenene eşittir; iade fişinde servis ücreti kaleme binmez; cari, sadakat ve
 * Ödenmez ile ödenen adisyonda iade sonrası bakiye ve ciro sıfırlanır.
 */
import { istDay, Pos5, pos5Setup } from './pos5-kit';

jest.setTimeout(240_000);

describe('iadede servis payı, stok ve bakiye', () => {
  let k: Pos5;
  let bardak: string;
  let depo: string;
  let latte: string;
  let san: string;
  let accountMethod: string;
  let loyaltyMethod: string;
  let member: string;
  const phone = '05321119988';
  const api = () => k.kit.api(k.A);
  const biz = () => ({ businessId: k.A.businessId });
  const cmd = (...a: Parameters<Pos5['kit']['cmd']>) => k.kit.cmd(...a);
  const level = async () => Number((await k.db.query(`SELECT quantity FROM stock_levels WHERE warehouse_id = $1 AND product_id = $2`, [depo, bardak])).rows[0].quantity);
  const deduction = (restockReturns: boolean) => api().put('/stock/sale-deduction/settings').send({ ...biz(), saleDeduction: true, allowNegative: true, restockReturns }).expect(200);
  const lineOf = (t: any, item: string) => t.lines.find((l: any) => l.menuItemId === item);
  const pay = async (t: any, extra: Record<string, unknown> = {}) => (await cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id, ...extra })).ticket;
  const refund = async (t: any, lines?: [string, number][], extra: Record<string, unknown> = {}) =>
    (await cmd(k.M(), t, { type: 'REFUND', reason: 'Ürün hatalı', ...(lines ? { lines: lines.map(([id, quantity]) => ({ lineId: lineOf(t, id).id, quantity })) } : {}), ...extra })).ticket;
  /** %10 servis ücretli açık adisyon. */
  const served = async (items: [string, number][]) => {
    const t = await k.ticketWith(k.M(), items, false);
    return (await cmd(k.M(), t, { type: 'SERVICE_CHARGE', serviceCharge: 'APPLY' })).ticket;
  };
  const SALES = `(s.external_id = $1 OR s.external_id LIKE $1 || ':refund:%') AND s.status = 'COMPLETED'`;
  const SIGN = `CASE WHEN s.type = 'RETURN' THEN -1 ELSE 1 END`;
  /** Satış ve iade fişlerinden adisyonda kalan. */
  const net = async (t: any) => (await k.db.query(`SELECT SUM(${SIGN} * s.total)::int AS total, SUM(${SIGN} * s.service_charge)::int AS service, SUM(${SIGN} * s.tax_total)::int AS tax FROM sales s WHERE ${SALES}`, [t.id])).rows[0];
  const products = async (t: any): Promise<Record<string, number>> => Object.fromEntries((await k.db.query(
    `SELECT i.name, SUM(${SIGN} * i.total)::int AS total FROM sale_items i JOIN sales s ON s.id = i.sale_id WHERE ${SALES} GROUP BY i.name`, [t.id])).rows.map((r) => [r.name, r.total]));
  /** Her fişte kalemler + servis = toplam ve ödemeler = toplam. */
  const consistent = async (t: any) => {
    const rows = (await k.db.query(`SELECT s.external_id, s.total, s.service_charge::int + (SELECT COALESCE(SUM(i.total), 0)::int FROM sale_items i WHERE i.sale_id = s.id) AS lines,
      (SELECT COALESCE(SUM(p.amount), 0)::int FROM sale_payments p WHERE p.sale_id = s.id) AS paid FROM sales s WHERE ${SALES}`, [t.id])).rows;
    for (const r of rows) expect(r).toMatchObject({ lines: r.total, paid: r.total });
  };
  const report = async () => (await api().get('/pos-admin/reports/refunds').query(biz()).expect(200)).body.rows as any[];
  const balance = async () => (await k.db.query(`SELECT balance FROM loyalty_members WHERE id = $1`, [member])).rows[0].balance as number;

  beforeAll(async () => {
    k = await pos5Setup('İade Provası', ['STOCK', 'LOYALTY', 'FINANCE', 'SALES']);
    const units = (await api().get('/stock/units').expect(200)).body.items;
    const adet = units.find((u: any) => u.abbreviation === 'adet').id;
    depo = (await api().get('/stock/warehouses').expect(200)).body.items.find((w: any) => w.branchId === k.A.branchId && w.isSales).id;
    const cat = (await api().post('/stock/categories').send({ ...biz(), name: 'Ambalaj' }).expect(201)).body.id;
    bardak = (await api().post('/stock/products').send({ ...biz(), categoryId: cat, name: 'Çay bardağı', unitId: adet, type: 'RAW' }).expect(201)).body.id;
    await api().post('/stock/entries').send({ warehouseId: depo, entryDate: istDay(1), lines: [{ productId: bardak, quantity: 100, unitId: adet, unitPrice: 100 }] }).expect(201);
    const menu = (await api().get('/pos/menu').query(biz()).expect(200)).body;
    await api().post('/stock/recipes').send({ ...biz(), kind: 'MENU', productKey: menu.items.find((i: any) => i.id === k.items.cay).productKey, name: 'Çay', lines: [{ productId: bardak, quantity: 1, unitId: adet }] }).expect(201);
    const item = async (name: string, price: number, taxRateBp: number) => (await api().post('/pos/menu/items').send({ ...biz(), name, price, taxRateBp }).expect(201)).body.id as string;
    latte = await item('Buzlu Latte', 21_000, 1000);
    san = await item('San Sebastian', 8_333, 2000);
    await api().put('/pos/ops/policy').send({ ...biz(), serviceChargeType: 'PERCENT', serviceChargeValue: 1000, serviceChargeAuto: false, serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false, accountsEnabled: true }).expect(200);
    const method = async (kind: string, name: string) => (await api().post('/pos/payment-methods').send({ ...biz(), kind, name }).expect(201)).body.id as string;
    accountMethod = await method('ACCOUNT', 'Cari');
    loyaltyMethod = await method('LOYALTY', 'Sadakat');
    await api().put('/loyalty/program').send({ ...biz(), type: 'POINTS', active: true, name: 'Puan', earnRateBp: 1000, minSpend: 0 }).expect(200);
    member = (await api().post('/loyalty/members').send({ ...biz(), name: 'Ayşe Üye', phone, consent: true }).expect(201)).body.id;
    await api().post(`/loyalty/members/${member}/adjust`).send({ points: 100_000, note: 'açılış' }).expect(201);
  });
  afterAll(async () => k?.close());

  describe('stoğa geri alma', () => {
    it('ayar kapalıyken de kasadaki seçim geçerlidir; rapor ve CSV olanı yazar', async () => {
      await deduction(false);
      const before = await level();
      let t = await pay(await k.ticketWith(k.M(), [[k.items.cay, 3]]));
      expect(await level()).toBe(before - 3);
      t = await refund(t, [[k.items.cay, 1]], { restock: true });
      expect(await level()).toBe(before - 2);
      t = await refund(t, [[k.items.cay, 1]], { restock: false });
      expect(await level()).toBe(before - 2);
      const rows = (await report()).filter((r) => r.ticketId === t.id);
      expect(rows.map((r) => [r.seq, r.restock])).toEqual([[2, false], [1, true]]);
      // Ürün maliyeti de seçimi izler: 3 satıldı, 1 döndü; bardak 1 lira.
      const cost = (await api().get('/sales-reports/sell-counts').query({ from: istDay(1), to: istDay(0), ...biz(), cost: 'yes' }).expect(200)).body;
      expect(cost.rows.find((r: any) => r.label === 'Çay').cost).toBe(200);
    });

    it('ayar açıkken "stoğa alma" seçimi de geçerlidir', async () => {
      await deduction(true);
      const before = await level();
      const t = await refund(await pay(await k.ticketWith(k.M(), [[k.items.cay, 2]])), undefined, { restock: false });
      expect(await level()).toBe(before - 2);
      expect((await report()).find((r) => r.ticketId === t.id).restock).toBe(false);
      await deduction(false);
    });

    it('eski kayıt: seçim işaretli ama stok dönmemişse rapor "hayır" der; reçetesiz ürün de dönmüş sayılmaz', async () => {
      const t = await refund(await pay(await k.ticketWith(k.M(), [[k.items.cay, 1]])));
      const sale = (await k.saleOf(`${t.id}:refund:1`)).id;
      // Eski kuralın yazdığı durum: belge "stoğa" der, fiş atlanmıştır.
      await k.db.query(`UPDATE stock_movements SET source_id = gen_random_uuid() WHERE source_id = $1`, [sale]);
      await k.db.query(`UPDATE stock_sale_syncs SET status = 'SKIPPED' WHERE sale_id = $1`, [sale]);
      const none = await refund(await pay(await k.ticketWith(k.M(), [[k.items.kebap, 1]])));
      const rows = await report();
      expect(rows.find((r) => r.ticketId === t.id)).toMatchObject({ restock: false, restockRequested: true });
      expect(rows.find((r) => r.ticketId === none.id)).toMatchObject({ restock: false, restockRequested: true });
      const csv = (await api().get('/pos-admin/reports/refunds').query({ ...biz(), format: 'csv' }).expect(200)).text;
      const line = csv.split('\n').find((l: string) => l.includes(`;${t.number};`))!;
      expect(line.trim().endsWith('Hayır')).toBe(true);
    });

    it('kasa dışından gelen iade işletme ayarını izler', async () => {
      const t = await refund(await pay(await k.ticketWith(k.M(), [[k.items.cay, 1]])));
      const sale = (await k.saleOf(`${t.id}:refund:1`)).id;
      const now = await level();
      // Aynı fiş başka kaynaktan gelseydi: kaynağı değiştirilip yeniden hesaplanır.
      const pos = (await k.db.query(`SELECT source_id FROM sales WHERE id = $1`, [sale])).rows[0].source_id;
      const kind = (await k.db.query(`SELECT kind FROM sales_sources WHERE id = $1`, [pos])).rows[0].kind;
      expect(kind).toBe('POS');
      const other = (await k.db.query(`INSERT INTO sales_sources SELECT (jsonb_populate_record(s, jsonb_build_object('id', gen_random_uuid(), 'kind', 'FILE', 'name', 'Dosya'))).* FROM sales_sources s WHERE s.id = $1 RETURNING id`, [pos])).rows[0].id;
      await k.db.query(`UPDATE sales SET source_id = $2 WHERE id = $1`, [sale, other]);
      const again = () => api().post('/stock/sale-deduction/backfill').send({ ...biz(), from: istDay(1), to: istDay(0), recompute: true });
      const r = await again();
      expect([200, 201]).toContain(r.status);
      const movedOf = async () => Number((await k.db.query(`SELECT COALESCE(SUM(quantity), 0) AS q FROM stock_movements WHERE source_id = $1`, [sale])).rows[0].q);
      expect(await movedOf()).toBe(0);
      expect(await level()).toBeLessThan(now + 1);
    });
  });

  describe('servis payı', () => {
    it('masada tek ürün: 231,00 ödenen kalem iadesinde 231,00 geri verilir', async () => {
      let t = await pay(await served([[latte, 1], [san, 1]]));
      expect(t.total).toBe(32_266);
      t = await refund(t, [[latte, 1]]);
      expect(t.refunds[0]).toMatchObject({ kind: 'PARTIAL', amount: 23_100, service: 2_100, lines: [{ name: 'Buzlu Latte', amount: 21_000, service: 2_100 }] });
      expect(await products(t)).toEqual({ 'Buzlu Latte': 0, 'San Sebastian': 8_333 });
      expect(await net(t)).toMatchObject({ total: 9_166, service: 833 });
      await consistent(t);
    });

    const orders: [string, number][][] = [
      [['latte', 1], ['san', 1], ['cay', 2], ['latte', 2], ['san', 2], ['cay', 5]],
      [['cay', 3], ['san', 2], ['latte', 1], ['cay', 4], ['latte', 1], ['san', 1], ['latte', 1]],
      [['san', 3], ['latte', 3], ['cay', 1], ['cay', 1], ['cay', 1], ['cay', 4]],
    ];
    it.each(orders.map((o, i) => [i + 1, o] as const))('parça parça iade (%i. sıra): toplam ödenene, ürün, servis ve KDV sıfıra iner', async (_n, order) => {
      const id = () => ({ latte, san, cay: k.items.cay }) as Record<string, string>;
      let t = await served([[latte, 3], [san, 3], [k.items.cay, 7]]);
      // Kalem ve adisyon indirimi, bahşişli ve karışık ödeme.
      t = (await cmd(k.M(), t, { type: 'DISCOUNT', discountType: 'PERCENT', discountValue: 777, reason: 'Sadık müşteri' })).ticket;
      t = await pay(t, { mode: 'AMOUNT', amount: 20_001 });
      t = await pay(t, { paymentMethodId: k.methods.card.id, tip: 500 });
      const total = t.total;
      let sum = 0;
      for (const [name, q] of order) {
        const quote = (await k.M().post(`/pos/tickets/${t.id}/refund-preview`).send({ lines: [{ lineId: lineOf(t, id()[name]).id, quantity: q }] }).expect(200)).body;
        t = await refund(t, [[id()[name], q]]);
        const last = t.refunds.at(-1);
        expect(last.amount).toBe(last.lines[0].amount + (last.lines[0].service ?? 0));
        expect(quote).toMatchObject({ amount: last.amount, service: last.service, payments: last.payments.map((p: any) => ({ paymentId: p.paymentId, amount: p.amount })) });
        sum += last.amount;
        await consistent(t);
      }
      expect(sum).toBe(total);
      expect(t).toMatchObject({ refundedTotal: total, refundableTotal: 0 });
      expect(await net(t)).toEqual({ total: 0, service: 0, tax: 0 });
      expect(Object.values(await products(t)).every((x) => x === 0)).toBe(true);
    });

    it('tam iade: servis ücreti ürünlere binmez', async () => {
      const t = await refund(await pay(await served([[latte, 1], [k.items.cay, 4]])));
      expect(t.refunds[0]).toMatchObject({ amount: 31_900, service: 2_900 });
      expect(await products(t)).toEqual({ 'Buzlu Latte': 0, 'Çay': 0 });
      expect(await net(t)).toEqual({ total: 0, service: 0, tax: 0 });
      const x = (await k.M().get('/pos/reports/x?scope=branch').expect(200)).body;
      expect(x.products.reconcile.difference).toBe(0);
      const kept = (await k.db.query(`SELECT SUM(${SIGN} * s.service_charge)::int AS n FROM sales s WHERE s.branch_id = $1 AND s.status = 'COMPLETED'`, [k.A.branchId])).rows[0].n;
      const ledger = (await api().get('/sales-reports/ledger').query({ from: istDay(1), to: istDay(0), ...biz() }).expect(200)).body;
      expect(ledger.totals.service).toBe(kept);
      expect(x.products.reconcile.service).toBe(kept);
    });

    it('ikram kalemi servis payı almaz; ikramın iadesi para vermez', async () => {
      let t = await served([[latte, 1], [san, 1]]);
      t = (await cmd(k.M(), t, { type: 'TREAT', lineId: lineOf(t, san).id, reason: 'İşletme ikramı' })).ticket;
      t = await pay(t);
      expect(t.total).toBe(23_100);
      expect((await cmd(k.M(), t, { type: 'REFUND', reason: 'Ürün hatalı', lines: [{ lineId: lineOf(t, san).id, quantity: 1 }] }, 400)).code).toBe('POS_REFUND_INVALID');
      t = await refund(t, [[latte, 1]]);
      expect(t.refundedTotal).toBe(23_100);
    });

    it('eski kuralla servissiz yapılmış kısmi iadenin açığı son iadede kapanır; ödenenden fazlası çıkmaz', async () => {
      let t = await pay(await served([[latte, 2], [san, 1]]));
      const total = t.total;
      t = await refund(t, [[latte, 1]]);
      // Eski kayıt biçimi: servis yok, tutar yalnız ürün.
      const rf = t.refunds[0];
      await k.db.query(`SET session_replication_role = replica`);
      await k.db.query(`UPDATE pos_refunds SET amount = 21000, lines = jsonb_set(lines, '{0}', (lines->0) - 'service'), payments = jsonb_set(payments, '{0,amount}', '21000') WHERE id = $1`, [rf.id]);
      await k.db.query(`UPDATE pos_ticket_payments SET refunded_amount = 21000 WHERE ticket_id = $1`, [t.id]);
      await k.db.query(`UPDATE pos_tickets SET refunded_total = 21000 WHERE id = $1`, [t.id]);
      await k.db.query(`UPDATE sales SET total = 21000, service_charge = 0 WHERE external_id = $1`, [`${t.id}:refund:1`]);
      await k.db.query(`SET session_replication_role = DEFAULT`);
      t = await refund({ ...t, refundedTotal: 21_000 }, [[latte, 1]]);
      expect(t.refunds[1]).toMatchObject({ amount: 23_100, service: 2_100 });
      t = await refund(t, [[san, 1]]);
      expect(t.refunds[2].amount).toBe(total - 21_000 - 23_100);
      expect(t).toMatchObject({ refundedTotal: total, refundableTotal: 0 });
      expect(await products(t)).toEqual({ 'Buzlu Latte': 0, 'San Sebastian': 0 });
      expect(await net(t)).toMatchObject({ total: 0, service: 0 });
    });

    it('eski kuralla bütün kalemleri servissiz iade edilmiş adisyonda kalan servis tam iadeyle verilir; stok oynamaz', async () => {
      let t = await pay(await served([[k.items.cay, 1], [san, 1]]));
      const total = t.total;
      t = await refund(t, [[k.items.cay, 1]]);
      t = await refund(t, [[san, 1]]);
      await k.db.query(`SET session_replication_role = replica`);
      await k.db.query(`UPDATE sales s SET total = i.total, service_charge = 0, tax_total = 0 FROM pos_refunds r, sale_items i WHERE r.ticket_id = $1 AND s.id = r.sale_id AND i.sale_id = s.id`, [t.id]);
      await k.db.query(`UPDATE sale_payments p SET amount = s.total FROM sales s, pos_refunds r WHERE r.ticket_id = $1 AND s.id = r.sale_id AND p.sale_id = s.id`, [t.id]);
      await k.db.query(`UPDATE pos_refunds SET amount = (lines->0->>'amount')::int, lines = jsonb_set(lines, '{0}', (lines->0) - 'service'), payments = jsonb_set(payments, '{0,amount}', lines->0->'amount') WHERE ticket_id = $1`, [t.id]);
      await k.db.query(`UPDATE pos_ticket_payments SET refunded_amount = 10333 WHERE ticket_id = $1`, [t.id]);
      await k.db.query(`UPDATE pos_tickets SET refunded_total = 10333 WHERE id = $1`, [t.id]);
      await k.db.query(`SET session_replication_role = DEFAULT`);
      t = (await k.M().get(`/pos/tickets/${t.id}`).expect(200)).body;
      const service = total - 10_333;
      expect(t).toMatchObject({ refundableTotal: service, refundableService: service });
      const stock = await level();
      expect((await k.M().post(`/pos/tickets/${t.id}/refund-preview`).send({}).expect(200)).body).toMatchObject({ kind: 'FULL', amount: service, service });
      t = await refund(t);
      expect(t).toMatchObject({ refundedTotal: total, refundableTotal: 0 });
      expect(t.lines.map((l: any) => l.refundedQuantity)).toEqual([1, 1]);
      expect(await level()).toBe(stock);
      expect(await net(t)).toMatchObject({ total: 0, service: 0 });
      expect(await products(t)).toEqual({ 'Çay': 0, 'San Sebastian': 0 });
      await consistent(t);
      expect((await cmd(k.M(), t, { type: 'REFUND', reason: 'Ürün hatalı' }, 400)).code).toBe('POS_REFUND_INVALID');
    });

    it('onaydan önce gösterilecek tutarlar adisyonda da vardır', async () => {
      const t = await pay(await served([[latte, 2], [san, 1]]));
      expect(t).toMatchObject({ refundableTotal: 55_366, refundableService: 5_033 });
      expect(lineOf(t, latte)).toMatchObject({ refundable: { quantity: 2, amount: 42_000, service: 4_200 } });
      const all = (await k.M().post(`/pos/tickets/${t.id}/refund-preview`).send({}).expect(200)).body;
      expect(all).toMatchObject({ kind: 'FULL', amount: 55_366, service: 5_033 });
      // Önizleme bir şey yazmaz.
      expect((await k.M().get(`/pos/tickets/${t.id}`).expect(200)).body.refunds).toEqual([]);
    });
  });

  describe('bakiyeler', () => {
    it('cari ödeme: parça parça iade sonrası borç sıfırdır', async () => {
      const party = (await k.M().post('/pos/accounts').send({ name: 'Komşu Ofis', phone: '05320001122' }).expect(200)).body;
      const partyId = party.id as string;
      const debt = async () => (await k.M().get(`/pos/accounts/${partyId}`).expect(200)).body.account.balance as number;
      await api().patch(`/finance/parties/${partyId}`).send({ allowNegative: true, creditLimit: 1_000_000 }).expect(200);
      let t = await served([[latte, 2], [san, 1]]);
      t = await pay(t, { mode: 'AMOUNT', amount: 10_000 });
      t = await pay(t, { paymentMethodId: accountMethod, partyId });
      expect(await debt()).toBe(-45_366);
      t = await refund(t, [[latte, 1]]);
      expect(await debt()).toBe(-45_366 + 23_100);
      t = await refund(t);
      expect(await debt()).toBe(0);
      expect(await net(t)).toMatchObject({ total: 0, service: 0 });
      expect(Object.values(await products(t)).every((x) => x === 0)).toBe(true);
    });

    it.each([['önce puan', true], ['önce nakit', false]] as const)('sadakatle ödeme (%s): puan, ciro ve ürünler iade sonrası sıfırlanır', async (_n, first) => {
      const before = await balance();
      let t = await served([[latte, 1], [san, 2]]);
      t = (await cmd(k.M(), t, { type: 'SET_CUSTOMER', customer: phone })).ticket;
      const loyalty = { paymentMethodId: loyaltyMethod, mode: 'AMOUNT', amount: 10_000 };
      t = first ? await pay(await pay(t, loyalty)) : await pay(await pay(t, { mode: 'AMOUNT', amount: t.total - 10_000 }), loyalty);
      expect(t.status).toBe('PAID');
      const sold = (await net(t)).total;
      expect(sold).toBe(t.total - 10_000);
      t = await refund(t, [[latte, 1]]);
      await consistent(t);
      const cash = t.refunds[0].payments.filter((p: any) => p.kind === 'CASH').reduce((a: number, p: any) => a + p.amount, 0);
      expect((await net(t)).total).toBe(sold - cash);
      t = await refund(t, [[san, 1]]);
      t = await refund(t);
      await consistent(t);
      expect(t.refundedTotal).toBe(t.total);
      expect(await net(t)).toEqual({ total: 0, service: 0, tax: 0 });
      expect(Object.values(await products(t)).every((x) => x === 0)).toBe(true);
      expect(await balance()).toBe(before);
    });

    it('Ödenmez yazılan pay geri verilmez; kazanılan puanın tamamı geri alınır', async () => {
      const before = await balance();
      let t = await served([[latte, 1], [san, 1]]);
      t = (await cmd(k.M(), t, { type: 'SET_CUSTOMER', customer: phone })).ticket;
      t = await pay(t, { paymentMethodId: k.methods.unpaid.id, mode: 'ITEMS', lines: [{ lineId: lineOf(t, san).id, quantity: 1 }], reason: 'Müşteri şikâyeti' });
      t = await pay(t);
      expect(t.status).toBe('PAID');
      const paid = t.total - 8_333;
      expect(await balance()).toBeGreaterThan(before);
      expect((await cmd(k.M(), t, { type: 'REFUND', reason: 'Ürün hatalı', lines: [{ lineId: lineOf(t, san).id, quantity: 1 }] }, 400)).code).toBe('POS_REFUND_INVALID');
      t = await refund(t, [[latte, 1]]);
      expect(t.refundedTotal).toBe(paid);
      expect(await net(t)).toMatchObject({ total: 0, service: 0 });
      expect(Object.values(await products(t)).every((x) => x === 0)).toBe(true);
      expect(await balance()).toBe(before);
    });

    it('puan iadesi olan gün kapatılır; puan kasa kalemlerine karışmaz', async () => {
      const open = (await k.db.query(`SELECT id, branch_id FROM pos_drawer_sessions WHERE branch_id = $1 AND closed_at IS NULL`, [k.A.branchId])).rows[0];
      const res = await k.M().post('/pos/day-end').send({ sessionId: open.id, mobile: 0, carryOver: 0, banks: [], denominations: [], reason: 'Deneme sayımı' });
      expect({ status: res.status, code: res.body.code }).toEqual({ status: 200, code: undefined });
      const rows = (await k.db.query(`SELECT system_snapshot->'byLine' AS by FROM cash_closings WHERE branch_id = $1`, [k.A.branchId])).rows;
      const points = (await k.db.query(`SELECT COALESCE(SUM(total), 0)::int AS n FROM sales WHERE branch_id = $1 AND type = 'SALE' AND status = 'COMPLETED'`, [k.A.branchId])).rows[0].n
        - (await k.db.query(`SELECT COALESCE(SUM(total), 0)::int AS n FROM sales WHERE branch_id = $1 AND type = 'RETURN'`, [k.A.branchId])).rows[0].n;
      expect(Object.values(rows[0].by as Record<string, number>).reduce((a, x) => a + x, 0)).toBe(points);
    });
  });
});
