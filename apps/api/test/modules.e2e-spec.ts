/**
 * İsteğe bağlı modüller (27. aşama): yeni hesapta satış ve kasa ile satış
 * ekranı açık, diğerleri kapalı gelir; kapalıyken izinler etkisiz ve uçlar MODULE_DISABLED, yalnızca
 * hesap ayarı izni olan açar/kapatır, veriler korunur, kasa bağlantısı ve
 * hedef kontrolü modüle uyar, hesaplar arası ayrım.
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';

import { SalesTargetsService } from '../src/sales/targets.service';
import { as, createTestApp, signup, SignedUp, uniqueEmail } from './helpers';

describe('modüller', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let mgr: { token: string };
  const api = (u: { token: string }, account: SignedUp = A) => as(app, u.token, account.accountId);
  const push = (key: string) => request(app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${key}`);
  const disabled = (res: request.Response) => {
    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({ code: 'MODULE_DISABLED', module: 'SALES' });
  };

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Modül Kafe', undefined, { salesModule: false });
    B = await signup(app, 'Başka Kafe', undefined, { salesModule: false });
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === 'İşletme Yöneticisi');
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('modul'), roleId: role.id, units: [{ businessId: A.businessId }] }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: 'İşletme Yöneticisi', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    mgr = { token: acc.body.accessToken };
  });
  afterAll(() => app.close());

  it('yeni hesapta satış ve kasa ile satış ekranı açık, diğerleri kapalı gelir', async () => {
    const C = await signup(app, 'Yeni Kafe', undefined, { addons: false });
    const on = (await api(C, C).get('/modules').expect(200)).body.filter((m: any) => m.enabled).map((m: any) => m.key);
    expect(on).toEqual(['SALES', 'POS']);
    const me = (await api(C, C).get('/me/access').expect(200)).body;
    expect(me.modules).toMatchObject({ SALES: true, POS: true, AI: false, STOCK: false });
    expect(me.permissions).toMatchObject({ SALES_VIEW: 'ACCOUNT', POS_MANAGE: 'ACCOUNT' });
    expect(me.permissions).not.toHaveProperty('AI_USE');
    // Sahip istemezse kapatır.
    await api(C, C).put('/modules/POS').send({ enabled: false }).expect(200);
    expect((await api(C, C).get('/me/access').expect(200)).body.modules).toMatchObject({ SALES: true, POS: false });
  });

  it('kapatılan modüller kapalı görünür', async () => {
    const res = await api(A).get('/modules').expect(200);
    expect(res.body).toEqual([
      expect.objectContaining({ key: 'SALES', label: 'Satış ve kasa', enabled: false, defaultEnabled: false }),
      expect.objectContaining({ key: 'BONUS', label: 'Prim ve hedef', enabled: false, defaultEnabled: false, updatedAt: null }),
      expect.objectContaining({ key: 'POS_HUB', label: 'Kasa bağlantı merkezi', enabled: false, defaultEnabled: false, updatedAt: null }),
      expect.objectContaining({ key: 'FINANCE', label: 'Gider ve kasa', enabled: false, defaultEnabled: false, updatedAt: null }),
      expect.objectContaining({ key: 'STOCK', label: 'Stok', enabled: false, defaultEnabled: false, updatedAt: null }),
      expect.objectContaining({ key: 'API_ACCESS', label: "Veri API'si ve dış bağlantılar", enabled: false, defaultEnabled: false, updatedAt: null }),
      expect.objectContaining({ key: 'LOYALTY', label: 'Sadakat', enabled: false, defaultEnabled: false, updatedAt: null }),
      expect.objectContaining({ key: 'AI', label: 'Yapay zekâ asistanı', enabled: false, defaultEnabled: false, updatedAt: null }),
      expect.objectContaining({ key: 'POS', label: 'Satış ekranı', enabled: false, defaultEnabled: false, standard: true }),
      expect.objectContaining({ key: 'QR', label: 'QR menü ve kiosk', enabled: false, defaultEnabled: false, standard: false, updatedAt: null }),
      expect.objectContaining({ key: 'CHANNELS', label: 'Yemek platformları', enabled: false, defaultEnabled: false, updatedAt: null }),
      expect.objectContaining({ key: 'RESERVATION', label: 'Rezervasyon', enabled: false, defaultEnabled: false, updatedAt: null }),
    ]);
    const me = await api(A).get('/me/access').expect(200);
    expect(me.body.modules).toEqual({ SALES: false, BONUS: false, POS_HUB: false, FINANCE: false, STOCK: false, API_ACCESS: false, LOYALTY: false, AI: false, POS: false, QR: false, CHANNELS: false, RESERVATION: false });
    expect(me.body.permissions).not.toHaveProperty('SALES_VIEW');
    expect(me.body.permissions).not.toHaveProperty('SALES_MANAGE');
    // Diğer izinler yerinde.
    expect(me.body.permissions).toHaveProperty('SHIFT_MANAGE', 'ACCOUNT');
    // Personel de listeyi görür (menüsü buna göre çizilir).
    await api(mgr).get('/modules').expect(200);
  });

  it('modül kapalıyken satış uçları MODULE_DISABLED döner', async () => {
    disabled(await api(A).get('/sales/summary'));
    disabled(await api(A).get('/sales'));
    disabled(await api(A).get('/sales-sources'));
    disabled(await api(A).post('/sales-sources').send({ businessId: A.businessId, name: 'Kasa', kind: 'FILE' }));
    disabled(await api(A).get('/sales-targets'));
    disabled(await api(mgr).get('/sales/summary'));
    // Genel bakış satış bölümünü vermez.
    const ov = await api(A).get('/overview/daily').expect(200);
    expect(ov.body.sales ?? null).toBeNull();
  });

  it('yalnızca hesap ayarlarını yönetebilen açar; geçersiz istekler reddedilir', async () => {
    await api(mgr).put('/modules/SALES').send({ enabled: true }).expect(403);
    await api(A).put('/modules/YOK').send({ enabled: true }).expect(404);
    await api(A).put('/modules/SALES').send({ enabled: 'evet' }).expect(400);
    await api(A).put('/modules/SALES').send({}).expect(400);
    expect((await api(A).get('/modules').expect(200)).body[0].enabled).toBe(false);
  });

  let sourceId: string;
  let key: string;

  it('sahip açınca satış uçları çalışır, izinler geri gelir, işlem kaydı düşer', async () => {
    const res = await api(A).put('/modules/SALES').send({ enabled: true }).expect(200);
    expect(res.body[0]).toMatchObject({ key: 'SALES', enabled: true });
    expect(res.body[0].updatedAt).toBeTruthy();
    const me = await api(A).get('/me/access').expect(200);
    expect(me.body.modules).toEqual({ SALES: true, BONUS: false, POS_HUB: false, FINANCE: false, STOCK: false, API_ACCESS: false, LOYALTY: false, AI: false, POS: false, QR: false, CHANNELS: false, RESERVATION: false });
    expect(me.body.permissions).toMatchObject({ SALES_VIEW: 'ACCOUNT', SALES_MANAGE: 'ACCOUNT' });
    const mgrMe = await api(mgr).get('/me/access').expect(200);
    expect(mgrMe.body.permissions).toMatchObject({ SALES_VIEW: 'BUSINESS' });

    const src = await api(A).post('/sales-sources').send({ businessId: A.businessId, name: 'Kasa', kind: 'API' }).expect(201);
    sourceId = src.body.id;
    key = (await api(A).post(`/sales-sources/${sourceId}/keys`).send({ branchId: A.branchId, name: 'Kasa 1' }).expect(201)).body.key;
    await push(key).send({ sales: [{ externalId: 'm1', soldAt: new Date().toISOString(), total: 120 }] }).expect(200);
    await api(mgr).get('/sales/summary').expect(200);

    // Aynı değer ikinci kez yazılmaz.
    await api(A).put('/modules/SALES').send({ enabled: true }).expect(200);
    const logs = await api(A).get('/account/audit-logs').expect(200);
    const items = Array.isArray(logs.body) ? logs.body : logs.body.items;
    expect(items.filter((l: any) => l.action === 'module.enabled')).toHaveLength(1);
  });

  it('kapatınca veri silinmez, kasa bağlantısı reddedilir, hedef kontrolü çalışmaz; açınca her şey yerinde', async () => {
    await api(A).put('/sales-targets/' + A.branchId).send({ dailyAmounts: [1000, 1000, 1000, 1000, 1000, 1000, 1000], alertEnabled: true, intradayEnabled: true }).expect(200);
    await api(A).put('/modules/SALES').send({ enabled: false }).expect(200);

    disabled(await push(key).send({ sales: [{ externalId: 'm2', soldAt: new Date().toISOString(), total: 80 }] }));
    disabled(await api(A).get(`/sales-sources`));
    const svc = app.get(SalesTargetsService);
    expect(await svc.checkAccount(A.accountId)).toEqual([]);
    expect(await svc.checkIntraday(A.accountId)).toEqual([]);

    const logs = await api(A).get('/account/audit-logs').expect(200);
    const items = Array.isArray(logs.body) ? logs.body : logs.body.items;
    expect(items.some((l: any) => l.action === 'module.disabled' && l.entityId === 'SALES')).toBe(true);

    await api(A).put('/modules/SALES').send({ enabled: true }).expect(200);
    const sources = await api(A).get('/sales-sources').expect(200);
    const list = Array.isArray(sources.body) ? sources.body : sources.body.items;
    expect(list.map((s: any) => s.id)).toContain(sourceId);
    const sales = await api(A).get('/sales').expect(200);
    const saleList = sales.body.rows;
    expect(saleList).toHaveLength(1);
    await push(key).send({ sales: [{ externalId: 'm2', soldAt: new Date().toISOString(), total: 80 }] }).expect(200);
  });

  it('hesaplar birbirinden ayrı: A açınca B kapalı kalır', async () => {
    expect((await api(B, B).get('/modules').expect(200)).body[0].enabled).toBe(false);
    disabled(await api(B, B).get('/sales-sources'));
    // A'nın sahibi B hesabına erişemez.
    await api(A, B).put('/modules/SALES').send({ enabled: true }).expect(403);
  });

  it('modül kapalıyken roldeki satış izinleri yine düzenlenebilir', async () => {
    const roles = await api(B, B).get('/roles').expect(200);
    const owner = roles.body.find((r: any) => r.isOwner);
    expect(owner.permissions.map((p: any) => p.permission)).toContain('SALES_VIEW');
  });

  it('ek paket mağazası kullanıma göre paket önerir; eşik altındaki hesapta öneri yok', async () => {
    const empty = await api(B, B).get('/modules/market/recommendations').expect(200);
    expect(empty.body).toEqual({ windowDays: 30, items: [] });
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === 'Personel');
    for (let i = 0; i < 3; i++) {
      const inv = await api(A).post('/invitations').send({ email: uniqueEmail('oneri'), roleId: role.id, units: [{ branchId: A.branchId }] }).expect(201);
      await request(app.getHttpServer())
        .post('/invitations/accept')
        .send({ token: inv.body.token, fullName: `Personel ${i}`, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
        .expect(200);
    }
    const res = await api(A).get('/modules/market/recommendations').expect(200);
    expect(res.body.items).toEqual([expect.objectContaining({ key: 'BONUS', label: 'Prim ve hedef' })]);
    expect(res.body.items[0].reason).toContain('5 kişi');
    // Paket açılınca artık önerilmez.
    await api(A).put('/modules/BONUS').send({ enabled: true }).expect(200);
    expect((await api(A).get('/modules/market/recommendations').expect(200)).body.items).toEqual([]);
    await api(A).put('/modules/BONUS').send({ enabled: false }).expect(200);
  });
});
