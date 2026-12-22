import { INestApplication } from '@nestjs/common';
import { AddressInfo } from 'node:net';

import { verifyPassword } from '../src/auth/password';
import { PrismaService } from '../src/db/prisma.service';
import { DEMO_OWNER_EMAIL, DEMO_OWNER_PHONE, DEMO_PASSWORD } from '../src/demo/demo-data';
import { demoInternals, demoState, removeDemo, runDemoSeed } from '../src/demo/demo-seed';
import { as, createTestApp } from './helpers';

/**
 * Demo verisi: panelin ana ekranlarının dolu döndüğü, ikinci çalıştırmanın
 * hiçbir şey yapmadığı ve sıfırlamanın baştan kurduğu denenir. Testte veri
 * küçük tutulur (10 gün, düşük fiş sayısı).
 */
describe('Demo verisi', () => {
  let app: INestApplication;
  let baseUrl: string;
  let db: PrismaService;
  // Uçlar gerçek saati kullanır (ör. sayım yalnızca bugün/dün): demo da gerçek saatle kurulur.
  const now = new Date();
  const today = demoInternals.localDay(now);

  beforeAll(async () => {
    app = await createTestApp();
    await app.listen(0, '127.0.0.1');
    baseUrl = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
    db = app.get(PrismaService);
  }, 120_000);

  afterAll(async () => {
    await app.close();
  });

  let token = '';
  let accountId = '';

  it('hesabı kurar ve ekranlar dolu döner', async () => {
    const lines: string[] = [];
    const res = await runDemoSeed({ baseUrl, db, now, days: 10, scale: 0.15, log: (l) => lines.push(l) });
    expect(res.created).toBe(true);
    expect(res.counts['kişi']).toBe(19);
    expect(res.counts['şube']).toBe(3);
    expect(res.counts['fiş']).toBeGreaterThan(150);
    expect(res.counts['garson eşleme']).toBeGreaterThanOrEqual(12);

    const login = await as(app, '').post('/auth/login').send({ email: DEMO_OWNER_EMAIL, password: DEMO_PASSWORD }).expect(200);
    token = login.body.accessToken;
    accountId = res.accountId;
    const api = as(app, token, accountId);

    expect((await api.get('/pos/me/pin').expect(200)).body.hasPin).toBe(true);
    const [branch] = (await api.get('/me/branches?permission=POS_MANAGE').expect(200)).body;
    const ops = (await api.get('/pos/ops').query({ businessId: branch.businessId }).expect(200)).body;
    expect(ops.approverCount).toBeGreaterThan(0);
    expect(ops.rules).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: 'LINE_VOID', enabled: true, threshold: 25_000 }),
      expect.objectContaining({ action: 'WASTE', enabled: true, threshold: 25_000 }),
      expect.objectContaining({ action: 'TICKET_CANCEL', enabled: true, threshold: 0 }),
    ]));

    const members = await api.get('/members').expect(200);
    expect(members.body.length ?? members.body.items?.length).toBeGreaterThanOrEqual(20);

    const overview = await api.get('/overview/today').expect(200);
    expect(JSON.stringify(overview.body).length).toBeGreaterThan(500);
    // Genel bakıştaki "Günün ekibi": dünün vardiyaları durumlarıyla, görevlerle dolu.
    const team = await api.get(`/overview/team?day=${demoInternals.addDays(today, -1)}`).expect(200);
    expect(team.body.shifts.length).toBeGreaterThan(3);
    expect(team.body.shifts.some((s: { state: string }) => s.state === 'DONE')).toBe(true);
    expect(team.body.tasks.total).toBeGreaterThan(0);

    const from = demoInternals.addDays(today, -7);
    const to = demoInternals.addDays(today, 1);
    const summary = await api.get(`/sales/summary?from=${from}&to=${today}`).expect(200);
    expect(JSON.stringify(summary.body)).toMatch(/\d{4,}/);

    const attendance = await api.get(`/attendance?from=${from}T00:00:00Z&to=${to}T00:00:00Z`).expect(200);
    expect(attendance.body.length).toBeGreaterThan(40);
    for (const { clockInAt, clockOutAt } of attendance.body) {
      expect(Date.parse(clockInAt)).toBeLessThanOrEqual(now.getTime());
      if (clockOutAt !== null) expect(Date.parse(clockOutAt)).toBeLessThanOrEqual(now.getTime());
    }

    const counts = await api.get(`/counts?from=${from}&to=${today}`).expect(200);
    expect(JSON.stringify(counts.body)).toContain('Kasa (nakit)');

    const tasks = await api.get('/tasks').expect(200);
    expect((tasks.body.items ?? tasks.body).length).toBeGreaterThan(5);

    const plans = await api.get('/bonus/plans').expect(200);
    expect(plans.body.length).toBe(2);
    const results = await api.get(`/bonus/plans/${plans.body[0].id}/results?day=${demoInternals.addDays(today, -1)}`).expect(200);
    expect(JSON.stringify(results.body).length).toBeGreaterThan(200);

    // Kasa (Z) karşılaştırması: geçmiş günler dolu.
    const closes = await api.get(`/pos-hub/day-closes?from=${from}&to=${today}`).expect(200);
    expect(closes.body.groups.length).toBeGreaterThan(10);
    // Her şubede tutmayan birer gün (kasada eksik fiş) var.
    expect(closes.body.groups.filter((g: any) => g.status !== 'OK').length).toBeGreaterThanOrEqual(3);

    // Personel dosyası (39. aşama): kıdem, belge takibi ve onay bekleyen düzeltme dolu.
    const people = await api.get('/personnel/people').expect(200);
    expect(people.body.people.filter((p: any) => p.hiredOn && p.seniority).length).toBeGreaterThanOrEqual(19);
    const tracking = await api.get('/personnel/documents/tracking?status=ALL').expect(200);
    expect(tracking.body.summary).toMatchObject({ expired: 1, expiring: 1 });
    expect(tracking.body.summary.missing).toBeGreaterThanOrEqual(1);
    expect(tracking.body.summary.valid).toBeGreaterThan(15);
    const pending = await api.get('/personnel/change-requests?status=PENDING').expect(200);
    expect(pending.body.changes).toHaveLength(1);

    // Görev derinliği (43. aşama): şablonlar, havuz, çoklu günlük ve aylık kurallar, puanlanmış görevler, acil görev.
    const templates = await api.get('/task-templates').expect(200);
    expect(templates.body.map((t: any) => t.name).sort()).toEqual(['Açılış kontrolü', 'Kapanış ve hijyen']);
    expect(templates.body.reduce((a: number, t: any) => a + t.usedByTasks, 0)).toBe(3);
    expect((await api.get('/task-pool-items').expect(200)).body).toHaveLength(9);
    const rules = await api.get('/task-recurrences').expect(200);
    expect(rules.body.filter((x: any) => x.frequency === 'MULTI_DAILY' && x.times.length === 4)).toHaveLength(3);
    expect(rules.body.filter((x: any) => x.frequency === 'MONTHLY' && x.targetKind === 'ROLE')).toHaveLength(3);
    const report = await api.get('/task-reports/general').expect(200);
    expect(report.body.totals.reviewed).toBeGreaterThanOrEqual(3);
    expect(report.body.reviewers).toHaveLength(1);
    const dayTasks = await api.get('/tasks/day').expect(200);
    expect(dayTasks.body.summary.urgent).toBe(1);
    // Stok (49. aşama): depolar, ürün kartları, girişler, zayi ve kritik ürünler.
    expect(res.counts['stok ürünü']).toBeGreaterThanOrEqual(40);
    expect(res.counts['depo']).toBe(4);
    const stock = await api.get('/stock/overview').expect(200);
    expect(JSON.stringify(stock.body).length).toBeGreaterThan(500);
    const levels = await api.get('/stock/levels?critical=true').expect(200);
    expect(JSON.stringify(levels.body)).toContain('Yulaf sütü');
    const wastes = await api.get(`/stock/wastes?from=${demoInternals.addDays(today, -7)}&to=${today}`).expect(200);
    expect(JSON.stringify(wastes.body)).toContain('Simit');
    const bell = await api.get('/notifications').expect(200);
    expect(JSON.stringify(bell.body)).toContain('STOCK_CRITICAL');
  }, 600_000);

  it('ikinci çalıştırma hesaba dokunmaz', async () => {
    const res = await runDemoSeed({ baseUrl, db, now, days: 10, scale: 0.15 });
    expect(res.created).toBe(false);
    await as(app, token, accountId).get('/members').expect(200);
  }, 60_000);

  it('sıfırlama eski hesabı silip baştan kurar', async () => {
    const res = await runDemoSeed({ baseUrl, db, now, days: 3, scale: 0.05, reset: true });
    expect(res.created).toBe(true);
    expect(res.accountId).not.toBe(accountId);
    const login = await as(app, '').post('/auth/login').send({ email: DEMO_OWNER_EMAIL, password: DEMO_PASSWORD }).expect(200);
    expect(login.body.accessToken).toBeTruthy();
    expect((await demoState(db)).kind).toBe('complete');
  }, 600_000);

  it('verilen parolalarla kurulunca belgelerdeki örnek parola hiçbir hesapta çalışmaz', async () => {
    const passwords = { owner: 'mavi kapı 4412', staff: 'sarı pencere 87' };
    const res = await runDemoSeed({ baseUrl, db, now, days: 3, scale: 0.05, reset: true, passwords });
    expect(res).toMatchObject({ created: true, password: passwords.owner });
    const rows = await db.run({}, (tx) => tx.$queryRaw<{ email: string; hash: string }[]>`SELECT email, password_hash AS hash FROM users WHERE email LIKE '%@kiyikahve.test'`);
    expect(rows).toHaveLength(20);
    for (const { email, hash } of rows) {
      expect(await verifyPassword(DEMO_PASSWORD, hash)).toBe(false);
      expect(await verifyPassword(email === DEMO_OWNER_EMAIL ? passwords.owner : passwords.staff, hash)).toBe(true);
    }
  }, 600_000);

  it('yarıda kalan kurulumu algılar, silip baştan kurar', async () => {
    await removeDemo(db);
    expect((await demoState(db)).kind).toBe('none');
    // Önceki kurulum hesabı açıp durmuş gibi: yalnızca kayıt var, bitti kaydı yok.
    await as(app, '')
      .post('/auth/signup')
      .send({ fullName: 'Yarım Demo', email: DEMO_OWNER_EMAIL, phone: DEMO_OWNER_PHONE, password: DEMO_PASSWORD, businessName: 'Yarım', branchName: 'Merkez', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(201);
    expect((await demoState(db)).kind).toBe('partial');
    const lines: string[] = [];
    const res = await runDemoSeed({ baseUrl, db, now, days: 3, scale: 0.05, log: (l) => lines.push(l) });
    expect(res.created).toBe(true);
    expect(lines.join('\n')).toMatch(/yarıda kalmış/);
    expect(await demoState(db)).toEqual({ kind: 'complete', accountId: res.accountId });
  }, 600_000);
});
