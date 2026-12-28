/**
 * Personel oturumu bitince masa kilidi (düzenleme kirası) de bırakılır:
 * kasa hareketsizlikten kilitlenince satış ekranının kendi "bırak" isteği
 * oturumsuz kalır, masa kira dolana dek başkasına kapalı görünürdü.
 *
 * Bırakma yalnız kirayı kaldırır: taslak kalem taslak kalır, mutfağa bir şey
 * gitmez, boş adisyon iptal edilmez, sürüm değişmez. Devralınmış, başka
 * terminale geçmiş ya da aynı kişinin bu terminaldeki daha yeni oturumunda
 * tutulan kira korunur (eski oturumun geç gelen isteğiyle yarışta da).
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import request from 'supertest';

import { PosEvent, PosEventsService } from '../src/pos/events.service';
import { issuedAt, SESSION_TTL_MS, signStaffSession, verifyStaffSession } from '../src/pos/pin';
import { PosAuthService, sha256 } from '../src/pos/pos-auth.service';
import { PosTicketsService } from '../src/pos/tickets.service';
import { testEnv } from './helpers';
import { kitchenApp, kitchenItems, kitchenSetup, sleep } from './pos6-kit';

jest.setTimeout(120_000);

type Till = { id: string; deviceToken: string };

describe('Oturum bitince masa kilidi', () => {
  let app: INestApplication;
  let db: Client;
  let S: Awaited<ReturnType<typeof kitchenSetup>>;
  let kebap: string;
  let other: Till;
  let otherSession: string;
  const events: PosEvent[] = [];
  let unsubscribe: () => void;
  let tillNo = 0;

  /** Her sınama kendi kasasında: önceki sınamaların oturumları karışmaz. */
  const newTill = () => S.kit.pairedTerminal(S.A, S.A.branchId, `Kasa K${++tillNo}`);
  const waiterLogin = (t: Till) => S.kit.login(t.deviceToken, S.waiter.membershipId, '1357');
  const at = (t: Till, session?: string) => S.kit.terminal(t.deviceToken, session);
  const end = (t: Till, session: string) =>
    request(app.getHttpServer()).delete('/pos/session').set('Authorization', `Bearer ${t.deviceToken}`).set('X-Pos-Session', session);
  const row = async (id: string) =>
    (await db.query(`SELECT status, version, lock_membership_id AS member, lock_terminal_id AS terminal, lock_name, lock_terminal_name, lock_since, lock_expires_at FROM pos_tickets WHERE id = $1`, [id])).rows[0];
  const heldBy = (membershipId: string, t: Till) => ({ member: membershipId, terminal: t.id });
  const eventsOf = (id: string) => events.filter((e) => e.ticketId === id);
  /** Oturum sunucuda bitmiş ama kira kalmış: ilk istek yarıda kesilmiş gibi. */
  const markEnded = (t: Till, session: string) =>
    db.query(`UPDATE pos_terminals SET staff_sessions_valid_after = $2::timestamptz AT TIME ZONE 'UTC' WHERE id = $1`, [t.id, new Date(issuedAt(verifyStaffSession(session)!)).toISOString()]);
  /** Ayrı bağlantıda açık işlem (yarış sınamaları). */
  async function openTx() {
    const c = new Client({ connectionString: testEnv().ownerUrl });
    await c.connect();
    await c.query('BEGIN');
    return c;
  }
  const settled = (p: Promise<unknown>, ms: number) => Promise.race([p.then(() => true), sleep(ms).then(() => false)]);

  beforeAll(async () => {
    const k = await kitchenApp();
    app = k.app;
    db = k.db;
    S = await kitchenSetup(app, 'Kilitlenen Kasa');
    const category = await S.category('Yemekler');
    kebap = await S.item({ menuCategoryId: category, name: 'Kebap', price: 30_000 });
    const grill = await S.station('Izgara');
    await S.printer('Izgara yazıcı', { stationId: grill });
    await S.admin().put('/pos/routes').send({ businessId: S.A.businessId, items: [{ menuItemId: kebap, stationIds: [grill] }] }).expect(200);
    other = await newTill();
    otherSession = await S.kit.login(other.deviceToken, S.manager.membershipId, '8642');
    unsubscribe = app.get(PosEventsService).subscribe(S.A.branchId, (e) => events.push(e));
  });
  afterAll(async () => {
    unsubscribe?.();
    await db?.end();
    await app?.close();
  });
  beforeEach(() => { events.length = 0; });

  it('kira bırakılır, ikinci personel hemen açar; taslak kalem gönderilmez, mutfağa iş düşmez, sürüm aynı, canlı olay gider', async () => {
    const till = await newTill();
    const session = await waiterLogin(till);
    const t = await S.ticket(at(till, session), [kebap], { table: 'M1', save: false });
    expect(await row(t.id)).toMatchObject(heldBy(S.waiter.membershipId, till));
    expect((await at(other, otherSession).post(`/pos/tickets/${t.id}/lock`).send({}).expect(409)).body.code).toBe('TICKET_LOCKED');
    events.length = 0;

    expect((await end(till, session).expect(200)).body).toEqual({ ok: true, ended: true });

    expect(await row(t.id)).toEqual({ status: 'OPEN', version: t.version, member: null, terminal: null, lock_name: null, lock_terminal_name: null, lock_since: null, lock_expires_at: null });
    const lines = (await db.query(`SELECT sent_at, removed_at FROM pos_ticket_lines WHERE ticket_id = $1`, [t.id])).rows;
    expect(lines).toEqual([{ sent_at: null, removed_at: null }]);
    expect(await kitchenItems(db, t.id)).toEqual([]);
    expect((await db.query(`SELECT count(*)::int AS n FROM pos_print_jobs WHERE ticket_id = $1`, [t.id])).rows[0].n).toBe(0);
    expect(eventsOf(t.id)).toEqual([expect.objectContaining({ type: 'ticket', ticketId: t.id, tableId: S.tables.M1, version: t.version })]);

    const taken = (await at(other, otherSession).post(`/pos/tickets/${t.id}/lock`).send({}).expect(200)).body.ticket;
    expect(taken.lock).toMatchObject({ membershipId: S.manager.membershipId, terminalId: other.id });
    // Ölçüt gerçek: olağan "bırak" aynı kalemi mutfağa gönderir.
    await at(other, otherSession).post(`/pos/tickets/${t.id}/unlock`).expect(200);
    expect(await kitchenItems(db, t.id)).toHaveLength(1);
  });

  it('oturumun birden çok adisyonu bırakılır; boş masa adisyonu iptal edilmez', async () => {
    const till = await newTill();
    const session = await waiterLogin(till);
    const T = at(till, session);
    const empty = (await T.post('/pos/tickets').send({ clientOpId: randomUUID(), tableId: S.tables.M2 }).expect(200)).body.ticket;
    const quick = (await T.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    await end(till, session).expect(200);
    for (const t of [empty, quick]) expect(await row(t.id)).toMatchObject({ status: 'OPEN', version: t.version, member: null, terminal: null });
    expect((await db.query(`SELECT count(*)::int AS n FROM pos_ticket_events WHERE ticket_id = $1 AND type = 'DISCARD'`, [empty.id])).rows[0].n).toBe(0);
  });

  it('devralınan ve başka terminale geçen kira ile aynı terminaldeki başka personelin kirası korunur', async () => {
    const till = await newTill();
    const second = await newTill();
    const manager = await S.kit.login(till.deviceToken, S.manager.membershipId, '8642');
    const colleague = await S.ticket(at(till, manager), [kebap], { save: false });
    const session = await waiterLogin(till);
    const taken = await S.ticket(at(till, session), [kebap], { save: false });
    const moved = await S.ticket(at(till, session), [kebap], { save: false });
    await at(other, otherSession).post(`/pos/tickets/${taken.id}/lock`).send({ takeover: true }).expect(200);
    await at(second, await waiterLogin(second)).post(`/pos/tickets/${moved.id}/lock`).send({}).expect(200);
    events.length = 0;

    expect((await end(till, session).expect(200)).body.ended).toBe(true);

    expect(await row(taken.id)).toMatchObject(heldBy(S.manager.membershipId, other));
    expect(await row(moved.id)).toMatchObject(heldBy(S.waiter.membershipId, second));
    expect(await row(colleague.id)).toMatchObject(heldBy(S.manager.membershipId, till));
    expect(events.filter((e) => e.type === 'ticket')).toEqual([]);
  });

  it('aynı kişi yeniden giriş yaptıysa eski oturumun geç gelen bitirme isteği yeni oturumun kirasına dokunmaz', async () => {
    const till = await newTill();
    const old = await waiterLogin(till);
    const t = await S.ticket(at(till, old), [kebap], { save: false });
    await sleep(5);
    const fresh = await waiterLogin(till);
    await at(till, fresh).post(`/pos/tickets/${t.id}/lock`).send({}).expect(200);

    expect((await end(till, old).expect(200)).body).toEqual({ ok: true, ended: true });
    expect(await row(t.id)).toMatchObject(heldBy(S.waiter.membershipId, till));
    expect((await end(till, old).expect(200)).body).toEqual({ ok: true, ended: false });
    expect(await row(t.id)).toMatchObject(heldBy(S.waiter.membershipId, till));
    await at(till, old).post('/pos/terminal/logout').expect(200);
    expect(await row(t.id)).toMatchObject(heldBy(S.waiter.membershipId, till));

    // Yeni oturumun kendi bitişi bırakır.
    expect((await end(till, fresh).expect(200)).body.ended).toBe(true);
    expect(await row(t.id)).toMatchObject({ member: null, terminal: null });
  });

  it('ilk istek yarıda kaldıysa tekrarı kirayı bırakır; sonraki tekrarlar etkisiz', async () => {
    const till = await newTill();
    const session = await waiterLogin(till);
    const t = await S.ticket(at(till, session), [kebap], { save: false });
    await markEnded(till, session);
    await at(till, session).get('/pos/session').expect(401);
    events.length = 0;

    expect((await end(till, session).expect(200)).body).toEqual({ ok: true, ended: false });
    expect(await row(t.id)).toMatchObject({ status: 'OPEN', version: t.version, member: null });
    expect(eventsOf(t.id)).toHaveLength(1);

    await at(other, otherSession).post(`/pos/tickets/${t.id}/lock`).send({}).expect(200);
    events.length = 0;
    expect((await end(till, session).expect(200)).body).toEqual({ ok: true, ended: false });
    expect(await row(t.id)).toMatchObject(heldBy(S.manager.membershipId, other));
    expect(events).toEqual([]);
  });

  it('süresi dolmuş jeton eskisi gibi sessizce kabul edilir; geçersiz ve başka terminalin jetonu kiraya dokunmaz', async () => {
    const till = await newTill();
    const second = await newTill();
    const session = await waiterLogin(till);
    const claims = verifyStaffSession(session)!;
    const t = await S.ticket(at(till, session), [kebap], { save: false });
    const held = heldBy(S.waiter.membershipId, till);

    await end(till, 'pss_uydurma').expect(200);
    expect((await end(second, session).expect(200)).body).toEqual({ ok: true, ended: false });
    expect(await row(t.id)).toMatchObject(held);
    // Daha önce verilmiş, süresi dolmuş jeton: yanıt aynı, yeni oturum ve kirası sürer.
    const exp = Date.now() - 1_000;
    const expired = signStaffSession({ ...claims, i: exp - SESSION_TTL_MS, exp });
    expect((await end(till, expired).expect(200)).body).toEqual({ ok: true, ended: true });
    expect(await row(t.id)).toMatchObject(held);
    await at(till, session).get('/pos/session').expect(200);
  });

  it('başka hesabın oturumu ve terminali bu hesabın kirasını bırakamaz', async () => {
    const B = await kitchenSetup(app, 'Yabancı Lokanta');
    const till = await newTill();
    const session = await waiterLogin(till);
    const mine = await S.ticket(at(till, session), [kebap], { save: false });
    const theirs = await B.ticket(B.W(), [], { save: false });
    const foreign = await B.kit.login(B.till.deviceToken, B.waiter.membershipId, '1357');
    await B.kit.terminal(B.till.deviceToken, foreign).post(`/pos/tickets/${theirs.id}/lock`).send({}).expect(200);

    expect((await end(till, foreign).expect(200)).body.ended).toBe(false);
    expect((await end(B.till, session).expect(200)).body.ended).toBe(false);
    expect(await row(mine.id)).toMatchObject(heldBy(S.waiter.membershipId, till));
    expect(await row(theirs.id)).toMatchObject(heldBy(B.waiter.membershipId, B.till));
  });

  it('çıkış ucu (POST /pos/terminal/logout) da kirayı aynı kuralla bırakır', async () => {
    const till = await newTill();
    const session = await waiterLogin(till);
    const t = await S.ticket(at(till, session), [kebap], { save: false });
    events.length = 0;
    expect((await at(till, session).post('/pos/terminal/logout').expect(200)).body).toEqual({ ok: true });
    expect(await row(t.id)).toMatchObject({ status: 'OPEN', version: t.version, member: null, terminal: null });
    expect(await kitchenItems(db, t.id)).toEqual([]);
    expect(eventsOf(t.id)).toEqual([expect.objectContaining({ type: 'ticket', version: t.version })]);
  });

  it('yarış: yeni giriş sürerken gelen eski bitirme isteği girişi bekler ve yeni oturumun kirasını korur', async () => {
    const till = await newTill();
    const old = await waiterLogin(till);
    const t = await S.ticket(at(till, old), [kebap], { save: false });
    await markEnded(till, old);
    // Giriş işlemi: terminal satırını tutar, oturum kaydını yazar, henüz tamamlanmadı.
    const signIn = await openTx();
    try {
      await signIn.query(`UPDATE pos_terminals SET last_staff_name = 'Ali Garson' WHERE id = $1`, [till.id]);
      await signIn.query(
        `INSERT INTO pos_access_grants (digest, account_id, terminal_id, membership_id, kind, expires_at) VALUES ($1, $2, $3, $4, 'SESSION', (now() AT TIME ZONE 'UTC') + interval '12 hours')`,
        [randomUUID(), S.A.accountId, till.id, S.waiter.membershipId],
      );
      const late = end(till, old).then((r) => r);
      expect(await settled(late, 500)).toBe(false);
      await signIn.query('COMMIT');
      expect((await late).status).toBe(200);
    } finally {
      await signIn.end();
    }
    expect(await row(t.id)).toMatchObject(heldBy(S.waiter.membershipId, till));
  });

  it('yarış: bırakma sürerken telefondan onaylı giriş bekler; adisyon açan işlem terminal satırında beklemez', async () => {
    const till = await newTill();
    const old = await waiterLogin(till);
    const t = await S.ticket(at(till, old), [kebap], { save: false });
    const code = (await at(till).post('/pos/terminal/qr').expect(201)).body.token;
    await S.kit.api(S.waiter).post('/pos/terminal/qr/confirm').send({ token: code }).expect(200);
    // Adisyonu başka işlem tutuyor: bırakma terminal satırını alıp adisyonda bekler.
    const busy = await openTx();
    let signedIn: request.Response;
    try {
      await busy.query('SELECT id FROM pos_tickets WHERE id = $1 FOR UPDATE', [t.id]);
      const ending = end(till, old).then((r) => r);
      expect(await settled(ending, 500)).toBe(false);
      // Adisyon satırı eklenirken yabancı anahtar terminal satırını böyle kilitler: karşılıklı kilitlenme olmaz.
      await busy.query('SELECT id FROM pos_terminals WHERE id = $1 FOR KEY SHARE NOWAIT', [till.id]);
      const login = at(till).post('/pos/terminal/qr/session').send({ token: code }).then((r) => r);
      expect(await settled(login, 500)).toBe(false);
      await busy.query('COMMIT');
      expect((await ending).body).toEqual({ ok: true, ended: true });
      signedIn = await login;
    } finally {
      await busy.end();
    }
    expect(signedIn.status).toBe(200);
    expect(await row(t.id)).toMatchObject({ member: null });
    const fresh = signedIn.body.sessionToken as string;
    await at(till, fresh).post(`/pos/tickets/${t.id}/lock`).send({}).expect(200);
    await end(till, old).expect(200);
    expect(await row(t.id)).toMatchObject(heldBy(S.waiter.membershipId, till));
  });

  /** Kimlik denetiminden geçmiş ama işlemi henüz başlamamış istek. */
  const admitted = (t: Till, session: string) => app.get(PosAuthService).staff(`Bearer ${t.deviceToken}`, session, { write: true });

  it('yarış: eski oturumun yoldaki kira yenilemesi, oturum bittikten sonra kirayı geri almaz', async () => {
    const till = await newTill();
    const session = await waiterLogin(till);
    const t = await S.ticket(at(till, session), [kebap], { save: false });
    const ctx = await admitted(till, session);
    await end(till, session).expect(200);

    const late = await app.get(PosTicketsService).lock(ctx, t.id).then(() => 'alındı', (e) => e.response?.code ?? e.message);
    expect(late).toBe('POS_SESSION_REQUIRED');
    expect(await row(t.id)).toMatchObject({ status: 'OPEN', version: t.version, member: null, terminal: null });
    await at(other, otherSession).post(`/pos/tickets/${t.id}/lock`).send({}).expect(200);
  });

  it('yarış: eski oturumun yoldaki komutu ve açılışı uygulanır ama kira almaz', async () => {
    const till = await newTill();
    const session = await waiterLogin(till);
    const t = await S.ticket(at(till, session), [kebap], { save: false });
    const ctx = await admitted(till, session);
    // Eşiği başka bir oturum yükseltmiş: bu oturum geçersiz ama kaydı duruyor.
    await markEnded(till, session);
    await end(till, session).expect(200);

    const tickets = app.get(PosTicketsService);
    const done = await tickets.command(ctx, t.id, { type: 'SET_INFO', clientOpId: randomUUID(), version: t.version, guestCount: 3 } as never);
    expect(done.ticket).toMatchObject({ version: t.version + 1, guestCount: 3, lock: null });
    expect(await row(t.id)).toMatchObject({ status: 'OPEN', member: null, lock_expires_at: null });
    const opened = await tickets.open(ctx, { clientOpId: randomUUID() } as never);
    expect(await row(opened.ticket.id)).toMatchObject({ status: 'OPEN', member: null, lock_since: null, lock_expires_at: null });
  });

  it('yarış: kirayı yazmış ama tamamlanmamış açılış beklenir, kirası da bırakılır', async () => {
    const till = await newTill();
    const session = await waiterLogin(till);
    // Açılış, kirayı yazdıktan sonra olay günlüğünde durur; yeni satır başka işlemlere henüz görünmez.
    const busy = await openTx();
    let opened: request.Response;
    try {
      await busy.query('LOCK TABLE pos_ticket_events IN SHARE MODE');
      const opening = at(till, session).post('/pos/tickets').send({ clientOpId: randomUUID() }).then((r) => r);
      expect(await settled(opening, 700)).toBe(false);
      const ending = end(till, session).then((r) => r);
      await settled(ending, 700);
      await busy.query('COMMIT');
      opened = await opening;
      expect((await ending).body).toEqual({ ok: true, ended: true });
    } finally {
      await busy.end();
    }
    expect(opened.status).toBe(200);
    expect(await row(opened.body.ticket.id)).toMatchObject({ status: 'OPEN', member: null, terminal: null });
  });

  it('yarış: oturumu geçerli bulup kirayı yazmış işlem tamamlanana dek bitirme bekler, sonra o kirayı da bırakır', async () => {
    const till = await newTill();
    const session = await waiterLogin(till);
    const t = await S.ticket(at(till, session), [kebap], { save: false });
    await db.query('UPDATE pos_tickets SET lock_membership_id = NULL, lock_terminal_id = NULL, lock_expires_at = NULL WHERE id = $1', [t.id]);
    const writer = await openTx();
    try {
      await writer.query(
        `UPDATE pos_tickets SET lock_membership_id = $2, lock_terminal_id = $3, lock_expires_at = (now() AT TIME ZONE 'UTC') + interval '1 minute' WHERE id = $1`,
        [t.id, S.waiter.membershipId, till.id],
      );
      await writer.query('SELECT 1 FROM pos_access_grants WHERE digest = $1 FOR KEY SHARE SKIP LOCKED', [sha256(session)]);
      const ending = end(till, session).then((r) => r);
      expect(await settled(ending, 500)).toBe(false);
      await writer.query('COMMIT');
      expect((await ending).body).toEqual({ ok: true, ended: true });
    } finally {
      await writer.end();
    }
    expect(await row(t.id)).toMatchObject({ status: 'OPEN', member: null, terminal: null });
  });

  it('aynı anda verilmiş iki oturumdan birinin çıkışı öbürünün kirasına dokunmaz', async () => {
    const till = await newTill();
    const session = await waiterLogin(till);
    const t = await S.ticket(at(till, session), [kebap], { save: false });
    const claims = verifyStaffSession(session)!;
    const twin = signStaffSession({ ...claims, nonce: randomUUID() });
    await db.query(
      `INSERT INTO pos_access_grants (digest, account_id, terminal_id, membership_id, kind, expires_at) SELECT $1, account_id, terminal_id, membership_id, kind, expires_at FROM pos_access_grants WHERE digest = $2`,
      [sha256(twin), sha256(session)],
    );
    await at(till, twin).get('/pos/session').expect(200);
    await at(till, twin).post('/pos/terminal/logout').expect(200);
    await at(till, session).get('/pos/session').expect(200);
    expect(await row(t.id)).toMatchObject(heldBy(S.waiter.membershipId, till));
  });

  it('kilitlenme sırası: süresi dolmuş oturumun bitirilmesi sürerken yeni giriş beklemeden tamamlanır', async () => {
    const till = await newTill();
    const old = await waiterLogin(till);
    await db.query(`UPDATE pos_access_grants SET expires_at = (now() AT TIME ZONE 'UTC') - interval '1 minute' WHERE digest = $1`, [sha256(old)]);
    const stale = randomUUID();
    await db.query(
      `INSERT INTO pos_access_grants (digest, account_id, terminal_id, membership_id, kind, expires_at) VALUES ($1, $2, $3, $4, 'SESSION', (now() AT TIME ZONE 'UTC') - interval '1 minute')`,
      [stale, S.A.accountId, till.id, S.manager.membershipId],
    );
    const code = (await at(till).post('/pos/terminal/qr').expect(201)).body.token;
    await S.kit.api(S.waiter).post('/pos/terminal/qr/confirm').send({ token: code }).expect(200);
    // Bitirme işlemi önce oturum kaydını siler, sonra terminal satırına yazar.
    const ending = await openTx();
    try {
      await ending.query('DELETE FROM pos_access_grants WHERE digest = $1', [sha256(old)]);
      const login = at(till).post('/pos/terminal/qr/session').send({ token: code }).then((r) => r);
      const quick = await settled(login, 1_000);
      const write = await ending.query('UPDATE pos_terminals SET staff_sessions_valid_after = staff_sessions_valid_after WHERE id = $1', [till.id]).then(() => 'yazıldı', (e) => e.code);
      await ending.query('COMMIT');
      expect({ quick, write, login: (await login).status }).toEqual({ quick: true, write: 'yazıldı', login: 200 });
      // Beklenmeyen kayıtların temizliği sürer; geçerli oturum kalır.
      const left = (await db.query('SELECT digest, expires_at > (now() AT TIME ZONE \'UTC\') AS live FROM pos_access_grants WHERE terminal_id = $1', [till.id])).rows;
      expect(left).toEqual([{ digest: expect.any(String), live: true }]);
    } finally {
      await ending.end();
    }
  });

  it('meşgul adisyon: bırakma sınırlı bekler, yeni PIN girişi zaman aşımına düşmez, isteğin tekrarı bırakır', async () => {
    const till = await newTill();
    const session = await waiterLogin(till);
    const t = await S.ticket(at(till, session), [kebap], { save: false });
    const busy = await openTx();
    try {
      await busy.query('SELECT id FROM pos_tickets WHERE id = $1 FOR UPDATE', [t.id]);
      const ending = end(till, session).then((r) => r);
      expect(await settled(ending, 300)).toBe(false);
      // Adisyon hâlâ meşgulken: oturum bitmiştir, başka personel girer.
      await S.kit.login(till.deviceToken, S.manager.membershipId, '8642');
      // Veritabanı meşgul: istemci aynı isteği yineler.
      expect((await ending).status).toBe(503);
      await at(till, session).get('/pos/session').expect(401);
      await busy.query('COMMIT');
    } finally {
      await busy.end();
    }
    expect(await row(t.id)).toMatchObject(heldBy(S.waiter.membershipId, till));
    expect((await end(till, session).expect(200)).body).toEqual({ ok: true, ended: false });
    expect(await row(t.id)).toMatchObject({ member: null, terminal: null });
  });

  it('kilitlenme sırası: gün sonu kasa kilidini tutarken bekleyen komut ve açılış, oturum kaydının silinmesini engellemez', async () => {
    const till = await newTill();
    const session = await waiterLogin(till);
    const T = at(till, session);
    const t = await S.ticket(T, [kebap], { save: false });
    const dayEnd = await openTx();
    let done: request.Response[];
    try {
      // Gün sonu: önce şubenin kasa kilidi, en sonda oturum kayıtları (drawer.service.ts `close`).
      await dayEnd.query(`SELECT pg_advisory_xact_lock(hashtextextended('pos-kasa:' || $1, 0))`, [S.A.branchId]);
      const waiting = Promise.all([
        T.post(`/pos/tickets/${t.id}/commands`).send({ type: 'SET_INFO', clientOpId: randomUUID(), version: t.version, guestCount: 2 }),
        T.post('/pos/tickets').send({ clientOpId: randomUUID() }),
      ]);
      expect(await settled(waiting, 1_000)).toBe(false);
      await dayEnd.query(`SET LOCAL lock_timeout = '500ms'`);
      const removed = await dayEnd.query(`DELETE FROM pos_access_grants WHERE terminal_id = $1 AND kind = 'SESSION'`, [till.id]).then((r) => r.rowCount, (e) => e.code);
      expect(removed).toBe(1);
      await dayEnd.query('COMMIT');
      done = await waiting;
    } finally {
      await dayEnd.end();
    }
    expect(done.map((r) => r.status)).toEqual([200, 200]);
    // Oturum bitti: komut önceki kirayı uzatmaz, yeni adisyon kirasız açılır.
    expect((await row(t.id)).lock_expires_at).toEqual(new Date(t.lock.expiresAt));
    expect(await row(done[1].body.ticket.id)).toMatchObject({ status: 'OPEN', member: null });
  });
});
