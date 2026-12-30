/**
 * POS-10a: çevrimdışı kuyruğun sunucu tarafı uçtan uca — istemci kimlikli
 * adisyon açma (aynı işlem iki kez → tek adisyon; kimlik başka işlemle → 409
 * POS_TICKET_ID_TAKEN), komutta çevrimdışı işareti ve cihaz saati, toplu
 * yeniden oynatma (`POST /pos/replay`: sıra, tekrar, sırasız gelen komut,
 * sürüm çakışması ve aynı adisyonun sonraki işlemlerinin atlanması, dolu
 * masa, başka personelin kirası, başka hesabın adisyonu), eşitleme raporu
 * (`POST /pos/terminal/sync-reports`, `lastSyncAt`, panel terminal listesi,
 * işlem kaydı) ve işletmenin çevrimdışı ayarları. Gerçek PostgreSQL ve
 * kısıtlı uygulama rolüyle.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(120_000);

describe('POS-10a çevrimdışı kuyruk: yeniden oynatma ve eşitleme', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let db: Client;
  let waiter: Person;
  let other: Person;
  let deviceToken: string;
  let terminalId: string;
  let sW: string;
  let sO: string;
  let cayId: string;
  let kebapId: string;
  let suId: string;
  let tableIds: string[];
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login, cmd } = kit;
  const W = () => terminal(deviceToken, sW);
  const O = () => terminal(deviceToken, sO);

  const openOp = (body: Record<string, unknown> = {}) => ({ kind: 'OPEN', body: { clientOpId: randomUUID(), ...body } });
  const cmdOp = (ticketId: string, version: number, body: Record<string, unknown>) => ({ kind: 'COMMAND', ticketId, body: { clientOpId: randomUUID(), version, ...body } });
  const replay = async (t: ReturnType<typeof terminal>, ops: object[], status = 200) => {
    const res = await t.post('/pos/replay').send({ ops });
    if (res.status !== status) throw new Error(`Beklenen ${status}, gelen ${res.status}: ${JSON.stringify(res.body)}`);
    return res.body;
  };
  const eventsOf = async (ticketId: string) =>
    (await db.query(`SELECT type, client_op_id, offline, client_at, version_after FROM pos_ticket_events WHERE ticket_id = $1 ORDER BY version_after, created_at`, [ticketId])).rows;
  const get = async (id: string) => (await W().get(`/pos/tickets/${id}`).expect(200)).body;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Kesintisiz Lokanta');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    waiter = await invite('Personel', [{ branchId: A.branchId }], 'Ali Garson');
    other = await invite('Personel', [{ branchId: A.branchId }], 'Veli Garson');
    await api(A).put(`/pos/staff/${waiter.membershipId}/pin`).send({ pin: '1357' }).expect(200);
    await api(A).put(`/pos/staff/${other.membershipId}/pin`).send({ pin: '2468' }).expect(200);
    cayId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Çay', price: 2_000, taxRateBp: 1000 }).expect(201)).body.id;
    kebapId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Kebap', price: 30_000, taxRateBp: 1000 }).expect(201)).body.id;
    suId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Su', price: 1_500, taxRateBp: 2000 }).expect(201)).body.id;
    const area = (await api(A).post('/pos/areas').send({ branchId: A.branchId, name: 'Salon' }).expect(201)).body;
    await api(A).post(`/pos/areas/${area.id}/tables`).send({ count: 2 }).expect(201);
    tableIds = (await api(A).get('/pos/floor-plan').query({ branchId: A.branchId }).expect(200)).body.areas.flatMap((a: any) => a.tables).map((t: any) => t.id);
    const paired = await pairedTerminal(A, A.branchId, 'Kasa');
    deviceToken = paired.deviceToken;
    terminalId = paired.id;
    sW = await login(deviceToken, waiter.membershipId, '1357');
    sO = await login(deviceToken, other.membershipId, '2468');
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('aynı masanın açılışı ve ürün ekleme dört kez eşzamanlı gelirse birer kez işlenir', async () => {
    const id = randomUUID();
    const open = openOp({ id, tableId: tableIds[1], offline: true });
    const add = cmdOp(id, 1, { type: 'ADD_ITEM', menuItemId: cayId, offline: true });
    const responses = await Promise.all(Array.from({ length: 4 }, () => replay(W(), [open, add])));
    for (const i of [0, 1]) {
      expect(responses.map(r => r.results[i].status).sort()).toEqual(['duplicate', 'duplicate', 'duplicate', 'ok']);
    }
    const t = await get(id);
    expect(t.lines).toEqual([expect.objectContaining({ quantity: 1 })]);
    for (const response of responses) expect(response.results[1].addedLineIds).toEqual([t.lines[0].id]);
    expect((await eventsOf(id)).map(row => row.type)).toEqual(['OPEN', 'ADD_ITEM']);
  });

  it('aynı komut önce doğrudan, sonra kuyruktan gelirse tek uygulanır (duplicate); çevrimdışı işareti ve cihaz saati olaya yazılır', async () => {
    const t = (await W().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    const clientAt = new Date(Date.now() - 5 * 60_000).toISOString();
    const body = { clientOpId: randomUUID(), version: t.version, type: 'ADD_ITEM', menuItemId: cayId, offline: true, clientAt };
    const first = (await W().post(`/pos/tickets/${t.id}/commands`).send(body).expect(200)).body;
    expect(first.duplicate).toBe(false);
    // Eklenen kalemin kimliği yanıtta (istemci geçici kalemini bununla eşler); tekrar gelen istekte de aynı.
    expect(first.addedLineIds).toEqual([first.ticket.lines[0].id]);
    const dupDirect = (await W().post(`/pos/tickets/${t.id}/commands`).send(body).expect(200)).body;
    expect(dupDirect).toMatchObject({ duplicate: true, addedLineIds: first.addedLineIds });
    const again = await replay(W(), [{ kind: 'COMMAND', ticketId: t.id, body }]);
    expect(again.results).toEqual([expect.objectContaining({ opId: body.clientOpId, status: 'duplicate', addedLineIds: first.addedLineIds })]);
    expect(again.results[0].ticket).toMatchObject({ id: t.id, version: 2 });
    const now = await get(t.id);
    expect(now.lines).toHaveLength(1);
    expect(now.lines[0].quantity).toBe(1);
    const ev = await eventsOf(t.id);
    expect(ev.map((e: any) => e.type)).toEqual(['OPEN', 'ADD_ITEM']);
    expect(ev[1]).toMatchObject({ offline: true, client_op_id: body.clientOpId });
    expect(new Date(ev[1].client_at).toISOString()).toBe(clientAt);
    expect(ev[0].offline).toBe(false);

    // Cihaz saati 5 dakikadan çok ileriyse sunucu saatine çekilir (reddedilmez).
    const future = new Date(Date.now() + 3 * 3600_000).toISOString();
    const r = await cmd(W(), now, { type: 'ADD_ITEM', menuItemId: kebapId, offline: true, clientAt: future });
    const last = (await eventsOf(t.id)).at(-1);
    expect(new Date(last.client_at).getTime()).toBeLessThanOrEqual(Date.now() + 1000);
    await cmd(W(), r.ticket, { type: 'SET_QUANTITY', lineId: r.ticket.lines.find((l: any) => l.menuItemId === kebapId).id, quantity: 0 });
  });

  it('istemci kimlikli açılış: aynı işlem iki kez → tek adisyon, aynı kimlik; sunucu numarası, çevrimdışı işaretleri ve geçici numara saklanır', async () => {
    const id = randomUUID();
    const clientAt = new Date(Date.now() - 20 * 60_000).toISOString();
    const body = { clientOpId: randomUUID(), id, offline: true, clientAt, tempNumber: 3 };
    const before = (await db.query(`SELECT max(number)::int AS n FROM pos_tickets WHERE branch_id = $1`, [A.branchId])).rows[0].n ?? 0;
    const a = (await W().post('/pos/tickets').send(body).expect(200)).body;
    expect(a.duplicate).toBe(false);
    expect(a.ticket).toMatchObject({ id, number: before + 1, offline: true, offlineNumber: 3, version: 1 });
    expect(new Date(a.ticket.clientOpenedAt).toISOString()).toBe(clientAt);
    // openedAt sunucu saatidir (cihaz saati ayrı alanda).
    expect(Math.abs(new Date(a.ticket.openedAt).getTime() - Date.now())).toBeLessThan(60_000);
    const b = (await W().post('/pos/tickets').send(body).expect(200)).body;
    expect(b).toMatchObject({ duplicate: true, ticket: { id, number: before + 1 } });
    const viaReplay = await replay(W(), [{ kind: 'OPEN', body }]);
    expect(viaReplay.results[0]).toMatchObject({ opId: body.clientOpId, status: 'duplicate', ticket: { id } });
    expect((await db.query(`SELECT count(*)::int AS n FROM pos_tickets WHERE id = $1`, [id])).rows[0].n).toBe(1);
    const row = (await db.query(`SELECT offline, offline_number, client_opened_at FROM pos_tickets WHERE id = $1`, [id])).rows[0];
    expect(row).toMatchObject({ offline: true, offline_number: 3 });
    const ev = await eventsOf(id);
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ type: 'OPEN', offline: true });
    expect(new Date(ev[0].client_at).toISOString()).toBe(clientAt);
    await cmd(W(), a.ticket, { type: 'DISCARD' });
  });

  it('toplu gönderim: açılış + 3 komut sırayla uygulanır; aynı paket yeniden gelince hepsi duplicate, kalem çoğalmaz', async () => {
    const id = randomUUID();
    const ops = [
      openOp({ id, offline: true, tempNumber: 1, clientAt: new Date().toISOString() }),
      cmdOp(id, 1, { type: 'ADD_ITEM', menuItemId: cayId, quantity: 2, offline: true }),
      cmdOp(id, 2, { type: 'ADD_ITEM', menuItemId: kebapId, offline: true }),
      cmdOp(id, 3, { type: 'ADD_ITEM', menuItemId: suId, quantity: 3, offline: true }),
    ];
    const r1 = await replay(W(), ops);
    expect(r1.results.map((r: any) => r.status)).toEqual(['ok', 'ok', 'ok', 'ok']);
    expect(r1.results.map((r: any) => r.opId)).toEqual(ops.map((o) => o.body.clientOpId));
    expect(r1.results.map((r: any) => r.ticket.version)).toEqual([1, 2, 3, 4]);
    const lines = r1.results[3].ticket.lines;
    expect(lines.map((l: any) => [l.name, l.quantity])).toEqual([['Çay', 2], ['Kebap', 1], ['Su', 3]]);
    // Her eklemenin kalemi sonuçta; açılışta yok.
    expect(r1.results.map((r: any) => r.addedLineIds)).toEqual([undefined, [lines[0].id], [lines[1].id], [lines[2].id]]);
    expect(r1.results[3].ticket.total).toBe(2 * 2_000 + 30_000 + 3 * 1_500);

    const r2 = await replay(W(), ops);
    expect(r2.results.map((r: any) => r.status)).toEqual(['duplicate', 'duplicate', 'duplicate', 'duplicate']);
    expect(r2.results.map((r: any) => r.addedLineIds)).toEqual(r1.results.map((r: any) => r.addedLineIds));

    // Birleşen ekleme: var olan kalemin kimliği döner; adet boyunca dağıtılan eklemede aynı seçimli adetler tek kalem.
    const merged = await replay(W(), [cmdOp(id, 4, { type: 'ADD_ITEM', menuItemId: cayId, offline: true })]);
    expect(merged.results[0].addedLineIds).toEqual([lines[0].id]);
    await replay(W(), [cmdOp(id, 5, { type: 'SET_QUANTITY', lineId: lines[0].id, quantity: 2 })]);
    const t = await get(id);
    expect(t.version).toBe(6);
    expect(t.lines).toHaveLength(3);
    expect((await eventsOf(id)).map((e: any) => [e.type, e.offline])).toEqual([['OPEN', true], ['ADD_ITEM', true], ['ADD_ITEM', true], ['ADD_ITEM', true], ['ADD_ITEM', true], ['SET_QUANTITY', false]]);
    // Satış kaydına bir kez yansır.
    const sale = (await db.query(`SELECT total FROM sales WHERE external_id = $1`, [id])).rows;
    expect(sale).toHaveLength(1);
    expect(sale[0].total).toBe(t.total);
  });

  it('appliedOps: işlenen her kasa işleminin kimliği bir kez, işlendiği sırayla; reddedilen işlem ve başka adisyonunki yok', async () => {
    const id = randomUUID();
    const queued = [openOp({ id, offline: true }), cmdOp(id, 1, { type: 'ADD_ITEM', menuItemId: cayId, quantity: 2, offline: true })];
    const r = await replay(W(), queued);
    const ids = queued.map((o) => o.body.clientOpId);
    // Her yanıt o andaki hâlini anlatır.
    expect(r.results.map((x: any) => x.ticket.appliedOps)).toEqual([[ids[0]], ids]);

    // Doğrudan gönderilen işlem de listede: yanıtı kaybolursa kasa onu da kuyruğunda tutar.
    const kebap = { clientOpId: randomUUID(), version: 2, type: 'ADD_ITEM', menuItemId: kebapId };
    const direct = (await W().post(`/pos/tickets/${id}/commands`).send(kebap).expect(200)).body;
    expect(direct.ticket.appliedOps).toEqual([...ids, kebap.clientOpId]);
    const refused = cmdOp(id, 3, { type: 'ADD_ITEM', menuItemId: randomUUID(), offline: true });
    expect((await replay(W(), [refused])).results[0].status).toBe('error');
    const all = [...ids, kebap.clientOpId];
    expect((await get(id)).appliedOps).toEqual(all);

    // Tekrar gelen işlem listeyi büyütmez.
    expect((await replay(W(), queued)).results.map((x: any) => x.ticket.appliedOps)).toEqual([all, all]);
    const other = randomUUID();
    const open2 = openOp({ id: other, offline: true });
    await replay(W(), [open2]);
    const list = (await W().get('/pos/tickets').query({ view: 'OPEN' }).expect(200)).body;
    expect(list.find((t: any) => t.id === id).appliedOps).toEqual(all);
    expect(list.find((t: any) => t.id === other).appliedOps).toEqual([open2.body.clientOpId]);
  });

  it('sırasız gelen komut: açılışı gönderilmemiş adisyona komut 404 hatası; sonra açılışla birlikte gelince uygulanır', async () => {
    const id = randomUUID();
    const add = cmdOp(id, 1, { type: 'ADD_ITEM', menuItemId: cayId, offline: true });
    const r1 = await replay(W(), [add]);
    expect(r1.results[0]).toMatchObject({ opId: add.body.clientOpId, status: 'error', error: { status: 404, message: 'Adisyon bulunamadı.' } });
    expect(r1.results[0].ticket).toBeUndefined();
    const r2 = await replay(W(), [openOp({ id, offline: true, tempNumber: 2 }), add]);
    expect(r2.results.map((r: any) => r.status)).toEqual(['ok', 'ok']);
    expect(r2.results[1].ticket.lines.map((l: any) => l.name)).toEqual(['Çay']);
  });

  it('sürüm çakışması: 409 TICKET_VERSION ve güncel adisyon details içinde; aynı adisyonun sonraki işlemleri atlanır, diğer adisyon sürer', async () => {
    const x = (await W().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    const y = (await W().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    // Başka cihazda (çevrimiçi) x değişti.
    await cmd(W(), x, { type: 'ADD_ITEM', menuItemId: kebapId });
    const ops = [
      cmdOp(x.id, 1, { type: 'ADD_ITEM', menuItemId: cayId, offline: true }),
      cmdOp(y.id, 1, { type: 'ADD_ITEM', menuItemId: cayId, offline: true }),
      cmdOp(x.id, 2, { type: 'ADD_ITEM', menuItemId: suId, offline: true }),
      cmdOp(y.id, 2, { type: 'ADD_ITEM', menuItemId: suId, offline: true }),
    ];
    const r = await replay(W(), ops);
    expect(r.results.map((o: any) => o.status)).toEqual(['error', 'ok', 'skipped', 'ok']);
    expect(r.results[0].error).toMatchObject({ status: 409, code: 'TICKET_VERSION', details: { ticket: { id: x.id, version: 2 } } });
    expect(r.results[2]).toEqual({ opId: ops[2].body.clientOpId, status: 'skipped' });
    expect((await get(x.id)).lines.map((l: any) => l.name)).toEqual(['Kebap']);
    expect((await get(y.id)).lines.map((l: any) => l.name)).toEqual(['Çay', 'Su']);
    // Atlanan işlem uygulanmadı: aynı kimlikle sonradan (güncel sürümle) gelince uygulanır.
    const retry = await replay(W(), [cmdOp(x.id, 2, { type: 'ADD_ITEM', menuItemId: cayId, offline: true })]);
    expect(retry.results[0].status).toBe('ok');
  });

  it('başka cihazda açılmış masaya kuyruktan açılış: 409 TABLE_OCCUPIED, details.tickets; aynı paketteki komutları atlanır', async () => {
    const tableId = tableIds[0];
    const online = (await W().post('/pos/tickets').send({ clientOpId: randomUUID(), tableId }).expect(200)).body.ticket;
    const id = randomUUID();
    const ops = [openOp({ id, tableId, offline: true, tempNumber: 4 }), cmdOp(id, 1, { type: 'ADD_ITEM', menuItemId: cayId, offline: true })];
    const r = await replay(O(), ops);
    expect(r.results[0]).toMatchObject({ status: 'error', error: { status: 409, code: 'TABLE_OCCUPIED', details: { tickets: [{ id: online.id, number: online.number }] } } });
    expect(r.results[0].error.message).toContain('masasında açık adisyon var');
    expect(r.results[1].status).toBe('skipped');
    expect((await db.query(`SELECT count(*)::int AS n FROM pos_tickets WHERE id = $1`, [id])).rows[0].n).toBe(0);
    await cmd(W(), online, { type: 'DISCARD' });
  });

  it('adisyon kimliği başka işlemle kullanılmışsa 409 POS_TICKET_ID_TAKEN', async () => {
    const id = randomUUID();
    await W().post('/pos/tickets').send({ clientOpId: randomUUID(), id }).expect(200);
    const clash = await W().post('/pos/tickets').send({ clientOpId: randomUUID(), id }).expect(409);
    expect(clash.body).toMatchObject({ code: 'POS_TICKET_ID_TAKEN' });
    const r = await replay(W(), [openOp({ id }), cmdOp(id, 1, { type: 'DISCARD' })]);
    expect(r.results[0]).toMatchObject({ status: 'error', error: { status: 409, code: 'POS_TICKET_ID_TAKEN' } });
    // Kimliği alınmış adisyonun sonraki işlemi (başkasının adisyonuna gitmesin diye) atlanır.
    expect(r.results[1].status).toBe('skipped');
    expect((await get(id)).status).toBe('OPEN');
    await cmd(W(), await get(id), { type: 'DISCARD' });
  });

  it('başka personelin kirası: TICKET_LOCKED, details.lock ve details.ticket', async () => {
    const t = (await W().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    const r = await replay(O(), [cmdOp(t.id, 1, { type: 'ADD_ITEM', menuItemId: cayId, offline: true })]);
    expect(r.results[0]).toMatchObject({
      status: 'error',
      error: { status: 409, code: 'TICKET_LOCKED', details: { lock: { membershipId: waiter.membershipId, name: 'Ali Garson' }, ticket: { id: t.id } } },
    });
    await cmd(W(), t, { type: 'DISCARD' });
  });

  it('doğrulama: 100\'den çok işlem, bilinmeyen tür, eksik adisyon kimliği ve geçersiz gövde 400; oturumsuz 401', async () => {
    const t = (await W().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    const many = Array.from({ length: 101 }, (_, i) => cmdOp(t.id, i + 1, { type: 'SET_TICKET_NOTE', ticketNote: `n${i}` }));
    await W().post('/pos/replay').send({ ops: many }).expect(400);
    await W().post('/pos/replay').send({ ops: [{ kind: 'PAY', body: { clientOpId: randomUUID() } }] }).expect(400);
    await W().post('/pos/replay').send({ ops: [{ kind: 'COMMAND', body: { clientOpId: randomUUID(), version: 1, type: 'DISCARD' } }] }).expect(400);
    await W().post('/pos/replay').send({ ops: [{ kind: 'COMMAND', ticketId: t.id, body: { clientOpId: randomUUID(), version: 1, type: 'NOPE' } }] }).expect(400);
    await W().post('/pos/replay').send({ ops: [{ kind: 'OPEN', body: { clientOpId: randomUUID(), tempNumber: 0 } }] }).expect(400);
    await W().post('/pos/replay').send({ ops: [{ kind: 'OPEN', body: { clientOpId: randomUUID(), bogus: 1 } }] }).expect(400);
    await W().post('/pos/replay').send({}).expect(400);
    await terminal(deviceToken).post('/pos/replay').send({ ops: [] }).expect(401);
    // Boş liste geçerli.
    expect(await replay(W(), [])).toEqual({ results: [] });
    await cmd(W(), t, { type: 'DISCARD' });
  });

  it('eşitleme raporu saklanır; lastSyncAt ve son rapor panel terminal listesinde; işlem kaydı', async () => {
    const before = (await api(A).get('/pos/terminals').expect(200)).body.find((x: any) => x.id === terminalId);
    expect(before).toHaveProperty('lastSyncAt');
    const startedAt = new Date(Date.now() - 40 * 60_000).toISOString();
    const endedAt = new Date(Date.now() - 60_000).toISOString();
    const report = {
      startedAt,
      endedAt,
      queued: 12,
      sent: 11,
      conflicts: 1,
      discarded: 1,
      test: true,
      detail: [
        { at: startedAt, type: 'offline', message: 'Bağlantı koptu' },
        { at: endedAt, type: 'conflict', opId: randomUUID(), ticketId: randomUUID(), code: 'TICKET_VERSION', message: 'Kalem başka cihazda değişti.' },
      ],
    };
    const res = (await W().post('/pos/terminal/sync-reports').send(report).expect(201)).body;
    expect(res.id).toEqual(expect.any(String));
    const row = (await db.query(`SELECT * FROM pos_sync_reports WHERE id = $1`, [res.id])).rows[0];
    expect(row).toMatchObject({ terminal_id: terminalId, membership_id: waiter.membershipId, queued: 12, sent: 11, conflicts: 1, discarded: 1, test: true });
    expect(row.detail).toHaveLength(2);
    const listed = (await api(A).get('/pos/terminals').expect(200)).body.find((x: any) => x.id === terminalId);
    expect(new Date(listed.lastSyncAt).getTime()).toBeGreaterThan(Date.now() - 60_000);
    expect(listed.lastSync).toMatchObject({ queued: 12, sent: 11, conflicts: 1, discarded: 1, test: true, staffName: 'Ali Garson' });
    expect(new Date(listed.lastSync.startedAt).toISOString()).toBe(startedAt);
    expect(new Date(listed.lastSync.endedAt).toISOString()).toBe(endedAt);
    const log = (await db.query(`SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'pos.offline_sync' AND entity_id = $2`, [A.accountId, terminalId])).rows;
    expect(log).toHaveLength(1);
    expect(log[0].meta).toMatchObject({ terminal: 'Kasa', queued: 12, sent: 11, conflicts: 1, discarded: 1, test: true });

    // Aynı rapor kimliğiyle yeniden gönderim tek kayıt.
    const id = randomUUID();
    await W().post('/pos/terminal/sync-reports').send({ ...report, id, test: false }).expect(201);
    const dup = (await W().post('/pos/terminal/sync-reports').send({ ...report, id, test: false }).expect(201)).body;
    expect(dup).toEqual({ id, duplicate: true });
    expect((await db.query(`SELECT count(*)::int AS n FROM pos_sync_reports WHERE id = $1`, [id])).rows[0].n).toBe(1);

    // Başarılı yeniden oynatma da lastSyncAt'i günceller.
    await db.query(`UPDATE pos_terminals SET last_sync_at = NULL WHERE id = $1`, [terminalId]);
    const t = (await W().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    await replay(W(), [cmdOp(t.id, 1, { type: 'DISCARD', offline: true })]);
    expect((await db.query(`SELECT last_sync_at FROM pos_terminals WHERE id = $1`, [terminalId])).rows[0].last_sync_at).not.toBeNull();

    // Doğrulama: negatif sayı, 200'den çok günlük kaydı, uzun ileti, bilinmeyen alan.
    await W().post('/pos/terminal/sync-reports').send({ ...report, queued: -1 }).expect(400);
    await W().post('/pos/terminal/sync-reports').send({ ...report, detail: Array.from({ length: 201 }, () => ({ at: startedAt, type: 'queued' })) }).expect(400);
    await W().post('/pos/terminal/sync-reports').send({ ...report, detail: [{ at: startedAt, type: 'x', message: 'a'.repeat(301) }] }).expect(400);
    await W().post('/pos/terminal/sync-reports').send({ ...report, detail: [{ at: startedAt, type: 'x', payload: { big: true } }] }).expect(400);
    await W().post('/pos/terminal/sync-reports').send({ ...report, startedAt: 'dün' }).expect(400);
  });

  it('çevrimdışı ayarları: varsayılanlar terminalde; panelden değişir; aralık dışı 400; diğer ayarlar korunur', async () => {
    const home = (await terminal(deviceToken).get('/pos/terminal').expect(200)).body;
    expect(home.settings.offline).toEqual({ enabled: true, maxMinutes: 240, allowCash: true, cardLater: false, kitchenOnSync: 'ASK', moveTable: false, allowOps: false });
    expect((await W().get('/pos/terminal/settings').expect(200)).body.offline).toEqual({ enabled: true, maxMinutes: 240, allowCash: true, cardLater: false, kitchenOnSync: 'ASK', moveTable: false, allowOps: false });
    const panel = (await api(A).get('/pos/settings').query({ businessId: A.businessId }).expect(200)).body;
    expect(panel.offline).toEqual({ enabled: true, maxMinutes: 240, allowCash: true, cardLater: false, kitchenOnSync: 'ASK', moveTable: false, allowOps: false });
    expect(panel.offlineDefaults).toEqual({ enabled: true, maxMinutes: 240, allowCash: true, cardLater: false, kitchenOnSync: 'ASK', moveTable: false, allowOps: false });

    await api(A).put('/pos/settings').send({ businessId: A.businessId, settings: { multiTicket: true } }).expect(200);
    const v1 = (await W().get('/pos/terminal/settings').expect(200)).body.version;
    const put = (await api(A).put('/pos/settings').send({ businessId: A.businessId, offline: { maxMinutes: 60, allowCash: false } }).expect(200)).body;
    expect(put.offline).toEqual({ enabled: true, maxMinutes: 60, allowCash: false, cardLater: false, kitchenOnSync: 'ASK', moveTable: false, allowOps: false });
    // Yalnız çevrimdışı ayarı gönderilince satış ekranı ayarları değişmez.
    expect(put.settings).toEqual({ multiTicket: true });
    const after = (await W().get('/pos/terminal/settings').expect(200)).body;
    expect(after.offline).toEqual({ enabled: true, maxMinutes: 60, allowCash: false, cardLater: false, kitchenOnSync: 'ASK', moveTable: false, allowOps: false });
    expect(after.settings.multiTicket).toBe(true);
    expect(after.version).not.toBe(v1);
    await api(A).put('/pos/settings').send({ businessId: A.businessId, offline: { enabled: false } }).expect(200);
    expect((await terminal(deviceToken).get('/pos/terminal').expect(200)).body.settings.offline).toEqual({ enabled: false, maxMinutes: 60, allowCash: false, cardLater: false, kitchenOnSync: 'ASK', moveTable: false, allowOps: false });

    // POS-10b: kart "sonra eşle" ve bağlantı gelince mutfağa gönderme.
    const p10b = (await api(A).put('/pos/settings').send({ businessId: A.businessId, offline: { cardLater: true, kitchenOnSync: 'AUTO' } }).expect(200)).body;
    expect(p10b.offline).toEqual({ enabled: false, maxMinutes: 60, allowCash: false, cardLater: true, kitchenOnSync: 'AUTO', moveTable: false, allowOps: false });
    await api(A).put('/pos/settings').send({ businessId: A.businessId, offline: { cardLater: false, kitchenOnSync: 'ASK' } }).expect(200);
    for (const bad of [{ maxMinutes: 29 }, { maxMinutes: 721 }, { maxMinutes: 60.5 }, { enabled: 'evet' }, { other: 1 }, { kitchenOnSync: 'BAZEN' }, { cardLater: 'evet' }]) {
      await api(A).put('/pos/settings').send({ businessId: A.businessId, offline: bad }).expect(400);
    }
    const low = await api(A).put('/pos/settings').send({ businessId: A.businessId, offline: { maxMinutes: 10 } }).expect(400);
    expect(JSON.stringify(low.body.message)).toContain('30');
    await api(A).put('/pos/settings').send({ businessId: A.businessId }).expect(400);
    const log = (await db.query(`SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'pos.settings_updated' ORDER BY created_at DESC LIMIT 1`, [A.accountId])).rows[0];
    expect(log.meta.offline).toMatchObject({ after: { enabled: false } });
    await api(A).put('/pos/settings').send({ businessId: A.businessId, settings: {}, offline: { enabled: true, maxMinutes: 240, allowCash: true } }).expect(200);
  });

  it('başka hesap yabancı adisyona kuyruktan komut gönderemez (404); aynı kimlikle adisyon açamaz', async () => {
    const t = (await W().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    B = await signup(app, 'Yabancı Kafe');
    await api(B, B).put('/modules/POS').send({ enabled: true }).expect(200);
    const kasiyer = await invite('Personel', [{ branchId: B.branchId }], 'Bora Kasa', B);
    await api(B, B).put(`/pos/staff/${kasiyer.membershipId}/pin`).send({ pin: '9753' }).expect(200);
    const bTerm = await pairedTerminal(B, B.branchId, 'B Kasa');
    const sB = await login(bTerm.deviceToken, kasiyer.membershipId, '9753');
    const BT = () => terminal(bTerm.deviceToken, sB);
    const r = await replay(BT(), [cmdOp(t.id, 1, { type: 'DISCARD', offline: true }), openOp({ id: t.id, offline: true })]);
    expect(r.results[0]).toMatchObject({ status: 'error', error: { status: 404 } });
    // Kimlik başka hesapta kullanılıyor: yine de açılamaz ve adisyon görünmez.
    expect(r.results[1].status).toBe('skipped');
    const direct = await BT().post('/pos/tickets').send({ clientOpId: randomUUID(), id: t.id }).expect(409);
    expect(direct.body.code).toBe('POS_TICKET_ID_TAKEN');
    expect(direct.body.ticket).toBeUndefined();
    expect((await get(t.id)).status).toBe('OPEN');
    await cmd(W(), t, { type: 'DISCARD' });
  });

  it('kaydedilemeyen karakter kuyruğu durdurmaz; satış karaktersiz işlenir', async () => {
    const id = randomUUID();
    const open = openOp({ id, customerName: 'Ayşe \ud83c', offline: true });
    const add = cmdOp(id, 1, { type: 'ADD_ITEM', menuItemId: cayId, note: 'Az şekerli\u0000', offline: true });
    const sonraki = openOp({ offline: true });
    const r = (await replay(W(), [open, add, sonraki])).results;
    expect(r.map((x: any) => [x.status, x.error?.code])).toEqual([['ok', undefined], ['ok', undefined], ['ok', undefined]]);
    const t = await get(id);
    expect([t.customerName, t.lines.map((l: any) => l.note)]).toEqual([expect.stringMatching(/^Ayşe ?$/), ['Az şekerli']]);
    expect((await replay(W(), [open, add])).results.map((x: any) => x.status)).toEqual(['duplicate', 'duplicate']);
  });
});
