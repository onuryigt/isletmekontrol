import type { INestApplication } from '@nestjs/common';
import request from 'supertest';

import { effectiveLanguage, normalizeLanguages } from '../src/accounts/languages';
import { t } from '../src/i18n/dictionary';
import { as, createTestApp, signup, uniqueEmail, type SignedUp } from './helpers';

const PASSWORD = 'parola-12345';

describe('Panel dili: hesabın dilleri ve kişinin seçimi', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let staff: { token: string };
  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Dil Kafe');
    B = await signup(app, 'Öbür Kafe');
    const roles = Object.fromEntries((await api(A).get('/roles').expect(200)).body.map((r: any) => [r.name, r.id]));
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('dil'), roleId: roles['Personel'], units: [{ branchId: A.branchId }] }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: 'Dil Personel', password: PASSWORD, acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    staff = { token: acc.body.accessToken };
  });
  afterAll(async () => {
    await app?.close();
  });

  it('yardımcılar: varsayılan dil her zaman etkin, bilinmeyen dil atılır, kapalı seçim varsayılana döner', () => {
    expect(normalizeLanguages('de', ['en', 'xx', 'en', 'ar'])).toEqual(['en', 'de', 'ar']);
    expect(effectiveLanguage({ defaultLanguage: 'en', languages: ['tr', 'en'] }, 'ar')).toBe('en');
    expect(effectiveLanguage({ defaultLanguage: 'en', languages: ['tr', 'en'] }, 'tr')).toBe('tr');
    expect(effectiveLanguage({ defaultLanguage: 'zz', languages: null }, null)).toBe('tr');
  });

  it('çevirisi süren dil baştan kapalıdır; sahip açınca seçilir, sunucunun çevrilmeyen metni İngilizce gelir', async () => {
    expect(effectiveLanguage({ defaultLanguage: 'tr', languages: null }, 'nl')).toBe('tr');
    expect(t('nl', 'Toplam')).toBe('Totaal');
    expect(t('nl', 'Ülke geçersiz.')).toBe(t('en', 'Ülke geçersiz.'));
    expect((await api(B, B).get('/account/languages').expect(200)).body.available).toContain('nl');
    await api(B, B).put('/account/languages/me').send({ language: 'nl' }).expect(400);
    await api(B, B).put('/account/languages').send({ defaultLanguage: 'tr', languages: ['tr', 'en', 'de', 'fr', 'es', 'ru', 'ar', 'nl'] }).expect(200);
    await api(B, B).put('/account/languages/me').send({ language: 'nl' }).expect(200, { myLanguage: 'nl', language: 'nl' });
    await api(B, B).put('/account/languages').send({ defaultLanguage: 'tr', languages: ['tr', 'en', 'de', 'fr', 'es', 'ru', 'ar'] }).expect(200);
  });

  it('yeni hesap Türkçe açılır, yedi dil etkindir; erişim yanıtında dil gelir', async () => {
    const res = await api(A).get('/account/languages').expect(200);
    expect(res.body).toMatchObject({ defaultLanguage: 'tr', languages: ['tr', 'en', 'de', 'fr', 'es', 'ru', 'ar'], myLanguage: null, language: 'tr' });
    const access = await api(A).get('/me/access').expect(200);
    expect(access.body).toMatchObject({ language: 'tr', myLanguage: null });
    expect(access.body.account).toMatchObject({ defaultLanguage: 'tr' });
  });

  it('kişi kendi dilini seçer; seçim sunucuda kalır ve başka kişiyi etkilemez', async () => {
    await api(staff).put('/account/languages/me').send({ language: 'ar' }).expect(200, { myLanguage: 'ar', language: 'ar' });
    expect((await api(staff).get('/me/access').expect(200)).body.language).toBe('ar');
    expect((await api(A).get('/me/access').expect(200)).body.language).toBe('tr');
    await api(staff).put('/account/languages/me').send({ language: 'xx' }).expect(400);
    await api(staff).put('/account/languages/me').send({ language: null }).expect(200, { myLanguage: null, language: 'tr' });
    await api(staff).put('/account/languages/me').send({ language: 'ar' }).expect(200);
  });

  it('yalnız hesap sahibi hesabın dillerini değiştirir; kapanan dili seçenler varsayılana döner', async () => {
    await api(staff).put('/account/languages').send({ defaultLanguage: 'en', languages: ['en'] }).expect(403);
    await api(A).put('/account/languages').send({ defaultLanguage: 'xx', languages: [] }).expect(400);
    const saved = await api(A).put('/account/languages').send({ defaultLanguage: 'en', languages: ['de', 'tr'] }).expect(200);
    expect(saved.body).toEqual({ defaultLanguage: 'en', languages: ['tr', 'en', 'de'] });
    const mine = (await api(staff).get('/me/access').expect(200)).body;
    expect(mine).toMatchObject({ myLanguage: null, language: 'en' });
    await api(staff).put('/account/languages/me').send({ language: 'ar' }).expect(400);
    await api(staff).put('/account/languages/me').send({ language: 'de' }).expect(200, { myLanguage: 'de', language: 'de' });
  });

  it('başka hesabın ayarı etkilenmez', async () => {
    expect((await api(B, B).get('/account/languages').expect(200)).body).toMatchObject({ defaultLanguage: 'tr', languages: ['tr', 'en', 'de', 'fr', 'es', 'ru', 'ar'] });
  });
});
