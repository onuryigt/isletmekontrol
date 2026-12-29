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
  // Açık kasada panel birimi değiştirmez (`CURRENCY_IN_USE`); kuraldan önce oluşmuş karışık günler veritabanından kurulur.
  const setCurrency = (currency: string) => k.db.query('UPDATE businesses SET currency = $2 WHERE id = $1', [k.A.businessId, currency]);
  const sell = async (lines: [string, number][]) => (await k.kit.cmd(k.M(), await k.ticketWith(k.M(), lines), { type: 'PAY', paymentMethodId: k.methods.card.id })).ticket;
  const document = async (id: string) => text((await k.db.query('SELECT document FROM pos_print_jobs WHERE id = $1', [id])).rows[0].document);
  const slip = async (sections: string[], extra: object = {}) => document((await k.M().post(X + '/print').send(print(sections, extra)).expect(200)).body.jobId);
  /** Kasa hareketlerine yazılan son X raporunun tutarı. */
  const logged = async () => (await k.db.query(`SELECT amount FROM pos_cash_movements WHERE branch_id = $1 AND kind = 'X' ORDER BY created_at DESC LIMIT 1`, [k.A.branchId])).rows[0].amount;
  const age = async () => {
    await k.db.query(`UPDATE sales SET sold_at = sold_at - interval '2 days', business_date = business_date - 2 WHERE branch_id = $1`, [k.A.branchId]);
    await k.db.query(`UPDATE pos_tickets SET closed_at = closed_at - interval '2 days' WHERE branch_id = $1`, [k.A.branchId]);
    await k.db.query(`UPDATE pos_ticket_payments SET created_at = created_at - interval '2 days', settled_at = settled_at - interval '2 days'
      WHERE ticket_id IN (SELECT id FROM pos_tickets WHERE branch_id = $1)`, [k.A.branchId]);
  };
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
    expect(await logged()).toBe(t.total);
    await age();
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
    // Ödeme dökümü farklı birimleri toplamaz.
    expect([r.paymentBreakdown, stats.paymentBreakdown]).toEqual([null, null]);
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
    // Hareket kaydına toplanmış ciro yazılmaz.
    expect(r.revenue).toBeGreaterThan(0);
    expect(await logged()).toBe(0);
    await slip(['PRODUCTS']);
    expect(await logged()).toBe(0);
  });

  it('seçilen kategoride adet daralır, birim başına toplam bütün listeye aittir', async () => {
    const [{ id }] = (await k.db.query('SELECT id FROM sale_items WHERE name = $1 AND account_id = $2 LIMIT 1', ['Tatlı', k.A.accountId])).rows;
    await k.db.query('UPDATE sale_items SET category = $2 WHERE id = $1', [id, 'Tatlılar']);
    const lines = (await slip(['PRODUCTS'], { categories: ['Tatlılar'] })).split('\n').map(l => l.replace(/ {2,}/g, ' '));
    const head = lines.indexOf('Bütün liste');
    expect(lines.slice(head - 2, head)).toEqual([expect.any(String), 'Toplam: 1 adet']);
    expect(lines.slice(head).filter(l => /^Toplam \((EUR|TL)\) \S+$/.test(l))).toHaveLength(2);
    expect(lines).not.toContain('3 x Çay');
  });

  it('açık adisyonun ödemesi ve iptali cironun birimiyle toplanmaz', async () => {
    await age();
    await setCurrency('EUR');
    const sold = await sell([[k.items.cay, 2]]);
    await setCurrency('TRY');
    let t = await k.ticketWith(k.W(), [[k.items.kebap, 1], [k.items.tatli, 1]]);
    t = (await k.kit.cmd(k.W(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id, mode: 'AMOUNT', amount: 5000 })).ticket;
    const unit = { currency: 'EUR', currencies: ['EUR'], openCurrency: 'TRY', revenue: sold.total };
    expect(await read()).toMatchObject({ ...unit, paymentCurrencies: ['EUR', 'TRY'], voidCurrencies: [] });
    let out = await slip(['SUMMARY', 'PRODUCTS']);
    for (const l of [/^Toplam ciro +40,00 EUR$/m, /^Açık masa tutarı +400,00 TL$/m, /^Nakit +1 adet$/m, /^Ödeme türleri$/m, /^Ürün satışları \(EUR\)$/m]) expect(out).toMatch(l);
    for (const x of ['90,00', 'Ödeme tutarı', 'Ödenmez']) expect(out).not.toContain(x);
    // Kişi süzgecinde ödeme tek birimdedir ve o birimle yazılır.
    const member = (m: { membershipId: string }) => k.M().get(`${X}?scope=branch&memberId=${m.membershipId}`).expect(200).then(r => r.body);
    expect(await member(k.manager)).toMatchObject({ currency: 'EUR', paymentCurrencies: ['EUR'] });
    expect(await member(k.cashier)).toMatchObject({ currency: 'TRY', paymentCurrencies: ['TRY'], receipts: 0 });

    await k.W().post(`/pos/tickets/${t.id}/unlock`).expect(200);
    const got = (await k.M().get('/pos/tickets/' + t.id).expect(200)).body;
    t = got.ticket ?? got;
    await k.kit.cmd(k.M(), t, { type: 'VOID_LINE', lineId: t.lines.find((l: any) => l.menuItemId === k.items.tatli).id, reason: 'Yanlış giriş' });
    expect(await read()).toMatchObject({ ...unit, voidCurrencies: ['TRY'] });
    expect(await slip(['SUMMARY'])).toMatch(/^İptal ve iade tutarı +100,00 TL$/m);
    await k.kit.cmd(k.M(), sold, { type: 'REFUND', reason: 'Hatalı tahsilat' });
    expect((await read()).voidCurrencies).toEqual(['EUR', 'TRY']);
    out = await slip(['SUMMARY']);
    expect(out).not.toContain('İptal ve iade tutarı');
    expect(out).toMatch(/^İptal ve iade adedi +2$/m);
    // Kasiyerin avro iptali yöneticinin lira iptaline karışmaz.
    await k.db.query(`INSERT INTO pos_ticket_events (id, account_id, ticket_id, client_op_id, type, membership_id, actor_name, amount, payload, version_after, created_at)
      SELECT gen_random_uuid(), account_id, id, gen_random_uuid(), 'VOID_LINE', $2, 'Ali Kasa', 2000, '{}', version, now() FROM pos_tickets WHERE id = $1`, [sold.id, k.cashier.membershipId]);
    expect((await member(k.cashier)).voidCurrencies).toEqual(['EUR']);
  });
});

