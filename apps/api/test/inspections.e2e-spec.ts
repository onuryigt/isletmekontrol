/**
 * 44. aşama: operasyon denetimi.
 *
 * Soru bankası (bölüm, yanıt türü, ağırlık, kritik soru, arşiv), form,
 * tarihli denetim (planlama, telefondan yanıtlama, fotoğraf ve not
 * zorunluluğu, puan, kritik soruyla kalma), düzeltici görev (kendiliğinden
 * ve elle), yeniden açma, iptal ve arşiv, zamanlanmış denetim ve gecikme
 * bildirimi, şube karşılaştırma raporu ve dışa aktarma. Şube kapsamı ve
 * hesaplar arası ayrım ayrıca denenir.
 */
import { INestApplication } from '@nestjs/common';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from 'pg';
import request from 'supertest';

import { InspectionsService } from '../src/inspections/inspections.service';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const TZ = 'Europe/Istanbul';
const istDay = (back: number) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - back * 86_400_000));
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

interface Person {
  token: string;
  membershipId: string;
}

describe('operasyon denetimi', () => {
  let app: INestApplication;
  let db: Client;
  let uploadDir: string;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let bm: Person; // Merkez şube müdürü
  let kmgr: Person; // Kadıköy şube müdürü
  let sl: Person; // Merkez vardiya sorumlusu (kendi denetimi)
  let staff: Person; // Merkez personeli
  let auditor: Person; // Denetçi (işletme kapsamı)
  let secHijyen: string;
  let secServis: string;
  const q: Record<string, string> = {};
  let formId: string;
  let form2Id: string;
  let insp1: string; // Merkez: başarısız (puan altı)
  let insp2: string; // Kadıköy: kritik soruyla başarısız
  let insp3: string; // Merkez: geçti, kendiliğinden görev yok

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const D0 = istDay(0);
  const TOMORROW = istDay(-1);

  async function invite(roleName: string, units: object[], name: string): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const roleId = roles.body.find((r: any) => r.name === roleName).id;
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('denetim'), roleId, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }

  const auditActions = async (action: string) => (await api(A).get('/account/audit-logs').query({ action, limit: 100 }).expect(200)).body.items as any[];
  const notes = async (p: { token: string }, kind: string) => ((await api(p).get('/notifications?limit=100').expect(200)).body.items as any[]).filter((n) => n.kind === kind);
  const detail = async (p: { token: string }, id: string) => (await api(p).get(`/inspections/${id}`).expect(200)).body;
  const answerOf = (d: any, qid: string) => d.answers.find((a: any) => a.questionId === qid);
  const answer = (p: { token: string }, id: string, answerId: string, body: object) => api(p).patch(`/inspections/${id}/answers/${answerId}`).send(body);

  beforeAll(async () => {
    uploadDir = mkdtempSync(join(tmpdir(), 'denetim-foto-'));
    process.env.UPLOAD_DIR = uploadDir;
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Denetim Kafe');
    B = await signup(app, 'Başka Kafe');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    bm = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Müdür Merkez');
    kmgr = await invite('Şube Müdürü', [{ branchId: kadikoyId }], 'Müdür Kadıköy');
    sl = await invite('Vardiya Sorumlusu', [{ branchId: A.branchId }], 'Sorumlu Merkez');
    staff = await invite('Personel', [{ branchId: A.branchId }], 'Ali Personel');
    auditor = await invite('Denetçi', [{ businessId: A.businessId }], 'Deniz Denetçi');
  });
  afterAll(async () => {
    await db.end();
    await app.close();
    delete process.env.UPLOAD_DIR;
    rmSync(uploadDir, { recursive: true, force: true });
  });

  // -------------------------------------------------------------------------
  describe('yetki ve rol', () => {
    it('Denetçi rol şablonu hesapta hazırdır; izinleri işletme kapsamındadır', async () => {
      const roles = (await api(A).get('/roles').expect(200)).body as any[];
      const role = roles.find((r) => r.name === 'Denetçi');
      expect(role).toBeTruthy();
      const perms = Object.fromEntries((role.permissions as any[]).map((p) => [p.permission, p.scope]));
      expect(perms).toMatchObject({ INSPECTION_PERFORM: 'BUSINESS', INSPECTION_VIEW: 'BUSINESS' });
      expect(perms.INSPECTION_MANAGE).toBeUndefined();
    });

    it('izni olmayan personel hiçbir uca erişemez', async () => {
      for (const res of [
        await api(staff).get('/inspections/meta'),
        await api(staff).get('/inspections'),
        await api(staff).get('/inspections/questions'),
        await api(staff).get('/inspections/report'),
        await api(staff).get('/inspections/my'),
      ]) {
        expect(res.status).toBe(403);
      }
    });

    it('meta kişinin ne yapabileceğini söyler', async () => {
      const own = (await api(A).get('/inspections/meta').expect(200)).body;
      expect(own).toMatchObject({ canEditLibrary: true, canPlan: true, canPerform: true, canViewReports: true });
      expect(own.branches).toHaveLength(2);
      const m = (await api(bm).get('/inspections/meta').expect(200)).body;
      expect(m.canEditLibrary).toBe(false);
      expect(m.branches.map((b: any) => b.id)).toEqual([A.branchId]);
      const s = (await api(sl).get('/inspections/meta').expect(200)).body;
      expect(s).toMatchObject({ canEditLibrary: false, canPlan: false, canPerform: true, canViewReports: false });
      const au = (await api(auditor).get('/inspections/meta').expect(200)).body;
      expect(au).toMatchObject({ canEditLibrary: false, canPlan: false, canPerform: true, canViewReports: true });
      expect(au.branches).toHaveLength(2);
    });
  });

  // -------------------------------------------------------------------------
  describe('soru bankası', () => {
    it('bölümler açılır; ad tekildir', async () => {
      secHijyen = (await api(A).post('/inspections/sections').send({ name: 'Hijyen' }).expect(201)).body.id;
      secServis = (await api(A).post('/inspections/sections').send({ name: 'Servis' }).expect(201)).body.id;
      await api(A).post('/inspections/sections').send({ name: 'hijyen' }).expect(409);
      // Şube müdürü kendi şubesini puanlayan soruları değiştiremez.
      await api(bm).post('/inspections/sections').send({ name: 'Mutfak' }).expect(403);
    });

    it('her yanıt türünden soru eklenir; tutarsız tanımlar reddedilir', async () => {
      const make = async (body: object) => (await api(A).post('/inspections/questions').send(body).expect(201)).body;
      q.hand = (await make({ text: 'El yıkama istasyonunda sabun ve kağıt havlu var mı?', sectionId: secHijyen, weight: 3, critical: true })).id;
      q.floor = (await make({ text: 'Zemin temiz ve kuru mu?', sectionId: secHijyen, weight: 2, photoRule: 'ON_FAIL', noteOnFail: true })).id;
      q.greet = (await make({ text: 'Misafir kapıda karşılanıyor mu?', sectionId: secServis, answerType: 'SCALE', weight: 4 })).id;
      q.fridge = (await make({ text: 'Soğuk dolap sıcaklığı', sectionId: secHijyen, answerType: 'NUMBER', weight: 1, numberMin: 0, numberMax: 4, numberUnit: '°C' })).id;
      q.note = (await make({ text: 'Genel gözlem', answerType: 'TEXT' })).id;
      await api(A).post('/inspections/questions').send({ text: 'Metin kritik olamaz', answerType: 'TEXT', critical: true }).expect(400);
      await api(A).post('/inspections/questions').send({ text: 'Ters aralık', answerType: 'NUMBER', numberMin: 5, numberMax: 1 }).expect(400);
      await api(A).post('/inspections/questions').send({ text: 'Ağırlık sınırı', weight: 101 }).expect(400);
      await api(bm).post('/inspections/questions').send({ text: 'Müdür ekleyemez' }).expect(403);

      const list = (await api(A).get('/inspections/questions').expect(200)).body;
      expect(list.totals).toMatchObject({ count: 5, critical: 1, weight: 10, photo: 1 });
      const filtered = (await api(A).get('/inspections/questions').query({ sectionId: secHijyen }).expect(200)).body;
      expect(filtered.items).toHaveLength(3);
      const search = (await api(A).get('/inspections/questions').query({ q: 'dolap' }).expect(200)).body;
      expect(search.items.map((i: any) => i.id)).toEqual([q.fridge]);
    });

    it('toplu ekleme bankada olanları ve kısa satırları atlar', async () => {
      const r = (await api(A)
        .post('/inspections/questions/bulk')
        .send({ text: '1. Menü panoları güncel mi?\n- Zemin temiz ve kuru mu?\nab\n\nTuvaletler kontrol edildi mi?', sectionId: secServis })
        .expect(201)).body;
      expect(r).toEqual({ created: 2, skipped: 1 });
      const items = (await api(A).get('/inspections/questions').query({ q: 'Menü' }).expect(200)).body.items;
      expect(items[0]).toMatchObject({ text: 'Menü panoları güncel mi?', sectionId: secServis, weight: 1 });
      q.menu = items[0].id;
    });

    it('etkin sorusu olan bölüm arşivlenmez', async () => {
      const r = await api(A).post(`/inspections/sections/${secServis}/archive`).expect(409);
      expect(r.body.code).toBe('SECTION_IN_USE');
    });
  });

  // -------------------------------------------------------------------------
  describe('form', () => {
    it('form sorulardan kurulur; geçme eşiği ve görev ayarı taşınır', async () => {
      const f = (await api(A)
        .post('/inspections/forms')
        .send({ name: 'Günlük açılış denetimi', questionIds: [q.hand, q.floor, q.greet, q.fridge, q.note], passPct: 80 })
        .expect(201)).body;
      formId = f.id;
      expect(f).toMatchObject({ questionCount: 5, criticalCount: 1, totalWeight: 10, passPct: 80, autoTasks: true });
      form2Id = (await api(A)
        .post('/inspections/forms')
        .send({ name: 'Haftalık servis denetimi', questionIds: [q.hand, q.floor, q.greet, q.fridge], autoTasks: false, passPct: 85 })
        .expect(201)).body.id;
      await api(A).post('/inspections/forms').send({ name: 'Günlük açılış denetimi', questionIds: [q.hand] }).expect(409);
      await api(A).post('/inspections/forms').send({ name: 'Boş form', questionIds: [] }).expect(400);
      await api(bm).post('/inspections/forms').send({ name: 'Müdür formu', questionIds: [q.hand] }).expect(403);
      const forms = (await api(bm).get('/inspections/forms').expect(200)).body;
      expect(forms.canEdit).toBe(false);
      expect(forms.items.map((x: any) => x.name)).toEqual(expect.arrayContaining(['Günlük açılış denetimi', 'Haftalık servis denetimi']));
    });

    it('form kopyalanır', async () => {
      const c = (await api(A).post(`/inspections/forms/${formId}/duplicate`).expect(201)).body;
      expect(c.name).toBe('Günlük açılış denetimi (kopya)');
      await api(A).post(`/inspections/forms/${c.id}/archive`).expect(200);
    });
  });

  // -------------------------------------------------------------------------
  describe('denetim', () => {
    it('şube müdürü denetimi planlar ve vardiya sorumlusuna atar; atanan kişi bildirim alır', async () => {
      const auditors = (await api(bm).get('/inspections/auditors').query({ branchId: A.branchId }).expect(200)).body as any[];
      const ids = auditors.map((a) => a.id);
      expect(ids).toEqual(expect.arrayContaining([bm.membershipId, sl.membershipId, auditor.membershipId]));
      expect(ids).not.toContain(staff.membershipId);
      expect(ids).not.toContain(kmgr.membershipId);
      // Başka şubeye planlayamaz.
      await api(bm).post('/inspections').send({ branchId: kadikoyId, formId }).expect(403);
      // Denetim izni olmayan kişiye atanamaz.
      await api(bm).post('/inspections').send({ branchId: A.branchId, formId, auditorId: staff.membershipId }).expect(400);
      // Geçmiş güne planlanamaz.
      await api(bm).post('/inspections').send({ branchId: A.branchId, formId, plannedDay: istDay(2) }).expect(400);

      const r = (await api(bm).post('/inspections').send({ branchId: A.branchId, formId, auditorId: sl.membershipId, dueTime: '23:59' }).expect(201)).body;
      insp1 = r.id;
      expect(r.status).toBe('PLANNED');
      const n = await notes(sl, 'INSPECTION_ASSIGNED');
      expect(n.map((x) => x.entityId)).toContain(insp1);
      expect(n[0].entityType).toBe('INSPECTION');
    });

    it('vardiya sorumlusu kendi denetimini görür; başka şube müdürü göremez', async () => {
      const my = (await api(sl).get('/inspections/my').expect(200)).body;
      expect(my.open.map((x: any) => x.id)).toEqual([insp1]);
      expect(my.branches).toEqual([]); // kendisi yeni denetim başlatamaz
      await api(kmgr).get(`/inspections/${insp1}`).expect(404);
      await api(staff).get(`/inspections/${insp1}`).expect(403);
      // Planlamayı değiştiremez, başlatamaz.
      await api(sl).patch(`/inspections/${insp1}`).send({ plannedDay: TOMORROW }).expect(403);
      await api(sl).post('/inspections').send({ branchId: A.branchId, formId, start: true }).expect(403);
    });

    it('sorular açılıştaki halleriyle kopyalanır; sonraki düzenleme denetimi değiştirmez', async () => {
      await api(A).patch(`/inspections/questions/${q.greet}`).send({ text: 'Misafir kapıda güler yüzle karşılanıyor mu?' }).expect(200);
      const d = await detail(sl, insp1);
      expect(d.answers).toHaveLength(5);
      expect(answerOf(d, q.greet).text).toBe('Misafir kapıda karşılanıyor mu?');
      expect(d.answers.map((a: any) => a.sectionName)).toEqual(['Hijyen', 'Hijyen', 'Servis', 'Hijyen', null]);
      expect(d.live).toMatchObject({ answered: 0, total: 5, pct: null });
    });

    it('yanıtlar puanı anında günceller; ilk yanıt denetimi başlatır', async () => {
      const d = await detail(sl, insp1);
      let r = (await answer(sl, insp1, answerOf(d, q.hand).id, { yes: true }).expect(200)).body;
      expect(r.answer).toMatchObject({ passed: true, earned: 3, possible: 3 });
      expect(r.live).toMatchObject({ earned: 3, possible: 3, pct: 100 });
      expect((await detail(sl, insp1)).status).toBe('IN_PROGRESS');

      r = (await answer(sl, insp1, answerOf(d, q.floor).id, { yes: false }).expect(200)).body;
      expect(r.answer).toMatchObject({ passed: false, earned: 0, gap: 'PHOTO' });
      r = (await answer(sl, insp1, answerOf(d, q.greet).id, { scale: 4 }).expect(200)).body;
      expect(r.answer).toMatchObject({ passed: true, earned: 3, possible: 4 });
      await answer(sl, insp1, answerOf(d, q.greet).id, { scale: 7 }).expect(400);
      r = (await answer(sl, insp1, answerOf(d, q.fridge).id, { number: 6.5 }).expect(200)).body;
      expect(r.answer).toMatchObject({ passed: false, earned: 0 });
      r = (await answer(sl, insp1, answerOf(d, q.note).id, { textValue: 'Teras kapısı açık kalmış.' }).expect(200)).body;
      expect(r.answer.earned).toBeNull();
      expect(r.live).toMatchObject({ earned: 6, possible: 10, pct: 60, failedCount: 2, wouldPass: false });
    });

    it('eksik fotoğraf ve not varken tamamlanmaz', async () => {
      const r = await api(sl).post(`/inspections/${insp1}/complete`).send({}).expect(400);
      expect(r.body.code).toBe('INSPECTION_INCOMPLETE');
      expect(r.body.gaps).toHaveLength(1);
      expect(r.body.gaps[0]).toMatchObject({ gap: 'PHOTO', sortOrder: 2 });
    });

    it('fotoğraf yüklenir, görülür ve yalnızca resim kabul edilir', async () => {
      const a = answerOf(await detail(sl, insp1), q.floor);
      const bad = await api(sl).post(`/inspections/${insp1}/answers/${a.id}/photos`).attach('photo', Buffer.from('merhaba'), 'not.txt').expect(400);
      expect(bad.body.code).toBe('PHOTO_TYPE');
      const ph = (await api(sl).post(`/inspections/${insp1}/answers/${a.id}/photos`).attach('photo', PNG, 'zemin.png').expect(201)).body;
      const file = await api(bm).get(`/inspections/${insp1}/photos/${ph.id}`).expect(200);
      expect(file.headers['content-type']).toBe('image/png');
      await api(kmgr).get(`/inspections/${insp1}/photos/${ph.id}`).expect(404);
      // Fotoğraf geldi, sırada not var.
      const r = await api(sl).post(`/inspections/${insp1}/complete`).send({}).expect(400);
      expect(r.body.gaps[0]).toMatchObject({ gap: 'NOTE' });
      await answer(sl, insp1, a.id, { note: 'Bulaşık alanının önü ıslak.' }).expect(200);
    });

    it('tamamlanınca sonuç kesinleşir, uygunsuz maddeler için ekip görevi açılır ve yöneticiye bildirilir', async () => {
      const r = (await api(sl).post(`/inspections/${insp1}/complete`).send({ summary: 'Akşam vardiyası öncesi bakıldı.' }).expect(200)).body;
      expect(r).toMatchObject({ scorePct: 60, passed: false, criticalFailed: 0, failedCount: 2 });
      expect(r.taskId).toBeTruthy();
      const task = (await db.query(`SELECT * FROM tasks WHERE id = $1`, [r.taskId])).rows[0];
      expect(task).toMatchObject({ branch_id: A.branchId, target_kind: 'TEAM', status: 'OPEN', urgent: false });
      expect(task.title).toContain('Düzeltici işlem: Günlük açılış denetimi');
      expect(task.checklist.map((c: any) => c.text)).toEqual(['Zemin temiz ve kuru mu?', 'Soğuk dolap sıcaklığı']);
      expect(task.checklist[0]).toMatchObject({ photoRequired: true, note: 'Denetim notu: Bulaşık alanının önü ıslak.' });

      const d = await detail(bm, insp1);
      expect(d).toMatchObject({ status: 'COMPLETED', scorePct: 60, passed: false, completedByName: 'Sorumlu Merkez', taskCount: 1, openTaskCount: 1, summary: 'Akşam vardiyası öncesi bakıldı.' });
      expect(answerOf(d, q.floor).task).toMatchObject({ id: r.taskId, status: 'OPEN' });
      expect(answerOf(d, q.hand).task).toBeNull();
      expect(d.sections.map((s: any) => [s.name, s.pct])).toEqual([
        ['Hijyen', 50],
        ['Servis', 75],
        ['Genel', null], // yalnızca metin sorusu: puansız
      ]);

      expect((await notes(bm, 'INSPECTION_FAILED')).map((n) => n.entityId)).toContain(insp1);
      expect((await notes(A, 'INSPECTION_FAILED')).map((n) => n.entityId)).toContain(insp1);
      expect(await notes(kmgr, 'INSPECTION_FAILED')).toEqual([]);
      expect(await notes(sl, 'INSPECTION_FAILED')).toEqual([]); // kendi tamamladığı için bildirim yok
      expect((await auditActions('inspection.completed')).some((x) => x.entityId === insp1)).toBe(true);
      expect((await auditActions('inspection.task_created')).some((x) => x.entityId === r.taskId)).toBe(true);
    });

    it('tamamlanan denetimin yanıtları değişmez', async () => {
      const d = await detail(sl, insp1);
      const r = await answer(sl, insp1, answerOf(d, q.hand).id, { yes: false }).expect(400);
      expect(r.body.code).toBe('INSPECTION_CLOSED');
      await api(sl).post(`/inspections/${insp1}/complete`).send({}).expect(400);
    });

    it('kritik soru uygunsuzsa puan yüksek olsa da denetim başarısızdır ve görev acildir', async () => {
      const r = (await api(kmgr).post('/inspections').send({ branchId: kadikoyId, formId, start: true }).expect(201)).body;
      insp2 = r.id;
      expect(r.status).toBe('IN_PROGRESS');
      const d = await detail(kmgr, insp2);
      expect(d.auditorId).toBe(kmgr.membershipId);
      await answer(kmgr, insp2, answerOf(d, q.hand).id, { yes: false }).expect(200);
      await answer(kmgr, insp2, answerOf(d, q.floor).id, { yes: true }).expect(200);
      await answer(kmgr, insp2, answerOf(d, q.greet).id, { scale: 5 }).expect(200);
      await answer(kmgr, insp2, answerOf(d, q.fridge).id, { number: 3 }).expect(200);
      await answer(kmgr, insp2, answerOf(d, q.note).id, { na: true }).expect(200);
      const c = (await api(kmgr).post(`/inspections/${insp2}/complete`).send({}).expect(200)).body;
      expect(c).toMatchObject({ scorePct: 70, passed: false, criticalFailed: 1, failedCount: 1 });
      const task = (await db.query(`SELECT urgent, checklist FROM tasks WHERE id = $1`, [c.taskId])).rows[0];
      expect(task.urgent).toBe(true);
      expect(task.checklist[0].text).toBe('KRİTİK: El yıkama istasyonunda sabun ve kağıt havlu var mı?');
      // Kadıköy müdürü kendi tamamladığı için almaz; hesap sahibi alır.
      expect((await notes(A, 'INSPECTION_FAILED')).map((n) => n.entityId)).toContain(insp2);
      expect(await notes(bm, 'INSPECTION_FAILED')).toHaveLength(1);
    });

    it('denetçi işletmedeki herhangi bir şubede denetimi başlatır; görev ayarı kapalı formda kendiliğinden görev açılmaz', async () => {
      const r = (await api(auditor).post('/inspections').send({ branchId: A.branchId, formId: form2Id, start: true }).expect(201)).body;
      insp3 = r.id;
      const d = await detail(auditor, insp3);
      expect(d.answers).toHaveLength(4);
      await answer(auditor, insp3, answerOf(d, q.hand).id, { yes: true }).expect(200);
      await answer(auditor, insp3, answerOf(d, q.floor).id, { yes: true }).expect(200);
      await answer(auditor, insp3, answerOf(d, q.greet).id, { scale: 5 }).expect(200);
      await answer(auditor, insp3, answerOf(d, q.fridge).id, { number: 5 }).expect(200);
      const c = (await api(auditor).post(`/inspections/${insp3}/complete`).send({}).expect(200)).body;
      expect(c).toMatchObject({ scorePct: 90, passed: true, failedCount: 1, taskId: null });
      expect((await notes(bm, 'INSPECTION_COMPLETED')).map((n) => n.entityId)).toContain(insp3);
      // Önceki denetimle karşılaştırma aynı formdan yapılır (ilk denetim).
      expect((await detail(bm, insp3)).previous).toBeNull();
    });

    it('elle düzeltici görev kişiye verilir; açık görev varken ikincisi açılmaz', async () => {
      const d = await detail(bm, insp3);
      const fridge = answerOf(d, q.fridge);
      // Denetimi yapan ama yönetici olmayan kişi görev açamaz; görmediği denetim bulunamaz.
      await api(sl).post(`/inspections/${insp1}/answers/${answerOf(await detail(sl, insp1), q.fridge).id}/task`).send({}).expect(403);
      await api(sl).post(`/inspections/${insp3}/answers/${fridge.id}/task`).send({}).expect(404);
      const people = (await api(bm).get(`/inspections/${insp3}/people`).expect(200)).body as any[];
      expect(people.map((p) => p.id)).toEqual(expect.arrayContaining([staff.membershipId, sl.membershipId, bm.membershipId]));
      expect(people.map((p) => p.id)).not.toContain(kmgr.membershipId);
      await api(sl).get(`/inspections/${insp1}/people`).expect(403);
      await api(bm).post(`/inspections/${insp3}/answers/${fridge.id}/task`).send({ assigneeId: kmgr.membershipId }).expect(400);
      const t = (await api(bm).post(`/inspections/${insp3}/answers/${fridge.id}/task`).send({ assigneeId: staff.membershipId, title: 'Soğuk dolabı servise bildir' }).expect(201)).body;
      const task = (await db.query(`SELECT target_kind, assignee_id, title FROM tasks WHERE id = $1`, [t.taskId])).rows[0];
      expect(task).toEqual({ target_kind: 'PERSON', assignee_id: staff.membershipId, title: 'Soğuk dolabı servise bildir' });
      expect((await notes(staff, 'TASK_ASSIGNED')).map((n) => n.entityId)).toContain(t.taskId);
      const again = await api(bm).post(`/inspections/${insp3}/answers/${fridge.id}/task`).send({}).expect(409);
      expect(again.body.code).toBe('TASK_EXISTS');
      // Kendiliğinden açılan görev de sayılır.
      const floor1 = answerOf(await detail(bm, insp1), q.floor);
      await api(bm).post(`/inspections/${insp1}/answers/${floor1.id}/task`).send({}).expect(409);
    });

    it('tamamlanan denetimi yalnızca işletme düzeyindeki yönetici yeniden açar', async () => {
      await api(bm).post(`/inspections/${insp3}/reopen`).send({ reason: 'Dolap ölçümü yanlış girilmiş.' }).expect(403);
      await api(A).post(`/inspections/${insp3}/reopen`).send({ reason: 'x' }).expect(400);
      await api(A).post(`/inspections/${insp3}/reopen`).send({ reason: 'Dolap ölçümü yanlış girilmiş.' }).expect(200);
      const d = await detail(auditor, insp3);
      expect(d).toMatchObject({ status: 'IN_PROGRESS', passed: null });
      await answer(auditor, insp3, answerOf(d, q.fridge).id, { number: 3.5 }).expect(200);
      const c = (await api(auditor).post(`/inspections/${insp3}/complete`).send({}).expect(200)).body;
      expect(c).toMatchObject({ scorePct: 100, passed: true });
      const log = (await auditActions('inspection.reopened')).find((x) => x.entityId === insp3);
      expect(log.meta).toMatchObject({ reason: 'Dolap ölçümü yanlış girilmiş.', scorePct: 90 });
    });

    it('planlı denetim ertelenir, iptal edilir ve arşivlenir', async () => {
      const id = (await api(bm).post('/inspections').send({ branchId: A.branchId, formId, plannedDay: TOMORROW }).expect(201)).body.id;
      await api(bm).patch(`/inspections/${id}`).send({ plannedDay: istDay(-3), dueTime: '12:00', auditorId: auditor.membershipId }).expect(200);
      const d = await detail(bm, id);
      expect(d).toMatchObject({ plannedDay: istDay(-3), auditorId: auditor.membershipId, status: 'PLANNED' });
      expect((await notes(auditor, 'INSPECTION_ASSIGNED')).map((n) => n.entityId)).toContain(id);
      await api(bm).post(`/inspections/${id}/archive`).expect(400); // önce iptal
      await api(bm).post(`/inspections/${id}/cancel`).send({ reason: 'Şube tadilatta.' }).expect(200);
      await answer(auditor, id, d.answers[0].id, { yes: true }).expect(400);
      await api(bm).post(`/inspections/${id}/archive`).expect(200);
      const arch = (await api(bm).get('/inspections').query({ archived: true }).expect(200)).body;
      expect(arch.items.map((x: any) => x.id)).toEqual([id]);
      expect(arch.items[0]).toMatchObject({ status: 'CANCELLED', cancelReason: 'Şube tadilatta.', archived: true });
      // Tamamlananı şube müdürü arşivleyemez.
      await api(bm).post(`/inspections/${insp1}/archive`).expect(403);
    });
  });

  // -------------------------------------------------------------------------
  describe('liste ve dışa aktarma', () => {
    it('herkes kapsamındaki denetimleri görür; toplamlar süzgece göre hesaplanır', async () => {
      const own = (await api(A).get('/inspections').expect(200)).body;
      expect(own.items.map((x: any) => x.id)).toEqual(expect.arrayContaining([insp1, insp2, insp3]));
      expect(own.totals).toMatchObject({ completed: 3, failed: 2, criticalFails: 1, avgPct: 76.7, passRate: 33.3 });
      expect(own.totals.openTasks).toBe(3);
      const m = (await api(bm).get('/inspections').expect(200)).body;
      expect(m.items.map((x: any) => x.id).sort()).toEqual([insp1, insp3].sort());
      const k = (await api(kmgr).get('/inspections').expect(200)).body;
      expect(k.items.map((x: any) => x.id)).toEqual([insp2]);
      const s = (await api(sl).get('/inspections').expect(200)).body;
      expect(s.items.map((x: any) => x.id)).toEqual([insp1]);
      const failed = (await api(A).get('/inspections').query({ result: 'critical' }).expect(200)).body;
      expect(failed.items.map((x: any) => x.id)).toEqual([insp2]);
      const byBranch = (await api(A).get('/inspections').query({ branchId: kadikoyId, status: 'COMPLETED' }).expect(200)).body;
      expect(byBranch.count).toBe(1);
      const search = (await api(A).get('/inspections').query({ q: 'haftalık' }).expect(200)).body;
      expect(search.items.map((x: any) => x.id)).toEqual([insp3]);
    });

    it('liste CSV ve Excel olarak indirilir', async () => {
      const csv = await api(A).get('/inspections/export').query({ format: 'csv' }).expect(200);
      expect(csv.headers['content-type']).toContain('text/csv');
      expect(csv.headers['content-disposition']).toContain('denetimler-');
      const lines = csv.text.replace(/^﻿/, '').trim().split('\r\n');
      expect(lines[0]).toContain('Gün;İşletme;Şube;Form;Durum');
      expect(lines.length).toBe(1 + 3);
      const x = await api(A).get('/inspections/export').query({ format: 'xlsx' }).buffer(true).parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      }).expect(200);
      expect(x.headers['content-type']).toContain('spreadsheetml');
      expect((x.body as Buffer).subarray(0, 2).toString()).toBe('PK');
      expect((await auditActions('inspection.exported')).length).toBeGreaterThanOrEqual(2);
    });
  });

  // -------------------------------------------------------------------------
  describe('rapor', () => {
    it('şubeleri sıralar, eğilimi, bölümleri ve en zayıf soruları verir', async () => {
      const r = (await api(A).get('/inspections/report').query({ from: istDay(30), to: D0 }).expect(200)).body;
      expect(r.summary).toMatchObject({ count: 3, avgPct: 76.7, passRate: 33.3, criticalFails: 1, prevCount: 0, branchCount: 2, tasks: 3, openTasks: 3 });
      expect(r.summary.best).toMatchObject({ branchId: A.branchId, avgPct: 80 });
      expect(r.summary.worst).toMatchObject({ branchId: kadikoyId, avgPct: 70 });
      expect(r.branches.map((b: any) => [b.branchId, b.rank, b.count, b.minPct, b.maxPct, b.avgPct])).toEqual([
        [A.branchId, 1, 2, 60, 100, 80],
        [kadikoyId, 2, 1, 70, 70, 70],
      ]);
      expect(r.range.grain).toBe('week');
      expect(r.trend.reduce((a: number, t: any) => a + t.count, 0)).toBe(3);
      expect(r.series).toHaveLength(2);
      const hand = r.questions.find((x: any) => x.questionId === q.hand);
      expect(hand).toMatchObject({ answered: 3, failed: 1, failRate: 33.3, critical: true, failBranchCount: 1 });
      expect(r.questions[0].failRate).toBeGreaterThanOrEqual(hand.failRate);
      const hijyen = r.sections.find((s: any) => s.name === 'Hijyen');
      expect(hijyen.byBranch[kadikoyId]).toBe(50);
    });

    it('şube müdürü yalnızca kendi şubesini görür; denetim izni tek başına rapor açmaz', async () => {
      const r = (await api(bm).get('/inspections/report').expect(200)).body;
      expect(r.branches.map((b: any) => b.branchId)).toEqual([A.branchId]);
      await api(sl).get('/inspections/report').expect(403);
      const au = (await api(auditor).get('/inspections/report').expect(200)).body;
      expect(au.branches).toHaveLength(2);
    });

    it('rapor tabloları dışa aktarılır', async () => {
      for (const table of ['branches', 'questions', 'trend', 'sections']) {
        const res = await api(A).get('/inspections/report/export').query({ table, format: 'csv' }).expect(200);
        expect(res.headers['content-disposition']).toContain(`denetim-raporu-${table}`);
      }
      const b = await api(A).get('/inspections/report/export').query({ table: 'branches', format: 'csv' }).expect(200);
      expect(b.text).toContain('Ortalama puan (%)');
      expect(b.text).toContain('Kadıköy');
      await api(A).get('/inspections/report').query({ from: D0, to: istDay(3) }).expect(400);
    });
  });

  // -------------------------------------------------------------------------
  describe('arşiv', () => {
    it('arşivlenen soru yeni denetime girmez; eski denetimin puanı değişmez', async () => {
      await api(A).post(`/inspections/questions/${q.note}/archive`).expect(200);
      const id = (await api(bm).post('/inspections').send({ branchId: A.branchId, formId, start: true }).expect(201)).body.id;
      const d = await detail(bm, id);
      expect(d.answers.map((a: any) => a.questionId)).not.toContain(q.note);
      expect(d.answers).toHaveLength(4);
      expect((await detail(bm, insp1)).answers).toHaveLength(5);
      expect((await detail(bm, insp1)).scorePct).toBe(60);
      await api(bm).post(`/inspections/${id}/cancel`).send({ reason: 'Deneme amaçlı açıldı.' }).expect(200);
      const archived = (await api(A).get('/inspections/questions').query({ includeArchived: true }).expect(200)).body;
      expect(archived.totals.archived).toBe(1);
      await api(A).post(`/inspections/questions/${q.note}/restore`).expect(200);
    });

    it('arşivdeki formla denetim açılmaz', async () => {
      const f = (await api(A).post('/inspections/forms').send({ name: 'Geçici form', questionIds: [q.menu] }).expect(201)).body.id;
      await api(A).post(`/inspections/forms/${f}/archive`).expect(200);
      await api(bm).post('/inspections').send({ branchId: A.branchId, formId: f, start: true }).expect(400);
    });
  });

  // -------------------------------------------------------------------------
  describe('zamanlanmış denetim', () => {
    let scheduleId: string;

    it('zamanlama bugüne düşüyorsa bugünün denetimi hemen açılır; ikinci çalışma yeni kayıt açmaz', async () => {
      await api(bm).post('/inspections/schedules').send({ formId, branchId: kadikoyId, frequency: 'WEEKLY', weekdays: [1, 2, 3, 4, 5, 6, 7] }).expect(403);
      await api(A).post('/inspections/schedules').send({ formId, branchId: kadikoyId, frequency: 'WEEKLY', weekdays: [] }).expect(400);
      const r = (await api(A)
        .post('/inspections/schedules')
        .send({ formId, branchId: kadikoyId, frequency: 'WEEKLY', weekdays: [1, 2, 3, 4, 5, 6, 7], dueTime: '23:59', auditorId: auditor.membershipId })
        .expect(201)).body;
      scheduleId = r.id;
      expect(r.createdToday).toBe(1);
      const svc = app.get(InspectionsService);
      await svc.generateDue();
      await svc.generateDue();
      const rows = (await db.query(`SELECT id, status, auditor_id FROM inspections WHERE schedule_id = $1`, [scheduleId])).rows;
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ status: 'PLANNED', auditor_id: auditor.membershipId });
      expect((await notes(auditor, 'INSPECTION_ASSIGNED')).map((n) => n.entityId)).toContain(rows[0].id);
      const list = (await api(kmgr).get('/inspections/schedules').expect(200)).body.items;
      expect(list[0]).toMatchObject({ id: scheduleId, generated: 1, completed: 0, canManage: true, auditorName: 'Deniz Denetçi' });
      expect(list[0].description).toContain('Her gün');
      const my = (await api(auditor).get('/inspections/my').expect(200)).body;
      expect(my.open.map((x: any) => x.id)).toContain(rows[0].id);
    });

    it('süresi geçen denetim denetçiye ve şube yöneticisine bir kez bildirilir', async () => {
      const id = (await db.query(`SELECT id FROM inspections WHERE schedule_id = $1`, [scheduleId])).rows[0].id;
      await db.query(`UPDATE inspections SET due_at = now() - interval '1 hour' WHERE id = $1`, [id]);
      const svc = app.get(InspectionsService);
      await svc.generateDue();
      await svc.generateDue();
      expect((await notes(kmgr, 'INSPECTION_OVERDUE')).filter((n) => n.entityId === id)).toHaveLength(1);
      expect((await notes(auditor, 'INSPECTION_OVERDUE')).filter((n) => n.entityId === id)).toHaveLength(1);
      expect(await notes(bm, 'INSPECTION_OVERDUE')).toEqual([]);
      const list = (await api(kmgr).get('/inspections').query({ status: 'OVERDUE' }).expect(200)).body;
      expect(list.items.map((x: any) => x.id)).toEqual([id]);
      expect(list.items[0]).toMatchObject({ overdue: true, statusLabel: 'Gecikti' });
    });

    it('form arşivlenince zamanlamaları da arşivlenir ve geri alınamaz', async () => {
      const f = (await api(A).post('/inspections/forms').send({ name: 'Aylık form', questionIds: [q.hand] }).expect(201)).body.id;
      const s = (await api(A).post('/inspections/schedules').send({ formId: f, branchId: A.branchId, frequency: 'MONTHLY', monthDays: [31] }).expect(201)).body.id;
      const ar = (await api(A).post(`/inspections/forms/${f}/archive`).expect(200)).body;
      expect(ar.schedulesArchived).toBe(1);
      await api(A).post(`/inspections/schedules/${s}/restore`).expect(400);
    });
  });

  // -------------------------------------------------------------------------
  describe('hesaplar arası ayrım', () => {
    it('başka hesap birinci hesabın denetimini, sorusunu ve formunu göremez ve değiştiremez', async () => {
      const bOwner = { token: B.token };
      await api(bOwner, B).get(`/inspections/${insp1}`).expect(404);
      await api(bOwner, B).patch(`/inspections/${insp1}/answers/${answerOf(await detail(A, insp1), q.hand).id}`).send({ yes: false }).expect(404);
      await api(bOwner, B).post(`/inspections/${insp1}/reopen`).send({ reason: 'başka hesap' }).expect(404);
      await api(bOwner, B).patch(`/inspections/questions/${q.hand}`).send({ text: 'Başka hesap değiştirdi' }).expect(404);
      await api(bOwner, B).post(`/inspections/forms/${formId}/archive`).expect(404);
      await api(bOwner, B).post('/inspections').send({ branchId: B.branchId, formId, start: true }).expect(400);
      await api(bOwner, B).post('/inspections').send({ branchId: A.branchId, formId, start: true }).expect(404);
      expect((await api(bOwner, B).get('/inspections').expect(200)).body.items).toEqual([]);
      expect((await api(bOwner, B).get('/inspections/questions').expect(200)).body.items).toEqual([]);
      expect((await api(bOwner, B).get('/inspections/report').expect(200)).body.summary.count).toBe(0);
      // Birinci hesabın kaydı değişmedi.
      const d = await detail(A, insp1);
      expect(answerOf(d, q.hand)).toMatchObject({ yes: true, text: 'El yıkama istasyonunda sabun ve kağıt havlu var mı?' });
      expect(d.scorePct).toBe(60);
    });

    it('hesap verisi dökümü denetimleri içerir (fotoğraf dosya yolu olmadan)', async () => {
      const r = (await api(A).get('/account/export').expect(200)).body;
      expect(r.inspections.questions.length).toBeGreaterThanOrEqual(7);
      const i1 = r.inspections.inspections.find((x: any) => x.id === insp1);
      expect(i1.answers).toHaveLength(5);
      const withPhoto = i1.answers.find((a: any) => a.photos.length);
      expect(withPhoto.photos[0].storageKey).toBeUndefined();
      expect(withPhoto.photos[0].mimeType).toBe('image/png');
      const other = (await api({ token: B.token }, B).get('/account/export').expect(200)).body;
      expect(other.inspections.inspections).toEqual([]);
    });
  });
});
