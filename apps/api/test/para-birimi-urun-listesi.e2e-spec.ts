/**
 * Para birimi sözleşmesi, X raporunun ürün listesi ve kurye özeti: birim satışın
 * saklanan kodundan okunur, farklı birimler toplanmaz, fiş birimi yazar.
 */
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { defaults } from '../src/pos/delivery/settings';
import { createTestApp, testEnv } from './helpers';
import { deliveryKit, type DeliveryKit } from './pos-delivery-kit';
import { Pos5, pos5Setup } from './pos5-kit';

jest.setTimeout(240000);
const X = '/pos/reports/x';
const text = (document: { lines: { text?: string }[] }) => document.lines.map(l => l.text ?? '').join('\n');
const print = (sections: string[], extra: object = {}) => ({ clientRequestId: randomUUID(), sections, scope: 'branch', ...extra });
const EMPTY = { items: null, returned: null, service: null, nonRevenue: null, revenue: null, difference: null };

describe('ürün listesinde para birimi', () => {
  let k: Pos5;
  let euro: any;
  const read = async () => (await k.M().get(X + '?scope=branch').expect(200)).body;
  const panel = async () => (await k.kit.api(k.A).get('/pos-admin/drawers/' + k.A.branchId).expect(200)).body.stats;
  const setCurrency = (currency: string) => k.kit.api(k.A).patch('/businesses/' + k.A.businessId).send({ currency }).expect(200);
  const sell = async (lines: [string, number][]) => (await k.kit.cmd(k.M(), await k.ticketWith(k.M(), lines), { type: 'PAY', paymentMethodId: k.methods.card.id })).ticket;
  const document = async (id: string) => text((await k.db.query('SELECT document FROM pos_print_jobs WHERE id = $1', [id])).rows[0].document);
  const slip = async (sections: string[], extra: object = {}) => document((await k.M().post(X + '/print').send(print(sections, extra)).expect(200)).body.jobId);
  const products = (r: any) => r.products.categories.flatMap((c: any) => c.products);

  beforeAll(async () => {
    k = await pos5Setup('Avro listesi');
    await k.kit.api(k.A).post('/pos/printers').send({ branchId: k.A.branchId, name: 'Kasa', connection: 'CLOUD', isDefault: true }).expect(201);
  });
  afterAll(async () => k?.close());

  it('lira gününde birim lira, fişte birim başlığı yok', async () => {
    const t = await sell([[k.items.cay, 1]]);
    const r = await read();
    expect(r.products).toMatchObject({ currency: 'TRY', currencies: ['TRY'], currencyTotals: [], reconcile: { revenue: t.total, difference: 0 } });
    expect(r.couriers).toMatchObject({ currency: 'TRY', currencies: ['TRY'], totals: { currencyTotals: [] } });
    const out = await slip(['SUMMARY', 'PRODUCTS', 'COURIERS']);
    expect(out).toMatch(/^Ürün satışları$/m);
    expect(out).not.toMatch(/\(TL\)|\(TRY\)/);
    await k.db.query(`UPDATE sales SET sold_at = sold_at - interval '2 days', business_date = business_date - 2 WHERE branch_id = $1`, [k.A.branchId]);
    await k.db.query(`UPDATE pos_tickets SET closed_at = closed_at - interval '2 days' WHERE branch_id = $1`, [k.A.branchId]);
    await k.db.query(`UPDATE pos_ticket_payments SET created_at = created_at - interval '2 days', settled_at = settled_at - interval '2 days'
      WHERE ticket_id IN (SELECT id FROM pos_tickets WHERE branch_id = $1)`, [k.A.branchId]);
  });

  it('yalnız avro satışta tutarlar ve fiş avrodur', async () => {
    await setCurrency('EUR');
    expect((await read()).products).toMatchObject({ currency: 'EUR', currencies: ['EUR'], categories: [], reconcile: { revenue: 0 } });
    euro = await sell([[k.items.cay, 2], [k.items.kebap, 1]]);
    const r = await read();
    expect(r).toMatchObject({ currency: 'EUR', currencyTotals: [] });
    expect(r.products).toMatchObject({ currency: 'EUR', currencies: ['EUR'], currencyTotals: [], pieces: 3, reconcile: { revenue: euro.total, difference: 0 } });
    expect(products(r).find((p: any) => p.name === 'Çay')).toMatchObject({ quantity: 2, total: 4000 });
    const out = await slip(['SUMMARY', 'PRODUCTS']);
    for (const head of ['Ürün satışları (EUR)', 'Ödeme türleri (EUR)', 'Kategorilere göre ürünler (EUR)']) expect(out.split('\n')).toContain(head);
    expect(out).toMatch(/ EUR$/m);
    expect(out).not.toMatch(/\bTL\b|₺/);
  });

  it('ayar liraya dönünce eski satış ve iadesi avro kalır, karışık listede tutar toplanmaz', async () => {
    await setCurrency('TRY');
    const lira = await sell([[k.items.cay, 1], [k.items.tatli, 1]]);
    const line = euro.lines.find((l: any) => l.menuItemId === k.items.kebap);
    const { refundedTotal } = (await k.kit.cmd(k.M(), euro, { type: 'REFUND', lines: [{ lineId: line.id, quantity: 1 }], reason: 'Ürün hatalı' })).ticket;
    const stored = (await k.db.query(`SELECT currency FROM sales WHERE branch_id = $1 AND type = 'RETURN'`, [k.A.branchId])).rows;
    expect(stored).toEqual([{ currency: 'EUR' }]);

    const r = await read();
    expect(r).toMatchObject({ currency: null, currencies: ['EUR', 'TRY'], openCurrency: 'TRY',
      currencyTotals: [{ currency: 'EUR', total: euro.total - refundedTotal }, { currency: 'TRY', total: lira.total }] });
    expect(r.products).toMatchObject({ currency: null, currencies: ['EUR', 'TRY'], pieces: 5, reconcile: EMPTY });
    expect(r.products.currencyTotals).toEqual([
      { currency: 'EUR', net: euro.total - refundedTotal, items: euro.total, returned: refundedTotal, service: 0, nonRevenue: 0, revenue: euro.total - refundedTotal, difference: 0 },
      { currency: 'TRY', net: lira.total, items: lira.total, returned: 0, service: 0, nonRevenue: 0, revenue: lira.total, difference: 0 },
    ]);
    const money = { total: null, returnedTotal: null, net: null };
    for (const c of r.products.categories) expect(c).toMatchObject(money);
    expect(products(r).map((p: any) => [p.name, p.quantity, p.returnedQuantity])).toEqual([['Çay', 3, 0], ['Kebap', 1, 1], ['Tatlı', 1, 0]]);
    for (const p of products(r)) expect(p).toMatchObject(money);
    const stats = await panel();
    expect(stats.products).toEqual(r.products);
    expect(stats.currencyTotals).toEqual(r.currencyTotals);
  });

  it('karışık fişte adet ve birim başına toplam vardır, toplanmış tutar yoktur', async () => {
    const r = await read();
    const amount = (n: number) => (n / 100).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d),)/g, '.');
    const [eur, lira] = r.products.currencyTotals;
    for (const [language, note, total] of [['tr', 'tutarlar toplanmaz', 'Toplam'], ['en', 'amounts are not added up', 'Total'], ['nl', 'niet opgeteld', 'Totaal'], ['uz', "qo'shilmaydi", 'Jami']]) {
      const out = await slip(['SUMMARY', 'PRODUCTS'], { language });
      expect(out.replace(/\s+/g, ' ')).toContain(note);
      const lines = out.split('\n').map(l => l.replace(/ {2,}/g, ' '));
      for (const l of ['3 x Çay', `${total} (EUR) ${amount(eur.net)}`, `${total} (TL) ${amount(lira.net)}`, `Toplam ciro (EUR) ${amount(eur.revenue)} EUR`, `Toplam ciro (TL) ${amount(lira.revenue)} TL`]) expect(lines).toContain(l);
      expect(out).not.toContain(amount(r.revenue));
    }
    // Eski yazdırma yolu da aynı özeti basar.
    const { job } = (await k.M().get(X + '?scope=branch&print=yes').expect(200)).body;
    const old = await document(job.id);
    expect(old.replace(/\s+/g, ' ')).toContain('tutarlar toplanmaz');
    expect(old).not.toContain(amount(r.revenue));
  });
});

