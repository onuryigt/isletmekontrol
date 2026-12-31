/**
 * Taslak vardiyalar ve "Tümünü onayla"; geçmişten şablon üretme.
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';

import { addDays, localParts } from '../src/workforce/availability';
import { mondayOf } from '../src/workforce/shift-template';
import { as, createTestApp, signup, SignedUp, uniqueEmail } from './helpers';

const TZ = 'Europe/Istanbul';

interface Person {
  token: string;
  membershipId: string;
}

/** İstanbul saatiyle gün + saat → ISO. */
const at = (day: string, hm: string) => new Date(`${day}T${hm}:00+03:00`).toISOString();

describe('taslak vardiyalar', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let ayse: Person;
  let mehmet: Person;
  let mgr: Person;
  let thisMonday: string;
  let week1: string;
  let week2: string;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const weekRange = (week: string) => ({ branchId: A.branchId, from: at(week, '00:00'), to: at(addDays(week, 7), '00:00') });

  async function invite(roleName: string, units: object[], name: string): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('taslak'), roleId: role.id, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }

  async function myShifts(p: Person, week: string) {
    const res = await api(p).get('/shifts').query({ from: at(week, '00:00'), to: at(addDays(week, 7), '00:00') }).expect(200);
    return res.body as { id: string; membershipId: string; startsAt: string }[];
  }

  async function notes(p: Person) {
    const res = await api(p).get('/notifications?limit=20').expect(200);
    return (Array.isArray(res.body) ? res.body : res.body.items) as { kind: string; title: string; body: string }[];
  }

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Taslak Kafe');
    B = await signup(app, 'Öteki Kafe');
    ayse = await invite('Personel', [{ branchId: A.branchId }], 'Ayşe Yılmaz');
    mehmet = await invite('Personel', [{ branchId: A.branchId }], 'Mehmet Demir');
    mgr = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Müdür Ali');
    thisMonday = mondayOf(localParts(new Date(), TZ).day);
    week1 = addDays(thisMonday, 7);
    week2 = addDays(thisMonday, 14);
  });
  afterAll(() => app.close());

  describe('taslak kurma', () => {
    it('taslak yazar; personel görmez, bildirim gitmez', async () => {
      const a = await api(mgr)
        .post('/shift-drafts')
        .send({ branchId: A.branchId, membershipId: ayse.membershipId, startsAt: at(addDays(week1, 2), '09:00'), endsAt: at(addDays(week1, 2), '17:00'), note: 'Kasa' })
        .expect(201);
      expect(a.body).toMatchObject({ personName: 'Ayşe Yılmaz', note: 'Kasa' });
      await api(mgr)
        .post('/shift-drafts')
        .send({ branchId: A.branchId, membershipId: ayse.membershipId, startsAt: at(addDays(week1, 3), '09:00'), endsAt: at(addDays(week1, 3), '17:00') })
        .expect(201);

      const list = await api(mgr).get('/shift-drafts').query(weekRange(week1)).expect(200);
      expect(list.body).toHaveLength(2);
      expect(await myShifts(ayse, week1)).toHaveLength(0);
      expect((await notes(ayse)).filter((n) => n.kind === 'SHIFT_ASSIGNED')).toHaveLength(0);
    });

    it('aynı kişiye çakışan ikinci taslağı reddeder', async () => {
      const res = await api(mgr)
        .post('/shift-drafts')
        .send({ branchId: A.branchId, membershipId: ayse.membershipId, startsAt: at(addDays(week1, 2), '12:00'), endsAt: at(addDays(week1, 2), '20:00') })
        .expect(409);
      expect(res.body.code).toBe('SHIFT_CONFLICT');
    });

    it('personel ve başka hesap taslaklara erişemez', async () => {
      await api(ayse).get('/shift-drafts').query(weekRange(week1)).expect(403);
      // Başka hesabın sahibi kendi hesabından bu şubeyi göremez (RLS).
      await api(B, B).get('/shift-drafts').query(weekRange(week1)).expect(404);
      await api(B).get('/shift-drafts').query(weekRange(week1)).expect(403);
    });

    it('taslağı düzenler ve siler', async () => {
      const d = await api(mgr)
        .post('/shift-drafts')
        .send({ branchId: A.branchId, membershipId: mehmet.membershipId, startsAt: at(addDays(week1, 4), '10:00'), endsAt: at(addDays(week1, 4), '18:00') })
        .expect(201);
      const u = await api(mgr).patch(`/shift-drafts/${d.body.id}`).send({ endsAt: at(addDays(week1, 4), '16:00') }).expect(200);
      expect(u.body.endsAt).toBe(at(addDays(week1, 4), '16:00'));
      await api(mgr).delete(`/shift-drafts/${d.body.id}`).expect(200);
      expect((await api(mgr).get('/shift-drafts').query(weekRange(week1)).expect(200)).body).toHaveLength(2);
    });
  });

  describe('tümünü onayla', () => {
    it('engeli olanı atlar, ötekileri yayınlar ve kişiye tek bildirim gönderir', async () => {
      // Mehmet için taslak; sonra aynı saatlere onaylı vardiya yazılır, taslak artık çakışır.
      await api(mgr)
        .post('/shift-drafts')
        .send({ branchId: A.branchId, membershipId: mehmet.membershipId, startsAt: at(addDays(week1, 5), '10:00'), endsAt: at(addDays(week1, 5), '18:00') })
        .expect(201);
      await api(mgr)
        .post('/shifts')
        .send({ branchId: A.branchId, membershipId: mehmet.membershipId, startsAt: at(addDays(week1, 5), '12:00'), endsAt: at(addDays(week1, 5), '20:00'), allowWarnings: true })
        .expect(201);

      // Önce ne olacağı: aynı sonuç, ama hiçbir şey yazılmaz ve bildirim gitmez.
      await api(A).post('/planning/staffing-rules').send({ branchId: A.branchId, weekday: 3, startMinute: 600, endMinute: 720, minPeople: 2 }).expect(201);
      const preview = (await api(mgr).post('/shift-drafts/approve-preview').send(weekRange(week1)).expect(200)).body;
      expect(preview).toMatchObject({
        weekStart: week1, shifts: 2, openShifts: 0, sources: { MANUAL: 2 }, warned: [],
        people: [{ membershipId: ayse.membershipId, personName: 'Ayşe Yılmaz', shifts: 2, minutes: 960 }],
        skipped: [{ personName: 'Mehmet Demir' }],
        before: { plannedMinutes: 480 }, after: { weekStart: week1, totals: { plannedMinutes: 1440 } },
        gaps: [{ day: addDays(week1, 2), start: '10:00', end: '12:00', required: 2, before: 0, planned: 1 }],
      });
      expect(preview.draftIds).toHaveLength(3);
      expect((await api(mgr).get('/shift-drafts').query(weekRange(week1)).expect(200)).body).toHaveLength(3);
      expect(await myShifts(ayse, week1)).toHaveLength(0);
      expect((await notes(ayse)).filter((n) => n.kind === 'SHIFT_ASSIGNED')).toHaveLength(0);
      await api(ayse).post('/shift-drafts/approve-preview').send(weekRange(week1)).expect(403);
      await api(B, B).post('/shift-drafts/approve-preview').send(weekRange(week1)).expect(404);
      // Yalnız gözden geçirilen taslaklar: listede olmayan taslak yerinde kalır.
      expect((await api(mgr).post('/shift-drafts/approve').send({ ...weekRange(week1), draftIds: [] }).expect(200)).body).toMatchObject({ approved: 0, skipped: [] });

      // Önizlemeden sonra değiştirilen taslak görülmeden yayınlanmaz.
      const send = (stamp: string) => api(mgr).post('/shift-drafts/approve').send({ ...weekRange(week1), draftIds: preview.draftIds, stamp });
      await api(mgr).patch(`/shift-drafts/${preview.draftIds[0]}`).send({ note: 'Yeni not' }).expect(200);
      expect((await send(preview.stamp).expect(409)).body.code).toBe('DRAFTS_CHANGED');
      // Cihazın saati şubeden iki saat ileride: aralık pazar akşamı başlar, hafta aynıdır.
      const shifted = (x: string) => new Date(Date.parse(x) - 2 * 3_600_000).toISOString();
      const w = weekRange(week1);
      const again = (await api(mgr).post('/shift-drafts/approve-preview').send({ ...w, from: shifted(w.from), to: shifted(w.to) }).expect(200)).body;
      expect(again.weekStart).toBe(week1);

      const res = await send(again.stamp).expect(200);
      expect(res.body.approved).toBe(2);
      expect(res.body.people).toBe(1);
      expect(res.body.skipped).toHaveLength(1);
      expect(res.body.skipped[0]).toMatchObject({ personName: 'Mehmet Demir' });
      expect(res.body.skipped[0].reason).toBeTruthy();

      expect(await myShifts(ayse, week1)).toHaveLength(2);
      const left = await api(mgr).get('/shift-drafts').query(weekRange(week1)).expect(200);
      expect(left.body.map((d: any) => d.personName)).toEqual(['Mehmet Demir']);
      const assigned = (await notes(ayse)).filter((n) => n.kind === 'SHIFT_ASSIGNED');
      expect(assigned).toHaveLength(1);
      expect(assigned[0].title).toBe('2 yeni vardiya');
    });

    it('listede istenirse taslağın güncel engel ve uyarılarını döndürür', async () => {
      // Mehmet'in kalan taslağı sonradan yazılan onaylı vardiyayla çakışıyor.
      const plain = await api(mgr).get('/shift-drafts').query(weekRange(week1)).expect(200);
      expect(plain.body[0]).not.toHaveProperty('issues');
      const res = await api(mgr)
        .get('/shift-drafts')
        .query({ ...weekRange(week1), withIssues: 'true' })
        .expect(200);
      expect(res.body).toHaveLength(1);
      const issues = res.body[0].issues as { kind: string; severity: string; message: string }[];
      expect(issues.find((i) => i.kind === 'OVERLAP')).toMatchObject({ severity: 'BLOCK' });
      expect(issues.every((i) => typeof i.message === 'string' && i.message.length > 0)).toBe(true);
      await api(mgr)
        .get('/shift-drafts')
        .query({ ...weekRange(week1), withIssues: 'evet' })
        .expect(400);
    });

    it('aralığı silmek kalan taslakları kaldırır, vardiyalara dokunmaz', async () => {
      const res = await api(mgr).post('/shift-drafts/discard').send(weekRange(week1)).expect(200);
      expect(res.body.discarded).toBe(1);
      expect(await myShifts(ayse, week1)).toHaveLength(2);
    });
  });

  describe('haftayı taslak olarak kopyala', () => {
    it('onaylı haftayı taslağa çevirir; çakışanı atlar', async () => {
      // Hedef haftada Ayşe'nin Çarşamba'sı zaten dolu.
      await api(mgr)
        .post('/shifts')
        .send({ branchId: A.branchId, membershipId: ayse.membershipId, startsAt: at(addDays(week2, 2), '08:00'), endsAt: at(addDays(week2, 2), '12:00'), allowWarnings: true })
        .expect(201);
      const res = await api(mgr).post('/shift-drafts/copy-week').send({ branchId: A.branchId, fromWeek: week1, weekStart: week2 }).expect(201);
      // Kaynak: Ayşe Çar + Per, Mehmet Cmt.
      expect(res.body.created).toBe(2);
      expect(res.body.skipped).toHaveLength(1);
      const drafts = await api(mgr).get('/shift-drafts').query(weekRange(week2)).expect(200);
      expect(drafts.body.map((d: any) => [d.personName, d.startsAt])).toEqual([
        ['Ayşe Yılmaz', at(addDays(week2, 3), '09:00')],
        ['Mehmet Demir', at(addDays(week2, 5), '12:00')],
      ]);
      // Personel taslağı görmez.
      expect(await myShifts(ayse, week2)).toHaveLength(1);
    });

    it('aynı haftaya ya da Pazartesi olmayan güne kopyalamaz', async () => {
      await api(mgr).post('/shift-drafts/copy-week').send({ branchId: A.branchId, fromWeek: week1, weekStart: week1 }).expect(400);
      await api(mgr).post('/shift-drafts/copy-week').send({ branchId: A.branchId, fromWeek: week1, weekStart: addDays(week2, 1) }).expect(400);
    });
  });

  it('önizleme taslakları birbiriyle toplar: haftalık sınır ancak hepsi yazılınca aşılır', async () => {
    const week = addDays(thisMonday, 21);
    for (let i = 0; i < 6; i++)
      await api(mgr).post('/shift-drafts').send({ branchId: A.branchId, membershipId: ayse.membershipId, startsAt: at(addDays(week, i), '09:00'), endsAt: at(addDays(week, i), '18:00') }).expect(201);
    const all = (await api(mgr).post('/shift-drafts/approve-preview').send(weekRange(week)).expect(200)).body;
    const weekly = all.warned.filter((w: any) => w.issues.some((i: any) => i.kind === 'WEEKLY_HOURS'));
    expect(weekly.map((w: any) => w.startsAt)).toEqual([at(addDays(week, 5), '09:00')]);
    expect(all.after.people.find((p: any) => p.membershipId === ayse.membershipId)).toMatchObject({ weekMinutes: 3240, overLimit: true });
    const draftIds = all.draftIds.filter((id: string) => id !== weekly[0].id);
    const kept = (await api(mgr).post('/shift-drafts/approve-preview').send({ ...weekRange(week), draftIds }).expect(200)).body;
    expect(kept).toMatchObject({ shifts: 5, after: { totals: { overLimit: 0 } } });
    await api(mgr).post('/shift-drafts/discard').send(weekRange(week)).expect(200);
  });

  describe('geçmişten şablon', () => {
    it('haftaların en az yarısında tekrarlanan satırları alır, tekil vardiyayı almaz', async () => {
      const w = [35, 42, 49].map((n) => addDays(thisMonday, n));
      const put = (p: Person, day: string, s: string, e: string) =>
        api(mgr).post('/shifts').send({ branchId: A.branchId, membershipId: p.membershipId, startsAt: at(day, s), endsAt: at(day, e), allowWarnings: true }).expect(201);
      // Mehmet Pazartesi 09-17: 3 haftanın 2'sinde (eşik 2) → girer.
      await put(mehmet, w[0], '09:00', '17:00');
      await put(mehmet, w[2], '09:00', '17:00');
      // Ayşe Salı 10-18: yalnız bir hafta → girmez.
      await put(ayse, addDays(w[1], 1), '10:00', '18:00');

      const preview = await api(mgr)
        .post('/shift-templates/from-history')
        .send({ branchId: A.branchId, name: 'Düzenli plan', weeks: 3, lastWeek: w[2], preview: true })
        .expect(200);
      expect(preview.body).toMatchObject({ saved: false, firstWeek: w[0], lastWeek: w[2], threshold: 2 });
      expect(preview.body.slots).toEqual([{ weekday: 1, start: '09:00', end: '17:00', membershipId: mehmet.membershipId, personName: 'Mehmet Demir', label: null, weeksSeen: 2 }]);

      const saved = await api(mgr)
        .post('/shift-templates/from-history')
        .send({ branchId: A.branchId, name: 'Düzenli plan', weeks: 3, lastWeek: w[2] })
        .expect(200);
      expect(saved.body.saved).toBe(true);
      expect(saved.body.template).toMatchObject({ name: 'Düzenli plan', shiftCount: 1 });
    });

    it('tekrarlanan vardiya yoksa kaydetmez; hafta sayısı 2–13 olmalı', async () => {
      const far = addDays(thisMonday, 7 * 20);
      await api(mgr).post('/shift-templates/from-history').send({ branchId: A.branchId, name: 'Boş', weeks: 4, lastWeek: far }).expect(400);
      await api(mgr).post('/shift-templates/from-history').send({ branchId: A.branchId, name: 'Boş', weeks: 1 }).expect(400);
      await api(ayse).post('/shift-templates/from-history').send({ branchId: A.branchId, name: 'Boş', weeks: 4 }).expect(403);
    });
  });
});
