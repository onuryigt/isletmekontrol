/**
 * POS-3 geriye dönük düzeltmeler (Kardo çizelgesi §2.5, D3-1…D3-13):
 * masa sırası (satış ekranına yansır), masa arşivi ve geri alma (ad çakışması
 * 409), aksesuar–masa çakışması ve aksesuar şekli, açık adisyonlu bölüm
 * arşivlenemez (POS_AREA_HAS_OPEN), boş masa adisyonunun kendiliğinden iptali,
 * tükendi ürünün mevcut kaleminde adet artışı 409, panelde tükendi listesi ve
 * renk zamanlayıcısı tabanı. Gerçek PostgreSQL ve kısıtlı uygulama rolüyle.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(120_000);

const tbl = (name: string, x: number, y: number, extra: Record<string, unknown> = {}) => ({ name, shape: 'RECT', x, y, w: 1, h: 1, rotation: 0, seats: 4, ...extra });
const fix = (id: string, kind: string, x: number, y: number, extra: Record<string, unknown> = {}) => ({ id, kind, x, y, w: 1, h: 1, rotation: 0, ...extra });

describe('POS-3 salon ekleri (geriye dönük)', () => {
  let app: INestApplication;
  let A: SignedUp;
  let db: Client;
  let waiter: Person;
  let lead: Person;
  let deviceToken: string;
  let sW: string;
  let sL: string;
  let cayId: string;
  let salon: any;
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login, cmd } = kit;
  const W = () => terminal(deviceToken, sW);
  const L = () => terminal(deviceToken, sL);

  const plan = async (q: Record<string, string> = {}) => (await api(A).get('/pos/floor-plan').query({ branchId: A.branchId, ...q }).expect(200)).body;
  const areaOf = async (id: string, q: Record<string, string> = {}) => (await plan(q)).areas.find((a: any) => a.id === id);
  const saveLayout = (areaId: string, layoutVersion: number, tables: object[], fixtures: object[] = []) => api(A).put(`/pos/areas/${areaId}/layout`).send({ layoutVersion, tables, fixtures });
  const openAt = (t: ReturnType<typeof terminal>, tId: string, extra: Record<string, unknown> = {}) => t.post('/pos/tickets').send({ clientOpId: randomUUID(), tableId: tId, ...extra });
  const floor = async () => (await W().get('/pos/floor').expect(200)).body;
  const floorTable = async (tId: string) => (await floor()).areas.flatMap((a: any) => a.tables).find((t: any) => t.id === tId);
  const putSettings = (settings: Record<string, unknown>) => api(A).put('/pos/settings').send({ businessId: A.businessId, settings });
  const status = async (ticketId: string) => (await db.query(`SELECT status FROM pos_tickets WHERE id = $1`, [ticketId])).rows[0].status as string;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Salon Ekleri Lokanta');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    waiter = await invite('Personel', [{ branchId: A.branchId }], 'Ali Garson');
    lead = await invite('Vardiya Sorumlusu', [{ branchId: A.branchId }], 'Selin Sorumlu');
    for (const [p, pin] of [[waiter, '1357'], [lead, '9753']] as const) await api(A).put(`/pos/staff/${p.membershipId}/pin`).send({ pin }).expect(200);
    cayId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Çay', price: 2_000, taxRateBp: 1000 }).expect(201)).body.id;
    deviceToken = (await pairedTerminal(A, A.branchId, 'Salon kasa')).deviceToken;
    sW = await login(deviceToken, waiter.membershipId, '1357');
    sL = await login(deviceToken, lead.membershipId, '9753');
    salon = (await api(A).post('/pos/areas').send({ branchId: A.branchId, name: 'Salon' }).expect(201)).body;
    salon = (await saveLayout(salon.id, 1, [tbl('Masa 1', 0, 0), tbl('Masa 2', 2, 0), tbl('Masa 3', 4, 0)]).expect(200)).body;
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('D3-1: masa sırası elle değişir, satış ekranına yansır; yerleşim kaydı sırayı bozmaz; eksik liste 400', async () => {
    const [m1, m2, m3] = salon.tables;
    await api(A).put(`/pos/areas/${salon.id}/tables/order`).send({ ids: [m3.id, m1.id, m2.id] }).expect(200);
    expect((await areaOf(salon.id)).tables.map((t: any) => t.name)).toEqual(['Masa 3', 'Masa 1', 'Masa 2']);
    const terminalArea = (await floor()).areas.find((a: any) => a.id === salon.id);
    expect(terminalArea.tables.map((t: any) => t.name)).toEqual(['Masa 3', 'Masa 1', 'Masa 2']);

    // Kroki kaydı (masalar başka sırayla gönderilse de) elle verilen sırayı korur; yeni masa sona eklenir.
    const cur = await areaOf(salon.id);
    const body = [m1, m2, m3].map((t: any) => ({ ...tbl(t.name, t.x, t.y), id: t.id }));
    salon = (await saveLayout(salon.id, cur.layoutVersion, [...body, tbl('Masa 4', 6, 0)]).expect(200)).body;
    expect(salon.tables.map((t: any) => t.name)).toEqual(['Masa 3', 'Masa 1', 'Masa 2', 'Masa 4']);

    const missing = await api(A).put(`/pos/areas/${salon.id}/tables/order`).send({ ids: [m1.id, m2.id] }).expect(400);
    expect(missing.body.code).toBe('POS_COMMAND_INVALID');
    await api(A).put(`/pos/areas/${salon.id}/tables/order`).send({ ids: [m1.id, m2.id, m3.id, randomUUID()] }).expect(400);
    const log = (await db.query(`SELECT count(*)::int AS n FROM audit_logs WHERE account_id = $1 AND action = 'pos.tables_reordered'`, [A.accountId])).rows[0].n;
    expect(log).toBe(1);
  });

  it('D3-1: arşivli masalar listelenir ve geri alınır; aynı adlı etkin masa varsa 409; bölüm arşivdeyse 400', async () => {
    let cur = await areaOf(salon.id);
    const m4 = cur.tables.find((t: any) => t.name === 'Masa 4');
    const keep = cur.tables.filter((t: any) => t.id !== m4.id).map((t: any) => ({ ...tbl(t.name, t.x, t.y), id: t.id }));
    await saveLayout(salon.id, cur.layoutVersion, keep).expect(200);
    expect((await areaOf(salon.id)).archivedTables).toBeUndefined();
    const withArchive = await areaOf(salon.id, { archivedTables: 'true' });
    expect(withArchive.archivedTables.map((t: any) => t.name)).toEqual(['Masa 4']);

    // Aynı adla yeni bir masa eklendiyse geri alma 409.
    cur = await areaOf(salon.id);
    const again = cur.tables.map((t: any) => ({ ...tbl(t.name, t.x, t.y), id: t.id }));
    await saveLayout(salon.id, cur.layoutVersion, [...again, tbl('masa 4', 6, 0)]).expect(200);
    const clash = await api(A).patch(`/pos/tables/${m4.id}`).send({ archived: false }).expect(409);
    expect(clash.body.code).toBe('POS_TABLE_NAME_TAKEN');
    expect(clash.body.message).toContain('Masa 4');

    // Yeni masa kaldırılınca geri alınır; eski hücresi doluysa ilk boş hücreye döner ve sona eklenir.
    cur = await areaOf(salon.id);
    const without = cur.tables.filter((t: any) => t.name !== 'masa 4').map((t: any) => ({ ...tbl(t.name, t.x, t.y), id: t.id }));
    await saveLayout(salon.id, cur.layoutVersion, [...without, tbl('Kenar', 6, 0)]).expect(200);
    const restored = (await api(A).patch(`/pos/tables/${m4.id}`).send({ archived: false }).expect(200)).body;
    const back = restored.tables.find((t: any) => t.id === m4.id);
    expect(back).toMatchObject({ name: 'Masa 4' });
    expect([back.x, back.y]).not.toEqual([6, 0]);
    expect(restored.tables[restored.tables.length - 1].id).toBe(m4.id);
    expect((await floorTable(m4.id)).name).toBe('Masa 4');
    expect((await db.query(`SELECT count(*)::int AS n FROM audit_logs WHERE account_id = $1 AND action = 'pos.table_restored'`, [A.accountId])).rows[0].n).toBe(1);

    // Masa panelden de arşivlenebilir; açık adisyonu varsa 409.
    const t = (await openAt(W(), m4.id, { guestCount: 2 }).expect(200)).body.ticket;
    expect((await api(A).patch(`/pos/tables/${m4.id}`).send({ archived: true }).expect(409)).body.code).toBe('POS_TABLE_HAS_OPEN');
    await cmd(W(), t, { type: 'DISCARD' });
    await api(A).patch(`/pos/tables/${m4.id}`).send({ archived: true }).expect(200);

    // Arşivli bölümün masası geri alınamaz.
    const teras = (await api(A).post('/pos/areas').send({ branchId: A.branchId, name: 'Teras', gridCols: 3, gridRows: 3 }).expect(201)).body;
    const tr = (await saveLayout(teras.id, 1, [tbl('T1', 0, 0)]).expect(200)).body;
    await saveLayout(teras.id, tr.layoutVersion, []).expect(200);
    await api(A).patch(`/pos/areas/${teras.id}`).send({ archived: true }).expect(200);
    expect((await api(A).put(`/pos/areas/${teras.id}/tables/order`).send({ ids: [] }).expect(400)).body.code).toBe('POS_AREA_ARCHIVED');
    expect((await api(A).patch(`/pos/tables/${tr.tables[0].id}`).send({ archived: false }).expect(400)).body.code).toBe('POS_AREA_ARCHIVED');
    // Olmayan masa görünmez.
    await api(A).patch(`/pos/tables/${randomUUID()}`).send({ archived: false }).expect(404);
  });

  it('C·P3-04: aksesuar masanın üstüne binemez (400 POS_LAYOUT_FIXTURE_OVERLAP); aksesuar daire şekli saklanır; toplu masa aksesuarın altına düşmez', async () => {
    const bar = (await api(A).post('/pos/areas').send({ branchId: A.branchId, name: 'Bar', gridCols: 3, gridRows: 3 }).expect(201)).body;
    const hit = await saveLayout(bar.id, 1, [tbl('B1', 0, 0, { w: 2 })], [fix('f1', 'PLANT', 1, 0)]).expect(400);
    expect(hit.body.code).toBe('POS_LAYOUT_FIXTURE_OVERLAP');
    expect(hit.body.message).toBe('"Bitki" aksesuarı "B1" masasının üstüne biniyor.');
    const labelled = await saveLayout(bar.id, 1, [tbl('B1', 0, 0)], [fix('f1', 'LABEL', 0, 0, { label: 'Sahne' })]).expect(400);
    expect(labelled.body.message).toContain('"Sahne"');
    const ok = (await saveLayout(bar.id, 1, [tbl('B1', 0, 0)], [fix('f1', 'POOL', 1, 0, { shape: 'ROUND', w: 2, h: 2 })]).expect(200)).body;
    expect(ok.fixtures[0]).toMatchObject({ kind: 'POOL', shape: 'ROUND', w: 2, h: 2 });
    expect((await floor()).areas.find((a: any) => a.id === bar.id).fixtures[0].shape).toBe('ROUND');
    await saveLayout(bar.id, ok.layoutVersion, [tbl('B1', 0, 0)], [fix('f1', 'POOL', 1, 0, { shape: 'OVAL' })]).expect(400);
    // 3×3'te B1 (0,0) ve havuz (1..2, 0..1): boş hücreler (0,1), (0,2), (1,2), (2,2).
    const bulk = (await api(A).post(`/pos/areas/${bar.id}/tables`).send({ count: 10, prefix: 'B' }).expect(201)).body;
    expect(bulk.created).toHaveLength(4);
    expect(bulk.tables.every((t: any) => !(t.x >= 1 && t.y <= 1))).toBe(true);
  });

  it('D3-10: açık adisyonu olan bölüm arşivlenemez (409 POS_AREA_HAS_OPEN); kapanınca arşivlenir ve geri alınır', async () => {
    const yan = (await api(A).post('/pos/areas').send({ branchId: A.branchId, name: 'Yan salon', gridCols: 3, gridRows: 3 }).expect(201)).body;
    const y = (await saveLayout(yan.id, 1, [tbl('Y1', 0, 0)]).expect(200)).body;
    let t = (await openAt(W(), y.tables[0].id, { guestCount: 2 }).expect(200)).body.ticket;
    t = (await cmd(W(), t, { type: 'ADD_ITEM', menuItemId: cayId })).ticket;
    const r = await api(A).patch(`/pos/areas/${yan.id}`).send({ archived: true }).expect(409);
    expect(r.body).toMatchObject({ code: 'POS_AREA_HAS_OPEN' });
    expect(r.body.message).toBe('Bu bölümde 1 açık adisyon var; kapanmadan arşivlenemez.');
    expect((await areaOf(yan.id)).archived).toBe(false);
    t = (await cmd(W(), t, { type: 'REMOVE_LINE', lineId: t.lines[0].id })).ticket;
    await cmd(W(), t, { type: 'DISCARD' });
    expect((await api(A).patch(`/pos/areas/${yan.id}`).send({ archived: true }).expect(200)).body.archived).toBe(true);
    expect((await api(A).patch(`/pos/areas/${yan.id}`).send({ archived: false }).expect(200)).body.archived).toBe(false);
  });

  it('D3-4: bilgi girilmeden açılıp kalemsiz bırakılan masa adisyonu iptal olur; kişi sayısı girilen kalır; kirası dolan boş adisyon masa planında temizlenir', async () => {
    const m1 = salon.tables.find((t: any) => t.name === 'Masa 1');
    const m2 = salon.tables.find((t: any) => t.name === 'Masa 2');
    // Bilgi sorusu kapalı akış: dokun → (ürün eklemeden) çık.
    const t = (await openAt(W(), m1.id).expect(200)).body.ticket;
    expect((await floorTable(m1.id)).state).toBe('WAITING');
    const rel = (await W().post(`/pos/tickets/${t.id}/unlock`).expect(200)).body;
    expect(rel).toMatchObject({ released: true, discarded: true });
    expect(await status(t.id)).toBe('CANCELLED');
    expect((await floorTable(m1.id)).state).toBe('EMPTY');
    const ev = (await db.query(`SELECT type, payload, actor_name FROM pos_ticket_events WHERE ticket_id = $1 ORDER BY created_at`, [t.id])).rows;
    expect(ev.map((e: any) => e.type)).toEqual(['OPEN', 'DISCARD']);
    expect(ev[1]).toMatchObject({ payload: { auto: 'released' }, actor_name: 'Ali Garson' });

    // Kişi sayısı girildiyse masa bilerek açılmıştır: kalır.
    const seated = (await openAt(W(), m2.id, { guestCount: 3 }).expect(200)).body.ticket;
    expect((await W().post(`/pos/tickets/${seated.id}/unlock`).expect(200)).body.discarded).toBe(false);
    expect(await status(seated.id)).toBe('OPEN');
    // Ürün eklenip çıkarılan adisyon (geçmişi var) da kalır.
    const m3 = salon.tables.find((t: any) => t.name === 'Masa 3');
    let used = (await openAt(W(), m3.id).expect(200)).body.ticket;
    used = (await cmd(W(), used, { type: 'ADD_ITEM', menuItemId: cayId })).ticket;
    used = (await cmd(W(), used, { type: 'REMOVE_LINE', lineId: used.lines[0].id })).ticket;
    await W().post(`/pos/tickets/${used.id}/unlock`).expect(200);
    expect(await status(used.id)).toBe('OPEN');
    await cmd(W(), used, { type: 'DISCARD' });
    await cmd(W(), seated, { type: 'DISCARD' });

    // POS-4 ile girilen adisyon notu ve D3-7 ile girilen ad boş sayılmaz.
    for (const info of [{ type: 'SET_TICKET_NOTE', ticketNote: 'Pencere yanı' }, { type: 'SET_INFO', customerName: 'Grup 2' }]) {
      const opened = (await openAt(W(), m1.id).expect(200)).body.ticket;
      const noted = (await cmd(W(), opened, info)).ticket;
      const released = (await W().post(`/pos/tickets/${noted.id}/unlock`).expect(200)).body;
      expect(released).toMatchObject({ discarded: false, ticket: { status: 'OPEN' } });
      await cmd(W(), noted, { type: 'DISCARD' });
    }

    // Terminal kapandı: kira dolunca (ve açılıştan 1 dk geçince) masa planı okunurken iptal olur.
    const crashed = (await openAt(L(), m1.id).expect(200)).body.ticket;
    expect((await floorTable(m1.id)).state).toBe('WAITING'); // kira canlı: dokunulmaz
    await db.query(`UPDATE pos_tickets SET lock_expires_at = (now() AT TIME ZONE 'UTC') - interval '1 second', opened_at = (now() AT TIME ZONE 'UTC') - interval '2 minutes' WHERE id = $1`, [crashed.id]);
    expect((await floorTable(m1.id)).state).toBe('EMPTY');
    expect(await status(crashed.id)).toBe('CANCELLED');
    expect((await db.query(`SELECT payload, actor_name FROM pos_ticket_events WHERE ticket_id = $1 AND type = 'DISCARD'`, [crashed.id])).rows[0]).toMatchObject({ payload: { auto: 'lease_expired' }, actor_name: 'Sistem' });
    // Masasız (hızlı satış) boş adisyon bu kurala girmez.
    const quick = (await W().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    await W().post(`/pos/tickets/${quick.id}/unlock`).expect(200);
    expect(await status(quick.id)).toBe('OPEN');
    await cmd(W(), quick, { type: 'DISCARD' });
  });

  it('D3-4: masa planı okuması kilitli boş adisyonu beklemeden atlar, kilit kalkınca temizler; kalemli adisyona dokunmaz', async () => {
    const m2 = salon.tables.find((t: any) => t.name === 'Masa 2');
    const m3 = salon.tables.find((t: any) => t.name === 'Masa 3');
    const empty = (await openAt(L(), m2.id).expect(200)).body.ticket;
    let full = (await openAt(L(), m3.id).expect(200)).body.ticket;
    full = (await cmd(L(), full, { type: 'ADD_ITEM', menuItemId: cayId })).ticket;
    await db.query(`UPDATE pos_tickets SET lock_expires_at = (now() AT TIME ZONE 'UTC') - interval '1 second', opened_at = (now() AT TIME ZONE 'UTC') - interval '2 minutes' WHERE id = ANY($1::uuid[])`, [[empty.id, full.id]]);

    // Başka bir işlem (öbür terminalin temizliği) boş adisyonun satırını tutuyor.
    const holder = new Client({ connectionString: testEnv().ownerUrl });
    await holder.connect();
    try {
      await holder.query('BEGIN');
      await holder.query(`SELECT id FROM pos_tickets WHERE id = $1 FOR UPDATE`, [empty.id]);
      const started = Date.now();
      const timeout = new Promise<'blocked'>((res) => setTimeout(() => res('blocked'), 5_000));
      const read = await Promise.race([floor(), timeout]);
      expect(read).not.toBe('blocked');
      expect(Date.now() - started).toBeLessThan(5_000);
      expect(await status(empty.id)).toBe('OPEN');
    } finally {
      await holder.query('ROLLBACK').catch(() => undefined);
      await holder.end();
    }

    // Kilit kalkınca sonraki okuma temizler; kalemli adisyon açık kalır.
    expect((await floorTable(m2.id)).state).toBe('EMPTY');
    expect(await status(empty.id)).toBe('CANCELLED');
    expect(await status(full.id)).toBe('OPEN');
    expect((await db.query(`SELECT count(*)::int AS n FROM pos_ticket_events WHERE ticket_id = $1 AND type = 'DISCARD'`, [full.id])).rows[0].n).toBe(0);
    full = (await cmd(L(), full, { type: 'REMOVE_LINE', lineId: full.lines[0].id })).ticket;
    await cmd(L(), full, { type: 'DISCARD' });
  });

  it('D3-8: tükendi ürünün adisyondaki kaleminin adedi artırılamaz (409), azaltılabilir; yeni ekleme 400 kalır', async () => {
    const m2 = salon.tables.find((t: any) => t.name === 'Masa 2');
    let t = (await openAt(W(), m2.id, { guestCount: 2 }).expect(200)).body.ticket;
    t = (await cmd(W(), t, { type: 'ADD_ITEM', menuItemId: cayId, quantity: 2 })).ticket;
    await L().put('/pos/stock-outs').send({ menuItemId: cayId, out: true }).expect(200);
    const line = t.lines[0];
    const up = await W().post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: t.version, type: 'SET_QUANTITY', lineId: line.id, quantity: 3 }).expect(409);
    expect(up.body).toMatchObject({ code: 'POS_ITEM_UNAVAILABLE', soldOut: true, menuItemId: cayId });
    expect(up.body.message).toBe('Çay tükendi; adedi artırılamaz.');
    const upd = await W().post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: t.version, type: 'UPDATE_LINE', lineId: line.id, quantity: 5 }).expect(409);
    expect(upd.body.code).toBe('POS_ITEM_UNAVAILABLE');
    const add = await W().post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: t.version, type: 'ADD_ITEM', menuItemId: cayId }).expect(400);
    expect(add.body.code).toBe('POS_ITEM_UNAVAILABLE');
    t = (await cmd(W(), t, { type: 'SET_QUANTITY', lineId: line.id, quantity: 1 })).ticket;
    expect(t.lines[0].quantity).toBe(1);
    t = (await cmd(W(), t, { type: 'REMOVE_LINE', lineId: line.id })).ticket;
    await cmd(W(), t, { type: 'DISCARD' });
  });

  it('D3-8: panelde şubenin tükendi listesi (kim, ne zaman); panelden kaldırma terminale yansır; yetkisiz 403', async () => {
    await L().put('/pos/stock-outs').send({ menuItemId: cayId, out: true, remaining: 3 }).expect(200);
    const eski = '2020-01-01T00:00:00.000Z';
    await db.query('UPDATE pos_stock_outs SET created_at = $1 WHERE account_id = $2 AND branch_id = $3 AND menu_item_id = $4', [eski, A.accountId, A.branchId, cayId]);
    await L().put('/pos/stock-outs').send({ menuItemId: cayId, out: true }).expect(200);
    const list = (await api(A).get('/pos/branch-stock-outs').query({ branchId: A.branchId }).expect(200)).body;
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ kind: 'ITEM', menuItemId: cayId, name: 'Çay', soldOut: true, remaining: null, setByName: 'Selin Sorumlu' });
    expect(list.items[0].createdAt).not.toBe(eski);
    expect(list.branch.timezone).toBeTruthy();
    expect(new Date(list.items[0].createdAt).toISOString()).toBe(list.items[0].createdAt);
    // Personel (POS_MANAGE yok) panel listesini göremez.
    await api(waiter).get('/pos/branch-stock-outs').query({ branchId: A.branchId }).expect(403);
    await api(waiter).delete(`/pos/branch-stock-outs/${list.items[0].id}`).expect(403);
    expect((await W().get('/pos/menu/terminal').expect(200)).body.items.find((i: any) => i.id === cayId).soldOut).toBe(true);
    await api(A).delete(`/pos/branch-stock-outs/${list.items[0].id}`).expect(200);
    expect((await W().get('/pos/menu/terminal').expect(200)).body.items.find((i: any) => i.id === cayId).soldOut).toBe(false);
    expect((await api(A).get('/pos/branch-stock-outs').query({ branchId: A.branchId }).expect(200)).body.items).toEqual([]);
    await api(A).delete(`/pos/branch-stock-outs/${list.items[0].id}`).expect(404);
    const log = (await db.query(`SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'pos.stock_back' ORDER BY created_at DESC LIMIT 1`, [A.accountId])).rows[0];
    expect(log.meta).toMatchObject({ from: 'panel', name: 'Çay' });
  });

  it('D3-13: renk tabanı varsayılan LAST_ORDER; işletme ve bölüm ayarı; geçersiz değer 400', async () => {
    expect((await plan()).defaultColorBase).toBe('LAST_ORDER');
    expect((await floor()).areas.find((a: any) => a.id === salon.id).colorBase).toBe('LAST_ORDER');
    await putSettings({ colorBase: 'OPENED' }).expect(200);
    expect((await floor()).areas.find((a: any) => a.id === salon.id).colorBase).toBe('OPENED');
    expect((await plan()).defaultColorBase).toBe('OPENED');
    expect((await api(A).patch(`/pos/areas/${salon.id}`).send({ colorBase: 'LAST_ORDER' }).expect(200)).body.colorBase).toBe('LAST_ORDER');
    expect((await floor()).areas.find((a: any) => a.id === salon.id).colorBase).toBe('LAST_ORDER');
    expect((await api(A).patch(`/pos/areas/${salon.id}`).send({ colorBase: null }).expect(200)).body.colorBase).toBeNull();
    expect((await floor()).areas.find((a: any) => a.id === salon.id).colorBase).toBe('OPENED');
    await api(A).patch(`/pos/areas/${salon.id}`).send({ colorBase: 'FIRST' }).expect(400);
    expect((await putSettings({ colorBase: 'FIRST' }).expect(400)).body.code).toBe('POS_SETTINGS_INVALID');
    await putSettings({ colorBase: null }).expect(200);
  });

  it('C·P3-17: uzun açık adisyon eşiği işletme ayarı (varsayılan 720 dk, 60–2880), terminale iner', async () => {
    const cfg = async () => (await W().get('/pos/terminal/settings').expect(200)).body.settings;
    expect((await cfg()).staleMinutes).toBe(720);
    expect((await putSettings({ staleMinutes: 30 }).expect(400)).body.code).toBe('POS_SETTINGS_INVALID');
    expect((await putSettings({ staleMinutes: 3000 }).expect(400)).body.code).toBe('POS_SETTINGS_INVALID');
    await putSettings({ staleMinutes: 120 }).expect(200);
    expect((await cfg()).staleMinutes).toBe(120);
    await putSettings({ staleMinutes: null }).expect(200);
    expect((await cfg()).staleMinutes).toBe(720);
  });

  it('D3-1, D3-4, D3-8, D3-13: ikinci hesap salonu, arşivi ve tükenenleri okuyamaz, değiştiremez veya temizleyemez', async () => {
    const B = await signup(app, 'Deneme hesap B');
    const other = () => api(B, B);
    await other().put('/modules/POS').send({ enabled: true }).expect(200);
    const area = (await other().post('/pos/areas').send({ branchId: B.branchId, name: 'Salon' }).expect(201)).body;
    const device = await pairedTerminal(B, B.branchId);
    const staff = await invite('Personel', [{ branchId: B.branchId }], 'Personel B', B);
    await other().put(`/pos/staff/${staff.membershipId}/pin`).send({ pin: '2580' }).expect(200);
    const term = terminal(device.deviceToken, await login(device.deviceToken, staff.membershipId, '2580'));
    const group = (await api(A).post('/pos/areas').send({ branchId: A.branchId, name: 'Yalıtım' }).expect(201)).body;
    const { tables } = (await saveLayout(group.id, 1, [tbl('A1', 0, 0), tbl('A2', 1, 0), tbl('A3', 2, 0)]).expect(200)).body;
    const [first, second, gone] = tables;
    await api(A).patch(`/pos/tables/${gone.id}`).send({ archived: true }).expect(200);
    const original = await areaOf(group.id, { archivedTables: 'true' });
    await L().put('/pos/stock-outs').send({ menuItemId: cayId, out: true }).expect(200);
    const marks = async () => (await api(A).get('/pos/branch-stock-outs').query({ branchId: A.branchId }).expect(200)).body.items;
    const before = await marks();
    const stockId = before.find((m: { menuItemId: string }) => m.menuItemId === cayId).id;

    await other().get('/pos/floor-plan').query({ branchId: A.branchId, archivedTables: 'true' }).expect(404);
    await other().put(`/pos/areas/${group.id}/tables/order`).send({ ids: [second.id, first.id] }).expect(404);
    await other().put(`/pos/areas/${area.id}/tables/order`).send({ ids: [first.id] }).expect(400);
    await other().patch(`/pos/tables/${gone.id}`).send({ archived: false }).expect(404);
    await other().patch(`/pos/tables/${first.id}`).send({ archived: true }).expect(404);
    await other().patch(`/pos/areas/${group.id}`).send({ colorBase: 'OPENED' }).expect(404);
    await other().get('/pos/branch-stock-outs').query({ branchId: A.branchId }).expect(404);
    await other().delete(`/pos/branch-stock-outs/${stockId}`).expect(404);
    expect((await other().get('/pos/branch-stock-outs').query({ branchId: B.branchId }).expect(200)).body.items).toEqual([]);
    expect(await marks()).toEqual(before);
    expect(await areaOf(group.id, { archivedTables: 'true' })).toEqual(original);

    const ticket = (await openAt(W(), first.id).expect(200)).body.ticket;
    await db.query(`UPDATE pos_tickets SET lock_expires_at = (now() AT TIME ZONE 'UTC') - interval '1 second',
      opened_at = (now() AT TIME ZONE 'UTC') - interval '2 minutes' WHERE id = $1`, [ticket.id]);
    await term.get('/pos/floor').expect(200);
    expect(await status(ticket.id)).toBe('OPEN');
    await Promise.all([floor(), floor()]);
    expect(await status(ticket.id)).toBe('CANCELLED');
    expect((await db.query("SELECT id FROM pos_ticket_events WHERE ticket_id = $1 AND type = 'DISCARD'", [ticket.id])).rowCount).toBe(1);
    await api(A).delete(`/pos/branch-stock-outs/${stockId}`).expect(200);
  });

  it('D3-1: aynı anda arşivleme ve açma sonucunda arşivde açık adisyon kalmaz', async () => {
    const a = (await api(A).post('/pos/areas').send({ branchId: A.branchId, name: 'Eşzamanlı' }).expect(201)).body;
    const table = (await saveLayout(a.id, 1, [tbl('E1', 0, 0)]).expect(200)).body.tables[0];
    const [archive, opening] = await Promise.all([
      api(A).patch(`/pos/tables/${table.id}`).send({ archived: true }),
      openAt(W(), table.id, { guestCount: 1 }),
    ]);
    if (archive.status === 200) {
      expect(opening.body.code).toBe('POS_TABLE_NOT_FOUND');
    } else {
      expect(archive.body.code).toBe('POS_TABLE_HAS_OPEN');
      expect(opening.status).toBe(200);
      expect((await floorTable(table.id)).tickets[0].id).toBe(opening.body.ticket.id);
    }
  });
});
