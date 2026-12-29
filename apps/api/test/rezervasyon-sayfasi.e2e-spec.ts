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

  it('bozuk ya da başka şubeye çevrilmiş bağlantı açılmaz', async () => {
    const [a, , sig] = token.split('.');
    for (const bad of ['x', token + 'x', [a, randomUUID(), sig].join('.')]) await web().get('/public/rezervasyon/' + bad).expect(403);
  });

  it('misafir sayfası yalnız gereken bilgiyi verir', async () => {
    const page = (await web().get('/public/rezervasyon/' + token).expect(200)).body;
    expect(page).toMatchObject({ businessName: 'Sayfalı Lokanta', maxParty: 6, today: later(0), lastDay: later(30), note: null });
    expect(Object.keys(page).sort()).toEqual(['address', 'branchName', 'businessName', 'closedDays', 'lastDay', 'maxParty', 'note', 'phone', 'timezone', 'today']);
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
    expect(r).toEqual({ ref: expect.any(String), status: 'PENDING', day: DAY, time: '19:00', partySize: 2, businessName: 'Sayfalı Lokanta', branchName: expect.any(String), phone: '0212 555 00 00', canCancel: true });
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
    const day = later(6);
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

  it('modül şubede kapalıysa sayfa da kapanır', async () => {
    await db.query(`INSERT INTO branch_module_policies (account_id, branch_id, revision, blocked) VALUES ($1, $2, 1, '{RESERVATION}') ON CONFLICT (account_id, branch_id) DO UPDATE SET blocked = '{RESERVATION}'`, [A.accountId, A.branchId]);
    await web().get('/public/rezervasyon/' + token).expect(403);
  });
});
