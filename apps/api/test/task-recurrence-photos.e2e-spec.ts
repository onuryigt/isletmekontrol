/**
 * 31. aşama: tekrarlı görevler ve fotoğraflı tamamlama, gerçek PostgreSQL
 * ve kısıtlı uygulama rolüyle uçtan uca. Fotoğraflar geçici bir klasöre yazılır.
 */
import { INestApplication } from '@nestjs/common';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';

import { TaskRecurrencesService } from '../src/workforce/task-recurrences.service';
import { as, createTestApp, signup, SignedUp, uniqueEmail } from './helpers';

interface Person {
  token: string;
  membershipId: string;
}

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.from('JFIF test fotoğrafı'), Buffer.from([0xff, 0xd9])]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

/** "YYYY-MM-DD" İstanbul günü, verilen anın. */
const istDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(d);
/** Verilen İstanbul gününün öğlesi (UTC 09:00). */
const noonOf = (day: string) => new Date(`${day}T09:00:00.000Z`);
/** Bugünden sonraki ilk verilen ISO hafta günü (1 = Pzt). */
function nextWeekday(iso: number): string {
  for (let i = 1; i <= 7; i++) {
    const d = istDay(new Date(Date.now() + i * 86_400_000));
    const w = new Date(`${d}T00:00:00Z`).getUTCDay() || 7;
    if (w === iso) return d;
  }
  throw new Error('olmaz');
}
const addDays = (day: string, n: number) => new Date(new Date(`${day}T00:00:00Z`).getTime() + n * 86_400_000).toISOString().slice(0, 10);