describe('kurye özetinde para birimi', () => {
  let app: INestApplication, a: DeliveryKit, db: Client;
  const read = async (query = '') => (await a.t.get(X + '?scope=branch' + query).expect(200)).body.couriers;
  const setCurrency = (currency: string) => a.kit.api(a.owner).patch('/businesses/' + a.owner.businessId).send({ currency }).expect(200);
  const deliver = async (shiftId: string) => {
    const { id } = (await a.post('/orders', a.order({ ...await a.address(), orderType: 'DELIVERY' }))).body;
    await a.act(id, 'approve', { minutes: 15 });
    await a.act(id, 'prepared');
    await a.act(id, 'call', { shiftId });
    await a.act(id, 'handover');
    await a.act(id, 'deliver');
  };
  beforeAll(async () => {
    app = await createTestApp();
    a = await deliveryKit(app);
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('avro teslimat avro yazılır; aynı vardiyada lira teslimat olunca tutarlar birime ayrılır', async () => {
    const { membershipId } = a;
    await a.save('/settings', { ...defaults.branch, assign: true, couriers: [membershipId] });
    await a.api.post('/pos/printers').send({ branchId: a.branchId, name: 'Paket', connection: 'CLOUD', isDefault: true }).expect(201);
    const shift = (await a.post('/shift/open', { membershipId })).body;
    await setCurrency('EUR');
    await deliver(shift.id);
    // Birim bugünkü ayardan değil satıştan gelir.
    await setCurrency('TRY');
    let c = await read();
    expect(c).toMatchObject({ currency: 'EUR', currencies: ['EUR'], totals: { total: 10000, cashOnHand: 10000, currencyTotals: [] } });
    const slip = async () => {
      const { body } = await a.t.post(X + '/print').send(print(['COURIERS'])).expect(200);
      return text((await db.query('SELECT document FROM pos_print_jobs WHERE id = $1', [body.jobId])).rows[0].document);
    };
    expect((await slip()).split('\n')).toContain('Kurye özeti (EUR)');

    await deliver(shift.id);
    c = await read();
    const blank = { total: null, cash: null, card: null, online: null, returnedTotal: null, cashOnHand: null, cashHandedOver: null };
    const own = { total: 10000, cash: 10000, card: 0, online: 0, returnedTotal: 0, cashOnHand: 10000, cashHandedOver: 0 };
    expect(c).toMatchObject({ currency: null, currencies: ['EUR', 'TRY'] });
    expect(c.rows).toEqual([{ kind: 'MEMBER', index: 1, name: 'Deneme Müdürü', delivered: 2, failed: 0, active: 0, averageMinutes: expect.any(Number), ...blank }]);
    expect(c.totals).toEqual({ delivered: 2, failed: 0, active: 0, ...blank, currencyTotals: [{ currency: 'EUR', ...own }, { currency: 'TRY', ...own }] });
    const out = await slip();
    expect(out).toMatch(/^Toplam \(EUR\) +100,00$/m);
    expect(out).toMatch(/^Toplam \(TL\) +100,00$/m);
    expect(out).toMatch(/^ {2}Teslimat +2$/m);
    expect(out).not.toContain('200,00');

    await a.post('/shift/close', { membershipId });
    expect((await read()).totals.currencyTotals).toEqual([{ currency: 'EUR', ...own, cashOnHand: 0, cashHandedOver: 10000 }, { currency: 'TRY', ...own, cashOnHand: 0, cashHandedOver: 10000 }]);
    const [{ terminal_id }] = (await db.query('SELECT terminal_id FROM pos_tickets WHERE branch_id = $1 AND terminal_id IS NOT NULL LIMIT 1', [a.branchId])).rows;
    for (const t of (await read('&terminalId=' + terminal_id)).totals.currencyTotals) expect(t).toMatchObject({ cashOnHand: null, cashHandedOver: null });
  });
});
