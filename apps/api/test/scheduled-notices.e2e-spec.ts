/**
 * 42. aşama: zamanlanmış bildirimler ve yönetici duyuruları.
 *
 * Saat dışarıdan verilir (`runAccount(hesap, an)`, `service.now`): akşamdan
 * ve başlamadan önce vardiya hatırlatması, onaylanmamış vardiya ayarı,
 * giriş yapmayan ve geç gelen, çıkışı unutan, görev hatırlatmaları ve akşam
 * özeti, tekrar çalıştırmada aynı bildirimin gitmemesi, sessiz saatler,
 * "bugün geç kalanlar" ekranı, bildirim günlüğü ve duyurular (üç hedef
 * kitle, görsel, zamanlama, okundu bilgisi, şablon) denenir. İkinci hesabın
 * birinci hesabın kayıtlarını göremediği ve değiştiremediği de denenir.
 */
import { INestApplication } from '@nestjs/common';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from 'pg';
import request from 'supertest';

import { AnnouncementsService } from '../src/notices/announcements.service';
import { ReminderPolicyService } from '../src/notices/reminder-policy.service';
import { RemindersService } from '../src/notices/reminders.service';
import { MemoryChannel } from '../src/notifications/channels';
import { NotificationsService } from '../src/notifications/notifications.service';
import { as, backgroundDone, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const DAY = 86_400_000;
const TZ = 'Europe/Istanbul';
/** İstanbul saatiyle an. */
const ist = (day: string, hm: string) => new Date(`${day}T${hm}:00+03:00`);
const D0 = '2031-03-09';
const D = '2031-03-10';
const D1 = '2031-03-11';
const D2 = '2031-03-12';
const D3 = '2031-03-13';
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 1, 2, 3, 4]);
/** `timestamp` sütunu UTC tutar. */
const ts = (d: Date) => d.toISOString().replace('Z', '');

interface Person {
  token: string;
  membershipId: string;
  name: string;
}

