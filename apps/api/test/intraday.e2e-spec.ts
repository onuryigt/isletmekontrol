/**
 * Faz 10: gün içi ciro uyarıları (hedefin gerisinde, satış yok), aynı
 * uyarının tekrarlanmaması, canlı olmayan şubenin atlanması, kişisel
 * bildirim tercihleri ve telefon bildirimi (sahte push göndericiyle).
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';

import { PushChannel } from '../src/notifications/channels';
import { MemoryPushSender } from '../src/notifications/push';
import { SalesTargetsService } from '../src/sales/targets.service';
import { as, createTestApp, signup, SignedUp, uniqueEmail } from './helpers';

const DAY = 86_400_000;
const TZ = 'Europe/Istanbul';
// Dosya gece yarısını aşarak koşarsa günler kaymasın diye tek an kullanılır.
const STARTED = Date.now();
const istDay = (back: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(STARTED - back * DAY));
const ist = (day: string, hm: string) => new Date(`${day}T${hm}:00+03:00`);
const every = (tl: number) => Array(7).fill(tl);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Person {
  token: string;
  membershipId: string;
}

describe('gün içi ciro uyarıları ve bildirim tercihleri', () => {
  let app: INestApplication;
  let sender: MemoryPushSender;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let mgr: Person;
  let ali: Person;
  let saleNo = 0;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const svc = () => app.get(SalesTargetsService);
  // Bütün uyarılar dünün tarihinde, verilen saatlerde değerlendirilir.
  const D = istDay(1);
  const at = (hm: string) => ist(D, hm);
  const OWNER_TOKEN = 'ExponentPushToken[sahip-telefon-0001]';
  const MGR_TOKEN = 'ExponentPushToken[mudur-telefon-0001]';

  async function invite(roleName: string, units: object[], name: string): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const roleId = roles.body.find((r: any) => r.name === roleName).id;
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('gunici'), roleId, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }
  async function pushSales(branchId: string, sales: { day: string; hm: string; total: number }[]) {
    const src = await api(A).post('/sales-sources').send({ businessId: A.businessId, name: `Kasa ${++saleNo}`, kind: 'API' }).expect(201);
    const key = await api(A).post(`/sales-sources/${src.body.id}/keys`).send({ branchId, name: 'Kasa 1' }).expect(201);
    await request(app.getHttpServer())
      .post('/integrations/sales')
      .set('Authorization', `Bearer ${key.body.key}`)
      .send({ sales: sales.map((s) => ({ externalId: `g${++saleNo}`, soldAt: ist(s.day, s.hm).toISOString(), total: s.total })) })
      .expect(200);
  }
  const mine = async (p: { token: string }, kind: string) =>
    (await api(p).get('/notifications?limit=100').expect(200)).body.items.filter((n: any) => n.kind === kind);
  const pushed = (token: string, kind: string) => sender.sent.filter((m) => m.token === token && m.data.kind === kind);

  beforeAll(async () => {
    sender = new MemoryPushSender();
    app = await createTestApp({ notificationChannels: [new PushChannel(sender)] });
    A = await signup(app, 'Gün İçi Kafe');
    B = await signup(app, 'Başka Kafe');
    // Satış ekranının bildirim kategorileri bu dosyanın konusu değil.
    await api(A).put('/modules/POS').send({ enabled: false }).expect(200);
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    mgr = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Müdür Merkez');
    ali = await invite('Personel', [{ branchId: A.branchId }], 'Ali Merkez');
    await api(A).post('/notifications/devices').send({ token: OWNER_TOKEN, platform: 'IOS' }).expect(200);
    await api(mgr).post('/notifications/devices').send({ token: MGR_TOKEN, platform: 'ANDROID' }).expect(200);

    // Son üç haftanın aynı günü: öğlen 1.000 TL, akşam 3.000 TL. Günün dörtte biri 13:00'e kadar yapılır.
    const past = [7, 14, 21].flatMap((w) => [
      { day: istDay(1 + w), hm: '12:15', total: 1000 },
      { day: istDay(1 + w), hm: '19:20', total: 3000 },
    ]);
    // Bugün (D) 12:10'a kadar 2.000 TL.
    await pushSales(A.branchId, [...past, { day: D, hm: '10:00', total: 500 }, { day: D, hm: '12:10', total: 1500 }]);
  });

  afterAll(async () => {
    await app.close();
  });

  it('ayarlar: doğrulama, yetki ve kayıt', async () => {
    const base = { dailyAmounts: every(20_000), alertEnabled: false };
    await api(A).put(`/sales-targets/${A.branchId}`).send({ ...base, openHour: 9, closeHour: 9 }).expect(400);
    // Gece yarısını geçen saatler geçerli, ama dünün kontrolü kapanıştan sonra olmalı.
    await api(A).put(`/sales-targets/${A.branchId}`).send({ ...base, openHour: 18, closeHour: 2, checkHour: 1 }).expect(400);
    await api(A).put(`/sales-targets/${A.branchId}`).send({ ...base, openHour: 9, closeHour: 21, intradayFromHour: 22 }).expect(400);
    await api(A).put(`/sales-targets/${A.branchId}`).send({ ...base, intradayFromHour: 8 }).expect(400);
    await api(A).put(`/sales-targets/${A.branchId}`).send({ ...base, noSalesMinutes: 10 }).expect(400);
    await api(A).put(`/sales-targets/${A.branchId}`).send({ ...base, noSalesMinutes: 1000 }).expect(400);
    await api(A).put(`/sales-targets/${A.branchId}`).send({ ...base, intradayThresholdPct: 0 }).expect(400);
    await api(mgr).put(`/sales-targets/${A.branchId}`).send({ ...base, intradayEnabled: true }).expect(403);

    const settings = { openHour: 9, closeHour: 21, intradayEnabled: true, intradayThresholdPct: 80, intradayFromHour: 13, noSalesMinutes: 90 };
    const set = await api(A).put(`/sales-targets/${A.branchId}`).send({ ...base, ...settings }).expect(200);
    expect(set.body).toMatchObject(settings);
    // Kadıköy'ün kasa bağlantısı yok: gün içi uyarılar çalışmaz.
    await api(A).put(`/sales-targets/${kadikoyId}`).send({ ...base, ...settings }).expect(200);

    // Varsayılanlar: gün içi kapalı.
    const def = await api(B, B).put(`/sales-targets/${B.branchId}`).send({ dailyAmounts: every(1000) }).expect(200);
    expect(def.body).toMatchObject({ openHour: 9, closeHour: 23, intradayEnabled: false, intradayThresholdPct: 80, intradayFromHour: 13, noSalesMinutes: 0 });
  });

  it('kontrol saatinden önce ve sessizlik kısa iken uyarı yok', async () => {
    expect(await svc().checkIntraday(A.accountId, at('12:30'))).toEqual([]);
    expect(await svc().checkIntraday(A.accountId, at('08:00'))).toEqual([]);
  });

  it('hedefin gerisinde ve satış yok uyarısı; yetkililere uygulama içi ve telefona', async () => {
    const r = await svc().checkIntraday(A.accountId, at('14:30'));
    const behind = r.find((x) => x.kind === 'BEHIND_TARGET')!;
    // Beklenen: 20.000 TL × 1.000/4.000 = 5.000 TL; gerçekleşen 2.000 TL.
    expect(behind).toMatchObject({ branchId: A.branchId, day: D, net: 200_000, expected: 500_000 });
    expect(behind.notified).toBe(2);
    expect(r.find((x) => x.kind === 'NO_SALES')).toMatchObject({ branchId: A.branchId, net: 200_000 });
    expect(r.every((x) => x.branchId === A.branchId)).toBe(true);

    const own = await mine(A, 'SALES_BEHIND_TARGET');
    expect(own).toHaveLength(1);
    expect(own[0].title).toBe('Merkez: bugünkü ciro hedefin gerisinde');
    expect(own[0].body).toContain('14:30');
    expect(own[0].body).toContain('2.000 TL');
    expect(own[0].body).toContain('5.000 TL');
    expect(own[0].body).toContain('%40');
    expect(own[0].body).toContain('20.000 TL');
    expect(own[0].link).toBe(`/panel?gun=${D}&sube=${A.branchId}`);
    const quiet = await mine(A, 'SALES_NO_ACTIVITY');
    expect(quiet).toHaveLength(1);
    expect(quiet[0].title).toBe('Merkez: 2 saat 20 dakika satış yok');
    expect(quiet[0].body).toContain('Son satış saat 12:10');

    expect(await mine(mgr, 'SALES_BEHIND_TARGET')).toHaveLength(1);
    expect(await mine(ali, 'SALES_BEHIND_TARGET')).toHaveLength(0);

    await wait(200);
    expect(pushed(OWNER_TOKEN, 'SALES_BEHIND_TARGET')).toHaveLength(1);
    expect(pushed(MGR_TOKEN, 'SALES_NO_ACTIVITY')).toHaveLength(1);
    expect(pushed(OWNER_TOKEN, 'SALES_BEHIND_TARGET')[0].data.link).toBe(`/panel?gun=${D}&sube=${A.branchId}`);
  });

  it('aynı uyarı tekrarlanmaz; satış gelip yeniden durursa yeni sessizlik bildirilir', async () => {
    expect(await svc().checkIntraday(A.accountId, at('14:45'))).toEqual([]);
    expect(await svc().checkIntraday(A.accountId, at('16:00'))).toEqual([]);

    await pushSales(A.branchId, [{ day: D, hm: '15:00', total: 200 }]);
    const r = await svc().checkIntraday(A.accountId, at('16:45'));
    expect(r.map((x) => x.kind)).toEqual(['NO_SALES']);
    const quiet = await mine(A, 'SALES_NO_ACTIVITY');
    expect(quiet).toHaveLength(2);
    expect(quiet[0].title).toBe('Merkez: 105 dakika satış yok');
    expect(await mine(A, 'SALES_BEHIND_TARGET')).toHaveLength(1);
  });

  it('kapanıştan sonra uyarı yok; zamanlayıcı da aynı kontrolü yapar', async () => {
    expect(await svc().checkIntraday(A.accountId, at('21:30'))).toEqual([]);
    expect((await svc().runIntradayChecks(at('16:50'))).filter((r) => r.accountId === A.accountId)).toEqual([]);
  });

  it('listede kasa bağlantısı ve son uyarılar görünür', async () => {
    const list = (await api(A).get('/sales-targets').expect(200)).body;
    const merkez = list.find((b: any) => b.branchId === A.branchId);
    const kadikoy = list.find((b: any) => b.branchId === kadikoyId);
    expect(merkez.live).toBe(true);
    expect(kadikoy.live).toBe(false);
    expect(kadikoy.alerts).toEqual([]);
    expect(merkez.alerts.map((a: any) => a.kind).sort()).toEqual(['BEHIND_TARGET', 'NO_SALES', 'NO_SALES']);
    expect(merkez.target).toMatchObject({ intradayEnabled: true, noSalesMinutes: 90 });
  });

  it('bildirim tercihleri: kategori kapatılır, telefona gönderim ayrıca kapatılır', async () => {
    const ownPrefs = (await api(A).get('/notifications/preferences').expect(200)).body;
    expect(ownPrefs.categories.map((c: any) => c.code)).toEqual(['SALES', 'REPORTS', 'SHIFTS', 'TASKS', 'LEAVES', 'ATTENDANCE', 'COUNTS', 'PERSONNEL', 'DOC_ACKS', 'INSPECTIONS', 'REMINDERS', 'ANNOUNCEMENTS', 'SUPPORT', 'RELEASE_NOTES', 'WEEKLY_SUMMARY', 'ACCOUNT']);
    expect(ownPrefs.categories.every((c: any) => c.inApp && c.push)).toBe(true);
    expect(ownPrefs).toMatchObject({ devices: 1, pushEnabled: true });
    // Personel satışları göremez: satış kategorisi gösterilmez.
    const aliPrefs = (await api(ali).get('/notifications/preferences').expect(200)).body;
    expect(aliPrefs.categories.map((c: any) => c.code)).not.toContain('SALES');
    expect(aliPrefs.devices).toBe(0);

    await api(A).put('/notifications/preferences').send({ categories: [{ code: 'NOPE', inApp: true, push: true }] }).expect(400);
    await api(A).put('/notifications/preferences').send({ categories: [{ code: 'SALES', inApp: true }] }).expect(400);
    const saved = await api(A)
      .put('/notifications/preferences')
      .send({ categories: [{ code: 'SALES', inApp: true, push: false }, { code: 'ACCOUNT', inApp: false, push: false }] })
      .expect(200);
    expect(saved.body.categories.find((c: any) => c.code === 'SALES')).toMatchObject({ inApp: true, push: false });
    expect(saved.body.categories.find((c: any) => c.code === 'ACCOUNT')).toMatchObject({ inApp: true, push: true, locked: true });
    await api(mgr).put('/notifications/preferences').send({ categories: [{ code: 'SALES', inApp: false, push: true }] }).expect(200);
    const mgrPrefs = (await api(mgr).get('/notifications/preferences').expect(200)).body;
    expect(mgrPrefs.categories.find((c: any) => c.code === 'SALES')).toMatchObject({ inApp: false, push: false });

    const sentBefore = sender.sent.length;
    await pushSales(A.branchId, [{ day: D, hm: '17:30', total: 300 }]);
    const r = await svc().checkIntraday(A.accountId, at('19:15'));
    expect(r).toEqual([expect.objectContaining({ kind: 'NO_SALES', notified: 1 })]);
    expect(await mine(A, 'SALES_NO_ACTIVITY')).toHaveLength(3);
    expect(await mine(mgr, 'SALES_NO_ACTIVITY')).toHaveLength(2);
    await wait(200);
    expect(sender.sent.length).toBe(sentBefore);
  });

  it('başka hesap bu hesabın tercihini ve uyarılarını görmez', async () => {
    const b = (await api(B, B).get('/notifications/preferences').expect(200)).body;
    expect(b.categories.every((c: any) => c.inApp && c.push)).toBe(true);
    const list = (await api(B, B).get('/sales-targets').expect(200)).body;
    expect(list.every((x: any) => x.alerts.length === 0)).toBe(true);
  });
});
