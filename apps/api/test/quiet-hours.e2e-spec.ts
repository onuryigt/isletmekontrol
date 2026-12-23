/**
 * Faz 11: sessiz saatler (kişi ve şube, saat dilimi, gece yarısı), sessiz
 * saatte bekletilen bildirimlerin sabah toplu gönderilmesi ya da atlanması,
 * e-posta kanalı ve davet e-postası, gece yarısını geçen şube çalışma
 * saatleri (ciro hedefi ve gün içi uyarılar).
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';

import { MemoryMailSender } from '../src/mail/mail';
import { EmailChannel, MemoryChannel, PushChannel } from '../src/notifications/channels';
import { NotificationsService } from '../src/notifications/notifications.service';
import { MemoryPushSender } from '../src/notifications/push';
import { SalesTargetsService } from '../src/sales/targets.service';
import { as, backgroundDone, createTestApp, signup, SignedUp, uniqueEmail } from './helpers';

const DAY = 86_400_000;
const TZ = 'Europe/Istanbul';
const istDay = (back: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - back * DAY));
const ist = (day: string, hm: string) => new Date(`${day}T${hm}:00+03:00`);
const every = (tl: number) => Array(7).fill(tl);

// İstanbul 16 Ocak 2030 00:30 (gece).
const NIGHT = new Date('2030-01-15T21:30:00Z');
const MORNING_BEFORE = new Date('2030-01-16T04:59:00Z'); // 07:59
const MORNING = new Date('2030-01-16T05:00:30Z'); // 08:00

interface Person {
  token: string;
  email: string;
  membershipId: string;
}

describe('sessiz saatler ve e-posta bildirimi', () => {
  let app: INestApplication;
  const mail = new MemoryMailSender();
  const memory = new MemoryChannel();
  const pushSender = new MemoryPushSender();
  let Q: SignedUp;
  let B: SignedUp;
  let s1: Person;
  let inviteToken = '';
  let saleNo = 0;
  const S1_PHONE = 'ExponentPushToken[sessiz-telefon-0001]';

  const api = (p: { token: string }, account = Q) => as(app, p.token, account.accountId);
  const svc = () => app.get(NotificationsService);
  const mailsTo = (email: string) => mail.sent.filter((m) => m.to === email);
  const pushedTo = (token: string) => pushSender.sent.filter((m) => m.token === token);
  const sentTo = (id: string) => memory.sent.filter((n) => n.membershipId === id);
  const task = (title: string) => api(Q).post('/tasks').send({ branchId: Q.branchId, title, assigneeId: s1.membershipId }).expect(201);
  const quiet = (q: object) =>
    api(s1)
      .put('/notifications/preferences')
      .send({ quietHours: { enabled: true, start: '22:00', end: '08:00', timeZone: TZ, mode: 'DIGEST', ...q } })
      .expect(200);
  function reset() {
    mail.sent.length = 0;
    memory.sent.length = 0;
    memory.digests.length = 0;
    pushSender.sent.length = 0;
  }

  async function pushSales(branchId: string, sales: { day: string; hm: string; total: number }[]) {
    const src = await api(Q).post('/sales-sources').send({ businessId: Q.businessId, name: `Kasa ${++saleNo}`, kind: 'API' }).expect(201);
    const key = await api(Q).post(`/sales-sources/${src.body.id}/keys`).send({ branchId, name: 'Kasa 1' }).expect(201);
    await request(app.getHttpServer())
      .post('/integrations/sales')
      .set('Authorization', `Bearer ${key.body.key}`)
      .send({ sales: sales.map((s) => ({ externalId: `q${++saleNo}`, soldAt: ist(s.day, s.hm).toISOString(), total: s.total })) })
      .expect(200);
  }

  beforeAll(async () => {
    app = await createTestApp({ mail, notificationChannels: [new EmailChannel(mail), new PushChannel(pushSender), memory] });
    Q = await signup(app, 'Sessiz Kafe');
    B = await signup(app, 'Başka Kafe');
    const roles = await api(Q).get('/roles').expect(200);
    const roleId = roles.body.find((r: any) => r.name === 'Personel').id;
    const email = uniqueEmail('sessiz');
    const inv = await api(Q).post('/invitations').send({ email, roleId, units: [{ branchId: Q.branchId }] }).expect(201);
    inviteToken = inv.body.token;
    expect(inv.body.emailed).toBe(false);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: 'Selin Sessiz', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    s1 = { token: acc.body.accessToken, email, membershipId: acc.body.membershipId };
    await api(s1).post('/notifications/devices').send({ token: S1_PHONE, platform: 'IOS' }).expect(200);
  });

  afterAll(async () => {
    svc().now = () => new Date();
    await app.close();
  });

  it('davet e-postası Türkçe şablonla ve kabul bağlantısıyla gider', () => {
    const m = mailsTo(s1.email).find((x) => x.subject === 'Sessiz Kafe hesabına davet edildiniz');
    expect(m).toBeDefined();
    expect(m!.text).toContain(`/davet#${inviteToken}`);
    expect(m!.text).toContain('"Personel"');
    expect(m!.html).toContain('Daveti kabul et');
  });

  it('tercihler: e-posta kategorileri ve sessiz saatler kaydedilir, hatalı değer reddedilir', async () => {
    const def = (await api(s1).get('/notifications/preferences').expect(200)).body;
    expect(def.quietHours).toEqual({ enabled: false, start: '22:00', end: '08:00', timeZone: TZ, mode: 'DIGEST' });
    expect(def.emailEnabled).toBe(true);
    expect(def.categories.find((c: any) => c.code === 'TASKS')).toMatchObject({ inApp: true, push: true, email: false });
    expect(def.categories.find((c: any) => c.code === 'ACCOUNT')).toMatchObject({ email: true, locked: true });

    const bad = { enabled: true, start: '22:00', end: '08:00', timeZone: TZ, mode: 'DIGEST' };
    await api(s1).put('/notifications/preferences').send({ quietHours: { ...bad, end: '22:00' } }).expect(400);
    await api(s1).put('/notifications/preferences').send({ quietHours: { ...bad, start: '25:00' } }).expect(400);
    await api(s1).put('/notifications/preferences').send({ quietHours: { ...bad, timeZone: 'Mars/Olympus' } }).expect(400);
    await api(s1).put('/notifications/preferences').send({ quietHours: { ...bad, mode: 'LATER' } }).expect(400);

    const saved = await api(s1)
      .put('/notifications/preferences')
      .send({ categories: [{ code: 'TASKS', inApp: true, push: true, email: true }], quietHours: bad })
      .expect(200);
    expect(saved.body.quietHours).toEqual(bad);
    expect(saved.body.categories.find((c: any) => c.code === 'TASKS')).toMatchObject({ email: true });
    // Eski uygulama sürümü e-postayı göndermez: önceki seçim korunur.
    const old = await api(s1).put('/notifications/preferences').send({ categories: [{ code: 'TASKS', inApp: true, push: true }] }).expect(200);
    expect(old.body.categories.find((c: any) => c.code === 'TASKS')).toMatchObject({ email: true });
    expect(old.body.quietHours.enabled).toBe(true);
  });

  it('gece gelen bildirim uygulamada hemen görünür, dış kanallara sabah toplu gider', async () => {
    reset();
    svc().now = () => NIGHT;
    await task('Kasa sayımı');
    svc().now = () => new Date(NIGHT.getTime() + 3600_000);
    await task('Vitrin');
    await backgroundDone(app);
    const inApp = (await api(s1).get('/notifications').expect(200)).body.items.filter((n: any) => n.kind === 'TASK_ASSIGNED');
    expect(inApp.map((n: any) => n.title)).toHaveLength(2);
    expect(sentTo(s1.membershipId)).toHaveLength(0);
    expect(mailsTo(s1.email)).toHaveLength(0);
    expect(pushedTo(S1_PHONE)).toHaveLength(0);

    expect(await svc().releaseDue(MORNING_BEFORE)).toMatchObject({ delivered: 0 });
    const r = await svc().releaseDue(MORNING);
    expect(r).toMatchObject({ people: 1, delivered: 2, held: 0, dropped: 0 });
    expect(memory.digests).toHaveLength(1);
    expect(memory.digests[0].items.map((i) => i.kind)).toEqual(['TASK_ASSIGNED', 'TASK_ASSIGNED']);
    const mails = mailsTo(s1.email);
    expect(mails).toHaveLength(1);
    expect(mails[0].subject).toBe('Sessiz saatlerde 2 bildirim geldi');
    expect(mails[0].text).toContain('00:30 ·');
    expect(pushedTo(S1_PHONE)).toHaveLength(1);
    expect(pushedTo(S1_PHONE)[0]).toMatchObject({ title: 'Sessiz saatlerde 2 bildirim', data: { kind: 'DIGEST' } });

    // İkinci kez gönderilmez.
    expect(await svc().releaseDue(MORNING)).toMatchObject({ accounts: 0, delivered: 0 });
  });

  it('tek bekleyen bildirim olduğu gibi gider', async () => {
    reset();
    svc().now = () => NIGHT;
    await task('Depo');
    await backgroundDone(app);
    await svc().releaseDue(MORNING);
    expect(memory.digests).toHaveLength(0);
    expect(sentTo(s1.membershipId)).toEqual([expect.objectContaining({ kind: 'TASK_ASSIGNED' })]);
    expect(mailsTo(s1.email).map((m) => m.subject)).toHaveLength(1);
  });

  it('kip "atla" ise sessiz saatte gelen bildirim dışarıya hiç gitmez', async () => {
    reset();
    await quiet({ mode: 'SKIP' });
    svc().now = () => NIGHT;
    await task('Atlanan');
    await backgroundDone(app);
    await svc().releaseDue(MORNING);
    expect(sentTo(s1.membershipId)).toHaveLength(0);
    expect(mailsTo(s1.email)).toHaveLength(0);
    // Uygulama içinde yine de var.
    const inApp = (await api(s1).get('/notifications').expect(200)).body.items;
    expect(inApp.some((n: any) => n.title.includes('Atlanan') || n.body?.includes('Atlanan'))).toBe(true);
  });

  it('sessiz saat kişinin kendi saat dilimine göre: Londra 21:30 sessiz değil', async () => {
    reset();
    await quiet({ mode: 'DIGEST', timeZone: 'Europe/London' });
    svc().now = () => NIGHT;
    await task('Londra');
    await backgroundDone(app);
    expect(sentTo(s1.membershipId)).toHaveLength(1);
  });

  it('48 saatten eski bekleyen bildirim gönderilmez', async () => {
    reset();
    await quiet({ timeZone: TZ });
    svc().now = () => NIGHT;
    await task('Unutulan');
    await backgroundDone(app);
    const r = await svc().releaseDue(new Date(NIGHT.getTime() + 3 * DAY));
    expect(r).toMatchObject({ delivered: 0, dropped: 1 });
    expect(sentTo(s1.membershipId)).toHaveLength(0);
    await api(s1).put('/notifications/preferences').send({ quietHours: { enabled: false, start: '22:00', end: '08:00', timeZone: TZ, mode: 'DIGEST' } }).expect(200);
  });

  describe('şube sessiz saatleri', () => {
    it('yalnızca şubeyi yönetebilen değiştirir; doğrulama; başka hesap göremez', async () => {
      await api(s1).get(`/notifications/branch-quiet-hours/${Q.branchId}`).expect(403);
      await api(B, B).get(`/notifications/branch-quiet-hours/${Q.branchId}`).expect(404);
      const def = (await api(Q).get(`/notifications/branch-quiet-hours/${Q.branchId}`).expect(200)).body;
      expect(def).toMatchObject({ enabled: false, useOpenHours: false, start: '23:00', end: '08:00', mode: 'DIGEST', timeZone: TZ, openHours: null });
      const body = { enabled: true, useOpenHours: false, start: '23:00', end: '08:00', mode: 'DIGEST' };
      await api(Q).put(`/notifications/branch-quiet-hours/${Q.branchId}`).send({ ...body, end: '23:00' }).expect(400);
      await api(Q).put(`/notifications/branch-quiet-hours/${Q.branchId}`).send({ ...body, start: '9:00' }).expect(400);
      await api(s1).put(`/notifications/branch-quiet-hours/${Q.branchId}`).send(body).expect(403);
    });

    it('gece yarısını geçen çalışma saatleri (18:00–02:00) dışında bildirimler bekletilir', async () => {
      await api(Q)
        .put(`/sales-targets/${Q.branchId}`)
        .send({ dailyAmounts: every(10_000), alertEnabled: false, openHour: 18, closeHour: 2, checkHour: 6 })
        .expect(200);
      const set = await api(Q)
        .put(`/notifications/branch-quiet-hours/${Q.branchId}`)
        .send({ enabled: true, useOpenHours: true, start: '23:00', end: '08:00', mode: 'DIGEST' })
        .expect(200);
      expect(set.body).toMatchObject({
        useOpenHours: true,
        openHours: { open: '18:00', close: '02:00', crossesMidnight: true },
        closedWindow: { start: '02:00', end: '18:00' },
      });

      reset();
      svc().now = () => new Date('2030-01-16T07:00:00Z'); // İstanbul 10:00: şube kapalı
      await task('Sabah işi');
      await backgroundDone(app);
      expect(sentTo(s1.membershipId)).toHaveLength(0);
      expect(await svc().releaseDue(new Date('2030-01-16T14:59:00Z'))).toMatchObject({ delivered: 0 });
      expect(await svc().releaseDue(new Date('2030-01-16T15:00:30Z'))).toMatchObject({ delivered: 1 });
      expect(sentTo(s1.membershipId)).toHaveLength(1);

      reset();
      svc().now = () => new Date('2030-01-16T22:30:00Z'); // İstanbul 01:30: şube hâlâ açık
      await task('Gece işi');
      await backgroundDone(app);
      expect(sentTo(s1.membershipId)).toHaveLength(1);

      const audit = (await api(Q).get('/account/audit-logs?limit=20').expect(200)).body;
      const items = Array.isArray(audit) ? audit : audit.items;
      expect(items.some((a: any) => a.action === 'branch.quiet_hours_set')).toBe(true);
    });
  });

  describe('gece yarısını geçen şube: ciro hedefi', () => {
    let night: string;
    beforeAll(async () => {
      svc().now = () => new Date();
      night = (await api(Q).post('/branches').send({ businessId: Q.businessId, name: 'Gece Bar' }).expect(201)).body.id;
    });

    it('kontrol saati kapanıştan önce olamaz', async () => {
      const base = { dailyAmounts: every(10_000), openHour: 18, closeHour: 2 };
      await api(Q).put(`/sales-targets/${night}`).send({ ...base, checkHour: 1 }).expect(400);
      await api(Q).put(`/sales-targets/${night}`).send({ ...base, openHour: 9, closeHour: 9 }).expect(400);
      await api(Q).put(`/sales-targets/${night}`).send({ ...base, checkHour: 3, intradayEnabled: true, intradayFromHour: 12 }).expect(400);
      await api(Q).put(`/sales-targets/${night}`).send({ ...base, checkHour: 3, intradayEnabled: true, intradayFromHour: 1 }).expect(200);
    });

    it('gece 01:00 satışı önceki iş gününe sayılır', async () => {
      const D = istDay(2);
      const next = istDay(1);
      await api(Q)
        .put(`/sales-targets/${night}`)
        .send({ dailyAmounts: every(10_000), alertEnabled: true, openHour: 18, closeHour: 2, checkHour: 6, intradayEnabled: true, intradayFromHour: 19, noSalesMinutes: 120 })
        .expect(200);
      await pushSales(night, [
        { day: D, hm: '20:00', total: 3000 },
        { day: next, hm: '01:00', total: 2000 },
        { day: next, hm: '03:00', total: 500 },
      ]);
      const results = (await app.get(SalesTargetsService).runDueChecks(ist(next, '07:00'))).filter((r) => r.branchId === night);
      expect(results).toEqual([expect.objectContaining({ day: D, status: 'MISSED' })]);
      const list = (await api(Q).get('/sales-targets').expect(200)).body.find((b: any) => b.branchId === night);
      expect(list.recent[0]).toMatchObject({ day: D, net: 500_000, target: 1_000_000 });
    });

    it('gün içi uyarı gece yarısından sonra da çalışır, kapanıştan sonra çalışmaz', async () => {
      const other = (await api(Q).post('/branches').send({ businessId: Q.businessId, name: 'Gece Kulübü' }).expect(201)).body.id;
      const D = istDay(2);
      await api(Q)
        .put(`/sales-targets/${other}`)
        .send({ dailyAmounts: every(10_000), alertEnabled: false, openHour: 18, closeHour: 2, checkHour: 6, intradayEnabled: true, intradayFromHour: 19, noSalesMinutes: 120 })
        .expect(200);
      await pushSales(other, [{ day: D, hm: '19:00', total: 100 }]);
      const targets = app.get(SalesTargetsService);
      const r = await targets.checkIntraday(Q.accountId, ist(istDay(1), '00:30'));
      const mine = r.filter((x) => x.branchId === other);
      expect(mine.map((x) => x.kind).sort()).toEqual(['BEHIND_TARGET', 'NO_SALES']);
      expect(mine.every((x) => x.day === D)).toBe(true);
      const closed = await targets.checkIntraday(Q.accountId, ist(istDay(1), '03:00'));
      expect(closed.filter((x) => x.branchId === other)).toEqual([]);
    });
  });
});
