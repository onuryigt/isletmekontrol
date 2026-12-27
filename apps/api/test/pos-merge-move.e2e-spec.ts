/**
 * POS-4: masa taşıma, birleştirme (ve geri alma), kalem taşıma uçtan uca;
 * eşzamanlılık: iki terminal aynı boş masaya aynı anda taşırken biri
 * kazanır, karşılıklı birleştirmede kilitlenme olmaz, birleştirme sırasında
 * hedefin düzenleme kirası saygı görür. Gerçek PostgreSQL ile.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(120_000);

const tbl = (name: string, x: number, y: number) => ({ name, shape: 'RECT', x, y, w: 1, h: 1, rotation: 0, seats: 4 });

describe('POS-4 masa taşıma, birleştirme ve kalem taşıma', () => {
  let app: INestApplication;
  let A: SignedUp;
  let db: Client;
  let waiter: Person;
  let lead: Person;
  let manager: Person;
  let device1: string;
  let device2: string;
  let sW: string;
  let sL1: string;
  let sL2: string;
  let sM: string;
  let cayId: string;
  let kebapId: string;
  let tables: Record<string, string> = {};
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login, cmd } = kit;
  const W = () => terminal(device1, sW);
  const L1 = () => terminal(device1, sL1);
  const L2 = () => terminal(device2, sL2);
  const M = () => terminal(device2, sM);

  async function openTable(t: ReturnType<typeof terminal>, name: string, items: [string, number][], guestCount?: number) {
    let tk = (await t.post('/pos/tickets').send({ clientOpId: randomUUID(), tableId: tables[name], ...(guestCount ? { guestCount } : {}) }).expect(200)).body.ticket;
    for (const [id, quantity] of items) tk = (await cmd(t, tk, { type: 'ADD_ITEM', menuItemId: id, quantity })).ticket;
    return (await t.post(`/pos/tickets/${tk.id}/unlock`).expect(200)).body.ticket;
  }
  const get = async (t: ReturnType<typeof terminal>, id: string) => (await t.get(`/pos/tickets/${id}`).expect(200)).body;
  const floorStatus = async (name: string) => (await L1().get('/pos/floor').expect(200)).body.areas.flatMap((a: any) => a.tables).find((t: any) => t.id === tables[name]);
  const saleCount = async (ticketId: string) => (await db.query(`SELECT count(*)::int AS n FROM sales WHERE external_id = $1`, [ticketId])).rows[0].n;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Taşımalı Lokanta');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    waiter = await invite('Personel', [{ branchId: A.branchId }], 'Ali Garson');
    lead = await invite('Vardiya Sorumlusu', [{ branchId: A.branchId }], 'Selin Sorumlu');
    manager = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Mine Müdür');
    for (const [p, pin] of [[waiter, '1357'], [lead, '9753'], [manager, '8642']] as const) await api(A).put(`/pos/staff/${p.membershipId}/pin`).send({ pin }).expect(200);
    cayId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Çay', price: 2_000, taxRateBp: 1000 }).expect(201)).body.id;
    kebapId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Kebap', price: 30_000, taxRateBp: 1000 }).expect(201)).body.id;
    const area = (await api(A).post('/pos/areas').send({ branchId: A.branchId, name: 'Salon' }).expect(201)).body;
    const saved = (await api(A).put(`/pos/areas/${area.id}/layout`).send({ layoutVersion: 1, tables: Array.from({ length: 20 }, (_, i) => tbl(`M${i + 1}`, i % 10, Math.floor(i / 10))), fixtures: [] }).expect(200)).body;
    tables = Object.fromEntries(saved.tables.map((t: any) => [t.name, t.id]));
    device1 = (await pairedTerminal(A, A.branchId, 'Salon 1')).deviceToken;
    device2 = (await pairedTerminal(A, A.branchId, 'Salon 2')).deviceToken;
    sW = await login(device1, waiter.membershipId, '1357');
    sL1 = await login(device1, lead.membershipId, '9753');
    sL2 = await login(device2, lead.membershipId, '9753');
    sM = await login(device2, manager.membershipId, '8642');
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('masa taşıma: yetkili taşır, masa planı değişir; dolu masaya taşıma 409 TABLE_OCCUPIED; yetkisiz garson onay ister', async () => {
    const t = await openTable(L1(), 'M1', [[cayId, 2]], 2);
    const moved = await cmd(L1(), t, { type: 'MOVE_TABLE', tableId: tables.M2 });
    expect(moved.ticket).toMatchObject({ tableId: tables.M2, tableName: 'M2', guestCount: 2 });
    expect((await floorStatus('M1')).tickets ?? []).toHaveLength(0);
    const other = await openTable(L1(), 'M3', [[cayId, 1]]);
    const occ = await cmd(L1(), moved.ticket, { type: 'MOVE_TABLE', tableId: tables.M3 }, 409);
    expect(occ).toMatchObject({ code: 'TABLE_OCCUPIED' });
    expect(occ.tickets.map((x: any) => x.id)).toEqual([other.id]);
    const w = await openTable(W(), 'M4', [[cayId, 1]]);
    const need = await cmd(W(), w, { type: 'MOVE_TABLE', tableId: tables.M5 }, 403);
    expect(need).toMatchObject({ code: 'POS_APPROVAL_REQUIRED', action: 'MOVE_TABLE', reasons: ['PERMISSION'] });
    const ok = await cmd(W(), w, { type: 'MOVE_TABLE', tableId: tables.M5, approval: { membershipId: manager.membershipId, pin: '8642' } });
    expect(ok.ticket.tableName).toBe('M5');
    const ev = (await db.query(`SELECT payload FROM pos_ticket_events WHERE ticket_id = $1 AND type = 'MOVE_TABLE'`, [w.id])).rows[0].payload;
    expect(ev).toMatchObject({ from: { name: 'M4' }, to: { name: 'M5' } });
    // Satış kaydında masa güncel.
    expect((await db.query(`SELECT table_name FROM sales WHERE external_id = $1`, [w.id])).rows[0].table_name).toBe('M5');
  });

  it('eşzamanlılık: iki terminal iki adisyonu aynı anda aynı boş masaya taşır; biri kazanır, diğeri 409 TABLE_OCCUPIED', async () => {
    const a = await openTable(L1(), 'M6', [[cayId, 1]]);
    const b = await openTable(L2(), 'M7', [[cayId, 1]]);
    const send = (t: ReturnType<typeof terminal>, tk: any) => t.post(`/pos/tickets/${tk.id}/commands`).send({ clientOpId: randomUUID(), version: tk.version, type: 'MOVE_TABLE', tableId: tables.M8 });
    const [r1, r2] = await Promise.all([send(L1(), a), send(L2(), b)]);
    expect([r1.status, r2.status].sort()).toEqual([200, 409]);
    expect([r1, r2].find((r) => r.status === 409)!.body.code).toBe('TABLE_OCCUPIED');
    expect((await db.query(`SELECT count(*)::int AS n FROM pos_tickets WHERE table_id = $1 AND status = 'OPEN'`, [tables.M8])).rows[0].n).toBe(1);
  });

  it('birleştirme: kalemler ve kişi sayısı hedefe geçer, kaynak MERGED olur ve satış kaydı silinir; geri alma her şeyi eski haline getirir', async () => {
    const src = await openTable(L1(), 'M9', [[kebapId, 1]], 2);
    const target = await openTable(L1(), 'M10', [[cayId, 2]], 2);
    const merged = await cmd(L1(), src, { type: 'MERGE', targetTicketId: target.id });
    expect(merged.ticket).toMatchObject({ status: 'MERGED', mergedIntoId: target.id });
    const after = await get(L1(), target.id);
    expect(after.lines.map((l: any) => l.name)).toEqual(['Çay', 'Kebap']);
    expect(after).toMatchObject({ guestCount: 4, total: 34_000 });
    expect(await saleCount(src.id)).toBe(0);
    expect((await db.query(`SELECT total FROM sales WHERE external_id = $1`, [target.id])).rows[0].total).toBe(34_000);
    expect((await floorStatus('M9')).tickets ?? []).toHaveLength(0);
    // Kapanan adisyona komut gelmez.
    expect((await cmd(L1(), merged.ticket, { type: 'ADD_ITEM', menuItemId: cayId }, 409)).code).toBe('TICKET_CLOSED');
    // Geri al.
    const undo = await cmd(L1(), after, { type: 'UNDO_MERGE', targetTicketId: src.id });
    expect(undo.ticket).toMatchObject({ guestCount: 2, total: 4_000 });
    const back = await get(L1(), src.id);
    expect(back).toMatchObject({ status: 'OPEN', tableId: tables.M9, total: 30_000, guestCount: 2 });
    expect(await saleCount(src.id)).toBe(1);
    // İkinci kez geri alınamaz.
    expect((await cmd(L1(), undo.ticket, { type: 'UNDO_MERGE', targetTicketId: src.id }, 400)).code).toBe('POS_UNDO_INVALID');
  });

  it('birleştirme yetkisi olmayan garson durdurulur ve adisyonlar değişmez; yönetici onayıyla birleşir', async () => {
    const src = await openTable(W(), 'M17', [[kebapId, 1]]);
    const target = await openTable(W(), 'M18', [[cayId, 2]]);
    const need = await cmd(W(), src, { type: 'MERGE', targetTicketId: target.id }, 403);
    expect(need).toMatchObject({ code: 'POS_APPROVAL_REQUIRED', action: 'MERGE', reasons: ['PERMISSION'] });
    expect(await get(W(), src.id)).toMatchObject({ status: 'OPEN', total: 30_000 });
    expect(await get(W(), target.id)).toMatchObject({ status: 'OPEN', total: 4_000 });
    const ok = await cmd(W(), src, { type: 'MERGE', targetTicketId: target.id, approval: { membershipId: manager.membershipId, pin: '8642' } });
    expect(ok.ticket.status).toBe('MERGED');
    const merged = await get(W(), target.id);
    expect(merged.total).toBe(34_000);
    // Geri alma da aynı yetkiyi ister.
    expect((await cmd(W(), merged, { type: 'UNDO_MERGE', targetTicketId: src.id }, 403)).action).toBe('MERGE');
  });

  it('farklı bölümlerin adisyonunu birleştirmek ayrı yetkidir; yetkisi olmayan, o yetkisi olan yöneticinin onayıyla birleştirir', async () => {
    const area = (await api(A).post('/pos/areas').send({ branchId: A.branchId, name: 'Bahçe' }).expect(201)).body;
    const garden = (await api(A).put(`/pos/areas/${area.id}/layout`).send({ layoutVersion: 1, tables: [tbl('B1', 0, 0), tbl('B2', 1, 0)], fixtures: [] }).expect(200)).body.tables;
    const other = (await api(A).post('/pos/areas').send({ branchId: A.branchId, name: 'Teras' }).expect(201)).body;
    const terrace = (await api(A).put(`/pos/areas/${other.id}/layout`).send({ layoutVersion: 1, tables: [1, 2, 3, 4].map((n) => tbl(`T${n}`, n, 0)), fixtures: [] }).expect(200)).body.tables;
    for (const t of [...garden, ...terrace]) tables[t.name] = t.id;
    const roles = (await api(A).get('/roles').expect(200)).body;
    const role = roles.find((r: any) => r.name === 'Vardiya Sorumlusu');
    expect(role.permissions).toContainEqual(expect.objectContaining({ permission: 'POS_MERGE_AREAS', scope: 'BRANCH' }));
    // Hazır rolde açıktır: bugünkü davranış değişmez.
    const open = await openTable(L1(), 'T1', [[cayId, 1]]);
    await cmd(L1(), open, { type: 'MERGE', targetTicketId: (await openTable(L1(), 'B2', [[cayId, 1]])).id });
    const grants = role.permissions.map(({ permission, scope }: any) => ({ permission, scope }));
    const setRole = (permissions: object[]) => api(A).patch(`/roles/${role.id}`).send({ permissions }).expect(200);
    await setRole(grants.filter((g: any) => g.permission !== 'POS_MERGE_AREAS'));
    try {
      const a = await openTable(L1(), 'T2', [[cayId, 1]]);
      const same = await openTable(L1(), 'T3', [[cayId, 1]]);
      const b = await openTable(L1(), 'B1', [[cayId, 1]]);
      const denied = await cmd(L1(), a, { type: 'MERGE', targetTicketId: b.id }, 403);
      expect(denied).toMatchObject({ code: 'POS_APPROVAL_REQUIRED', action: 'MERGE' });
      expect((await L1().get('/pos/terminal/ops').expect(200)).body.can).toMatchObject({ mergeTable: true, mergeAreas: false });
      const merged = await cmd(L1(), a, { type: 'MERGE', targetTicketId: b.id, approval: { membershipId: manager.membershipId, pin: '8642' } });
      expect(merged.ticket.status).toBe('MERGED');
      // Aynı bölümde birleştirme eskisi gibi onaysızdır.
      const more = await openTable(L1(), 'T4', [[cayId, 1]]);
      expect((await cmd(L1(), more, { type: 'MERGE', targetTicketId: same.id })).ticket.status).toBe('MERGED');
    } finally {
      await setRole(grants);
    }
  });

  it('birleştirme 30 dakika sonra geri alınamaz (409 POS_UNDO_EXPIRED), 29. dakikada alınır', async () => {
    const src = await openTable(L1(), 'M19', [[kebapId, 1]]);
    const target = await openTable(L1(), 'M20', [[cayId, 1]]);
    await cmd(L1(), src, { type: 'MERGE', targetTicketId: target.id });
    const mergedAgo = (min: number) => db.query(`UPDATE pos_tickets SET closed_at = (now() AT TIME ZONE 'UTC') - $2::int * interval '1 minute' WHERE id = $1`, [src.id, min]);
    const undo = async (status: number) => cmd(L1(), await get(L1(), target.id), { type: 'UNDO_MERGE', targetTicketId: src.id }, status);
    await mergedAgo(31);
    const late = await undo(409);
    expect(late).toMatchObject({ code: 'POS_UNDO_EXPIRED', message: expect.stringContaining('30 dakika') });
    expect((await get(L1(), src.id)).status).toBe('MERGED');
    await mergedAgo(29);
    expect((await undo(200)).ticket.total).toBe(2_000);
    expect(await get(L1(), src.id)).toMatchObject({ status: 'OPEN', total: 30_000 });
  });

  it('birleştirme hedefi başka personelin kirasındaysa 409 TICKET_LOCKED; indirimli adisyon önce indirimi kaldırmalı', async () => {
    const src = await openTable(M(), 'M11', [[cayId, 1]]);
    const target = await openTable(L1(), 'M12', [[cayId, 1]]);
    // Garson hedefi düzenlemeye açtı (kira).
    await W().post(`/pos/tickets/${target.id}/lock`).send({}).expect(200);
    const locked = await cmd(M(), src, { type: 'MERGE', targetTicketId: target.id }, 409);
    expect(locked.code).toBe('TICKET_LOCKED');
    await W().post(`/pos/tickets/${target.id}/unlock`).expect(200);
    const disc = await cmd(M(), src, { type: 'DISCOUNT', discountType: 'AMOUNT', discountValue: 500, reason: 'Sadık müşteri' });
    expect((await cmd(M(), disc.ticket, { type: 'MERGE', targetTicketId: target.id }, 409)).code).toBe('POS_MERGE_DISCOUNT');
    const clean = await cmd(M(), disc.ticket, { type: 'REMOVE_DISCOUNT' });
    expect((await cmd(M(), clean.ticket, { type: 'MERGE', targetTicketId: target.id })).ticket.status).toBe('MERGED');
  });

  it('eşzamanlılık: karşılıklı birleştirme (A→B ve B→A aynı anda) kilitlenmez; biri birleşir, diğeri kapanmış adisyon görür', async () => {
    const a = await openTable(L1(), 'M13', [[cayId, 1]]);
    const b = await openTable(L2(), 'M14', [[cayId, 2]]);
    const send = (t: ReturnType<typeof terminal>, tk: any, target: string) => t.post(`/pos/tickets/${tk.id}/commands`).send({ clientOpId: randomUUID(), version: tk.version, type: 'MERGE', targetTicketId: target });
    const [r1, r2] = await Promise.all([send(L1(), a, b.id), send(L2(), b, a.id)]);
    expect([r1.status, r2.status].sort()).toEqual([200, 409]);
    const open = (await db.query(`SELECT id, total FROM pos_tickets WHERE id IN ($1, $2) AND status = 'OPEN'`, [a.id, b.id])).rows;
    expect(open).toHaveLength(1);
    expect(open[0].total).toBe(6_000);
  });

  it('kalem taşıma: kısmi adet; boş masaya taşıyınca yeni adisyon açılır; kaynak boşalırsa hedefe karışır', async () => {
    let src = await openTable(L1(), 'M15', [[kebapId, 1], [cayId, 3]]);
    const cay = src.lines.find((l: any) => l.menuItemId === cayId);
    const r = await cmd(L1(), src, { type: 'MOVE_LINES', tableId: tables.M16, lines: [{ lineId: cay.id, quantity: 2 }] });
    expect(r.ticket.lines.map((l: any) => [l.name, l.quantity])).toEqual([
      ['Kebap', 1],
      ['Çay', 1],
    ]);
    const created = (await L1().get('/pos/tickets').expect(200)).body.find((x: any) => x.tableId === tables.M16);
    expect(created).toMatchObject({ orderType: 'DINE_IN', total: 4_000 });
    const dst = await get(L1(), created.id);
    expect(dst.lines.map((l: any) => [l.name, l.quantity, l.sent])).toEqual([['Çay', 2, true]]);
    // Hepsini taşı: kaynak MERGED, hedefte toplanır.
    src = r.ticket;
    const all = await cmd(L1(), src, { type: 'MOVE_LINES', targetTicketId: created.id, lines: src.lines.map((l: any) => ({ lineId: l.id })) });
    expect(all.ticket).toMatchObject({ status: 'MERGED', mergedIntoId: created.id });
    const final = await get(L1(), created.id);
    expect(final.total).toBe(30_000 + 3 * 2_000);
    expect(await saleCount(src.id)).toBe(0);
    // Garsonun ürün taşıma yetkisi yok.
    expect((await cmd(W(), final, { type: 'MOVE_LINES', tableId: tables.M1, lines: [{ lineId: final.lines[0].id }] }, 403)).code).toBe('POS_APPROVAL_REQUIRED');
  });
});
