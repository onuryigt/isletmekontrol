/**
 * Personel müsaitliği ve açık vardiyalar (25. aşama).
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';

import { isoWeekday, localParts } from '../src/workforce/availability';
import { as, createTestApp, signup, SignedUp, uniqueEmail } from './helpers';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const TZ = 'Europe/Istanbul';

interface Person {
  token: string;
  membershipId: string;
}

/** Bugünden `days` gün sonra, İstanbul saatiyle `hour`'da başlayan `len` saatlik aralık. */
function slot(days: number, hour: number, len = 8) {
  const d = new Date(Date.now() + days * DAY);
  d.setUTCHours(hour - 3, 0, 0, 0);
  return { startsAt: d.toISOString(), endsAt: new Date(d.getTime() + len * HOUR).toISOString() };
}
const dayOf = (iso: string) => localParts(new Date(iso), TZ).day;

describe('müsaitlik ve açık vardiyalar', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let ayse: Person;
  let mehmet: Person;
  let zeynep: Person; // başka şubede
  let mgr: Person;
  let kadikoyId: string;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);

  async function invite(roleName: string, units: object[], name: string): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('musait'), roleId: role.id, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }

  async function latest(p: Person) {
    const res = await api(p).get('/notifications?limit=10').expect(200);
    const items = Array.isArray(res.body) ? res.body : res.body.items;
    return items as { kind: string; title: string; entityType: string; entityId: string }[];
  }

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Müsaitlik Kafe');
    B = await signup(app, 'Başka Kafe');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    ayse = await invite('Personel', [{ branchId: A.branchId }], 'Ayşe Yılmaz');
    mehmet = await invite('Personel', [{ branchId: A.branchId }], 'Mehmet Demir');
    zeynep = await invite('Personel', [{ branchId: kadikoyId }], 'Zeynep Kaya');
    mgr = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Müdür Ali');
  });
  afterAll(() => app.close());

  describe('personelin müsaitliği', () => {
    it('haftalık müsaitliği kaydeder ve bütünüyle değiştirir', async () => {
      const first = await api(ayse)
        .put('/availability/mine/weekly')
        .send({
          slots: [
            { weekday: 1, start: '09:00', end: '17:00', kind: 'AVAILABLE' },
            { weekday: 3, start: '00:00', end: '24:00', kind: 'UNAVAILABLE', note: 'okul' },
          ],
        })
        .expect(200);
      expect(first.body.weekly).toEqual([
        expect.objectContaining({ weekday: 1, date: null, start: '09:00', end: '17:00', kind: 'AVAILABLE', note: null }),
        expect.objectContaining({ weekday: 3, start: '00:00', end: '24:00', kind: 'UNAVAILABLE', note: 'okul' }),
      ]);
      const second = await api(ayse).put('/availability/mine/weekly').send({ slots: [{ weekday: 2, start: '10:00', end: '14:00', kind: 'AVAILABLE' }] }).expect(200);
      expect(second.body.weekly).toHaveLength(1);
      expect(second.body.weekly[0]).toMatchObject({ weekday: 2 });
      await api(ayse).put('/availability/mine/weekly').send({ slots: [] }).expect(200);
      expect((await api(ayse).get('/availability/mine').expect(200)).body).toEqual({ weekly: [], dates: [] });
    });

    it('hatalı ve çakışan aralıkları reddeder', async () => {
      await api(ayse)
        .put('/availability/mine/weekly')
        .send({ slots: [{ weekday: 1, start: '09:00', end: '13:00', kind: 'AVAILABLE' }, { weekday: 1, start: '12:00', end: '18:00', kind: 'UNAVAILABLE' }] })
        .expect(400);
      await api(ayse).put('/availability/mine/weekly').send({ slots: [{ weekday: 8, start: '09:00', end: '13:00', kind: 'AVAILABLE' }] }).expect(400);
      await api(ayse).put('/availability/mine/weekly').send({ slots: [{ weekday: 1, start: '13:00', end: '09:00', kind: 'AVAILABLE' }] }).expect(400);
      await api(ayse).put('/availability/mine/weekly').send({ slots: [{ weekday: 1, start: '9:00', end: '13:00', kind: 'AVAILABLE' }] }).expect(400);
      await api(ayse).post('/availability/mine/dates').send({ date: '2020-01-01', start: '00:00', end: '24:00', kind: 'UNAVAILABLE' }).expect(400);
    });

    it('tek seferlik kayıt ekler, çakışanı reddeder, siler', async () => {
      const date = dayOf(slot(10, 12).startsAt);
      const res = await api(ayse).post('/availability/mine/dates').send({ date, start: '00:00', end: '24:00', kind: 'UNAVAILABLE', note: 'düğün' }).expect(201);
      expect(res.body.dates).toEqual([expect.objectContaining({ date, weekday: null, start: '00:00', end: '24:00', kind: 'UNAVAILABLE', note: 'düğün' })]);
      await api(ayse).post('/availability/mine/dates').send({ date, start: '10:00', end: '12:00', kind: 'AVAILABLE' }).expect(409);
      // Başkası silemez.
      await api(mehmet).delete(`/availability/mine/${res.body.dates[0].id}`).expect(404);
      const after = await api(ayse).delete(`/availability/mine/${res.body.dates[0].id}`).expect(200);
      expect(after.body.dates).toEqual([]);
    });

    it('başka hesaptan görünmez', async () => {
      await api(ayse).put('/availability/mine/weekly').send({ slots: [{ weekday: 5, start: '09:00', end: '12:00', kind: 'AVAILABLE' }] }).expect(200);
      expect((await api(B, B).get('/availability/mine').expect(200)).body.weekly).toEqual([]);
      await api(ayse).put('/availability/mine/weekly').send({ slots: [] }).expect(200);
    });
  });

  describe('vardiya planında müsaitlik', () => {
    it('yönetici şubesinin günlük müsaitliğini görür; personel göremez', async () => {
      const s = slot(14, 9);
      const date = dayOf(s.startsAt);
      const wd = isoWeekday(date);
      await api(mehmet).put('/availability/mine/weekly').send({ slots: [{ weekday: wd, start: '09:00', end: '13:00', kind: 'AVAILABLE' }] }).expect(200);
      await api(mehmet).post('/availability/mine/dates').send({ date, start: '18:00', end: '24:00', kind: 'UNAVAILABLE' }).expect(201);
      const res = await api(mgr).get(`/availability?branchId=${A.branchId}&from=${date}&to=${date}`).expect(200);
      const m = res.body.people.find((p: any) => p.membershipId === mehmet.membershipId);
      expect(m).toMatchObject({ fullName: 'Mehmet Demir', hasWeekly: true });
      // O tarihteki tek seferlik kayıt haftalığın yerine geçer.
      expect(m.days).toEqual([{ date, source: 'DATE', slots: [expect.objectContaining({ start: '18:00', end: '24:00', kind: 'UNAVAILABLE' })] }]);
      expect(res.body.people.map((p: any) => p.fullName)).not.toContain('Zeynep Kaya');
      await api(ayse).get(`/availability?branchId=${A.branchId}&from=${date}&to=${date}`).expect(403);
      await api(mgr).get(`/availability?branchId=${kadikoyId}&from=${date}&to=${date}`).expect(403);
      await api(mgr).get(`/availability?branchId=${A.branchId}&from=${date}&to=2099-01-01`).expect(400);
    });

    it('uygun olmayan kişiye vardiya yazarken onay ister; onayla yazılır ve plan uyarıyı gösterir', async () => {
      const s = slot(21, 14, 6); // 14:00–20:00
      const wd = isoWeekday(dayOf(s.startsAt));
      await api(ayse).put('/availability/mine/weekly').send({ slots: [{ weekday: wd, start: '16:00', end: '24:00', kind: 'UNAVAILABLE', note: 'ders' }] }).expect(200);
      const blocked = await api(mgr).post('/shifts').send({ branchId: A.branchId, membershipId: ayse.membershipId, ...s }).expect(409);
      expect(blocked.body).toMatchObject({ code: 'AVAILABILITY', availability: { status: 'UNAVAILABLE' } });
      expect(blocked.body.message).toContain('Ayşe Yılmaz');
      expect(blocked.body.message).toContain('16:00–24:00 uygun olmadığını bildirdi. Not: ders');
      const ok = await api(mgr).post('/shifts').send({ branchId: A.branchId, membershipId: ayse.membershipId, ...s, allowUnavailable: true }).expect(201);
      expect(ok.body.availability).toMatchObject({ status: 'UNAVAILABLE' });
      const plan = await api(mgr).get(`/shifts?branchId=${A.branchId}&from=${s.startsAt}&to=${s.endsAt}`).expect(200);
      expect(plan.body.find((x: any) => x.id === ok.body.id).availability).toMatchObject({ status: 'UNAVAILABLE' });
      // Personel kendi planında müsaitlik bilgisi görmez.
      const own = await api(ayse).get(`/shifts?from=${s.startsAt}&to=${s.endsAt}`).expect(200);
      expect(own.body.find((x: any) => x.id === ok.body.id).availability).toBeUndefined();
      // Yalnız not değişince yeniden onay istenmez; saat değişince istenir.
      await api(mgr).patch(`/shifts/${ok.body.id}`).send({ note: 'not' }).expect(200);
      const later = slot(21, 15, 6);
      await api(mgr).patch(`/shifts/${ok.body.id}`).send(later).expect(409);
      // Uygun saate çekilince onaysız geçer.
      const morning = slot(21, 8, 6);
      const moved = await api(mgr).patch(`/shifts/${ok.body.id}`).send(morning).expect(200);
      expect(moved.body.availability).toMatchObject({ status: 'OK' });
    });

    it('bildirilen uygun saatlerin dışını da sorar; kayıt yoksa sormaz', async () => {
      const s = slot(22, 9, 8); // 09:00–17:00
      const wd = isoWeekday(dayOf(s.startsAt));
      await api(mehmet).put('/availability/mine/weekly').send({ slots: [{ weekday: wd, start: '09:00', end: '13:00', kind: 'AVAILABLE' }] }).expect(200);
      const res = await api(mgr).post('/shifts').send({ branchId: A.branchId, membershipId: mehmet.membershipId, ...s }).expect(409);
      expect(res.body).toMatchObject({ code: 'AVAILABILITY', availability: { status: 'OUTSIDE' } });
      const ok = await api(mgr).post('/shifts').send({ branchId: A.branchId, membershipId: mehmet.membershipId, ...slot(22, 9, 4) }).expect(201);
      expect(ok.body.availability).toEqual({ status: 'OK', message: null });
      const none = await api(A).post('/shifts').send({ branchId: kadikoyId, membershipId: zeynep.membershipId, ...s }).expect(201);
      expect(none.body.availability).toEqual({ status: 'NONE', message: null });
    });
  });

  describe('açık vardiyalar', () => {
    it('yönetici yayınlar, şubedeki personele bildirim gider, personel görür', async () => {
      const s = slot(30, 10);
      const res = await api(mgr).post('/open-shifts').send({ branchId: A.branchId, ...s, note: 'Hafta sonu yoğun' }).expect(201);
      expect(res.body).toMatchObject({ status: 'OPEN', state: 'OPEN', branchName: expect.any(String), applicantCount: 0, applications: [] });
      expect((await latest(ayse)).find((n) => n.kind === 'SHIFT_OPEN_POSTED' && n.entityId === res.body.id)).toMatchObject({ entityType: 'OPEN_SHIFT' });
      expect((await latest(zeynep)).find((n) => n.kind === 'SHIFT_OPEN_POSTED' && n.entityId === res.body.id)).toBeUndefined();
      const list = await api(ayse).get('/open-shifts/available').expect(200);
      expect(list.body.find((x: any) => x.id === res.body.id)).toMatchObject({ canApply: true, myApplication: null, conflict: null, note: 'Hafta sonu yoğun' });
      expect((await api(zeynep).get('/open-shifts/available').expect(200)).body.find((x: any) => x.id === res.body.id)).toBeUndefined();
      // Personel yayınlayamaz; başka şubenin yöneticisi olmayan yayınlayamaz; geçmişe yayınlanamaz.
      await api(ayse).post('/open-shifts').send({ branchId: A.branchId, ...s }).expect(403);
      await api(mgr).post('/open-shifts').send({ branchId: kadikoyId, ...s }).expect(403);
      await api(mgr).post('/open-shifts').send({ branchId: A.branchId, ...slot(-1, 10) }).expect(400);
    });

    it('başvuru, geri çekme, seçim: vardiya plana yazılır ve diğerlerine sonuç bildirilir', async () => {
      const s = slot(31, 10);
      const os = (await api(mgr).post('/open-shifts').send({ branchId: A.branchId, ...s }).expect(201)).body;
      await api(ayse).post(`/open-shifts/${os.id}/apply`).send({ note: 'Gelebilirim' }).expect(201);
      await api(ayse).post(`/open-shifts/${os.id}/apply`).send({}).expect(409);
      expect((await latest(mgr)).find((n) => n.kind === 'SHIFT_OPEN_APPLIED' && n.entityId === os.id)?.title).toBe('Ayşe Yılmaz açık vardiyaya başvurdu');
      await api(mehmet).post(`/open-shifts/${os.id}/apply`).send({}).expect(201);
      await api(mehmet).post(`/open-shifts/${os.id}/withdraw`).expect(201);
      await api(mehmet).post(`/open-shifts/${os.id}/apply`).send({}).expect(201);
      // Başka şubedeki kişi başvuramaz.
      await api(zeynep).post(`/open-shifts/${os.id}/apply`).send({}).expect(404);

      const open = await api(mgr).get(`/open-shifts?branchId=${A.branchId}`).expect(200);
      const item = open.body.find((x: any) => x.id === os.id);
      expect(item.applicantCount).toBe(2);
      const app = item.applications.find((a: any) => a.fullName === 'Ayşe Yılmaz');
      expect(app).toMatchObject({ status: 'APPLIED', note: 'Gelebilirim', conflict: null });

      const done = await api(mgr).post(`/open-shifts/${os.id}/select`).send({ applicationId: app.id }).expect(201);
      expect(done.body).toMatchObject({ status: 'FILLED', state: 'FILLED', filledName: 'Ayşe Yılmaz', filledMembershipId: ayse.membershipId });
      expect(done.body.applications.map((a: any) => [a.fullName, a.status])).toEqual(
        expect.arrayContaining([
          ['Ayşe Yılmaz', 'SELECTED'],
          ['Mehmet Demir', 'NOT_SELECTED'],
        ]),
      );
      const shifts = await api(ayse).get(`/shifts?from=${s.startsAt}&to=${s.endsAt}`).expect(200);
      expect(shifts.body.find((x: any) => x.id === done.body.filledShiftId)).toMatchObject({ membershipId: ayse.membershipId });
      expect((await latest(ayse)).find((n) => n.kind === 'SHIFT_OPEN_SELECTED')).toMatchObject({ entityType: 'SHIFT', entityId: done.body.filledShiftId });
      expect((await latest(mehmet)).find((n) => n.kind === 'SHIFT_OPEN_NOT_SELECTED' && n.entityId === os.id)).toBeDefined();
      // İkinci seçim, geri çekme ve başvuru artık olmaz.
      await api(mgr).post(`/open-shifts/${os.id}/select`).send({ applicationId: app.id }).expect(409);
      await api(mehmet).post(`/open-shifts/${os.id}/withdraw`).expect(409);
      // Personel listesinde sonuç görünür; başkasının adı görünmez.
      const mine = (await api(mehmet).get('/open-shifts/available').expect(200)).body.find((x: any) => x.id === os.id);
      expect(mine).toMatchObject({ state: 'FILLED', filledByMe: false, canApply: false, myApplication: { status: 'NOT_SELECTED' } });
      expect(mine.filledName).toBeUndefined();
      expect((await api(mgr).get('/open-shifts?state=DONE').expect(200)).body.map((x: any) => x.id)).toContain(os.id);
    });

    it('mevcut çakışma kuralları uygulanır: aynı saatte vardiyası olan başvuramaz, seçilemez', async () => {
      const s = slot(32, 10);
      const os = (await api(mgr).post('/open-shifts').send({ branchId: A.branchId, ...s }).expect(201)).body;
      await api(mehmet).put('/availability/mine/weekly').send({ slots: [] }).expect(200);
      await api(mehmet).post(`/open-shifts/${os.id}/apply`).send({}).expect(201);
      // Başvurdan sonra aynı saate başka vardiya yazıldı.
      await api(mgr).post('/shifts').send({ branchId: A.branchId, membershipId: mehmet.membershipId, ...slot(32, 12, 4) }).expect(201);
      const item = (await api(mgr).get('/open-shifts').expect(200)).body.find((x: any) => x.id === os.id);
      const app = item.applications.find((a: any) => a.membershipId === mehmet.membershipId);
      expect(app.conflict).toBe('Mehmet Demir: aynı saatlerde başka bir vardiyası var.');
      const res = await api(mgr).post(`/open-shifts/${os.id}/select`).send({ applicationId: app.id }).expect(409);
      expect(res.body.message).toBe('Mehmet Demir: aynı saatlerde başka bir vardiyası var.');
      // Personel tarafı da çakışmayı görür.
      const os2 = (await api(mgr).post('/open-shifts').send({ branchId: A.branchId, ...slot(32, 11, 3) }).expect(201)).body;
      const mine = (await api(mehmet).get('/open-shifts/available').expect(200)).body.find((x: any) => x.id === os2.id);
      expect(mine).toMatchObject({ canApply: false, conflict: 'Sizin aynı saatlerde başka bir vardiyası var.' });
      await api(mehmet).post(`/open-shifts/${os2.id}/apply`).send({}).expect(409);
    });

    it('seçilen kişi uygun değilse onay ister', async () => {
      const s = slot(33, 10, 6);
      const wd = isoWeekday(dayOf(s.startsAt));
      const os = (await api(mgr).post('/open-shifts').send({ branchId: A.branchId, ...s }).expect(201)).body;
      await api(ayse).post(`/open-shifts/${os.id}/apply`).send({}).expect(201);
      await api(ayse).put('/availability/mine/weekly').send({ slots: [{ weekday: wd, start: '00:00', end: '24:00', kind: 'UNAVAILABLE' }] }).expect(200);
      const item = (await api(mgr).get('/open-shifts').expect(200)).body.find((x: any) => x.id === os.id);
      const app = item.applications[0];
      expect(app.availability).toMatchObject({ status: 'UNAVAILABLE' });
      const res = await api(mgr).post(`/open-shifts/${os.id}/select`).send({ applicationId: app.id }).expect(409);
      expect(res.body.code).toBe('AVAILABILITY');
      await api(mgr).post(`/open-shifts/${os.id}/select`).send({ applicationId: app.id, allowUnavailable: true }).expect(201);
      await api(ayse).put('/availability/mine/weekly').send({ slots: [] }).expect(200);
    });

    it('yayından kaldırınca başvuranlara bildirim gider', async () => {
      const os = (await api(mgr).post('/open-shifts').send({ branchId: A.branchId, ...slot(34, 10) }).expect(201)).body;
      await api(ayse).post(`/open-shifts/${os.id}/apply`).send({}).expect(201);
      await api(ayse).post(`/open-shifts/${os.id}/cancel`).expect(403);
      const res = await api(mgr).post(`/open-shifts/${os.id}/cancel`).expect(201);
      expect(res.body).toMatchObject({ status: 'CANCELLED', applications: [expect.objectContaining({ status: 'NOT_SELECTED' })] });
      expect((await latest(ayse)).find((n) => n.kind === 'SHIFT_OPEN_CANCELLED' && n.entityId === os.id)).toBeDefined();
      await api(mgr).post(`/open-shifts/${os.id}/cancel`).expect(409);
      await api(ayse).post(`/open-shifts/${os.id}/apply`).send({}).expect(409);
    });

    it('başka hesap göremez ve dokunamaz', async () => {
      const os = (await api(mgr).post('/open-shifts').send({ branchId: A.branchId, ...slot(35, 10) }).expect(201)).body;
      expect((await api(B, B).get('/open-shifts').expect(200)).body).toEqual([]);
      await api(B, B).post(`/open-shifts/${os.id}/cancel`).expect(404);
    });
  });

  it('kişisel veri dışa aktarımında müsaitlik ve başvurular yer alır', async () => {
    await api(mehmet).put('/availability/mine/weekly').send({ slots: [{ weekday: 2, start: '10:00', end: '14:00', kind: 'AVAILABLE' }] }).expect(200);
    const res = await as(app, mehmet.token).get('/me/export').expect(200);
    const acc = res.body.accounts[0];
    expect(acc.availability).toEqual(expect.arrayContaining([expect.objectContaining({ weekday: 2, startMinute: 600, endMinute: 840, kind: 'AVAILABLE' })]));
    expect(acc.openShiftApplications.length).toBeGreaterThan(0);
    const all = await api(A).get('/account/export').expect(200);
    expect(all.body.availability.length).toBeGreaterThan(0);
    expect(all.body.openShifts.length).toBeGreaterThan(0);
    expect(all.body.openShiftApplications.length).toBeGreaterThan(0);
  });
});