describe('kurye özetinde para birimi', () => {
  let app: INestApplication, a: DeliveryKit, db: Client;
  const read = async (query = '') => (await a.t.get(X + '?scope=branch' + query).expect(200)).body.couriers;
  const setCurrency = (currency: string) => db.query('UPDATE businesses SET currency = $2 WHERE id = $1', [a.owner.businessId, currency]);
  const deliver = async (shiftId: string, paymentChannel = 'CASH') => {
    const { id } = (await a.post('/orders', a.order({ ...await a.address(), orderType: 'DELIVERY', paymentChannel }))).body;
    await a.act(id, 'approve', { minutes: 15 });
    await a.act(id, 'prepared');
    await a.act(id, 'call', { shiftId });
    await a.act(id, 'handover');
    await a.act(id, 'deliver');
    return id as string;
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

  it('iki kurye: iade satışın biriminde, kart nakde karışmaz, sıra addır; süzgeç ve eski vardiyanın fişi', async () => {
    const ahmet = await a.kit.invite('Şube Müdürü', [{ branchId: a.branchId }], 'Ahmet Kurye');
    await a.save('/settings', { ...defaults.branch, assign: true, couriers: [a.membershipId, ahmet.membershipId] });
    const shift = (await a.post('/shift/open', { membershipId: ahmet.membershipId })).body;
    await setCurrency('EUR');
    const first = await deliver(shift.id);
    // Tutarlar toplanmadığı için sıra da toplanmış tutardan çıkmaz.
    expect((await read()).rows.map((r: any) => [r.name, r.delivered])).toEqual([['Ahmet Kurye', 1], ['Deneme Müdürü', 2]]);

    await setCurrency('TRY');
    await deliver(shift.id, 'CARD');
    // Paket adisyonu satış ekranından iade edilemez; iade kaydı kanal alanı geçici boşaltılarak üretilir.
    const [{ ticket_id, channel }] = (await db.query('SELECT t.id AS ticket_id, t.channel FROM pos_deliveries d JOIN pos_tickets t ON t.id = d.ticket_id WHERE d.id = $1', [first])).rows;
    await db.query('UPDATE pos_tickets SET channel = NULL WHERE id = $1', [ticket_id]);
    const got = (await a.t.get('/pos/tickets/' + ticket_id).expect(200)).body;
    await a.kit.cmd(a.t, got.ticket ?? got, { type: 'REFUND', reason: 'Hatalı tahsilat' });
    await db.query('UPDATE pos_tickets SET channel = $2 WHERE id = $1', [ticket_id, channel]);
    const mine = [
      { currency: 'EUR', total: 10000, cash: 10000, card: 0, online: 0, returnedTotal: 10000, cashOnHand: 10000, cashHandedOver: 0 },
      { currency: 'TRY', total: 10000, cash: 0, card: 10000, online: 0, returnedTotal: 0, cashOnHand: 0, cashHandedOver: 0 },
    ];
    // Sonuç bugünkü ayara bağlı değildir.
    for (const currency of ['EUR', 'TRY']) {
      await setCurrency(currency);
      const own = await read('&memberId=' + ahmet.membershipId);
      expect(own.rows.map((r: any) => r.name)).toEqual(['Ahmet Kurye']);
      expect(own.totals.currencyTotals).toEqual(mine);
      const panel = (await a.api.get('/pos-admin/drawers/' + a.branchId).query({ memberId: ahmet.membershipId }).expect(200)).body.stats;
      expect(panel.couriers).toEqual(own);
    }

    // Satış eski günde kaldı, avro nakit hâlâ kuryede: lira işletmenin fişi kurye bölümünün birimini yazar.
    await db.query(`UPDATE sales SET sold_at = sold_at - interval '2 days' WHERE branch_id = $1`, [a.branchId]);
    await db.query(`UPDATE pos_tickets SET closed_at = closed_at - interval '2 days' WHERE branch_id = $1`, [a.branchId]);
    await db.query(`UPDATE pos_courier_shifts SET closed_at = closed_at - interval '2 days' WHERE branch_id = $1 AND closed_at IS NOT NULL`, [a.branchId]);
    await db.query(`UPDATE pos_ticket_payments SET created_at = created_at - interval '2 days', settled_at = settled_at - interval '2 days' WHERE ticket_id IN (SELECT id FROM pos_tickets WHERE branch_id = $1)`, [a.branchId]);
    const { body: r } = await a.t.get(X + '?scope=branch').expect(200);
    expect(r).toMatchObject({ currency: 'TRY', paymentCurrencies: [], couriers: { currency: 'EUR', totals: { delivered: 0, total: 0, cashOnHand: 10000, currencyTotals: [] } } });
    const { body } = await a.t.post(X + '/print').send(print(['COURIERS'])).expect(200);
    const out = text((await db.query('SELECT document FROM pos_print_jobs WHERE id = $1', [body.jobId])).rows[0].document);
    expect(out).toMatch(/^Kurye özeti \(EUR\)$/m);
  });
});
