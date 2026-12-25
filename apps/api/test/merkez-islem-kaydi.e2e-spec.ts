/** Merkez onayı, denetim itirazı ve eğitim puanının işlem kaydı; kişinin kendi dökümü ve hesabını silmesi. */
import request from 'supertest';

import { Kisi, merkezKit, MerkezKit } from './merkez-kit';

const dk = (m: number) => new Date(Date.now() + m * 60_000).toISOString();

describe('merkez işlerinin işlem kaydı ve kişisel verisi', () => {
  let k: MerkezKit;
  let ali: Kisi;
  let mudur: Kisi;
  let yonetici: Kisi;
  let denetci: Kisi;
  let kayitci: Kisi;
  const kayit = async (action: string, p: { token: string } = k.A, lang = 'tr') =>
    (await k.api(p).get('/audit-trail').query({ action, limit: 5 }).set('Accept-Language', lang).expect(200)).body.items[0];
  const degisen = (r: any) => r.changes.map((c: any) => [c.item, c.label, c.from, c.to]);

  beforeAll(async () => {
    k = await merkezKit('Kayıt Merkez');
    ali = await k.davet('Personel', 'Ali Puan', [{ branchId: k.A.branchId }]);
    mudur = await k.davet('Şube Müdürü', 'Müdür Merkez', [{ branchId: k.A.branchId }]);
    yonetici = await k.davet('İşletme Yöneticisi', 'Yeliz Yönetici', [{ businessId: k.A.businessId }]);
    denetci = await k.davet('Denetçi', 'Deniz Denetçi', [{ businessId: k.A.businessId }]);
    const roleId = (await k.api(k.A).post('/roles').send({ name: 'Kayıt gören', permissions: [{ permission: 'AUDIT_VIEW', scope: 'ACCOUNT' }] }).expect(201)).body.id;
    const inv = (await k.api(k.A).post('/invitations').send({ email: `kayit-${Date.now()}@ornek.test`, roleId, units: [{ businessId: k.A.businessId }] }).expect(201)).body;
    kayitci = (await request(k.app.getHttpServer()).post('/invitations/accept').send({ token: inv.token, fullName: 'Kaan Kayıt', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200)).body;
    kayitci = { ...kayitci, token: (kayitci as any).accessToken };
  });
  afterAll(() => k.kapat());

  it('onay koşulu ve itiraz sonucu eski ve yeni değeriyle, her dilde alan adıyla görünür', async () => {
    const g = (await k.api(k.A).post('/tasks').send({ branchId: k.A.branchId, title: 'Vitrin' }).expect(201)).body;
    await k.api(k.A).patch(`/tasks/${g.id}`).send({ approvalRequired: true }).expect(200);
    expect(degisen(await kayit('task.approval_changed'))).toEqual([[null, 'Merkez onayı ister', false, true]]);

    const q = (await k.api(k.A).post('/inspections/questions').send({ weight: 10, text: 'Zemin temiz mi?' }).expect(201)).body.id;
    const formId = (await k.api(k.A).post('/inspections/forms').send({ name: 'Haftalık', questionIds: [q], passPct: 60, autoTasks: false }).expect(201)).body.id;
    const id = (await k.api(denetci).post('/inspections').send({ branchId: k.A.branchId, formId, start: true }).expect(201)).body.id;
    const answerId = (await k.api(denetci).get(`/inspections/${id}`).expect(200)).body.answers[0].id;
    await k.api(denetci).patch(`/inspections/${id}/answers/${answerId}`).send({ yes: false, note: 'Lekeli' }).expect(200);
    await k.api(denetci).post(`/inspections/${id}/complete`).send({}).expect(200);
    const itiraz = (await k.api(mudur).post(`/inspections/${id}/appeals`).send({ reason: 'Temizlik sürüyordu' }).expect(201)).body.id;
    await k.api(yonetici).post(`/inspections/${id}/appeals/${itiraz}/decide`).send({ accept: true, note: 'Haklı', answers: [{ answerId, yes: true }] }).expect(200);
    const karar = await kayit('inspection.appeal_decided');
    expect(degisen(karar)).toEqual([[null, 'Denetim puanı', 0, 100], [null, 'Denetimi geçti', false, true]]);
    expect(karar.meta).toMatchObject({ accepted: true, changes: 1, scoreBefore: 0, scoreAfter: 100 });

    for (const lang of ['en', 'de', 'fr', 'es', 'ru', 'ar']) {
      const adlar = [...degisen(await kayit('task.approval_changed', k.A, lang)), ...degisen(await kayit('inspection.appeal_decided', k.A, lang))].map((c) => c[1]);
      expect(adlar).toHaveLength(3);
      for (const [i, field] of ['approvalRequired', 'scorePct', 'passed'].entries()) expect([field, 'Merkez onayı ister', 'Denetim puanı', 'Denetimi geçti']).not.toContain(adlar[i]);
    }
  });

  it('kişinin eğitim puanı yalnız personel yönetene görünür; kişi kendi dökümünde alır', async () => {
    const s = (await k.api(k.A).post('/training-sessions').send({ title: 'Hijyen', location: 'Salon', trainerName: 'Şef', branchId: k.A.branchId, startsAt: dk(-10), endsAt: dk(50), membershipIds: [ali.membershipId] }).expect(201)).body.id;
    await k.api(k.A).post(`/training-sessions/${s}/check-in`).send({ membershipId: ali.membershipId, present: true, score: 41 }).expect(200);
    await k.api(k.A).put(`/training-sessions/${s}/attendees/${ali.membershipId}/score`).send({ score: 87 }).expect(200);
    const tam = await kayit('training.session_scored');
    expect(degisen(tam)).toEqual([['Ali Puan', 'Sınav puanı', 41, 87]]);
    const sinirli = await kayit('training.session_scored', kayitci);
    expect(sinirli).toMatchObject({ meta: { title: 'Hijyen', member: 'Ali Puan' }, changes: [] });
    expect(JSON.stringify(sinirli.meta)).not.toMatch(/41|87/);

    const g = (await k.api(k.A).post('/tasks').send({ branchId: k.A.branchId, title: 'Depo', approvalRequired: true }).expect(201)).body;
    await k.api(ali).post(`/tasks/${g.id}/complete`).send({ done: true, note: 'Raflar dizildi' }).expect(201);
    const benim = async () => (await k.api(ali).get('/me/export').expect(200)).body.accounts[0];
    let d = await benim();
    expect(d.trainingSessions).toEqual([expect.objectContaining({ title: 'Hijyen', score: 87, checkedInAt: expect.any(String) })]);
    // Onay bekleyen görev kişinindir; henüz tamamlanmamıştır.
    expect(d.tasks).toEqual([expect.objectContaining({ title: 'Depo', submittedAt: expect.any(String), approvedAt: null, completionNote: 'Raflar dizildi' })]);
    await k.api(yonetici).post(`/tasks/${g.id}/return`).send({ reason: 'Etiket eksik' }).expect(200);
    await k.api(ali).post(`/tasks/${g.id}/complete`).send({ done: true }).expect(201);
    d = await benim();
    expect(d.tasks[0]).toMatchObject({ returnReason: 'Etiket eksik' });
    expect((await k.api(mudur).get('/me/export').expect(200)).body.accounts[0].inspectionAppeals).toEqual([expect.objectContaining({ reason: 'Temizlik sürüyordu', status: 'ACCEPTED', decisionNote: 'Haklı' })]);
  });

  it('hesabını silen kişinin asistan sohbeti, yanıtları ve arka plan işleri silinir; başkasınınki kalır', async () => {
    const sohbet = async (p: Kisi) => {
      const r = await k.db.query(
        `INSERT INTO ai_conversations (id, account_id, membership_id, title, updated_at) VALUES (gen_random_uuid(), $1, $2, 'Maaşım ne zaman yatar', now()) RETURNING id`, [k.A.accountId, p.membershipId]);
      const m = await k.db.query(`INSERT INTO ai_messages (id, account_id, conversation_id, role, content) VALUES (gen_random_uuid(), $1, $2, 'USER', 'Maaşım ne zaman yatar') RETURNING id`, [k.A.accountId, r.rows[0].id]);
      await k.db.query(
        `INSERT INTO ai_runs (id, account_id, membership_id, user_id, conversation_id, question_id, request_id, request_hash, status, finished_at)
         SELECT gen_random_uuid(), $1, m.id, m.user_id, $3, $4, gen_random_uuid(), repeat('a', 64), 'FAILED', now() FROM memberships m WHERE m.id = $2`, [k.A.accountId, p.membershipId, r.rows[0].id, m.rows[0].id]);
      return r.rows[0].id as string;
    };
    const [a, b] = [await sohbet(ali), await sohbet(mudur)];
    const kalan = async (id: string) =>
      (await k.db.query(`SELECT (SELECT count(*)::int FROM ai_conversations WHERE id = $1) c, (SELECT count(*)::int FROM ai_messages WHERE conversation_id = $1) m, (SELECT count(*)::int FROM ai_runs WHERE conversation_id = $1) r`, [id])).rows[0];
    expect(await kalan(a)).toEqual({ c: 1, m: 1, r: 1 });
    await request(k.app.getHttpServer()).post('/me/delete').set('Authorization', `Bearer ${ali.token}`).send({ password: 'parola-12345' }).expect(200);
    expect(await kalan(a)).toEqual({ c: 0, m: 0, r: 0 });
    expect(await kalan(b)).toEqual({ c: 1, m: 1, r: 1 });
  });
});
