/**
 * 56. aşama: kişi ve rol planlama sınırları (yalnızca daraltır), vardiya
 * uyarılarına etkisi, kural tabanlı vardiya önerisi (önizle, uygula, geri
 * al), yetki kapsamı ve hesaplar arası ayrım. Modülsüz (çekirdek).
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

interface Person {
  token: string;
  membershipId: string;
}

const DAY = 86_400_000;
const istDay = (offset: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + offset * DAY));
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
function mondayAfter(days: number): string {
  const d = istDay(days);
  const wd = (new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7;
  return addDays(d, wd === 0 ? 0 : 7 - wd);
}
const ist = (day: string, hm: string) => new Date(`${day}T${hm}:00+03:00`).toISOString();

describe('planlama sınırları ve vardiya önerisi', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let mgr: Person;
  let kmgr: Person;
  let ayse: Person;
  let mehmet: Person;
  let zeynep: Person;
  let bStaff: Person;
  let barId: string;
  const WEEK = mondayAfter(7);

  const api = (p: { token: string }, account: SignedUp = A) => as(app, p.token, account.accountId);

  async function invite(owner: SignedUp, roleName: string, units: object[], name: string): Promise<Person> {
    const roles = await api(owner, owner).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === roleName);
    const inv = await api(owner, owner).post('/invitations').send({ email: uniqueEmail('plan'), roleId: role.id, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Öneri Kafe');
    B = await signup(app, 'Başka Kafe');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    mgr = await invite(A, 'Şube Müdürü', [{ branchId: A.branchId }], 'Müdür Merkez');
    kmgr = await invite(A, 'Şube Müdürü', [{ branchId: kadikoyId }], 'Müdür Kadıköy');
    ayse = await invite(A, 'Personel', [{ branchId: A.branchId }], 'Ayşe Yılmaz');
    mehmet = await invite(A, 'Personel', [{ branchId: A.branchId }], 'Mehmet Demir');
    zeynep = await invite(A, 'Personel', [{ branchId: A.branchId }], 'Zeynep Kaya');
    bStaff = await invite(B, 'Personel', [{ branchId: B.branchId }], 'Yabancı Kişi');
    barId = (await api(A).post('/planning/stations').send({ businessId: A.businessId, name: 'Bar' }).expect(201)).body.id;
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  describe('kişi planlama sınırları', () => {
    it('yönetici düzenler; kişi kendininkini salt okunur görür; başkası göremez', async () => {
      const empty = await api(mgr).get(`/planning/limits/people/${ayse.membershipId}`).expect(200);
      expect(empty.body).toMatchObject({ personName: 'Ayşe Yılmaz', canEdit: true, person: null, role: null });
      expect(empty.body.effective.weeklyMaxMinutes.source).toBe('BUSINESS');
      const res = await api(mgr)
        .put(`/planning/limits/people/${ayse.membershipId}`)
        .send({ workMode: 'PART_TIME', weeklyTargetMinutes: 16 * 60, weeklyMaxMinutes: 20 * 60, dailyMaxMinutes: 8 * 60, workDays: [3, 1, 2], stationIds: [barId], note: 'Okul günleri hariç' })
        .expect(200);
      expect(res.body.person).toMatchObject({ workMode: 'PART_TIME', workModeLabel: 'Yarı zamanlı', workDays: [1, 2, 3], stationIds: [barId] });
      expect(res.body.effective).toMatchObject({ weeklyMaxMinutes: { value: 1200, source: 'PERSON' }, weeklyTargetMinutes: { value: 960, source: 'PERSON' } });
      const own = await api(ayse).get(`/planning/limits/people/${ayse.membershipId}`).expect(200);
      expect(own.body.canEdit).toBe(false);
      await api(ayse).put(`/planning/limits/people/${ayse.membershipId}`).send({ weeklyMaxMinutes: 3000 }).expect(403);
      await api(mehmet).get(`/planning/limits/people/${ayse.membershipId}`).expect(404);
      await api(kmgr).get(`/planning/limits/people/${ayse.membershipId}`).expect(404);
      await api(kmgr).put(`/planning/limits/people/${ayse.membershipId}`).send({ weeklyMaxMinutes: 600 }).expect(403);
      const log = await db.query(`SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'planning_limit.updated'`, [A.accountId]);
      expect(log.rowCount).toBe(1);
    });

    it('işletme kuralından geniş değer ve tutarsız değer reddedilir', async () => {
      const wide = await api(mgr).put(`/planning/limits/people/${mehmet.membershipId}`).send({ weeklyMaxMinutes: 60 * 60 }).expect(400);
      expect(wide.body.code).toBe('PLANNING_LIMIT_INVALID');
      expect((await api(mgr).put(`/planning/limits/people/${mehmet.membershipId}`).send({ minRestHours: 5 }).expect(400)).body.message).toContain('En az dinlenme');
      await api(mgr).put(`/planning/limits/people/${mehmet.membershipId}`).send({ weeklyTargetMinutes: 1500, weeklyMaxMinutes: 1200 }).expect(400);
      await api(mgr).put(`/planning/limits/people/${mehmet.membershipId}`).send({ workDays: [8] }).expect(400);
      const otherStation = (await api(B, B).post('/planning/stations').send({ businessId: B.businessId, name: 'Yabancı' }).expect(201)).body.id;
      await api(mgr).put(`/planning/limits/people/${mehmet.membershipId}`).send({ stationIds: [otherStation] }).expect(400);
    });

    it('rol sınırı: yalnızca hesap genelinde yetkili düzenler; kişi sınırı önce gelir', async () => {
      const roles = await api(A).get('/planning/limits/roles').expect(200);
      expect(roles.body.canEdit).toBe(true);
      const staffRole = roles.body.roles.find((r: any) => r.name === 'Personel');
      const mgrRoles = await api(mgr).get('/planning/limits/roles').expect(200);
      expect(mgrRoles.body.canEdit).toBe(false);
      await api(mgr).put(`/planning/limits/roles/${staffRole.id}`).send({ weeklyMaxMinutes: 30 * 60 }).expect(403);
      await api(A).put(`/planning/limits/roles/${staffRole.id}`).send({ weeklyMaxMinutes: 30 * 60, maxConsecutiveDays: 5 }).expect(200);
      const m = await api(mgr).get(`/planning/limits/people/${mehmet.membershipId}`).expect(200);
      expect(m.body.effective).toMatchObject({ weeklyMaxMinutes: { value: 1800, source: 'ROLE' }, maxConsecutiveDays: { value: 5, source: 'ROLE' } });
      const a = await api(mgr).get(`/planning/limits/people/${ayse.membershipId}`).expect(200);
      expect(a.body.effective.weeklyMaxMinutes).toEqual({ value: 1200, source: 'PERSON' });
      expect(a.body.effective.maxConsecutiveDays).toEqual({ value: 5, source: 'ROLE' });
      // Boş kayıt gönderilince rol sınırı silinir.
      await api(A).put(`/planning/limits/roles/${staffRole.id}`).send({}).expect(200);
      const after = await api(mgr).get(`/planning/limits/people/${mehmet.membershipId}`).expect(200);
      expect(after.body.effective.weeklyMaxMinutes.source).toBe('BUSINESS');
    });

    it('vardiya yazarken günlük sınır ve çalışma günü uyarı verir; haftalık özet kişi sınırını kullanır', async () => {
      const thursday = addDays(WEEK, 3);
      const res = await api(mgr)
        .post('/shifts/check')
        .send({ branchId: A.branchId, membershipId: ayse.membershipId, startsAt: ist(thursday, '08:00'), endsAt: ist(thursday, '18:00') })
        .expect(200);
      const kinds = res.body.issues.map((i: any) => i.kind);
      expect(kinds).toEqual(expect.arrayContaining(['DAILY_HOURS', 'WORK_DAY']));
      expect(res.body.blocked).toBe(false);
      const week = await api(mgr).get('/shifts/week-summary').query({ branchId: A.branchId, weekStart: WEEK }).expect(200);
      const p = week.body.people.find((x: any) => x.membershipId === ayse.membershipId);
      expect(p).toMatchObject({ limitMinutes: 1200, limitSource: 'PERSON', targetMinutes: 960, workMode: 'PART_TIME' });
    });

    it('başka hesap sınırları göremez ve değiştiremez', async () => {
      await api(B, B).get(`/planning/limits/people/${ayse.membershipId}`).expect(404);
      await api(B, B).put(`/planning/limits/people/${ayse.membershipId}`).send({ weeklyMaxMinutes: 600 }).expect(404);
      await api(A).get(`/planning/limits/people/${bStaff.membershipId}`).expect(404);
      const roles = await api(B, B).get('/planning/limits/roles').expect(200);
      expect(roles.body.roles.every((r: any) => r.limits === null)).toBe(true);
    });
  });

  describe('kural tabanlı vardiya önerisi', () => {
    let preview: any;
    let runId: string;

    beforeAll(async () => {
      await api(A).post('/planning/quick-shifts').send({ businessId: A.businessId, name: 'Sabah', startMinute: 9 * 60, endMinute: 17 * 60 }).expect(201);
      await api(A).post('/planning/staffing-rules').send({ branchId: A.branchId, startMinute: 10 * 60, endMinute: 14 * 60, minPeople: 2 }).expect(201);
    });

    it('önizleme kadro açığını kurallara uyarak kapatır; hiçbir şey yazmaz', async () => {
      const res = await api(mgr).post('/shift-suggestions/preview').send({ branchId: A.branchId, weekStart: WEEK, fillTargets: false }).expect(200);
      preview = res.body;
      expect(preview.counts).toMatchObject({ staffingRules: 1, quickShifts: 1 });
      expect(preview.items.length).toBe(14);
      expect(preview.items.every((i: any) => i.kind === 'STAFFING' && i.start === '09:00' && i.end === '17:00')).toBe(true);
      // Ayşe yalnızca Pzt-Çar çalışabilir.
      expect(preview.items.filter((i: any) => i.membershipId === ayse.membershipId).every((i: any) => i.weekday <= 3)).toBe(true);
      expect(preview.items[0].reasons.length).toBeGreaterThan(0);
      expect(typeof preview.summary).toBe('string');
      const shifts = await db.query('SELECT 1 FROM shifts WHERE account_id = $1', [A.accountId]);
      expect(shifts.rowCount).toBe(0);
      await api(mgr).post('/shift-suggestions/preview').send({ branchId: A.branchId, weekStart: addDays(WEEK, 1) }).expect(400);
    });

    it('yetki: personel öneremez; başka şubenin müdürü göremez', async () => {
      await api(ayse).post('/shift-suggestions/preview').send({ branchId: A.branchId, weekStart: WEEK }).expect(403);
      await api(kmgr).post('/shift-suggestions/preview').send({ branchId: A.branchId, weekStart: WEEK }).expect(404);
      await api(B, B).post('/shift-suggestions/preview').send({ branchId: A.branchId, weekStart: WEEK }).expect(404);
    });

    it('uygula: seçilenler vardiya olur, sessiz yazılır; çakışan öneri reddedilir', async () => {
      const picked = preview.items.slice(0, 4).map((i: any) => ({ membershipId: i.membershipId, startsAt: i.startsAt, endsAt: i.endsAt, label: i.label }));
      const res = await api(mgr).post('/shift-suggestions/apply').send({ branchId: A.branchId, weekStart: WEEK, items: picked }).expect(201);
      expect(res.body).toMatchObject({ created: 4, notified: false });
      runId = res.body.id;
      const shifts = await db.query('SELECT note FROM shifts WHERE account_id = $1', [A.accountId]);
      expect(shifts.rowCount).toBe(4);
      expect(shifts.rows[0].note).toBe('Sabah');
      const notes = (await api(ayse).get('/notifications?limit=50').expect(200)).body.items.filter((n: any) => n.kind === 'SHIFT_ASSIGNED');
      expect(notes).toHaveLength(0);
      // Aynı önerileri ikinci kez uygulamak çakışma.
      const again = await api(mgr).post('/shift-suggestions/apply').send({ branchId: A.branchId, weekStart: WEEK, items: picked.slice(0, 1) }).expect(409);
      expect(again.body.code).toBe('SUGGESTION_CONFLICT');
      expect((await db.query('SELECT 1 FROM shifts WHERE account_id = $1', [A.accountId])).rowCount).toBe(4);
      // Yeni önizleme yazılanları hesaba katar.
      const fresh = await api(mgr).post('/shift-suggestions/preview').send({ branchId: A.branchId, weekStart: WEEK, fillTargets: false }).expect(200);
      expect(fresh.body.items.length).toBe(10);
    });

    it('geçersiz öneriler reddedilir', async () => {
      const i = preview.items[5];
      await api(mgr).post('/shift-suggestions/apply').send({ branchId: A.branchId, weekStart: WEEK, items: [] }).expect(400);
      await api(mgr).post('/shift-suggestions/apply').send({ branchId: A.branchId, weekStart: WEEK, items: [{ ...i, membershipId: bStaff.membershipId, reasons: undefined }] }).expect(400);
      const past = ist(istDay(-2), '09:00');
      await api(mgr)
        .post('/shift-suggestions/apply')
        .send({ branchId: A.branchId, weekStart: WEEK, items: [{ membershipId: i.membershipId, startsAt: past, endsAt: ist(istDay(-2), '17:00') }] })
        .expect(400);
      const nextWeek = addDays(WEEK, 8);
      await api(mgr)
        .post('/shift-suggestions/apply')
        .send({ branchId: A.branchId, weekStart: WEEK, items: [{ membershipId: i.membershipId, startsAt: ist(nextWeek, '09:00'), endsAt: ist(nextWeek, '17:00') }] })
        .expect(400);
    });

    it('bildirimli uygulama ve tek adımda geri alma', async () => {
      const fresh = await api(mgr).post('/shift-suggestions/preview').send({ branchId: A.branchId, weekStart: WEEK, fillTargets: false }).expect(200);
      const mine = fresh.body.items.filter((i: any) => i.membershipId === zeynep.membershipId).slice(0, 2);
      expect(mine.length).toBe(2);
      const res = await api(mgr)
        .post('/shift-suggestions/apply')
        .send({ branchId: A.branchId, weekStart: WEEK, notify: true, items: mine.map((i: any) => ({ membershipId: i.membershipId, startsAt: i.startsAt, endsAt: i.endsAt })) })
        .expect(201);
      const notes = (await api(zeynep).get('/notifications?limit=50').expect(200)).body.items.filter((n: any) => n.kind === 'SHIFT_ASSIGNED');
      expect(notes).toHaveLength(1);
      expect(notes[0].title).toBe('2 yeni vardiya');
      const runs = await api(mgr).get(`/shift-suggestions?branchId=${A.branchId}&weekStart=${WEEK}`).expect(200);
      expect(runs.body.map((r: any) => r.canUndo)).toEqual([true, false]);
      expect(runs.body[0]).toMatchObject({ shiftCount: 2, notified: true, createdByName: 'Müdür Merkez' });
      // Eski uygulama geri alınamaz.
      await api(mgr).post(`/shift-suggestions/${runId}/undo`).expect(409);
      // Kişi bir vardiyayı değiştirdiyse o vardiya korunur.
      const ids = (await db.query('SELECT shift_ids FROM shift_suggestion_runs WHERE id = $1', [res.body.id])).rows[0].shift_ids;
      await db.query(`UPDATE shifts SET ends_at = ends_at - interval '1 hour' WHERE id = $1`, [ids[0]]);
      const undo = await api(mgr).post(`/shift-suggestions/${res.body.id}/undo`).expect(200);
      expect(undo.body).toEqual({ id: res.body.id, removed: 1, kept: 1 });
      const cancelled = (await api(zeynep).get('/notifications?limit=50').expect(200)).body.items.filter((n: any) => n.kind === 'SHIFT_CANCELLED');
      expect(cancelled).toHaveLength(1);
      await api(mgr).post(`/shift-suggestions/${res.body.id}/undo`).expect(409);
      const after = await api(mgr).get(`/shift-suggestions?branchId=${A.branchId}`).expect(200);
      expect(after.body[0]).toMatchObject({ status: 'UNDONE', removed: 1, kept: 1, undoneByName: 'Müdür Merkez' });
      expect(after.body[1].canUndo).toBe(true);
      const actions = await db.query(`SELECT action FROM audit_logs WHERE account_id = $1 AND action LIKE 'shift_suggestion.%'`, [A.accountId]);
      expect(actions.rows.map((r) => r.action).sort()).toEqual(['shift_suggestion.applied', 'shift_suggestion.applied', 'shift_suggestion.undone']);
    });

    it('başka hesap uygulamaları göremez ve geri alamaz', async () => {
      await api(B, B).get(`/shift-suggestions?branchId=${A.branchId}`).expect(404);
      await api(B, B).post(`/shift-suggestions/${runId}/undo`).expect(404);
      await api(kmgr).post(`/shift-suggestions/${runId}/undo`).expect(404);
      await api(B, B)
        .post('/shift-suggestions/apply')
        .send({ branchId: A.branchId, weekStart: WEEK, items: [{ membershipId: ayse.membershipId, startsAt: ist(addDays(WEEK, 4), '09:00'), endsAt: ist(addDays(WEEK, 4), '17:00') }] })
        .expect(404);
      const status = (await db.query('SELECT status FROM shift_suggestion_runs WHERE id = $1', [runId])).rows[0].status;
      expect(status).toBe('APPLIED');
    });

    it('haftalık hedefi doldurma', async () => {
      const res = await api(mgr).post('/shift-suggestions/preview').send({ branchId: A.branchId, weekStart: addDays(WEEK, 7) }).expect(200);
      const target = res.body.people.find((p: any) => p.membershipId === ayse.membershipId);
      expect(target.targetMinutes).toBe(960);
      expect(target.suggestedMinutes).toBeGreaterThanOrEqual(960);
      expect(target.suggestedMinutes).toBeLessThanOrEqual(1200);
    });
  });
});
