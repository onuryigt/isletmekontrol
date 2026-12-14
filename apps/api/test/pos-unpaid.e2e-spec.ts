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
  const itemsOf = async (saleId: string) => (await k.db.query(`SELECT name, total, treat, gross_total, discount_total, discount_name FROM sale_items WHERE sale_id = $1 ORDER BY name`, [saleId])).rows;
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
  });
});
