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
});
