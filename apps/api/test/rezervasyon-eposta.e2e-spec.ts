/**
 * Rezervasyon haberleri misafirin e-postasına kendiliğinden gider (docs/sozlesme/rezervasyon.md bölüm 8): onay, ret,
 * iptal, saat değişikliği ve bir gün önce hatırlatma. Gerçek PostgreSQL ile.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import request from 'supertest';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(180_000);

const HOUR = 3_600_000;
const later = (days: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date(Date.now() + days * 24 * HOUR));
const human = (day: string, locale = 'tr-TR') => new Intl.DateTimeFormat(locale, { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(day + 'T12:00:00Z'));

describe('rezervasyon e-postaları', () => {
  let app: INestApplication;
  let A: SignedUp;
  let db: Client;
  let manager: Person;
  let token: string;
  let mails: { run(now: Date): Promise<number> };
  let sender: { driver: string; sent: { to: string; subject: string; text: string; html?: string; attachments?: { filename: string; content: Buffer }[] }[]; fail: boolean; send(m: any): Promise<void> };
  let phone = 10;
  const { api, invite } = posKit(() => app, () => A);
  const web = () => request(app.getHttpServer());
  const panel = () => '/pos/reservations/' + A.branchId;
  const DAY = later(5);

  const ask = async (extra: object = {}, status = 201, lang = 'tr') =>
    (await web().post('/public/rezervasyon/' + token).set('Accept-Language', lang).send({ clientRequestId: randomUUID(), day: DAY, time: '19:00', partySize: 2, name: 'Ece Misafir', phone: `0532 700 00 ${phone++}`, email: 'ece@ornek.test', ...extra }).expect(status)).body;
  const idOf = (r: { ref: string }) => r.ref.split('.')[1];
  const act = async (r: { ref: string }, what: string, body: object = {}, method: 'post' | 'put' = 'post') => {
    const { rows } = await db.query('SELECT version FROM pos_reservations WHERE id = $1', [idOf(r)]);
    return (await api(manager, A)[method](`${panel()}/${idOf(r)}${what}`).send({ clientRequestId: randomUUID(), version: rows[0].version, ...body }).expect(200)).body;
  };
  /** Zamanlayıcının bir turu; giden e-postalar. */
  const run = async (now = new Date()) => {
    sender.sent = [];
    await mails.run(now);
    return sender.sent;
  };
  const kept = async (r: { ref: string }) => (await db.query('SELECT * FROM pos_reservation_mails WHERE reservation_id = $1', [idOf(r)])).rows[0];
  const startOf = async (r: { ref: string }) => +(await db.query(`SELECT (starts_at AT TIME ZONE 'UTC') AS at FROM pos_reservations WHERE id = $1`, [idOf(r)])).rows[0].at;

  beforeAll(async () => {
    sender = { driver: 'memory', sent: [], fail: false, async send(m) { if (this.fail) throw new Error('posta kapalı'); this.sent.push(m); } };
    app = await createTestApp({ mail: sender });
    const { ReservationMailService } = await import('../src/pos/reservations/mail.service');
    mails = app.get(ReservationMailService);
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Postalı Lokanta');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    await api(A).put('/modules/RESERVATION').send({ enabled: true }).expect(200);
    manager = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Mine Müdür');
    const area = (await api(A).post('/pos/areas').send({ branchId: A.branchId, name: 'Salon' }).expect(201)).body;
    const tables = Array.from({ length: 12 }, (_, i) => ({ name: 'M' + i, shape: 'RECT', x: i % 4, y: Math.floor(i / 4), w: 1, h: 1, rotation: 0, seats: 4 }));
    await api(A).put(`/pos/areas/${area.id}/layout`).send({ layoutVersion: 1, tables, fixtures: [] }).expect(200);
    await api(A).put(`/branches/${A.branchId}/working-hours`).send({ days: Array.from({ length: 7 }, (_, weekday) => ({ weekday, closed: false, openMinute: 1080, closeMinute: 1380 })) }).expect(200);
    const s = (await api(manager, A).put(panel() + '/page').send({ enabled: true, stepMinutes: 60, noticeMinutes: 60, daysAhead: 30, maxParty: 6, durationMinutes: 120, lastMinutes: 60, phone: '0212 555 00 00', note: null, version: 0 }).expect(200)).body;
    token = s.url.split('/').pop();
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('sayfa e-posta alanını ancak gönderim kuruluysa ister', async () => {
    expect((await web().get('/public/rezervasyon/' + token).expect(200)).body.acceptsEmail).toBe(true);
    sender.driver = 'none';
    expect((await web().get('/public/rezervasyon/' + token).expect(200)).body).not.toHaveProperty('acceptsEmail');
    const r = await ask();
    sender.driver = 'memory';
    expect(r.emailUpdates).toBe(false);
    expect(await kept(r)).toBeUndefined();
  });

  it('adres şifreli durur, personele ve günlüğe yazılmaz; bozuk adres alınmaz; boş bırakılabilir', async () => {
    await ask({ email: 'ece@' }, 400);
    expect((await ask({ email: '' })).emailUpdates).toBe(false);
    const r = await ask();
    expect(r.emailUpdates).toBe(true);
    expect((await kept(r)).email_cipher).not.toContain('ornek');
    const seen = JSON.stringify((await api(manager, A).get(panel()).query({ day: DAY }).expect(200)).body);
    expect(seen).not.toContain('ornek.test');
    expect(seen).not.toContain(idOf(r) + '|');
    // Onay beklerken e-posta gitmez.
    expect(await run()).toEqual([]);
  });

  it('onay bir kez gider: gün, saat, kişi, yönetme bağlantısı ve takvim dosyası', async () => {
    const r = await ask({ time: '20:00' });
    await act(r, '/confirm');
    const [m, ...rest] = await run();
    expect(rest).toEqual([]);
    expect(m).toMatchObject({ to: 'ece@ornek.test', subject: expect.stringMatching(/onaylandı.*Postalı Lokanta/) });
    for (const x of [human(DAY), '20:00', '2 kişi', '0212 555 00 00', '/rezervasyon/istek/' + r.ref]) expect(m.text).toContain(x);
    // Başkasının adresine yazdırılabilecek serbest metin (ad, not) e-postaya girmez.
    expect(m.text + m.html).not.toContain('Ece Misafir');
    expect(m.attachments![0].filename).toMatch(/\.ics$/);
    expect(m.attachments![0].content.toString()).toContain('BEGIN:VEVENT');
    expect(await run()).toEqual([]);
  });

  it('e-posta misafirin sayfadaki dilinde gider', async () => {
    const r = await ask({}, 201, 'de');
    await act(r, '/confirm');
    const [m] = await run();
    expect(m.text).toContain(human(DAY, 'de-DE'));
    expect(m.subject + m.text).not.toMatch(/Rezervasyonunuz|onaylandı/);
  });

  it('ret ve işletmenin iptali haber verilir; misafirin kendi iptali verilmez', async () => {
    const [no, shut, own] = [await ask(), await ask({ time: '21:00' }), await ask({ time: '22:00' })];
    await act(no, '/reject');
    await act(shut, '/cancel');
    await web().post(`/public/rezervasyon/istek/${own.ref}/cancel`).expect(200);
    const sent = await run();
    expect(sent.map((m) => m.subject).sort()).toEqual([expect.stringContaining('alınamadı'), expect.stringContaining('iptal edildi')]);
    expect(sent.some((m) => m.text.includes('22:00'))).toBe(false);
    expect(sent.every((m) => !m.attachments?.length)).toBe(true);
    expect(await run()).toEqual([]);
  });

  it('saat değişince güncel hâli gider; masa ya da not değişince gitmez', async () => {
    const r = await ask({ time: '19:00' });
    await act(r, '/confirm');
    await run();
    await act(r, '', { note: 'Pasta var' }, 'put');
    expect(await run()).toEqual([]);
    await act(r, '', { day: DAY, time: '21:00' }, 'put');
    const [m] = await run();
    expect(m.subject).toContain('değişti');
    expect(m.text).toContain('21:00');
  });

  it('misafir saatini değiştirip eskisine dönse de yeni onay haber verilir', async () => {
    const r = await ask();
    await act(r, '/confirm');
    expect(await run()).toHaveLength(1);
    for (const time of ['20:00', '19:00']) await web().post(`/public/rezervasyon/istek/${r.ref}/change`).send({ day: DAY, time, partySize: 2 }).expect(200);
    expect(await run()).toHaveLength(0);
    await act(r, '/confirm');
    const again = await run();
    expect(again).toHaveLength(1);
    expect(again[0].subject).toMatch(/onaylandı/i);
    expect(await run()).toHaveLength(0);
  });

  it('bir gün kala bir kez hatırlatılır; onay son güne kaldıysa ayrıca hatırlatılmaz', async () => {
    const r = await ask({ time: '22:00', email: 'hatirla@ornek.test' });
    await act(r, '/confirm');
    await run();
    const start = await startOf(r);
    const mine = async (now: number) => (await run(new Date(now))).filter((m) => m.to === 'hatirla@ornek.test');
    expect(await mine(start - 25 * HOUR)).toEqual([]);
    const [m, ...rest] = await mine(start - 23.9 * HOUR);
    expect(rest).toEqual([]);
    expect(m.subject).toContain('Hatırlatma');
    expect(m.text).toContain('22:00');
    expect(await mine(start - 23 * HOUR)).toEqual([]);

    const late = await ask({ time: '22:00', email: 'gec@ornek.test' });
    await act(late, '/confirm');
    const at = await startOf(late);
    const first = (await run(new Date(at - 5 * HOUR))).filter((x) => x.to === 'gec@ornek.test');
    expect(first).toHaveLength(1);
    expect(first[0].subject).toContain('onaylandı');
    expect((await run(new Date(at - 4 * HOUR))).filter((x) => x.to === 'gec@ornek.test')).toEqual([]);
  });

  it('gönderilemeyen e-posta aralıkla yeniden denenir, sonsuza kadar denenmez', async () => {
    const r = await ask({ time: '20:00', email: 'tekrar@ornek.test' });
    await act(r, '/confirm');
    const now = Date.now();
    const sends = async (min: number) => (await run(new Date(now + min * 60_000))).filter((m) => m.to === 'tekrar@ornek.test').length;
    sender.fail = true;
    expect(await sends(0)).toBe(0);
    sender.fail = false;
    expect(await sends(0.5)).toBe(0);
    expect(await sends(2)).toBe(1);
    expect(await kept(r)).toMatchObject({ tries: 0, retry_at: null });

    await act(r, '', { day: DAY, time: '21:00' }, 'put');
    sender.fail = true;
    for (let h = 0; h < 12; h++) await sends(60 * h + 3);
    sender.fail = false;
    expect(await sends(60 * 13)).toBe(0);
  });

  it('iki sunucu aynı anda çalışsa da e-posta bir kez gider', async () => {
    const r = await ask({ time: '20:00', email: 'tek@ornek.test' });
    await act(r, '/confirm');
    sender.sent = [];
    await Promise.all([1, 2, 3].map(() => mails.run(new Date())));
    expect(sender.sent.filter((m) => m.to === 'tek@ornek.test')).toHaveLength(1);
  });

  it('modül kapanınca gönderilmez; ziyaretten bir gün sonra adres silinir', async () => {
    const r = await ask({ time: '20:00', email: 'son@ornek.test' });
    await act(r, '/confirm');
    const blocked = (list: string) => db.query('INSERT INTO branch_module_policies (account_id, branch_id, revision, blocked) VALUES ($1, $2, 1, $3) ON CONFLICT (account_id, branch_id) DO UPDATE SET blocked = $3', [A.accountId, A.branchId, list]);
    await blocked('{RESERVATION}');
    expect(await run()).toEqual([]);
    const end = await startOf(r) + 2 * HOUR;
    await run(new Date(end + 23 * HOUR));
    expect(await kept(r)).toBeDefined();
    await run(new Date(end + 25 * HOUR));
    expect(await kept(r)).toBeUndefined();
    await blocked('{}');
  });

  it('misafir silinince adresi de silinir', async () => {
    const r = await ask({ time: '20:00' });
    const { rows } = await db.query('SELECT customer_id FROM pos_reservations WHERE id = $1', [idOf(r)]);
    // Saati gelmemiş isteği olan misafir silinemez; önce kapanır.
    await act(r, '/reject');
    await api(A).delete(`${panel()}/guests/${rows[0].customer_id}`).expect(200);
    expect(await kept(r)).toBeUndefined();
  });

  it('takvim dosyası yalnız onaylanan rezervasyonda iner', async () => {
    const r = await ask({ time: '20:00' });
    const at = `/public/rezervasyon/istek/${r.ref}/takvim.ics`;
    await web().get(at).expect(409);
    await act(r, '/confirm');
    const f = await web().get(at).expect(200);
    expect(f.headers['content-type']).toContain('text/calendar');
    expect(f.text).toContain('Postalı Lokanta');
    expect(f.text).toContain(`DTSTART:${new Date(await startOf(r)).toISOString().replace(/[-:]|\.\d{3}/g, '')}`);
  });
});