describe('tekrarlı görevler ve fotoğraflı tamamlama', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let staff: Person;
  let otherBranchStaff: Person;
  let kadikoyId: string;
  let uploadDir: string;
  let recurrences: TaskRecurrencesService;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);

  async function invite(roleName: string, units: object[]): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('personel'), roleId: role.id, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: `${roleName} Kişi`, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }

  const tasksOf = async (p: { token: string }, account = A) => (await api(p, account).get('/tasks').expect(200)).body as any[];

  beforeAll(async () => {
    uploadDir = mkdtempSync(join(tmpdir(), 'gorev-foto-'));
    process.env.UPLOAD_DIR = uploadDir;
    process.env.TASK_PHOTO_MAX_MB = '1';
    app = await createTestApp();
    recurrences = app.get(TaskRecurrencesService);
    A = await signup(app, 'A Kafe');
    B = await signup(app, 'B Restoran');
    const branch = await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201);
    kadikoyId = branch.body.id;
    staff = await invite('Personel', [{ branchId: A.branchId }]);
    otherBranchStaff = await invite('Personel', [{ branchId: kadikoyId }]);
  });
  afterAll(async () => {
    await app.close();
    delete process.env.UPLOAD_DIR;
    delete process.env.TASK_PHOTO_MAX_MB;
    rmSync(uploadDir, { recursive: true, force: true });
  });

  describe('tekrar kuralları', () => {
    it('her gün tekrar eden kural bugünün görevini hemen açar; aynı gün ikinci görev açılmaz', async () => {
      const created = await api(A)
        .post('/task-recurrences')
        .send({ branchId: A.branchId, title: 'Açılış kontrolü', frequency: 'DAILY', checklist: ['Işıklar', 'Kasa'], photoRequired: true })
        .expect(201);
      expect(created.body).toMatchObject({ label: 'Her gün', paused: false, photoRequired: true, checklist: ['Işıklar', 'Kasa'] });
      expect(created.body.nextOn).toBe(istDay(new Date()));

      const today = istDay(new Date());
      let mine = (await tasksOf(staff)).filter((t) => t.recurrenceId === created.body.id);
      expect(mine).toHaveLength(1);
      expect(mine[0]).toMatchObject({ title: 'Açılış kontrolü', occurrenceDate: today, recurrenceLabel: 'Her gün', photoRequired: true, dueAt: null });
      // 43. aşama: maddeler kimlik, fotoğraf zorunluluğu, not ve işaretleyen bilgisiyle döner.
      const item = (text: string) => ({ id: expect.any(String), text, done: false, photoRequired: false, note: null, doneAt: null, doneByName: null, photoCount: 0 });
      expect(mine[0].checklist).toEqual([item('Işıklar'), item('Kasa')]);

      // Zamanlayıcı aynı gün tekrar çalışır: ikinci görev yok.
      await recurrences.generateAccount(A.accountId);
      await recurrences.generateAccount(A.accountId);
      mine = (await tasksOf(staff)).filter((t) => t.recurrenceId === created.body.id);
      expect(mine).toHaveLength(1);

      // Ertesi gün yeni görev.
      expect(await recurrences.generateAccount(A.accountId, noonOf(addDays(today, 1)))).toBeGreaterThanOrEqual(1);
      mine = (await tasksOf(staff)).filter((t) => t.recurrenceId === created.body.id);
      expect(mine.map((t) => t.occurrenceDate).sort()).toEqual([today, addDays(today, 1)]);
    });

    it('son saati geçmişse bugünkü görev açılmaz, zamanlayıcı da açmaz; ilk görev ertesi gün', async () => {
      const today = istDay(new Date());
      const rule = await api(A)
        .post('/task-recurrences')
        .send({ branchId: A.branchId, title: 'Gece yarısı kontrolü', frequency: 'DAILY', dueTime: '00:00' })
        .expect(201);
      const mine = async () => (await tasksOf(staff)).filter((t) => t.recurrenceId === rule.body.id);
      expect(await mine()).toHaveLength(0);
      await recurrences.generateAccount(A.accountId);
      expect(await mine()).toHaveLength(0);
      await recurrences.generateAccount(A.accountId, noonOf(addDays(today, 1)));
      expect((await mine()).map((t) => t.occurrenceDate)).toEqual([addDays(today, 1)]);
    });

    it('yönetici bugünün görevini silerse aynı gün yeniden açılmaz', async () => {
      const rule = await api(A).post('/task-recurrences').send({ branchId: A.branchId, title: 'Silinecek', frequency: 'DAILY' }).expect(201);
      const t = (await tasksOf(staff)).find((x) => x.recurrenceId === rule.body.id);
      await api(A).delete(`/tasks/${t.id}`).expect(200);
      await recurrences.generateAccount(A.accountId);
      expect((await tasksOf(staff)).some((x) => x.recurrenceId === rule.body.id)).toBe(false);
    });

    it('seçilen günlerde ve saatte üretir; son zaman şubenin saatiyle', async () => {
      const monday = nextWeekday(1);
      const rule = await api(A)
        .post('/task-recurrences')
        .send({ branchId: A.branchId, title: 'Haftalık derin temizlik', startsOn: monday, frequency: 'WEEKLY', weekdays: [1], dueTime: '22:00', assigneeId: staff.membershipId })
        .expect(201);
      expect(rule.body.label).toBe('Her Pazartesi · 22:00');
      expect(rule.body.nextOn).toBe(monday);

      await recurrences.generateAccount(A.accountId, noonOf(addDays(monday, 1)));
      expect((await tasksOf(staff)).some((x) => x.recurrenceId === rule.body.id)).toBe(false);
      await recurrences.generateAccount(A.accountId, noonOf(monday));
      const t = (await tasksOf(staff)).find((x) => x.recurrenceId === rule.body.id);
      expect(t).toMatchObject({ occurrenceDate: monday, assigneeId: staff.membershipId, dueAt: `${monday}T19:00:00.000Z` });
    });

    it('durdurulan kural üretmez, devam ettirilince üretir; düzenleme ve silme', async () => {
      const rule = await api(A)
        .post('/task-recurrences')
        .send({ branchId: kadikoyId, title: 'Kapanış', frequency: 'WEEKDAYS', weekdays: [1, 2, 3, 4, 5, 6, 7], dueTime: '23:59', startsOn: addDays(istDay(new Date()), 1) })
        .expect(201);
      const id = rule.body.id;
      const day = addDays(istDay(new Date()), 3);

      const paused = await api(A).patch(`/task-recurrences/${id}`).send({ paused: true }).expect(200);
      expect(paused.body.paused).toBe(true);
      expect(paused.body.nextOn).toBeNull();
      await recurrences.generateAccount(A.accountId, noonOf(day));
      expect((await tasksOf(otherBranchStaff)).filter((t) => t.recurrenceId === id)).toHaveLength(0);

      await api(A).patch(`/task-recurrences/${id}`).send({ paused: false, title: 'Kapanış temizliği', frequency: 'DAILY' }).expect(200);
      await recurrences.generateAccount(A.accountId, noonOf(day));
      const made = (await tasksOf(otherBranchStaff)).filter((t) => t.recurrenceId === id);
      expect(made).toHaveLength(1);
      expect(made[0].title).toBe('Kapanış temizliği');

      // Merkez personeli Kadıköy'ün görevini görmez.
      expect((await tasksOf(staff)).some((t) => t.recurrenceId === id)).toBe(false);

      await api(A).delete(`/task-recurrences/${id}`).expect(200);
      const kept = (await tasksOf(otherBranchStaff)).filter((t) => t.title === 'Kapanış temizliği');
      expect(kept).toHaveLength(1);
      expect(kept[0].recurrenceId).toBeNull();
    });

    it('kural denetimi, yetki ve hesap ayrımı', async () => {
      await api(A).post('/task-recurrences').send({ branchId: A.branchId, title: 'X görevi', frequency: 'WEEKLY', weekdays: [1, 2] }).expect(400);
      await api(A).post('/task-recurrences').send({ branchId: A.branchId, title: 'X görevi', frequency: 'WEEKDAYS', weekdays: [] }).expect(400);
      await api(A).post('/task-recurrences').send({ branchId: A.branchId, title: 'X görevi', frequency: 'DAILY', dueTime: '9:00' }).expect(400);
      await api(A).post('/task-recurrences').send({ branchId: A.branchId, title: 'X görevi', frequency: 'DAILY', startsOn: '2020-01-01' }).expect(400);
      await api(A).post('/task-recurrences').send({ branchId: A.branchId, title: 'X görevi', frequency: 'DAILY', assigneeId: otherBranchStaff.membershipId }).expect(400);

      await api(staff).get('/task-recurrences').expect(403);
      await api(staff).post('/task-recurrences').send({ branchId: A.branchId, title: 'X görevi', frequency: 'DAILY' }).expect(403);

      const list = (await api(A).get('/task-recurrences').expect(200)).body;
      expect(list.length).toBeGreaterThanOrEqual(2);
      expect((await api(B, B).get('/task-recurrences').expect(200)).body).toEqual([]);
      await api(B, B).patch(`/task-recurrences/${list[0].id}`).send({ paused: true }).expect(404);
      await api(B, B).delete(`/task-recurrences/${list[0].id}`).expect(404);
      // B'nin zamanlayıcı çalışması A'nın görevlerini üretmez.
      expect(await recurrences.generateAccount(B.accountId)).toBe(0);
    });
  });

  describe('fotoğraflı tamamlama', () => {
    let taskId: string;
    let photoId: string;

    beforeAll(async () => {
      const t = await api(A).post('/tasks').send({ branchId: A.branchId, title: 'Vitrin temizliği', photoRequired: true }).expect(201);
      taskId = t.body.id;
      expect(t.body).toMatchObject({ photoRequired: true, photos: [] });
    });

    it('fotoğraf zorunluysa fotoğrafsız tamamlanamaz', async () => {
      const res = await api(staff).post(`/tasks/${taskId}/complete`).send({ done: true }).expect(400);
      expect(res.body.code).toBe('PHOTO_REQUIRED');
    });

    it('yalnızca gerçek resim dosyası ve sınır içinde yüklenir', async () => {
      await api(staff).post(`/tasks/${taskId}/photos`).expect(400);
      const bad = await api(staff).post(`/tasks/${taskId}/photos`).attach('photo', Buffer.from('<svg></svg>'), { filename: 'x.jpg', contentType: 'image/jpeg' }).expect(400);
      expect(bad.body.code).toBe('PHOTO_TYPE');
      const big = Buffer.concat([JPEG, Buffer.alloc(1024 * 1024 + 10)]);
      const tooBig = await api(staff).post(`/tasks/${taskId}/photos`).attach('photo', big, { filename: 'b.jpg', contentType: 'image/jpeg' }).expect(413);
      expect(tooBig.body.code).toBe('PHOTO_TOO_LARGE');
      expect(tooBig.body.message).toContain('1 MB');
      // Başka şubenin personeli bu göreve fotoğraf ekleyemez (göremez).
      await api(otherBranchStaff).post(`/tasks/${taskId}/photos`).attach('photo', JPEG, 'a.jpg').expect(404);
    });

    it('fotoğraf hesap klasörüne yazılır, yetkili kişi görür, sonra tamamlanır', async () => {
      const up = await api(staff).post(`/tasks/${taskId}/photos`).attach('photo', JPEG, { filename: 'vitrin.png', contentType: 'image/png' }).expect(201);
      expect(up.body.photos).toHaveLength(1);
      expect(up.body.photos[0]).toMatchObject({ uploadedByName: 'Personel Kişi', mine: true });
      photoId = up.body.photos[0].id;

      const files = readdirSync(join(uploadDir, A.accountId, 'tasks', taskId));
      // Uzantı dosyanın gerçek türünden (JPEG), istemcinin söylediğinden değil.
      expect(files).toEqual([`${photoId}.jpg`]);

      const file = await api(A).get(`/tasks/${taskId}/photos/${photoId}`).buffer(true).parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      }).expect(200);
      expect(file.headers['content-type']).toBe('image/jpeg');
      expect(file.headers['cache-control']).toContain('private');
      expect(Buffer.compare(file.body as Buffer, JPEG)).toBe(0);

      await api(otherBranchStaff).get(`/tasks/${taskId}/photos/${photoId}`).expect(404);
      await api(B, B).get(`/tasks/${taskId}/photos/${photoId}`).expect(404);
      await api(B, B).delete(`/tasks/${taskId}/photos/${photoId}`).expect(404);

      const done = await api(staff).post(`/tasks/${taskId}/complete`).send({ done: true }).expect(201);
      expect(done.body.status).toBe('DONE');
      // Tamamlanan göreve fotoğraf eklenmez, fotoğraf kaldırılmaz.
      await api(staff).post(`/tasks/${taskId}/photos`).attach('photo', PNG, 'p.png').expect(400);
      await api(staff).delete(`/tasks/${taskId}/photos/${photoId}`).expect(400);
    });

    it('fotoğrafı yükleyen ya da yönetici kaldırır; en fazla 5 fotoğraf', async () => {
      const t = await api(A).post('/tasks').send({ branchId: A.branchId, title: 'Depo düzeni' }).expect(201);
      const id = t.body.id;
      const other = await invite('Personel', [{ branchId: A.branchId }]);
      const up = await api(staff).post(`/tasks/${id}/photos`).attach('photo', PNG, 'p.png').expect(201);
      const pid = up.body.photos[0].id;
      await api(other).delete(`/tasks/${id}/photos/${pid}`).expect(403);
      const after = await api(A).delete(`/tasks/${id}/photos/${pid}`).expect(200);
      expect(after.body.photos).toEqual([]);
      expect(existsSync(join(uploadDir, A.accountId, 'tasks', id, `${pid}.png`))).toBe(false);

      for (let i = 0; i < 5; i++) await api(staff).post(`/tasks/${id}/photos`).attach('photo', JPEG, `${i}.jpg`).expect(201);
      await api(staff).post(`/tasks/${id}/photos`).attach('photo', JPEG, '6.jpg').expect(400);

      // Görev silinince dosyaları da gider.
      await api(A).delete(`/tasks/${id}`).expect(200);
      expect(existsSync(join(uploadDir, A.accountId, 'tasks', id))).toBe(false);
    });

    it('tekrarlı görevin fotoğraf zorunluluğu üretilen göreve geçer', async () => {
      const t = (await tasksOf(staff)).find((x) => x.title === 'Açılış kontrolü' && x.status === 'OPEN');
      expect(t.photoRequired).toBe(true);
      await api(staff).post(`/tasks/${t.id}/complete`).send({ done: true }).expect(400);
      await api(staff).post(`/tasks/${t.id}/photos`).attach('photo', JPEG, 'a.jpg').expect(201);
      await api(staff).post(`/tasks/${t.id}/complete`).send({ done: true }).expect(201);
    });

    it('fotoğraf zorunluluğu sonradan açılıp kapatılabilir', async () => {
      const t = await api(A).post('/tasks').send({ branchId: A.branchId, title: 'Masa kontrolü' }).expect(201);
      expect(t.body.photoRequired).toBe(false);
      await api(A).patch(`/tasks/${t.body.id}`).send({ photoRequired: true }).expect(200);
      await api(staff).post(`/tasks/${t.body.id}/complete`).send({ done: true }).expect(400);
      await api(A).patch(`/tasks/${t.body.id}`).send({ photoRequired: false }).expect(200);
      await api(staff).post(`/tasks/${t.body.id}/complete`).send({ done: true }).expect(201);
    });
  });
});
