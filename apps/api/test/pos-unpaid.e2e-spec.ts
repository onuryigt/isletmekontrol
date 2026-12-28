/**
 * POS-5: "Ödenmez" uçtan uca — yetki (yerinde onay yok), sebep zorunlu,
 * ciroda 0, ikram raporunda liste değeri; kısmi ödenmezde kalan kalemlere
 * oranla paylaştırma ve satış kaydında "Ödenmez" indirimi.
 */
import { pos5Setup, istDay, Pos5 } from './pos5-kit';

jest.setTimeout(120_000);

describe('POS-5 ödenmez', () => {
  let k: Pos5;
  const cmd = (...a: Parameters<Pos5['kit']['cmd']>) => k.kit.cmd(...a);
  const itemsOf = async (saleId: string) => (await k.db.query(`SELECT name, total, treat, treat_part, gross_total, discount_total, discount_name FROM sale_items WHERE sale_id = $1 ORDER BY name`, [saleId])).rows;
  const report = async (slug: string, q: Record<string, unknown> = {}) => (await k.kit.api(k.A).get(`/sales-reports/${slug}`).query({ from: istDay(1), to: istDay(0), ...q }).expect(200)).body;

  beforeAll(async () => {
    k = await pos5Setup('Ödenmezli Lokanta', ['SALES']);
  });
  afterAll(async () => k?.close());

  it('yetkisiz kasiyer ödenmez kullanamaz (403, yerinde onayla da); sebep zorunlu ve listeden', async () => {
    const t = await k.ticketWith(k.W(), [[k.items.kebap, 1]]);
    expect((await cmd(k.W(), t, { type: 'PAY', paymentMethodId: k.methods.unpaid.id, reason: 'İşletme hesabı' }, 403)).code).toBe('POS_UNPAID_NOT_ALLOWED');
    expect((await cmd(k.W(), t, { type: 'PAY', paymentMethodId: k.methods.unpaid.id, reason: 'İşletme hesabı', ...k.approve() }, 403)).code).toBe('POS_UNPAID_NOT_ALLOWED');
    const m = await k.ticketWith(k.M(), [[k.items.kebap, 1]]);
    const none = await cmd(k.M(), m, { type: 'PAY', paymentMethodId: k.methods.unpaid.id }, 400);
    expect(none.code).toBe('POS_REASON_REQUIRED');
    expect(none.options.map((o: any) => o.name)).toContain('İşletme hesabı');
    expect((await cmd(k.M(), m, { type: 'PAY', paymentMethodId: k.methods.unpaid.id, reason: 'Uydurma' }, 400)).code).toBe('POS_REASON_INVALID');
  });

  it('ödenmez ile kapanan adisyon ciroda 0; kalemler ikram (liste değeriyle) olarak raporlanır; ödeme satırı yazılmaz', async () => {
    let t = await k.ticketWith(k.M(), [[k.items.kebap, 1], [k.items.cay, 2]]);
    t = (await cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.unpaid.id, reason: 'Personel yemeği', reasonNote: 'Akşam vardiyası' })).ticket;
    expect(t).toMatchObject({ status: 'PAID', paidTotal: 34_000, total: 34_000 });
    expect(t.payments[0]).toMatchObject({ kind: 'UNPAID', amount: 34_000, reason: 'Personel yemeği', note: 'Akşam vardiyası' });
    const sale = await k.saleOf(t.id);
    expect(sale).toMatchObject({ status: 'COMPLETED', total: 0, treat_total: 34_000 });
    const items = await itemsOf(sale.id);
    expect(items).toHaveLength(2);
    expect(items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'Kebap', total: 0, treat: true, gross_total: 30_000, discount_name: 'Ödenmez' }),
        expect.objectContaining({ name: 'Çay', total: 0, treat: true, gross_total: 4_000 }),
      ]),
    );
    expect((await k.db.query(`SELECT count(*)::int AS n FROM sale_payments WHERE sale_id = $1`, [sale.id])).rows[0].n).toBe(0);
    const ev = (await k.db.query(`SELECT amount FROM pos_ticket_events WHERE ticket_id = $1 AND type = 'PAY'`, [t.id])).rows[0];
    expect(ev.amount).toBe(34_000);
    const treats = await report('treats');
    expect(treats.rows).toEqual(expect.arrayContaining([expect.objectContaining({ label: 'Kebap', quantity: 1, value: 30_000 }), expect.objectContaining({ label: 'Çay', quantity: 2, value: 4_000 })]));
  });

  it('kısmi ödenmez: kalan kalemlere oranla paylaştırılır; satış kaydında tutar düşer ("Ödenmez"), ciroya yalnız tahsil edilen girer', async () => {
    let t = await k.ticketWith(k.M(), [[k.items.kebap, 1], [k.items.tatli, 1]]);
    t = (await cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id, mode: 'AMOUNT', amount: 20_000 })).ticket;
    t = (await cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.unpaid.id, reason: 'Müşteri şikâyeti' })).ticket;
    expect(t.status).toBe('PAID');
    const unpaid = t.payments.find((p: any) => p.kind === 'UNPAID');
    expect(unpaid.amount).toBe(20_000);
    const sale = await k.saleOf(t.id);
    expect(sale.total).toBe(20_000);
    const items = await itemsOf(sale.id);
    // 20.000 ödenmez 30.000 : 10.000 oranıyla → 15.000 + 5.000.
    expect(items.find((i: any) => i.name === 'Kebap')).toMatchObject({ total: 15_000, treat: false, discount_name: 'Ödenmez' });
    expect(items.find((i: any) => i.name === 'Tatlı')).toMatchObject({ total: 5_000, discount_name: 'Ödenmez' });
    const pays = (await k.db.query(`SELECT method, amount FROM sale_payments WHERE sale_id = $1`, [sale.id])).rows;
    expect(pays).toEqual([{ method: 'CASH', amount: 20_000 }]);
    // Ödenmeyen kısım bütün raporlarda ikramdır; indirim raporuna girmez.
    expect(sale).toMatchObject({ treat_total: 20_000, discount_total: 0 });
    expect(items.map((i: any) => [i.treat_part, i.discount_total])).toEqual([[15_000, 0], [5_000, 0]]);
  });

  it('kısmi ödenmez: gün defteri, ikram, satış sayıları ve kalem dökümü aynı ikramı söyler', async () => {
    const day = (await k.db.query(`SELECT COALESCE(SUM(treat_total), 0)::int AS treat, COALESCE(SUM(discount_total), 0)::int AS discount FROM sales WHERE account_id = (SELECT account_id FROM businesses WHERE name = $1) AND status = 'COMPLETED' AND type = 'SALE'`, ['Ödenmezli Lokanta'])).rows[0];
    expect(day).toEqual({ treat: 54_000, discount: 0 });
    const treats = await report('treats');
    expect(treats.totals.value).toBe(54_000);
    // Adet ve maliyet yalnız tamamı ikram olan kalemden; neden böyle olduğu notta.
    expect(treats.rows.find((r: any) => r.label === 'Tatlı')).toMatchObject({ quantity: 0, value: 5_000 });
    expect(treats.rows.find((r: any) => r.label === 'Kebap')).toMatchObject({ quantity: 1, value: 45_000 });
    expect(treats.notes.join(' ')).toContain('kalanı "Ödenmez" kapandıysa');
    expect((await report('sell-counts')).totals).toMatchObject({ treatValue: 54_000, discount: 0 });
    expect((await report('items')).totals).toMatchObject({ treatValue: 54_000, discount: 0 });
    expect((await report('items', { line: 'treat' })).rows).toHaveLength(4);
  });

  describe('ödemeler arasında ürün eklenince', () => {
    const pay = async (t: any, body: Record<string, unknown>) => (await cmd(k.M(), t, { type: 'PAY', ...body })).ticket;
    const unpaid = (t: any, amount?: number, extra: Record<string, unknown> = {}) =>
      pay(t, { paymentMethodId: k.methods.unpaid.id, reason: 'İşletme hesabı', ...(amount === undefined ? {} : { mode: 'AMOUNT', amount }), ...extra });
    const add = async (t: any, menuItemId: string, quantity = 1, extra: Record<string, unknown> = {}) => {
      const next = (await cmd(k.M(), t, { type: 'ADD_ITEM', menuItemId, quantity, ...extra })).ticket;
      return (await k.M().post(`/pos/tickets/${next.id}/unlock`).expect(200)).body.ticket;
    };
    /** Satış toplamı = tahsil edilen para = satırların toplamı (+ servis); eksi satır yok. */
    const check = async (t: any, collected: number) => {
      expect(t.status).toBe('PAID');
      const sale = await k.saleOf(t.id);
      const items = await itemsOf(sale.id);
      expect(sale.total).toBe(collected);
      expect(items.reduce((a: number, i: any) => a + i.total, 0) + sale.service_charge).toBe(collected);
      expect(items.every((i: any) => i.total >= 0)).toBe(true);
      const paid = (await k.db.query(`SELECT coalesce(sum(amount), 0)::int AS n FROM sale_payments WHERE sale_id = $1`, [sale.id])).rows[0].n;
      expect(paid).toBe(collected);
      return { sale, items };
    };

    it('iki ödenmez arasına çay: satış 0, her satır ikram, stok adedi tam', async () => {
      let t = await k.ticketWith(k.M(), [[k.items.kebap, 2], [k.items.tatli, 1]]);
      t = await unpaid(t, 33_232);
      t = await add(t, k.items.cay, 2);
      t = await unpaid(t);
      const { sale, items } = await check(t, 0);
      expect(sale).toMatchObject({ tax_total: 0, treat_total: 74_000 });
      expect(items.every((i: any) => i.treat)).toBe(true);
      // İkinci pay yalnız kalanlara: her kalemin payları toplamı kalemin netidir.
      const sums = new Map<string, number>();
      for (const p of t.payments) {
        const rows = (await k.db.query(`SELECT allocation FROM pos_ticket_payments WHERE id = $1`, [p.id])).rows[0].allocation;
        expect(rows.reduce((a: number, r: any) => a + r.amount, 0)).toBe(p.amount);
        for (const r of rows) sums.set(r.name, (sums.get(r.name) ?? 0) + r.amount);
      }
      expect(Object.fromEntries(sums)).toEqual({ Kebap: 60_000, Tatlı: 10_000, Çay: 4_000 });
      const qty = (await k.db.query(`SELECT name, quantity::float8 AS q FROM sale_items WHERE sale_id = $1 ORDER BY name`, [sale.id])).rows;
      expect(qty).toEqual(expect.arrayContaining([{ name: 'Kebap', q: 2 }, { name: 'Tatlı', q: 1 }, { name: 'Çay', q: 2 }]));
    });

    it('üç ödenmez, tartılı miktar, yüzde indirim ve servis ücreti: satış 0', async () => {
      await k.kit.api(k.A).put('/pos/ops/policy').send({ businessId: k.A.businessId, serviceChargeType: 'PERCENT', serviceChargeValue: 1000, serviceChargeAuto: false, serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false }).expect(200);
      let t = await k.ticketWith(k.M(), [[k.items.kebap, 0.735], [k.items.tatli, 1]]);
      t = (await k.M().post(`/pos/tickets/${t.id}/lock`).send({}).expect(200)).body.ticket;
      t = (await cmd(k.M(), t, { type: 'DISCOUNT', discountType: 'PERCENT', discountValue: 700, reason: 'Sadık müşteri' })).ticket;
      t = (await cmd(k.M(), t, { type: 'SERVICE_CHARGE', serviceCharge: 'APPLY' })).ticket;
      t = await unpaid(t, 11_111);
      t = await add(t, k.items.cay, 3);
      t = await unpaid(t, 7_777);
      t = await add(t, k.items.tatli, 1);
      t = await unpaid(t);
      const { sale } = await check(t, 0);
      expect(sale).toMatchObject({ tax_total: 0, service_charge: 0 });
    });

    it('nakit ve kartla karışık: ciro tahsil edilen kadar; silinen ödenmez geri gelir', async () => {
      let t = await k.ticketWith(k.M(), [[k.items.kebap, 1], [k.items.tatli, 1]]);
      t = await unpaid(t, 25_000);
      t = await add(t, k.items.cay, 2);
      t = await pay(t, { paymentMethodId: k.methods.cash.id, mode: 'ITEMS', lines: [{ lineId: t.lines.find((l: any) => l.name === 'Çay').id, quantity: 1 }] });
      t = (await cmd(k.M(), t, { type: 'PAYMENT_VOID', paymentId: t.payments.find((p: any) => p.kind === 'UNPAID').id, reason: 'Yanlış yöntem' })).ticket;
      t = await unpaid(t, 21_000);
      t = await add(t, k.items.tatli, 1);
      t = await unpaid(t, 20_000);
      t = await pay(t, { paymentMethodId: k.methods.meal.id, externalCardConfirmed: true, mode: 'AMOUNT', amount: 4_000 });
      t = await pay(t, { paymentMethodId: k.methods.cash.id });
      expect(t.total).toBe(54_000);
      const { items } = await check(t, 13_000);
      // Tane tane ödenen çayın parası ödenmeze yazılmaz.
      expect(items.find((i: any) => i.name === 'Çay').total).toBeGreaterThanOrEqual(2_000);
    });

    it('tutarla ödenmezden sonra kalemle ödenmez, sonra iade: para ve ciro eşit', async () => {
      let t = await k.ticketWith(k.M(), [[k.items.kebap, 1], [k.items.tatli, 2]]);
      t = await unpaid(t, 20_000);
      t = await unpaid(t, undefined, { mode: 'ITEMS', lines: [{ lineId: t.lines.find((l: any) => l.name === 'Tatlı').id, quantity: 2 }] });
      t = await pay(t, { paymentMethodId: k.methods.cash.id });
      const { sale } = await check(t, 10_000);
      t = (await cmd(k.M(), t, { type: 'REFUND', reason: 'Ürün hatalı' })).ticket;
      expect(await k.saleOf(t.id)).toMatchObject({ total: sale.total, tax_total: sale.tax_total });
      expect(await k.saleOf(`${t.id}:refund:1`)).toMatchObject({ total: 10_000, tax_total: sale.tax_total });
    });

    it('eski sürümde bütün kaleme oranla yazılmış ödenmez, adisyon yeniden işlenince doğru satışa döner', async () => {
      let t = await k.ticketWith(k.M(), [[k.items.kebap, 1], [k.items.tatli, 1]]);
      t = await unpaid(t, 36_000);
      t = await add(t, k.items.cay, 1);
      t = await unpaid(t, 5_000);
      const second = t.payments.filter((p: any) => p.kind === 'UNPAID')[1].id;
      // 27.000 + 3.571 ve 9.000 + 1.191: iki kalemde de paylar kalemin netini aşar.
      const old = [['Kebap', 3_571], ['Tatlı', 1_191], ['Çay', 238]].map(([name, amount]) => ({ lineId: t.lines.find((l: any) => l.name === name).id, name, amount }));
      await k.db.query(`UPDATE pos_ticket_payments SET allocation = $2 WHERE id = $1`, [second, JSON.stringify(old)]);
      t = await pay(t, { paymentMethodId: k.methods.cash.id });
      await check(t, 1_000);
    });
  });
});
