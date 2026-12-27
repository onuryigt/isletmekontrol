/**
 * POS-4b: kalem işlemleri uçtan uca — silmede geri al (taslak çıkarma,
 * iptal, zayi; 15 sn, yalnız yapan kişi, araya değişiklik girmediyse),
 * ürün ve masa taşımanın geri alınması (hızlı satıştan masaya dahil),
 * kişi başı serviste kişi sayısı, fiyat artırma yetkisi, çoklu kalemde
 * fiyat değişikliği ve kısmi başarı, fiyat değişikliği kaydı (açık fiyat,
 * 7 günlük adet etkisi), ikramın reçete maliyeti, zayi nedeninin stokla
 * ortak listesi ve stok zayi kaydının adisyon bağı, indirim türü ekleri.
 * Gerçek PostgreSQL ve kısıtlı uygulama rolüyle.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(120_000);

const DAY = 86_400_000;
const istDay = (offset: number) => new Date(Date.now() + 3 * 3600_000 - offset * DAY).toISOString().slice(0, 10);
const tbl = (name: string, x: number, y: number) => ({ name, shape: 'RECT', x, y, w: 1, h: 1, rotation: 0, seats: 4 });

describe('POS-4b kalem işlemleri', () => {
  let app: INestApplication;
  let A: SignedUp;
  let db: Client;
  let waiter: Person;
  let lead: Person;
  let manager: Person;
  let pricer: Person;
  let deviceToken: string;
  let sW: string;
  let sL: string;
  let sM: string;
  let sP: string;
  let cayId: string;
  let kebapId: string;
  let pideId: string;
  let serbestId: string;
  let menuId: string;
  let cash: { id: string };
  let pricerRoleId: string;
  let tables: Record<string, string> = {};
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login, cmd } = kit;
  const W = () => terminal(deviceToken, sW);
  const L = () => terminal(deviceToken, sL);
  const M = () => terminal(deviceToken, sM);
  const P = () => terminal(deviceToken, sP);
  const approve = (pin = '8642') => ({ approval: { membershipId: manager.membershipId, pin } });
  const get = async (t: ReturnType<typeof terminal>, id: string) => (await t.get(`/pos/tickets/${id}`).expect(200)).body;
  const lock = async (t: ReturnType<typeof terminal>, id: string) => (await t.post(`/pos/tickets/${id}/lock`).send({}).expect(200)).body.ticket;
  const saleOf = async (ticketId: string) => (await db.query(`SELECT * FROM sales WHERE external_id = $1`, [ticketId])).rows[0];
  const removedOf = async (saleId: string) => (await db.query(`SELECT name, quantity::float AS quantity, waste FROM sale_removed_items WHERE sale_id = $1 ORDER BY name`, [saleId])).rows;
  /** Olay kaydının zamanını geriye alır (değiştirilemez günlük: tetikleyici bu işlem için kapatılır). */
  async function ageEvent(eventId: string, ms: number) {
    await db.query('BEGIN');
    await db.query('ALTER TABLE pos_ticket_events DISABLE TRIGGER pos_ticket_events_immutable');
    await db.query(`UPDATE pos_ticket_events SET created_at = created_at - ($2::int * interval '1 millisecond') WHERE id = $1`, [eventId, ms]);
    await db.query('ALTER TABLE pos_ticket_events ENABLE TRIGGER pos_ticket_events_immutable');
    await db.query('COMMIT');
  }

  async function quick(t: ReturnType<typeof terminal>, items: [string, number][], save = true) {
    let tk = (await t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    for (const [id, quantity] of items) tk = (await cmd(t, tk, { type: 'ADD_ITEM', menuItemId: id, quantity })).ticket;
    if (save) tk = (await t.post(`/pos/tickets/${tk.id}/unlock`).expect(200)).body.ticket;
    return tk;
  }
  async function openTable(t: ReturnType<typeof terminal>, name: string, items: [string, number][], guestCount?: number) {
    let tk = (await t.post('/pos/tickets').send({ clientOpId: randomUUID(), tableId: tables[name], ...(guestCount ? { guestCount } : {}) }).expect(200)).body.ticket;
    for (const [id, quantity] of items) tk = (await cmd(t, tk, { type: 'ADD_ITEM', menuItemId: id, quantity })).ticket;
    return (await t.post(`/pos/tickets/${tk.id}/unlock`).expect(200)).body.ticket;
  }
  const policy = (body: Record<string, unknown>) =>
    api(A).put('/pos/ops/policy').send({ businessId: A.businessId, serviceChargeType: 'NONE', serviceChargeValue: 0, serviceChargeAuto: false, serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false, ...body }).expect(200);

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Kalem İşlemli Lokanta');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    pricerRoleId = (
      await api(A)
        .post('/roles')
        .send({ name: 'Fiyat Düşüren', permissions: ['POS_SELL', 'POS_PRICE_OVERRIDE', 'POS_TREAT'].map((permission) => ({ permission, scope: 'BRANCH' })) })
        .expect(201)
    ).body.id;
    waiter = await invite('Personel', [{ branchId: A.branchId }], 'Ali Garson');
    lead = await invite('Vardiya Sorumlusu', [{ branchId: A.branchId }], 'Selin Sorumlu');
    manager = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Mine Müdür');
    pricer = await invite('Fiyat Düşüren', [{ branchId: A.branchId }], 'Can Fiyatçı');
    for (const [p, pin] of [[waiter, '1357'], [lead, '9753'], [manager, '8642'], [pricer, '2468']] as const) await api(A).put(`/pos/staff/${p.membershipId}/pin`).send({ pin }).expect(200);
    cayId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Çay', price: 2_000, taxRateBp: 1000 }).expect(201)).body.id;
    kebapId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Kebap', price: 30_000, taxRateBp: 1000 }).expect(201)).body.id;
    pideId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Pide', price: 20_000, taxRateBp: 1000 }).expect(201)).body.id;
    serbestId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Serbest tutar', price: 5_000, taxRateBp: 2000, openPrice: true }).expect(201)).body.id;
    menuId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Kebap menü', price: 40_000, taxRateBp: 1000, kind: 'SET' }).expect(201)).body.id;
    const slotId = (await api(A).post('/pos/set-slots').send({ businessId: A.businessId, name: 'İçecek', items: [{ menuItemId: cayId, isDefault: true }] }).expect(201)).body.id;
    await api(A).put(`/pos/menu/items/${menuId}/set-slots`).send({ slots: [{ slotId }] }).expect(200);
    await api(A).put('/modules/STOCK').send({ enabled: true }).expect(200);
    cash = (await api(A).get('/pos/payment-methods').query({ businessId: A.businessId }).expect(200)).body.methods.find((m: any) => m.kind === 'CASH');
    const area = (await api(A).post('/pos/areas').send({ branchId: A.branchId, name: 'Salon' }).expect(201)).body;
    const saved = (await api(A).put(`/pos/areas/${area.id}/layout`).send({ layoutVersion: 1, tables: Array.from({ length: 14 }, (_, i) => tbl(`M${i + 1}`, i % 10, Math.floor(i / 10))), fixtures: [] }).expect(200)).body;
    tables = Object.fromEntries(saved.tables.map((t: any) => [t.name, t.id]));
    deviceToken = (await pairedTerminal(A, A.branchId, 'Kasa')).deviceToken;
    sW = await login(deviceToken, waiter.membershipId, '1357');
    sL = await login(deviceToken, lead.membershipId, '9753');
    sM = await login(deviceToken, manager.membershipId, '8642');
    sP = await login(deviceToken, pricer.membershipId, '2468');
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('tartılı sayaç gram hassasiyetinde azalır, silme ve geri almayla aynı miktar döner', async () => {
    const kg = (await api(A).post('/pos/menu/items').send({
      businessId: A.businessId, name: 'Tartılı tatlı', price: 10000, taxRateBp: 1000, saleUnit: 'KG',
    }).expect(201)).body.id;
    const set = (menuItemId: string, remaining: number) => M().put('/pos/stock-outs').send({ menuItemId, out: true, remaining });
    const read = async () => (await M().get('/pos/stock-outs').expect(200)).body.find((s: {menuItemId:string}) => s.menuItemId === kg);
    await set(cayId, 0.5).expect(400);
    await set(kg, 0.1234).expect(400);
    await set(kg, 1.001).expect(200);
    let t = await quick(W(), [[kg, 0.5], [kg, 0.5]], false);
    expect(await read()).toMatchObject({ remaining: 0.001, soldOut: false });
    const change = (quantity: number) => ({ type: 'SET_QUANTITY', lineId: t.lines[0].id, quantity });
    await cmd(W(), t, change(0.502), 409);
    t = (await cmd(W(), t, change(0.501))).ticket;
    expect(await read()).toMatchObject({ remaining: 0, soldOut: true });
    const removed = await cmd(W(), t, { type: 'REMOVE_LINE', lineId: t.lines[0].id });
    expect(await read()).toMatchObject({ remaining: 0.501, soldOut: false });
    const pkg = (await M().get('/pos/menu/terminal').expect(200)).body;
    expect(pkg.items.find((i: {id:string}) => i.id === kg)).toMatchObject({remaining: 0.501});
    await cmd(W(), removed.ticket, { type: 'UNDO_REMOVE', eventId: removed.eventId });
    expect(await read()).toMatchObject({ remaining: 0, soldOut: true });
    await M().put('/pos/stock-outs').send({ menuItemId: kg, out: false }).expect(200);
  });

  // ---- 1. Silmede geri al ----

  it('taslak çıkarma geri alınır: kalem adediyle, alt satırları ve kalan adet sayacıyla döner; ikinci kez geri alınmaz', async () => {
    await M().put('/pos/stock-outs').send({ menuItemId: kebapId, out: true, remaining: 5 }).expect(200);
    let t = await quick(W(), [[kebapId, 2], [cayId, 1]], false);
    const kebap = t.lines.find((l: any) => l.menuItemId === kebapId);
    const removed = await cmd(W(), t, { type: 'REMOVE_LINE', lineId: kebap.id });
    expect(removed.undo).toMatchObject({ type: 'UNDO_REMOVE', eventId: expect.any(String), ticketId: t.id, buttonSeconds: 5 });
    expect(removed.eventId).toBe(removed.undo.eventId);
    expect((await db.query(`SELECT remaining FROM pos_stock_outs WHERE menu_item_id = $1`, [kebapId])).rows[0].remaining).toBe(5);
    t = removed.ticket;
    const undone = await cmd(W(), t, { type: 'UNDO_REMOVE', eventId: removed.eventId });
    expect(undone.ticket.lines.map((l: any) => [l.id, l.name, l.quantity])).toEqual([
      [kebap.id, 'Kebap', 2],
      [expect.any(String), 'Çay', 1],
    ]);
    expect(undone.ticket.total).toBe(62_000);
    // Sayaç yeniden düştü.
    expect((await db.query(`SELECT remaining FROM pos_stock_outs WHERE menu_item_id = $1`, [kebapId])).rows[0].remaining).toBe(3);
    const ev = (await db.query(`SELECT payload FROM pos_ticket_events WHERE ticket_id = $1 AND type = 'UNDO_REMOVE'`, [t.id])).rows[0].payload;
    expect(ev).toMatchObject({ eventId: removed.eventId, undoneType: 'REMOVE_LINE', lineId: kebap.id, name: 'Kebap', quantity: 2 });
    expect((await cmd(W(), undone.ticket, { type: 'UNDO_REMOVE', eventId: removed.eventId }, 400)).code).toBe('POS_UNDO_INVALID');
    await M().put('/pos/stock-outs').send({ menuItemId: kebapId, out: false }).expect(200);
  });

  it('kısmi iptal geri alınır (onaylı iptal dahil; izi kalır); başkası geri alamaz; satış kaydı ve silinen kalem eski hâline döner', async () => {
    const t = await quick(W(), [[kebapId, 3]]);
    const line = t.lines[0];
    const voided = await cmd(W(), await lock(W(), t.id), { type: 'VOID_LINE', lineId: line.id, quantity: 1, reason: 'Yanlış giriş', ...approve() });
    expect(voided.ticket.lines[0].quantity).toBe(2);
    let sale = await saleOf(t.id);
    expect(await removedOf(sale.id)).toEqual([{ name: 'Kebap', quantity: 1, waste: false }]);
    // Yalnız işlemi yapan geri alır.
    await W().post(`/pos/tickets/${t.id}/unlock`).expect(200);
    const other = await cmd(M(), await lock(M(), t.id), { type: 'UNDO_REMOVE', eventId: voided.eventId }, 403);
    expect(other.code).toBe('POS_UNDO_NOT_YOURS');
    await M().post(`/pos/tickets/${t.id}/unlock`).expect(200);
    const mine = await cmd(W(), await lock(W(), t.id), { type: 'UNDO_REMOVE', eventId: voided.eventId });
    expect(mine.ticket.lines.map((l: any) => [l.id, l.quantity])).toEqual([[line.id, 3]]);
    expect(mine.ticket.removed).toEqual([]);
    expect(mine.ticket.total).toBe(90_000);
    sale = await saleOf(t.id);
    expect(await removedOf(sale.id)).toEqual([]);
    expect(sale.total).toBe(90_000);
    // Onaylı iptalin geri alınması da olayda iz bırakır: onay kaydı geri almada da görünür.
    const ev = (await db.query(`SELECT payload FROM pos_ticket_events WHERE ticket_id = $1 AND type = 'UNDO_REMOVE'`, [t.id])).rows[0].payload;
    expect(ev).toMatchObject({ undoneType: 'VOID_LINE', approvalId: expect.any(String), approverName: 'Mine Müdür', amount: 30_000 });
    const log = (await api(A).get('/pos/ops/log').query({ businessId: A.businessId }).expect(200)).body;
    expect(log.events.find((e: any) => e.type === 'UNDO_REMOVE' && e.ticketId === t.id)).toMatchObject({ label: 'Silme geri alındı' });
    expect(log.events.find((e: any) => e.type === 'VOID_LINE' && e.ticketId === t.id).undoneAt).toBeTruthy();
  });

  it('süre geçtiyse 409 POS_UNDO_EXPIRED; araya değişiklik girdiyse 409 POS_UNDO_STALE', async () => {
    const t = await quick(M(), [[cayId, 3]]);
    const v = await cmd(M(), await lock(M(), t.id), { type: 'VOID_LINE', lineId: t.lines[0].id, quantity: 1, reason: 'Yanlış giriş' });
    await ageEvent(v.eventId, 16_000);
    expect((await cmd(M(), v.ticket, { type: 'UNDO_REMOVE', eventId: v.eventId }, 409)).code).toBe('POS_UNDO_EXPIRED');
    const t2 = await quick(M(), [[cayId, 3]]);
    const v2 = await cmd(M(), await lock(M(), t2.id), { type: 'VOID_LINE', lineId: t2.lines[0].id, quantity: 1, reason: 'Yanlış giriş' });
    // Kalan kaleme dokunuldu (adet artırıldı).
    const changed = await cmd(M(), v2.ticket, { type: 'SET_QUANTITY', lineId: t2.lines[0].id, quantity: 4 });
    expect((await cmd(M(), changed.ticket, { type: 'UNDO_REMOVE', eventId: v2.eventId }, 409)).code).toBe('POS_UNDO_STALE');
    // Başka adisyonun olayı geri alınamaz.
    expect((await cmd(M(), changed.ticket, { type: 'UNDO_REMOVE', eventId: v.eventId }, 400)).code).toBe('POS_UNDO_INVALID');
  });

  // ---- 8 + 1. Zayi: ortak neden listesi, stok zayi kaydı ve geri alma ----

  it('zayi nedenleri stokla ortak: terminal ve panel stok nedenlerini kullanır; panelden eklenen neden stokta görünür', async () => {
    const ops = (await W().get('/pos/terminal/ops').expect(200)).body;
    const stock = (await api(A).get('/stock/waste-reasons').query({ businessId: A.businessId }).expect(200)).body.items;
    expect(ops.reasons.WASTE.map((r: any) => r.name)).toEqual(stock.map((r: any) => r.name));
    expect(ops.reasons.WASTE.map((r: any) => r.name)).toEqual(['Son kullanma tarihi geçti', 'Bozulma', 'Kırılma ya da dökülme', 'Hatalı üretim', 'Müşteri iadesi', 'Diğer']);
    expect(ops.reasons.WASTE.find((r: any) => r.name === 'Diğer')).toMatchObject({ id: expect.any(String), needsNote: true });
    const cfg = (await api(A).get('/pos/ops').query({ businessId: A.businessId }).expect(200)).body;
    expect(cfg.reasonSources).toMatchObject({ WASTE: 'STOCK' });
    expect(cfg.reasons.filter((r: any) => r.kind === 'WASTE').every((r: any) => r.source === 'STOCK')).toBe(true);
    const created = (await api(A).post('/pos/ops/reasons').send({ businessId: A.businessId, kind: 'WASTE', name: 'Servis sırasında düştü' }).expect(201)).body;
    const again = (await api(A).get('/stock/waste-reasons').query({ businessId: A.businessId }).expect(200)).body.items;
    expect(again.map((r: any) => r.name)).toContain('Servis sırasında düştü');
    await api(A).patch(`/pos/ops/reasons/${created.id}`).send({ archived: true }).expect(200);
    expect((await W().get('/pos/terminal/ops').expect(200)).body.reasons.WASTE.map((r: any) => r.name)).not.toContain('Servis sırasında düştü');
    // Hazır liste kopyalama zayide stok listesini kullanır: liste zaten var.
    expect((await api(A).post('/pos/ops/reasons/defaults/WASTE').query({ businessId: A.businessId }).expect(400)).body.code).toBe('POS_REASON_EXISTS');
  });

  it('zayi stok zayi kaydına adisyon no ve seçilen nedenle yazılır; stok zayi listesinde görünür, stoktan iptal edilmez; zayi geri alınınca hareket ve kayıt geri döner', async () => {
    await api(A).put('/modules/STOCK').send({ enabled: true }).expect(200);
    const units = (await api(A).get('/stock/units').expect(200)).body.items;
    const adet = units.find((u: any) => u.abbreviation === 'adet').id;
    const cat = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Hammadde' }).expect(201)).body.id;
    const et = (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name: 'Kebaplık et', unitId: adet, type: 'RAW' }).expect(201)).body.id;
    await api(A).post(`/stock/products/${et}/costs`).send({ unitId: adet, unitCost: 5_000 }).expect(201);
    const menu = (await api(A).get('/pos/menu').query({ businessId: A.businessId }).expect(200)).body;
    const key = menu.items.find((i: any) => i.id === kebapId).productKey;
    await api(A).post('/stock/recipes').send({ businessId: A.businessId, kind: 'MENU', productKey: key, name: 'Kebap', lines: [{ productId: et, quantity: 2, unitId: adet }] }).expect(201);
    await api(A).put('/stock/sale-deduction/settings').send({ businessId: A.businessId, saleDeduction: true, allowNegative: true, restockReturns: false }).expect(200);
    const reasons = (await api(A).get('/stock/waste-reasons').query({ businessId: A.businessId }).expect(200)).body.items;
    const hatali = reasons.find((r: any) => r.name === 'Hatalı üretim').id;
    const t = await quick(M(), [[kebapId, 3]]);
    const w = await cmd(M(), await lock(M(), t.id), { type: 'WASTE_LINE', lineId: t.lines[0].id, quantity: 1, reason: 'Hatalı üretim' });
    expect(w.undo).toMatchObject({ type: 'UNDO_REMOVE' });
    const sale = await saleOf(t.id);
    const waste = (await db.query(`SELECT pos_ticket_id, pos_ticket_number, reason_id, base_quantity::float AS q, cost_amount, sale_id FROM stock_wastes WHERE pos_ticket_id = $1`, [t.id])).rows;
    expect(waste).toEqual([{ pos_ticket_id: t.id, pos_ticket_number: t.number, reason_id: hatali, q: 2, cost_amount: 10_000, sale_id: sale.id }]);
    const list = (await api(A).get('/stock/wastes').query({ businessId: A.businessId, from: istDay(2), to: istDay(-1) }).expect(200)).body;
    const row = list.items.find((i: any) => i.posTicketId === t.id);
    expect(row).toMatchObject({ posTicketNumber: t.number, source: 'POS', reasonName: 'Hatalı üretim', productName: 'Kebaplık et', canCancel: false });
    expect((await api(A).post(`/stock/wastes/${row.id}/cancel`).send({ reason: 'yanlış' }).expect(409)).body.message).toMatch(/adisyon/i);
    const net = async () => (await db.query(`SELECT COALESCE(sum(quantity), 0)::float8 AS q FROM stock_movements WHERE source_id = $1 AND source_type = 'SALE_WASTE'`, [sale.id])).rows[0].q;
    expect(await net()).toBe(-2);
    // Zayi geri alınır: stok hareketi uzlaştırmayla geri yazılır, zayi kaydı kalkar.
    const u = await cmd(M(), w.ticket, { type: 'UNDO_REMOVE', eventId: w.eventId });
    expect(u.ticket.lines[0].quantity).toBe(3);
    expect(await net()).toBe(0);
    expect((await db.query(`SELECT count(*)::int AS n FROM stock_wastes WHERE pos_ticket_id = $1`, [t.id])).rows[0].n).toBe(0);
  });

  // ---- 7. İkram maliyeti ----

  it('ikramın reçete maliyeti kaleme ve olaya yazılır; reçetesiz üründe boş; ikram kaldırılınca sıfırlanır; işlem günlüğünde görünür', async () => {
    const t = await quick(M(), [[kebapId, 2], [cayId, 1]]);
    const kebap = t.lines.find((l: any) => l.menuItemId === kebapId);
    const cay = t.lines.find((l: any) => l.menuItemId === cayId);
    let r = await cmd(M(), await lock(M(), t.id), { type: 'TREAT', lineId: kebap.id, quantity: 1, reason: 'İşletme ikramı' });
    const treated = r.ticket.lines.find((l: any) => l.treat);
    expect((await db.query(`SELECT treat_cost FROM pos_ticket_lines WHERE id = $1`, [treated.id])).rows[0].treat_cost).toBe(10_000);
    expect(r.result).toMatchObject({ cost: 10_000 });
    r = await cmd(M(), r.ticket, { type: 'TREAT', lineId: cay.id, reason: 'İşletme ikramı' });
    expect(r.result.cost).toBeNull();
    const log = (await api(A).get('/pos/ops/log').query({ businessId: A.businessId }).expect(200)).body;
    const rows = log.events.filter((e: any) => e.type === 'TREAT' && e.ticketId === t.id);
    expect(rows.map((e: any) => [e.cost, e.costNote])).toEqual(expect.arrayContaining([[10_000, null], [null, 'Reçete yok']]));
    r = await cmd(M(), r.ticket, { type: 'UNTREAT', lineId: treated.id });
    expect((await db.query(`SELECT treat_cost FROM pos_ticket_lines WHERE id = $1`, [treated.id])).rows[0].treat_cost).toBeNull();
  });

  // ---- 2. Taşımayı geri alma ----

  it('ürün taşıma geri alınır: boş masada açılan adisyon kapanır; kısmi taşıma kaynaktaki kalemle birleşir', async () => {
    const src = await openTable(L(), 'M1', [[kebapId, 2], [cayId, 2]]);
    const kebap = src.lines.find((l: any) => l.menuItemId === kebapId);
    const moved = await cmd(L(), src, { type: 'MOVE_LINES', tableId: tables.M2, lines: [{ lineId: kebap.id, quantity: 1 }] });
    expect(moved.undo).toMatchObject({ type: 'UNDO_MOVE', eventId: moved.eventId });
    const targetId = moved.result.to.ticketId;
    expect(moved.result.to.created).toBe(true);
    // Hedef adisyondan geri alınır.
    const target = await get(L(), targetId);
    const undo = await cmd(L(), target, { type: 'UNDO_MOVE', eventId: moved.eventId });
    expect(undo.ticket).toMatchObject({ id: targetId, status: 'CANCELLED' });
    const back = await get(L(), src.id);
    expect(back.lines.map((l: any) => [l.id, l.name, l.quantity])).toEqual([
      [kebap.id, 'Kebap', 2],
      [expect.any(String), 'Çay', 2],
    ]);
    expect(back.total).toBe(64_000);
    expect((await db.query(`SELECT count(*)::int AS n FROM pos_tickets WHERE table_id = $1 AND status = 'OPEN'`, [tables.M2])).rows[0].n).toBe(0);
    expect((await db.query(`SELECT count(*)::int AS n FROM sales WHERE external_id = $1`, [targetId])).rows[0].n).toBe(0);
    expect((await cmd(L(), back, { type: 'UNDO_MOVE', eventId: moved.eventId }, 400)).code).toBe('POS_UNDO_INVALID');
  });

  it('kaynağı boşaltan ürün taşıma geri alınınca kaynak yeniden açılır; hedefte taşınan kaleme dokunulduysa 409 POS_UNDO_STALE', async () => {
    const src = await openTable(L(), 'M3', [[pideId, 1]], 2);
    const dst = await openTable(L(), 'M4', [[cayId, 1]]);
    const moved = await cmd(L(), src, { type: 'MOVE_LINES', targetTicketId: dst.id, lines: [{ lineId: src.lines[0].id }] });
    expect(moved.ticket.status).toBe('MERGED');
    const target = await get(L(), dst.id);
    const undo = await cmd(L(), target, { type: 'UNDO_MOVE', eventId: moved.eventId });
    expect(undo.ticket.lines.map((l: any) => l.name)).toEqual(['Çay']);
    const back = await get(L(), src.id);
    expect(back).toMatchObject({ status: 'OPEN', tableId: tables.M3, total: 20_000, guestCount: 2 });
    expect(back.lines.map((l: any) => l.name)).toEqual(['Pide']);
    // Hedefte dokunulan kalem: geri alınamaz.
    const again = await cmd(L(), back, { type: 'MOVE_LINES', targetTicketId: dst.id, lines: [{ lineId: back.lines[0].id }] });
    let t2 = await get(L(), dst.id);
    t2 = (await cmd(L(), t2, { type: 'TREAT', lineId: back.lines[0].id, reason: 'İşletme ikramı', ...approve() })).ticket;
    expect((await cmd(L(), t2, { type: 'UNDO_MOVE', eventId: again.eventId }, 409)).code).toBe('POS_UNDO_STALE');
  });

  it('masa taşıma geri alınır; eski masa doluysa 409 TABLE_OCCUPIED; hızlı satıştan masaya taşıma geri alınınca masasız hızlı satış olur; 30 dk sonra 409 POS_UNDO_EXPIRED', async () => {
    const t = await openTable(L(), 'M5', [[cayId, 1]]);
    const moved = await cmd(L(), t, { type: 'MOVE_TABLE', tableId: tables.M6 });
    expect(moved.undo).toMatchObject({ type: 'UNDO_MOVE', eventId: moved.eventId, ticketId: t.id });
    const undo = await cmd(L(), moved.ticket, { type: 'UNDO_MOVE', eventId: moved.eventId });
    expect(undo.ticket).toMatchObject({ tableId: tables.M5, tableName: 'M5' });
    // Eski masa dolu.
    const m2 = await cmd(L(), undo.ticket, { type: 'MOVE_TABLE', tableId: tables.M7 });
    await openTable(L(), 'M5', [[cayId, 1]]);
    expect((await cmd(L(), m2.ticket, { type: 'UNDO_MOVE', eventId: m2.eventId }, 409)).code).toBe('TABLE_OCCUPIED');
    // Hızlı satıştan masaya.
    const q = await quick(L(), [[kebapId, 1]]);
    const toTable = await cmd(L(), await lock(L(), q.id), { type: 'MOVE_TABLE', tableId: tables.M8 });
    expect(toTable.ticket).toMatchObject({ tableId: tables.M8, orderType: 'DINE_IN' });
    const backQuick = await cmd(L(), toTable.ticket, { type: 'UNDO_MOVE', eventId: toTable.eventId });
    expect(backQuick.ticket).toMatchObject({ tableId: null, orderType: 'TAKEAWAY' });
    expect((await saleOf(q.id)).table_name).toBeNull();
    // 30 dakika sınırı.
    const late = await cmd(L(), backQuick.ticket, { type: 'MOVE_TABLE', tableId: tables.M9 });
    await ageEvent(late.eventId, 31 * 60_000);
    expect((await cmd(L(), late.ticket, { type: 'UNDO_MOVE', eventId: late.eventId }, 409)).code).toBe('POS_UNDO_EXPIRED');
    // Yetkisiz garson onay ister (taşıma yetkisiyle aynı).
    const w = await openTable(W(), 'M10', [[cayId, 1]]);
    const wm = await cmd(W(), w, { type: 'MOVE_TABLE', tableId: tables.M11, ...approve() });
    expect((await cmd(W(), wm.ticket, { type: 'UNDO_MOVE', eventId: wm.eventId }, 403)).code).toBe('POS_APPROVAL_REQUIRED');
  });

  // ---- 3. Kişi başı servis ----

  it('kişi başı serviste kişi sayısı: bilinmiyorsa ücret 0 ve needsGuestCount; uygularken kişi sayısı istenir ve adisyona yazılır', async () => {
    await policy({ serviceChargeType: 'PER_GUEST', serviceChargeValue: 1_000, serviceChargeAuto: true, serviceChargeOrderTypes: ['DINE_IN'] });
    let t = await openTable(L(), 'M12', [[kebapId, 1]]);
    expect(t).toMatchObject({ serviceChargeTotal: 0, total: 30_000, needsGuestCount: true });
    t = (await cmd(L(), await lock(L(), t.id), { type: 'SET_INFO', guestCount: 3 })).ticket;
    expect(t).toMatchObject({ serviceChargeTotal: 3_000, total: 33_000, needsGuestCount: false });
    let q = await quick(M(), [[cayId, 1]]);
    q = await lock(M(), q.id);
    expect((await cmd(M(), q, { type: 'SERVICE_CHARGE', serviceCharge: 'APPLY' }, 400)).code).toBe('POS_GUEST_COUNT_REQUIRED');
    q = (await cmd(M(), q, { type: 'SERVICE_CHARGE', serviceCharge: 'APPLY', guestCount: 2 })).ticket;
    expect(q).toMatchObject({ guestCount: 2, serviceChargeTotal: 2_000, total: 4_000 });
    await policy({});
  });

  it('otomatik servis yalnız seçilen satış türüne eklenir: masa seçiliyken hızlı satışa, gel-al seçiliyken masaya eklenmez', async () => {
    const auto = (types: string[]) => policy({ serviceChargeType: 'PERCENT', serviceChargeValue: 1_000, serviceChargeAuto: true, serviceChargeOrderTypes: types });
    await auto(['DINE_IN']);
    expect(await openTable(L(), 'M13', [[kebapId, 1]], 2)).toMatchObject({ orderType: 'DINE_IN', serviceChargeTotal: 3_000, total: 33_000 });
    expect(await quick(L(), [[kebapId, 1]])).toMatchObject({ orderType: 'TAKEAWAY', serviceCharge: null, serviceChargeTotal: 0, total: 30_000 });
    await auto(['TAKEAWAY']);
    expect(await openTable(L(), 'M14', [[kebapId, 1]], 2)).toMatchObject({ orderType: 'DINE_IN', serviceCharge: null, serviceChargeTotal: 0, total: 30_000 });
    expect(await quick(L(), [[kebapId, 1]])).toMatchObject({ orderType: 'TAKEAWAY', serviceChargeTotal: 3_000, total: 33_000 });
    // Sabit tutar ürün sayısıyla çoğalmaz; otomatik ekleme kapalıyken seçili türe de eklenmez.
    const fixed = (serviceChargeAuto: boolean) => policy({ serviceChargeType: 'FIXED', serviceChargeValue: 1_500, serviceChargeAuto, serviceChargeOrderTypes: ['TAKEAWAY'] });
    await fixed(true);
    expect(await quick(L(), [[kebapId, 1], [cayId, 2]])).toMatchObject({ serviceChargeTotal: 1_500, total: 35_500 });
    await fixed(false);
    expect(await quick(L(), [[kebapId, 1]])).toMatchObject({ serviceCharge: null, serviceChargeTotal: 0, total: 30_000 });
    await policy({});
  });

  // ---- 4 + 5 + 6. Fiyat ----

  it('fiyat artırma ayrı yetki: yalnız düşürme yetkisi olan artırmada onay ister (onaycılar artırma yetkisiyle); terminal paketi yetkiyi verir', async () => {
    const t = await quick(P(), [[pideId, 1]]);
    const l = await lock(P(), t.id);
    const need = await cmd(P(), l, { type: 'PRICE_OVERRIDE', lineId: t.lines[0].id, unitPrice: 25_000, reason: 'Fiyat hatalı' }, 403);
    expect(need).toMatchObject({ code: 'POS_APPROVAL_REQUIRED', action: 'PRICE_INCREASE', reasons: ['PERMISSION'] });
    expect(need.approvers.map((a: any) => a.name)).toEqual(['Mine Müdür']);
    expect((await P().get('/pos/terminal/approvers').query({ action: 'PRICE_INCREASE' }).expect(200)).body.map((a: any) => a.name)).toEqual(['Mine Müdür']);
    const down = await cmd(P(), l, { type: 'PRICE_OVERRIDE', lineId: t.lines[0].id, unitPrice: 18_000, reason: 'Fiyat hatalı' });
    expect(down.ticket.lines[0].unitPrice).toBe(18_000);
    const up = await cmd(P(), down.ticket, { type: 'PRICE_OVERRIDE', lineId: t.lines[0].id, unitPrice: 25_000, reason: 'Fiyat hatalı', ...approve() });
    expect(up.ticket.lines[0].unitPrice).toBe(25_000);
    expect((await P().get('/pos/terminal/ops').expect(200)).body.can).toMatchObject({ priceOverride: true, priceIncrease: false });
    expect((await M().get('/pos/terminal/ops').expect(200)).body.can).toMatchObject({ priceOverride: true, priceIncrease: true });
    // Hazır rollerde yetki: şube müdürü artırabilir.
    const roles = (await api(A).get('/roles').expect(200)).body;
    const bm = roles.find((r: any) => r.name === 'Şube Müdürü');
    expect(JSON.stringify(bm)).toContain('POS_PRICE_INCREASE');
  });

  it('çoklu kalemde fiyat değişikliği: menü, aynı fiyatlı ve ikram kalemler atlanır; değişen ve atlanan sayısı döner; kapı toplam düşüşle bir kez; fiyat değişikliği kaydına düşer', async () => {
    await api(A).put('/pos/ops/rules').send({ businessId: A.businessId, rules: [{ action: 'PRICE_DROP', enabled: true, threshold: 5_000 }] }).expect(200);
    let t = await quick(L(), [[pideId, 2], [kebapId, 1], [menuId, 1], [cayId, 1]]);
    const pide = t.lines.find((l: any) => l.menuItemId === pideId);
    const kebap = t.lines.find((l: any) => l.menuItemId === kebapId);
    const set = t.lines.find((l: any) => l.menuItemId === menuId);
    const cay = t.lines.find((l: any) => l.menuItemId === cayId);
    t = await lock(M(), t.id);
    t = (await cmd(M(), t, { type: 'TREAT', lineId: cay.id, reason: 'İşletme ikramı' })).ticket;
    await M().post(`/pos/tickets/${t.id}/unlock`).expect(200);
    // Vardiya sorumlusunun fiyat yetkisi yok; yönetici onayıyla toplam düşüş (2 × 2.000) tek kapıda.
    t = await lock(L(), t.id);
    const need = await cmd(L(), t, { type: 'PRICE_OVERRIDE', lineIds: [pide.id, kebap.id, set.id, cay.id], unitPrice: 18_000, reason: 'Fiyat hatalı' }, 403);
    expect(need).toMatchObject({ code: 'POS_APPROVAL_REQUIRED', action: 'PRICE_DROP', amount: 4_000 + 12_000 });
    const ok = await cmd(L(), t, { type: 'PRICE_OVERRIDE', lineIds: [pide.id, kebap.id, set.id, cay.id], unitPrice: 18_000, reason: 'Fiyat hatalı', ...approve() });
    expect(ok.result).toMatchObject({ changed: 2, skipped: 2 });
    expect(ok.result.skippedLines).toEqual([
      { lineId: set.id, name: 'Kebap menü', reason: 'SET', message: expect.any(String) },
      { lineId: cay.id, name: 'Çay', reason: 'TREAT', message: expect.any(String) },
    ]);
    expect(ok.ticket.lines.filter((l: any) => l.unitPrice === 18_000).map((l: any) => l.name).sort()).toEqual(['Kebap', 'Pide']);
    expect((await db.query(`SELECT count(*)::int AS n FROM pos_approvals WHERE ticket_id = $1 AND status = 'APPROVED'`, [t.id])).rows[0].n).toBe(1);
    const pc = (await db.query(`SELECT product_name, old_price, new_price, reason FROM sale_price_changes WHERE account_id = $1 AND external_id LIKE $2 ORDER BY product_name`, [A.accountId, `pos-line:%`])).rows;
    expect(pc).toEqual(expect.arrayContaining([
      { product_name: 'Kebap', old_price: 30_000, new_price: 18_000, reason: 'Fiyat hatalı' },
      { product_name: 'Pide', old_price: 20_000, new_price: 18_000, reason: 'Fiyat hatalı' },
    ]));
    // Hepsi atlanırsa 400 ve atlananlar.
    const none = await cmd(L(), ok.ticket, { type: 'PRICE_OVERRIDE', lineIds: [pide.id], unitPrice: 18_000, reason: 'Fiyat hatalı' }, 400);
    expect(none).toMatchObject({ code: 'POS_PRICE_SAME', skippedLines: [expect.objectContaining({ lineId: pide.id, reason: 'SAME_PRICE' })] });
    await api(A).put('/pos/ops/rules').send({ businessId: A.businessId, rules: [{ action: 'PRICE_DROP', enabled: false, threshold: 0 }] }).expect(200);
  });

  it('açık fiyatlı ürün önerilenden farklı fiyatla eklenince fiyat değişikliği kaydı ("Açık fiyat") yazılır; aynı fiyatla yazılmaz', async () => {
    let t = (await W().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    t = (await cmd(W(), t, { type: 'ADD_ITEM', menuItemId: serbestId, unitPrice: 5_000 })).ticket;
    t = (await cmd(W(), t, { type: 'ADD_ITEM', menuItemId: serbestId, unitPrice: 7_250 })).ticket;
    const rows = (await db.query(`SELECT old_price, new_price, reason, changed_by_name FROM sale_price_changes WHERE account_id = $1 AND product_name = 'Serbest tutar'`, [A.accountId])).rows;
    expect(rows).toEqual([{ old_price: 5_000, new_price: 7_250, reason: 'Açık fiyat', changed_by_name: 'Ali Garson' }]);
    // Fiyat değişiklikleri raporunda satır ve 7 günlük adet etkisi.
    const report = (await api(A).get('/sales-reports/price-changes').query({ from: istDay(1), to: istDay(0) }).expect(200)).body;
    const row = report.rows.find((r: any) => r.name === 'Serbest tutar');
    expect(row).toMatchObject({ oldPrice: 5_000, newPrice: 7_250, reason: 'Açık fiyat', partial: true });
  });

  it('fiyat değişiklikleri raporu: değişiklikten önceki ve sonraki 7 günün satış adedi ve değişim yüzdesi (sonraki 7 gün dolmadıysa partial)', async () => {
    const before = await quick(M(), [[pideId, 2]], false);
    await cmd(M(), before, { type: 'PAY', paymentMethodId: cash.id, amount: 40_000 });
    let t = await quick(M(), [[pideId, 1]], false);
    t = (await cmd(M(), t, { type: 'PRICE_OVERRIDE', lineId: t.lines[0].id, unitPrice: 22_000, reason: 'Fiyat hatalı' })).ticket;
    await cmd(M(), t, { type: 'PAY', paymentMethodId: cash.id, amount: 22_000 });
    const report = (await api(A).get('/sales-reports/price-changes').query({ from: istDay(1), to: istDay(0) }).expect(200)).body;
    const row = report.rows.find((r: any) => r.name === 'Pide' && r.newPrice === 22_000);
    expect(row).toMatchObject({ qtyBefore7: 2, qtyAfter7: 1, qtyChangePercent: -50, partial: true });
    expect(report.columns.map((c: any) => c.key)).toEqual(expect.arrayContaining(['qtyBefore7', 'qtyAfter7', 'qtyChangePercent']));
    // Adisyonda değişen fiyat kendi fişini açar; katalogdan değişen fiyatın fişi yoktur.
    expect(report.columns.find((c: any) => c.key === 'receipt')).toMatchObject({ label: 'Fiş no' });
    const sale = (await db.query(`SELECT id, receipt_no FROM sales WHERE account_id = $1 AND external_id = $2`, [A.accountId, t.id])).rows[0];
    expect(row).toMatchObject({ _saleId: sale.id, receipt: sale.receipt_no });
    await api(A).patch(`/pos/menu/items/${pideId}`).send({ price: 20_500, priceReason: 'Zam' }).expect(200);
    await db.query(`UPDATE sale_price_changes SET external_id = 'pos-line:kasa:1' WHERE account_id = $1 AND reason = 'Zam'`, [A.accountId]);
    const again = (await api(A).get('/sales-reports/price-changes').query({ from: istDay(1), to: istDay(0) }).expect(200)).body;
    expect(again.rows.find((r: any) => r.reason === 'Zam')).toMatchObject({ receipt: null, _saleId: null });
    await api(A).patch(`/pos/menu/items/${pideId}`).send({ price: 20_000 }).expect(200);
  });

  // ---- 9. İndirim türü ekleri ----

  it('sepet büyürken uygulama anındaki üst sınır ve daralırken oran korunur', async () => {
    const d = (await api(A).post('/pos/ops/discounts').send({ businessId: A.businessId, name: 'Sınırlı', type: 'PERCENT', value: 2000, maxAmount: 5000 }).expect(201)).body;
    let t = await quick(M(), [[pideId, 1]], false);
    t = (await cmd(M(), t, { type: 'DISCOUNT', discountId: d.id })).ticket;
    expect(t.discount.amount).toBe(4000);
    await api(A).patch(`/pos/ops/discounts/${d.id}`).send({ maxAmount: 8000 }).expect(200);
    t = (await cmd(M(), t, { type: 'SET_QUANTITY', lineId: t.lines[0].id, quantity: 2 })).ticket;
    expect(t.discount.amount).toBe(5000);
    t = (await cmd(M(), t, { type: 'SET_QUANTITY', lineId: t.lines[0].id, quantity: 1 })).ticket;
    expect(t.discount.amount).toBe(4000);
    expect((await saleOf(t.id)).discount_total).toBe(4000);
  });

  it('adisyon ve kalem indirimi uygulama anındaki üst sınırı taşır; sınırsız ve tutar indiriminde boştur', async () => {
    const mk = async (body: Record<string, unknown>) => (await api(A).post('/pos/ops/discounts').send({ businessId: A.businessId, ...body }).expect(201)).body.id;
    const capped = await mk({ name: 'Sınır taşır', type: 'PERCENT', value: 2000, maxAmount: 5000 });
    const free = await mk({ name: 'Sınırı yok', type: 'PERCENT', value: 1000 });
    const amount = await mk({ name: 'Tutar indirimi', type: 'AMOUNT', value: 700 });
    let t = await quick(M(), [[pideId, 1]], false);
    t = (await cmd(M(), t, { type: 'DISCOUNT', discountId: capped })).ticket;
    await api(A).patch(`/pos/ops/discounts/${capped}`).send({ maxAmount: 8000 }).expect(200);
    // Okuma yolu da aynı değeri verir; türün sonradan değişen sınırı bu adisyonu etkilemez.
    expect((await M().get(`/pos/tickets/${t.id}`).expect(200)).body.discount).toMatchObject({ value: 2000, maxAmount: 5000 });
    for (const [id, maxAmount] of [[capped, 8000], [free, null], [amount, null]] as const) {
      let l = await quick(M(), [[pideId, 1]], false);
      l = (await cmd(M(), l, { type: 'DISCOUNT', lineId: l.lines[0].id, discountId: id })).ticket;
      expect(l.lines[0].discount).toHaveProperty('maxAmount', maxAmount);
    }
  });

  it('hedefi aşan indirim reddedilir, yetkisiz personel kalem ve adisyon indirimini yalnız onayla kaldırır', async () => {
    let t = await quick(W(), [[pideId, 1]], false);
    const reason = 'Sadık müşteri';
    expect((await cmd(W(), t, { type: 'DISCOUNT', discountType: 'AMOUNT', discountValue: 20_001, reason }, 400)).code).toBe('POS_DISCOUNT_INVALID');
    for (const scope of [{ lineId: t.lines[0].id }, {}]) {
      t = (await cmd(W(), t, { type: 'DISCOUNT', discountType: 'AMOUNT', discountValue: 500, reason, ...scope, ...approve() })).ticket;
      const remove = { type: 'REMOVE_DISCOUNT', ...scope };
      expect(await cmd(W(), t, remove, 403)).toMatchObject({ code: 'POS_APPROVAL_REQUIRED', action: 'DISCOUNT', amount: 500 });
      t = (await cmd(W(), t, { ...remove, ...approve() })).ticket;
      expect(t.total).toBe(20_000);
    }
  });

  it('kısmi iptalden sonra kalan adedin indirimi değişirse geri alma bu indirimi diğer adede taşımaz', async () => {
    const t = await quick(M(), [[pideId, 2]]);
    const removed = await cmd(M(), await lock(M(), t.id), { type: 'VOID_LINE', lineId: t.lines[0].id, quantity: 1, reason: 'Yanlış giriş' });
    const changed = await cmd(M(), removed.ticket, { type: 'DISCOUNT', lineId: t.lines[0].id, discountType: 'PERCENT', discountValue: 1000, reason: 'Sadık müşteri' });
    expect((await cmd(M(), changed.ticket, { type: 'UNDO_REMOVE', eventId: removed.eventId }, 409)).code).toBe('POS_UNDO_STALE');
  });

  it('kısıtlı türde yalnız listelenen yetkili rolün PIN’iyle indirim uygulanır', async () => {
    const role = (await api(A).get('/roles').expect(200)).body.find((r: any) => r.name === 'Şube Müdürü');
    const discount = (await api(A).post('/pos/ops/discounts').send({
      businessId: A.businessId, name: 'Yönetici indirimi', type: 'PERCENT', value: 1000, roleIds: [role.id],
    }).expect(201)).body;
    const t = await quick(W(), [[pideId, 1]], false);
    const apply = { type: 'DISCOUNT', discountId: discount.id };
    const need = await cmd(W(), t, apply, 403);
    expect(need.reasons).toContain('ROLE');
    expect(need.approvers.map((a: any) => a.name)).toEqual([manager.name]);
    expect((await cmd(W(), t, { ...apply, ...approve() })).ticket.total).toBe(18_000);
  });

  it('indirim türü: en çok tutar, açıklama zorunluluğu, rol kısıtı, pasif tür; kullanım sayısı; arşivli tür adıyla kalır, arşivden çıkar', async () => {
    const leadRole = (await api(A).get('/roles').expect(200)).body.find((r: any) => r.name === 'Vardiya Sorumlusu').id;
    const mk = async (body: Record<string, unknown>) => (await api(A).post('/pos/ops/discounts').send({ businessId: A.businessId, type: 'PERCENT', ...body }).expect(201)).body.id;
    const capped = await mk({ name: 'Öğrenci %20', value: 2_000, maxAmount: 5_000 });
    const noted = await mk({ name: 'Personel %50', value: 5_000, noteRequired: true });
    const roleOnly = await mk({ name: 'Sorumlu %10', value: 1_000, roleIds: [leadRole] });
    const passive = await mk({ name: 'Eski kampanya %5', value: 500, active: false });
    const term = (await M().get('/pos/terminal/ops').expect(200)).body.discounts.map((d: any) => d.name);
    expect(term).toEqual(expect.arrayContaining(['Öğrenci %20', 'Personel %50']));
    expect(term).not.toContain('Eski kampanya %5');
    // Rolü kısıtlı tür terminalde görünür ama `restricted`: seçilirse yerinde onaya düşer (ROLE).
    expect((await M().get('/pos/terminal/ops').expect(200)).body.discounts.find((d: any) => d.name === 'Sorumlu %10')).toMatchObject({ restricted: true });
    expect((await L().get('/pos/terminal/ops').expect(200)).body.discounts.find((d: any) => d.name === 'Sorumlu %10')).toMatchObject({ restricted: false });
    expect((await M().get('/pos/terminal/ops').expect(200)).body.discounts.find((d: any) => d.name === 'Personel %50')).toMatchObject({ noteRequired: true });
    let t = await quick(M(), [[kebapId, 1], [pideId, 1]]);
    t = await lock(M(), t.id);
    expect((await cmd(M(), t, { type: 'DISCOUNT', discountId: passive }, 400)).code).toBe('POS_DISCOUNT_INACTIVE');
    expect((await cmd(M(), t, { type: 'DISCOUNT', discountId: noted }, 422)).code).toBe('NOTE_REQUIRED');
    const gated = await cmd(M(), t, { type: 'DISCOUNT', discountId: roleOnly }, 403);
    expect(['POS_APPROVAL_REQUIRED', 'POS_NO_APPROVER']).toContain(gated.code);
    expect(gated.reasons).toContain('ROLE');
    // Onaylayabilecekler yalnız türün rollerinden (POS_APPROVE + POS_DISCOUNT + rol listede).
    for (const a of gated.approvers) expect(a.membershipId).not.toBe(undefined);
    // %20 × 50.000 = 10.000; en çok 5.000.
    const d = await cmd(M(), t, { type: 'DISCOUNT', discountId: capped });
    expect(d.result).toMatchObject({ amount: 5_000, capped: true, discountName: 'Öğrenci %20' });
    expect(d.ticket).toMatchObject({ discountTotal: 5_000, total: 45_000, discount: { name: 'Öğrenci %20' } });
    const cfg = (await api(A).get('/pos/ops').query({ businessId: A.businessId }).expect(200)).body;
    expect(cfg.discounts.find((x: any) => x.id === capped)).toMatchObject({ maxAmount: 5_000, noteRequired: false, active: true, usage: { count: 1, amount: 5_000 } });
    expect(cfg.discounts.find((x: any) => x.id === roleOnly)).toMatchObject({ roleIds: [leadRole] });
    // Arşivli tür eski adisyonda ve satış kaydında adıyla kalır.
    await api(A).patch(`/pos/ops/discounts/${capped}`).send({ archived: true }).expect(200);
    const again = await cmd(M(), d.ticket, { type: 'SET_TICKET_NOTE', ticketNote: 'yeniden yansıt' });
    expect(again.ticket.discount).toMatchObject({ name: 'Öğrenci %20' });
    expect((await saleOf(t.id)).discount_name).toBe('Öğrenci %20');
    expect((await api(A).get('/pos/ops').query({ businessId: A.businessId }).expect(200)).body.discounts.find((x: any) => x.id === capped).archived).toBe(true);
    expect((await api(A).get('/pos/ops').query({ businessId: A.businessId, includeArchived: 'false' }).expect(200)).body.discounts.map((x: any) => x.id)).not.toContain(capped);
    await api(A).patch(`/pos/ops/discounts/${capped}`).send({ archived: false, active: true, maxAmount: null }).expect(200);
    expect((await api(A).get('/pos/ops').query({ businessId: A.businessId }).expect(200)).body.discounts.find((x: any) => x.id === capped)).toMatchObject({ archived: false, maxAmount: null });
  });
});
