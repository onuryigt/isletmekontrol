/**
 * Veritabanının saklayamadığı istek değeri (sıfır baytı, eşi olmayan yarım
 * emoji, boş bırakılamayan alana null) 500 değil, anlaşılır 400 verir. Bugün
 * kabul edilen istek kabul edilmeye devam eder.
 */
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, uniqueEmail } from './helpers';

const NUL = '\u0000';
const HALF = '\ud83c';
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

describe('saklanamayan istek değeri', () => {
  let app: INestApplication;
  let A: SignedUp;
  const api = () => as(app, A.token, A.accountId);
  const gorev = (ek: object = {}) => api().post('/tasks').send({ branchId: A.branchId, title: 'Vitrin', ...ek });
  const metin = async (r: request.Test, field: string) => {
    const { status, body } = await r;
    expect([status, body.code, body.field]).toEqual([400, 'TEXT_INVALID', field]);
    expect(body.message).toMatch(/kaydedilemeyen/);
  };
  const bos = async (r: request.Test, field: string) => {
    const { status, body } = await r;
    expect([status, body.code, body.field]).toEqual([400, 'VALUE_REQUIRED', field]);
  };

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Metin Kafe');
  });
  afterAll(() => app.close());

  it('metin alanındaki sıfır baytı ve yarım emoji alan adıyla reddedilir', async () => {
    for (const kotu of [NUL, HALF, '\udf55']) {
      await metin(gorev({ title: `Vitrin ${kotu}` }), 'title');
      await metin(gorev({ description: `Not ${kotu} devam` }), 'description');
      // JSON sütununa giden iç içe alan.
      await metin(gorev({ checklist: [{ text: 'Bir' }, { text: `İki ${kotu}` }] }), 'checklist.1.text');
    }
    await gorev({ title: 'Pizza 🍕 günü', checklist: [{ text: 'Fırın 🔥' }] }).expect(201);
  });

  it('adresteki arama metni de reddedilir', async () => {
    await metin(api().get('/search?q=vitrin%00'), 'q');
    await api().get(`/search?q=${encodeURIComponent('vitrin 🍕')}`).expect(200);
  });

  it('boş bırakılamayan evet/hayır alanı null gelince alan adıyla reddedilir', async () => {
    const t = (await gorev().expect(201)).body;
    for (const field of ['urgent', 'photoRequired', 'noteRequired']) await bos(api().patch(`/tasks/${t.id}`).send({ [field]: null }), field);
    await api().patch(`/tasks/${t.id}`).send({ urgent: true }).expect(200);
    // Bugün null kabul eden alanlar kabul etmeyi sürdürür.
    await gorev({ urgent: null, description: null }).expect(201);
    expect((await api().patch(`/tasks/${t.id}`).send({ dueAt: null }).expect(200)).body.dueAt).toBeNull();
  });

  it('ileti istek dilinde gelir', async () => {
    const kotu = await gorev({ title: `a${NUL}b` }).set('Accept-Language', 'en');
    expect(kotu.status).toBe(400);
    expect(kotu.body.message).toMatch(/cannot be saved/);
    const t = (await gorev().expect(201)).body;
    const eksik = await api().patch(`/tasks/${t.id}`).send({ urgent: null }).set('Accept-Language', 'en');
    expect(eksik.status).toBe(400);
    expect(eksik.body.message).toMatch(/cannot be empty/);
  });

  it('bildirim başlığı kesilirken emoji ortadan bölünse de istek geçer', async () => {
    const [t] = (await api().get('/roles').expect(200)).body.filter((r: { name: string }) => r.name === 'Personel');
    const posta = uniqueEmail('emoji');
    const inv = (await api().post('/invitations').send({ email: posta, roleId: t.id, units: [{ branchId: A.branchId }] }).expect(201)).body;
    const kisi = (await request(app.getHttpServer()).post('/invitations/accept').send({ token: inv.token, fullName: 'Ali', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200)).body;
    // Başlığın önündeki ek ne uzunlukta olursa olsun kesim iki başlıktan birinde emojinin ortasına gelir.
    for (const on of ['', 'a']) await gorev({ title: on + '🍕'.repeat(99), assigneeId: kisi.membershipId }).expect(201);
  });

  it('sunucunun temizlediği metin, saklanmayan metin ve dosya yükleme bozulmaz', async () => {
    const d = (await api().post('/announcements').send({ title: `Toplantı${NUL}`, body: `Yarın${NUL} 10.00`, audience: 'ALL' }).expect(201)).body;
    expect(JSON.stringify(d)).toContain('Yarın 10.00');
    const t = (await gorev().expect(201)).body;
    await api().post(`/tasks/${t.id}/files`).attach('file', PNG, 'menü 🍕.png').expect(201);
    await request(app.getHttpServer()).post('/auth/login').send({ email: 'yok@ornek.test', password: `a${NUL}${HALF}` }).expect(401);
  });
});
