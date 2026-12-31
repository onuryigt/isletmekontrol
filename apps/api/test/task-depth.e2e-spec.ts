/**
 * 43. aşama: görev planlama türleri (ayın günleri, günlük çoklu), hedefler
 * (ekip, bireysel, rol tabanlı), görev bayrakları, şablon kitaplığı ve madde
 * havuzu, yönetici değerlendirmesi, günün görevleri ve görev raporları.
 * Gerçek PostgreSQL ve kısıtlı uygulama rolüyle uçtan uca.
 */
import { INestApplication } from '@nestjs/common';
import { mkdtempSync, rmSync } from 'node:fs';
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

const istDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(d);
/** Verilen İstanbul gününün ilk dakikaları (UTC 21:05, bir önceki gün). */
const earlyOf = (day: string) => new Date(new Date(`${day}T00:05:00.000+03:00`).getTime());
const addDays = (day: string, n: number) => new Date(new Date(`${day}T00:00:00Z`).getTime() + n * 86_400_000).toISOString().slice(0, 10);
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
const hoursAhead = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();

describe('görev derinliği (43. aşama)', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let mgr: Person;
  let ali: Person;
  let veli: Person;
  let lead: Person;
  let zeynep: Person;
  let kadikoyMgr: Person;
  let kadikoyId: string;
  let uploadDir: string;
  let recurrences: TaskRecurrencesService;
  let roleIds: Record<string, string>;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);

  async function invite(roleName: string, fullName: string, units: object[]): Promise<Person> {
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('personel'), roleId: roleIds[roleName], units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }

  const tasksOf = async (p: { token: string }, account = A) => (await api(p, account).get('/tasks').expect(200)).body as any[];
  const auditCount = async (action: string) => {
    const logs = (await api(A).get(`/account/audit-logs?action=${action}`).expect(200)).body;
    return ((logs.items ?? logs) as any[]).length;
  };
  const notes = async (p: { token: string }, kind: string) =>
    ((await api(p).get('/notifications?limit=100').expect(200)).body.items as any[]).filter((n) => n.kind === kind);

  beforeAll(async () => {
    uploadDir = mkdtempSync(join(tmpdir(), 'gorev-derinlik-'));
    process.env.UPLOAD_DIR = uploadDir;
    app = await createTestApp();
    recurrences = app.get(TaskRecurrencesService);
    A = await signup(app, 'A Kafe');
    B = await signup(app, 'B Restoran');
    const branch = await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201);
    kadikoyId = branch.body.id;
    const roles = await api(A).get('/roles').expect(200);
    roleIds = Object.fromEntries(roles.body.map((r: any) => [r.name, r.id]));
    mgr = await invite('Şube Müdürü', 'Merkez Müdürü', [{ branchId: A.branchId }]);
    ali = await invite('Personel', 'Ali Yılmaz', [{ branchId: A.branchId }]);
    veli = await invite('Personel', 'Veli Demir', [{ branchId: A.branchId }]);
    lead = await invite('Vardiya Sorumlusu', 'Lale Sorumlu', [{ branchId: A.branchId }]);
    zeynep = await invite('Personel', 'Zeynep Kaya', [{ branchId: kadikoyId }]);
    kadikoyMgr = await invite('Şube Müdürü', 'Kadıköy Müdürü', [{ branchId: kadikoyId }]);
  });
  afterAll(async () => {
    await app.close();
    delete process.env.UPLOAD_DIR;
    rmSync(uploadDir, { recursive: true, force: true });
  });

  // ---------------------------------------------------------------------------
  describe('planlama türleri', () => {
    it('ayın günleri: seçilen günde görev açılır, başka gün açılmaz, tekrar çalışınca çoğalmaz', async () => {
      const today = istDay(new Date());
      const dom = Number(today.slice(8, 10));
      const rule = await api(mgr)
        .post('/task-recurrences')
        .send({ branchId: A.branchId, title: 'Aylık derin temizlik', frequency: 'MONTHLY', monthDays: [dom, 1] })
        .expect(201);
      expect(rule.body).toMatchObject({ frequency: 'MONTHLY', monthDays: [1, dom].sort((a, b) => a - b).filter((v, i, arr) => arr.indexOf(v) === i), targetKind: 'TEAM' });
      expect(rule.body.label).toMatch(/Her ayın/);
      let mine = (await tasksOf(ali)).filter((t) => t.recurrenceId === rule.body.id);
      expect(mine).toHaveLength(1);
      expect(mine[0]).toMatchObject({ occurrenceDate: today, targetKind: 'TEAM' });

      await recurrences.generateAccount(A.accountId);
      await recurrences.generateAccount(A.accountId);
      mine = (await tasksOf(ali)).filter((t) => t.recurrenceId === rule.body.id);
      expect(mine).toHaveLength(1);

      // Ayın günü olmayan bir gün: görev yok.
      let other = addDays(today, 1);
      while ([dom, 1].includes(Number(other.slice(8, 10)))) other = addDays(other, 1);
      await recurrences.generateAccount(A.accountId, earlyOf(other));
      mine = (await tasksOf(ali)).filter((t) => t.recurrenceId === rule.body.id);
      expect(mine.map((t) => t.occurrenceDate)).toEqual([today]);
      await api(mgr).post(`/task-recurrences/${rule.body.id}/archive`).expect(200);
    });

    it('ayın 31. günü kısa ayda son güne düşer', async () => {
      const rule = await api(mgr).post('/task-recurrences').send({ branchId: A.branchId, title: 'Ay sonu sayımı', frequency: 'MONTHLY', monthDays: [31] }).expect(201);
      // Gelecek yılın şubatı: 28 ya da 29 çeker.
      const year = Number(istDay(new Date()).slice(0, 4)) + 1;
      const last = new Date(Date.UTC(year, 2, 0)).toISOString().slice(0, 10);
      await recurrences.generateAccount(A.accountId, earlyOf(addDays(last, -1)));
      await recurrences.generateAccount(A.accountId, earlyOf(last));
      const mine = (await tasksOf(ali)).filter((t) => t.recurrenceId === rule.body.id);
      expect(mine.map((t) => t.occurrenceDate)).toContain(last);
      expect(mine.map((t) => t.occurrenceDate)).not.toContain(addDays(last, -1));
      await api(mgr).delete(`/task-recurrences/${rule.body.id}`).expect(200);
    });

    it('günlük çoklu: her saat için ayrı görev açılır, her birinin son zamanı kendi saatidir; çoğalmaz', async () => {
      const rule = await api(mgr)
        .post('/task-recurrences')
        .send({ branchId: A.branchId, title: 'Tuvalet kontrolü', frequency: 'MULTI_DAILY', times: ['17:00', '09:00', '13:00'], startsOn: addDays(istDay(new Date()), 1) })
        .expect(201);
      expect(rule.body).toMatchObject({ frequency: 'MULTI_DAILY', times: ['09:00', '13:00', '17:00'], perDay: 3 });
      expect(rule.body.label).toMatch(/günde 3 kez/);
      const tomorrow = addDays(istDay(new Date()), 1);
      expect(await recurrences.generateAccount(A.accountId, earlyOf(tomorrow))).toBeGreaterThanOrEqual(3);
      await recurrences.generateAccount(A.accountId, earlyOf(tomorrow));
      const mine = (await tasksOf(ali)).filter((t) => t.recurrenceId === rule.body.id);
      expect(mine).toHaveLength(3);
      expect(mine.map((t) => t.dueAt).sort()).toEqual([`${tomorrow}T06:00:00.000Z`, `${tomorrow}T10:00:00.000Z`, `${tomorrow}T14:00:00.000Z`]);
      expect(new Set(mine.map((t) => t.reportKey))).toEqual(new Set([`recurrence:${rule.body.id}`]));
      await api(mgr).post(`/task-recurrences/${rule.body.id}/archive`).expect(200);
    });

    it('geçersiz planlar reddedilir', async () => {
      const base = { branchId: A.branchId, title: 'Geçersiz' };
      await api(mgr).post('/task-recurrences').send({ ...base, frequency: 'MONTHLY' }).expect(400);
      await api(mgr).post('/task-recurrences').send({ ...base, frequency: 'MONTHLY', monthDays: [0] }).expect(400);
      await api(mgr).post('/task-recurrences').send({ ...base, frequency: 'MONTHLY', monthDays: [32] }).expect(400);
      await api(mgr).post('/task-recurrences').send({ ...base, frequency: 'MULTI_DAILY' }).expect(400);
      await api(mgr).post('/task-recurrences').send({ ...base, frequency: 'MULTI_DAILY', times: ['09:00', '09:00'] }).expect(400);
      await api(mgr).post('/task-recurrences').send({ ...base, frequency: 'MULTI_DAILY', times: ['25:00'] }).expect(400);
      const many = Array.from({ length: 25 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);
      await api(mgr).post('/task-recurrences').send({ ...base, frequency: 'MULTI_DAILY', times: many }).expect(400);
    });

    it('arşivlenen kural görev açmaz, listede arşiv sekmesine düşer ve geri alınır', async () => {
      const rule = await api(mgr).post('/task-recurrences').send({ branchId: A.branchId, title: 'Arşiv denemesi', frequency: 'DAILY' }).expect(201);
      const archived = await api(mgr).post(`/task-recurrences/${rule.body.id}/archive`).expect(200);
      expect(archived.body).toMatchObject({ archived: true });
      expect((await api(mgr).get('/task-recurrences').expect(200)).body.map((r: any) => r.id)).not.toContain(rule.body.id);
      expect((await api(mgr).get('/task-recurrences?archived=true').expect(200)).body.map((r: any) => r.id)).toContain(rule.body.id);
      const day = addDays(istDay(new Date()), 3);
      await recurrences.generateAccount(A.accountId, earlyOf(day));
      expect((await tasksOf(ali)).filter((t) => t.recurrenceId === rule.body.id && t.occurrenceDate === day)).toHaveLength(0);
      await api(mgr).patch(`/task-recurrences/${rule.body.id}`).send({ title: 'Olmaz' }).expect(400);

      // Yetki ve yalıtım.
      await api(ali).post(`/task-recurrences/${rule.body.id}/restore`).expect(403);
      await api(kadikoyMgr).post(`/task-recurrences/${rule.body.id}/restore`).expect(404);
      await api(B, B).post(`/task-recurrences/${rule.body.id}/restore`).expect(404);
      const restored = await api(mgr).post(`/task-recurrences/${rule.body.id}/restore`).expect(200);
      expect(restored.body).toMatchObject({ archived: false });
      await api(mgr).delete(`/task-recurrences/${rule.body.id}`).expect(200);
    });
  });

  // ---------------------------------------------------------------------------
  describe('hedefler', () => {
    it('bireysel: her kişiye ayrı görev açılır; bildirim seçimi kişi başınadır', async () => {
      const res = await api(mgr)
        .post('/tasks')
        .send({
          branchId: A.branchId,
          title: 'Stok rafını düzenle',
          targetKind: 'PERSON',
          assignees: [{ membershipId: ali.membershipId }, { membershipId: veli.membershipId, notify: false }],
        })
        .expect(201);
      expect(res.body).toMatchObject({ targetKind: 'PERSON', createdCount: 2, targetKindLabel: 'Bireysel' });
      expect(res.body.groupId).toEqual(expect.any(String));
      const aliTask = (await tasksOf(ali)).find((t) => t.groupId === res.body.groupId);
      const veliTask = (await tasksOf(veli)).find((t) => t.groupId === res.body.groupId);
      expect(aliTask).toMatchObject({ assigneeId: ali.membershipId, canComplete: true, reportKey: `group:${res.body.groupId}` });
      expect(veliTask).toMatchObject({ assigneeId: veli.membershipId });
      expect(aliTask.id).not.toBe(veliTask.id);
      expect((await notes(ali, 'TASK_ASSIGNED')).some((n) => n.title.includes('Stok rafını düzenle'))).toBe(true);
      expect((await notes(veli, 'TASK_ASSIGNED')).some((n) => n.title.includes('Stok rafını düzenle'))).toBe(false);
      // Biri tamamlar, diğerininki açık kalır.
      await api(ali).post(`/tasks/${aliTask.id}/complete`).send({ done: true }).expect(201);
      expect((await api(veli).get(`/tasks/${veliTask.id}`).expect(200)).body.status).toBe('OPEN');
      await api(ali).get(`/tasks/${veliTask.id}`).expect(404);
    });

    it('bireysel hedef denetlenir: kişi yok, başka şubeden kişi, rol karışımı', async () => {
      const base = { branchId: A.branchId, title: 'Hedef denemesi' };
      await api(mgr).post('/tasks').send({ ...base, targetKind: 'PERSON' }).expect(400);
      await api(mgr).post('/tasks').send({ ...base, targetKind: 'PERSON', assignees: [{ membershipId: zeynep.membershipId }] }).expect(400);
      await api(mgr).post('/tasks').send({ ...base, targetKind: 'TEAM', assignees: [{ membershipId: ali.membershipId }] }).expect(400);
      await api(mgr).post('/tasks').send({ ...base, targetKind: 'ROLE' }).expect(400);
      await api(mgr).post('/tasks').send({ ...base, targetKind: 'ROLE', roles: [{ roleId: A.accountId }] }).expect(400);
      await api(mgr).post('/tasks').send({ ...base, targetKind: 'ROLE', roles: [{ roleId: roleIds['Personel'] }], assignees: [{ membershipId: ali.membershipId }] }).expect(400);
    });

    it('rol tabanlı: o rolü taşıyan şube çalışanları görür ve tamamlar; başka rol ve başka şube göremez', async () => {
      const res = await api(mgr)
        .post('/tasks')
        .send({ branchId: A.branchId, title: 'Vardiya devir notu', targetKind: 'ROLE', roles: [{ roleId: roleIds['Vardiya Sorumlusu'] }] })
        .expect(201);
      expect(res.body).toMatchObject({ targetKind: 'ROLE', targetKindLabel: 'Rol tabanlı', roleNames: ['Vardiya Sorumlusu'], assigneeId: null, createdCount: 1 });
      const id = res.body.id;
      expect((await tasksOf(ali)).map((t) => t.id)).not.toContain(id);
      await api(ali).get(`/tasks/${id}`).expect(404);
      await api(ali).post(`/tasks/${id}/complete`).send({ done: true }).expect(404);
      await api(zeynep).get(`/tasks/${id}`).expect(404);
      expect((await notes(lead, 'TASK_ASSIGNED')).some((n) => n.title.includes('Vardiya devir notu'))).toBe(true);
      expect((await notes(ali, 'TASK_ASSIGNED')).some((n) => n.title.includes('Vardiya devir notu'))).toBe(false);
      const seen = (await tasksOf(lead)).find((t) => t.id === id);
      expect(seen).toMatchObject({ canComplete: true });
      const done = await api(lead).post(`/tasks/${id}/complete`).send({ done: true }).expect(201);
      expect(done.body).toMatchObject({ status: 'DONE', completedByName: 'Lale Sorumlu' });
    });

    it('rol tabanlı kural: rol, görev açıldığı anda çözülür; bildirim istemeyen role bildirim gitmez', async () => {
      const tomorrow = addDays(istDay(new Date()), 1);
      const rule = await api(mgr)
        .post('/task-recurrences')
        .send({
          branchId: A.branchId,
          title: 'Kasa devri',
          frequency: 'DAILY',
          targetKind: 'ROLE',
          roles: [{ roleId: roleIds['Personel'] }, { roleId: roleIds['Vardiya Sorumlusu'], notify: false }],
          startsOn: tomorrow,
        })
        .expect(201);
      expect(rule.body).toMatchObject({ targetKind: 'ROLE' });
      expect(rule.body.roles).toEqual(
        expect.arrayContaining([
          { roleId: roleIds['Personel'], name: 'Personel', notify: true },
          { roleId: roleIds['Vardiya Sorumlusu'], name: 'Vardiya Sorumlusu', notify: false },
        ]),
      );
      await recurrences.generateAccount(A.accountId, earlyOf(tomorrow));
      const forAli = (await tasksOf(ali)).filter((t) => t.recurrenceId === rule.body.id);
      expect(forAli).toHaveLength(1);
      expect((await tasksOf(lead)).filter((t) => t.recurrenceId === rule.body.id)).toHaveLength(1);
      expect((await tasksOf(zeynep)).filter((t) => t.recurrenceId === rule.body.id)).toHaveLength(0);
      expect((await notes(ali, 'TASK_ASSIGNED')).filter((n) => n.title.includes('Kasa devri'))).toHaveLength(1);
      expect((await notes(lead, 'TASK_ASSIGNED')).filter((n) => n.title.includes('Kasa devri'))).toHaveLength(0);
      await api(mgr).post(`/task-recurrences/${rule.body.id}/archive`).expect(200);
    });

    it('bireysel kural: her kişi için ayrı görev açılır, tekrar çalışınca çoğalmaz', async () => {
      const tomorrow = addDays(istDay(new Date()), 1);
      const rule = await api(mgr)
        .post('/task-recurrences')
        .send({
          branchId: A.branchId,
          title: 'Kişisel istasyon temizliği',
          frequency: 'MULTI_DAILY',
          times: ['10:00', '16:00'],
          targetKind: 'PERSON',
          assignees: [{ membershipId: ali.membershipId }, { membershipId: veli.membershipId, notify: false }],
          startsOn: tomorrow,
        })
        .expect(201);
      expect(rule.body.assignees).toEqual(
        expect.arrayContaining([
          { membershipId: ali.membershipId, fullName: 'Ali Yılmaz', notify: true },
          { membershipId: veli.membershipId, fullName: 'Veli Demir', notify: false },
        ]),
      );
      await recurrences.generateAccount(A.accountId, earlyOf(tomorrow));
      await recurrences.generateAccount(A.accountId, earlyOf(tomorrow));
      expect((await tasksOf(ali)).filter((t) => t.recurrenceId === rule.body.id)).toHaveLength(2);
      expect((await tasksOf(veli)).filter((t) => t.recurrenceId === rule.body.id)).toHaveLength(2);
      expect((await tasksOf(mgr)).filter((t) => t.recurrenceId === rule.body.id)).toHaveLength(4);
      // Günlük çokluda saat başına değil, günde tek bildirim.
      expect((await notes(ali, 'TASK_ASSIGNED')).filter((n) => n.title.includes('Kişisel istasyon temizliği'))).toHaveLength(1);
      expect((await notes(veli, 'TASK_ASSIGNED')).filter((n) => n.title.includes('Kişisel istasyon temizliği'))).toHaveLength(0);
      await api(mgr).post(`/task-recurrences/${rule.body.id}/archive`).expect(200);
    });
  });

  // ---------------------------------------------------------------------------
  describe('bayraklar ve acil görev', () => {
    it('yeni acil görev: ekip görevi açılır ve şubedeki herkese hemen bildirilir', async () => {
      await api(ali).post('/tasks/urgent').send({ branchId: A.branchId, title: 'Olmaz' }).expect(403);
      await api(kadikoyMgr).post('/tasks/urgent').send({ branchId: A.branchId, title: 'Olmaz' }).expect(403);
      await api(B, B).post('/tasks/urgent').send({ branchId: A.branchId, title: 'Olmaz' }).expect(404);
      const res = await api(mgr).post('/tasks/urgent').send({ branchId: A.branchId, title: 'Bulaşık makinesi su kaçırıyor' }).expect(201);
      expect(res.body).toMatchObject({ urgent: true, targetKind: 'TEAM', status: 'OPEN' });
      expect(res.body.dueAt).toEqual(expect.any(String));
      for (const p of [ali, veli, lead]) {
        const n = (await notes(p, 'TASK_URGENT')).filter((x) => x.title.includes('Bulaşık makinesi'));
        expect(n).toHaveLength(1);
        expect(n[0].title).toMatch(/^Acil görev:/);
      }
      expect(await notes(zeynep, 'TASK_URGENT')).toHaveLength(0);
      expect((await notes(mgr, 'TASK_URGENT')).filter((x) => x.title.includes('Bulaşık makinesi'))).toHaveLength(0);
      // Acil görev listede en üstte.
      expect((await tasksOf(ali))[0].id).toBe(res.body.id);
      await api(mgr).delete(`/tasks/${res.body.id}`).expect(200);
    });

    it('acil bireysel görevde "bildirim gitmesin" seçimi geçersizdir', async () => {
      const res = await api(mgr)
        .post('/tasks')
        .send({ branchId: A.branchId, title: 'Müşteri şikâyeti: masa 4', urgent: true, assignees: [{ membershipId: veli.membershipId, notify: false }] })
        .expect(201);
      expect((await notes(veli, 'TASK_URGENT')).filter((x) => x.title.includes('masa 4'))).toHaveLength(1);
      await api(mgr).delete(`/tasks/${res.body.id}`).expect(200);
    });

    it('açıklama zorunlu görev açıklama yazılmadan tamamlanamaz', async () => {
      const res = await api(mgr).post('/tasks').send({ branchId: A.branchId, title: 'Soğutucu sıcaklıkları', noteRequired: true }).expect(201);
      expect(res.body).toMatchObject({ noteRequired: true, photoRequired: false });
      const id = res.body.id;
      const blocked = await api(ali).post(`/tasks/${id}/complete`).send({ done: true }).expect(400);
      expect(blocked.body.code).toBe('NOTE_REQUIRED');
      await api(ali).post(`/tasks/${id}/complete`).send({ done: true, note: '   ' }).expect(400);
      // Not en çok 2000 karakter.
      await api(ali).post(`/tasks/${id}/complete`).send({ done: true, note: 'a'.repeat(2001) }).expect(400);
      await api(ali).post(`/tasks/${id}/complete`).send({ done: true, note: 'a'.repeat(2000) }).expect(201);
      await api(ali).post(`/tasks/${id}/complete`).send({ done: false }).expect(201);
      const done = await api(ali).post(`/tasks/${id}/complete`).send({ done: true, note: 'Dolap 1: 3°C, dolap 2: 4°C' }).expect(201);
      expect(done.body).toMatchObject({ status: 'DONE', completionNote: 'Dolap 1: 3°C, dolap 2: 4°C', completedByMe: true });
      await api(mgr).delete(`/tasks/${id}`).expect(200);
    });

    it('resim zorunlu görev fotoğrafsız tamamlanamaz', async () => {
      const res = await api(mgr).post('/tasks').send({ branchId: A.branchId, title: 'Vitrin fotoğrafı', photoRequired: true }).expect(201);
      const blocked = await api(ali).post(`/tasks/${res.body.id}/complete`).send({ done: true }).expect(400);
      expect(blocked.body.code).toBe('PHOTO_REQUIRED');
      await api(ali).post(`/tasks/${res.body.id}/photos`).attach('photo', JPEG, 'a.jpg').expect(201);
      await api(ali).post(`/tasks/${res.body.id}/complete`).send({ done: true }).expect(201);
      await api(mgr).delete(`/tasks/${res.body.id}`).expect(200);
    });
  });

  // ---------------------------------------------------------------------------
  describe('madde düzeyinde fotoğraf ve not', () => {
    let taskId: string;
    let items: any[];

    it('fotoğraf zorunlu madde fotoğraf eklenmeden işaretlenemez', async () => {
      const res = await api(mgr)
        .post('/tasks')
        .send({ branchId: A.branchId, title: 'Kapanış kontrolü', checklist: [{ text: 'Ocaklar kapalı', photoRequired: true }, 'Çöpler atıldı'] })
        .expect(201);
      taskId = res.body.id;
      items = res.body.checklist;
      expect(items).toEqual([
        expect.objectContaining({ text: 'Ocaklar kapalı', photoRequired: true, done: false, photoCount: 0 }),
        expect.objectContaining({ text: 'Çöpler atıldı', photoRequired: false, done: false }),
      ]);
      const blocked = await api(ali).post(`/tasks/${taskId}/checklist/0`).send({ done: true }).expect(400);
      expect(blocked.body.code).toBe('ITEM_PHOTO_REQUIRED');
      // Tamamlama da aynı nedenle engellenir.
      const blocked2 = await api(ali).post(`/tasks/${taskId}/complete`).send({ done: true }).expect(400);
      expect(blocked2.body.code).toBe('ITEM_PHOTO_REQUIRED');
    });

    it('maddeye fotoğraf ve not eklenir; işaretleyen ve zamanı görünür', async () => {
      await api(ali).post(`/tasks/${taskId}/photos?itemId=yok`).attach('photo', JPEG, 'a.jpg').expect(400);
      await api(zeynep).post(`/tasks/${taskId}/photos?itemId=${items[0].id}`).attach('photo', JPEG, 'a.jpg').expect(404);
      const up = await api(ali).post(`/tasks/${taskId}/photos?itemId=${items[0].id}`).attach('photo', JPEG, 'a.jpg').expect(201);
      expect(up.body.checklist[0]).toMatchObject({ photoCount: 1 });
      expect(up.body.photos).toEqual([expect.objectContaining({ itemId: items[0].id, mine: true })]);
      const step = await api(ali).post(`/tasks/${taskId}/checklist/0`).send({ done: true, note: 'Hepsi kapalı, vana da kapatıldı' }).expect(201);
      expect(step.body.checklist[0]).toMatchObject({ done: true, note: 'Hepsi kapalı, vana da kapatıldı', doneByName: 'Ali Yılmaz' });
      expect(step.body.checklist[0].doneAt).toEqual(expect.any(String));
      // Yalnızca not.
      const noted = await api(ali).post(`/tasks/${taskId}/checklist/1`).send({ note: 'Arka kapıdaki konteyner dolu' }).expect(201);
      expect(noted.body.checklist[1]).toMatchObject({ done: false, note: 'Arka kapıdaki konteyner dolu' });
      await api(ali).post(`/tasks/${taskId}/checklist/1`).send({}).expect(400);
      await api(veli).post(`/tasks/${taskId}/checklist/1`).send({ done: true }).expect(201);
    });

    it('bir maddeye en fazla 3 fotoğraf eklenir', async () => {
      await api(ali).post(`/tasks/${taskId}/photos?itemId=${items[0].id}`).attach('photo', JPEG, 'b.jpg').expect(201);
      await api(ali).post(`/tasks/${taskId}/photos?itemId=${items[0].id}`).attach('photo', JPEG, 'c.jpg').expect(201);
      await api(ali).post(`/tasks/${taskId}/photos?itemId=${items[0].id}`).attach('photo', JPEG, 'd.jpg').expect(400);
    });

    it('fotoğraf zorunlu maddenin son fotoğrafı kaldırılınca işaret de kalkar', async () => {
      let view = (await api(ali).get(`/tasks/${taskId}`).expect(200)).body;
      for (const p of view.photos) await api(ali).delete(`/tasks/${taskId}/photos/${p.id}`).expect(200);
      view = (await api(ali).get(`/tasks/${taskId}`).expect(200)).body;
      expect(view.checklist[0]).toMatchObject({ done: false, photoCount: 0 });
      await api(ali).post(`/tasks/${taskId}/photos?itemId=${items[0].id}`).attach('photo', JPEG, 'e.jpg').expect(201);
      await api(ali).post(`/tasks/${taskId}/checklist/0`).send({ done: true }).expect(201);
      const done = await api(ali).post(`/tasks/${taskId}/complete`).send({ done: true }).expect(201);
      expect(done.body.status).toBe('DONE');
    });

    it('başka hesap maddeyi işaretleyemez, fotoğraf ekleyemez', async () => {
      await api(B, B).post(`/tasks/${taskId}/checklist/0`).send({ done: false }).expect(404);
      await api(B, B).post(`/tasks/${taskId}/photos?itemId=${items[0].id}`).attach('photo', JPEG, 'a.jpg').expect(404);
      await api(B, B).get(`/tasks/${taskId}`).expect(404);
    });
  });

  // ---------------------------------------------------------------------------
  describe('şablon kitaplığı ve madde havuzu', () => {
    let templateId: string;

    it('madde havuzuna toplu ekleme yapılır; yinelenenler atlanır', async () => {
      await api(ali).post('/task-pool-items').send({ texts: ['Olmaz'] }).expect(403);
      await api(mgr).post('/task-pool-items').send({ texts: ['  ', ''] }).expect(400);
      await api(ali).get('/task-pool-items').expect(403);
      const res = await api(mgr)
        .post('/task-pool-items')
        .send({ texts: ['Zemin silindi', 'Tezgâh dezenfekte edildi', 'zemin silindi', '  '], category: 'Temizlik' })
        .expect(201);
      expect(res.body).toMatchObject({ added: 2, skipped: 1 });
      const again = await api(mgr).post('/task-pool-items').send({ texts: ['Zemin silindi', 'Buzdolabı sıcaklığı ölçüldü'], photoRequired: true }).expect(201);
      expect(again.body).toMatchObject({ added: 1, skipped: 1 });
      const list = (await api(mgr).get('/task-pool-items').expect(200)).body;
      expect(list.map((i: any) => i.text).sort((a: string, b: string) => a.localeCompare(b, 'tr'))).toEqual(['Buzdolabı sıcaklığı ölçüldü', 'Tezgâh dezenfekte edildi', 'Zemin silindi']);
      expect(list.find((i: any) => i.text === 'Zemin silindi')).toMatchObject({ category: 'Temizlik', photoRequired: false, archived: false });

      const item = list.find((i: any) => i.text === 'Tezgâh dezenfekte edildi');
      const edited = await api(mgr).patch(`/task-pool-items/${item.id}`).send({ text: 'Tezgâh ve raflar dezenfekte edildi', photoRequired: true }).expect(200);
      expect(edited.body).toMatchObject({ text: 'Tezgâh ve raflar dezenfekte edildi', photoRequired: true });
      await api(mgr).patch(`/task-pool-items/${item.id}`).send({ text: 'Zemin silindi' }).expect(409);

      await api(mgr).post(`/task-pool-items/${item.id}/archive`).expect(200);
      expect((await api(mgr).get('/task-pool-items').expect(200)).body.map((i: any) => i.id)).not.toContain(item.id);
      expect((await api(mgr).get('/task-pool-items?archived=true').expect(200)).body.map((i: any) => i.id)).toEqual([item.id]);
      await api(mgr).patch(`/task-pool-items/${item.id}`).send({ category: 'Olmaz' }).expect(400);
      const restored = await api(mgr).post(`/task-pool-items/${item.id}/restore`).expect(200);
      expect(restored.body.archived).toBe(false);

      // Başka hesap göremez ve değiştiremez.
      expect((await api(B, B).get('/task-pool-items').expect(200)).body).toEqual([]);
      await api(B, B).patch(`/task-pool-items/${item.id}`).send({ category: 'Başka' }).expect(404);
      await api(B, B).post(`/task-pool-items/${item.id}/archive`).expect(404);
    });

    it('şablon oluşturulur, düzenlenir; aynı adla ikinci şablon açılamaz', async () => {
      await api(ali).post('/task-templates').send({ name: 'Olmaz', items: ['a madde'] }).expect(403);
      await api(ali).get('/task-templates').expect(403);
      const res = await api(mgr)
        .post('/task-templates')
        .send({
          name: 'Açılış kontrol listesi',
          description: 'Her sabah açılıştan önce',
          items: [{ text: 'Kasa açıldı' }, { text: 'Vitrin dolduruldu', photoRequired: true }, 'Müzik açıldı'],
          noteRequired: true,
        })
        .expect(201);
      templateId = res.body.id;
      expect(res.body).toMatchObject({ name: 'Açılış kontrol listesi', itemCount: 3, photoItemCount: 1, noteRequired: true, photoRequired: false, archived: false, usedByTasks: 0 });
      expect(res.body.items).toEqual([
        { text: 'Kasa açıldı', photoRequired: false },
        { text: 'Vitrin dolduruldu', photoRequired: true },
        { text: 'Müzik açıldı', photoRequired: false },
      ]);
      await api(mgr).post('/task-templates').send({ name: 'açılış kontrol listesi', items: ['x madde'] }).expect(409);
      await api(mgr).post('/task-templates').send({ name: 'Boş şablon', items: [] }).expect(400);
      const edited = await api(mgr).patch(`/task-templates/${templateId}`).send({ description: 'Açılıştan 30 dakika önce' }).expect(200);
      expect(edited.body.description).toBe('Açılıştan 30 dakika önce');
      // Başka hesap göremez ve değiştiremez.
      expect((await api(B, B).get('/task-templates').expect(200)).body).toEqual([]);
      await api(B, B).patch(`/task-templates/${templateId}`).send({ name: 'Başka' }).expect(404);
      await api(B, B).post(`/task-templates/${templateId}/archive`).expect(404);
      await api(B, B).post('/tasks').send({ branchId: B.branchId, title: 'Başka hesabın şablonu', templateId }).expect(400);
    });

    it('şablondan görev ve tekrar kuralı açılır; maddeler ve bayraklar şablondan gelir', async () => {
      const task = await api(mgr).post('/tasks').send({ branchId: A.branchId, title: 'Bugünkü açılış', templateId }).expect(201);
      expect(task.body).toMatchObject({ templateId, noteRequired: true, description: 'Açılıştan 30 dakika önce' });
      expect(task.body.checklist.map((i: any) => [i.text, i.photoRequired])).toEqual([
        ['Kasa açıldı', false],
        ['Vitrin dolduruldu', true],
        ['Müzik açıldı', false],
      ]);
      const tomorrow = addDays(istDay(new Date()), 1);
      const rule = await api(mgr).post('/task-recurrences').send({ branchId: A.branchId, title: 'Günlük açılış', frequency: 'DAILY', templateId, startsOn: tomorrow }).expect(201);
      expect(rule.body).toMatchObject({ noteRequired: true, checklist: ['Kasa açıldı', 'Vitrin dolduruldu', 'Müzik açıldı'] });
      expect(rule.body.items[1]).toEqual({ text: 'Vitrin dolduruldu', photoRequired: true });
      const list = (await api(mgr).get('/task-templates').expect(200)).body;
      expect(list.find((t: any) => t.id === templateId)).toMatchObject({ usedByTasks: 1, usedByRecurrences: 1 });
      await api(mgr).delete(`/tasks/${task.body.id}`).expect(200);
      await api(mgr).delete(`/task-recurrences/${rule.body.id}`).expect(200);
    });

    it('şablon arşivlenir ve geri alınır; arşivdeki şablondan görev açılmaz', async () => {
      const archived = await api(mgr).post(`/task-templates/${templateId}/archive`).expect(200);
      expect(archived.body.archived).toBe(true);
      expect((await api(mgr).get('/task-templates').expect(200)).body.map((t: any) => t.id)).not.toContain(templateId);
      expect((await api(mgr).get('/task-templates?archived=true').expect(200)).body.map((t: any) => t.id)).toContain(templateId);
      await api(mgr).patch(`/task-templates/${templateId}`).send({ name: 'Olmaz' }).expect(400);
      await api(mgr).post('/tasks').send({ branchId: A.branchId, title: 'Arşivden', templateId }).expect(400);
      const restored = await api(mgr).post(`/task-templates/${templateId}/restore`).expect(200);
      expect(restored.body.archived).toBe(false);
      for (const action of ['task.template_archived', 'task.template_restored']) {
        expect(await auditCount(action)).toBeGreaterThanOrEqual(1);
      }
    });
  });

  // ---------------------------------------------------------------------------
  describe('yönetici değerlendirmesi', () => {
    let taskId: string;

    it('tamamlanan görev değerlendirme kuyruğuna düşer', async () => {
      const res = await api(mgr).post('/tasks').send({ branchId: A.branchId, title: 'Teras düzeni', dueAt: hoursAhead(24) }).expect(201);
      taskId = res.body.id;
      await api(mgr).post(`/tasks/${taskId}/review`).send({ rating: 4 }).expect(400); // tamamlanmadı
      await api(ali).post(`/tasks/${taskId}/complete`).send({ done: true, note: 'Masalar silindi' }).expect(201);
      const queue = (await api(mgr).get('/tasks/review-queue').expect(200)).body;
      expect(queue.tasks.map((t: any) => t.id)).toContain(taskId);
      expect(queue.summary.pending).toBe(queue.tasks.length);
      expect(queue.tasks.find((t: any) => t.id === taskId)).toMatchObject({ reviewPending: true, canReview: true, review: null, completedByName: 'Ali Yılmaz', onTime: true });
      // Personel kuyruğu göremez; başka şubenin müdürü boş görür; başka hesap boş görür.
      await api(ali).get('/tasks/review-queue').expect(403);
      expect((await api(kadikoyMgr).get('/tasks/review-queue').expect(200)).body.tasks.map((t: any) => t.id)).not.toContain(taskId);
      expect((await api(B, B).get('/tasks/review-queue').expect(200)).body.tasks).toEqual([]);
    });

    it('yalnızca şubenin yöneticisi değerlendirir; puan 1 ile 5 arasıdır', async () => {
      await api(ali).post(`/tasks/${taskId}/review`).send({ rating: 5 }).expect(403);
      await api(kadikoyMgr).post(`/tasks/${taskId}/review`).send({ rating: 5 }).expect(404);
      await api(B, B).post(`/tasks/${taskId}/review`).send({ rating: 5 }).expect(404);
      await api(mgr).post(`/tasks/${taskId}/review`).send({ rating: 0 }).expect(400);
      await api(mgr).post(`/tasks/${taskId}/review`).send({ rating: 6 }).expect(400);
      await api(mgr).post(`/tasks/${taskId}/review`).send({ rating: 4.5 }).expect(400);
      const res = await api(mgr).post(`/tasks/${taskId}/review`).send({ rating: 4, comment: 'Düzgün, sandalyeler de hizalanmalı' }).expect(201);
      expect(res.body.review).toMatchObject({ rating: 4, comment: 'Düzgün, sandalyeler de hizalanmalı', reviewedByName: 'Merkez Müdürü' });
      expect(res.body.reviewPending).toBe(false);
      expect((await api(mgr).get('/tasks/review-queue').expect(200)).body.tasks.map((t: any) => t.id)).not.toContain(taskId);
    });

    it('personel değerlendirmeyi görür ve bildirim alır; değerlendirilmiş görevi yeniden açamaz', async () => {
      const mine = (await api(ali).get(`/tasks/${taskId}`).expect(200)).body;
      expect(mine.review).toMatchObject({ rating: 4, comment: 'Düzgün, sandalyeler de hizalanmalı' });
      const n = (await notes(ali, 'TASK_REVIEWED')).filter((x) => x.title.includes('Teras düzeni'));
      expect(n).toHaveLength(1);
      expect(n[0].body).toMatch(/^4 \/ 5/);
      await api(ali).post(`/tasks/${taskId}/complete`).send({ done: false }).expect(403);
    });

    it('değerlendirme güncellenir, geri alınır; yeniden açılınca silinir', async () => {
      const upd = await api(mgr).post(`/tasks/${taskId}/review`).send({ rating: 5 }).expect(201);
      expect(upd.body.review).toMatchObject({ rating: 5, comment: null });
      await api(ali).delete(`/tasks/${taskId}/review`).expect(403);
      const cleared = await api(mgr).delete(`/tasks/${taskId}/review`).expect(200);
      expect(cleared.body).toMatchObject({ review: null, reviewPending: true });
      await api(mgr).delete(`/tasks/${taskId}/review`).expect(400);
      await api(mgr).post(`/tasks/${taskId}/review`).send({ rating: 3 }).expect(201);
      const reopened = await api(mgr).post(`/tasks/${taskId}/complete`).send({ done: false }).expect(201);
      // Açıklama silinmez: yeniden tamamlarken düzenlenebilir.
      expect(reopened.body).toMatchObject({ status: 'OPEN', review: null, completionNote: 'Masalar silindi', completedByName: null });
      // İlk tamamlamada yarına kadar süre vardı. Yeniden açılan görevde
      // süreyi kaldırınca rapor görevi oluşturulduğu güne yazar.
      const updated = await api(mgr).patch(`/tasks/${taskId}`).send({ dueAt: null }).expect(200);
      expect(updated.body.dueAt).toBeNull();
      for (const action of ['task.reviewed', 'task.review_updated', 'task.review_removed']) {
        expect(await auditCount(action)).toBeGreaterThanOrEqual(1);
      }
    });

    it('kişi kendi tamamladığı görevi değerlendiremez; kendi tamamladığı kuyruğuna düşmez', async () => {
      await api(mgr).post(`/tasks/${taskId}/complete`).send({ done: true }).expect(201);
      await api(mgr).post(`/tasks/${taskId}/review`).send({ rating: 5 }).expect(403);
      expect((await api(mgr).get('/tasks/review-queue').expect(200)).body.tasks.map((t: any) => t.id)).not.toContain(taskId);
      // Hesap sahibi değerlendirebilir.
      expect((await api(A).get('/tasks/review-queue').expect(200)).body.tasks.map((t: any) => t.id)).toContain(taskId);
      await api(A).post(`/tasks/${taskId}/review`).send({ rating: 2, comment: 'Eksik' }).expect(201);
    });
  });

  // ---------------------------------------------------------------------------
  describe('gecikme ve hatırlatma', () => {
    it('süresi geçmiş görev listelenir; hatırlatma hedefteki kişilere gider ve bir saat içinde yinelenmez', async () => {
      const res = await api(mgr)
        .post('/tasks')
        .send({ branchId: A.branchId, title: 'Sipariş teslim alma', dueAt: hoursAgo(3), assignees: [{ membershipId: veli.membershipId, notify: false }] })
        .expect(201);
      const id = res.body.id;
      const overdue = (await api(mgr).get('/tasks/overdue').expect(200)).body;
      expect(overdue.remindCooldownMinutes).toBe(60);
      const row = overdue.tasks.find((t: any) => t.id === id);
      expect(row).toMatchObject({ canRemind: true, assigneeName: 'Veli Demir' });
      expect(row.overdueHours).toBeGreaterThanOrEqual(2);
      await api(ali).get('/tasks/overdue').expect(403);
      expect((await api(kadikoyMgr).get('/tasks/overdue').expect(200)).body.tasks.map((t: any) => t.id)).not.toContain(id);
      expect((await api(B, B).get('/tasks/overdue').expect(200)).body.tasks).toEqual([]);

      await api(veli).post(`/tasks/${id}/remind`).expect(403);
      await api(kadikoyMgr).post(`/tasks/${id}/remind`).expect(404);
      await api(B, B).post(`/tasks/${id}/remind`).expect(404);
      const sent = await api(mgr).post(`/tasks/${id}/remind`).expect(201);
      expect(sent.body.lastRemindedAt).toEqual(expect.any(String));
      const n = (await notes(veli, 'TASK_OVERDUE')).filter((x) => x.title.includes('Sipariş teslim alma'));
      expect(n).toHaveLength(1);
      expect(await notes(ali, 'TASK_OVERDUE')).toHaveLength(0);
      const again = await api(mgr).post(`/tasks/${id}/remind`).expect(409);
      expect(again.body.code).toBe('REMIND_TOO_SOON');
      expect((await api(mgr).get('/tasks/overdue').expect(200)).body.tasks.find((t: any) => t.id === id).canRemind).toBe(false);

      // Süresi geçmemiş ya da tamamlanmış görev için hatırlatma olmaz.
      const fresh = await api(mgr).post('/tasks').send({ branchId: A.branchId, title: 'Yarınki iş', dueAt: hoursAhead(24) }).expect(201);
      await api(mgr).post(`/tasks/${fresh.body.id}/remind`).expect(400);
      await api(mgr).delete(`/tasks/${fresh.body.id}`).expect(200);
      await api(veli).post(`/tasks/${id}/complete`).send({ done: true }).expect(201);
      await api(mgr).post(`/tasks/${id}/remind`).expect(400);
    });
  });

  // ---------------------------------------------------------------------------
  describe('günün görevleri', () => {
    it('gün, hedef türü ve rol süzgeciyle günün görevleri gelir', async () => {
      const today = istDay(new Date());
      const day = (await api(mgr).get('/tasks/day').expect(200)).body;
      expect(day).toMatchObject({ day: today, today, isToday: true, previousDay: addDays(today, -1), nextDay: addDays(today, 1) });
      expect(day.roles.map((r: any) => r.name)).toEqual(expect.arrayContaining(['Personel', 'Vardiya Sorumlusu', 'Şube Müdürü']));
      expect(day.summary.total).toBe(day.tasks.length);
      expect(day.summary.done + day.summary.open).toBe(day.summary.total);
      expect(day.summary.byKind.TEAM + day.summary.byKind.PERSON + day.summary.byKind.ROLE).toBe(day.summary.total);
      expect(day.tasks.every((t: any) => t.branchId === A.branchId)).toBe(true);
      expect(day.summary.byKind.ROLE).toBeGreaterThanOrEqual(1);

      const roleOnly = (await api(mgr).get('/tasks/day?targetKind=ROLE').expect(200)).body;
      expect(roleOnly.tasks.length).toBe(day.summary.byKind.ROLE);
      expect(roleOnly.tasks.every((t: any) => t.targetKind === 'ROLE')).toBe(true);

      const byRole = (await api(mgr).get(`/tasks/day?roleId=${roleIds['Vardiya Sorumlusu']}`).expect(200)).body;
      expect(byRole.tasks.map((t: any) => t.title)).toContain('Vardiya devir notu');
      expect(byRole.tasks.every((t: any) => t.targetKind === 'ROLE' || t.assigneeId === lead.membershipId)).toBe(true);

      // Yarın: günlük çoklu ve yarın başlayan kuralların görevleri.
      const tomorrow = (await api(mgr).get(`/tasks/day?day=${addDays(today, 1)}`).expect(200)).body;
      expect(tomorrow.isToday).toBe(false);
      expect(tomorrow.tasks.filter((t: any) => t.title === 'Tuvalet kontrolü')).toHaveLength(3);
      expect(tomorrow.tasks.every((t: any) => t.carried === false)).toBe(true);
      await api(mgr).get('/tasks/day?day=2027-13-45').expect(400);
      await api(mgr).get('/tasks/day?targetKind=HERKES').expect(400);
    });

    it('personel yalnızca kendi görebildiği görevleri görür; rol listesi gelmez; başka hesap boş görür', async () => {
      const mine = (await api(ali).get('/tasks/day').expect(200)).body;
      expect(mine.roles).toEqual([]);
      expect(mine.tasks.map((t: any) => t.title)).not.toContain('Vardiya devir notu');
      expect(mine.tasks.every((t: any) => t.canManage === false)).toBe(true);
      const zeynepDay = (await api(zeynep).get('/tasks/day').expect(200)).body;
      expect(zeynepDay.tasks).toEqual([]);
      const other = (await api(B, B).get('/tasks/day').expect(200)).body;
      expect(other.tasks).toEqual([]);
      expect(other.summary.total).toBe(0);
      // Başka şubenin süzgeci müdüre o şubeyi açmaz.
      const kadikoy = (await api(mgr).get(`/tasks/day?branchId=${kadikoyId}`).expect(200)).body;
      expect(kadikoy.tasks).toEqual([]);
    });

    it('bugüne bakarken önceki günlerden kalan açık görev "devreden" olarak gelir', async () => {
      const res = await api(mgr).post('/tasks').send({ branchId: A.branchId, title: 'Dünden kalan iş', dueAt: hoursAgo(30) }).expect(201);
      const day = (await api(mgr).get('/tasks/day').expect(200)).body;
      const row = day.tasks.find((t: any) => t.id === res.body.id);
      expect(row).toMatchObject({ carried: true });
      expect(day.summary.carried).toBeGreaterThanOrEqual(1);
      expect(day.summary.overdue).toBeGreaterThanOrEqual(1);
      await api(mgr).delete(`/tasks/${res.body.id}`).expect(200);
    });
  });

  // ---------------------------------------------------------------------------
  describe('görev raporları', () => {
    it('genel rapor: kişi, görev, şube ve değerlendiren tabloları', async () => {
      const r = (await api(mgr).get('/task-reports/general').expect(200)).body;
      expect(r.days).toBe(30);
      expect(r.totals.total).toBeGreaterThan(0);
      expect(r.totals.done + r.totals.open).toBe(r.totals.total);
      expect(r.totals.completionRate).toBe(Math.round((r.totals.done / r.totals.total) * 100));
      const aliRow = r.people.find((p: any) => p.name === 'Ali Yılmaz');
      expect(aliRow.completed).toBe(2); // Stok rafı ve kapanış kontrolü
      expect(aliRow.onTime + aliRow.late).toBe(aliRow.completed);
      expect(aliRow.assigned).toBeGreaterThanOrEqual(1);
      expect(aliRow.successRate).toBe(Math.round((aliRow.assignedDone / aliRow.assigned) * 100));
      const veliRow = r.people.find((p: any) => p.name === 'Veli Demir');
      expect(veliRow.late).toBeGreaterThanOrEqual(1); // süresi geçtikten sonra tamamladı
      const def = r.tasks.find((t: any) => t.title === 'Stok rafını düzenle');
      expect(def).toMatchObject({ total: 2, done: 1, completionRate: 50, targetKind: 'PERSON', targetLabel: '2 personel', typeLabel: 'Tek seferlik' });
      expect(def.key).toMatch(/^group:/);
      expect(r.tasks.find((t: any) => t.title === 'Tuvalet kontrolü')).toBeUndefined(); // yarının görevleri aralık dışında
      expect(r.tasks.find((t: any) => t.title === 'Teras düzeni')).toMatchObject({ total: 1, done: 1, averageRating: 2 });
      expect(r.branches.map((b: any) => b.name)).toEqual(['Merkez']);
      expect(r.reviewers.find((x: any) => x.name === 'Hesap Sahibi')).toMatchObject({ count: 1, averageRating: 2, distribution: [0, 1, 0, 0, 0], sameScore: false });

      // Yarını da kapsayan aralık: günlük çoklu görev tek satırda, üç görevle.
      const today = istDay(new Date());
      const wide = (await api(mgr).get(`/task-reports/general?from=${today}&to=${addDays(today, 1)}`).expect(200)).body;
      expect(wide.tasks.find((t: any) => t.title === 'Tuvalet kontrolü')).toMatchObject({ total: 3, done: 0, archived: true });
      await api(mgr).get(`/task-reports/general?from=${addDays(today, 1)}&to=${today}`).expect(400);
      await api(mgr).get(`/task-reports/general?from=${addDays(today, -400)}&to=${today}`).expect(400);
    });

    it('genel rapor yetki ve yalıtım: personel göremez, başka şube ve başka hesap bu görevleri görmez', async () => {
      await api(ali).get('/task-reports/general').expect(403);
      await api(ali).get('/task-reports/general/export').expect(403);
      const kadikoy = (await api(kadikoyMgr).get('/task-reports/general').expect(200)).body;
      expect(kadikoy.totals.total).toBe(0);
      expect(kadikoy.people).toEqual([]);
      const other = (await api(B, B).get('/task-reports/general').expect(200)).body;
      expect(other.totals.total).toBe(0);
      await api(mgr).get(`/task-reports/general?branchId=${kadikoyId}`).expect(404);
      // Hesap sahibi bütün şubeleri görür.
      const all = (await api(A).get('/task-reports/general').expect(200)).body;
      expect(all.totals.total).toBeGreaterThan(0);
    });

    it('genel rapor önceki eş uzunluktaki dönemi hesaplar; aralık dışı ve başka şube karışmaz', async () => {
      const branchId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kıyas Şubesi' }).expect(201)).body.id;
      const boss = await invite('Şube Müdürü', 'Kıyas Müdürü', [{ branchId }]);
      const today = istDay(new Date());
      const task = async (day: string, clock: string, rating?: number) => {
        const { id } = (await api(boss).post('/tasks').send({ branchId, title: `Kıyas ${day}`, dueAt: `${day}T${clock}+03:00` }).expect(201)).body;
        if (!rating) return;
        await api(boss).post(`/tasks/${id}/complete`).send({ done: true }).expect(201);
        await api(A).post(`/tasks/${id}/review`).send({ rating }).expect(201);
      };
      const general = async (from: string, to: string) => (await api(boss).get(`/task-reports/general?from=${from}&to=${to}`).expect(200)).body;
      // Seçilen aralık yarından beş gün; önceki dönem bugün dahil son beş gün.
      await task(addDays(today, -5), '23:59:59', 1); // dönemden bir gün önce
      await task(addDays(today, -4), '00:00:00', 4); // ilk an, geç bitti
      await task(addDays(today, -2), '12:00:00'); // açık kaldı
      await task(today, '23:59:59', 5); // son an, zamanında bitti
      await task(addDays(today, 1), '00:00:00'); // seçilen aralık
      const r = await general(addDays(today, 1), addDays(today, 5));
      expect(r.totals).toMatchObject({ total: 1, done: 0, completionRate: 0 });
      expect(r.previous).toEqual({ from: addDays(today, -4), to: today, total: 3, done: 2, completionRate: 67, onTimeRate: 50, averageRating: 4.5 });
      expect((await general(addDays(today, 10), addDays(today, 12))).previous).toBeNull();
    });

    it('tek görev raporu: görevin geçmişi, kim, ne zaman, fotoğraf, not ve puan', async () => {
      const general = (await api(mgr).get('/task-reports/general').expect(200)).body;
      const key = general.tasks.find((t: any) => t.title === 'Teras düzeni').key;
      const r = (await api(mgr).get(`/task-reports/single?key=${key}`).expect(200)).body;
      expect(r).toMatchObject({ kind: 'task', title: 'Teras düzeni', typeLabel: 'Tek seferlik', targetKind: 'TEAM', from: null, to: null });
      expect(r.totals).toMatchObject({ total: 1, done: 1, notDone: 0, completionRate: 100, averageRating: 2 });
      expect(r.occurrences).toHaveLength(1);
      expect(r.occurrences[0]).toMatchObject({ status: 'DONE', completedByName: 'Merkez Müdürü', rating: 2, reviewComment: 'Eksik', reviewedByName: 'Hesap Sahibi' });
      expect(r.people).toEqual([expect.objectContaining({ name: 'Merkez Müdürü', completed: 1, share: 100 })]);

      const closing = general.tasks.find((t: any) => t.title === 'Kapanış kontrolü').key;
      const c = (await api(mgr).get(`/task-reports/single?key=${closing}`).expect(200)).body;
      expect(c.occurrences[0]).toMatchObject({ itemsDone: 2, itemsTotal: 2, completedByName: 'Ali Yılmaz' });
      expect(c.occurrences[0].photos).toHaveLength(1);
      expect(c.occurrences[0].itemNotes).toEqual(
        expect.arrayContaining([{ text: 'Ocaklar kapalı', note: 'Hepsi kapalı, vana da kapatıldı' }]),
      );

      const group = general.tasks.find((t: any) => t.title === 'Stok rafını düzenle').key;
      const g = (await api(mgr).get(`/task-reports/single?key=${group}`).expect(200)).body;
      expect(g).toMatchObject({ kind: 'group', targetKind: 'PERSON' });
      expect(g.totals).toMatchObject({ total: 2, done: 1, notDone: 1 });
      expect(g.occurrences.map((o: any) => o.targetLabel).sort()).toEqual(['Ali Yılmaz', 'Veli Demir']);

      // Yetki ve yalıtım.
      await api(ali).get(`/task-reports/single?key=${key}`).expect(403);
      await api(kadikoyMgr).get(`/task-reports/single?key=${key}`).expect(404);
      await api(B, B).get(`/task-reports/single?key=${key}`).expect(404);
      await api(mgr).get('/task-reports/single?key=gorev:1').expect(400);
      await api(mgr).get('/task-reports/single').expect(400);
    });

    it('tek görev raporu tekrarlı görevde bütün günleri toplar', async () => {
      const rules = (await api(mgr).get('/task-recurrences?archived=true').expect(200)).body;
      const rule = rules.find((x: any) => x.title === 'Tuvalet kontrolü');
      const r = (await api(mgr).get(`/task-reports/single?key=${rule.reportKey}`).expect(200)).body;
      expect(r).toMatchObject({ kind: 'recurrence', archived: true });
      expect(r.typeLabel).toMatch(/günde 3 kez/);
      expect(r.totals).toMatchObject({ total: 3, done: 0 });
      expect(r.days).toEqual([{ day: addDays(istDay(new Date()), 1), total: 3, done: 0 }]);
    });

    it('raporlar Excel ve CSV olarak dışa aktarılır; dışa aktarım denetim kaydına düşer', async () => {
      const xlsx = await api(mgr).get('/task-reports/general/export?table=people').buffer(true).parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      }).expect(200);
      expect(xlsx.headers['content-type']).toMatch(/spreadsheetml/);
      expect(xlsx.headers['content-disposition']).toMatch(/gorev-raporu_.*_kisiler\.xlsx/);
      expect((xlsx.body as Buffer).subarray(0, 2).toString()).toBe('PK');

      const csv = await api(mgr).get('/task-reports/general/export?table=tasks&format=csv').expect(200);
      expect(csv.headers['content-type']).toMatch(/text\/csv/);
      expect(csv.text).toMatch(/Görev;Plan;Hedef türü/);
      expect(csv.text).toMatch(/Stok rafını düzenle/);
      for (const table of ['branches', 'reviewers']) {
        const res = await api(mgr).get(`/task-reports/general/export?table=${table}&format=csv`).expect(200);
        expect(res.text.split('\n').length).toBeGreaterThanOrEqual(2);
      }
      await api(mgr).get('/task-reports/general/export?table=olmaz').expect(400);

      const general = (await api(mgr).get('/task-reports/general').expect(200)).body;
      const key = general.tasks.find((t: any) => t.title === 'Kapanış kontrolü').key;
      const single = await api(mgr).get(`/task-reports/single/export?key=${key}&format=csv`).expect(200);
      expect(single.headers['content-disposition']).toMatch(/gorev-gecmisi_kapanis-kontrolu_tum-zamanlar\.csv/);
      expect(single.text).toMatch(/Ali Yılmaz/);
      expect(single.text).toMatch(/Hepsi kapalı, vana da kapatıldı/);
      await api(ali).get(`/task-reports/single/export?key=${key}`).expect(403);
      await api(B, B).get(`/task-reports/single/export?key=${key}`).expect(404);

      const logs = (await api(A).get('/account/audit-logs?action=report.exported').expect(200)).body;
      const exported = (logs.items ?? logs).map((l: any) => l.entityId);
      expect(exported).toEqual(expect.arrayContaining(['tasks-general', 'tasks-single']));
    });
  });

  // ---------------------------------------------------------------------------
  describe('şube personeli ve veri dökümü', () => {
    it('rol listesi görev yöneticisine açıktır; personele ve başka hesaba kapalıdır', async () => {
      const roles = (await api(mgr).get('/tasks/roles').expect(200)).body;
      expect(roles.map((r: any) => r.id)).toEqual(expect.arrayContaining([roleIds['Personel'], roleIds['Vardiya Sorumlusu']]));
      await api(ali).get('/tasks/roles').expect(403);
      const other = (await api(B, B).get('/tasks/roles').expect(200)).body;
      expect(other.map((r: any) => r.id)).not.toContain(roleIds['Personel']);
    });

    it('şube personeli listesi rol kimliğini verir (rol seçimi için)', async () => {
      const staff = (await api(mgr).get(`/branches/${A.branchId}/staff`).expect(200)).body;
      expect(staff.find((s: any) => s.membershipId === lead.membershipId)).toMatchObject({ roleId: roleIds['Vardiya Sorumlusu'], roleName: 'Vardiya Sorumlusu' });
    });

    it('hesap veri dökümü görev tanımlarını içerir', async () => {
      const dump = (await api(A).get('/account/export').expect(200)).body;
      expect(dump.taskTemplates.map((t: any) => t.name)).toContain('Açılış kontrol listesi');
      expect(dump.taskPoolItems.length).toBeGreaterThanOrEqual(3);
      expect(dump.taskRecurrences.map((t: any) => t.title)).toContain('Tuvalet kontrolü');
    });
  });
});
