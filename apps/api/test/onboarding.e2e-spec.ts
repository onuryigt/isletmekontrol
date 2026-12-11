/**
 * İlk kurulum sihirbazı: adımlar, atlama ve kaldığı yerden devam,
 * yalnızca hesap sahibi, hesaplar arası ayrım.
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
    A = await signup(app, 'Kurulum Kafe');
    B = await signup(app, 'Başka Kafe');
  });
  afterAll(() => app.close());

  it('yeni hesapta sihirbaz açılır, işletme ve şube önceden doldurulmuştur', async () => {
    const res = await api(A).get('/onboarding').expect(200);
    expect(res.body).toMatchObject({
      nextStep: 'BUSINESS',
      autoOpen: true,
      dismissed: false,
      emailVerified: true,
      doneCount: 1,
      total: 5,
      business: { id: A.businessId, name: 'Kurulum Kafe' },
      branch: { id: A.branchId, openHour: null, closeHour: null },
      team: { invitations: 0, members: 1 },
      sales: { sources: [] },
      salesMethod: null,
    });
    expect(res.body.steps.map((s: any) => [s.key, s.status])).toEqual([
      ['EMAIL', 'DONE'],
      ['BUSINESS', 'TODO'],
      ['BRANCH', 'TODO'],
      ['TEAM', 'TODO'],
      ['SALES', 'TODO'],
    ]);
  });

  it('işletme bilgileri kaydedilir; sıradaki adım şube', async () => {
    await api(A).put('/onboarding/business').send({ name: 'K' }).expect(400);
    await api(A).put('/onboarding/business').send({ name: 'Kurulum Kafe', timezone: 'Mars/Olympus' }).expect(400);
    const res = await api(A)
      .put('/onboarding/business')
      .send({ name: 'Kurulum Kafe & Fırın', sector: 'Kafe', legalName: 'Kurulum Gıda Ltd. Şti.', taxNumber: '1234567890', taxOffice: 'Kadıköy', timezone: 'Europe/Istanbul', currency: 'try' })
      .expect(200);
    expect(res.body).toMatchObject({ nextStep: 'BRANCH', autoOpen: false, business: { name: 'Kurulum Kafe & Fırın', sector: 'Kafe', taxOffice: 'Kadıköy', currency: 'TRY' } });
    const biz = await api(A).get(`/businesses/${A.businessId}`).expect(200);
    expect(biz.body).toMatchObject({ name: 'Kurulum Kafe & Fırın', legalName: 'Kurulum Gıda Ltd. Şti.' });
  });

  it('şube, konum ve çalışma saatleri kaydedilir; ciro hedefi tutarı girilmemiş kalır', async () => {
    await api(A).put('/onboarding/branch').send({ name: 'Moda', openHour: 9, closeHour: 9 }).expect(400);
    await api(A).put('/onboarding/branch').send({ name: 'Moda', openHour: 9, closeHour: 22, latitude: 40.98 }).expect(400);
    const res = await api(A)
      .put('/onboarding/branch')
      .send({ name: 'Moda', address: 'Moda Cd. 1, Kadıköy', latitude: 40.9819, longitude: 29.0254, geofenceRadiusM: 150, openHour: 8, closeHour: 23 })
      .expect(200);
    expect(res.body).toMatchObject({ nextStep: 'TEAM', branch: { name: 'Moda', latitude: 40.9819, geofenceRadiusM: 150, openHour: 8, closeHour: 23 } });
    const targets = await api(A).get('/sales-targets').expect(200);
    const list = Array.isArray(targets.body) ? targets.body : targets.body.items ?? targets.body.targets;
    expect(JSON.stringify(list)).toContain(A.branchId);
  });

  it('gece yarısını geçen saatlerde kontrol saati kapanıştan sonraya alınır', async () => {
    const res = await api(A).put('/onboarding/branch').send({ name: 'Moda', openHour: 18, closeHour: 3 }).expect(200);
    expect(res.body.branch).toMatchObject({ openHour: 18, closeHour: 3, latitude: null });
    const back = await api(A).put('/onboarding/branch').send({ name: 'Moda', openHour: 8, closeHour: 23 }).expect(200);
    expect(back.body.branch).toMatchObject({ openHour: 8, closeHour: 23 });
  });

  it('ekip adımı davet olmadan tamamlanmaz; atlanabilir ve sonra yapılabilir', async () => {
    const empty = await api(A).post('/onboarding/team/complete').expect(400);
    expect(empty.body.message).toBe('Önce en az bir kişiyi davet edin ya da bu adımı atlayın.');
    const skipped = await api(A).post('/onboarding/steps/TEAM/skip').expect(200);
    expect(skipped.body).toMatchObject({ nextStep: 'SALES' });
    expect(skipped.body.steps.find((s: any) => s.key === 'TEAM').status).toBe('SKIPPED');

    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === 'Personel');
    await api(A).post('/invitations').send({ email: uniqueEmail('ekip'), roleId: role.id, units: [{ branchId: A.branchId }] }).expect(201);
    const done = await api(A).post('/onboarding/team/complete').expect(200);
    expect(done.body.steps.find((s: any) => s.key === 'TEAM').status).toBe('DONE');
    expect(done.body.team.invitations).toBe(1);
  });

  it('satış yolu: kasa bağlantısı seçilince kaynak ve şube anahtarı bir kez açılır', async () => {
    await api(A).put('/onboarding/sales').send({ method: 'POS' }).expect(400);
    const res = await api(A).put('/onboarding/sales').send({ method: 'API' }).expect(200);
    expect(res.body).toMatchObject({ salesMethod: 'API', finished: true, nextStep: null, sales: { sources: [{ name: 'Kasa bağlantısı', kind: 'API' }] } });
    expect(res.body.apiKey.key).toMatch(/^ikp_/);
    expect(res.body.apiKey.prefix).toBe(res.body.apiKey.key.slice(0, 10));

    // Anahtar satış göndermek için kullanılabilir.
    await request(app.getHttpServer()).get('/integrations/sales/me').set('Authorization', `Bearer ${res.body.apiKey.key}`).expect(200);

    const again = await api(A).put('/onboarding/sales').send({ method: 'API' }).expect(200);
    expect(again.body.apiKey).toBeNull();
    expect(again.body.sales.sources).toHaveLength(1);
  });

  it('dosya yolu seçilince ilk şubeye yazan dosya kaynağı açılır', async () => {
    const res = await api(B).put('/onboarding/sales').send({ method: 'FILE' }).expect(200);
    expect(res.body).toMatchObject({ salesMethod: 'FILE', apiKey: null, sales: { sources: [{ name: 'Satış dosyası', kind: 'FILE' }] } });
    const sources = await api(B).get('/sales-sources').expect(200);
    const list = Array.isArray(sources.body) ? sources.body : sources.body.items;
    expect(list.find((s: any) => s.kind === 'FILE').branchId).toBe(B.branchId);
  });

  it('"sonra" seçilince adım atlanır; kart kapatılır ve geri açılır', async () => {
    const later = await api(B).put('/onboarding/sales').send({ method: 'LATER' }).expect(200);
    // Satış adımı daha önce tamamlandığı için atlanmış sayılmaz.
    expect(later.body.steps.find((s: any) => s.key === 'SALES').status).toBe('DONE');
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
