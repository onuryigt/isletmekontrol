import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { defaults } from '../src/pos/delivery/settings';
import * as lists from '../src/pos/drawer/report-lists';
import { money } from '../src/pos/printing/receipt-render';
import { createTestApp, signup, testEnv } from './helpers';
import { deliveryKit, type DeliveryKit } from './pos-delivery-kit';
import { istDay, Pos5, pos5Setup } from './pos5-kit';

jest.setTimeout(240000);
const X = '/pos/reports/x';
const lines = (job: { document: { lines: { text?: string }[] } }) => job.document.lines.map(l => l.text ?? '').join('\n');

describe('ürün satış listesi ve fişi', () => {
  let k: Pos5;
  const id: Record<string, string> = {};
  let printer: string;
  const jobs = async () => (await k.db.query(`SELECT id, document, dedupe_key FROM pos_print_jobs WHERE branch_id = $1 AND kind = 'REPORT' ORDER BY created_at`, [k.A.branchId])).rows;
  const moves = async () => (await k.db.query(`SELECT count(*)::int AS n FROM pos_cash_movements WHERE branch_id = $1 AND kind = 'X'`, [k.A.branchId])).rows[0].n;
  const read = async (query = 'scope=branch') => (await k.M().get(`${X}?${query}`).expect(200)).body;
  const body = (extra: object = {}) => ({ clientRequestId: randomUUID(), sections: ['PRODUCTS'], scope: 'branch', ...extra });
  const print = (data: object, status = 200) => k.M().post(X + '/print').send(data).expect(status);
  const find = (report: any, category: string, name: string) => report.products.categories.find((c: any) => c.name === category)?.products.find((p: any) => p.name === name);
  const balanced = (report: any) => {
    const { items, returned, service, nonRevenue, revenue, difference } = report.products.reconcile;
    expect(difference).toBe(0);
    expect(revenue).toBe(report.revenue);
    expect(items - returned + service - nonRevenue).toBe(revenue);
  };
  const add = (t: any, menuItemId: string, extra: object = {}, by = k.M()) => k.kit.cmd(by, t, { type: 'ADD_ITEM', menuItemId, quantity: 1, ...extra }).then(r => r.ticket);
  const pay = (t: any, by = k.M(), extra: object = {}) => k.kit.cmd(by, t, { type: 'PAY', paymentMethodId: k.methods.card.id, ...extra }).then(r => r.ticket);
  const open = (by = k.M()) => k.ticketWith(by, [], false);

  beforeAll(async () => {
    k = await pos5Setup('Ürün listesi');
    const { A } = k, api = k.kit.api(A), { businessId } = A;
    const make = async (path: string, data: object) => (await api.post(path).send({ businessId, ...data }).expect(201)).body.id as string;
    id.kahve = await make('/pos/menu/categories', { name: 'Kahve' });
    id.kuru = await make('/pos/menu/categories', { name: 'Kuru yemiş' });
    id.depozito = await make('/pos/menu/categories', { name: 'Depozito', kind: 'EXCLUDED' });
    const item = (name: string, price: number, extra: object = {}) => make('/pos/menu/items', { name, price, taxRateBp: 1000, ...extra });
    id.latte = await item('Latte', 9000, { menuCategoryId: id.kahve });
    id.mocha = await item('Mocha', 8000, { menuCategoryId: id.kahve });
    id.kayisi = await item('Kuru kayısı', 42000, { menuCategoryId: id.kuru, saleUnit: 'KG' });
    id.sise = await item('Şişe depozitosu', 500, { menuCategoryId: id.depozito });
    id.set = await item('Öğle menüsü', 11000, { kind: 'SET' });
    await make('/pos/option-groups', { name: 'Süt', minSelect: 0, maxSelect: 2, options: [{ name: 'Yulaf sütü', priceDelta: 1000 }, { name: 'Tarçın', priceDelta: 0 }] });
    await make('/pos/option-groups', { name: 'Boy', kind: 'PORTION', minSelect: 1, maxSelect: 1, options: [{ name: 'Küçük', priceDelta: 0, isDefault: true }, { name: 'Büyük', priceDelta: 1500 }] });
    const groups = (await api.get('/pos/option-groups').query({ businessId }).expect(200)).body;
    const list = groups.items ?? groups.groups ?? groups;
    for (const g of list) for (const o of g.options) id[o.name] = o.id;
    const group = (name: string) => list.find((g: any) => g.name === name).id;
    id.boy = group('Boy');
    await api.put(`/pos/menu/items/${id.latte}/option-groups`).send({ groupIds: [group('Boy'), group('Süt')] }).expect(200);
    id.slot = await make('/pos/set-slots', { name: 'İçecek', items: [{ menuItemId: k.items.cay }] });
    id.slot2 = await make('/pos/set-slots', { name: 'Ana', items: [{ menuItemId: k.items.kebap }] });
    await api.put(`/pos/menu/items/${id.set}/set-slots`).send({ slots: [{ slotId: id.slot }, { slotId: id.slot2 }] }).expect(200);
    await api.put('/pos/ops/policy').send({ businessId, serviceChargeType: 'PERCENT', serviceChargeValue: 1000, serviceChargeAuto: false,
      serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false }).expect(200);
  });
  afterAll(async () => k?.close());

  it('satış yokken liste boş gelir; yazıcı yoksa ve kayıt yoksa ne iş ne hareket oluşur', async () => {
    const empty = await read();
    expect(empty.applied).toEqual({ scope: 'branch', memberName: null, terminalName: null });
    const unit = { currency: 'TRY', currencies: ['TRY'] };
    expect(empty.products).toEqual({ ...unit, currencyTotals: [], pieces: 0, kg: 0, categories: [], reconcile: { items: 0, returned: 0, service: 0, nonRevenue: 0, revenue: 0, difference: 0 } });
    expect(empty.couriers).toEqual({ ...unit, rows: [], totals: { currencyTotals: [], delivered: 0, total: 0, cash: 0, card: 0, online: 0, returnedTotal: 0, failed: 0, active: 0, cashOnHand: 0, cashHandedOver: 0 } });
    const before = await moves();
    expect((await print(body(), 400)).body.code).toBe('POS_NO_BILL_PRINTER');
    printer = (await k.kit.api(k.A).post('/pos/printers').send({ branchId: k.A.branchId, name: 'Kasa', connection: 'CLOUD', isDefault: true }).expect(201)).body.id;
    expect((await print(body({ sections: ['PRODUCTS', 'COURIERS'] }), 422)).body).toMatchObject({ code: 'POS_REPORT_EMPTY', message: 'Bu aralıkta yazdırılacak kayıt yok.' });
    expect(await jobs()).toEqual([]);
    expect(await moves()).toBe(before);
    expect((await print(body({ sections: ['SUMMARY'] }))).body).toMatchObject({ duplicate: false, printerName: 'Kasa', language: 'tr' });
    expect(await moves()).toBe(before + 1);
  });

  it('seçenek, boy, set menü, tartılı, ikram, ciro dışı ve servis ücreti ciroya bağlanır', async () => {
    let t = await open();
    t = await add(t, id.latte, { quantity: 2, options: [{ optionId: id['Büyük'], quantity: 1 }, { optionId: id['Yulaf sütü'], quantity: 1 }, { optionId: id['Tarçın'], quantity: 1 }] });
    t = await add(t, id.latte, { options: [{ optionId: id['Küçük'], quantity: 1 }] });
    t = await add(t, id.set, { components: [{ slotId: id.slot, menuItemId: k.items.cay }, { slotId: id.slot2, menuItemId: k.items.kebap }] });
    t = await add(t, id.kayisi, { quantity: 0.35 });
    t = await add(t, id.sise);
    t = await add(t, k.items.tatli);
    const treat = t.lines.find((l: any) => l.menuItemId === k.items.tatli);
    t = (await k.kit.cmd(k.M(), t, { type: 'TREAT', lineId: treat.id, reason: 'İşletme ikramı' })).ticket;
    t = (await k.kit.cmd(k.M(), t, { type: 'SERVICE_CHARGE', serviceCharge: 'APPLY' })).ticket;
    t = await pay(t);
    expect(t.status).toBe('PAID');
    const r = await read();
    balanced(r);
    expect(r.products.reconcile).toMatchObject({ nonRevenue: 500, returned: 0 });
    expect(r.products.reconcile.service).toBeGreaterThan(0);
    expect(find(r, 'Kahve', 'Latte')).toMatchObject({ quantity: 3, total: 32000, net: 32000, unit: 'PIECE' });
    expect(find(r, 'Kahve', 'Latte').options).toEqual(expect.arrayContaining([
      { group: 'Boy', name: 'Büyük', quantity: 2, total: 0 }, { group: 'Boy', name: 'Küçük', quantity: 1, total: 0 },
      { group: 'Süt', name: 'Yulaf sütü', quantity: 2, total: 2000 }, { group: 'Süt', name: 'Tarçın', quantity: 2, total: 0 },
    ]));
    expect(find(r, 'Kuru yemiş', 'Kuru kayısı')).toMatchObject({ unit: 'KG', quantity: 0.35, total: 14700 });
    expect(find(r, 'Kategorisiz', 'Tatlı')).toMatchObject({ quantity: 1, treatQuantity: 1, total: 0 });
    expect(find(r, 'Kategorisiz', 'Çay').total + find(r, 'Kategorisiz', 'Kebap').total).toBe(11000);
    expect(find(r, 'Kategorisiz', 'Öğle menüsü')).toBeUndefined();
    expect(r.products).toMatchObject({ pieces: 7, kg: 0.35 });
    expect(JSON.stringify(r.products)).not.toContain('seçeneği');
    id.ticket = t.id;
  });

  it('kısmi ve servis paylı tam iade, stoğa alınmayan gerçek adet ve dünkü ürünün bugünkü iadesi', async () => {
    let t = await k.ticketWith(k.M(), [[k.items.kebap, 3], [k.items.cay, 2]], false);
    t = (await k.kit.cmd(k.M(), t, { type: 'SERVICE_CHARGE', serviceCharge: 'APPLY' })).ticket;
    t = await pay(t);
    const kebap = t.lines.find((l: any) => l.menuItemId === k.items.kebap);
    const before = find(await read(), 'Kategorisiz', 'Kebap');
    t = (await k.kit.cmd(k.M(), t, { type: 'REFUND', lines: [{ lineId: kebap.id, quantity: 1 }], reason: 'Ürün hatalı', restock: false })).ticket;
    let r = await read();
    balanced(r);
    expect(find(r, 'Kategorisiz', 'Kebap')).toMatchObject({ quantity: before.quantity, returnedQuantity: before.returnedQuantity + 1 });
    t = (await k.kit.cmd(k.M(), t, { type: 'REFUND', reason: 'Hatalı tahsilat', restock: false })).ticket;
    r = await read();
    balanced(r);
    expect(find(r, 'Kategorisiz', 'Kebap')).toMatchObject({ quantity: before.quantity, returnedQuantity: 3 });
    expect(find(r, 'Kategorisiz', 'Çay').returnedQuantity).toBe(2);
    // Ürün iadesi yalnız ürünlerdir; servis ücretinin iadesi servis satırından düşer.
    const service = t.refunds.reduce((a: number, x: any) => a + x.service, 0);
    expect(service).toBe(9_400);
    expect(r.products.reconcile.returned).toBe(t.refundedTotal - service);

    let old = await k.ticketWith(k.M(), [[id.mocha, 1]], false);
    old = await pay(old);
    await k.db.query(`UPDATE pos_tickets SET closed_at = closed_at - interval '1 day' WHERE id = $1`, [old.id]);
    await k.db.query(`UPDATE sales SET sold_at = sold_at - interval '1 day' WHERE external_id = $1`, [old.id]);
    expect(find(await read(), 'Kahve', 'Mocha')).toBeUndefined();
    await k.kit.cmd(k.M(), old, { type: 'REFUND', reason: 'Hatalı tahsilat' });
    r = await read();
    balanced(r);
    expect(find(r, 'Kahve', 'Mocha')).toMatchObject({ quantity: 0, total: 0, returnedQuantity: 1, returnedTotal: 8000, net: -8000 });
  });

  it('iki kasiyerin böldüğü fiş ikisinde de tam görünür; "Vardiyam" kendi kişisini yazar', async () => {
    const before = await read(`scope=branch&memberId=${k.cashier.membershipId}`);
    expect(before.applied).toEqual({ scope: 'branch', memberName: 'Ali Kasa', terminalName: null });
    expect(before.products.categories).toEqual([]);
    const manager = `scope=branch&memberId=${k.manager.membershipId}`;
    const earlier = await read(manager);
    let t = await k.ticketWith(k.W(), [[k.items.cay, 2]], false);
    t = await pay(t, k.W(), { mode: 'AMOUNT', amount: 1000 });
    await k.W().post(`/pos/tickets/${t.id}/unlock`).expect(200);
    t = await pay((await k.M().get('/pos/tickets/' + t.id).expect(200)).body.ticket ?? (await k.M().get('/pos/tickets/' + t.id).expect(200)).body);
    expect(t.status).toBe('PAID');
    const ali = await read(`scope=branch&memberId=${k.cashier.membershipId}`);
    balanced(ali);
    expect(find(ali, 'Kategorisiz', 'Çay')).toMatchObject({ quantity: 2, total: 4000 });
    // Fişi açan değil tahsil edenler sayılır: yönetici açmadığı fişi de listesinde görür.
    const later = await read(manager);
    expect(find(later, 'Kategorisiz', 'Çay').quantity).toBe(find(earlier, 'Kategorisiz', 'Çay').quantity + 2);
    expect(later.revenue).toBe(earlier.revenue + 4000);
    const mine = await read('scope=shift');
    balanced(mine);
    expect(mine.applied).toEqual({ scope: 'shift', memberName: 'Mine Müdür', terminalName: null });
    expect(find(mine, 'Kategorisiz', 'Çay').quantity).toBeGreaterThanOrEqual(2);
    expect(mine.couriers.rows).toEqual([]);
  });

  it('terminal süzgeci yalnız o terminalin fişini verir ve adını yazar', async () => {
    const other = await k.kit.pairedTerminal(k.A, k.A.branchId, 'Bar');
    const session = await k.kit.login(other.deviceToken, k.manager.membershipId, '8642');
    const T = k.kit.terminal(other.deviceToken, session);
    let t = await k.ticketWith(T, [[k.items.buyuk, 1]], false);
    t = await pay(t, T);
    const terminalId = (await k.db.query(`SELECT terminal_id FROM pos_tickets WHERE id = $1`, [t.id])).rows[0].terminal_id;
    id.bar = terminalId;
    const r = await read(`scope=branch&terminalId=${terminalId}`);
    balanced(r);
    expect(r.applied.terminalName).toBe('Bar');
    expect(r.products.categories.map((c: any) => c.products.map((p: any) => p.name))).toEqual([['Büyük masa']]);
    expect(r.couriers.totals).toMatchObject({ cashOnHand: null, cashHandedOver: null });
  });

  it('taşınan ürün satıldığı kategoride kalır, yeni satışı yeni kategoride açılır', async () => {
    await k.kit.api(k.A).patch(`/pos/menu/items/${id.latte}`).send({ menuCategoryId: id.kuru }).expect(200);
    await pay(await add(await open(), id.latte, { options: [{ optionId: id['Küçük'], quantity: 1 }] }));
    const r = await read();
    balanced(r);
    expect(find(r, 'Kahve', 'Latte').quantity).toBe(3);
    expect(find(r, 'Kuru yemiş', 'Latte')).toMatchObject({ quantity: 1, total: 9000 });
  });

  it('ödemeden önce kaldırılan satırın seçenekleri sayılmaz', async () => {
    const options = [{ optionId: id['Büyük'], quantity: 1 }, { optionId: id['Tarçın'], quantity: 1 }];
    let t = await add(await open(), k.items.cay);
    const before = (await read()).products;
    t = await add(t, id.latte, { quantity: 5, options });
    const root = t.lines.find((l: any) => l.menuItemId === id.latte);
    t = (await k.kit.cmd(k.M(), t, { type: 'REMOVE_LINE', lineId: root.id })).ticket;
    await pay(t);
    const removed = await k.db.query(`SELECT count(*)::int AS n FROM pos_ticket_lines WHERE parent_line_id = $1 AND removed_at IS NOT NULL`, [root.id]);
    expect(removed.rows[0].n).toBe(2);
    const { products } = await read();
    const latte = (list: any) => list.categories.flatMap((c: any) => c.products.filter((x: any) => x.name.startsWith('Latte')).map((x: any) => [c.name, x]));
    expect(latte(products)).toEqual(latte(before));
    expect(products.pieces).toBe(before.pieces + 1);
  });

  it('eski fişin iki boyu bugün iade edilince ürün boysuz adıyla tek satırdır', async () => {
    const { businessId } = k.A, api = k.kit.api(k.A);
    const item = (await api.post('/pos/menu/items').send({ businessId, name: 'Filtre', price: 9000, taxRateBp: 1000 }).expect(201)).body.id;
    await api.put(`/pos/menu/items/${item}/option-groups`).send({ groupIds: [id.boy] }).expect(200);
    let t = await open();
    for (const size of ['Küçük', 'Büyük']) t = await add(t, item, { options: [{ optionId: id[size], quantity: 1 }] });
    t = await pay(t);
    await k.db.query(`UPDATE pos_tickets SET closed_at = closed_at - interval '3 days' WHERE id = $1`, [t.id]);
    await k.db.query(`UPDATE sales SET sold_at = sold_at - interval '3 days' WHERE external_id = $1`, [t.id]);
    await k.kit.cmd(k.M(), t, { type: 'REFUND', reason: 'Hatalı tahsilat' });
    const rows = (r: any) => r.products.categories.flatMap((c: any) => c.products).filter((x: any) => x.name.startsWith('Filtre'));
    const today = await read();
    balanced(today);
    expect(rows(today)).toEqual([{ name: 'Filtre', unit: 'PIECE', quantity: 0, treatQuantity: 0, total: 0, returnedQuantity: 2, returnedTotal: 19500, net: -19500, options: [] }]);
    const all = await read(`scope=branch&from=${istDay(5)}T00:00&to=${istDay(-1)}T00:00`);
    balanced(all);
    expect(rows(all)).toEqual([expect.objectContaining({ name: 'Filtre', quantity: 2, total: 19500, returnedQuantity: 2, net: 0,
      options: [{ group: 'Boy', name: 'Büyük', quantity: 1, total: 0 }, { group: 'Boy', name: 'Küçük', quantity: 1, total: 0 }] })]);
  });

  it('panel aynı listeleri verir', async () => {
    // Dünkü fiş de bugünkü iadesi de aralıkta: süzgeç şube saatiyle gider.
    const range = { from: istDay(2) + 'T00:00', to: istDay(-1) + 'T00:00' };
    const stats = (await k.kit.api(k.A).get(`/pos-admin/drawers/${k.A.branchId}`).query(range).expect(200)).body.stats;
    const r = await read(`scope=branch&from=${range.from}&to=${range.to}`);
    balanced(r);
    expect(find(r, 'Kahve', 'Mocha')).toMatchObject({ quantity: 1, returnedQuantity: 1, net: 0 });
    expect(stats.products).toEqual(r.products);
    expect(stats.couriers).toEqual(r.couriers);
    expect(stats).not.toHaveProperty('applied');
    for (const filter of [{ terminalId: id.bar }, { memberId: k.cashier.membershipId }] as Record<string, string>[]) {
      const query = { ...range, ...filter };
      const own = (await k.kit.api(k.A).get(`/pos-admin/drawers/${k.A.branchId}`).query(query).expect(200)).body.stats;
      const same = await read(new URLSearchParams({ scope: 'branch', ...query }).toString());
      expect(own.products).toEqual(same.products);
      expect(own.products).not.toEqual(stats.products);
      expect(own.couriers).toEqual(same.couriers);
      expect(own.couriers.totals.cashOnHand).toBe(filter.terminalId ? null : 0);
    }
  });

  it('fiş ekrandaki süzgeçle basılır: ciro, kapsam satırları ve ortak fiş notu', async () => {
    const note = 'Birden çok kişinin tahsil ettiği fiş her kişinin listesinde tam görünür.';
    const cases: [Record<string, string>, string[], boolean][] = [
      [{ scope: 'branch' }, ['Bütün şube'], false],
      [{ scope: 'branch', from: istDay(1) + 'T00:00', to: istDay(0) + 'T00:00' }, ['Bütün şube'], false],
      [{ scope: 'branch', terminalId: id.bar }, ['Bütün şube', 'Terminal: Bar'], false],
      [{ scope: 'branch', memberId: k.cashier.membershipId }, ['Bütün şube', 'Personel: Ali Kasa'], true],
      [{ scope: 'shift', memberId: k.cashier.membershipId }, ['Vardiya: Ali Kasa'], true],
      [{ scope: 'shift', terminalId: id.bar }, ['Vardiya: Mine Müdür', 'Terminal: Bar'], true],
      [{ scope: 'shift' }, ['Vardiya: Mine Müdür'], true],
    ];
    const revenues = [];
    for (const [filter, scope, shared] of cases) {
      const screen = await read(new URLSearchParams(filter).toString());
      const { jobId } = (await print(body({ ...filter, sections: ['SUMMARY', 'PRODUCTS'] }))).body;
      const out = lines((await jobs()).find(j => j.id === jobId));
      const totals = out.split('\n').filter(l => /^Ciro +\S+$/.test(l)).map(l => l.replace(/^Ciro +/, ''));
      expect(totals).toEqual([money(screen.revenue)]);
      const heads = out.split('\n').filter(l => /^(Bütün şube|Vardiya: .*|Personel: .*|Terminal: .*)$/.test(l));
      expect(heads).toEqual(scope);
      expect(out.replace(/\s+/g, ' ').includes(note)).toBe(shared);
      revenues.push(screen.revenue);
    }
    expect(new Set(revenues.slice(0, 4)).size).toBe(4);
  });

  it('fiş bir kez basılır: yinelenen ve eşzamanlı aynı istek aynı işi döndürür', async () => {
    const [count, moved] = [(await jobs()).length, await moves()];
    const data = body({ sections: ['PRODUCTS', 'SUMMARY'] });
    const first = (await print(data)).body;
    expect(first).toEqual({ clientRequestId: data.clientRequestId, jobId: expect.any(String), status: expect.any(String), duplicate: false, printerName: 'Kasa', language: 'tr' });
    await pay(await k.ticketWith(k.M(), [[k.items.cay, 1]], false));
    expect((await print(data)).body).toMatchObject({ jobId: first.jobId, duplicate: true, printerName: 'Kasa' });
    const same = body();
    const both = (await Promise.all([print(same), print(same)])).map(r => r.body);
    expect(both.map(r => r.duplicate).sort()).toEqual([false, true]);
    expect(both[0].jobId).toBe(both[1].jobId);
    const all = await jobs();
    expect(all).toHaveLength(count + 2);
    expect(await moves()).toBe(moved + 2);
    const job = all.find(j => j.id === first.jobId);
    expect(job.dedupe_key).toBe('req:' + data.clientRequestId);
    const out = lines(job);
    for (const text of ['X · Ara rapor', 'Bütün şube', 'Mine Müdür', 'Ürün satışları', 'Yulaf sütü', 'Depozito']) expect(out).toContain(text);
  });

  it('seçilen kategori, dil, seçenek ve 58 mm yazıcı fişe işler', async () => {
    await k.db.query(`UPDATE pos_printers SET columns = 32 WHERE id = $1`, [printer]);
    const sent = (await print(body({ scope: 'shift', categories: ['Kahve', 'Bilinmeyen'], options: false, language: 'ru', from: null, to: null, memberId: null, terminalId: null }))).body;
    expect(sent.language).toBe('en');
    const { document } = (await jobs()).find(j => j.id === sent.jobId);
    expect(document.columns).toBe(32);
    const out = lines({ document });
    for (const text of ['Sales report', 'Shift: Mine Müdür', 'Category: Kahve', '3 x Latte', 'Whole list']) expect(out).toContain(text);
    for (const text of ['Yulaf', 'Çay', 'Tarçın']) expect(out).not.toContain(text);
    expect((await print(body({ categories: ['Bilinmeyen'] }), 422)).body.code).toBe('POS_REPORT_EMPTY');
  });

  it('600 satırı aşan fiş basılmaz, kısaltmanın yolu yazılır', async () => {
    const [count, moved] = [(await jobs()).length, await moves()];
    await k.db.query(`INSERT INTO sale_items (id, account_id, sale_id, product_key, name, category, quantity, unit_price, total, gross_total)
      SELECT gen_random_uuid(), s.account_id, s.id, 'uzun-' || n, 'Uzun ' || n, 'Çok', 1, 0, 0, 0 FROM sales s, generate_series(1, 700) n WHERE s.external_id = $1`, [id.ticket]);
    const res = (await print(body(), 422)).body;
    expect(res).toMatchObject({ code: 'POS_REPORT_TOO_LONG', limit: 600 });
    expect(res.lines).toBeGreaterThan(700);
    expect(res.message).toBe(`Liste bir fiş için çok uzun (${res.lines} satır, en çok 600). Kategori seçin ya da seçenekleri kapatın.`);
    expect((await jobs()).length).toBe(count);
    expect(await moves()).toBe(moved);
    await print(body({ categories: ['Kahve'] }));
    // Sınır dahildir: 601 satır basılmaz, 600 satır basılır.
    const trim = (n: number) => k.db.query(`DELETE FROM sale_items WHERE id IN (SELECT id FROM sale_items WHERE category = 'Çok' LIMIT $1)`, [n]);
    await trim(res.lines - 601);
    expect((await print(body(), 422)).body).toMatchObject({ code: 'POS_REPORT_TOO_LONG', lines: 601 });
    await trim(1);
    const { jobId } = (await print(body())).body;
    expect((await jobs()).find(j => j.id === jobId).document.lines).toHaveLength(600);
  });

  it('fiş kasanın kendi yazıcısına gider, eski yazdırma yolu çalışır', async () => {
    const api = k.kit.api(k.A), { branchId } = k.A;
    const own = (await api.post('/pos/printers').send({ branchId, name: 'Kendi yazıcısı', connection: 'CLOUD' }).expect(201)).body.id;
    const terminalId = (await k.db.query(`SELECT terminal_id FROM pos_tickets WHERE id = $1`, [id.ticket])).rows[0].terminal_id;
    await api.put('/pos/printer-terminals/' + terminalId).send({ branchId, billPrinterId: own, printBridgeId: null, paymentDrawerEnabled: true }).expect(200);
    expect((await print(body({ sections: ['SUMMARY'] }))).body.printerName).toBe('Kendi yazıcısı');
    const old = await read('scope=branch&print=yes');
    expect(lines((await jobs()).find(j => j.id === old.job.id))).not.toContain('Ürün satışları');
  });

  it('vardiya devrinden sonra "Vardiyam" yalnız devirden sonraki ürünleri verir', async () => {
    const drawer = (await k.M().get('/pos/day-end').expect(200)).body.id;
    const [{ cashier_id }] = (await k.db.query(`SELECT cashier_id FROM pos_drawer_sessions WHERE branch_id = $1 AND closed_at IS NULL`, [k.A.branchId])).rows;
    const next = cashier_id === k.manager.membershipId ? k.cashier : k.manager;
    await k.M().post(`/pos/drawers/${drawer}/movements`).send({ kind: 'HANDOVER', reason: 'Devir', cashierId: next.membershipId }).expect(200);
    expect((await read('scope=shift')).products.categories).toEqual([]);
    await pay(await k.ticketWith(k.M(), [[k.items.kebap, 1]], false));
    const r = await read('scope=shift');
    balanced(r);
    expect(r.products).toMatchObject({ pieces: 1, reconcile: { revenue: 30000 } });
  });

  it('bozuk istek, yetkisiz kişi, başka şube ve başka hesap', async () => {
    for (const bad of [{ clientRequestId: 'x' }, { sections: [] }, { sections: ['PRODUCTS', 'PRODUCTS'] }, { sections: ['Z'] }, { scope: undefined }, { scope: 'day' },
      { language: 'xx' }, { memberId: 'x' }, { categories: ['a'.repeat(201)] }, { categories: Array(51).fill('a') }, { sessionId: randomUUID() }]) await print(body(bad), 400);
    await k.W().get(X).expect(403);
    const denied = await k.W().post(X + '/print').send(body()).expect(403);
    expect(denied.body.message).toBe((await k.W().get(X).expect(403)).body.message);
    // Aynı istek kimliği başka şubenin işini göstermez.
    const branch = (await k.kit.api(k.A).post('/branches').send({ businessId: k.A.businessId, name: 'İkinci şube' }).expect(201)).body;
    await k.kit.api(k.A).post('/pos/printers').send({ branchId: branch.id, name: 'Diğer', connection: 'CLOUD', isDefault: true }).expect(201);
    const admin = await k.kit.invite('Şube Müdürü', [{ branchId: branch.id }], 'Efe Diğer');
    await k.kit.api(k.A).put(`/pos/staff/${admin.membershipId}/pin`).send({ pin: '9753' }).expect(200);
    const paired = await k.kit.pairedTerminal(k.A, branch.id, 'Diğer kasa');
    const T = k.kit.terminal(paired.deviceToken, await k.kit.login(paired.deviceToken, admin.membershipId, '9753'));
    const mine = body({ sections: ['SUMMARY'] });
    const { jobId } = (await print(mine)).body;
    const foreign = await T.post(X + '/print').send(mine).expect(400);
    expect(JSON.stringify(foreign.body)).not.toContain(jobId);
    expect((await T.get(X + '?scope=branch').expect(200)).body.products.categories).toEqual([]);
    const stranger = await signup(k.app, 'Yabancı kasa');
    await k.kit.api(stranger, stranger).put('/modules/POS').send({ enabled: true }).expect(200);
    await k.kit.api(stranger, stranger).get('/pos-admin/drawers/' + k.A.branchId).expect(404);
  });

  it('gün sonu kapanışı listeleri hesaplamaz: liste hatası Z almayı durduramaz', async () => {
    const spy = jest.spyOn(lists, 'reportLists').mockRejectedValue(new Error('liste hatası'));
    try {
      await k.M().get(X + '?scope=branch').expect(500);
      const { sessionId } = (await k.M().get('/pos/day-end').expect(200)).body;
      const [{ id: open }] = (await k.db.query(`SELECT id FROM pos_drawer_sessions WHERE branch_id = $1 AND closed_at IS NULL`, [k.A.branchId])).rows;
      spy.mockClear();
      const done = await k.M().post('/pos/day-end').send({ sessionId: sessionId ?? open, cash: 0, banks: [], mobile: 0, carryOver: 0, reason: 'Deneme sayımı', print: true }).expect(200);
      expect(done.body.job.id).toBeTruthy();
      expect(spy).not.toHaveBeenCalled();
      expect(lines((await jobs()).find(j => j.id === done.body.job.id))).not.toContain('Ürün satışları');
    } finally { spy.mockRestore(); }
  });
});

