/**
 * 51. aşama: pano dönem seçicisi, durum akışı, canlı şerit, kasa tazeliği,
 * kayıt araması, rehber ilerlemesi ve yenilikler (hesap ve platform tarafı).
 * Her bölümde ikinci hesabın birinci hesabın satırlarını göremediği ve
 * değiştiremediği ayrıca denenir.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import sharp from 'sharp';
import request from 'supertest';

import { totpCode } from '../src/platform/totp';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const platformAdminCli = require('../scripts/platform-admin.js') as {
  run: (url: string, opts: { command: string; email?: string; role: string }, out?: (s: string) => void) => Promise<unknown>;
};

const DAY = 86_400_000;
const TZ = 'Europe/Istanbul';
const istDay = (back: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - back * DAY));
const ist = (day: string, hm: string) => new Date(`${day}T${hm}:00+03:00`).toISOString();

interface Person {
  token: string;
  membershipId: string;
  userId?: string;
}

describe('51. aşama: pano, kabuk, rehberler ve yenilikler', () => {
  let app: INestApplication;
  let owner: Client;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let mgr: Person; // Merkez şube müdürü
  let staff: Person; // Merkez personeli
  let kadikoyStaff: Person;
  let saleNo = 0;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);

  async function invite(roleName: string, units: object[], name: string): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: { name: string }) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('f51'), roleId: role.id, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId, userId: acc.body.user?.id };
  }

  async function pushSales(account: SignedUp, branchId: string, sales: object[], receipt = false) {
    const src = await api(account, account).post('/sales-sources').send({ businessId: account.businessId, name: `Kasa ${++saleNo}`, kind: 'API' }).expect(201);
    const key = await api(account, account).post(`/sales-sources/${src.body.id}/keys`).send({ branchId, name: 'Kasa 1' }).expect(201);
    await request(app.getHttpServer())
      .post('/integrations/sales')
      .set('Authorization', `Bearer ${key.body.key}`)
      .send({ sales: sales.map((s) => ({ externalId: `f51-${++saleNo}`, ...(receipt ? { receiptNo: `RC-${saleNo}` } : {}), ...s })) })
      .expect(200);
    return src.body.id as string;
  }

  beforeAll(async () => {
    app = await createTestApp();
    owner = new Client({ connectionString: testEnv().ownerUrl });
    await owner.connect();
    A = await signup(app, 'Pano Kafe');
    B = await signup(app, 'Başka Lokanta');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    mgr = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Müdür Merkez');
    staff = await invite('Personel', [{ branchId: A.branchId }], 'Ayşe Merkez');
    kadikoyStaff = await invite('Personel', [{ branchId: kadikoyId }], 'Ayşegül Kadıköy');
  });

  afterAll(async () => {
    await owner.end();
    await app.close();
  });

  describe('pano dönemi', () => {
    const today = istDay(0);
    const lastWeek = istDay(7);
    beforeAll(async () => {
      await pushSales(A, A.branchId, [
        { soldAt: ist(today, '00:05'), total: 100 },
        { soldAt: ist(lastWeek, '00:05'), total: 40 },
        { soldAt: ist(istDay(1), '12:00'), total: 70 },
        { soldAt: ist(istDay(1), '12:30'), total: 10, type: 'RETURN' },
      ]);
      await pushSales(A, kadikoyId, [{ soldAt: ist(istDay(1), '13:00'), total: 30 }]);
      await pushSales(B, B.branchId, [{ soldAt: ist(istDay(1), '13:00'), total: 5000 }]);
    });

    it('dün: şube şube net ciro, önceki gün ve gün serisi; başka hesabın satışı karışmaz', async () => {
      const res = await api(A).get('/overview/period?preset=yesterday').expect(200);
      expect(res.body.period).toMatchObject({ preset: 'yesterday', from: istDay(1), to: istDay(1), days: 1 });
      expect(res.body.sales.total.net).toBe(9_000);
      const merkez = res.body.sales.branches.find((b: { id: string }) => b.id === A.branchId);
      expect(merkez).toMatchObject({ net: 6_000, receipts: 1 });
      expect(res.body.sales.daily).toEqual([expect.objectContaining({ day: istDay(1), net: 9_000, previousDay: istDay(2) })]);
      expect(res.body.labor).not.toBeNull();
      expect(res.body.trend.weeks).toHaveLength(9);
      expect(typeof res.body.trend.sentence).toBe('string');
    });

    it('bugün aynı saate kadar geçen günle; özel aralık sınırı ve hatalı tarih 400', async () => {
      const res = await api(A).get('/overview/period?preset=today').expect(200);
      expect(res.body.sameTimeCompared).toBe(true);
      expect(res.body.sales.total.net).toBe(10_000);
      await api(A).get(`/overview/period?preset=custom&from=${istDay(120)}&to=${istDay(0)}`).expect(400);
      await api(A).get(`/overview/period?preset=custom&from=${istDay(1)}`).expect(400);
      await api(A).get('/overview/period?preset=yarin').expect(400);
      const c = await api(A).get(`/overview/period?preset=custom&from=${istDay(7)}&to=${istDay(1)}`).expect(200);
      expect(c.body.period.days).toBe(7);
      expect(c.body.sales.daily).toHaveLength(7);
    });

    it('şube müdürü yalnız kendi şubesini görür, maliyet görmez; personel 403', async () => {
      const res = await api(mgr).get('/overview/period?preset=yesterday').expect(200);
      expect(res.body.sales.branches.map((b: { id: string }) => b.id)).toEqual([A.branchId]);
      expect(res.body.labor).toBeNull();
      await api(staff).get('/overview/period').expect(403);
      // Başka hesabın şubesini süzgeç olarak vermek: bulunamadı.
      await api(A).get(`/overview/period?branchId=${B.branchId}`).expect(404);
    });

    it('canlı şerit ve kasa tazeliği', async () => {
      const p = await api(A).get('/overview/pulse').expect(200);
      expect(p.body.todayNet).toBe(10_000);
      expect(p.body.inside).toBe(0);
      const s = await api(staff).get('/overview/pulse').expect(200);
      expect(s.body).toMatchObject({ inside: null, todayNet: null });
      const f = await api(A).get('/overview/freshness').expect(200);
      expect(f.body.sources.length).toBeGreaterThanOrEqual(2);
      expect(f.body.sources.every((x: { state: string }) => ['FRESH', 'LATE', 'STALE', 'NEVER', 'ERROR'].includes(x.state))).toBe(true);
      await api(staff).get('/overview/freshness').expect(403);
    });

    it('veri göndermeyen kasa "dikkat isteyenler"e düşer', async () => {
      const src = await pushSales(A, A.branchId, [{ soldAt: ist(istDay(3), '10:00'), total: 1 }]);
      await owner.query(`UPDATE sales_sources SET stale_after_minutes = 30, last_data_at = now() - interval '5 hours' WHERE id = $1`, [src]);
      const res = await api(A).get('/overview/today').expect(200);
      const item = res.body.attention.items.find((i: { kind: string; id: string }) => i.kind === 'POS_STALE' && i.id === `pos-stale:${src}`);
      expect(item).toMatchObject({ severity: 'warning', link: '/panel/satis-kaynaklari', data: expect.objectContaining({ state: 'STALE' }) });
      // Şube müdürü işletme düzeyindeki kaynağı görmez (işletmenin tamamını görmüyor).
      const m = await api(mgr).get('/overview/today').expect(200);
      expect(m.body.attention.items.some((i: { id: string }) => i.id === `pos-stale:${src}`)).toBe(false);
      // Başka hesabın akışında görünmez.
      const other = await api(B, B).get('/overview/today').expect(200);
      expect(other.body.attention.items.some((i: { id: string }) => i.id === `pos-stale:${src}`)).toBe(false);
    });
  });

  describe('durum akışı', () => {
    beforeAll(async () => {
      const ins = (action: string, meta: object, at: string) =>
        owner.query(`INSERT INTO audit_logs (id, account_id, actor_user_id, action, meta, created_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5)`, [
          A.accountId,
          A.userId,
          action,
          JSON.stringify(meta),
          at,
        ]);
      await ins('kiosk.created', { branchId: A.branchId, name: 'Merkez kiosk' }, new Date(Date.now() - 60_000).toISOString());
      await ins('kiosk.created', { branchId: kadikoyId, name: 'Kadıköy kiosk' }, new Date(Date.now() - 50_000).toISOString());
      await ins('kiosk.revoked', { name: 'Şubesiz kayıt' }, new Date(Date.now() - 40_000).toISOString());
      await ins('billing.subscription_started', {}, new Date(Date.now() - 30_000).toISOString());
      await owner.query(`INSERT INTO audit_logs (id, account_id, actor_user_id, action, meta) VALUES (gen_random_uuid(), $1, $2, 'kiosk.created', '{"name":"B kiosk"}')`, [B.accountId, B.userId]);
    });

    it('sahip her şeyi görür; konu ve şube adı gelir; başka hesabın kaydı gelmez', async () => {
      const res = await api(A).get('/overview/activity?limit=100').expect(200);
      const subjects = res.body.items.map((i: { subject: string }) => i.subject);
      expect(subjects).toEqual(expect.arrayContaining(['Merkez kiosk', 'Kadıköy kiosk', 'Şubesiz kayıt']));
      expect(subjects).not.toContain('B kiosk');
      const merkez = res.body.items.find((i: { subject: string }) => i.subject === 'Merkez kiosk');
      expect(merkez).toMatchObject({ category: 'attendance', branchName: 'Merkez', actorName: 'Hesap Sahibi', label: expect.any(String) });
      expect(res.body.items.some((i: { action: string }) => i.action === 'billing.subscription_started')).toBe(true);
    });

    it('şube müdürü yalnız kendi şubesinin kaydını görür; şubesiz ve abonelik kaydı gizli', async () => {
      const res = await api(mgr).get('/overview/activity?limit=100').expect(200);
      const subjects = res.body.items.map((i: { subject: string }) => i.subject);
      expect(subjects).toContain('Merkez kiosk');
      expect(subjects).not.toContain('Kadıköy kiosk');
      expect(subjects).not.toContain('Şubesiz kayıt');
      expect(res.body.items.some((i: { action: string }) => i.action.startsWith('billing.'))).toBe(false);
      expect(res.body.categories.map((c: { key: string }) => c.key)).not.toContain('billing');
      await api(mgr).get('/overview/activity?category=billing').expect(400);
      const filtered = await api(mgr).get(`/overview/activity?category=attendance&branchId=${A.branchId}`).expect(200);
      expect(filtered.body.items.every((i: { category: string }) => i.category === 'attendance')).toBe(true);
    });

    it('personel yalnız kendi işlemlerini görür', async () => {
      const res = await api(staff).get('/overview/activity').expect(200);
      expect(res.body.items.every((i: { mine: boolean }) => i.mine)).toBe(true);
    });
  });

  describe('kayıt araması', () => {
    beforeAll(async () => {
      await pushSales(A, kadikoyId, [{ soldAt: ist(istDay(1), '15:00'), total: 12 }], true);
      await pushSales(B, B.branchId, [{ soldAt: ist(istDay(1), '15:00'), total: 12 }], true);
    });

    it('en az iki karakter; kişi, şube ve fiş bulur; başka hesabın kaydı gelmez', async () => {
      expect((await api(A).get('/search?q=a').expect(200)).body.groups).toEqual([]);
      const res = await api(A).get('/search?q=ayşe').expect(200);
      const people = res.body.groups.find((g: { type: string }) => g.type === 'person');
      expect(people.items.map((i: { title: string }) => i.title)).toEqual(['Ayşe Merkez', 'Ayşegül Kadıköy']);
      expect(people.items[0].link).toBe(`/panel/kisiler/${staff.membershipId}`);
      const br = await api(A).get('/search?q=kadık').expect(200);
      expect(br.body.groups.find((g: { type: string }) => g.type === 'branch').items[0].title).toBe('Kadıköy');
      const rc = await api(A).get('/search?q=RC-').expect(200);
      const receipts = rc.body.groups.find((g: { type: string }) => g.type === 'receipt');
      expect(receipts.items).toHaveLength(1);
      expect(receipts.items[0].link).toMatch(/^\/panel\/fisler\?bas=/);
      const other = await api(B, B).get('/search?q=ayşe').expect(200);
      expect(other.body.groups.find((g: { type: string }) => g.type === 'person')).toBeUndefined();
    });

    it('kapsam: şube müdürü başka şubenin kişisini ve fişini bulamaz; personel kişi aramaz', async () => {
      const res = await api(mgr).get('/search?q=ayşe').expect(200);
      const people = res.body.groups.find((g: { type: string }) => g.type === 'person');
      expect(people.items.map((i: { title: string }) => i.title)).toEqual(['Ayşe Merkez']);
      const rc = await api(mgr).get('/search?q=RC-').expect(200);
      expect(rc.body.groups.find((g: { type: string }) => g.type === 'receipt')).toBeUndefined();
      const s = await api(staff).get('/search?q=ayşe').expect(200);
      expect(s.body.groups.find((g: { type: string }) => g.type === 'person')).toBeUndefined();
    });

    it('görev izinlerinden biri hesap çapındaysa bütün şubelerin görevleri bulunur', async () => {
      await api(A).post('/tasks').send({ branchId: kadikoyId, title: 'Tabelayı onar' }).expect(201);
      const found = async (view: string, manage: string) => {
        const permissions = [{ permission: 'TASK_VIEW', scope: view }, { permission: 'TASK_MANAGE', scope: manage }];
        await api(A).post('/roles').send({ name: `Görevci ${view} ${manage}`, permissions }).expect(201);
        const who = await invite(`Görevci ${view} ${manage}`, [{ branchId: A.branchId }], `Görevci ${view} ${manage}`);
        const res = await api(who).get(`/search?q=${encodeURIComponent('tabelayı')}`).expect(200);
        return (res.body.groups.find((g: { type: string }) => g.type === 'task')?.items ?? []).map((i: { title: string }) => i.title);
      };
      expect(await found('ACCOUNT', 'BRANCH')).toEqual(['Tabelayı onar']);
      expect(await found('BRANCH', 'ACCOUNT')).toEqual(['Tabelayı onar']);
      expect(await found('BRANCH', 'BRANCH')).toEqual([]);
    });
  });

  describe('rehber ilerlemesi', () => {
    it('kişiye özel: kaydet, sonra hatırlat, bir daha gösterme, sıfırla', async () => {
      await api(staff).put('/guides/progress/vardiya-plani').send({ status: 'STARTED', step: 2 }).expect(200);
      const snoozed = await api(staff).put('/guides/progress/izinler').send({ status: 'SNOOZED', remindDays: 3 }).expect(200);
      const izin = snoozed.body.items.find((i: { guideKey: string }) => i.guideKey === 'izinler');
      expect(new Date(izin.remindAt).getTime()).toBeGreaterThan(Date.now() + 2 * DAY);
      await api(staff).put('/guides/progress/genel-bakis').send({ status: 'DONE' }).expect(200);
      const list = await api(staff).get('/guides/progress').expect(200);
      expect(list.body.items).toHaveLength(3);
      expect(list.body.done).toBe(1);
      expect(list.body.items.find((i: { guideKey: string }) => i.guideKey === 'izinler').suggest).toBe(false);
      // Başka kişi aynı hesapta bu satırları görmez.
      expect((await api(mgr).get('/guides/progress').expect(200)).body.items).toEqual([]);
      // Bütün önerileri kapat: yalnız DISMISSED kabul edilir.
      await api(staff).put('/guides/progress/*').send({ status: 'DONE' }).expect(400);
      await api(staff).put('/guides/progress/*').send({ status: 'DISMISSED' }).expect(200);
      expect((await api(staff).get('/guides/progress').expect(200)).body.suggestionsOff).toBe(true);
      await api(staff).put('/guides/progress/Kötü Anahtar').send({ status: 'DONE' }).expect(400);
      await api(staff).put('/guides/progress/x').send({ status: 'YOK' }).expect(400);
      const reset = await api(staff).delete('/guides/progress').expect(200);
      expect(reset.body.removed).toBe(4);
    });

    it('rehberin ön koşulu: hesapta henüz olmayan kayıt türleri döner; eklenince düşer, öbür hesap etkilenmez', async () => {
      const missing = async (who: Parameters<typeof api>[0], account = A) => (await api(who, account).get('/guides/progress').expect(200)).body.missing;
      const before = await missing(A);
      expect(before).toEqual(expect.arrayContaining(['PRODUCT', 'TABLE']));
      await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Rehber çay', price: 1000, taxRateBp: 1000 }).expect(201);
      expect(await missing(A)).not.toContain('PRODUCT');
      expect(await missing(A)).toContain('TABLE');
      // Kaydet yanıtı da aynı alanı taşır; öbür hesap etkilenmez.
      expect((await api(A).put('/guides/progress/kabuk').send({ status: 'STARTED' }).expect(200)).body.missing).not.toContain('PRODUCT');
      expect(await missing(B, B)).toContain('PRODUCT');
      await api(A).delete('/guides/progress/kabuk').expect(200);
    });

    it('ikinci hesap birinci hesabın rehber satırlarını göremez ve silemez (RLS)', async () => {
      await api(A).put('/guides/progress/genel-bakis').send({ status: 'DONE' }).expect(200);
      await api(B, B).put('/guides/progress/genel-bakis').send({ status: 'STARTED' }).expect(200);
      await api(B, B).delete('/guides/progress/genel-bakis').expect(200);
      // B'de artık satır yok: aynı anahtarla tekrar silmek 404 döner, A'nın satırına dokunmaz.
      await api(B, B).delete('/guides/progress/genel-bakis').expect(404);
      const mine = await api(A).get('/guides/progress').expect(200);
      expect(mine.body.items).toEqual([expect.objectContaining({ guideKey: 'genel-bakis', status: 'DONE' })]);
      // Uygulama rolüyle B bağlamında A'nın satırı okunamaz.
      const appDb = new Client({ connectionString: testEnv().appUrl });
      await appDb.connect();
      try {
        await appDb.query('BEGIN');
        await appDb.query(`SELECT set_config('app.account_id', $1, true), set_config('app.user_id', $2, true)`, [B.accountId, B.userId]);
        const r = await appDb.query('SELECT count(*)::int AS n FROM guide_progress WHERE account_id = $1', [A.accountId]);
        expect(r.rows[0].n).toBe(0);
        const u = await appDb.query(`UPDATE guide_progress SET status = 'SKIPPED' WHERE account_id = $1`, [A.accountId]);
        expect(u.rowCount).toBe(0);
        await appDb.query('ROLLBACK');
      } finally {
        await appDb.end();
      }
    });
  });

  describe('yenilikler', () => {
    let admin: SignedUp;
    let support: SignedUp;
    let adminSession: string;
    let supportSession: string;

    const pf = (who: SignedUp, session?: string) => {
      const server = app.getHttpServer();
      const wrap = (r: request.Test) => {
        r.set('Authorization', `Bearer ${who.token}`);
        if (session) r.set('X-Platform-Session', session);
        return r;
      };
      return {
        get: (url: string) => wrap(request(server).get(url)),
        post: (url: string) => wrap(request(server).post(url)),
        put: (url: string) => wrap(request(server).put(url)),
        patch: (url: string) => wrap(request(server).patch(url)),
        delete: (url: string) => wrap(request(server).delete(url)),
      };
    };
    async function enroll(who: SignedUp) {
      const setup = await pf(who).post('/platform/2fa/setup').send({ password: 'parola-12345' }).expect(200);
      const res = await pf(who).post('/platform/2fa/confirm').send({ code: totpCode(setup.body.secret, new Date()) }).expect(200);
      return res.body.platformSession as string;
    }

    beforeAll(async () => {
      admin = await signup(app, 'Yenilik Ofisi');
      support = await signup(app, 'Yenilik Destek');
      await platformAdminCli.run(testEnv().ownerUrl, { command: 'ekle', email: admin.email, role: 'yonetici' }, () => undefined);
      await platformAdminCli.run(testEnv().ownerUrl, { command: 'ekle', email: support.email, role: 'destek' }, () => undefined);
      adminSession = await enroll(admin);
      supportSession = await enroll(support);
    });

    it('ilk içerik yayında; liste, okunmamış sayısı, ayrıntı ve okundu işareti kişiye özel', async () => {
      const list = await api(A).get('/release-notes').expect(200);
      expect(list.body.items.length).toBeGreaterThanOrEqual(8);
      expect(list.body.items.every((i: { read: boolean }) => !i.read)).toBe(true);
      // Stok modülü kapalı: stok notu "ilgili" sayılmaz ve sona düşer.
      const stock = list.body.items.find((i: { slug: string }) => i.slug === 'stok-recete-ve-sayim');
      expect(stock.relevant).toBe(false);
      expect(list.body.items[0].relevant).toBe(true);
      const count = await api(A).get('/release-notes/unread-count').expect(200);
      expect(count.body.unread).toBe(list.body.totals.unread);

      const d = await api(A).get('/release-notes/durum-akisi').expect(200);
      expect(d.body).toMatchObject({ title: expect.any(String), body: expect.any(String), tryPath: '/panel/akis' });
      await api(A).get('/release-notes/olmayan-yenilik').expect(404);
      const after = await api(A).post(`/release-notes/${d.body.id}/read`).expect(200);
      expect(after.body.unread).toBe(count.body.unread - 1);
      // Aynı hesaptaki başka kişinin ve başka hesabın sayısı değişmez.
      expect((await api(mgr).get('/release-notes/unread-count').expect(200)).body.unread).toBe(count.body.unread);
      expect((await api(B, B).get('/release-notes/unread-count').expect(200)).body.unread).toBe(count.body.unread);
      // Filtreler.
      const apiOnly = await api(A).get('/release-notes?scope=API').expect(200);
      expect(apiOnly.body.items.every((i: { scope: string }) => i.scope === 'API')).toBe(true);
      const unread = await api(A).get('/release-notes?unread=true').expect(200);
      expect(unread.body.items.some((i: { id: string }) => i.id === d.body.id)).toBe(false);
      await api(A).get('/release-notes?kind=YOK').expect(400);
      const all = await api(A).post('/release-notes/read-all').expect(200);
      expect(all.body.unread).toBe(0);
    });

    it('platform: taslak ve yayın yalnız şirket sahibine açık; taslak hesaplara görünmez', async () => {
      await pf(A).get('/platform/release-notes').expect(403);
      await pf(support, supportSession).post('/platform/release-notes').send({}).expect(403);
      const draft = await pf(admin, adminSession)
        .post('/platform/release-notes')
        .send({ title: 'Deneme özelliği', summary: 'Kısa özet', body: 'Uzun metin', kind: 'NEW', relatedPath: '/panel/vardiya' })
        .expect(201);
      expect(draft.body).toMatchObject({ slug: 'deneme-ozelligi', state: 'DRAFT' });
      await pf(support, supportSession).post(`/platform/release-notes/${draft.body.id}/publish`).send({}).expect(403);
      await api(A).get('/release-notes/deneme-ozelligi').expect(404);
      await pf(admin, adminSession).post('/platform/release-notes').send({ title: 'Kötü', summary: 'abc', body: 'abc', kind: 'NEW', relatedPath: 'https://dis.site' }).expect(400);

      const pub = await pf(admin, adminSession).post(`/platform/release-notes/${draft.body.id}/publish`).send({}).expect(200);
      expect(pub.body.state).toBe('PUBLISHED');
      const seen = await api(A).get('/release-notes/deneme-ozelligi').expect(200);
      expect(seen.body.tryPath).toBe('/panel/vardiya');
      // Personel vardiya planını göremez: "dene" bağlantısı verilmez (izin istenmiş).
      await pf(admin, adminSession)
        .put(`/platform/release-notes/${draft.body.id}`)
        .send({ title: 'Deneme özelliği', summary: 'Kısa özet', body: 'Uzun metin', kind: 'NEW', relatedPath: '/panel/vardiya', permission: 'SHIFT_MANAGE' })
        .expect(200);
      expect((await api(staff).get('/release-notes/deneme-ozelligi').expect(200)).body.tryPath).toBeNull();
      // Yayımlanmış not silinmez, arşivlenir; arşivdeki görünmez, geri alınır.
      await pf(admin, adminSession).delete(`/platform/release-notes/${draft.body.id}`).expect(409);
      await pf(admin, adminSession).patch(`/platform/release-notes/${draft.body.id}/archive`).expect(200);
      await api(A).get('/release-notes/deneme-ozelligi').expect(404);
      await pf(admin, adminSession).patch(`/platform/release-notes/${draft.body.id}/restore`).expect(200);
      await api(A).get('/release-notes/deneme-ozelligi').expect(200);
      const audit = await owner.query(`SELECT action FROM platform_audit_logs WHERE target_id = $1 ORDER BY created_at`, [draft.body.id]);
      expect(audit.rows.map((r) => r.action)).toEqual(
        expect.arrayContaining(['release_note.created', 'release_note.published', 'release_note.updated', 'release_note.archived', 'release_note.restored']),
      );
    });

    it('kapak görseli: yalnız yönetim yükler, yayında herkese açılır, taslakta kapalı kalır', async () => {
      const png = await sharp({ create: { width: 2400, height: 1200, channels: 3, background: 'teal' } }).png().toBuffer();
      const note = (await pf(admin, adminSession).post('/platform/release-notes').send({ title: 'Kapaklı not', summary: 'Kısa özet', body: 'Metin', kind: 'NEW' }).expect(201)).body;
      expect(note.coverUrl).toBeNull();
      const path = `/platform/release-notes/${note.id}/cover`;
      await pf(support, supportSession).post(path).attach('file', png, 'k.png').expect(403);
      await pf(admin, adminSession).post(path).attach('file', Buffer.from('görsel değil'), 'k.png').expect(400);
      const { coverUrl } = (await pf(admin, adminSession).post(path).attach('file', png, 'k.png').expect(200)).body;
      const file = coverUrl.replace(/^\/api/, '');
      const open = () => request(app.getHttpServer()).get(file);
      await open().expect(404);
      await pf(admin, adminSession).post(`/platform/release-notes/${note.id}/publish`).send({}).expect(200);
      const img = await open().expect(200);
      expect(img.headers['content-type']).toBe('image/webp');
      expect((await sharp(img.body).metadata()).width).toBe(1920);
      expect((await api(A).get(`/release-notes/${note.slug}`).expect(200)).body.coverUrl).toBe(coverUrl);
      expect((await api(A).get('/release-notes').expect(200)).body.items.find((i: { id: string }) => i.id === note.id).coverUrl).toBe(coverUrl);
      // Metni düzenlemek kapağı silmez; yeni kapak yeni adres alır, eskisi kapanır.
      expect((await pf(admin, adminSession).put(`/platform/release-notes/${note.id}`).send({ title: 'Kapaklı not', summary: 'Yeni özet', body: 'Metin', kind: 'NEW' }).expect(200)).body.coverUrl).toBe(coverUrl);
      const next = (await pf(admin, adminSession).post(path).attach('file', png, 'k.png').expect(200)).body.coverUrl;
      expect(next).not.toBe(coverUrl);
      await open().expect(404);
      await pf(admin, adminSession).delete(path).expect(200);
      expect((await api(A).get(`/release-notes/${note.slug}`).expect(200)).body.coverUrl).toBeNull();
      await request(app.getHttpServer()).get(next.replace(/^\/api/, '')).expect(404);
    });

    it('kırıcı API değişikliği: yürürlük tarihi zorunlu; bildirim yalnızca API anahtarı olan hesabın sahiplerine, bir kez', async () => {
      const base = { title: 'Satış uçunda alan değişiyor', summary: 'Tutar alanı kuruş olacak', body: 'Ayrıntılar', kind: 'IMPROVEMENT', scope: 'API', breaking: true };
      await pf(admin, adminSession).post('/platform/release-notes').send(base).expect(400);
      // A'nın geçerli bir anahtarı var; B'nin yalnızca iptal edilmiş anahtarı var.
      await owner.query(
        `INSERT INTO api_keys (id, account_id, name, prefix, key_hash, updated_at) VALUES (gen_random_uuid(), $1, 'Muhasebe', 'ik_a', 'hash-a-51', now())`,
        [A.accountId],
      );
      await owner.query(
        `INSERT INTO api_keys (id, account_id, name, prefix, key_hash, revoked_at, updated_at) VALUES (gen_random_uuid(), $1, 'Eski', 'ik_b', 'hash-b-51', now(), now())`,
        [B.accountId],
      );
      const effective = istDay(-30);
      const note = await pf(admin, adminSession).post('/platform/release-notes').send({ ...base, effectiveAt: effective }).expect(201);
      const pub = await pf(admin, adminSession).post(`/platform/release-notes/${note.body.id}/publish`).send({}).expect(200);
      expect(pub.body.notifiedAccounts).toBeGreaterThanOrEqual(1);
      const toB = await owner.query(`SELECT count(*)::int AS n FROM notifications WHERE account_id = $1 AND entity_id = $2`, [B.accountId, note.body.id]);
      expect(toB.rows[0].n).toBe(0);
      const ownerNotes = await owner.query(`SELECT membership_id, kind FROM notifications WHERE account_id = $1 AND entity_id = $2`, [A.accountId, note.body.id]);
      expect(ownerNotes.rows).toHaveLength(1);
      expect(ownerNotes.rows[0].kind).toBe('ACCOUNT_API_CHANGE');
      const ownerMembership = await owner.query(`SELECT m.id FROM memberships m JOIN roles r ON r.id = m.role_id WHERE m.account_id = $1 AND r.is_owner`, [A.accountId]);
      expect(ownerMembership.rows[0].id).toBe(ownerNotes.rows[0].membership_id);
      // Bildirim gittikten sonra taslağa alınamaz ve yürürlük öne çekilemez.
      await pf(admin, adminSession).post(`/platform/release-notes/${note.body.id}/unpublish`).expect(409);
      await pf(admin, adminSession).put(`/platform/release-notes/${note.body.id}`).send({ ...base, effectiveAt: istDay(-1) }).expect(409);
      // İkinci yayın yeni bildirim üretmez.
      await pf(admin, adminSession).post(`/platform/release-notes/${note.body.id}/publish`).send({}).expect(200);
      const again = await owner.query(`SELECT count(*)::int AS n FROM notifications WHERE account_id = $1 AND entity_id = $2`, [A.accountId, note.body.id]);
      expect(again.rows[0].n).toBe(1);
    });

    it('ileri tarihli yayın: not o ana kadar görünmez, bildirim de gönderilmez', async () => {
      const note = await pf(admin, adminSession)
        .post('/platform/release-notes')
        .send({ title: 'Haftaya gelecek özellik', summary: 'Kısa özet', body: 'Ayrıntılar', kind: 'NEW', notify: true })
        .expect(201);
      const later = new Date(Date.now() + 3 * 86_400_000).toISOString();
      const scheduled = await pf(admin, adminSession).post(`/platform/release-notes/${note.body.id}/publish`).send({ at: later }).expect(200);
      expect(scheduled.body.notifiedAccounts).toBe(0);
      await api(A).get(`/release-notes/${note.body.slug}`).expect(404);
      const none = await owner.query(`SELECT count(*)::int AS n FROM notifications WHERE entity_id = $1`, [note.body.id]);
      expect(none.rows[0].n).toBe(0);
      // Hemen yayımlanınca bildirim bir kez gider.
      const now = await pf(admin, adminSession).post(`/platform/release-notes/${note.body.id}/publish`).send({}).expect(200);
      expect(now.body.notifiedAccounts).toBeGreaterThanOrEqual(1);
      await api(A).get(`/release-notes/${note.body.slug}`).expect(200);
    });

    it('duyuru bandı: bütün müşterilere süresi bitene kadar görünür, kişi kapatınca yalnız onda kalkar', async () => {
      const pa = pf(admin, adminSession);
      const base = { title: 'Bu gece bakım var', summary: '03.00 ile 03.10 arasında açılmayabilir.', body: 'Ayrıntılar', kind: 'NEW' };
      const until = new Date(Date.now() + 86_400_000).toISOString();
      const bands = async (who: SignedUp, acc?: SignedUp) => (await api(who, acc).get('/release-notes/unread-count').expect(200)).body.banners as any[];
      await pa.post('/platform/release-notes').send({ ...base, banner: 'WARNING' }).expect(400);
      await pa.post('/platform/release-notes').send({ ...base, banner: 'KIRMIZI', bannerUntil: until }).expect(400);
      const n = (await pa.post('/platform/release-notes').send({ ...base, banner: 'WARNING', bannerUntil: until }).expect(201)).body;
      expect(n).toMatchObject({ banner: 'WARNING', bannerUntil: until });
      expect(await bands(A)).toEqual([]);
      await pa.post(`/platform/release-notes/${n.id}/publish`).send({}).expect(200);
      const row = { id: n.id, slug: n.slug, title: base.title, summary: base.summary, tone: 'WARNING' };
      expect(await bands(A)).toEqual([row]);
      expect(await bands(B, B)).toEqual([row]);
      expect((await api(A).post(`/release-notes/${n.id}/read`).expect(200)).body.banners).toEqual([]);
      expect(await bands(B, B)).toEqual([row]);
      await pa.put(`/platform/release-notes/${n.id}`).send({ ...base, banner: 'WARNING', bannerUntil: new Date(Date.now() - 60_000).toISOString() }).expect(200);
      expect(await bands(B, B)).toEqual([]);
      const off = await pa.put(`/platform/release-notes/${n.id}`).send({ ...base, banner: null, bannerUntil: until }).expect(200);
      expect(off.body).toMatchObject({ banner: null, bannerUntil: null });
    });

    it('ana sayfa duyurusu: metniyle birlikte süresi bitene kadar durur; okundu sayılınca kalkmaz, kapalı modülünki gelmez', async () => {
      const pa = pf(admin, adminSession);
      const base = { title: 'Yılbaşında destek saatleri', summary: 'Destek 1 Ocak öğleden sonra açılır.', body: 'Merhaba.\n\n- Telefon 13.00\n- Yazışma 10.00', kind: 'NEW' };
      const until = new Date(Date.now() + 86_400_000).toISOString();
      const home = async (who: SignedUp, acc?: SignedUp) => (await api(who, acc).get('/release-notes/home').expect(200)).body.items as any[];
      await pa.post('/platform/release-notes').send({ ...base, homeUntil: 'yarın' }).expect(400);
      const n = (await pa.post('/platform/release-notes').send({ ...base, homeUntil: until }).expect(201)).body;
      expect(n).toMatchObject({ homeUntil: until, banner: null });
      expect(await home(A)).toEqual([]);
      await pa.post(`/platform/release-notes/${n.id}/publish`).send({}).expect(200);
      expect(await home(A)).toEqual([expect.objectContaining({ id: n.id, slug: n.slug, title: base.title, summary: base.summary, body: base.body, tryPath: null })]);
      await api(A).post(`/release-notes/${n.id}/read`).expect(200);
      expect(await home(A)).toHaveLength(1);
      expect(await home(B, B)).toHaveLength(1);
      // Ana sayfa işareti bant açmaz.
      expect((await api(B, B).get('/release-notes/unread-count').expect(200)).body.banners).toEqual([]);
      await pa.put(`/platform/release-notes/${n.id}`).send({ ...base, homeUntil: until, moduleKey: 'STOCK' }).expect(200);
      const stockOn = (await api(A).get(`/release-notes/${n.slug}`).expect(200)).body.relevant;
      expect(await home(A)).toHaveLength(stockOn ? 1 : 0);
      await pa.put(`/platform/release-notes/${n.id}`).send({ ...base, homeUntil: new Date(Date.now() - 60_000).toISOString() }).expect(200);
      expect(await home(B, B)).toEqual([]);
      expect((await pa.put(`/platform/release-notes/${n.id}`).send(base).expect(200)).body.homeUntil).toBeNull();
    });

    it('uygulama rolü yeniliği değiştiremez; taslak doğrudan okunamaz (RLS)', async () => {
      const appDb = new Client({ connectionString: testEnv().appUrl });
      await appDb.connect();
      try {
        await appDb.query('BEGIN');
        await appDb.query(`SELECT set_config('app.account_id', $1, true), set_config('app.user_id', $2, true)`, [A.accountId, A.userId]);
        const u = await appDb.query(`UPDATE release_notes SET title = 'x'`);
        expect(u.rowCount).toBe(0);
        const drafts = await appDb.query(`SELECT count(*)::int AS n FROM release_notes WHERE published_at IS NULL`);
        expect(drafts.rows[0].n).toBe(0);
        await expect(appDb.query(`SELECT * FROM release_note_account_ids()`)).resolves.toMatchObject({ rowCount: 0 });
        await appDb.query('ROLLBACK');
      } finally {
        await appDb.end();
      }
    });
  });

  it('hesap verisi dışa aktarımı rehber ve okundu satırlarını içerir', async () => {
    const res = await api(A).get('/account/export').expect(200);
    expect(res.body.guideProgress.length).toBeGreaterThanOrEqual(1);
    expect(Array.isArray(res.body.releaseNoteReads)).toBe(true);
  });
});
