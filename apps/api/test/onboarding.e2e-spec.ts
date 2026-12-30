/**
 * İlk kurulum sihirbazı: adımlar (işletme, ekip), atlama ve kaldığı yerden
 * devam, şube sorulmadan tek şubeli kurulum, yalnızca hesap sahibi,
 * hesaplar arası ayrım.
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, uniqueEmail } from './helpers';

describe('kurulum sihirbazı', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  const api = (u: SignedUp) => as(app, u.token, u.accountId);

  beforeAll(async () => {
    app = await createTestApp();
    // Kayıt formu artık şube adı sormaz: şube işletmenin adını alır.
    A = await signup(app, 'Kurulum Kafe', undefined, { branchName: null });
    B = await signup(app, 'Başka Kafe', undefined, { branchName: null });
  });
  afterAll(() => app.close());

  it('yeni hesapta sihirbaz açılır; şube sorulmaz, tek şube işletmenin adını taşır', async () => {
    const res = await api(A).get('/onboarding').expect(200);
    expect(res.body).toMatchObject({
      nextStep: 'BUSINESS',
      autoOpen: true,
      dismissed: false,
      emailVerified: true,
      doneCount: 1,
      total: 3,
      finished: false,
      business: { id: A.businessId, name: 'Kurulum Kafe' },
      branch: { id: A.branchId, name: 'Kurulum Kafe' },
      team: { invitations: 0, members: 1 },
    });
    expect(res.body).not.toHaveProperty('sales');
    expect(res.body).not.toHaveProperty('salesMethod');
    expect(res.body.steps.map((s: any) => [s.key, s.status])).toEqual([
      ['EMAIL', 'DONE'],
      ['BUSINESS', 'TODO'],
      ['TEAM', 'TODO'],
    ]);
    const branches = await api(A).get('/branches').expect(200);
    expect(branches.body.map((b: any) => b.name)).toEqual(['Kurulum Kafe']);
  });

  it('şube ve satış adımları kaldırıldı', async () => {
    await api(A).put('/onboarding/branch').send({ name: 'Moda', openHour: 9, closeHour: 22 }).expect(404);
    await api(A).put('/onboarding/sales').send({ method: 'API' }).expect(404);
    await api(A).post('/onboarding/steps/BRANCH/skip').expect(400);
    await api(A).post('/onboarding/steps/SALES/skip').expect(400);
    const sources = await api(A).get('/sales-sources').expect(200);
    const list = Array.isArray(sources.body) ? sources.body : sources.body.items;
    expect(list).toHaveLength(0);
  });

  it('işletme bilgileri kaydedilir; tek şubenin adı da yeni adı alır; sıradaki adım ekip', async () => {
    await api(A).put('/onboarding/business').send({ name: 'K' }).expect(400);
    await api(A).put('/onboarding/business').send({ name: 'Kurulum Kafe', timezone: 'Mars/Olympus' }).expect(400);
    const res = await api(A)
      .put('/onboarding/business')
      .send({ name: 'Kurulum Kafe & Fırın', sector: 'Kafe', legalName: 'Kurulum Gıda Ltd. Şti.', taxNumber: '1234567890', taxOffice: 'Kadıköy', timezone: 'Europe/Istanbul', currency: 'try' })
      .expect(200);
    expect(res.body).toMatchObject({
      nextStep: 'TEAM',
      autoOpen: false,
      business: { name: 'Kurulum Kafe & Fırın', sector: 'Kafe', taxOffice: 'Kadıköy', currency: 'TRY' },
      branch: { id: A.branchId, name: 'Kurulum Kafe & Fırın' },
    });
    const biz = await api(A).get(`/businesses/${A.businessId}`).expect(200);
    expect(biz.body).toMatchObject({ name: 'Kurulum Kafe & Fırın', legalName: 'Kurulum Gıda Ltd. Şti.' });

    // Şirket türü ve iletişim: İşletmeler sayfasıyla aynı kural; gönderilmeyen korunur, boş gelen silinir.
    const put = (more: object) => api(A).put('/onboarding/business').send({ name: 'Kurulum Kafe & Fırın', sector: 'Kafe', legalName: 'Kurulum Gıda Ltd. Şti.', taxNumber: '1234567890', taxOffice: 'Kadıköy', ...more });
    await put({ companyType: 'HOLDING' }).expect(400);
    await put({ phone: 'abc' }).expect(400);
    await put({ contactEmail: 'yanlis' }).expect(400);
    const full = await put({ companyType: 'LIMITED', phone: '0216 555 00 00', contactEmail: 'Bilgi@Kafe.test' }).expect(200);
    expect(full.body.business).toMatchObject({ companyType: 'LIMITED', phone: '0216 555 00 00', contactEmail: 'bilgi@kafe.test' });
    const kept = await put({}).expect(200);
    expect(kept.body.business).toMatchObject({ companyType: 'LIMITED', phone: '0216 555 00 00', contactEmail: 'bilgi@kafe.test' });
    const cleared = await put({ companyType: null, phone: '', contactEmail: '' }).expect(200);
    expect(cleared.body.business).toMatchObject({ companyType: null, phone: null, contactEmail: null });
  });

  it('kurulumda para birimi değişince önceki birime göre girilmiş kurlar kapanır', async () => {
    const C = await signup(app, 'Birim Kafe', undefined, { branchName: null });
    const rates = async () => (await api(C).get('/pos-admin/currency-rates').query({ businessId: C.businessId }).expect(200)).body;
    const save = (currency: string) => api(C).put('/onboarding/business').send({ name: 'Birim Kafe', currency }).expect(200);
    await api(C).put('/pos-admin/currency-rates').send({ businessId: C.businessId, rates: [{ code: 'EUR', rate: 44 }] }).expect(200);
    await save('TRY');
    expect((await rates()).rates).toHaveLength(1);
    await save('USD');
    expect(await rates()).toMatchObject({ currency: 'USD', rates: [] });
  });

  it('elle adı verilmiş ya da birden çok şubesi olan işletmede şube adına dokunulmaz', async () => {
    const C = await signup(app, 'Üçüncü Kafe');
    expect((await api(C).get('/onboarding').expect(200)).body.branch.name).toBe('Merkez');
    // "Merkez" kayıttaki varsayılan adı: tek şubede yeni adı alır.
    await api(C).put('/onboarding/business').send({ name: 'Üçüncü Kafe' }).expect(200);
    expect((await api(C).get(`/branches/${C.branchId}`).expect(200)).body.name).toBe('Üçüncü Kafe');

    await api(C).patch(`/branches/${C.branchId}`).send({ name: 'Moda' }).expect(200);
    await api(C).put('/onboarding/business').send({ name: 'Üçüncü Kafe 2' }).expect(200);
    expect((await api(C).get(`/branches/${C.branchId}`).expect(200)).body.name).toBe('Moda');

    await api(C).patch(`/branches/${C.branchId}`).send({ name: 'Üçüncü Kafe 2' }).expect(200);
    await api(C).post('/branches').send({ businessId: C.businessId, name: 'Kadıköy' }).expect(201);
    await api(C).put('/onboarding/business').send({ name: 'Üçüncü Kafe 3' }).expect(200);
    const branches = await api(C).get('/branches').expect(200);
    expect(branches.body.map((b: any) => b.name).sort()).toEqual(['Kadıköy', 'Üçüncü Kafe 2']);
  });

  it('ekip adımı davet olmadan tamamlanmaz; atlanınca kurulum biter, sonra yapılabilir', async () => {
    const empty = await api(A).post('/onboarding/team/complete').expect(400);
    expect(empty.body.message).toBe('Önce en az bir kişiyi davet edin ya da bu adımı atlayın.');
    const skipped = await api(A).post('/onboarding/steps/TEAM/skip').expect(200);
    // Son adım atlanınca bütün adımlar ya yapıldı ya atlandı: kurulum bitti.
    expect(skipped.body).toMatchObject({ finished: true, complete: false, nextStep: 'TEAM' });
    expect(skipped.body.steps.find((s: any) => s.key === 'TEAM').status).toBe('SKIPPED');

    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === 'Personel');
    await api(A).post('/invitations').send({ email: uniqueEmail('ekip'), roleId: role.id, units: [{ branchId: A.branchId }] }).expect(201);
    const done = await api(A).post('/onboarding/team/complete').expect(200);
    expect(done.body).toMatchObject({ finished: true, complete: true, nextStep: null, doneCount: 3 });
    expect(done.body.team.invitations).toBe(1);
  });

  it('kart kapatılır ve geri açılır; bilinmeyen adım atlanamaz', async () => {
    const dismissed = await api(B).post('/onboarding/dismiss').expect(200);
    expect(dismissed.body).toMatchObject({ dismissed: true, autoOpen: false });
    const resumed = await api(B).post('/onboarding/resume').expect(200);
    expect(resumed.body.dismissed).toBe(false);
    await api(B).post('/onboarding/steps/EMAIL/skip').expect(400);
    await api(B).post('/onboarding/steps/xyz/skip').expect(400);
  });

  it('hesaplar birbirinin kurulumunu görmez', async () => {
    const a = await api(A).get('/onboarding').expect(200);
    const b = await api(B).get('/onboarding').expect(200);
    expect(a.body.business.id).toBe(A.businessId);
    expect(b.body.business.id).toBe(B.businessId);
    expect(b.body.team.invitations).toBe(0);
    expect(b.body.steps.find((s: any) => s.key === 'BUSINESS').status).toBe('TODO');
  });

  it('yalnızca hesap sahibi', async () => {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === 'Personel');
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('personel'), roleId: role.id, units: [{ branchId: A.branchId }] }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: 'Personel Kişi', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    await as(app, acc.body.accessToken, A.accountId).get('/onboarding').expect(403);
    await as(app, acc.body.accessToken, A.accountId).put('/onboarding/business').send({ name: 'Ele geçir' }).expect(403);
  });
});
