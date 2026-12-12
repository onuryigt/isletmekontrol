/**
 * Vardiya şablonları (32. aşama).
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

describe('vardiya şablonları', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let ayse: Person;
  let mehmet: Person;
  let zeynep: Person; // başka şubede
  let mgr: Person;
  let kadikoyId: string;
  let thisMonday: string;
  let week1: string;
  let week2: string;
  let week3: string;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);

  async function invite(roleName: string, units: object[], name: string): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('sablon'), roleId: role.id, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }

  async function shiftsOf(week: string) {
    const res = await api(mgr)
      .get('/shifts')
      .query({ branchId: A.branchId, from: at(week, '00:00'), to: at(addDays(week, 7), '00:00') })
      .expect(200);
    return res.body as { id: string; membershipId: string; startsAt: string; endsAt: string; note: string | null }[];
  }

  async function openOf(week: string) {
    const res = await api(mgr).get('/open-shifts').query({ branchId: A.branchId }).expect(200);
    return (res.body as any[]).filter((o) => o.startsAt >= at(week, '00:00') && o.startsAt < at(addDays(week, 7), '00:00'));
  }

  async function latest(p: Person) {
    const res = await api(p).get('/notifications?limit=10').expect(200);
    return (Array.isArray(res.body) ? res.body : res.body.items) as { kind: string; title: string; body: string }[];
  }

  let templateId: string;

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Şablon Kafe');
    B = await signup(app, 'Başka Kafe');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    ayse = await invite('Personel', [{ branchId: A.branchId }], 'Ayşe Yılmaz');
    mehmet = await invite('Personel', [{ branchId: A.branchId }], 'Mehmet Demir');
    zeynep = await invite('Personel', [{ branchId: kadikoyId }], 'Zeynep Kaya');
    mgr = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Müdür Ali');
    thisMonday = mondayOf(localParts(new Date(), TZ).day);
    week1 = addDays(thisMonday, 7);
    week2 = addDays(thisMonday, 14);
    week3 = addDays(thisMonday, 21);
  });
  afterAll(() => app.close());

  describe('şablon kaydı', () => {
    it('şablon oluşturur: kişili, gece yarısını aşan ve çok kişilik satırlar', async () => {
      const res = await api(mgr)
        .post('/shift-templates')
        .send({
          branchId: A.branchId,
          name: 'Normal hafta',
          slots: [
            { weekday: 2, start: '10:00', end: '18:00', headcount: 2, label: 'Garson' },
            { weekday: 1, start: '09:00', end: '17:00', membershipId: ayse.membershipId, label: 'Kasa' },
            { weekday: 1, start: '22:00', end: '06:00', membershipId: mehmet.membershipId },
          ],
        })
        .expect(201);
      templateId = res.body.id;
      expect(res.body).toMatchObject({ name: 'Normal hafta', branchId: A.branchId, shiftCount: 4, openCount: 2, totalHours: 32, lastAppliedWeek: null });
      expect(res.body.slots.map((s: any) => [s.weekday, s.start, s.end, s.headcount, s.label, s.personName, s.overnight])).toEqual([
        [1, '09:00', '17:00', 1, 'Kasa', 'Ayşe Yılmaz', false],
        [1, '22:00', '06:00', 1, null, 'Mehmet Demir', true],
        [2, '10:00', '18:00', 2, 'Garson', null, false],
      ]);
    });

    it('hatalı satırları, başka şubenin kişisini ve aynı adı reddeder', async () => {
      const base = { branchId: A.branchId, name: 'Hatalı' };
      await api(mgr).post('/shift-templates').send({ ...base, slots: [{ weekday: 1, start: '09:00', end: '09:00' }] }).expect(400);
      await api(mgr).post('/shift-templates').send({ ...base, slots: [{ weekday: 0, start: '09:00', end: '17:00' }] }).expect(400);
      await api(mgr)
        .post('/shift-templates')
        .send({ ...base, slots: [{ weekday: 1, start: '09:00', end: '17:00', headcount: 2, membershipId: ayse.membershipId }] })
        .expect(400);
      const other = await api(A).post('/shift-templates').send({ ...base, slots: [{ weekday: 1, start: '09:00', end: '17:00', membershipId: zeynep.membershipId }] }).expect(400);
      expect(other.body.message).toContain('Zeynep Kaya bu şubede çalışmıyor');
      await api(mgr).post('/shift-templates').send({ ...base, name: 'normal HAFTA', slots: [] }).expect(409);
    });

    it('personel şablon göremez ve yazamaz; başka hesap göremez', async () => {
      await api(ayse).get('/shift-templates').expect(403);
      await api(ayse).post('/shift-templates').send({ branchId: A.branchId, name: 'X', slots: [] }).expect(403);
      expect((await api(B, B).get('/shift-templates').expect(200)).body).toEqual([]);
      await api(B, B).patch(`/shift-templates/${templateId}`).send({ name: 'Ele geçir' }).expect(404);
      await api(B, B).post(`/shift-templates/${templateId}/preview`).send({ weekStart: week1, mode: 'ADD' }).expect(404);
      // Şube müdürü başka şubenin şablonunu yazamaz.
      await api(mgr).post('/shift-templates').send({ branchId: kadikoyId, name: 'Kadıköy', slots: [] }).expect(403);
    });

    it('listeler, adını ve satırlarını günceller', async () => {
      const list = await api(mgr).get('/shift-templates').query({ branchId: A.branchId }).expect(200);
      expect(list.body.map((t: any) => t.name)).toEqual(['Normal hafta']);
      const tmp = await api(mgr).post('/shift-templates').send({ branchId: A.branchId, name: 'Geçici', slots: [{ weekday: 3, start: '08:00', end: '12:00' }] }).expect(201);
      const upd = await api(mgr)
        .patch(`/shift-templates/${tmp.body.id}`)
        .send({ name: 'Yoğun hafta', slots: [{ weekday: 5, start: '18:00', end: '24:00', headcount: 3 }] })
        .expect(200);
      expect(upd.body).toMatchObject({ name: 'Yoğun hafta', shiftCount: 3, openCount: 3 });
      expect(upd.body.slots).toEqual([expect.objectContaining({ weekday: 5, start: '18:00', end: '24:00', headcount: 3 })]);
      await api(mgr).delete(`/shift-templates/${tmp.body.id}`).expect(200);
      expect((await api(mgr).get('/shift-templates').expect(200)).body).toHaveLength(1);
    });
  });

  describe('bir haftaya uygulama', () => {
    it('geçmiş, Pazartesi olmayan ve çok ileri haftayı reddeder', async () => {
      await api(mgr).post(`/shift-templates/${templateId}/preview`).send({ weekStart: addDays(thisMonday, -7), mode: 'ADD' }).expect(400);
      await api(mgr).post(`/shift-templates/${templateId}/preview`).send({ weekStart: addDays(week1, 1), mode: 'ADD' }).expect(400);
      await api(mgr).post(`/shift-templates/${templateId}/preview`).send({ weekStart: addDays(thisMonday, 63), mode: 'ADD' }).expect(400);
      await api(mgr).post(`/shift-templates/${templateId}/preview`).send({ weekStart: week1, mode: 'MERGE' }).expect(400);
    });

    it('önizleme hiçbir şey yazmaz; uygulama vardiyaları ve açık vardiyaları oluşturur', async () => {
      const pre = await api(mgr).post(`/shift-templates/${templateId}/preview`).send({ weekStart: week1, mode: 'ADD' }).expect(200);
      expect(pre.body.counts).toEqual({ shifts: 2, openShifts: 2, skipped: 0, removed: 0, kept: 0, cancelledOpen: 0, warnings: 0 });
      expect(pre.body.needsConfirmation).toBe(false);
      expect(await shiftsOf(week1)).toEqual([]);

      const res = await api(mgr).post(`/shift-templates/${templateId}/apply`).send({ weekStart: week1, mode: 'ADD' }).expect(200);
      expect(res.body).toMatchObject({ applied: true, counts: { shifts: 2, openShifts: 2 } });

      const shifts = await shiftsOf(week1);
      expect(shifts.map((s) => [s.membershipId, s.startsAt, s.endsAt, s.note])).toEqual([
        [ayse.membershipId, at(week1, '09:00'), at(week1, '17:00'), 'Kasa'],
        [mehmet.membershipId, at(week1, '22:00'), at(addDays(week1, 1), '06:00'), null],
      ]);
      const open = await openOf(week1);
      expect(open.map((o) => [o.startsAt, o.endsAt, o.note])).toEqual([
        [at(addDays(week1, 1), '10:00'), at(addDays(week1, 1), '18:00'), 'Garson'],
        [at(addDays(week1, 1), '10:00'), at(addDays(week1, 1), '18:00'), 'Garson'],
      ]);
      expect((await latest(ayse)).map((n) => n.kind)).toEqual(expect.arrayContaining(['SHIFT_ASSIGNED', 'SHIFT_OPEN_POSTED']));
      expect((await latest(ayse)).find((n) => n.kind === 'SHIFT_OPEN_POSTED')!.title).toBe('2 açık vardiya: başvurabilirsiniz');
      // Başka şubedeki kişiye açık vardiya duyurusu gitmez.
      expect((await latest(zeynep)).some((n) => n.kind === 'SHIFT_OPEN_POSTED')).toBe(false);

      const list = await api(mgr).get('/shift-templates').expect(200);
      expect(list.body[0].lastAppliedWeek).toBe(week1);
    });

    it('aynı haftaya ikinci kez eklemek bir şey çoğaltmaz', async () => {
      const res = await api(mgr).post(`/shift-templates/${templateId}/apply`).send({ weekStart: week1, mode: 'ADD' }).expect(200);
      expect(res.body.counts).toMatchObject({ shifts: 0, openShifts: 0, skipped: 4 });
      expect(await shiftsOf(week1)).toHaveLength(2);
      expect(await openOf(week1)).toHaveLength(2);
    });

    it('çakışan ya da izinli kişinin satırı açık vardiyaya döner', async () => {
      // Ayşe'nin o pazartesi başka şubede değil, aynı şubede sabah vardiyası var.
      await api(mgr)
        .post('/shifts')
        .send({ branchId: A.branchId, membershipId: ayse.membershipId, startsAt: at(week2, '07:00'), endsAt: at(week2, '11:00') })
        .expect(201);
      const pre = await api(mgr).post(`/shift-templates/${templateId}/preview`).send({ weekStart: week2, mode: 'ADD' }).expect(200);
      const ayseItem = pre.body.items.find((i: any) => i.membershipId === ayse.membershipId);
      expect(ayseItem).toMatchObject({ action: 'OPEN', reason: 'Ayşe Yılmaz: aynı saatlerde başka bir vardiyası var; açık vardiya olarak yayınlanır.' });
      expect(pre.body.counts).toMatchObject({ shifts: 1, openShifts: 3, kept: 1 });
    });

    it('uygun olmadığını bildirene yazarken onay ister', async () => {
      await api(mehmet).put('/availability/mine/weekly').send({ slots: [{ weekday: 1, start: '18:00', end: '24:00', kind: 'UNAVAILABLE', note: 'okul' }] }).expect(200);
      const pre = await api(mgr).post(`/shift-templates/${templateId}/preview`).send({ weekStart: week3, mode: 'ADD' }).expect(200);
      expect(pre.body.needsConfirmation).toBe(true);
      expect(pre.body.counts.warnings).toBe(1);
      const res = await api(mgr).post(`/shift-templates/${templateId}/apply`).send({ weekStart: week3, mode: 'ADD' }).expect(409);
      expect(res.body).toMatchObject({ code: 'AVAILABILITY' });
      expect(res.body.message).toContain('Mehmet Demir');
      expect(await shiftsOf(week3)).toEqual([]);
      await api(mgr).post(`/shift-templates/${templateId}/apply`).send({ weekStart: week3, mode: 'ADD', allowUnavailable: true }).expect(200);
      expect(await shiftsOf(week3)).toHaveLength(2);
      await api(mehmet).put('/availability/mine/weekly').send({ slots: [] }).expect(200);
    });

    it('temizleyip yeniden kurar; açık vardiyadan verilen, aynı olan ve seçilen vardiyalar korunur', async () => {
      // Mehmet hafta 1'deki açık vardiyalardan birine başvurur, müdür onu seçer.
      const [os] = await openOf(week1);
      await api(mehmet).post(`/open-shifts/${os.id}/apply`).send({}).expect(201);
      const item = (await api(mgr).get('/open-shifts').expect(200)).body.find((o: any) => o.id === os.id);
      await api(mgr).post(`/open-shifts/${os.id}/select`).send({ applicationId: item.applications[0].id }).expect(201);
      // Elle eklenmiş iki vardiya: biri korunacak, biri silinecek.
      const keepMe = await api(mgr)
        .post('/shifts')
        .send({ branchId: A.branchId, membershipId: ayse.membershipId, startsAt: at(addDays(week1, 3), '09:00'), endsAt: at(addDays(week1, 3), '13:00') })
        .expect(201);
      const dropMe = await api(mgr)
        .post('/shifts')
        .send({ branchId: A.branchId, membershipId: ayse.membershipId, startsAt: at(addDays(week1, 4), '09:00'), endsAt: at(addDays(week1, 4), '13:00') })
        .expect(201);
      const body = { weekStart: week1, mode: 'REPLACE', keepShiftIds: [keepMe.body.id] };
      const pre = await api(mgr).post(`/shift-templates/${templateId}/preview`).send(body).expect(200);
      const reasons = Object.fromEntries(pre.body.existing.map((e: any) => [e.startsAt, [e.action, e.protectedReason]]));
      expect(reasons).toEqual({
        [at(week1, '09:00')]: ['KEEP', 'Şablondaki vardiyayla aynı.'],
        [at(week1, '22:00')]: ['KEEP', 'Şablondaki vardiyayla aynı.'],
        [at(addDays(week1, 1), '10:00')]: ['KEEP', 'Açık vardiyadan verildi.'],
        [at(addDays(week1, 3), '09:00')]: ['KEEP', 'Korunmasını seçtiniz.'],
        [at(addDays(week1, 4), '09:00')]: ['REMOVE', null],
      });
      // Kalan tek açık vardiya şablondakiyle eşleşir; ikinci Garson için yenisi açılır.
      expect(pre.body.counts).toEqual({ shifts: 0, openShifts: 1, skipped: 3, removed: 1, kept: 4, cancelledOpen: 0, warnings: 0 });

      await api(mgr).post(`/shift-templates/${templateId}/apply`).send(body).expect(200);
      const ids = (await shiftsOf(week1)).map((s) => s.id);
      expect(ids).toContain(keepMe.body.id);
      expect(ids).not.toContain(dropMe.body.id);
      expect(await openOf(week1)).toHaveLength(2);
      expect((await latest(ayse)).some((n) => n.kind === 'SHIFT_CANCELLED' && n.title === 'Vardiyanız kaldırıldı')).toBe(true);
    });

    it('temizlerken şablonda eşi olmayan, başvurusuz açık vardiyaları kaldırır', async () => {
      await api(mgr).post('/open-shifts').send({ branchId: A.branchId, startsAt: at(addDays(week1, 5), '12:00'), endsAt: at(addDays(week1, 5), '16:00') }).expect(201);
      const res = await api(mgr).post(`/shift-templates/${templateId}/apply`).send({ weekStart: week1, mode: 'REPLACE' }).expect(200);
      expect(res.body.counts.cancelledOpen).toBe(1);
      // Bu sefer korunması seçilmeyen elle eklenmiş Perşembe vardiyası da kalkar.
      expect(res.body.counts.removed).toBe(1);
      expect(await openOf(week1)).toHaveLength(2);
    });

    it('planlanmış haftayı şablon olarak kaydeder', async () => {
      const res = await api(mgr).post('/shift-templates/from-week').send({ branchId: A.branchId, name: 'Hafta 1 kopyası', weekStart: week1 }).expect(201);
      expect(res.body.slots.map((s: any) => [s.weekday, s.start, s.end, s.personName])).toEqual([
        [1, '09:00', '17:00', 'Ayşe Yılmaz'],
        [1, '22:00', '06:00', 'Mehmet Demir'],
        [2, '10:00', '18:00', 'Mehmet Demir'],
      ]);
      await api(mgr).post('/shift-templates/from-week').send({ branchId: A.branchId, name: 'Boş', weekStart: addDays(thisMonday, 49) }).expect(400);
    });
  });
});
