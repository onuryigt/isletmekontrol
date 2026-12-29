/**
 * Para birimi sözleşmesi, kasa: şube kartı, kasa ayrıntısı ve X raporu satışı
 * saklanan biriminde, açık adisyonu işletmenin bugünkü ayarında bildirir.
 * Karışık günde kanal tutarları toplanmaz; kapanış hesabı sayı olarak kalır.
 */
import { Pos5, pos5Setup } from './pos5-kit';

jest.setTimeout(120000);

describe('kasada para birimi', () => {
  let k: Pos5;
  const card = async () => (await k.kit.api(k.A).get('/pos-admin/drawers').expect(200)).body[0];
  const stats = async () => (await k.kit.api(k.A).get('/pos-admin/drawers/' + k.A.branchId).expect(200)).body.stats;
  const x = async (print = false) => (await k.M().get('/pos/reports/x?scope=branch' + (print ? '&print=yes' : '')).expect(200)).body;
  const till = async () => (await k.M().get('/pos/day-end').expect(200)).body;
  // Açık kasada panel birimi değiştirmez (`CURRENCY_IN_USE`); kuraldan önce oluşmuş karışık günler veritabanından kurulur.
  const setCurrency = (currency: string) => k.db.query('UPDATE businesses SET currency = $2 WHERE id = $1', [k.A.businessId, currency]);
  const sell = async () => {
    const t = await k.ticketWith(k.M(), [[k.items.cay, 1]]);
    await k.kit.cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id });
    return t.total as number;
  };
  const printed = async (id: string) => JSON.stringify((await k.db.query('SELECT * FROM pos_print_jobs WHERE id = $1', [id])).rows[0]);

  beforeAll(async () => {
    k = await pos5Setup('Birim kasası', [], false);
    await k.kit.api(k.A).post('/pos/printers').send({ branchId: k.A.branchId, name: 'Kasa', connection: 'CLOUD', isDefault: true }).expect(201);
    const drawer = await till();
    await k.M().post('/pos/drawers/' + drawer.id + '/open').send({ opening: 0 }).expect(200);
  });
  afterAll(async () => k?.close());

  it('satış yokken işletmenin ayarı yazılır', async () => {
    const unit = { currency: 'TRY', currencies: ['TRY'], openCurrency: 'TRY' };
    expect(await card()).toMatchObject({ ...unit, currencyTotals: [] });
    expect(await stats()).toMatchObject(unit);
    expect(await till()).toMatchObject({ currency: 'TRY' });
  });

  it('lira gününde tutarlar ve fiş eskisi gibidir', async () => {
    const total = await sell();
    const row = await card();
    expect(row).toMatchObject({ currency: 'TRY', openCurrency: 'TRY', currencyTotals: [] });
    expect(row.channels.find((c: any) => c.name === 'Satış ekranı')).toEqual({ name: 'Satış ekranı', total, quantity: 1, percent: 100 });
    const report = await x(true);
    expect(report).toMatchObject({ currency: 'TRY', revenue: total });
    expect(await printed(report.job.id)).toContain(' TL');
  });

  it('ayar avroya dönünce açık adisyon avro, eski satış lira kalır', async () => {
    await setCurrency('EUR');
    const t = await k.ticketWith(k.M(), [[k.items.cay, 1]]);
    expect(await card()).toMatchObject({ currency: 'TRY', currencies: ['TRY'], openCurrency: 'EUR', total: t.total, unpaid: t.total, currencyTotals: [] });
    expect(await stats()).toMatchObject({ currency: 'TRY', openCurrency: 'EUR' });
    expect(await till()).toMatchObject({ currency: 'EUR' });
    await k.kit.cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.card.id });
  });

  it('karışık günde kanal toplanmaz, kapanış hesabı sayı kalır', async () => {
    const amount = (await k.db.query('SELECT currency, SUM(total)::int AS total FROM sales WHERE branch_id = $1 GROUP BY currency ORDER BY currency', [k.A.branchId])).rows;
    expect(amount.map((r) => r.currency)).toEqual(['EUR', 'TRY']);
    const row = await card();
    expect(row).toMatchObject({ currency: null, currencies: ['EUR', 'TRY'], openCurrency: 'EUR', total: 0, unpaid: 0, currencyTotals: amount });
    for (const c of row.channels) expect(c).toMatchObject({ total: null, percent: null, quantity: expect.any(Number) });
    const report = await stats();
    expect(report).toMatchObject({ currency: null, currencies: ['EUR', 'TRY'], openCurrency: 'EUR' });
    expect(report.revenue).toBe(amount[0].total + amount[1].total);
  });

  it('kapanmış fiş kayıtlı birimini bildirir; ödeme düzeltmesi ve iade onu bugünkü ayara çevirmez', async () => {
    const { rows } = await k.db.query(`SELECT t.id, s.currency FROM pos_tickets t JOIN sales s ON s.id = t.sale_id WHERE t.branch_id = $1`, [k.A.branchId]);
    const [lira, avro] = ['TRY', 'EUR'].map((c) => rows.find((r) => r.currency === c)!.id as string);
    const get = async (id: string) => (await k.M().get('/pos/tickets/' + id).expect(200)).body;
    expect([(await get(lira)).currency, (await get(avro)).currency]).toEqual(['TRY', 'EUR']);
    // Açık adisyonun birimi kasanın kendisidir; alan gelmez.
    const open = await k.ticketWith(k.M(), [[k.items.cay, 1]]);
    expect(await get(open.id)).not.toHaveProperty('currency');
    const cancelled = await k.kit.cmd(k.M(), open, { type: 'CANCEL_TICKET', reason: 'Deneme' });
    expect(cancelled.ticket.status).toBe('CANCELLED');
    const detail = (await k.M().get('/pos/receipts/' + lira).expect(200)).body;
    expect([detail.currency, detail.ticket.currency]).toEqual(['TRY', 'TRY']);
    const receipts = async (q: string) => (await k.M().get('/pos/receipts' + q).expect(200)).body;
    const list = (await receipts('')).rows;
    // Özet bütün sayfaları kapsar: birim yalnız ödenmiş fişlerin hepsinde aynıysa gelir.
    expect((await receipts('?status=PAID')).summary).not.toHaveProperty('currency');
    const number = (await get(lira)).number;
    expect((await receipts('?number=' + number)).summary).toMatchObject({ currency: 'TRY', paidCount: 1 });
    expect((await receipts('?status=CANCELLED')).summary).not.toHaveProperty('currency');
    expect(Object.fromEntries(list.filter((r: any) => [lira, avro].includes(r.id)).map((r: any) => [r.id, r.currency]))).toEqual({ [lira]: 'TRY', [avro]: 'EUR' });

    const other = (await k.kit.api(k.A).post('/pos/payment-methods').send({ businessId: k.A.businessId, kind: 'OTHER', name: 'Çek' }).expect(201)).body.id;
    const paid = await get(lira);
    const edited = await k.kit.cmd(k.M(), paid, { type: 'PAYMENT_EDIT', paymentId: paid.payments[0].id, paymentMethodId: other, reason: 'Yanlış yöntem' });
    expect(edited.ticket.currency).toBe('TRY');
    const refunded = await k.kit.cmd(k.M(), edited.ticket, { type: 'REFUND', lines: [{ lineId: paid.lines[0].id, quantity: 1 }], reason: 'Müşteri iade etti' });
    expect(refunded.ticket.currency).toBe('TRY');
    expect((await k.db.query(`SELECT currency FROM sales WHERE id IN (SELECT sale_id FROM pos_tickets WHERE id = $1 UNION SELECT sale_id FROM pos_refunds WHERE ticket_id = $1)`, [lira])).rows).toEqual([{ currency: 'TRY' }, { currency: 'TRY' }]);
  });

  it('yalnız avro satılan günde fiş ve X raporu lira yazmaz', async () => {
    await k.db.query(`UPDATE sales SET currency = 'EUR' WHERE branch_id = $1`, [k.A.branchId]);
    const report = await x(true);
    expect(report).toMatchObject({ currency: 'EUR', currencies: ['EUR'], openCurrency: 'EUR' });
    const paper = await printed(report.job.id);
    expect(paper).toContain(' EUR');
    expect(paper).not.toMatch(/\bTL\b|₺/);
  });
});
