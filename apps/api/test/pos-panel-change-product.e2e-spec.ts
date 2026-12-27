/**
 * Adisyon düzeltme: satılmış kalemin ürününü değiştirme uçtan uca — aday
 * ürün listesi (şube fiyatı, aynı ürün hariç), önizleme (eski/yeni tutar,
 * adisyon toplamı, ödeme farkı, stok etkisi), gerekçe zorunluluğu, açık
 * adisyonda doğrudan değişim, kapanmış adisyonda REOPEN → değişim → CLOSE
 * zinciri ("fiyatı koru"), toplam ödenenin altına düşerse TICKET_OVERPAID,
 * pahalı ürünle kapalı adisyonun kalan için açık kalması, stok düşümünün
 * fiş uzlaştırmasıyla düzelmesi (eski reçete geri, yeni reçete düşer; çift
 * düşüm yok), işlem kaydı ve yetkiler (POS_VOID + POS_PRICE_OVERRIDE, artışta
 * POS_PRICE_INCREASE), kasa kapanışı kilidi. Gerçek PostgreSQL ile.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(180_000);

describe('Adisyon düzeltme: kalemin ürününü değiştir', () => {
  let app: INestApplication;
  let A: SignedUp;
  let db: Client;
  let manager: Person;
  let voidOnly: Person;
  let noIncrease: Person;
  let deviceToken: string;
  let sM: string;
  const ids: Record<string, string> = {};
  let cash: { id: string };
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login, cmd } = kit;
  const M = () => terminal(deviceToken, sM);
  const post = (url: string, body: object = {}, who: { token: string } = A) => api(who).post(url).send(body);
  const base = (t: { id: string }, lineId: string) => `/pos-admin/tickets/${t.id}/lines/${lineId}`;

  async function ticketWith(items: [string, number][]) {
    let tk = (await M().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    for (const [id, quantity] of items) tk = (await cmd(M(), tk, { type: 'ADD_ITEM', menuItemId: id, quantity })).ticket;
    return (await M().post(`/pos/tickets/${tk.id}/unlock`).expect(200)).body.ticket;
  }
  async function paidTicket(items: [string, number][]) {
    const t = await ticketWith(items);
    const r = await post(`/pos-admin/tickets/${t.id}/payments`, { paymentMethodId: cash.id }).expect(200);
    expect(r.body.ticket.status).toBe('PAID');
    return r.body.ticket;
  }
  const lineOf = (t: any, menuItemId: string) => t.lines.find((l: any) => l.menuItemId === menuItemId);
  const saleMoves = async (ticketId: string) => {
    const sale = (await db.query(`SELECT id FROM sales WHERE external_id = $1`, [ticketId])).rows[0];
    const rows = (await db.query(`SELECT product_id, sum(quantity)::float8 AS q FROM stock_movements WHERE source_id = $1 AND source_type = 'SALE' GROUP BY product_id`, [sale.id])).rows;
    return Object.fromEntries(rows.map((r: any) => [r.product_id, r.q]));
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Değişim Lokanta');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    const role = async (name: string, perms: string[]) => api(A).post('/roles').send({ name, permissions: perms.map((permission) => ({ permission, scope: 'BRANCH' })) }).expect(201);
    await role('Yalnız iptal', ['SALES_VIEW', 'POS_VOID', 'POS_TAKE_PAYMENT']);
    await role('Artışsız düzeltme', ['SALES_VIEW', 'POS_VOID', 'POS_PRICE_OVERRIDE', 'POS_TAKE_PAYMENT', 'POS_REOPEN']);
    manager = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Mine Müdür');
    voidOnly = await invite('Yalnız iptal', [{ branchId: A.branchId }], 'Veli İptal');
    noIncrease = await invite('Artışsız düzeltme', [{ branchId: A.branchId }], 'Nur Düzelt');
    await api(A).put(`/pos/staff/${manager.membershipId}/pin`).send({ pin: '8642' }).expect(200);
    const item = async (name: string, price: number, extra: object = {}) => (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name, price, taxRateBp: 1000, ...extra }).expect(201)).body.id as string;
    ids.kebap = await item('Kebap', 30_000);
    ids.kofte = await item('Köfte', 25_000);
    ids.iskender = await item('İskender', 40_000);
    ids.cay = await item('Çay', 2_000);
    ids.ayran = await item('Ayran', 2_500);
    ids.pasif = await item('Pasif ürün', 1_000);
    await api(A).patch(`/pos/menu/items/${ids.pasif}`).send({ active: false }).expect(200);
    cash = (await api(A).get('/pos/payment-methods').query({ businessId: A.businessId }).expect(200)).body.methods.find((m: any) => m.kind === 'CASH');
    deviceToken = (await pairedTerminal(A, A.branchId, 'Kasa')).deviceToken;
    sM = await login(deviceToken, manager.membershipId, '8642');

    // Stok: Kebap → 2 kebaplık et, Köfte → 1 köfte harcı; satıştan düşüm açık.
    await api(A).put('/modules/STOCK').send({ enabled: true }).expect(200);
    const units = (await api(A).get('/stock/units').expect(200)).body.items;
    const adet = units.find((u: any) => u.abbreviation === 'adet').id;
    const cat = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Hammadde' }).expect(201)).body.id;
    const raw = async (name: string) => (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name, unitId: adet, type: 'RAW' }).expect(201)).body.id as string;
    ids.et = await raw('Kebaplık et');
    ids.harc = await raw('Köfte harcı');
    const menu = (await api(A).get('/pos/menu').query({ businessId: A.businessId }).expect(200)).body;
    const keyOf = (id: string) => menu.items.find((i: any) => i.id === id).productKey;
    await api(A).post('/stock/recipes').send({ businessId: A.businessId, kind: 'MENU', productKey: keyOf(ids.kebap), name: 'Kebap', lines: [{ productId: ids.et, quantity: 2, unitId: adet }] }).expect(201);
    await api(A).post('/stock/recipes').send({ businessId: A.businessId, kind: 'MENU', productKey: keyOf(ids.kofte), name: 'Köfte', lines: [{ productId: ids.harc, quantity: 1, unitId: adet }] }).expect(201);
    await api(A).put('/stock/sale-deduction/settings').send({ businessId: A.businessId, saleDeduction: true, allowNegative: true, restockReturns: false }).expect(200);
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('aday ürünler: şube fiyatıyla, mevcut ürün ve pasif ürün hariç, aramayla süzülür', async () => {
    const t = await ticketWith([[ids.cay, 2]]);
    const cay = lineOf(t, ids.cay);
    const all = (await api(A).get(`${base(t, cay.id)}/products`).expect(200)).body;
    const names = all.items.map((i: any) => i.name);
    expect(names).toEqual(expect.arrayContaining(['Ayran', 'Kebap']));
    expect(names).not.toContain('Çay');
    expect(names).not.toContain('Pasif ürün');
    expect(all.current).toEqual({ unitPrice: 2_000, quantity: 2 });
    const q = (await api(A).get(`${base(t, cay.id)}/products`).query({ q: 'ayr' }).expect(200)).body;
    expect(q.items).toEqual([expect.objectContaining({ menuItemId: ids.ayran, name: 'Ayran', unitPrice: 2_500, needsSelection: false })]);
  });

  it('sığmayan tutar açık hatayla reddedilir', async () => {
    const pahali = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Pahalı', price: 100_000_000, taxRateBp: 1000 }).expect(201)).body.id;
    const t = await ticketWith([[ids.cay, 30]]);
    const cay = lineOf(t, ids.cay);
    expect((await post(`${base(t, cay.id)}/change-product/preview`, { menuItemId: pahali }).expect(400)).body.code).toBe('POS_AMOUNT_TOO_LARGE');
    expect((await post(`${base(t, cay.id)}/change-product`, { menuItemId: pahali, reason: 'Hatalı giriş' }).expect(400)).body.code).toBe('POS_AMOUNT_TOO_LARGE');
  });

  it('açık adisyon: önizleme fark gösterir; gerekçe zorunlu; değişim adedi korur, toplamı ve satış kaydını günceller; olay ve işlem kaydı yazılır', async () => {
    const t = await ticketWith([[ids.kebap, 1], [ids.cay, 2]]);
    const cay = lineOf(t, ids.cay);
    const pv = (await post(`${base(t, cay.id)}/change-product/preview`, { menuItemId: ids.ayran }).expect(200)).body;
    expect(pv).toMatchObject({
      quantity: 2,
      keepPrice: false,
      from: { name: 'Çay', unitPrice: 2_000, amount: 4_000 },
      to: { name: 'Ayran', unitPrice: 2_500, amount: 5_000 },
      lineDiff: 1_000,
      ticket: { status: 'OPEN', totalBefore: 34_000, totalAfter: 35_000, diff: 1_000, paid: 0, balanceAfter: 35_000, outcome: 'OPEN' },
      needsIncrease: true,
      allowed: true,
    });
    // Önizleme hiçbir şeyi değiştirmez.
    expect((await db.query(`SELECT name FROM pos_ticket_lines WHERE id = $1`, [cay.id])).rows[0].name).toBe('Çay');
    // Gerekçe zorunlu; aynı ürün 400.
    await post(`${base(t, cay.id)}/change-product`, { menuItemId: ids.ayran }).expect(400);
    expect((await post(`${base(t, cay.id)}/change-product/preview`, { menuItemId: ids.cay }).expect(400)).body.code).toBe('POS_SAME_PRODUCT');

    const r = await post(`${base(t, cay.id)}/change-product`, { menuItemId: ids.ayran, reason: 'Hatalı giriş', reasonNote: 'Ayran verildi' }).expect(200);
    expect(r.body.chain).toEqual(['CHANGE_PRODUCT']);
    expect(r.body.change).toMatchObject({ diff: 1_000, totalBefore: 34_000, totalAfter: 35_000 });
    expect(r.body.ticket.total).toBe(35_000);
    const ln = r.body.ticket.lines.find((l: any) => l.id === cay.id);
    expect(ln).toMatchObject({ name: 'Ayran', quantity: 2, unitPrice: 2_500 });
    const sale = (await db.query(`SELECT id, total FROM sales WHERE external_id = $1`, [t.id])).rows[0];
    expect(sale.total).toBe(35_000);
    const items = (await db.query(`SELECT name FROM sale_items WHERE sale_id = $1 ORDER BY name`, [sale.id])).rows.map((x: any) => x.name);
    expect(items).toEqual(['Ayran', 'Kebap']);

    const d = (await api(A).get(`/pos-admin/tickets/${t.id}`).expect(200)).body;
    const types = d.events.map((e: any) => e.type);
    expect(types.at(-1)).toBe('CHANGE_PRODUCT');
    expect(types).not.toContain('SET_TICKET_NOTE');
    expect(d.events.at(-1)).toMatchObject({ label: 'Kalemin ürünü değişti', amount: 1_000, terminalName: 'Panel', payload: expect.objectContaining({ reason: 'Hatalı giriş', reasonNote: 'Ayran verildi', from: expect.objectContaining({ name: 'Çay' }), to: expect.objectContaining({ name: 'Ayran' }) }) });
    expect(d.panel.can.changeProduct).toBe(true);
    const log = (await db.query(`SELECT entity_id, meta FROM audit_logs WHERE action = 'pos.line_product_changed' AND entity_id = $1`, [cay.id])).rows;
    expect(log).toHaveLength(1);
    expect(log[0].meta).toMatchObject({ ticketId: t.id, quantity: 2, diff: 1_000, keepPrice: false, reason: 'Hatalı giriş', from: { name: 'Çay', amount: 4_000 }, to: { name: 'Ayran', amount: 5_000 } });
  });

  it('kapanmış adisyon "fiyatı koru": zincir REOPEN → CHANGE_PRODUCT → CLOSE, tutar aynı; stok eski reçeteden geri alınır, yeni reçeteden bir kez düşer', async () => {
    const t = await paidTicket([[ids.kebap, 1]]);
    expect(await saleMoves(t.id)).toEqual({ [ids.et]: -2 });
    const kebap = lineOf(t, ids.kebap);
    const pv = (await post(`${base(t, kebap.id)}/change-product/preview`, { menuItemId: ids.kofte, keepPrice: true }).expect(200)).body;
    expect(pv).toMatchObject({
      keepPrice: true,
      to: { name: 'Köfte', unitPrice: 30_000, listUnitPrice: 25_000, amount: 30_000 },
      ticket: { status: 'PAID', totalBefore: 30_000, totalAfter: 30_000, diff: 0, paid: 30_000, balanceAfter: 0, outcome: 'STAYS_CLOSED' },
      stock: { saleDeduction: true, fromRecipe: true, toRecipe: true },
    });
    const r = await post(`${base(t, kebap.id)}/change-product`, { menuItemId: ids.kofte, keepPrice: true, reason: 'Yanlış ürün' }).expect(200);
    expect(r.body.chain).toEqual(['REOPEN', 'CHANGE_PRODUCT', 'CLOSE']);
    expect(r.body.ticket).toMatchObject({ status: 'PAID', total: 30_000 });
    expect(r.body.ticket.lines.map((l: any) => l.name)).toEqual(['Köfte']);
    const row = (await db.query(`SELECT product_key, list_unit_price, price_reason FROM pos_ticket_lines WHERE id = $1`, [kebap.id])).rows[0];
    expect(row).toMatchObject({ list_unit_price: 25_000, price_reason: 'Ürün değişimi (tutar korundu)' });
    // Kebap reçetesi geri alındı, Köfte reçetesi düştü (net).
    expect(await saleMoves(t.id)).toEqual({ [ids.et]: 0, [ids.harc]: -1 });
    // Aynı adisyon yeniden kaydedilse de çift düşüm olmaz.
    const again = (await api(A).get(`/pos-admin/tickets/${t.id}`).expect(200)).body;
    expect(again.events.filter((e: any) => e.type === 'PANEL_CORRECTION').at(-1).payload).toMatchObject({ kind: 'CHANGE_PRODUCT', chain: ['REOPEN', 'CHANGE_PRODUCT', 'CLOSE'] });
    expect(await saleMoves(t.id)).toEqual({ [ids.et]: 0, [ids.harc]: -1 });
  });

  it('kapanmış adisyon ucuz ürüne (yeni fiyatla) geçemez: önizleme BLOCKED, uygulama 409 TICKET_OVERPAID ve adisyon değişmez', async () => {
    const t = await paidTicket([[ids.kebap, 1]]);
    const kebap = lineOf(t, ids.kebap);
    const pv = (await post(`${base(t, kebap.id)}/change-product/preview`, { menuItemId: ids.kofte }).expect(200)).body;
    expect(pv.ticket).toMatchObject({ outcome: 'BLOCKED', diff: -5_000, balanceAfter: -5_000 });
    const v = (await db.query(`SELECT version FROM pos_tickets WHERE id = $1`, [t.id])).rows[0].version;
    expect((await post(`${base(t, kebap.id)}/change-product`, { menuItemId: ids.kofte, reason: 'Yanlış ürün' }).expect(409)).body.code).toBe('TICKET_OVERPAID');
    expect((await db.query(`SELECT status, version FROM pos_tickets WHERE id = $1`, [t.id])).rows[0]).toEqual({ status: 'PAID', version: v });
    expect((await db.query(`SELECT name FROM pos_ticket_lines WHERE id = $1`, [kebap.id])).rows[0].name).toBe('Kebap');
  });

  it('kapanmış adisyon pahalı ürüne geçerse kalan için açık kalır; artış yetkisi olmayan yalnız "fiyatı koru" yapabilir', async () => {
    const t = await paidTicket([[ids.kebap, 1]]);
    const kebap = lineOf(t, ids.kebap);
    const pv = (await post(`${base(t, kebap.id)}/change-product/preview`, { menuItemId: ids.iskender }, noIncrease).expect(200)).body;
    expect(pv).toMatchObject({ needsIncrease: true, allowed: false, ticket: { outcome: 'REOPENS', diff: 10_000, balanceAfter: 10_000 } });
    await post(`${base(t, kebap.id)}/change-product`, { menuItemId: ids.iskender, reason: 'Yanlış ürün' }, noIncrease).expect(403);
    const r = await post(`${base(t, kebap.id)}/change-product`, { menuItemId: ids.iskender, reason: 'Yanlış ürün' }, manager).expect(200);
    expect(r.body.chain).toEqual(['REOPEN', 'CHANGE_PRODUCT']);
    expect(r.body.ticket).toMatchObject({ status: 'OPEN', total: 40_000, paidTotal: 30_000 });
    // Kalan ödenince kapanır.
    expect((await post(`/pos-admin/tickets/${t.id}/payments`, { paymentMethodId: cash.id }).expect(200)).body.ticket.status).toBe('PAID');

    const t2 = await paidTicket([[ids.kebap, 1]]);
    const k2 = lineOf(t2, ids.kebap);
    const kept = await post(`${base(t2, k2.id)}/change-product`, { menuItemId: ids.iskender, keepPrice: true, reason: 'Yanlış ürün' }, noIncrease).expect(200);
    expect(kept.body.ticket).toMatchObject({ status: 'PAID', total: 30_000 });
  });

  it('yetki ve kilitler: fiyat yetkisi olmayan 403; kasa kapanışı onaylıysa 409 CLOSING_LOCKED; 14 gün sonra 409 POS_EDIT_WINDOW', async () => {
    const t = await paidTicket([[ids.cay, 1]]);
    const cay = lineOf(t, ids.cay);
    await post(`${base(t, cay.id)}/change-product/preview`, { menuItemId: ids.ayran }, voidOnly).expect(403);
    await post(`${base(t, cay.id)}/change-product`, { menuItemId: ids.ayran, keepPrice: true, reason: 'Hatalı giriş' }, voidOnly).expect(403);
    expect((await api(voidOnly).get(`/pos-admin/tickets/${t.id}`).expect(200)).body.panel.can.changeProduct).toBe(false);

    const day = (await db.query(`SELECT to_char(business_date, 'YYYY-MM-DD') AS d FROM pos_tickets WHERE id = $1`, [t.id])).rows[0].d;
    const closing = (
      await db.query(
        `INSERT INTO cash_closings (id, account_id, business_id, branch_id, business_date, status, created_by_name, approved_at, approved_by_name, updated_at)
         VALUES (gen_random_uuid(), $1, $2, $3, $4::date, 'APPROVED', 'Hesap Sahibi', now(), 'Hesap Sahibi', now()) RETURNING id`,
        [A.accountId, A.businessId, A.branchId, day],
      )
    ).rows[0].id;
    try {
      expect((await post(`${base(t, cay.id)}/change-product`, { menuItemId: ids.ayran, keepPrice: true, reason: 'Hatalı giriş' }).expect(409)).body.code).toBe('CLOSING_LOCKED');
    } finally {
      await db.query(`DELETE FROM cash_closings WHERE id = $1`, [closing]);
    }
    await db.query(`UPDATE pos_tickets SET closed_at = now() - interval '15 days' WHERE id = $1`, [t.id]);
    expect((await post(`${base(t, cay.id)}/change-product`, { menuItemId: ids.ayran, keepPrice: true, reason: 'Hatalı giriş' }).expect(409)).body.code).toBe('POS_EDIT_WINDOW');
  });
});
