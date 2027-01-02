/**
 * Misafirin internetten rezervasyon istemesi (docs/sozlesme/rezervasyon.md bölüm 8). Gerçek PostgreSQL ile:
 * boş saatler, istek, onay, misafirin iptali, başka hesaba ve misafire ait bilginin sızmaması, sınırlar.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import request from 'supertest';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(180_000);

const later = (days: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date(Date.now() + days * 86_400_000));

describe('internetten rezervasyon', () => {
  let app: INestApplication;
  let A: SignedUp;
  let db: Client;
  let manager: Person;
  let lead: Person;
  let token: string;
  let settings: any;
  const T: Record<string, string> = {};
  const { api, invite } = posKit(() => app, () => A);
  const web = () => request(app.getHttpServer());
  const panel = () => '/pos/reservations/' + A.branchId;
  const DAY = later(5);

  const save = async (extra: object = {}, status = 200, who: any = manager) => {
    const r = (await api(who, A).put(panel() + '/page').send({ enabled: true, stepMinutes: 60, noticeMinutes: 60, daysAhead: 30, maxParty: 6, durationMinutes: 120, lastMinutes: 60, phone: '0212 555 00 00', note: null, ...extra, version: settings.version }).expect(status)).body;
    if (status === 200) settings = r;
    return r;
  };
  const slots = async (day = DAY, partySize = 2, status = 200) => (await web().get(`/public/rezervasyon/${token}/slots`).query({ day, partySize }).expect(status)).body;
  const ask = async (extra: object = {}, status = 201) => (await web().post('/public/rezervasyon/' + token).send({ clientRequestId: randomUUID(), day: DAY, time: '19:00', partySize: 2, name: 'Ece Misafir', phone: '0532 700 00 01', ...extra }).expect(status)).body;
  const list = async () => (await api(manager, A).get(panel()).query({ day: DAY }).expect(200)).body;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Sayfalı Lokanta');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    await api(A).put('/modules/RESERVATION').send({ enabled: true }).expect(200);
    manager = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Mine Müdür');
    lead = await invite('Vardiya Sorumlusu', [{ branchId: A.branchId }], 'Selin Sorumlu');
    const area = (await api(A).post('/pos/areas').send({ branchId: A.branchId, name: 'Salon' }).expect(201)).body;
    const tables = ['M1', 'M2'].map((name, i) => ({ name, shape: 'RECT', x: i, y: 0, w: 1, h: 1, rotation: 0, seats: 4 }));
    for (const t of (await api(A).put(`/pos/areas/${area.id}/layout`).send({ layoutVersion: 1, tables, fixtures: [] }).expect(200)).body.tables) T[t.name] = t.id;
    await api(A).put(`/branches/${A.branchId}/working-hours`).send({ days: Array.from({ length: 7 }, (_, weekday) => ({ weekday, closed: false, openMinute: 1080, closeMinute: 1380 })) }).expect(200);
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('bekleme listesindeki misafir sırasını ve masasının hazır olduğunu kendi sayfasında görür; internet sayfası kapalıyken de açılır', async () => {
    const add = async (name: string) => (await api(manager, A).post(panel()).send({ clientRequestId: randomUUID(), name, partySize: 2, status: 'WAITING' }).expect(201)).body;
    const at = async (r: { guestUrl: string }) => (await web().get('/public/rezervasyon/istek/' + r.guestUrl.split('/').pop()).expect(200)).body;
    const act = async (r: { id: string }, what: string, body: object = {}) => {
      const { version } = (await api(manager, A).get(`${panel()}/${r.id}`).expect(200)).body;
      return (await api(manager, A).post(`${panel()}/${r.id}/${what}`).send({ clientRequestId: randomUUID(), version, ...body }).expect(200)).body;
    };
    const [a, b, c] = [await add('Bir'), await add('İki'), await add('Üç')];
    expect(a).toMatchObject({ queued: true, guestUrl: expect.stringContaining('/rezervasyon/istek/') });
    expect(await at(a)).toMatchObject({ status: 'PENDING', queue: { ahead: 0 }, canCancel: true, canChange: false });
    expect(await at(c)).toMatchObject({ queue: { ahead: 2 } });
    expect(JSON.stringify(await at(c))).not.toMatch(/Bir|İki/);
    // Dünden kalan kayıt sırada sayılmaz; kendi sayfası kapandığını yazar.
    await db.query(`UPDATE pos_reservations SET created_at = created_at - interval '1 day', starts_at = starts_at - interval '1 day', ends_at = ends_at - interval '1 day' WHERE id = $1`, [a.id]);
    expect(await at(c)).toMatchObject({ queue: { ahead: 1 } });
    expect(await at(a)).toMatchObject({ status: 'CLOSED', canCancel: false });
    expect(await at(a)).not.toHaveProperty('queue');
    // Vazgeçen misafir sıradan çıkar, arkasındaki ilerler.
    expect((await web().post(`/public/rezervasyon/istek/${b.guestUrl.split('/').pop()}/cancel`).send({}).expect(200)).body).toMatchObject({ status: 'CANCELLED', canCancel: false });
    expect(await at(c)).toMatchObject({ queue: { ahead: 0 } });
    // Masa verilince sayfa masasını yazar; başka güne çevrilen kayıt sıradan bir rezervasyondur.
    expect(await act(c, 'confirm', { tableIds: [T.M1] })).toMatchObject({ status: 'CONFIRMED', queued: true });
    expect(await at(c)).toMatchObject({ status: 'CONFIRMED', tableReady: { name: 'M1' }, canCancel: true });
    await act(c, 'cancel');
    const e = await add('Beş');
    // Salon dolu: masasız onaylanan misafir hâlâ bekler; masa verilince sayfa kendisi değişir.
    await act(e, 'confirm');
    expect(await at(e)).toMatchObject({ status: 'CONFIRMED', tablePending: true, canCancel: true });
    expect(await at(e)).not.toHaveProperty('tableReady');
    // Verilen masada başka adisyon açıkken "hazır" denmez.
    const { version } = (await api(manager, A).get(`${panel()}/${e.id}`).expect(200)).body;
    await api(manager, A).put(`${panel()}/${e.id}`).send({ clientRequestId: randomUUID(), version, tableIds: [T.M1] }).expect(200);
    expect(await at(e)).toMatchObject({ tableReady: { name: 'M1' } });
    const ticket = randomUUID();
    await db.query(`INSERT INTO pos_tickets (id, account_id, business_id, branch_id, table_id, number, status, opened_by_name, updated_at) VALUES ($1, $2, $3, $4, $5, 9001, 'OPEN', 'Kasa', now())`, [ticket, A.accountId, A.businessId, A.branchId, T.M1]);
    expect(await at(e)).toMatchObject({ tablePending: true });
    expect(await at(e)).not.toHaveProperty('tableReady');
    await db.query("UPDATE pos_tickets SET status = 'CANCELLED', closed_at = now() WHERE id = $1", [ticket]);
    expect(await at(e)).toMatchObject({ tableReady: { name: 'M1' } });
    await act(e, 'cancel');
    // Güncellemeden önce sıraya yazılan kayıt işaretsizdir; masası verilince sayfası kapanmaz.
    const old = await add('Eski');
    await db.query('UPDATE pos_reservations SET queued = false WHERE id = $1', [old.id]);
    await act(old, 'confirm', { tableIds: [T.M1] });
    expect(await at(old)).toMatchObject({ tableReady: { name: 'M1' } });
    await act(old, 'cancel');
    // Gece yarısını geçen şubede birkaç saat önce sıraya giren hâlâ sıradadır (gece koşan testte gün değişmiştir).
    const night = await add('Gece');
    await db.query(`UPDATE pos_reservations SET created_at = now() - interval '5 hours', starts_at = now() - interval '5 hours' WHERE id = $1`, [night.id]);
    expect(await at(night)).toMatchObject({ queue: { ahead: 0 } });
    await act(night, 'cancel');
    const d = await add('Dört');
    await act(d, 'confirm', { day: DAY, time: '19:00' });
    expect(await at(d)).toMatchObject({ status: 'CONFIRMED', day: DAY });
    expect(await at(d)).not.toHaveProperty('tableReady');
    await act(d, 'cancel');
  });

  it('sayfa kapalı gelir; yalnız satış ekranını yöneten açar', async () => {
    settings = (await api(lead, A).get(panel() + '/page').expect(200)).body;
    expect(settings).toMatchObject({ enabled: false, version: 0, stepMinutes: 30, noticeMinutes: 60, daysAhead: 30, maxParty: 8, durationMinutes: 120, lastMinutes: 60, tables: 2, canEdit: false });
    token = settings.url.split('/').pop();
    await web().get('/public/rezervasyon/' + token).expect(403);
    await slots(DAY, 2, 403);
    await ask({}, 403);
    await save({}, 403, lead);
    expect(await save()).toMatchObject({ enabled: true, version: 1, canEdit: true });
    settings.version = 0;
    await save({}, 409);
    settings.version = 1;
  });

  it('kapıdaki misafir karekodla sıraya kendisi girer: kapalı gelir, aynı telefon bir kez, eski ekran ayarı bozmaz', async () => {
    const at = (path = '') => web().get('/public/rezervasyon/sira/' + token + path);
    const join = (body: object = {}) => web().post('/public/rezervasyon/sira/' + token).send({ clientRequestId: randomUUID(), name: 'Kapıdaki', phone: '0532 700 09 01', partySize: 2, ...body });
    expect((await at().expect(403)).body.code).toBe('RESERVATION_QUEUE_CLOSED');
    await join().expect(403);
    const saved = await save({ queue: true, enabled: false });
    expect(saved).toMatchObject({ queue: true, enabled: false, queueUrl: expect.stringMatching(/\/rezervasyon\/sira\//), queueQr: expect.stringMatching(/^data:image\/png/) });
    // Gün seçilen sayfa kapalı olsa da sıra açıktır.
    await web().get('/public/rezervasyon/' + token).expect(403);
    expect((await at().expect(200)).body).toMatchObject({ waiting: 0, maxParty: 6 });
    const key = randomUUID();
    const a = (await join({ clientRequestId: key }).expect(201)).body;
    expect(a).toMatchObject({ status: 'PENDING', queue: { ahead: 0 }, canCancel: true });
    expect((await join({ clientRequestId: key }).expect(201)).body.ref).toBe(a.ref);
    const twice = (await join().expect(409)).body;
    expect(twice.code).toBe('RESERVATION_ALREADY_WAITING');
    expect(JSON.stringify(twice)).not.toContain(a.ref);
    // Masası verilmiş ama henüz oturmamış misafir de ikinci kez sıraya giremez.
    const held = (await api(manager, A).get(panel()).expect(200)).body.items.find((x: any) => x.name === 'Kapıdaki' && x.status === 'WAITING');
    await db.query("UPDATE pos_reservations SET status = 'CONFIRMED' WHERE id = $1", [held.id]);
    expect((await join().expect(409)).body.code).toBe('RESERVATION_ALREADY_WAITING');
    await db.query("UPDATE pos_reservations SET status = 'WAITING' WHERE id = $1", [held.id]);
    expect((await join({ phone: '0532 700 09 02', partySize: 7 }).expect(400)).body.code).toBe('RESERVATION_PARTY_TOO_BIG');
    const [b, c] = await Promise.all(['0532 700 09 03', '0532 700 09 04'].map((phone) => join({ phone }).expect(201).then((r) => r.body)));
    expect([b.queue.ahead, c.queue.ahead].sort()).toEqual([1, 2]);
    expect((await at().expect(200)).body.waiting).toBe(3);
    const listed = (await api(manager, A).get(panel()).expect(200)).body.items.filter((x: any) => x.status === 'WAITING');
    expect(listed).toEqual(expect.arrayContaining([expect.objectContaining({ online: true, queued: true, name: 'Kapıdaki' })]));
    for (const r of [a, b, c]) await web().post(`/public/rezervasyon/istek/${r.ref}/cancel`).send({}).expect(200);
    // Alanı bilmeyen eski ekran kaydedince ayar kalır.
    expect(await save()).toMatchObject({ enabled: true, queue: true });
    expect(await save({ queue: false })).toMatchObject({ queue: false });
    await at().expect(403);
  });

  it('bozuk ya da başka şubeye çevrilmiş bağlantı açılmaz', async () => {
    const [a, , sig] = token.split('.');
    for (const bad of ['x', token + 'x', [a, randomUUID(), sig].join('.')]) await web().get('/public/rezervasyon/' + bad).expect(403);
  });

  it('misafir sayfası yalnız gereken bilgiyi verir', async () => {
    const page = (await web().get('/public/rezervasyon/' + token).expect(200)).body;
    expect(page).toMatchObject({ businessName: 'Sayfalı Lokanta', maxParty: 6, today: later(0), lastDay: later(30), note: null });
    expect(Object.keys(page).sort()).toEqual(['acceptsEmail', 'address', 'branchName', 'businessName', 'closedDays', 'lastDay', 'maxParty', 'note', 'phone', 'timezone', 'today']);
  });

  it('boş saatler çalışma saatinden ve masalardan gelir', async () => {
    expect(await slots()).toEqual({ day: DAY, times: ['18:00', '19:00', '20:00', '21:00', '22:00'] });
    // Altı kişiye iki masa birlikte gerekir.
    const r = (await api(manager, A).post(panel()).send({ clientRequestId: randomUUID(), name: 'Telefonla', partySize: 2, day: DAY, time: '19:00', tableIds: [T.M1] }).expect(201)).body;
    expect((await slots(DAY, 6)).times).toEqual(['21:00', '22:00']);
    expect((await slots(DAY, 2)).times).toHaveLength(5);
    await api(manager, A).post(`${panel()}/${r.id}/cancel`).send({ clientRequestId: randomUUID(), version: r.version }).expect(200);
  });

  it('kapalı gün, geçmiş gün, çok ileri gün ve büyük grup', async () => {
    const off = later(7);
    await db.query(`INSERT INTO branch_special_days (id, account_id, branch_id, date, open, updated_at) VALUES (gen_random_uuid(), $1, $2, $3::date, false, now())`, [A.accountId, A.branchId, off]);
    expect((await slots(off)).times).toEqual([]);
    expect((await web().get('/public/rezervasyon/' + token).expect(200)).body.closedDays).toContain(off);
    expect((await ask({ day: off }, 409)).code).toBe('RESERVATION_SLOT_TAKEN');
    expect((await slots(later(-1))).times).toEqual([]);
    expect((await slots(later(31))).times).toEqual([]);
    expect((await slots(DAY, 7, 400)).code).toBe('RESERVATION_PARTY_TOO_BIG');
    await ask({ partySize: 7 }, 400);
    await ask({ time: '19:30' }, 409);
    await ask({ phone: '123' }, 400);
    await ask({ name: ' ' }, 400);
  });

  it('istek onay bekler, masa tutmaz; aynı istek iki kayıt açmaz; yanıt misafir kartını göstermez', async () => {
    const clientRequestId = randomUUID();
    const r = await ask({ clientRequestId, note: 'Pencere kenarı' });
    expect(r).toEqual({ ref: expect.any(String), status: 'PENDING', day: DAY, time: '19:00', partySize: 2, businessName: 'Sayfalı Lokanta', branchName: expect.any(String), phone: '0212 555 00 00', canCancel: true, emailUpdates: false, canReview: false, review: null, canChange: true, page: token });
    expect((await ask({ clientRequestId })).status).toBe('PENDING');
    const { requests } = await list();
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ status: 'PENDING', online: true, name: 'Ece Misafir', note: 'Pencere kenarı', guest: { phone: '905327000001' } });
    expect((await slots()).times).toContain('19:00');

    await api(manager, A).post(`${panel()}/${requests[0].id}/confirm`).send({ clientRequestId: randomUUID(), version: 1, tableIds: [T.M1] }).expect(200);
    expect((await web().get('/public/rezervasyon/istek/' + r.ref).expect(200)).body).toMatchObject({ status: 'CONFIRMED', canCancel: true });
  });

  it('yöneticiye bildirim gider', async () => {
    const { rows } = await db.query(`SELECT membership_id, body, link FROM notifications WHERE account_id = $1 AND kind = 'RESERVATION_REQUEST'`, [A.accountId]);
    expect(rows.map((x) => x.membership_id)).toEqual(expect.arrayContaining([manager.membershipId, lead.membershipId]));
    expect(rows[0].link).toContain('/panel/satis-ekrani/rezervasyonlar');
    expect(rows[0].body).not.toContain('532');
  });

  it('misafir kendi isteğini iptal eder; ikinci kez iptal aynı sonucu verir', async () => {
    const r = await ask({ time: '21:00', phone: '0532 700 00 02' });
    const done = (await web().post(`/public/rezervasyon/istek/${r.ref}/cancel`).expect(200)).body;
    expect(done).toMatchObject({ status: 'CANCELLED', canCancel: false });
    expect((await web().post(`/public/rezervasyon/istek/${r.ref}/cancel`).expect(200)).body.status).toBe('CANCELLED');
    await web().get('/public/rezervasyon/istek/' + r.ref.slice(0, -1) + (r.ref.endsWith('A') ? 'B' : 'A')).expect(403);
  });

  it('misafir gününü, saatini ve kişi sayısını değiştirir: yeni saat yeniden onay bekler, eski masa boşalır', async () => {
    const day = later(9), other = later(10);
    const at = async (d: string) => (await api(manager, A).get(panel()).query({ day: d }).expect(200)).body;
    const row = async (d: string) => { const b = await at(d); return [...b.requests, ...b.items].find((x: any) => x.guest?.phone === '905327000009'); };
    const change = async (ref: string, body: object, status = 200) => (await web().post(`/public/rezervasyon/istek/${ref}/change`).send({ day, time: '20:00', partySize: 6, ...body }).expect(status)).body;
    const free = async (ref: string, d = day, partySize = 6, status = 200) => (await web().get(`/public/rezervasyon/istek/${ref}/slots`).query({ day: d, partySize }).expect(status)).body;
    const r = await ask({ day, time: '20:00', partySize: 6, phone: '0532 700 00 09' });
    const confirm = async (d: string) => { const x = await row(d); await api(manager, A).post(`${panel()}/${x.id}/confirm`).send({ clientRequestId: randomUUID(), version: x.version, tableIds: [T.M1, T.M2] }).expect(200); };
    await confirm(day);
    // Kendi masası kendisine boş, başkasına doludur.
    expect((await slots(day, 6)).times).not.toContain('21:00');
    expect((await free(r.ref)).times).toEqual(expect.arrayContaining(['20:00', '21:00']));

    // Aynısı yeniden gelirse ve aynı saatte kişi azalırsa onay durur.
    const before = await row(day);
    expect(await change(r.ref, {})).toMatchObject({ status: 'CONFIRMED' });
    expect((await row(day)).version).toBe(before.version);
    expect(await change(r.ref, { partySize: 5 })).toMatchObject({ status: 'CONFIRMED', partySize: 5 });
    expect((await row(day)).tables).toHaveLength(2);

    expect(await change(r.ref, { day: other, time: '19:00', partySize: 5 })).toMatchObject({ status: 'PENDING', day: other, time: '19:00', partySize: 5, canChange: true });
    expect(await row(other)).toMatchObject({ status: 'PENDING', tables: [], durationMinutes: 120 });
    expect((await slots(day, 6)).times).toContain('20:00');
    const { rows } = await db.query(`SELECT DISTINCT title, body FROM notifications WHERE account_id = $1 AND kind = 'RESERVATION_GUEST_CHANGED' ORDER BY body`, [A.accountId]);
    expect(rows).toHaveLength(2);
    expect(rows.every((x) => /değiştirdi/.test(x.title) && !x.body.includes('532'))).toBe(true);

    // Boş olmayan saat, kalabalık ve bozuk değer kaydı değiştirmez.
    expect((await change(r.ref, { day: other, time: '19:30' }, 409)).code).toBe('RESERVATION_SLOT_TAKEN');
    expect((await change(r.ref, { partySize: 7 }, 400)).code).toBe('RESERVATION_PARTY_TOO_BIG');
    await change(r.ref, { time: '25:00' }, 400);
    expect(await row(other)).toMatchObject({ time: '19:00', partySize: 5 });

    // Sayfa kapalıysa ya da kayıt kapandıysa değişmez; durum yine görünür.
    await save({ enabled: false });
    expect((await web().get('/public/rezervasyon/istek/' + r.ref).expect(200)).body).toMatchObject({ canChange: false, canCancel: true });
    expect((await change(r.ref, { day: other }, 409)).code).toBe('RESERVATION_STATE');
    await save();
    await web().post(`/public/rezervasyon/istek/${r.ref}/cancel`).expect(200);
    await change(r.ref, { day: other }, 409);
    await free(r.ref, other, 5, 409);
  });

  it('kasanın aldığı kayıt misafir bağlantısıyla açılmaz; gelmedi işareti misafire söylenmez', async () => {
    const r = await ask({ time: '22:00', phone: '0532 700 00 03' });
    await db.query(`UPDATE pos_reservations SET status = 'NO_SHOW', starts_at = starts_at - interval '9 days', ends_at = ends_at - interval '9 days' WHERE status = 'PENDING' AND account_id = $1 AND starts_at::time = '19:00'`, [A.accountId]);
    expect((await web().get('/public/rezervasyon/istek/' + r.ref).expect(200)).body).toMatchObject({ status: 'CLOSED', canCancel: false });
  });

  it('engelli misafir fark görmez, izinli personel görür', async () => {
    const r = await ask({ phone: '0532 700 00 04' });
    const mine = (await list()).requests.find((x: any) => x.guest?.phone === '905327000004');
    await api(manager, A).put(`${panel()}/guests/${mine.guest.id}`).send({ block: 'Hesap ödemeden gitti' }).expect(200);
    const again = await ask({ time: '20:00', phone: '0532 700 00 04' });
    expect(Object.keys(again)).toEqual(Object.keys(r));
    expect((await list()).requests.filter((x: any) => x.guest?.blocked)).toHaveLength(2);
  });

  it('aynı telefon en çok üç istek bekletir', async () => {
    const phone = '0532 700 00 05';
    for (const time of ['18:00', '19:00', '20:00']) await ask({ time, phone });
    expect((await ask({ time: '21:00', phone }, 409)).code).toBe('RESERVATION_TOO_MANY');
  });

  it('saat dolunca istek alınmaz; sayfa kapanınca eski bağlantı istek almaz ama misafir isteğini görür', async () => {
    const day = later(13);
    const r = await ask({ day, phone: '0532 700 00 06' });
    for (const t of ['M1', 'M2']) await api(manager, A).post(panel()).send({ clientRequestId: randomUUID(), name: t, partySize: 2, day, time: '19:00', tableIds: [T[t]] }).expect(201);
    expect((await ask({ day, phone: '0532 700 00 07' }, 409)).code).toBe('RESERVATION_SLOT_TAKEN');
    await save({ enabled: false });
    await ask({ phone: '0532 700 00 08' }, 403);
    expect((await web().get('/public/rezervasyon/istek/' + r.ref).expect(200)).body.status).toBe('PENDING');
    await save();
  });

  it('masası seçilmeden onaylanan rezervasyon da yer tutar: son masa gidince saat önerilmez', async () => {
    const day = later(8);
    const book = (extra: object) => api(manager, A).post(panel()).send({ clientRequestId: randomUUID(), name: 'Masasız', partySize: 2, day, time: '19:00', ...extra }).expect(201);
    await book({});
    expect((await slots(day)).times).toContain('19:00');
    await book({ tableIds: [T.M1] });
    const { times } = await slots(day);
    expect(times).not.toContain('19:00');
    expect(times).toContain('21:00');
    expect((await ask({ day, phone: '0532 700 00 11' }, 409)).code).toBe('RESERVATION_SLOT_TAKEN');
  });

  describe('ziyaret sonrası yorum', () => {
    const visited = async (phone: string, seatedDaysAgo = 0) => {
      const r = await ask({ phone, day: later(9) });
      const id = r.ref.split('.')[1];
      await db.query(`UPDATE pos_reservations SET status = 'SEATED', seated_at = now() - make_interval(days => $2), starts_at = now() - make_interval(days => $2), ends_at = now() - make_interval(days => $2) + interval '2 hours' WHERE id = $1`, [id, seatedDaysAgo]);
      return { ref: r.ref as string, id };
    };
    const at = (ref: string) => web().get('/public/rezervasyon/istek/' + ref).expect(200).then((x) => x.body);
    const review = async (ref: string, body: object, status = 200) => (await web().post(`/public/rezervasyon/istek/${ref}/review`).send(body).expect(status)).body;
    const row = async (id: string) => (await api(manager, A).get(`${panel()}/${id}`).expect(200)).body;

    it('gelen misafir bir kez puan ve yorum bırakır, işletme rezervasyonda görür', async () => {
      const waiting = await ask({ phone: '0532 700 01 00', day: later(9), time: '21:00' });
      expect(waiting).toMatchObject({ canReview: false, review: null });
      // Personel misafire kendi bağlantısını gönderebilir: durumunu görür, iptal eder.
      const own = decodeURIComponent((await row(waiting.ref.split('.')[1])).guestUrl.split('/').pop());
      expect(await at(own)).toMatchObject({ ref: waiting.ref, status: 'PENDING' });
      expect((await review(waiting.ref, { stars: 5 }, 409)).code).toBe('RESERVATION_REVIEW_CLOSED');

      const { ref, id } = await visited('0532 700 01 01');
      expect(await at(ref)).toMatchObject({ status: 'SEATED', canReview: true, review: null });
      for (const bad of [{}, { stars: 0 }, { stars: 6 }, { stars: 4, comment: 'a'.repeat(501) }]) await review(ref, bad, 400);
      expect(await review(ref, { stars: 2, comment: '  Servis yavaştı  ' })).toMatchObject({ canReview: false, review: { stars: 2, comment: 'Servis yavaştı' } });
      // Yanıtı kaybolan istek yeniden gelir: aynı sonuç. Başka puan ilkini değiştirmez.
      expect((await review(ref, { stars: 2, comment: 'Servis yavaştı' })).review.stars).toBe(2);
      expect((await review(ref, { stars: 5 }, 409)).code).toBe('RESERVATION_REVIEWED');
      expect(await row(id)).toMatchObject({ review: { stars: 2, comment: 'Servis yavaştı', at: expect.any(String) }, reviewUrl: null });

      const { rows } = await db.query(`SELECT body FROM notifications WHERE account_id = $1 AND kind = 'RESERVATION_REVIEW'`, [A.accountId]);
      expect(rows.length).toBeGreaterThan(0);
      expect(rows[0].body).toContain('2');
      expect(rows[0].body).not.toContain('532');
    });

    it('telefonla alınan rezervasyonun sayfası da açılır: misafir saatini değiştirir, iptal eder, ziyaretten sonra yorum yazar', async () => {
      const r = (await api(manager, A).post(panel()).send({ clientRequestId: randomUUID(), name: 'Telefonla', phone: '0532 700 01 02', partySize: 2, day: later(9), time: '20:00' }).expect(201)).body;
      expect(r).toMatchObject({ online: false, review: null, reviewUrl: null, guestUrl: expect.stringContaining('/rezervasyon/istek/') });
      const own = decodeURIComponent(r.guestUrl.split('/').pop());
      expect(await at(own)).toMatchObject({ status: 'CONFIRMED', canChange: true, canCancel: true, canReview: false });
      // Değişen saat yeniden onay bekler; misafirin sayfası ve personelin listesi aynı şeyi söyler.
      const free = (await web().get(`/public/rezervasyon/istek/${own}/slots`).query({ day: later(9), partySize: 2 }).expect(200)).body.times.filter((x: string) => x !== '20:00');
      expect((await web().post(`/public/rezervasyon/istek/${own}/change`).send({ day: later(9), time: free[0], partySize: 2 }).expect(200)).body).toMatchObject({ status: 'PENDING', time: free[0] });
      expect(await row(r.id)).toMatchObject({ status: 'PENDING', time: free[0] });
      await db.query(`UPDATE pos_reservations SET status = 'SEATED', seated_at = now() WHERE id = $1`, [r.id]);
      const ref = decodeURIComponent((await row(r.id)).reviewUrl.split('/').pop());
      expect(await at(ref)).toMatchObject({ canReview: true, canCancel: false });
      expect((await review(ref, { stars: 5 })).review).toEqual({ stars: 5, comment: null });
      const other = (await api(manager, A).post(panel()).send({ clientRequestId: randomUUID(), name: 'Gelmemiş', partySize: 2, day: later(9), time: '22:00' }).expect(201)).body;
      const link = decodeURIComponent(other.guestUrl.split('/').pop());
      expect((await web().post(`/public/rezervasyon/istek/${link}/cancel`).send({}).expect(200)).body).toMatchObject({ status: 'CANCELLED', canCancel: false });
      await web().get('/public/rezervasyon/istek/' + link.slice(0, -2) + 'xx').expect(403);
    });

    it('misafir kişi sayısını artırınca uzun rezervasyon kısalmaz; aralığa uymayan kendi saati listede kalır', async () => {
      const day = later(15);
      const r = (await api(manager, A).post(panel()).send({ clientRequestId: randomUUID(), name: 'Uzun Masa', phone: '0532 700 00 77', partySize: 3, day, time: '18:15', durationMinutes: 180, tableIds: [T.M1] }).expect(201)).body;
      const ref = decodeURIComponent(r.guestUrl.split('/').pop());
      const slotsOf = async (partySize: number) => (await web().get(`/public/rezervasyon/istek/${ref}/slots`).query({ day, partySize }).expect(200)).body.times as string[];
      const all = await slotsOf(2);
      expect(all).toContain('18:15');
      expect(all).toEqual([...all].sort());
      // 21.00'de bütün masalar doluysa üç saatlik rezervasyon 18.15'te kalabalıklaşamaz; iki saatlik sığardı.
      const late = (await api(manager, A).post(panel()).send({ clientRequestId: randomUUID(), name: 'Geç Grup', phone: '0532 700 00 78', partySize: 6, day, time: '21:00', durationMinutes: 60, tableIds: [T.M2] }).expect(201)).body;
      expect(await slotsOf(6)).not.toContain('18:15');
      await api(manager, A).post(`${panel()}/${late.id}/cancel`).send({ clientRequestId: randomUUID(), version: late.version }).expect(200);
      expect(await slotsOf(6)).toContain('18:15');
      const changed = (await web().post(`/public/rezervasyon/istek/${ref}/change`).send({ day, time: '18:15', partySize: 6 }).expect(200)).body;
      expect(changed).toMatchObject({ status: 'PENDING', time: '18:15', partySize: 6 });
      expect(await row(r.id)).toMatchObject({ durationMinutes: 180 });
    });

    it('otuz günden eski ziyarete yorum yazılmaz; misafir silinince yorumu da silinir, puanı sayı olarak kalır', async () => {
      const old = await visited('0532 700 01 03', 31);
      expect((await at(old.ref)).canReview).toBe(false);
      await review(old.ref, { stars: 4 }, 409);
      expect((await row(old.id)).reviewUrl).toBeNull();

      const { ref, id } = await visited('0532 700 01 04');
      await review(ref, { stars: 3, comment: 'Ben Ece, masa 4' });
      const guest = (await row(id)).guest.id;
      await api(A).delete(`${panel()}/guests/${guest}`).expect(200);
      expect((await row(id)).review).toMatchObject({ stars: 3, comment: null });
    });
  });

  it('modül şubede kapalıysa sayfa da kapanır', async () => {
    await db.query(`INSERT INTO branch_module_policies (account_id, branch_id, revision, blocked) VALUES ($1, $2, 1, '{RESERVATION}') ON CONFLICT (account_id, branch_id) DO UPDATE SET blocked = '{RESERVATION}'`, [A.accountId, A.branchId]);
    await web().get('/public/rezervasyon/' + token).expect(403);
  });
});
