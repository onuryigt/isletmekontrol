/**
 * Yönetici, yönettiği kişinin açık oturumlarını görür ve kapatır. Sınır:
 * yalnız bu hesaptaki kullanım; başka hesabın oturumu görünmez ve kapanmaz.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from 'pg';
import request from 'supertest';

import { openLive, sleep } from './canli-akis-kit';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

jest.setTimeout(180_000);

const CHROME = 'Mozilla/5.0 (Windows NT 10.0) Chrome/120.0 Safari/537.36';
const APP = 'RoofPOS/12 CFNetwork/1490 Darwin/23.0 (iPhone)';

interface Person {
  token: string;
  membershipId: string;
  userId: string;
  email: string;
}

describe('yönetici oturum yönetimi', () => {
  let app: INestApplication;
  let second: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let mgr: Person;
  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);

  async function invite(roleName: string, account = A, member?: Person): Promise<Person> {
    const email = member?.email ?? uniqueEmail('oturum');
    const role = (await api(account, account).get('/roles').expect(200)).body.find((r: any) => r.name === roleName);
    const inv = await api(account, account).post('/invitations').send({ email, roleId: role.id, units: [{ branchId: account.branchId }] }).expect(201);
    const accept = request(app.getHttpServer()).post('/invitations/accept');
    if (member) accept.set('Authorization', `Bearer ${member.token}`);
    const acc = await accept
      .send({ token: inv.body.token, fullName: `${roleName} Kişi`, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    const { rows } = await db.query('SELECT user_id FROM memberships WHERE id = $1', [acc.body.membershipId]);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId, userId: rows[0].user_id, email };
  }
  const login = async (email: string, ua = CHROME) =>
    (await request(app.getHttpServer()).post('/auth/login').set('User-Agent', ua).send({ email, password: 'parola-12345' }).expect(200)).body.accessToken as string;
  /** Oturumu hesapta kullanır (listeye böyle girer). */
  const use = (token: string, ua: string, account = A, version?: string) => {
    const r = api({ token }, account).get('/me/access').set('User-Agent', ua);
    return version ? r.set('X-App-Version', version) : r;
  };
  /** Canlı bağlantı; kapandığını kendisi söyler. */
  const open = (on: INestApplication, token: string, ua = CHROME) =>
    new Promise<{ closed: () => boolean; destroy: () => void }>((resolve, reject) => {
      const req = http.get(
        { host: '127.0.0.1', port: (on.getHttpServer().address() as AddressInfo).port, path: '/notifications/stream', agent: false, headers: { 'User-Agent': ua, Authorization: `Bearer ${token}`, 'X-Account-Id': A.accountId } },
        (res) => {
          let closed = false;
          res.on('data', () => undefined);
          res.on('end', () => (closed = true));
          res.on('error', () => undefined);
          resolve({ closed: () => closed, destroy: () => void req.destroy() });
        },
      );
      req.on('error', (e) => ((e as NodeJS.ErrnoException).code === 'ECONNRESET' ? undefined : reject(e)));
    });
  const sessions = async (by: { token: string }, id: string) => (await api(by).get(`/members/${id}/sessions`).expect(200)).body.items as any[];
  const audits = async (id: string) => (await db.query("SELECT meta FROM audit_logs WHERE action = 'member.sessions_closed' AND entity_id = $1", [id])).rows.map((r) => r.meta);
  const notices = async (id: string) => (await db.query("SELECT title, body FROM notifications WHERE kind = 'MEMBER_SESSION_CLOSED' AND membership_id = $1", [id])).rows;

  beforeAll(async () => {
    app = await createTestApp();
    await app.listen(0, '127.0.0.1');
    second = await createTestApp();
    await second.listen(0, '127.0.0.1');
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Oturum Kafe');
    B = await signup(app, 'Komşu Kafe');
    mgr = await invite('Şube Müdürü');
  });
  afterAll(async () => {
    await db.end();
    await second.close();
    await app.close();
  });

  it('cihaz, sürüm ve son hareket görünür; IP ve başka bilgi görünmez', async () => {
    const p = await invite('Personel');
    const phone = await login(p.email, APP);
    await use(phone, APP, A, '1.8.2').expect(200);
    const list = await sessions(mgr, p.membershipId);
    // Davetle açılan oturum bu hesapta henüz kullanılmadı.
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ app: true, appVersion: '1.8.2', device: { kind: 'app', os: 'iOS' } });
    expect(new Date(list[0].lastSeenAt).getTime()).toBeGreaterThan(Date.now() - 60_000);
    expect(Object.keys(list[0]).sort()).toEqual(['app', 'appVersion', 'device', 'firstSeenAt', 'id', 'lastSeenAt']);
    // Bozuk sürüm başlığı yazılmaz, istek yine geçer.
    await use(phone, APP, A, '<b>x</b>').expect(200);
    expect((await sessions(mgr, p.membershipId))[0].appVersion).toBe('1.8.2');
    // Uygulama güncellenince sürüm hemen yenilenir; sürüm göndermeyen eski ekran onu silmez.
    await use(phone, APP, A, '1.9.0').expect(200);
    await use(phone, APP).expect(200);
    expect((await sessions(mgr, p.membershipId))[0].appVersion).toBe('1.9.0');
  });

  it('tek oturum kapanır: eski ve yenilenmiş jeton hemen ölür, öteki cihaz sürer; kayıt ve haber bir kez', async () => {
    const p = await invite('Personel');
    const web = await login(p.email);
    const phone = await login(p.email, APP);
    await use(web, CHROME).expect(200);
    await use(phone, APP).expect(200);
    const renewed = (await as(app, phone).post('/auth/session/renew').expect(200)).body.accessToken as string;
    await api({ token: renewed }).post('/notifications/devices').send({ token: 'ExponentPushToken[telefonbir001]', platform: 'IOS' }).expect(200);
    await api({ token: web }).post('/notifications/devices').send({ token: 'ExponentPushToken[telefoniki002]', platform: 'IOS' }).expect(200);

    const target = (await sessions(mgr, p.membershipId)).find((s) => s.app);
    expect((await api(mgr).delete(`/members/${p.membershipId}/sessions/${target.id}`).expect(200)).body).toEqual({ closed: 1 });
    for (const token of [phone, renewed]) {
      const r = await api({ token }).get('/me/access').expect(401);
      expect(r.body.code).toBe('SESSION_ENDED');
    }
    await as(app, renewed).post('/auth/session/renew').expect(401);
    await use(web, CHROME).expect(200);
    const left = (await db.query('SELECT token FROM push_devices WHERE membership_id = $1', [p.membershipId])).rows;
    expect(left).toEqual([{ token: 'ExponentPushToken[telefoniki002]' }]);

    expect((await api(mgr).delete(`/members/${p.membershipId}/sessions/${target.id}`).expect(200)).body).toEqual({ closed: 0 });
    expect(await audits(p.membershipId)).toEqual([expect.objectContaining({ all: false, count: 1 })]);
    expect(await notices(p.membershipId)).toHaveLength(1);
    expect((await sessions(mgr, p.membershipId)).map((s) => s.app)).toEqual([false]);
    // Kişi yeniden girebilir.
    await use(await login(p.email, APP), APP).expect(200);
  });

  it('hepsi kapanır: listede görünmeyen oturum da geçersizdir; yeni giriş çalışır', async () => {
    const p = await invite('Personel');
    const web = await login(p.email);
    await use(web, CHROME).expect(200);
    const unused = await login(p.email, APP);
    expect((await api(mgr).post(`/members/${p.membershipId}/sessions/close-all`).expect(200)).body).toEqual({ closed: 1 });
    for (const token of [p.token, web, unused]) await api({ token }).get('/me/access').expect(401);
    expect(await sessions(mgr, p.membershipId)).toEqual([]);
    await use(await login(p.email), CHROME).expect(200);
    expect(await sessions(mgr, p.membershipId)).toHaveLength(1);
  });

  it('hepsi kapanınca listede görünmeyen oturum için de kayıt ve haber oluşur; kapanacak oturum yoksa haber gitmez', async () => {
    const p = await invite('Personel');
    // Oturum bu hesapta henüz kullanılmadı: listede yok.
    expect(await sessions(mgr, p.membershipId)).toEqual([]);
    const closeAll = async (by: { token: string } = mgr) => (await api(by).post(`/members/${p.membershipId}/sessions/close-all`).expect(200)).body;
    expect(await closeAll()).toEqual({ closed: 0 });
    await api(p).get('/me/access').expect(401);
    expect(await audits(p.membershipId)).toEqual([{ all: true, count: 0, devices: [] }]);
    expect(await notices(p.membershipId)).toHaveLength(1);
    // Aynı yetkilinin hemen yinelemesi ikinci kayıt ve haber yazmaz; başkasının işlemi kaydolur ama kapanan oturum yoktur.
    await closeAll();
    expect(await audits(p.membershipId)).toHaveLength(1);
    await closeAll(A);
    expect(await audits(p.membershipId)).toHaveLength(2);
    expect(await notices(p.membershipId)).toHaveLength(1);
  });

  it('hepsini kapatma aynı anda yinelenirse oturum bir kez sayılır, kayıt ve haber bir tanedir', async () => {
    const p = await invite('Personel');
    await use(await login(p.email), CHROME).expect(200);
    const all = await Promise.all(Array.from({ length: 4 }, () => api(mgr).post(`/members/${p.membershipId}/sessions/close-all`).expect(200)));
    expect(all.map((r) => r.body.closed).sort()).toEqual([0, 0, 0, 1]);
    expect(await audits(p.membershipId)).toEqual([expect.objectContaining({ all: true, count: 1 })]);
    expect(await notices(p.membershipId)).toHaveLength(1);
  });

  it('canlı bağlantı hemen kapanır, başka sunucu sürecinde de; öteki cihazınki açık kalır', async () => {
    const p = await invite('Personel');
    const web = await login(p.email);
    const phone = await login(p.email, APP);
    await use(web, CHROME).expect(200);
    await use(phone, APP).expect(200);
    const here = await open(app, phone);
    const there = await open(second, phone);
    const other = await open(second, web);
    await sleep(500);
    expect([here.closed(), there.closed(), other.closed()]).toEqual([false, false, false]);
    const target = (await sessions(mgr, p.membershipId)).find((s) => s.app);
    await api(mgr).delete(`/members/${p.membershipId}/sessions/${target.id}`).expect(200);
    for (const end = Date.now() + 5_000; !(here.closed() && there.closed()) && Date.now() < end; ) await sleep(50);
    expect([here.closed(), there.closed(), other.closed()]).toEqual([true, true, false]);
    other.destroy();
    expect((await openLive(app, { token: phone }, A.accountId)).status).toBe(401);
  });

  it('telefon erişimi durdurulur: uygulama hemen ve yeniden girişte de kapalıdır, tarayıcı sürer; yeniden açılınca çalışır', async () => {
    const p = await invite('Personel');
    const web = await login(p.email);
    const phone = await login(p.email, APP);
    await use(web, CHROME).expect(200);
    await use(phone, APP, A, '1.8.2').expect(200);
    await api({ token: phone }).post('/notifications/devices').set('User-Agent', APP).send({ token: 'ExponentPushToken[durdurulan1]', platform: 'IOS' }).expect(200);
    const state = async () => (await api(mgr).get(`/members/${p.membershipId}/sessions`).expect(200)).body.appAccess;
    const set = (allowed: unknown, status = 200, by: { token: string } = mgr) => api(by).put(`/members/${p.membershipId}/app-access`).send({ allowed }).expect(status);
    expect(await state()).toEqual({ allowed: true, stoppedAt: null, stoppedByName: null });
    const link = (await api(mgr).post(`/members/${p.membershipId}/phone-link`).send({}).expect(201)).body;
    const live = await open(second, phone, APP);
    const liveWeb = await open(second, web);

    expect((await set(false)).body).toMatchObject({ allowed: false, stoppedByName: 'Şube Müdürü Kişi', stoppedAt: expect.any(String) });
    for (const end = Date.now() + 5_000; !live.closed() && Date.now() < end; ) await sleep(50);
    expect(live.closed()).toBe(true);
    expect(liveWeb.closed()).toBe(false);
    liveWeb.destroy();
    for (const token of [phone, await login(p.email, APP)]) {
      const r = await use(token, APP).expect(403);
      expect(r.body).toMatchObject({ code: 'APP_ACCESS_STOPPED', message: expect.stringContaining('Yöneticinize') });
    }
    // Panelin sürüm başlığı onu uygulama yapmaz.
    await use(web, CHROME, A, '1.8.2').expect(200);
    expect((await db.query('SELECT 1 FROM push_devices WHERE membership_id = $1', [p.membershipId])).rows).toHaveLength(0);
    // Bekleyen telefona bağlama kodu geçersizdir, yenisi üretilmez.
    await request(app.getHttpServer()).post('/auth/phone-link/preview').send({ token: link.token }).expect(404);
    expect((await api(mgr).post(`/members/${p.membershipId}/phone-link`).send({}).expect(409)).body.code).toBe('APP_ACCESS_STOPPED');
    // Yineleme ikinci kayıt ve haber oluşturmaz.
    const first = await state();
    expect((await set(false)).body).toEqual(first);

    expect((await set(true)).body).toEqual({ allowed: true, stoppedAt: null, stoppedByName: null });
    await use(phone, APP).expect(200);
    const log = await db.query("SELECT meta FROM audit_logs WHERE action = 'member.app_access_changed' AND entity_id = $1 ORDER BY created_at", [p.membershipId]);
    expect(log.rows.map((r) => r.meta.allowed)).toEqual([false, true]);
    const told = await db.query("SELECT title FROM notifications WHERE kind = 'MEMBER_APP_ACCESS' AND membership_id = $1 ORDER BY created_at", [p.membershipId]);
    expect(told.rows.map((r) => r.title)).toEqual(['Telefon uygulaması girişiniz durduruldu', 'Telefon uygulaması girişiniz açıldı']);
    await set('hayır', 400);
    await set(false, 403, p);
  });

  it('telefon erişimi yalnız bu hesapta durur; kişi kendisininkini ve hesap sahibininkini durduramaz', async () => {
    const p = await invite('Personel');
    await invite('Personel', B, p);
    const phone = await login(p.email, APP);
    await use(phone, APP, B).expect(200);
    await api(mgr).put(`/members/${p.membershipId}/app-access`).send({ allowed: false }).expect(200);
    await use(phone, APP).expect(403);
    await use(phone, APP, B).expect(200);
    expect((await api(mgr).put(`/members/${mgr.membershipId}/app-access`).send({ allowed: false }).expect(403)).body.code).toBe('MEMBER_SELF');
    const { rows } = await db.query('SELECT m.id FROM memberships m JOIN roles r ON r.id = m.role_id WHERE m.account_id = $1 AND r.is_owner', [A.accountId]);
    expect((await api(mgr).put(`/members/${rows[0].id}/app-access`).send({ allowed: false }).expect(403)).body.code).toBe('MEMBER_OWNER');
  });

  it('başka hesapta da üye olan kişi: yalnız bu hesaptaki kullanım görünür ve kapanır', async () => {
    const p = await invite('Personel');
    const inB = await invite('Personel', B, p);
    const both = await login(p.email);
    const onlyB = await login(p.email, APP);
    await use(both, CHROME).expect(200);
    await use(both, CHROME, B).expect(200);
    await use(onlyB, APP, B).expect(200);
    const list = await sessions(mgr, p.membershipId);
    expect(list).toHaveLength(1);
    expect(JSON.stringify(list)).not.toContain(B.accountId);
    expect((await api(mgr).post(`/members/${p.membershipId}/sessions/close-all`).expect(200)).body).toEqual({ closed: 1 });
    await use(both, CHROME).expect(401);
    await use(onlyB, APP).expect(401);
    // Komşu hesapta hiçbir şey değişmedi; yenilenen jeton da bu hesaba dönemez.
    await use(both, CHROME, B).expect(200);
    await use(onlyB, APP, B).expect(200);
    const renewed = (await as(app, both).post('/auth/session/renew').expect(200)).body.accessToken as string;
    await use(renewed, CHROME).expect(401);
    await use(renewed, CHROME, B).expect(200);
    expect(await notices(inB.membershipId)).toHaveLength(0);
    // Komşu hesapta açık oturum kalması yinelemede haber doğurmaz ve yöneticinin kaydından anlaşılmaz.
    await api(mgr).post(`/members/${p.membershipId}/sessions/close-all`).expect(200);
    expect(await notices(p.membershipId)).toHaveLength(1);
    expect(await audits(p.membershipId)).toHaveLength(1);
    // B'nin kaydı A'dan kapatılamaz.
    const row = (await as(app, B.token, B.accountId).get(`/members/${inB.membershipId}/sessions`).expect(200)).body.items[0];
    await api(mgr).delete(`/members/${p.membershipId}/sessions/${row.id}`).expect(404);
    await api(mgr).get(`/members/${inB.membershipId}/sessions`).expect(404);
  });

  it('kendisine, hesap sahibine, kapsam dışındakine ve daha yetkiliye dokunamaz; yetkisiz hiç giremez', async () => {
    const members = (await api(A).get('/members').expect(200)).body as any[];
    const owner = members.find((m) => m.role.name === 'Hesap Sahibi');
    const staff = await invite('Personel');
    const peer = await invite('Şube Müdürü');
    const wider = await invite('İşletme Yöneticisi');
    const code = async (by: { token: string }, id: string) => {
      const seen = new Set<string>();
      for (const r of [await api(by).get(`/members/${id}/sessions`), await api(by).post(`/members/${id}/sessions/close-all`), await api(by).delete(`/members/${id}/sessions/${randomUUID()}`)]) {
        expect(r.status).toBe(403);
        seen.add(r.body.code);
      }
      return [...seen];
    };
    expect(await code(mgr, mgr.membershipId)).toEqual(['MEMBER_SELF']);
    expect(await code(mgr, owner.id)).toEqual(['MEMBER_OWNER']);
    expect(await code(mgr, wider.membershipId)).toEqual(['MEMBER_WIDER_RIGHTS']);
    expect(await code(staff, peer.membershipId)).toEqual([undefined]);
    // İki şubesi olan kişiyi yalnız bir şubenin müdürü yönetemez.
    const other = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'İkinci' }).expect(201)).body;
    await api(A).patch(`/members/${staff.membershipId}`).send({ units: [{ branchId: A.branchId }, { branchId: other.id }] }).expect(200);
    expect(await code(mgr, staff.membershipId)).toEqual(['MEMBER_NOT_COVERED']);
    await api(A).get(`/members/${staff.membershipId}/sessions`).expect(200);
    // Hiçbiri kapanmadı.
    for (const p of [staff, peer, wider]) await api(p).get('/me/access').expect(200);
    expect(await audits(staff.membershipId)).toEqual([]);
  });
});