describe('kurye özeti', () => {
  let app: INestApplication, a: DeliveryKit, db: Client;
  const report = async (query = 'scope=branch') => (await a.t.get(`${X}?${query}`).expect(200)).body;
  const reason = 'Müşteri vazgeçti';
  const create = async (extra: object = {}) => {
    const { id } = (await a.post('/orders', a.order({ ...await a.address(), orderType: 'DELIVERY', ...extra }))).body;
    await a.act(id, 'approve', { minutes: 15 });
    await a.act(id, 'prepared');
    return id as string;
  };
  const deliver = async (extra: object, call?: object) => {
    const id = await create(extra);
    if (call) await a.act(id, 'call', call);
    await a.act(id, 'handover');
    await a.act(id, 'deliver');
    return id;
  };
  beforeAll(async () => {
    app = await createTestApp();
    a = await deliveryKit(app);
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('üye, dış kurye, platform ve kuryesiz teslimat; açık ve kapalı vardiya, iade, süzgeç ve fiş', async () => {
    // Kuryesiz paket ve gel-al: atama kapalı.
    await deliver({ paymentChannel: 'CARD' });
    const pickup = (await a.post('/orders', a.order())).body.id;
    await a.act(pickup, 'approve', { minutes: 10 });
    await a.act(pickup, 'prepared');
    await a.act(pickup, 'deliver');
    await a.platform({ platform: 'MAXIJETT', remoteBranch: 'ORNEK' });
    await deliver({ courier: 'MAXIJETT', paymentChannel: 'ONLINE', confirmedOnlineKurus: 10000 }, {});
    const byPlatform = await deliver({});
    await db.query(`UPDATE pos_deliveries SET courier = 'PLATFORM' WHERE id = $1`, [byPlatform]);

    const { membershipId } = a;
    await a.save('/settings', { ...defaults.branch, assign: true, couriers: [membershipId] });
    let shift = (await a.post('/shift/open', { membershipId })).body;
    const paid = await deliver({}, { shiftId: shift.id });
    const failed = await create();
    await a.act(failed, 'call', { shiftId: shift.id });
    await a.act(failed, 'handover');
    await a.act(failed, 'fail', { reason });
    await a.post('/shift/close', { membershipId });
    let r = await report();
    expect(r.couriers.rows.map((x: any) => [x.kind, x.index, x.name])).toEqual([
      ['MEMBER', 1, 'Deneme Müdürü'], ['CARRIER', 2, 'MaxiJett'], ['PLATFORM', 3, 'Platform kuryesi'], ['UNASSIGNED', 4, 'Kurye seçilmemiş']]);
    expect(r.couriers.rows[0]).toEqual({ kind: 'MEMBER', index: 1, name: 'Deneme Müdürü', delivered: 1, total: 10000, cash: 10000, card: 0, online: 0, returnedTotal: 0,
      failed: 1, active: 0, averageMinutes: expect.any(Number), cashOnHand: 0, cashHandedOver: 10000 });
    expect(r.couriers.rows[1]).toMatchObject({ online: 10000, cashOnHand: null, cashHandedOver: null });
    expect(r.couriers.rows[3]).toMatchObject({ card: 10000, cash: 0 });
    expect(JSON.stringify(r.couriers)).not.toContain(membershipId);
    // Gel-al kurye özetine girmez ama ürün listesindedir.
    expect(r.couriers.totals).toMatchObject({ delivered: 4, total: 40000 });
    expect(r.products).toMatchObject({ pieces: 5, reconcile: { revenue: 50000, difference: 0 } });

    shift = (await a.post('/shift/open', { membershipId })).body;
    await deliver({}, { shiftId: shift.id });
    const road = await create();
    await a.act(road, 'call', { shiftId: shift.id });
    const ticketId = (await db.query(`SELECT ticket_id FROM pos_deliveries WHERE id = $1`, [paid])).rows[0].ticket_id;
    // Paket adisyonu bugün satış ekranından iade edilemez; iade kaydı kanal alanı geçici boşaltılarak üretilir.
    const { channel } = (await db.query(`SELECT channel FROM pos_tickets WHERE id = $1`, [ticketId])).rows[0];
    await db.query(`UPDATE pos_tickets SET channel = NULL WHERE id = $1`, [ticketId]);
    const got = (await a.t.get('/pos/tickets/' + ticketId).expect(200)).body;
    await a.kit.cmd(a.t, got.ticket ?? got, { type: 'REFUND', reason: 'Hatalı tahsilat' });
    await db.query(`UPDATE pos_tickets SET channel = $2 WHERE id = $1`, [ticketId, channel]);
    r = await report();
    expect(r.couriers.rows[0]).toMatchObject({ delivered: 2, total: 20000, returnedTotal: 10000, active: 1, cashOnHand: 10000, cashHandedOver: 10000 });
    const person = await report(`scope=branch&memberId=${membershipId}`);
    expect(person.couriers.rows.map((x: any) => x.kind)).toEqual(['MEMBER']);
    // "Vardiyam" görünümünün kendi kişisi kurye bölümünü daraltmaz.
    expect((await report('scope=shift')).couriers.rows).toHaveLength(4);
    const terminalId = (await db.query(`SELECT terminal_id FROM pos_tickets WHERE id = $1`, [ticketId])).rows[0].terminal_id;
    const filtered = await report(`scope=branch&terminalId=${terminalId}`);
    expect(filtered.couriers.rows[0]).toMatchObject({ delivered: 2, cashOnHand: null, cashHandedOver: null });
    expect(filtered.couriers.totals).toMatchObject({ cashOnHand: null, cashHandedOver: null });

    await a.api.post('/pos/printers').send({ branchId: a.branchId, name: 'Paket', connection: 'CLOUD', isDefault: true }).expect(201);
    const { body } = await a.t.post(X + '/print').send({ clientRequestId: randomUUID(), sections: ['COURIERS'], scope: 'branch' }).expect(200);
    const job = (await db.query(`SELECT document FROM pos_print_jobs WHERE id = $1`, [body.jobId])).rows[0];
    const out = lines(job);
    expect(out).toMatch(/^Deneme Müdürü +200,00$/m);
    expect(out).toMatch(/^ {2}Eldeki nakit +100,00$/m);
    expect(out).not.toContain('Ürün satışları');
  });

  it('teslim, başarısız, devredilen ve iade yalnız kendi aralığında ve terminalinde sayılır', async () => {
    const { membershipId, branchId } = a;
    const other = (await a.kit.pairedTerminal(a.owner, branchId, 'Bar')).id;
    const before = (await report()).couriers;
    const [done] = (await db.query(`SELECT d.id, d.ticket_id FROM pos_deliveries d JOIN pos_courier_shifts c ON c.id = d.shift_id WHERE d.branch_id = $1 AND d.status = 'DELIVERED' ORDER BY d.created_at DESC LIMIT 1`, [branchId])).rows;
    const [sale] = (await db.query(`SELECT id FROM sales WHERE branch_id = $1 AND external_id = $2`, [branchId, done.ticket_id])).rows;
    const [shift] = (await db.query(`SELECT id FROM pos_courier_shifts WHERE branch_id = $1 AND closed_at IS NOT NULL`, [branchId])).rows;
    const copy = async (table: string, from: string, change: object) => {
      const id = randomUUID();
      await db.query(`INSERT INTO ${table} SELECT (jsonb_populate_record(t, $2::jsonb)).* FROM ${table} t WHERE id = $1`, [from, JSON.stringify({ id, ...change })]);
      return id;
    };
    const past = new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 19);
    const now = new Date().toISOString().slice(0, 19);
    let number = 900;
    // Üç gün önce Bar terminalinde: iki teslim, bir başarısız, bir devredilmiş vardiya ve biri iptal edilmiş iki iade.
    const order = async (status: string, total: number) => {
      const ticket = await copy('pos_tickets', done.ticket_id, { number: number++, terminal_id: other, closed_at: past, total, sale_id: null });
      await copy('pos_deliveries', done.id, { ticket_id: ticket, client_op_id: randomUUID(), status, completed_at: past });
      return ticket;
    };
    const first = await order('DELIVERED', 1100);
    await order('DELIVERED', 2200);
    await order('FAILED', 3300);
    await copy('pos_courier_shifts', shift.id, { closed_at: past, cash: 700 });
    const refund = (ticket: string, seq: number, total: number, sold_at: string, status = 'COMPLETED') =>
      copy('sales', sale.id, { external_id: `${ticket}:refund:${seq}`, type: 'RETURN', sold_at, total, status });
    await refund(first, 1, 400, past);
    await refund(first, 2, 500, past, 'CANCELLED');
    expect((await report()).couriers).toEqual(before);

    const own = before.rows.find((x: any) => x.kind === 'MEMBER');
    const day = (n: number) => new Date(Date.now() + 3 * 3600000 - n * 86400000).toISOString().slice(0, 10) + 'T00:00';
    const old = `scope=branch&from=${day(4)}&to=${day(1)}`;
    const member = { delivered: 2, total: 3300, cash: 3300, card: 0, online: 0, returnedTotal: 400, failed: 1, active: own.active };
    expect((await report(old)).couriers.rows).toEqual([expect.objectContaining({ ...member, cashOnHand: own.cashOnHand, cashHandedOver: 700 })]);
    expect((await report(`${old}&memberId=${membershipId}`)).couriers.rows).toEqual([expect.objectContaining(member)]);

    // Bugün aynı terminalde bir iade daha: yalnız Bar süzgecinde ve süzgeçsiz görünür.
    await refund(first, 3, 600, now);
    const kasa = (await db.query(`SELECT terminal_id FROM pos_tickets WHERE id = $1`, [done.ticket_id])).rows[0].terminal_id;
    const of = async (query: string) => (await report(query)).couriers;
    expect((await of('scope=branch')).totals.returnedTotal).toBe(before.totals.returnedTotal + 600);
    expect((await of(`scope=branch&terminalId=${kasa}`)).totals).toEqual({ ...before.totals, cashOnHand: null, cashHandedOver: null });
    expect((await of(`scope=branch&terminalId=${other}`)).totals).toMatchObject({ delivered: 0, returnedTotal: 600, failed: 0, active: 0 });
    expect((await of(`${old}&terminalId=${other}`)).totals).toEqual({ ...member, active: 0, cashOnHand: null, cashHandedOver: null, currencyTotals: [] });
    expect((await of(`${old}&terminalId=${kasa}`)).totals).toMatchObject({ delivered: 0, returnedTotal: 0, failed: 0, active: own.active });
  });
});