describe('zamanlanmış bildirimler ve duyurular', () => {
  let app: INestApplication;
  let owner: Client;
  let reminders: RemindersService;
  let announcements: AnnouncementsService;
  let policies: ReminderPolicyService;
  let uploadDir: string;
  const memory = new MemoryChannel();
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let roles: Record<string, string>;
  let ali: Person; // Merkez personeli
  let cem: Person; // Kadıköy personeli
  let vs: Person; // Merkez vardiya sorumlusu
  let mgr: Person; // Merkez şube müdürü
  let bStaff: Person; // B hesabının personeli
  let aliShift: string;
  let cemShift: string;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const run = (at: Date, account = A) => {
    app.get(NotificationsService).now = () => at;
    return reminders.runAccount(account.accountId, at);
  };
  const notes = async (p: { token: string }, kind: string, account = A) =>
    ((await api(p, account).get('/notifications?limit=100').expect(200)).body.items as any[]).filter((n) => n.kind === kind);

  async function invite(roleName: string, units: object[], name: string, account = A, roleIds = roles): Promise<Person> {
    const inv = await as(app, account.token, account.accountId).post('/invitations').send({ email: uniqueEmail('bildirim'), roleId: roleIds[roleName], units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId, name };
  }

  async function shift(p: Person, branchId: string, day: string, from: string, to: string, createdAt = ist(D0, '08:00'), account = A) {
    const r = await owner.query(
      `INSERT INTO shifts (id, account_id, branch_id, membership_id, starts_at, ends_at, created_by_id, created_at, updated_at)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, $7) RETURNING id`,
      [account.accountId, branchId, p.membershipId, ts(ist(day, from)), ts(ist(day, to)), account.userId, ts(createdAt)],
    );
    return r.rows[0].id as string;
  }

  async function clockIn(p: Person, branchId: string, at: Date, account = A) {
    const r = await owner.query(
      `INSERT INTO attendance_records (id, account_id, branch_id, membership_id, clock_in_at, created_at, updated_at)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, $4, $4) RETURNING id`,
      [account.accountId, branchId, p.membershipId, ts(at)],
    );
    return r.rows[0].id as string;
  }

  async function task(title: string, assignee: Person, dueAt: Date, createdAt: Date, urgent = false) {
    const r = await owner.query(
      `INSERT INTO tasks (id, account_id, branch_id, assignee_id, title, due_at, created_by_id, target_kind, urgent, created_at, updated_at)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, 'PERSON', $7, $8, $8) RETURNING id`,
      [A.accountId, A.branchId, assignee.membershipId, title, ts(dueAt), A.userId, urgent, ts(createdAt)],
    );
    return r.rows[0].id as string;
  }

  beforeAll(async () => {
    uploadDir = mkdtempSync(join(tmpdir(), 'duyuru-'));
    process.env.UPLOAD_DIR = uploadDir;
    app = await createTestApp({ notificationChannels: [memory] });
    reminders = app.get(RemindersService);
    announcements = app.get(AnnouncementsService);
    policies = app.get(ReminderPolicyService);
    owner = new Client({ connectionString: testEnv().ownerUrl });
    await owner.connect();
    A = await signup(app, 'Bildirim Kafe');
    B = await signup(app, 'Başka Kafe');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    roles = Object.fromEntries((await api(A).get('/roles').expect(200)).body.map((r: any) => [r.name, r.id]));
    ali = await invite('Personel', [{ branchId: A.branchId }], 'Ali Merkez');
    cem = await invite('Personel', [{ branchId: kadikoyId }], 'Cem Kadıköy');
    vs = await invite('Vardiya Sorumlusu', [{ branchId: A.branchId }], 'Vera Sorumlu');
    mgr = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Müdür Merkez');
    const bRoles = Object.fromEntries((await api(B, B).get('/roles').expect(200)).body.map((r: any) => [r.name, r.id]));
    bStaff = await invite('Personel', [{ branchId: B.branchId }], 'Bora Başka', B, bRoles);
  });

  afterAll(async () => {
    app.get(NotificationsService).now = () => new Date();
    await owner.end();
    await app.close();
    delete process.env.UPLOAD_DIR;
    rmSync(uploadDir, { recursive: true, force: true });
  });

  afterEach(() => {
    reminders.now = () => new Date();
    announcements.now = () => new Date();
    policies.now = () => new Date();
  });

  describe('hatırlatma ayarları ve vardiya onayı', () => {
    it('varsayılanlar görünür; işletmeyi düzenleyen değiştirir; hatalı değer ve yetkisiz kişi reddedilir', async () => {
      const list = (await api(A).get('/reminder-settings').expect(200)).body;
      expect(list.items).toHaveLength(1);
      expect(list.items[0]).toMatchObject({ businessId: A.businessId, customized: false, canEdit: true, timeZone: TZ });
      expect(list.items[0].policy).toMatchObject({ shiftEveningMinute: 1200, shiftBeforeMinutes: 60, remindUnconfirmed: true, lateToleranceMinutes: 5, clockOutMinutes: 30 });
      const m = (await api(mgr).get('/reminder-settings').expect(200)).body;
      expect(m.items[0].canEdit).toBe(false);
      await api(ali).get('/reminder-settings').expect(403);
      await api(mgr).put(`/reminder-settings/${A.businessId}`).send({ shiftBeforeMinutes: 30 }).expect(403);
      await api(B, B).put(`/reminder-settings/${A.businessId}`).send({ shiftBeforeMinutes: 30 }).expect(404);
      await api(A).put(`/reminder-settings/${A.businessId}`).send({ shiftBeforeMinutes: 2 }).expect(400);
      const bad = await api(A).put(`/reminder-settings/${A.businessId}`).send({ clockOutMinutes: 200 }).expect(400);
      expect(bad.body.message).toMatch(/Yöneticiye bildirim/);
      const ok = await api(A).put(`/reminder-settings/${A.businessId}`).send({ shiftBeforeMinutes: 60, lateToleranceMinutes: 5 }).expect(200);
      expect(ok.body).toMatchObject({ customized: true });
      // B hesabı A'nın ayarını görmez.
      const bl = (await api(B, B).get('/reminder-settings').expect(200)).body;
      expect(bl.items.map((i: any) => i.businessId)).toEqual([B.businessId]);
    });

    it('gelmeyen kişi anahtarı gönderilmedikçe "giriş yapılmadı" anahtarını izler; gönderilince ayrılır', async () => {
      const put = async (who: { token: string }, body: object, status = 200) => (await (who === B ? api(B, B) : api(who)).put(`/reminder-settings/${A.businessId}`).send(body).expect(status)).body;
      expect((await api(A).get('/reminder-settings').expect(200)).body.defaults.noShowEnabled).toBe(true);
      await put(mgr, { noShowEnabled: false }, 403);
      await put(B, { noShowEnabled: false }, 404);
      await put(A, { noShowEnabled: 'hayır' }, 400);
      expect((await put(A, { notStartedEnabled: false })).policy).toMatchObject({ notStartedEnabled: false, noShowEnabled: false });
      expect((await put(A, { notStartedEnabled: true })).policy.noShowEnabled).toBe(true);
      expect((await put(A, { noShowEnabled: false })).policy).toMatchObject({ notStartedEnabled: true, noShowEnabled: false });
      expect((await put(A, { notStartedMinutes: 15 })).policy.noShowEnabled).toBe(false);
      await owner.query(`UPDATE reminder_policies SET no_show_enabled = NULL WHERE business_id = $1`, [A.businessId]);
    });

    it('çalışan yalnızca kendi vardiyasını onaylar; saat değişince onay kalkar', async () => {
      aliShift = await shift(ali, A.branchId, D, '09:00', '17:00');
      await api(cem).post(`/shifts/${aliShift}/confirm`).expect(404);
      await api(B, B).post(`/shifts/${aliShift}/confirm`).expect(404);
      const c = await api(ali).post(`/shifts/${aliShift}/confirm`).expect(200);
      expect(c.body.confirmedAt).toBeTruthy();
      // Not değişikliği onayı kaldırmaz; saat değişikliği kaldırır.
      await owner.query(`UPDATE shifts SET note = 'not' WHERE id = $1`, [aliShift]);
      expect((await owner.query(`SELECT confirmed_at FROM shifts WHERE id = $1`, [aliShift])).rows[0].confirmed_at).not.toBeNull();
      await owner.query(`UPDATE shifts SET starts_at = starts_at + interval '1 hour' WHERE id = $1`, [aliShift]);
      expect((await owner.query(`SELECT confirmed_at FROM shifts WHERE id = $1`, [aliShift])).rows[0].confirmed_at).toBeNull();
      await owner.query(`UPDATE shifts SET starts_at = starts_at - interval '1 hour' WHERE id = $1`, [aliShift]);
      // Bitmiş vardiya onaylanamaz.
      policies.now = () => ist(D1, '10:00');
      await api(ali).post(`/shifts/${aliShift}/confirm`).expect(409);
    });
  });

  describe('vardiya hatırlatmaları', () => {
    it('akşamdan: saatinden önce gitmez, sonra bir kez gider; onaylanmamış vardiya ayarı uyulur', async () => {
      cemShift = await shift(cem, kadikoyId, D, '09:00', '17:00');
      await api(A).put(`/reminder-settings/${A.businessId}`).send({ remindUnconfirmed: false }).expect(200);
      expect((await run(ist(D0, '19:59'))).SHIFT_EVENING).toBe(0);
      // Ali onaylamadı (saat değişince onay kalktı), Cem de: ayar kapalıyken kimseye gitmez.
      expect((await run(ist(D0, '20:01'))).SHIFT_EVENING).toBe(0);
      await api(ali).post(`/shifts/${aliShift}/confirm`).expect(200);
      const r = await run(ist(D0, '20:05'));
      expect(r.SHIFT_EVENING).toBe(1);
      const n = await notes(ali, 'REMIND_SHIFT_TOMORROW');
      expect(n).toHaveLength(1);
      expect(n[0].title).toBe('Yarın vardiyanız var');
      expect(n[0].body).toContain('09:00–17:00 · Merkez');
      expect(n[0].link).toBe('/m/vardiya');
      expect(await notes(cem, 'REMIND_SHIFT_TOMORROW')).toHaveLength(0);
      // Tekrar çalıştırma (yeniden başlama) aynı bildirimi göndermez.
      expect((await run(ist(D0, '20:06'))).SHIFT_EVENING).toBe(0);
      expect((await run(ist(D0, '23:30'))).SHIFT_EVENING).toBe(0);
      expect(await notes(ali, 'REMIND_SHIFT_TOMORROW')).toHaveLength(1);
      // Ayar açılınca onaylanmamış Cem'e de gider.
      await api(A).put(`/reminder-settings/${A.businessId}`).send({ remindUnconfirmed: true }).expect(200);
      expect((await run(ist(D0, '21:00'))).SHIFT_EVENING).toBe(1);
      const c = await notes(cem, 'REMIND_SHIFT_TOMORROW');
      expect(c[0].body).toMatch(/onaylayın/);
    });

    it('başlamadan önce: pencere içinde bir kez; zamanlayıcı ikinci kez çalışınca gitmez', async () => {
      expect((await run(ist(D, '07:59'))).SHIFT_SOON).toBe(0);
      const r = await run(ist(D, '08:05'));
      expect(r.SHIFT_SOON).toBe(2);
      const n = await notes(ali, 'REMIND_SHIFT_SOON');
      expect(n).toHaveLength(1);
      expect(n[0].title).toBe('Vardiyanız 55 dk sonra başlıyor');
      expect((await run(ist(D, '08:30'))).SHIFT_SOON).toBe(0);
    });

    it('giriş yok: çalışana ve onu kapsayan yöneticilere; geç giriş: yöneticilere', async () => {
      expect((await run(ist(D, '09:14'))).NOT_STARTED).toBe(0);
      await clockIn(cem, kadikoyId, ist(D, '09:10'));
      // Ali 09.30'a kadar saatlik izinliyken beklenmez; izin kalkınca beklenir.
      await owner.query(
        `INSERT INTO leave_requests (id, account_id, membership_id, type, start_date, end_date, start_minute, end_minute, status, updated_at)
         VALUES (gen_random_uuid(), $1, $2, 'EXCUSE', $3, $3, 540, 570, 'APPROVED', now())`,
        [A.accountId, ali.membershipId, D],
      );
      expect((await run(ist(D, '09:16'))).NOT_STARTED).toBe(0);
      await owner.query(`DELETE FROM leave_requests WHERE membership_id = $1 AND start_date = $2`, [ali.membershipId, D]);
      const r = await run(ist(D, '09:16'));
      expect(r.NOT_STARTED).toBe(1); // yalnızca Ali; Cem giriş yaptı
      expect(await notes(ali, 'REMIND_NOT_STARTED')).toHaveLength(1);
      expect((await notes(mgr, 'ATTENDANCE_NOT_STARTED_TEAM')).map((n) => n.title)).toEqual(['Ali Merkez henüz giriş yapmadı']);
      expect(await notes(A, 'ATTENDANCE_NOT_STARTED_TEAM')).toHaveLength(1);
      expect(await notes(vs, 'ATTENDANCE_NOT_STARTED_TEAM')).toHaveLength(0); // mesaiyi düzeltme yetkisi yok
      expect(await notes(cem, 'REMIND_NOT_STARTED')).toHaveLength(0);
      expect((await run(ist(D, '09:30'))).NOT_STARTED).toBe(0);

      // Ali 09:20'de geldi (20 dk geç, eşik 15): yöneticiye bir kez.
      await clockIn(ali, A.branchId, ist(D, '09:20'));
      // Saatlik izni vardiyanın tamamını kaplıyorsa giriş yapsa da geç sayılmaz.
      await owner.query(
        `INSERT INTO leave_requests (id, account_id, membership_id, type, start_date, end_date, start_minute, end_minute, status, updated_at)
         VALUES (gen_random_uuid(), $1, $2, 'EXCUSE', $3, $3, 540, 1020, 'APPROVED', now())`,
        [A.accountId, ali.membershipId, D],
      );
      expect((await run(ist(D, '09:24'))).LATE_ARRIVAL).toBe(0);
      await owner.query(`DELETE FROM leave_requests WHERE membership_id = $1 AND start_date = $2`, [ali.membershipId, D]);
      const late = await run(ist(D, '09:25'));
      expect(late.LATE_ARRIVAL).toBe(1);
      expect((await notes(mgr, 'ATTENDANCE_LATE_ARRIVAL_TEAM'))[0].title).toBe('Ali Merkez 20 dk geç giriş yaptı');
      // Cem 10 dk geç: eşiğin altında, bildirim yok.
      expect((await notes(A, 'ATTENDANCE_LATE_ARRIVAL_TEAM')).map((n) => n.title)).toEqual(['Ali Merkez 20 dk geç giriş yaptı']);
      expect((await run(ist(D, '09:40'))).LATE_ARRIVAL).toBe(0);
    });

    it('çıkışı unutan: önce çalışana, sonra yöneticiye, her biri bir kez', async () => {
      expect((await run(ist(D, '17:29'))).CLOCK_OUT).toBe(0);
      const r = await run(ist(D, '17:31'));
      expect(r.CLOCK_OUT).toBe(2); // Ali ve Cem
      expect(r.CLOCK_OUT_TEAM).toBe(0);
      expect((await notes(ali, 'REMIND_CLOCK_OUT'))[0].body).toContain("vardiyanız 17:00'de bitti");
      const t = await run(ist(D, '19:01'));
      expect(t).toMatchObject({ CLOCK_OUT: 0, CLOCK_OUT_TEAM: 2 });
      expect((await notes(mgr, 'ATTENDANCE_CLOCKOUT_FORGOTTEN_TEAM')).map((n) => n.title)).toEqual(['Ali Merkez çıkış yapmamış']);
      expect(await notes(A, 'ATTENDANCE_CLOCKOUT_FORGOTTEN_TEAM')).toHaveLength(2);
      expect(await run(ist(D, '20:00'))).toMatchObject({ CLOCK_OUT: 0, CLOCK_OUT_TEAM: 0 });
      // Çıkış yapılınca açık kayıt kalmaz.
      await owner.query(`UPDATE attendance_records SET clock_out_at = $2 WHERE membership_id = ANY($1::uuid[])`, [[ali.membershipId, cem.membershipId], ts(ist(D, '20:30'))]);
    });
  });

  describe('görev hatırlatmaları', () => {
    let taskId: string;
    it('son zaman yaklaşınca ve geçince hedefteki kişiye bir kez; acil görevde yöneticiye de', async () => {
      taskId = await task('Kasayı say', ali, ist(D, '12:00'), ist(D, '08:00'), true);
      expect((await run(ist(D, '11:29'))).TASK_DUE).toBe(0);
      expect((await run(ist(D, '11:31'))).TASK_DUE).toBe(1);
      expect((await notes(ali, 'REMIND_TASK_DUE'))[0].title).toBe('Son zamanı yaklaşıyor: Kasayı say');
      expect((await run(ist(D, '11:45'))).TASK_DUE).toBe(0);
      const o = await run(ist(D, '12:01'));
      expect(o.TASK_OVERDUE).toBe(1);
      expect(await notes(ali, 'REMIND_TASK_OVERDUE')).toHaveLength(1);
      expect((await notes(mgr, 'TASK_OVERDUE_TEAM'))[0].title).toBe('Acil görev gecikti: Kasayı say');
      expect(await notes(cem, 'REMIND_TASK_OVERDUE')).toHaveLength(0);
      expect((await run(ist(D, '13:00'))).TASK_OVERDUE).toBe(0);
      expect((await owner.query(`SELECT last_reminded_at FROM tasks WHERE id = $1`, [taskId])).rows[0].last_reminded_at).not.toBeNull();
    });

    it('akşam özeti: görevleri yöneten kişiye işletme başına günde bir kez', async () => {
      expect((await run(ist(D, '18:59'))).TASK_DIGEST).toBe(0);
      const r = await run(ist(D, '19:05'));
      expect(r.TASK_DIGEST).toBeGreaterThanOrEqual(3); // sahip, şube müdürü, vardiya sorumlusu
      expect((await notes(mgr, 'TASK_DIGEST'))[0].title).toBe('Görev özeti: 1 geciken görev');
      expect(await notes(ali, 'TASK_DIGEST')).toHaveLength(0);
      expect((await run(ist(D, '21:00'))).TASK_DIGEST).toBe(0);
    });

    it('ayar kapalıysa gitmez', async () => {
      await api(A).put(`/reminder-settings/${A.businessId}`).send({ taskDueEnabled: false }).expect(200);
      await task('Depoyu düzenle', ali, ist(D1, '12:00'), ist(D1, '08:00'));
      expect((await run(ist(D1, '11:40'))).TASK_DUE).toBe(0);
      await owner.query(`DELETE FROM tasks WHERE title = 'Depoyu düzenle'`);
      await api(A).put(`/reminder-settings/${A.businessId}`).send({ taskDueEnabled: true }).expect(200);
    });
  });

  describe('sessiz saatler ve zamanlayıcı', () => {
    beforeAll(async () => {
      await api(ali).post('/notifications/devices').send({ token: 'ExponentPushToken[hatirlatma-0001]', platform: 'IOS' }).expect(200);
      await api(ali)
        .put('/notifications/preferences')
        .send({ quietHours: { enabled: true, start: '22:00', end: '08:00', timeZone: TZ, mode: 'DIGEST' } })
        .expect(200);
    });

    it('sessiz saatlerin sonu vardiyadan sonraysa hatırlatma bekletilmez, yalnızca uygulamada kalır', async () => {
      await shift(ali, A.branchId, D2, '07:30', '15:00', ist(D, '10:00'));
      memory.sent.length = 0;
      expect((await run(ist(D1, '23:00'))).SHIFT_EVENING).toBe(1);
      await backgroundDone(app);
      expect(memory.sent.filter((n) => n.membershipId === ali.membershipId)).toHaveLength(0);
      const held = await owner.query(`SELECT count(*)::int AS n FROM notification_outbox WHERE membership_id = $1`, [ali.membershipId]);
      expect(held.rows[0].n).toBe(0);
      expect((await notes(ali, 'REMIND_SHIFT_TOMORROW')).some((n) => n.body.startsWith('07:30–15:00'))).toBe(true);
    });

    it('vardiya sessiz saatlerden sonraysa hatırlatma sabaha bekletilir', async () => {
      await shift(ali, A.branchId, D3, '10:00', '18:00', ist(D, '10:00'));
      memory.sent.length = 0;
      expect((await run(ist(D2, '23:00'))).SHIFT_EVENING).toBe(1);
      await backgroundDone(app);
      expect(memory.sent.filter((n) => n.membershipId === ali.membershipId)).toHaveLength(0);
      const held = await owner.query(`SELECT kind FROM notification_outbox WHERE membership_id = $1`, [ali.membershipId]);
      expect(held.rows.map((r) => r.kind)).toEqual(['REMIND_SHIFT_TOMORROW']);
      await owner.query(`DELETE FROM notification_outbox WHERE membership_id = $1`, [ali.membershipId]);
    });

    it('zamanlayıcı yalnızca işi olan hesaplara bakar ve tekrar göndermez', async () => {
      await api(ali).put('/notifications/preferences').send({ quietHours: { enabled: false, start: '22:00', end: '08:00', timeZone: TZ, mode: 'DIGEST' } }).expect(200);
      app.get(NotificationsService).now = () => ist(D3, '09:05');
      const r1 = await reminders.runDue(ist(D3, '09:05'));
      expect(r1.SHIFT_SOON).toBe(1);
      const r2 = await reminders.runDue(ist(D3, '09:06'));
      expect(r2.SHIFT_SOON).toBe(0);
      // B hesabı işi olmadığı için listede değildir.
      const ids = await owner.query(`SELECT scheduled_notice_account_ids AS id FROM scheduled_notice_account_ids($1::timestamp)`, [ts(ist(D3, '09:05'))]);
      expect(ids.rows.map((x) => x.id)).toContain(A.accountId);
      expect(ids.rows.map((x) => x.id)).not.toContain(B.accountId);
    });
  });

  describe('bugün geç kalanlar', () => {
    const LIVE = '2031-04-02';
    let lateShift: string;
    let goneShift: string;
    beforeAll(async () => {
      lateShift = await shift(ali, A.branchId, LIVE, '09:00', '17:00');
      await shift(vs, A.branchId, LIVE, '08:00', '16:00');
      await clockIn(vs, A.branchId, ist(LIVE, '08:03'));
      goneShift = await shift(cem, kadikoyId, LIVE, '09:00', '17:00');
      await shift(mgr, A.branchId, LIVE, '13:00', '20:00');
    });

    it('yönetici gelmeyeni, geç geleni ve zamanında geleni görür; kapsamı dışını görmez', async () => {
      reminders.now = () => ist(LIVE, '09:40');
      const all = (await api(A).get('/attendance/late').expect(200)).body;
      expect(all).toMatchObject({ day: LIVE, isToday: true });
      expect(all.summary).toMatchObject({ scheduled: 4, notStarted: 2, onTime: 1, upcoming: 1, severe: 2 });
      expect(all.rows[0]).toMatchObject({ status: 'NOT_STARTED', statusLabel: 'Henüz gelmedi', lateMinutes: 40 });
      expect(all.rows.find((r: any) => r.personName === 'Vera Sorumlu')).toMatchObject({ status: 'ON_TIME', canRemind: false });
      expect(all.perBranch.map((b: any) => b.branchName).sort()).toEqual(['Kadıköy', 'Merkez']);

      const m = (await api(mgr).get('/attendance/late').expect(200)).body;
      expect(m.rows.map((r: any) => r.personName).sort()).toEqual(['Ali Merkez', 'Müdür Merkez', 'Vera Sorumlu']);
      expect(m.rows.find((r: any) => r.personName === 'Ali Merkez').canRemind).toBe(true);
      const v = (await api(vs).get('/attendance/late').expect(200)).body;
      expect(v.rows.find((r: any) => r.personName === 'Ali Merkez').canRemind).toBe(false);
      await api(ali).get('/attendance/late').expect(403);
      await api(mgr).get(`/attendance/late?branchId=${kadikoyId}`).expect(404);
      await api(A).get('/attendance/late?day=2031-04-03').expect(400);
      // B hesabı A'nın vardiyalarını görmez.
      const b = (await api(B, B).get('/attendance/late').expect(200)).body;
      expect(b.rows).toEqual([]);
      // Geçmiş gün: girişi olmayan "gelmedi".
      reminders.now = () => ist(LIVE, '18:00');
      const after = (await api(A).get(`/attendance/late?day=${LIVE}`).expect(200)).body;
      expect(after.summary).toMatchObject({ absent: 2 });
    });

    it('elle hatırlatma: kapsayan yönetici gönderir, 15 dakika dolmadan ikincisi gitmez', async () => {
      reminders.now = () => ist(LIVE, '09:40');
      await api(vs).post(`/attendance/late/${lateShift}/remind`).expect(403);
      await api(mgr).post(`/attendance/late/${goneShift}/remind`).expect(403);
      await api(B, B).post(`/attendance/late/${lateShift}/remind`).expect(404);
      const r = await api(mgr).post(`/attendance/late/${lateShift}/remind`).expect(200);
      expect(r.body.sent).toBe(1);
      expect((await notes(ali, 'REMIND_NOT_STARTED')).some((n) => /Yöneticiniz/.test(n.body))).toBe(true);
      const again = await api(mgr).post(`/attendance/late/${lateShift}/remind`).expect(429);
      expect(again.body.code).toBe('REMIND_TOO_SOON');
      const row = (await api(mgr).get('/attendance/late').expect(200)).body.rows.find((x: any) => x.shiftId === lateShift);
      expect(row).toMatchObject({ canRemind: false, remindWaitMinutes: 15, lastNoticeKind: 'NOT_STARTED_MANUAL' });
      reminders.now = () => ist(LIVE, '09:56');
      await api(mgr).post(`/attendance/late/${lateShift}/remind`).expect(200);
      // Giriş yapan kişiye hatırlatma gitmez.
      await clockIn(ali, A.branchId, ist(LIVE, '09:57'));
      reminders.now = () => ist(LIVE, '10:20');
      await api(mgr).post(`/attendance/late/${lateShift}/remind`).expect(400);
    });
  });

  describe('bildirim günlüğü', () => {
    it('yönetici kapsadığı şubelerin kayıtlarını görür; personel ve diğer hesap göremez', async () => {
      reminders.now = () => ist(D3, '12:00');
      const all = (await api(A).get(`/notice-log?from=${D0}&to=${D3}`).expect(200)).body;
      const kinds = new Set(all.items.map((i: any) => i.kind));
      for (const k of ['SHIFT_EVENING', 'SHIFT_SOON', 'NOT_STARTED', 'LATE_ARRIVAL', 'CLOCK_OUT', 'CLOCK_OUT_TEAM', 'TASK_DUE', 'TASK_OVERDUE', 'TASK_DIGEST']) expect(kinds).toContain(k);
      expect(all.total).toBe(all.items.length);
      const m = (await api(mgr).get(`/notice-log?from=${D0}&to=${D3}`).expect(200)).body;
      expect(m.items.every((i: any) => i.branchId === A.branchId || (i.branchId === null && i.membershipId === mgr.membershipId))).toBe(true);
      expect(m.items.some((i: any) => i.branchId === kadikoyId)).toBe(false);
      const only = (await api(A).get(`/notice-log?from=${D0}&to=${D3}&kind=CLOCK_OUT`).expect(200)).body;
      expect(only.items.every((i: any) => i.kind === 'CLOCK_OUT')).toBe(true);
      await api(A).get(`/notice-log?from=2030-11-01&to=${D3}`).expect(400);
      await api(A).get('/notice-log?kind=YOK').expect(400);
      await api(ali).get('/notice-log').expect(403);
      const b = (await api(B, B).get(`/notice-log?from=${D0}&to=${D3}`).expect(200)).body;
      expect(b.total).toBe(0);
      const person = (await api(A).get(`/notice-log/members/${ali.membershipId}`).expect(200)).body;
      expect(person.map((x: any) => x.kind)).toEqual(expect.arrayContaining(['SHIFT_EVENING', 'NOT_STARTED', 'CLOCK_OUT']));
      await api(ali).get(`/notice-log/members/${ali.membershipId}`).expect(403);
      await api(mgr).get(`/notice-log/members/${cem.membershipId}`).expect(403);
    });
  });

  describe('duyurular', () => {
    let first: string;
    const detail = async (p: { token: string }, id: string) => (await api(p).get(`/announcements/${id}`).expect(200)).body;

    it('seçenekler ve canlı kişi sayısı; şube müdürü yalnızca kendi şubesine gönderir', async () => {
      const o = (await api(A).get('/announcements/options').expect(200)).body;
      expect(o.accountScope).toBe(true);
      expect(o.branches.map((b: any) => b.name).sort()).toEqual(['Kadıköy', 'Merkez']);
      expect(o.people.map((p: any) => p.name)).toEqual(expect.arrayContaining(['Ali Merkez', 'Cem Kadıköy', 'Vera Sorumlu', 'Müdür Merkez']));
      await api(ali).get('/announcements/options').expect(403);
      await api(ali).get('/announcements').expect(403);
      const all = (await api(A).post('/announcements/audience-preview').send({ audience: 'ALL' }).expect(200)).body;
      expect(all.count).toBe(4); // sahip hariç herkes
      const mo = (await api(mgr).get('/announcements/options').expect(200)).body;
      expect(mo.branches.map((b: any) => b.name)).toEqual(['Merkez']);
      expect(mo.people.map((p: any) => p.name).sort()).toEqual(['Ali Merkez', 'Vera Sorumlu']);
      expect((await api(mgr).post('/announcements/audience-preview').send({ audience: 'ALL' }).expect(200)).body.count).toBe(2);
      await api(mgr).post('/announcements/audience-preview').send({ audience: 'ALL', branchIds: [kadikoyId] }).expect(403);
      await api(mgr).post('/announcements/audience-preview').send({ audience: 'MEMBERS', memberIds: [cem.membershipId] }).expect(403);
      await api(A).post('/announcements/audience-preview').send({ audience: 'MEMBERS', memberIds: [] }).expect(400);
      await api(A).post('/announcements/audience-preview').send({ audience: 'MEMBERS', memberIds: [bStaff.membershipId] }).expect(400);
    });

    it('taslak, görsel, gönderim, okundu bilgisi ve hatırlatma', async () => {
      const c = await api(A).post('/announcements').send({ title: '  Yeni  menü ', body: 'Cuma günü yeni menüye geçiyoruz.\r\nTadım saat 10:00.', audience: 'ALL' }).expect(201);
      first = c.body.id;
      expect(c.body).toMatchObject({ title: 'Yeni menü', status: 'DRAFT', audience: 'ALL', audienceLabel: 'Herkes', canEdit: true, hasImage: false });
      await api(A).post(`/announcements/${first}/image`).attach('file', Buffer.from('düz metin'), 'not.txt').expect(400);
      const img = await api(A).post(`/announcements/${first}/image`).attach('file', PNG, 'menu.png').expect(201);
      expect(img.body.image).toMatchObject({ mime: 'image/png' });
      const dl = await api(A).get(`/announcements/${first}/image`).expect(200);
      expect(dl.headers['content-type']).toBe('image/png');
      await api(ali).get(`/announcements/my/${first}`).expect(404); // gönderilmeden görünmez

      const sent = await api(A).post(`/announcements/${first}/send`).send({}).expect(200);
      expect(sent.body).toMatchObject({ status: 'SENT', recipientCount: 4, readCount: 0, canEdit: false });
      expect(sent.body.recipients.map((r: any) => r.name).sort()).toEqual(['Ali Merkez', 'Cem Kadıköy', 'Müdür Merkez', 'Vera Sorumlu']);
      const n = await notes(ali, 'ANNOUNCEMENT');
      expect(n[0]).toMatchObject({ title: 'Yeni menü', link: `/m/duyurular/${first}` });
      expect(await notes(A, 'ANNOUNCEMENT')).toHaveLength(0);
      await api(A).post(`/announcements/${first}/send`).send({}).expect(409);
      await api(A).put(`/announcements/${first}`).send({ title: 'Değişti', audience: 'ROLES' }).expect(400);
      await api(A).put(`/announcements/${first}`).send({ audience: 'ALL' }).expect(409);
      await api(A).post(`/announcements/${first}/image`).attach('file', PNG, 'x.png').expect(409);

      const my = (await api(ali).get('/announcements/my').expect(200)).body;
      expect(my.unread).toBe(1);
      expect(my.items[0]).toMatchObject({ id: first, title: 'Yeni menü', read: false, hasImage: true });
      expect((await api(ali).get(`/announcements/my/${first}/image`).expect(200)).headers['content-type']).toBe('image/png');
      const read = await api(ali).post(`/announcements/my/${first}/read`).expect(200);
      expect(read.body.read).toBe(true);
      await api(ali).post(`/announcements/my/${first}/read`).expect(200);
      expect((await api(ali).get('/announcements/my').expect(200)).body.unread).toBe(0);
      // Zildeki bildirim de okunmuş olur.
      expect((await notes(ali, 'ANNOUNCEMENT'))[0].read).toBe(true);

      const d = await detail(A, first);
      expect(d).toMatchObject({ readCount: 1, unreadCount: 3, readPercent: 25 });
      expect(d.recipients.find((r: any) => r.name === 'Ali Merkez')).toMatchObject({ read: true });

      const rem = await api(A).post(`/announcements/${first}/remind`).expect(200);
      expect(rem.body.reminded).toBe(3);
      expect(await notes(cem, 'ANNOUNCEMENT_REMINDER')).toHaveLength(1);
      expect(await notes(ali, 'ANNOUNCEMENT_REMINDER')).toHaveLength(0);
      expect((await api(A).post(`/announcements/${first}/remind`).expect(429)).body.code).toBe('REMINDER_TOO_SOON');

      const csv = await api(A).get(`/announcements/${first}/receipts.csv`).expect(200);
      expect(csv.headers['content-type']).toMatch(/text\/csv/);
      expect(csv.text).toContain('Ali Merkez;Personel;Merkez;Okudu;');
      expect(csv.text).toContain('Cem Kadıköy;Personel;Kadıköy;Okumadı;');

      // Hesap kapsamındaki duyuruyu şube müdürü görmez.
      await api(mgr).get(`/announcements/${first}`).expect(404);
      const list = (await api(A).get('/announcements').expect(200)).body;
      expect(list.counts.SENT).toBe(1);
      expect(list.items[0]).toMatchObject({ id: first, readCount: 1 });
    });

    it('seçili kişiler: yalnızca seçilen kişi görür', async () => {
      const c = await api(A).post('/announcements').send({ title: 'Kadıköy anahtarı', body: 'Anahtar kasada.', audience: 'MEMBERS', memberIds: [cem.membershipId] }).expect(201);
      const s = await api(A).post(`/announcements/${c.body.id}/send`).send({}).expect(200);
      expect(s.body.recipients.map((r: any) => r.name)).toEqual(['Cem Kadıköy']);
      expect(s.body.members).toEqual([{ id: cem.membershipId, name: 'Cem Kadıköy' }]);
      await api(ali).get(`/announcements/my/${c.body.id}`).expect(404);
      expect((await api(cem).get(`/announcements/my/${c.body.id}`).expect(200)).body.title).toBe('Kadıköy anahtarı');
    });

    it('şube müdürünün duyurusu kendi şubesine gider; o gün vardiyası olanlar ayrı seçilir', async () => {
      const c = await api(mgr).post('/announcements').send({ title: 'Merkez toplantısı', body: 'Saat 15:00.', audience: 'ALL' }).expect(201);
      expect(c.body.branchIds).toEqual([A.branchId]);
      const s = await api(mgr).post(`/announcements/${c.body.id}/send`).send({}).expect(200);
      expect(s.body.recipients.map((r: any) => r.name).sort()).toEqual(['Ali Merkez', 'Vera Sorumlu']);
      expect((await api(A).get(`/announcements/${c.body.id}`).expect(200)).body.viewerIsSender).toBe(false);

      // O gün vardiyası olanlar: zamanlanıp verilen saatte gönderilir.
      const o = await api(A).post('/announcements').send({ title: 'Bugünkü ekibe', body: 'Teslimat 11:00.', audience: 'ON_SHIFT', branchIds: [A.branchId] }).expect(201);
      await owner.query(`UPDATE announcements SET status = 'SCHEDULED', send_at = $2 WHERE id = $1`, [o.body.id, ts(ist(D, '07:00'))]);
      expect(await announcements.sendDueForAccount(A.accountId, ist(D, '07:00'))).toBe(1);
      expect(await announcements.sendDueForAccount(A.accountId, ist(D, '07:05'))).toBe(0);
      const d = await detail(A, o.body.id);
      expect(d).toMatchObject({ status: 'SENT', recipientCount: 1 });
      expect(d.recipients.map((r: any) => r.name)).toEqual(['Ali Merkez']); // D gününde Merkez'de yalnızca Ali'nin vardiyası var
    });

    it('zamanlama: ileri tarih zamanlanır, kaldırılınca taslağa döner, zamanı gelince bir kez gider', async () => {
      announcements.now = () => ist(D, '10:00');
      const c = await api(A).post('/announcements').send({ title: 'Bayram mesaisi', body: 'Plan yarın açıklanacak.', audience: 'ALL', branchIds: [kadikoyId] }).expect(201);
      await api(A).post(`/announcements/${c.body.id}/send`).send({ sendAt: new Date(ist(D, '10:00').getTime() + 61 * DAY).toISOString() }).expect(400);
      const s = await api(A).post(`/announcements/${c.body.id}/send`).send({ sendAt: ist(D1, '09:00').toISOString() }).expect(200);
      expect(s.body).toMatchObject({ status: 'SCHEDULED', recipientCount: 0 });
      await api(A).post(`/announcements/${c.body.id}/archive`).expect(409);
      expect((await api(A).post(`/announcements/${c.body.id}/unschedule`).expect(200)).body).toMatchObject({ status: 'DRAFT', sendAt: null });
      await api(A).post(`/announcements/${c.body.id}/send`).send({ sendAt: ist(D1, '09:00').toISOString() }).expect(200);
      const list = (await api(A).get('/announcements?status=SCHEDULED').expect(200)).body;
      expect(list.items.map((i: any) => i.id)).toContain(c.body.id);
      expect(await announcements.sendDueForAccount(A.accountId, ist(D1, '08:59'))).toBe(0);
      expect(await announcements.sendDueForAccount(A.accountId, ist(D1, '09:00'))).toBe(1);
      const d = await detail(A, c.body.id);
      expect(d.recipients.map((r: any) => r.name)).toEqual(['Cem Kadıköy']);
    });

    it('şablon: duyurudan kaydedilir, görseliyle yeni duyuruya kopyalanır; arşivlenir ve geri alınır', async () => {
      const t = await api(A).post(`/announcements/${first}/save-template`).send({ name: 'Menü duyurusu' }).expect(201);
      expect(t.body).toMatchObject({ name: 'Menü duyurusu', title: 'Yeni menü', hasImage: true, useCount: 0 });
      await api(mgr).get('/announcements/templates').expect(200);
      await api(ali).get('/announcements/templates').expect(403);
      const fromT = await api(A).post('/announcements').send({ title: 'Yeni menü 2', body: 'Metin', audience: 'ALL', templateId: t.body.id }).expect(201);
      expect(fromT.body).toMatchObject({ hasImage: true, template: { id: t.body.id, name: 'Menü duyurusu' } });
      const list = (await api(A).get('/announcements/templates').expect(200)).body;
      expect(list.find((x: any) => x.id === t.body.id).useCount).toBe(1);
      await api(A).put(`/announcements/templates/${t.body.id}`).send({ name: 'Menü', title: 'Yeni menü', body: 'Güncel metin' }).expect(200);
      await api(A).post(`/announcements/templates/${t.body.id}/archive`).expect(200);
      expect((await api(A).get('/announcements/templates').expect(200)).body.map((x: any) => x.id)).not.toContain(t.body.id);
      expect((await api(A).get('/announcements/templates?archived=true').expect(200)).body.map((x: any) => x.id)).toContain(t.body.id);
      await api(A).post('/announcements').send({ title: 'X', body: 'Y', audience: 'ALL', templateId: t.body.id }).expect(400);
      await api(A).post(`/announcements/templates/${t.body.id}/restore`).expect(200);
      const own = await api(A).post('/announcements/templates').send({ name: 'Boş şablon', title: 'Başlık', body: 'Metin' }).expect(201);
      expect(own.body.audience).toBe('ALL');

      // B hesabı A'nın şablonunu kullanamaz, göremez, değiştiremez.
      await api(B, B).post('/announcements').send({ title: 'X', body: 'Y', audience: 'ALL', templateId: t.body.id }).expect(400);
      expect((await api(B, B).get('/announcements/templates').expect(200)).body).toEqual([]);
      await api(B, B).put(`/announcements/templates/${t.body.id}`).send({ name: 'B', title: 'B', body: 'B' }).expect(404);
      await api(B, B).get(`/announcements/templates/${t.body.id}/image`).expect(404);

      // Taslak silinince görseli de silinir.
      const before = readdirSync(join(uploadDir, A.accountId, 'announcements')).length;
      await api(A).delete(`/announcements/${fromT.body.id}`).expect(204);
      expect(readdirSync(join(uploadDir, A.accountId, 'announcements')).length).toBe(before - 1);
    });

    it('kopyalama, arşiv ve geri alma', async () => {
      const copy = await api(A).post(`/announcements/${first}/duplicate`).expect(201);
      expect(copy.body).toMatchObject({ status: 'DRAFT', title: 'Yeni menü', hasImage: true });
      await api(A).post(`/announcements/${first}/archive`).expect(200);
      const l = (await api(A).get('/announcements?status=ARCHIVED').expect(200)).body;
      expect(l.items.map((i: any) => i.id)).toContain(first);
      expect((await api(ali).get('/announcements/my').expect(200)).body.items.map((i: any) => i.id)).not.toContain(first);
      await api(A).post(`/announcements/${first}/restore`).expect(200);
      expect((await api(ali).get('/announcements/my').expect(200)).body.items.map((i: any) => i.id)).toContain(first);
      await api(A).post(`/announcements/${first}/send`).send({}).expect(409);
    });

    it('ikinci hesap birinci hesabın duyurularını göremez ve değiştiremez', async () => {
      expect((await api(B, B).get('/announcements').expect(200)).body.items).toEqual([]);
      await api(B, B).get(`/announcements/${first}`).expect(404);
      await api(B, B).put(`/announcements/${first}`).send({ title: 'Ele geçirildi' }).expect(404);
      await api(B, B).post(`/announcements/${first}/remind`).expect(404);
      await api(B, B).post(`/announcements/${first}/archive`).expect(404);
      await api(B, B).get(`/announcements/${first}/receipts.csv`).expect(404);
      await api(B, B).get(`/announcements/${first}/image`).expect(404);
      expect((await api(bStaff, B).get('/announcements/my').expect(200)).body).toEqual({ unread: 0, items: [] });
      await api(bStaff, B).get(`/announcements/my/${first}`).expect(404);
      await api(bStaff, B).post(`/announcements/my/${first}/read`).expect(404);
      await api(bStaff, B).get(`/announcements/my/${first}/image`).expect(404);
      // B'nin duyurusu yalnızca B'nin personeline gider.
      const c = await api(B, B).post('/announcements').send({ title: 'B duyurusu', body: 'Metin', audience: 'ALL' }).expect(201);
      await api(B, B).post(`/announcements/${c.body.id}/send`).send({}).expect(200);
      expect((await api(bStaff, B).get('/announcements/my').expect(200)).body.unread).toBe(1);
      expect((await api(ali).get('/announcements/my').expect(200)).body.items.map((i: any) => i.id)).not.toContain(c.body.id);
      await api(A).get(`/announcements/${c.body.id}`).expect(404);
      await api(A).post(`/announcements/${c.body.id}/archive`).expect(404);
    });

    it('denetim kaydı ve kişisel veri dökümü', async () => {
      const logs = await owner.query(`SELECT action FROM audit_logs WHERE account_id = $1 AND action LIKE 'announcement%'`, [A.accountId]);
      const actions = new Set(logs.rows.map((r) => r.action));
      for (const a of ['announcement.created', 'announcement.sent', 'announcement.scheduled', 'announcement.cancelled', 'announcement.reminded', 'announcement.archived', 'announcement.restored', 'announcement.deleted', 'announcement.receipts_exported', 'announcement_template.created'])
        expect(actions).toContain(a);
    });
  });
});
