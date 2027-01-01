/**
 * POS-3: salon ve masalar uçtan uca: bölüm, ızgara, yerleşim kaydı (sürüm,
 * çakışma, arşivleme), toplu masa, masaya adisyon (DINE_IN, garson, kişi),
 * çoklu adisyon ve kişi sayısı ayarları, SET_INFO/SET_WAITER/SET_STAGE,
 * masa durumları ve renk kuralları, satış kaydına masa bilgisi, masa raporu
 * ve hesap ayrımı. Gerçek PostgreSQL ve kısıtlı uygulama rolüyle.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(120_000);

const DAY = 86_400_000;
const istDay = (offset: number) => new Date(Date.now() + 3 * 3600_000 - offset * DAY).toISOString().slice(0, 10);

const tbl = (name: string, x: number, y: number, extra: Record<string, unknown> = {}) => ({ name, shape: 'RECT', x, y, w: 1, h: 1, rotation: 0, seats: 4, ...extra });

describe('POS-3 salon ve masalar', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let db: Client;
  let waiter: Person;
  let waiter2: Person;
  let lead: Person;
  let deviceToken: string;
  let sW: string;
  let sL: string;
  let cayId: string;
  let cash: { id: string };
  let salon: any;
  let bahce: any;
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login, cmd } = kit;
  const W = () => terminal(deviceToken, sW);
  const L = () => terminal(deviceToken, sL);
  const range = { from: istDay(1), to: istDay(0) };

  const plan = async () => (await api(A).get('/pos/floor-plan').query({ branchId: A.branchId }).expect(200)).body;
  const areaOf = async (id: string) => (await plan()).areas.find((a: any) => a.id === id);
  const saveLayout = (areaId: string, layoutVersion: number, tables: object[], fixtures: object[] = []) => api(A).put(`/pos/areas/${areaId}/layout`).send({ layoutVersion, tables, fixtures });
  const tableId = async (name: string) => (await plan()).areas.flatMap((a: any) => a.tables).find((t: any) => t.name === name).id as string;
  const openAt = (t: ReturnType<typeof terminal>, tId: string, extra: Record<string, unknown> = {}) => t.post('/pos/tickets').send({ clientOpId: randomUUID(), tableId: tId, ...extra });
  const floorTable = async (tId: string) => (await W().get('/pos/floor').expect(200)).body.areas.flatMap((a: any) => a.tables).find((t: any) => t.id === tId);
  const putSettings = (settings: Record<string, unknown>) => api(A).put('/pos/settings').send({ businessId: A.businessId, settings }).expect(200);

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Masalı Lokanta');
    B = await signup(app, 'Başka Lokanta');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    await api(B, B).put('/modules/POS').send({ enabled: true }).expect(200);
    waiter = await invite('Personel', [{ branchId: A.branchId }], 'Ali Garson');
    waiter2 = await invite('Personel', [{ branchId: A.branchId }], 'Veli Garson');
    lead = await invite('Vardiya Sorumlusu', [{ branchId: A.branchId }], 'Selin Sorumlu');
    for (const [p, pin] of [[waiter, '1357'], [waiter2, '2468'], [lead, '9753']] as const) await api(A).put(`/pos/staff/${p.membershipId}/pin`).send({ pin }).expect(200);
    cayId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Çay', price: 2_000, taxRateBp: 1000 }).expect(201)).body.id;
    cash = (await api(A).get('/pos/payment-methods').query({ businessId: A.businessId }).expect(200)).body.methods.find((m: any) => m.kind === 'CASH');
    deviceToken = (await pairedTerminal(A, A.branchId, 'Salon kasa')).deviceToken;
    sW = await login(deviceToken, waiter.membershipId, '1357');
    sL = await login(deviceToken, lead.membershipId, '9753');
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('bölüm oluşturulur; yeni bölüm listenin başına gelir; aynı ad reddedilir', async () => {
    salon = (await api(A).post('/pos/areas').send({ branchId: A.branchId, name: 'Salon' }).expect(201)).body;
    expect(salon).toMatchObject({ name: 'Salon', gridCols: 10, gridRows: 5, layoutVersion: 1, tables: [], colorRules: null });
    bahce = (await api(A).post('/pos/areas').send({ branchId: A.branchId, name: 'Bahçe', gridCols: 3, gridRows: 3 }).expect(201)).body;
    expect((await plan()).areas.map((a: any) => a.name)).toEqual(['Bahçe', 'Salon']);
    const dup = await api(A).post('/pos/areas').send({ branchId: A.branchId, name: 'salon' }).expect(400);
    expect(dup.body.code).toBe('POS_AREA_NAME_TAKEN');
  });

  it('yerleşim: ızgara dışı, çakışma, ad tekrarı 400; sürüm tutmazsa 409; ızgara masaları kesemeyecek kadar küçültülemez', async () => {
    const out = await saveLayout(salon.id, 1, [tbl('Masa 1', 9, 0, { w: 2 })]).expect(400);
    expect(out.body.code).toBe('POS_LAYOUT_INVALID');
    // 90° döndürülmüş 1×2 masa 2×1 yer kaplar.
    expect((await saveLayout(salon.id, 1, [tbl('Masa 1', 0, 4, { h: 2 })]).expect(400)).body.code).toBe('POS_LAYOUT_INVALID');
    await saveLayout(salon.id, 1, [tbl('Masa 1', 8, 4, { h: 2, rotation: 90 })]).expect(200).then((r) => expect(r.body.layoutVersion).toBe(2));
    const overlap = await saveLayout(salon.id, 2, [tbl('Masa 1', 0, 0, { w: 2 }), tbl('Masa 2', 1, 0)]).expect(400);
    expect(overlap.body).toMatchObject({ code: 'POS_LAYOUT_INVALID' });
    expect(overlap.body.message).toContain('üst üste');
    const dupName = await saveLayout(salon.id, 2, [tbl('Masa 1', 0, 0), tbl('masa 1', 2, 0)]).expect(400);
    expect(dupName.body.code).toBe('POS_LAYOUT_INVALID');
    // Türkçede farklı, veritabanının tekil dizininde (lower) aynı adlar da reddedilir (genel 409 değil).
    expect((await saveLayout(salon.id, 2, [tbl('MASI', 0, 0), tbl('masi', 2, 0)]).expect(400)).body.code).toBe('POS_LAYOUT_INVALID');
    const stale = await saveLayout(salon.id, 1, [tbl('Masa 1', 0, 0)]).expect(409);
    expect(stale.body).toMatchObject({ code: 'POS_LAYOUT_VERSION', layoutVersion: 2 });

    const m1 = (await areaOf(salon.id)).tables[0].id;
    const saved = (await saveLayout(salon.id, 2, [{ ...tbl('Masa 1', 8, 0), id: m1 }, tbl('Masa 2', 0, 0), tbl('Masa 3', 2, 0, { shape: 'ROUND', seats: 2 })]).expect(200)).body;
    expect(saved.tables.map((t: any) => t.name)).toEqual(['Masa 1', 'Masa 2', 'Masa 3']);
    expect(saved.tables[0].id).toBe(m1);
    expect(saved.layoutVersion).toBe(3);

    // Masa 1 x=8'de: 8 sütuna küçültülemez, 9'a olur.
    const shrink = await api(A).patch(`/pos/areas/${salon.id}`).send({ gridCols: 8 }).expect(400);
    expect(shrink.body.code).toBe('POS_LAYOUT_OUT_OF_GRID');
    const ok = (await api(A).patch(`/pos/areas/${salon.id}`).send({ gridCols: 9 }).expect(200)).body;
    expect(ok).toMatchObject({ gridCols: 9, layoutVersion: 4 });

    // Bahçede aynı ad (şubede tekil) kullanılamaz.
    const clash = await saveLayout(bahce.id, 1, [tbl('MASA 2', 0, 0)]).expect(400);
    expect(clash.body.code).toBe('POS_TABLE_NAME_TAKEN');
  });

  it('listede olmayan masa arşivlenir; açık adisyonlu masa kaldırılamaz (409 POS_TABLE_HAS_OPEN)', async () => {
    const a = await areaOf(salon.id);
    const [m1, m2, m3] = a.tables;
    const t = (await openAt(W(), m2.id, { guestCount: 2 }).expect(200)).body.ticket;
    const keep = [m1, m3].map((x: any) => ({ ...tbl(x.name, x.x, x.y), id: x.id }));
    const busy = await saveLayout(salon.id, a.layoutVersion, keep).expect(409);
    expect(busy.body.code).toBe('POS_TABLE_HAS_OPEN');
    expect(busy.body.message).toContain('Masa 2');
    await cmd(W(), t, { type: 'DISCARD' });

    const res = (await saveLayout(salon.id, a.layoutVersion, [...keep, tbl('Masa 4', 0, 1)]).expect(200)).body;
    expect(res.tables.map((x: any) => x.name)).toEqual(['Masa 1', 'Masa 3', 'Masa 4']);
    const row = (await db.query('SELECT archived_at FROM pos_tables WHERE id = $1', [m2.id])).rows[0];
    expect(row.archived_at).not.toBeNull();
    // Arşivlenen masanın adı yeniden kullanılabilir; arşivli masaya adisyon açılamaz.
    expect((await openAt(W(), m2.id).expect(400)).body.code).toBe('POS_TABLE_NOT_FOUND');
  });

  it('toplu masa: adlar şubede kaldığı numaradan devam eder; ızgara dolunca POS_LAYOUT_FULL', async () => {
    const r1 = (await api(A).post(`/pos/areas/${bahce.id}/tables`).send({ count: 3 }).expect(201)).body;
    // Salonda Masa 1, 3, 4 var: Bahçe 5'ten başlar.
    expect(r1.created).toEqual(['Masa 5', 'Masa 6', 'Masa 7']);
    expect(r1.tables.map((t: any) => [t.x, t.y])).toEqual([[0, 0], [1, 0], [2, 0]]);
    const r2 = (await api(A).post(`/pos/areas/${bahce.id}/tables`).send({ count: 4, prefix: 'B', seats: 2 }).expect(201)).body;
    expect(r2.created).toEqual(['B 1', 'B 2', 'B 3', 'B 4']);
    expect(r2.tables.find((t: any) => t.name === 'B 1').seats).toBe(2);
    // 9 hücrenin 7'si dolu: 5 istenir, 2 açılır.
    const r3 = (await api(A).post(`/pos/areas/${bahce.id}/tables`).send({ count: 5, prefix: 'B' }).expect(201)).body;
    expect(r3.created).toEqual(['B 5', 'B 6']);
    const full = await api(A).post(`/pos/areas/${bahce.id}/tables`).send({ count: 1 }).expect(400);
    expect(full.body.code).toBe('POS_LAYOUT_FULL');
  });

  it('masaya adisyon: DINE_IN, garson açan, kişi sayısı; dolu masaya ikinci adisyon 409 TABLE_OCCUPIED, multiTicket açılınca açılır', async () => {
    const m1 = await tableId('Masa 1');
    const t = (await openAt(W(), m1, { guestCount: 4, customerName: ' Ayşe Hanım ' }).expect(200)).body.ticket;
    expect(t).toMatchObject({ orderType: 'DINE_IN', tableId: m1, tableName: 'Masa 1', areaName: 'Salon', guestCount: 4, customerName: 'Ayşe Hanım', waiterMembershipId: waiter.membershipId, waiterName: 'Ali Garson' });
    expect(t.lock).toMatchObject({ membershipId: waiter.membershipId, name: 'Ali Garson' });
    const occ = await openAt(L(), m1).expect(409);
    expect(occ.body).toMatchObject({ code: 'TABLE_OCCUPIED', tickets: [{ id: t.id, number: t.number }] });

    await putSettings({ multiTicket: true });
    // Planda boş görünen masa o arada dolduysa ikinci adisyon yanlışlıkla açılmaz; bilerek açılan açılır.
    const stale = await openAt(L(), m1, { expectEmpty: true }).expect(409);
    expect(stale.body).toMatchObject({ code: 'TABLE_OCCUPIED', tickets: [{ id: t.id, number: t.number }] });
    expect((await floorTable(m1)).tickets).toHaveLength(1);
    const second = (await openAt(L(), m1).expect(200)).body.ticket;
    expect(second).toMatchObject({ tableId: m1, waiterName: 'Selin Sorumlu' });
    expect((await floorTable(m1)).tickets.map((x: any) => x.id)).toEqual([t.id, second.id]);
    await cmd(L(), second, { type: 'DISCARD' });
    await cmd(W(), t, { type: 'DISCARD' });

    // Kişi sayısı zorunluyken kişisiz açılış 400; masasız (hızlı) satışta sorulmaz.
    await putSettings({ guestCountRequired: true });
    expect((await openAt(W(), m1).expect(400)).body.code).toBe('POS_GUEST_COUNT_REQUIRED');
    const q = (await W().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    expect(q.orderType).toBe('TAKEAWAY');
    await cmd(W(), q, { type: 'DISCARD' });
    const g = (await openAt(W(), m1, { guestCount: 2 }).expect(200)).body.ticket;
    // Zorunluyken kişi sayısı silinemez.
    expect((await W().post(`/pos/tickets/${g.id}/commands`).send({ clientOpId: randomUUID(), version: g.version, type: 'SET_INFO', guestCount: null }).expect(400)).body.code).toBe('POS_GUEST_COUNT_REQUIRED');
    await cmd(W(), g, { type: 'DISCARD' });
    await putSettings({});
  });

  it('SET_INFO, SET_WAITER (Personel başkasına atayamaz, Vardiya Sorumlusu atar), SET_STAGE', async () => {
    const m3 = await tableId('Masa 3');
    let t = (await openAt(W(), m3, { guestCount: 2 }).expect(200)).body.ticket;
    t = (await cmd(W(), t, { type: 'SET_INFO', guestCount: 5, customerName: 'Mehmet Bey' })).ticket;
    expect(t).toMatchObject({ guestCount: 5, customerName: 'Mehmet Bey' });
    // Kendine atama serbest; başkasına POS_ASSIGN_WAITER ister (Personel rolünde yok).
    t = (await cmd(W(), t, { type: 'SET_WAITER', membershipId: waiter.membershipId })).ticket;
    const denied = await W().post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: t.version, type: 'SET_WAITER', membershipId: waiter2.membershipId }).expect(403);
    expect(denied.body.code).toBe('POS_ASSIGN_NOT_ALLOWED');
    await W().post(`/pos/tickets/${t.id}/unlock`).expect(200);
    t = (await cmd(L(), t, { type: 'SET_WAITER', membershipId: waiter2.membershipId })).ticket;
    expect(t).toMatchObject({ waiterMembershipId: waiter2.membershipId, waiterName: 'Veli Garson' });
    // Bu şubede satış yapamayan (bilinmeyen) üyelik garson olamaz.
    expect((await L().post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: t.version, type: 'SET_WAITER', membershipId: randomUUID() }).expect(400)).body.code).toBe('POS_WAITER_INVALID');

    // Boş adisyonda hesap istenemez.
    expect((await L().post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: t.version, type: 'SET_STAGE', stage: 'BILL' }).expect(400)).body.code).toBe('POS_TICKET_EMPTY');
    t = (await cmd(L(), t, { type: 'ADD_ITEM', menuItemId: cayId })).ticket;
    // Ödeme ekranını açmak hesap istemek değildir; istenmiş hesabın anı korunur.
    t = (await cmd(L(), t, { type: 'SET_STAGE', stage: 'PAYING' })).ticket;
    expect(t).toMatchObject({ billRequestedAt: null, payingAt: expect.any(String) });
    t = (await cmd(L(), t, { type: 'SET_STAGE', stage: 'BILL' })).ticket;
    expect(t.billRequestedAt).toBeTruthy();
    expect(t.payingAt).toBeNull();
    const asked = t.billRequestedAt;
    t = (await cmd(L(), t, { type: 'SET_STAGE', stage: 'PAYING' })).ticket;
    expect(t).toMatchObject({ billRequestedAt: asked, payingAt: expect.any(String) });
    t = (await cmd(L(), t, { type: 'SET_STAGE', stage: 'ORDERING' })).ticket;
    expect(t).toMatchObject({ billRequestedAt: null, payingAt: null });
    const events = (await db.query(`SELECT type FROM pos_ticket_events WHERE ticket_id = $1 ORDER BY version_after`, [t.id])).rows.map((r) => r.type);
    expect(events).toEqual(['OPEN', 'SET_INFO', 'SET_WAITER', 'SET_WAITER', 'ADD_ITEM', 'SET_STAGE', 'SET_STAGE', 'SET_STAGE', 'SET_STAGE']);
    t = (await cmd(L(), t, { type: 'REMOVE_LINE', lineId: t.lines[0].id })).ticket;
    await cmd(L(), t, { type: 'DISCARD' });
  });

  it('/pos/floor durumları: EMPTY → WAITING → OPEN → BILL → PAYING → (closeTableOnPay=false) DIRTY → temizlendi EMPTY', async () => {
    await putSettings({ closeTableOnPay: false });
    const m4 = await tableId('Masa 4');
    expect(await floorTable(m4)).toMatchObject({ state: 'EMPTY', tickets: [], minutesOpen: null, dirtyAt: null });
    let t = (await openAt(W(), m4, { guestCount: 3 }).expect(200)).body.ticket;
    expect((await floorTable(m4)).state).toBe('WAITING');
    t = (await cmd(W(), t, { type: 'ADD_ITEM', menuItemId: cayId, quantity: 3 })).ticket;
    const open = await floorTable(m4);
    expect(open).toMatchObject({ state: 'OPEN', minutesOpen: 0, tickets: [{ id: t.id, itemCount: 1, guestCount: 3, waiterName: 'Ali Garson', total: 6_000 }] });
    expect(open.tickets[0].lock).toMatchObject({ membershipId: waiter.membershipId });
    t = (await cmd(W(), t, { type: 'SET_STAGE', stage: 'BILL' })).ticket;
    expect((await floorTable(m4)).state).toBe('BILL');
    t = (await cmd(W(), t, { type: 'SET_STAGE', stage: 'PAYING' })).ticket;
    expect((await floorTable(m4)).state).toBe('PAYING');
    t = (await cmd(W(), t, { type: 'PAY', paymentMethodId: cash.id })).ticket;
    expect(t.status).toBe('PAID');
    const dirty = await floorTable(m4);
    expect(dirty.state).toBe('DIRTY');
    expect(dirty.dirtyAt).toBeTruthy();
    await W().post(`/pos/tables/${m4}/clean`).expect(200);
    expect((await floorTable(m4)).state).toBe('EMPTY');
    // Başka şubenin / olmayan masa temizlenemez.
    await W().post(`/pos/tables/${randomUUID()}/clean`).expect(404);

    // Satış kaydı: masa anahtarı, adı, bölümü, kişi sayısı, DINE_IN.
    const sale = (
      await db.query(`SELECT s.table_key, s.table_name, s.table_section, s.guest_count, s.order_type FROM sales s JOIN pos_tickets t ON t.sale_id = s.id WHERE t.id = $1`, [t.id])
    ).rows[0];
    expect(sale).toEqual({ table_key: `pos:${m4}`, table_name: 'Masa 4', table_section: 'Salon', guest_count: 3, order_type: 'DINE_IN' });

    // closeTableOnPay açıkken (varsayılan) ödeme sonrası masa boş olur.
    await putSettings({});
    let u = (await openAt(W(), m4, { guestCount: 1 }).expect(200)).body.ticket;
    u = (await cmd(W(), u, { type: 'ADD_ITEM', menuItemId: cayId })).ticket;
    await cmd(W(), u, { type: 'PAY', paymentMethodId: cash.id });
    expect((await floorTable(m4)).state).toBe('EMPTY');
  });

  it('renk kuralları: bölüm kuralı yoksa işletmenin kuralı, varsa bölümün kendi kuralı', async () => {
    const colorOf = async () => Object.fromEntries((await W().get('/pos/floor').expect(200)).body.areas.map((a: any) => [a.name, a.colorRules]));
    // Varsayılan işletme kuralı.
    expect((await colorOf()).Salon).toEqual([{ minutes: 60, color: '#E6A700' }, { minutes: 120, color: '#D14343' }]);
    await putSettings({ colorRules: [{ minutes: 45, color: '#112233' }, { minutes: 15, color: '#abcdef' }] });
    const business = [{ minutes: 15, color: '#ABCDEF' }, { minutes: 45, color: '#112233' }];
    expect(await colorOf()).toEqual({ Salon: business, Bahçe: business });
    expect((await plan()).defaultColorRules).toEqual(business);
    await api(A).patch(`/pos/areas/${bahce.id}`).send({ colorRules: [{ minutes: 10, color: '#00aa00' }] }).expect(200);
    expect(await colorOf()).toEqual({ Salon: business, Bahçe: [{ minutes: 10, color: '#00AA00' }] });
    // Geçersiz renk 400; null işletme kuralına döndürür.
    expect((await api(A).patch(`/pos/areas/${bahce.id}`).send({ colorRules: [{ minutes: 10, color: 'yeşil' }] }).expect(400)).body.code).toBe('POS_SETTINGS_INVALID');
    await api(A).patch(`/pos/areas/${bahce.id}`).send({ colorRules: null }).expect(200);
    expect((await colorOf()).Bahçe).toEqual(business);
    await putSettings({});
  });

  it('masa raporu: satış yapan masa ve hiç adisyon açılmayan masalar (sıfırla) ve "idle" kartı', async () => {
    const body = (await api(A).get('/sales-reports/tables').query(range).expect(200)).body;
    const m4 = body.rows.find((r: any) => r.table === 'Masa 4');
    expect(m4).toMatchObject({ section: 'Salon', receipts: 2, guests: 4, net: 8_000 });
    const b1 = body.rows.find((r: any) => r.table === 'B 1');
    expect(b1).toMatchObject({ section: 'Bahçe', receipts: 0, guests: 0, net: 0, last: null });
    expect(b1._link).toEqual({ slug: 'table-history', params: { table: `pos:${await tableId('B 1')}`, branchId: A.branchId } });
    // Arşivlenen Masa 2 listede yok.
    expect(body.rows.some((r: any) => r.table === 'Masa 2')).toBe(false);
    const allTables = (await plan()).areas.flatMap((a: any) => a.tables).length;
    const idle = body.cards.find((c: any) => c.key === 'idle');
    expect(idle.value).toBe(allTables - 1);
    expect(body.rows.filter((r: any) => r.receipts === 0)).toHaveLength(allTables - 1);
    expect(body.cards.find((c: any) => c.key === 'tables').value).toBe(1);
  });

  it('toplu devir komutu kilit, ödeme ve yetkiyi korur; kira almadan atar', async () => {
    const m3 = await tableId('Masa 3');
    let t = (await openAt(W(), m3, { guestCount: 2 }).expect(200)).body.ticket;
    t = (await cmd(W(), t, { type: 'ADD_ITEM', menuItemId: cayId })).ticket;
    const request = (who: ReturnType<typeof W>, version = t.version) => who.post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version, type: 'SET_WAITER_HANDOVER', membershipId: waiter2.membershipId });
    await request(L()).expect(409);
    await W().post(`/pos/tickets/${t.id}/unlock`).expect(200);
    await request(W()).expect(403);
    await db.query('UPDATE pos_tickets SET paying_at = NOW() WHERE id = $1', [t.id]);
    expect((await request(L()).expect(409)).body.code).toBe('PAYMENT_PENDING');
    await db.query('UPDATE pos_tickets SET paying_at = NULL WHERE id = $1', [t.id]);
    const result = (await request(L()).expect(200)).body.ticket;
    expect(result.waiterMembershipId).toBe(waiter2.membershipId);
    expect(result.lock).toBeNull();
    expect((await request(L(), t.version).expect(409)).body.code).toBe('TICKET_VERSION');
    t = (await L().post(`/pos/tickets/${t.id}/lock`).send({}).expect(200)).body.ticket;
    expect(t.total).toBeGreaterThan(0);
    expect(t.total).toBe(result.total);
    const paid = (await cmd(L(), t, { type: 'PAY', paymentMethodId: cash.id })).ticket;
    expect(paid.status).toBe('PAID');
    expect(paid.total).toBe(result.total);
  });

  it('hesap ayrımı: başka hesap bu şubenin salonunu göremez ve değiştiremez', async () => {
    const r = await api(B, B).get('/pos/floor-plan').query({ branchId: A.branchId });
    expect([403, 404]).toContain(r.status);
    const c = await api(B, B).post('/pos/areas').send({ branchId: A.branchId, name: 'Sızma' });
    expect([403, 404]).toContain(c.status);
    const l = await api(B, B).put(`/pos/areas/${salon.id}/layout`).send({ layoutVersion: 1, tables: [], fixtures: [] });
    expect([403, 404]).toContain(l.status);
    const b = await api(B, B).post(`/pos/areas/${salon.id}/tables`).send({ count: 1 });
    expect([403, 404]).toContain(b.status);
    // Masaları değişmedi.
    expect((await areaOf(salon.id)).tables.map((t: any) => t.name)).toEqual(['Masa 1', 'Masa 3', 'Masa 4']);
    // Personel (POS_MANAGE yok) salon yönetemez.
    await api(waiter).get('/pos/floor-plan').query({ branchId: A.branchId }).expect(403);
  });
});
