/**
 * Gün sonu, kasa özeti, kanal raporu ve gün defteri aynı günü kuruşu kuruşuna
 * aynı söyler. Satışlar gerçek akışla yapılır: masa, kart, iade, iptal, kapıda
 * nakit, kapıda kart, pazaryerinden çevrim içi ödenmiş paket ve ciro dışı ürün.
 */
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { as, createTestApp, signup, testEnv } from './helpers';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';

jest.setTimeout(240_000);

describe('gün sonu kırılımları', () => {
  let app: INestApplication, db: Client, a: DeliveryKit, day: string, second: string, draft: any;
  const sum = (rows: any[], key: string) => rows.reduce((n, r) => n + (r[key] ?? 0), 0);
  const addDays = (d: string, n: number) => new Date(Date.parse(d) + n * 86_400_000).toISOString().slice(0, 10);
  const report = async (slug: string, q: object = {}) => (await a.api.get('/sales-reports/' + slug).query({ from: day, to: day, ...q }).expect(200)).body;
  const card = (r: any, key: string) => r.cards.find((c: any) => c.key === key)?.value;
  const section = (r: any, title: string) => r.sections.find((s: any) => s.title === title);
  const form = async (branchId = a.branchId) => (await a.api.get('/finance/closings/form').query({ branchId, businessDate: day }).expect(200)).body;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    a = await deliveryKit(app, 'Gün sonu');
    for (const m of ['FINANCE', 'SALES']) await a.api.put('/modules/' + m).send({ enabled: true }).expect(200);
    const item = async (name: string, price: number, taxRateBp: number) =>
      (await a.api.post('/pos/menu/items').send({ businessId: a.businessId, name, price, taxRateBp }).expect(201)).body.id as string;
    const drink = await item('Kola', 3_333, 2000);
    const cup = await item('Emanet bardak', 1_001, 2000);
    const methods = (await a.api.get('/pos/payment-methods').query({ businessId: a.businessId }).expect(200)).body.methods;
    const pay = (kind: string) => ({ type: 'PAY', paymentMethodId: methods.find((m: any) => m.kind === kind).id });
    const ticket = async (items: [string, number][], tableId?: string) => {
      let t = (await a.t.post('/pos/tickets').send({ clientOpId: randomUUID(), ...(tableId ? { tableId } : {}) }).expect(200)).body.ticket;
      for (const [menuItemId, quantity] of items) t = (await a.kit.cmd(a.t, t, { type: 'ADD_ITEM', menuItemId, quantity })).ticket;
      return t;
    };
    await a.kit.cmd(a.t, await ticket([[a.item, 2], [drink, 1]], await a.table()), pay('CASH'));
    const paid = (await a.kit.cmd(a.t, await ticket([[a.item, 1], [drink, 2]]), pay('CARD'))).ticket;
    await a.kit.cmd(a.t, paid, { type: 'REFUND', reason: 'Müşteri iade etti', lines: [{ lineId: paid.lines.find((l: any) => l.name === 'Kola').id, quantity: 1 }] });
    const dropped = (await a.t.post(`/pos/tickets/${(await ticket([[drink, 3]])).id}/unlock`).expect(200)).body.ticket;
    await a.kit.cmd(a.t, dropped, { type: 'CANCEL_TICKET', reason: 'Müşteri ayrıldı' });

    // Mutfağa ve kayda gitmeden vazgeçilen taslaklar iptal değildir: bütün adisyon ve kapanan bir adisyonun tek kalemi.
    draft = (await a.kit.cmd(a.t, await ticket([[drink, 5]]), { type: 'CANCEL_TICKET' })).ticket;
    const fixed = await ticket([[a.item, 1], [drink, 1]]);
    const { ticket: rest } = await a.kit.cmd(a.t, fixed, { type: 'VOID_LINE', lineId: fixed.lines.find((l: any) => l.name === 'Kola').id });
    await a.kit.cmd(a.t, rest, pay('CASH'));

    const where = await a.address();
    const own = async (paymentChannel: string, menuItemId: string) => {
      const id = (await a.post('/orders', a.order({ ...where, orderType: 'DELIVERY', paymentChannel, items: [{ menuItemId, quantity: 1 }] }))).body.id;
      for (const step of ['approve', 'prepared', 'handover', 'deliver']) await a.act(id, step);
      return id as string;
    };
    await own('CASH', a.item);
    const withCup = await own('CARD', cup);
    // Emanet bardak ciroya girmez: menü ayarının satışa yazdığı işaret.
    await db.query(`UPDATE sale_items SET non_revenue=true WHERE sale_id=(SELECT t.sale_id FROM pos_deliveries d JOIN pos_tickets t ON t.id=d.ticket_id WHERE d.id=$1)`, [withCup]);
    await db.query(`UPDATE sales SET non_revenue_total=1001 WHERE id=(SELECT t.sale_id FROM pos_deliveries d JOIN pos_tickets t ON t.id=d.ticket_id WHERE d.id=$1)`, [withCup]);
    await a.platform();
    const remote = (await a.post('/pull', a.order({ platform: 'GETIR', externalId: 'g-1', courier: 'PLATFORM', orderType: 'DELIVERY', paymentChannel: 'ONLINE' }))).body.id;
    for (const step of ['approve', 'prepared', 'handover', 'deliver']) await a.act(remote, step);

    day = (await db.query(`SELECT DISTINCT business_date::text AS d FROM sales WHERE branch_id=$1`, [a.branchId])).rows[0].d;
    second = (await a.api.post('/branches').send({ businessId: a.businessId, name: 'İkinci şube' }).expect(201)).body.id;
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('kapanışta her kanalın çevrim içi, kapıda nakit ve kapıda kart tutarı ayrıdır, toplamı kanal toplamıdır', async () => {
    const { deliveries } = await form();
    expect(deliveries).toEqual([
      { channel: 'DELIVERY', label: 'Kendi paket servisi', count: 2, total: 11_001, online: 0, cash: 10_000, card: 1_001, net: 10_000 },
      { channel: 'GETIR', label: 'Getir', count: 1, total: 10_000, online: 10_000, cash: 0, card: 0, net: 10_000 },
    ]);
    for (const d of deliveries) expect(d.online + d.cash + d.card).toBe(d.total);
    const platforms = section(await report('channels'), 'Paket platformları').rows;
    for (const d of deliveries) expect(platforms.find((p: any) => p.label === d.channel)).toMatchObject({ net: d.net, receipts: d.count });
  });

  it('kapanış, kasa özeti, kanal raporu ve gün defteri aynı ciroyu ve KDV toplamını verir', async () => {
    const [closing, register, channels, ledger] = await Promise.all([form(), report('register'), report('channels'), report('ledger')]);
    const net = 20_000 + 3_333 + 10_000 + 6_666 - 3_333 + 10_000 + 10_000 + 10_000;
    expect(ledger.totals.net).toBe(net);
    // Kapanış kasadaki parayla karşılaştırılır: ciro dışı emanet bardak da içindedir.
    expect(closing.system.total).toBe(ledger.totals.receiptTotal);
    expect(closing.system.total).toBe(net + 1_001);
    expect(card(register, 'net')).toBe(net);
    expect(channels.totals.net).toBe(net);
    const tax = section(register, 'KDV dökümü');
    expect(tax.rows.map((r: any) => r.rate)).toEqual(['%10', '%20']);
    expect(sum(tax.rows, 'tax')).toBe(ledger.totals.tax);
    expect(sum(tax.rows, 'base')).toBe(ledger.totals.taxBase);
    expect(tax).toEqual(section(await report('ledger-day', { day }), 'KDV dökümü'));
    expect(register.sections[0].title).toBe('Gelir kaynakları');
  });

  it('iptal ve iade sebebine göre dökülür, toplamı özetteki tutardır', async () => {
    const r = await report('register');
    const reasons = section(r, 'Sebebe göre iptal ve iade').rows;
    expect(reasons).toEqual([
      { label: 'Müşteri ayrıldı', cancelledCount: 1, cancelled: 9_999, returnCount: 0, returns: 0 },
      { label: 'Müşteri iade etti', cancelledCount: 0, cancelled: 0, returnCount: 1, returns: 3_333 },
    ]);
    expect(sum(reasons, 'cancelled')).toBe(card(r, 'cancelled'));
    expect(sum(reasons, 'returns')).toBe(card(r, 'returns'));
  });

  it('kaydedilmeden vazgeçilen adisyon ve kalem iptal sayılmaz; gün içi raporda ayrı adla görünür', async () => {
    const [ledger, branches, register] = await Promise.all([report('ledger'), report('branches'), report('register')]);
    const x = (await a.t.get('/pos/reports/x').expect(200)).body;
    const xCard = (label: string) => x.cards.find((c: any) => c.label === label)?.value;
    // Bir gerçek iptal (99,99) ve bir iade (33,33).
    expect([xCard('İptal ve iade adedi'), xCard('İptal ve iade tutarı')]).toEqual([2, 9_999 + 3_333]);
    expect(xCard('Taslakta vazgeçilen')).toBe(2);
    expect(x.reasons.reduce((n: number, r: any) => n + r.quantity, 0)).toBe(1);
    expect([ledger.totals.cancelled, branches.totals.cancelled, card(register, 'cancelled')]).toEqual([9_999, 9_999, 9_999]);
    // Satış kaydı kalmaz; adisyon ve kimin vazgeçtiği satış ekranı kayıtlarında durur.
    const items = (await report('items', { deleted: 'yes' })).rows.filter((r: any) => r.status === 'Fişsiz taslak');
    expect(items).toEqual([expect.objectContaining({ name: 'Kola', quantity: 5, total: 0, deleted: true })]);
    expect((await db.query(`SELECT 1 FROM sales WHERE external_id=$1`, [draft.id])).rows).toEqual([]);
    expect((await db.query(`SELECT status, cancelled_by_name IS NOT NULL AS named, sale_id, total FROM pos_tickets WHERE id=$1`, [draft.id])).rows).toEqual([{ status: 'CANCELLED', named: true, sale_id: null, total: 16_665 }]);
    expect((await db.query(`SELECT type FROM pos_ticket_events WHERE ticket_id=$1 AND type='CANCEL_TICKET'`, [draft.id])).rows).toHaveLength(1);
  });

  it('"Ortalama hesap" her raporda iade öncesi satış tutarının fiş sayısına bölümüdür', async () => {
    const [branches, channels, tables, none, compare, days] = await Promise.all([report('branches'), report('channels'), report('tables'), report('tables-none'), report('day-compare', { day, day2: addDays(day, -1), until: '23:59' }), report('days-side', { days: day + ',' + addDays(day, -1) })]);
    const net = branches.totals.net, returns = 3_333;
    const all = Math.round((net + returns) / branches.totals.receipts);
    expect(branches.totals.avgBasket).toBe(all);
    expect(channels.totals.avg).toBe(all);
    for (const r of channels.rows) expect(r.avg).toBe(Math.round((r.net + (r.label === 'Gel-al' ? returns : 0)) / r.receipts));
    expect(card(tables, 'avg')).toBe(23_333);
    expect(card(none, 'avg')).toBe(Math.round((card(none, 'net') + returns) / card(none, 'receipts')));
    expect(compare.rows.find((r: any) => r.label === 'Ortalama hesap').a).toBe(all);
    expect(days.rows.find((r: any) => r.label === 'Ortalama hesap')['d_' + day]).toBe(all);
  });

  it('KDV göndermeyen kasada çok günlük kasa özeti gün defterinin KDV toplamını verir', async () => {
    // Her günün KDV'si ayrı yuvarlanır: 3 günde 10,03 TL %20 → 3 × 1,67; dönemin toplamından bir kez yuvarlanırsa 5,02.
    const from = addDays(day, -12), to = addDays(day, -10);
    for (const n of [-12, -11, -10]) await db.query(`WITH s AS (INSERT INTO sales (id, account_id, business_id, branch_id, source_id, external_id, sold_at, business_date, type, status, total, currency, order_type, updated_at)
        SELECT gen_random_uuid(), account_id, business_id, branch_id, source_id, 'dis-' || $2::text, $2::date + time '10:00', $2::date, 'SALE', 'COMPLETED', 1003, currency, 'TAKEAWAY', now() FROM sales WHERE branch_id=$1 LIMIT 1 RETURNING id, account_id)
      INSERT INTO sale_items (id, account_id, sale_id, name, quantity, unit_price, total, tax_rate_bp) SELECT gen_random_uuid(), account_id, id, 'Dış ürün', 1, 1003, 1003, 2000 FROM s`, [a.branchId, addDays(day, n)]);
    const [ledger, register, matrix] = await Promise.all([report('ledger', { from, to }), report('register', { from, to }), report('matrix', { from, to, dim: 'payment' })]);
    expect(ledger.totals).toMatchObject({ net: 3_009, tax: 3 * 167, taxBase: 3 * 836 });
    expect(section(register, 'KDV dökümü').rows).toEqual([{ rate: '%20', base: 3 * 836, tax: 3 * 167 }]);
    expect(card(register, 'tax')).toBe(ledger.totals.tax);
    expect(card(matrix, 'tax')).toBe(ledger.totals.tax);
  });

  it('serbest yazılmış yüzlerce sebep dökümü şişirmez, toplam değişmez', async () => {
    const d = addDays(day, -20);
    await db.query(`INSERT INTO sales (id, account_id, business_id, branch_id, source_id, external_id, sold_at, business_date, type, status, total, currency, cancel_note, updated_at)
      SELECT gen_random_uuid(), s.account_id, s.business_id, s.branch_id, s.source_id, 'iptal-' || n, $2::date + time '10:00', $2::date, 'SALE', 'CANCELLED', 100 + n, s.currency, 'Not ' || n, now()
      FROM (SELECT * FROM sales WHERE branch_id=$1 LIMIT 1) s, generate_series(1, 250) n`, [a.branchId, d]);
    const r = await report('register', { from: d, to: d });
    const rows = section(r, 'Sebebe göre iptal ve iade').rows;
    expect(rows).toHaveLength(201);
    expect(rows[200]).toMatchObject({ label: 'Diğer (50)', cancelledCount: 50 });
    expect(sum(rows, 'cancelled')).toBe(card(r, 'cancelled'));
    expect(sum(rows, 'cancelledCount')).toBe(250);
  });

  it('şube raporunda her platform ayrı sütundur, toplamı kanal raporuna eşittir', async () => {
    const [branches, channels] = await Promise.all([report('branches'), report('channels')]);
    const columns = branches.columns.filter((c: any) => c.key.startsWith('platform'));
    expect(columns.map((c: any) => [c.key, c.label]).sort()).toEqual([['platform_DELIVERY', 'Kendi paket servisi'], ['platform_GETIR', 'Getir']]);
    for (const p of section(channels, 'Paket platformları').rows) expect(branches.totals['platform_' + p.label]).toBe(p.net);
    expect(branches.rows.find((r: any) => r.branch === 'İkinci şube')).toMatchObject({ platform_DELIVERY: 0, platform_GETIR: 0 });
    const empty = await report('branches', { branchId: second });
    expect(empty.columns.filter((c: any) => c.key.startsWith('platform'))).toEqual([]);
  });

  it('yirmiden çok platformda kalanlar "Diğer" sütunundadır, toplam kanal raporuyla aynı kalır', async () => {
    const d = addDays(day, -30);
    await db.query(`INSERT INTO sales (id, account_id, business_id, branch_id, source_id, external_id, sold_at, business_date, type, status, total, currency, order_type, channel, updated_at)
      SELECT gen_random_uuid(), s.account_id, s.business_id, s.branch_id, s.source_id, 'kanal-' || n, $2::date + time '10:00', $2::date, 'SALE', 'COMPLETED', 2000000000 - n, s.currency, 'DELIVERY', 'Kanal ' || n, now()
      FROM (SELECT * FROM sales WHERE branch_id=$1 LIMIT 1) s, generate_series(1, 25) n`, [a.branchId, d]);
    const [branches, channels] = await Promise.all([report('branches', { from: d, to: d }), report('channels', { from: d, to: d })]);
    const columns = branches.columns.filter((c: any) => c.key.startsWith('platform'));
    expect(columns).toHaveLength(21);
    expect(columns[20]).toMatchObject({ key: 'platformOther', label: 'Diğer (5)' });
    expect(columns.reduce((n: number, c: any) => n + branches.totals[c.key], 0)).toBe(channels.totals.net);
    expect(channels.totals.net).toBe(25 * 2_000_000_000 - 325);
    const file = await a.api.get('/sales-reports/branches/export').query({ from: d, to: d, format: 'csv' }).set('Accept-Language', 'en').expect(200);
    expect(file.text).toContain('Other (5)');
  });

  it('bölüm kırılımı gün gün gelir, her günün toplamı gün defterine eşittir', async () => {
    const from = addDays(day, -2);
    const [r, ledger] = await Promise.all([report('matrix', { from, dim: 'section' }), report('ledger', { from })]);
    expect(r).toMatchObject({ bucket: 'day' });
    expect(r.columns[0]).toMatchObject({ key: 'label', label: 'Bölüm' });
    expect(r.rows.map((x: any) => x.label).sort()).toEqual(['Bölüm bilgisi yok', 'Örnek bölüm']);
    expect(r.rows.find((x: any) => x.label === 'Örnek bölüm')).toMatchObject({ ['b_' + day]: 23_333, ['b_' + from]: 0 });
    for (const d of [from, addDays(day, -1), day]) expect(sum(r.rows, 'b_' + d)).toBe(ledger.rows.find((x: any) => x.day === d)?.net ?? 0);
  });

  it('kırılım verilmezse aralığa göre seçilir ve yanıtta yazar', async () => {
    const of = async (slug: string, days: number, q: object = {}) => (await report(slug, { from: addDays(day, 1 - days), ...q })).bucket;
    for (const slug of ['matrix', 'covers', 'channels']) {
      expect([slug, await of(slug, 92), await of(slug, 93), await of(slug, 179), await of(slug, 180), await of(slug, 366)]).toEqual([slug, 'day', 'week', 'week', 'month', 'month']);
    }
    expect(await of('covers', 200, { bucket: 'day' })).toBe('day');
    expect(await of('matrix', 30, { bucket: 'month' })).toBe('month');
    // Açıkça gün istenirse matrisin 92 gün sınırı durur; ürün haftası ve gün başına sayfa gün kırılımıdır.
    await a.api.get('/sales-reports/matrix').query({ from: addDays(day, -92), to: day, bucket: 'day' }).expect(400);
    await a.api.get('/sales-reports/matrix').query({ from: addDays(day, -92), to: day, dim: 'product', weekly: 'yes' }).expect(400);
    await a.api.get('/sales-reports/matrix/export').query({ from: addDays(day, -92), to: day, sheets: 'day', format: 'xlsx' }).expect(400);
  });

  it('kanal raporu 366 gün, masa raporu ve geçmişi 731 gün açılır', async () => {
    const at = (slug: string, days: number, status: number) => a.api.get('/sales-reports/' + slug).query({ from: addDays(day, 1 - days), to: day }).expect(status);
    await at('channels', 366, 200);
    await at('channels', 367, 400);
    for (const slug of ['tables', 'tables-none', 'table-history']) {
      await at(slug, 731, 200);
      await at(slug, 732, 400);
    }
  });

  it('yetki: ciroyu görmeyen, başka şubenin ve başka hesabın kişisi bu rakamlara ulaşamaz', async () => {
    const staff = await a.kit.invite('Personel', [{ branchId: a.branchId }], 'Garson');
    const elsewhere = await a.kit.invite('Şube Müdürü', [{ branchId: second }], 'Öteki Müdür');
    const outsider = await signup(app, 'Başka hesap');
    for (const m of ['FINANCE', 'SALES', 'POS']) await as(app, outsider.token, outsider.accountId).put('/modules/' + m).send({ enabled: true }).expect(200);
    for (const [token, account] of [[staff.token, a.accountId], [elsewhere.token, a.accountId], [outsider.token, outsider.accountId]]) {
      const api = as(app, token, account);
      const q = { from: day, to: day, branchId: a.branchId };
      for (const slug of ['register', 'branches', 'channels', 'matrix']) expect([403, 404]).toContain((await api.get('/sales-reports/' + slug).query(q)).status);
      expect([403, 404]).toContain((await api.get('/finance/closings/form').query({ branchId: a.branchId, businessDate: day })).status);
    }
    const own = (await as(app, elsewhere.token, a.accountId).get('/sales-reports/branches').query({ from: day, to: day }).expect(200)).body;
    expect(own.rows.map((r: any) => r.branch)).toEqual(['İkinci şube']);
    expect(own.columns.filter((c: any) => c.key.startsWith('platform'))).toEqual([]);
  });
});
