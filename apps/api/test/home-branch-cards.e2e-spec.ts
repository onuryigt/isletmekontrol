/**
 * Anasayfa şube kartları: şube başına kasa tazeliği (`/overview/freshness`)
 * ve son biten haftanın yükselen/düşen şubeleri (`/overview/period`).
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const TZ = 'Europe/Istanbul';
const DAY = 86_400_000;
const istDay = (back: number) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - back * DAY));
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const ist = (day: string, hm: string) => new Date(`${day}T${hm}:00+03:00`).toISOString();
/** Son biten haftanın ve bir öncekinin pazartesisi. */
const thisMonday = addDays(istDay(0), -((new Date(`${istDay(0)}T00:00:00Z`).getUTCDay() + 6) % 7));
const last = addDays(thisMonday, -7);
const previous = addDays(thisMonday, -14);
const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000);

describe('anasayfa: şube kartları', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let moda: string;
  let bos: string;
  let manager: { token: string };
  let seq = 0;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const accept = async (roleId: string, units: object[], name: string) => {
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('kart'), roleId, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken as string };
  };
  const withPermissions = async (name: string, permissions: { permission: string; scope: string }[]) => {
    const role = (await api(A).post('/roles').send({ name, permissions }).expect(201)).body;
    return accept(role.id, permissions.some((p) => p.scope === 'BRANCH') ? [{ branchId: A.branchId }] : [{ businessId: A.businessId }], name);
  };
  const newSource = async (name: string) => (await api(A).post('/sales-sources').send({ businessId: A.businessId, name, kind: 'API' }).expect(201)).body.id as string;
  const push = async (sourceId: string, branchId: string, sales: object[]) => {
    const key = (await api(A).post(`/sales-sources/${sourceId}/keys`).send({ branchId, name: 'Kasa 1' }).expect(201)).body.key;
    await request(app.getHttpServer())
      .post('/integrations/sales')
      .set('Authorization', `Bearer ${key}`)
      .send({ sales: sales.map((s) => ({ externalId: `kart-${++seq}`, ...s })) })
      .expect(200);
  };
  const freshness = async (p: { token: string } = A, query: object = {}) => (await api(p).get('/overview/freshness').query(query).expect(200)).body;
  const rowOf = (body: any, branchId: string) => body.branches.find((b: any) => b.branchId === branchId);

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Kart Kafe');
    B = await signup(app, 'Komşu Lokanta');
    const newBranch = async (name: string) => (await api(A).post('/branches').send({ businessId: A.businessId, name }).expect(201)).body.id as string;
    kadikoyId = await newBranch('Kadıköy');
    moda = await newBranch('Moda');
    bos = await newBranch('Şişli');
    const managerRole = (await api(A).get('/roles').expect(200)).body.find((r: any) => r.name === 'Şube Müdürü').id;
    manager = await accept(managerRole, [{ branchId: A.branchId }], 'Müdür Merkez');
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  describe('kasa tazeliği', () => {
    let wide: string;
    let bound: string;

    beforeAll(async () => {
      wide = await newSource('Gizli Ortak Kasa');
      // Geçen haftanın satışı da var: hafta karşılaştırması bu bölümün satışlarından etkilenmemeli.
      await push(wide, A.branchId, [{ soldAt: minutesAgo(200).toISOString(), total: 100 }, { soldAt: ist(last, '12:00'), total: 100 }]);
      await push(wide, kadikoyId, [{ soldAt: minutesAgo(5).toISOString(), total: 100 }]);
      await db.query(`UPDATE sales_sources SET stale_after_minutes = 60, last_sync_ok_at = now() WHERE id = $1`, [wide]);
      bound = await newSource('Moda kasası');
      await db.query(`UPDATE sales_sources SET branch_id = $3, last_data_at = $2, stale_after_minutes = 30 WHERE id = $1`, [bound, minutesAgo(45).toISOString(), moda]);
    });

    it('her şube tek satırdır; ortak kasa şubenin kendi son satışıyla değerlendirilir', async () => {
      const res = await freshness();
      expect(res).toMatchObject({ branchTotal: 4, lateCount: 2 });
      expect(res.branches.map((b: any) => b.branchId)).toEqual([A.branchId, moda, bos, kadikoyId]);
      expect(rowOf(res, A.branchId)).toEqual({
        branchId: A.branchId,
        branchName: 'Merkez',
        businessName: 'Kart Kafe',
        state: 'STALE',
        late: true,
        openNow: null,
        lastSaleAt: expect.any(String),
        lastDataAt: expect.any(String),
        lastSyncOkAt: expect.any(String),
        minutesSince: 200,
        limitMinutes: 60,
        sourceName: 'Gizli Ortak Kasa',
      });
      expect(rowOf(res, A.branchId).lastDataAt).toBe(rowOf(res, A.branchId).lastSaleAt);
      expect(rowOf(res, kadikoyId)).toMatchObject({ state: 'FRESH', late: false, minutesSince: 5 });
      expect(rowOf(res, moda)).toMatchObject({ state: 'LATE', late: true, limitMinutes: 30, sourceName: 'Moda kasası', lastSaleAt: null });
      expect(rowOf(res, bos)).toMatchObject({ state: 'NO_SOURCE', late: false, lastSaleAt: null, sourceName: null });
      // Eski alanlar yerinde.
      expect(res.sources.map((s: any) => s.id).sort()).toEqual([wide, bound].sort());
      expect(res.counts).toEqual({ FRESH: 1, LATE: 1, STALE: 0, NEVER: 0, ERROR: 0 });
    });

    it('durdurulan kaynak eski bağlantı hatası için uyarı üretmez; yeniden açılınca uyarı döner', async () => {
      await db.query(`UPDATE sales_sources SET last_sync_error = 'bağlantı reddedildi', sync_failures = 3 WHERE id = $1`, [bound]);
      const warned = async () => (await api(A).get('/overview/today').expect(200)).body.attention.items.some((i: any) => i.id === `pos-stale:${bound}`);
      const source = async () => (await freshness()).sources.find((s: any) => s.id === bound);
      expect(await source()).toMatchObject({ state: 'ERROR', paused: false, error: 'bağlantı reddedildi' });
      expect(await warned()).toBe(true);
      await db.query(`UPDATE sales_sources SET paused_at = now() WHERE id = $1`, [bound]);
      expect(await source()).toMatchObject({ state: 'LATE', paused: true, error: null });
      expect((await freshness()).counts.ERROR).toBe(0);
      expect(await warned()).toBe(false);
      await db.query(`UPDATE sales_sources SET paused_at = NULL WHERE id = $1`, [bound]);
      expect(await warned()).toBe(true);
      await db.query(`UPDATE sales_sources SET last_sync_error = NULL, sync_failures = 0 WHERE id = $1`, [bound]);
    });

    it('iptal edilen satış son satış sayılmaz, iade sayılır; süzgeç satırları daraltır', async () => {
      await push(wide, kadikoyId, [{ soldAt: minutesAgo(3).toISOString(), total: 10, type: 'RETURN' }, { soldAt: minutesAgo(1).toISOString(), total: 50, status: 'CANCELLED' }]);
      const res = await freshness(A, { branchId: kadikoyId });
      expect(res).toMatchObject({ branchTotal: 1, lateCount: 0 });
      expect(res.branches[0]).toMatchObject({ branchId: kadikoyId, minutesSince: 3 });
    });

    it('saati ileri olan kasanın satışı son satış sayılmaz', async () => {
      await push(wide, kadikoyId, [{ soldAt: minutesAgo(-10).toISOString(), total: 40 }]);
      const [row] = (await freshness(A, { branchId: kadikoyId })).branches;
      expect(row.minutesSince).toBeGreaterThanOrEqual(3);
      expect(Date.parse(row.lastSaleAt)).toBeLessThan(Date.now());
    });

    it('şube müdürü ortak kasanın adını ve hatasını görmez, şubesinin durumunu görür', async () => {
      await db.query(`UPDATE sales_sources SET last_sync_error = 'gizli hata ayrıntısı', sync_failures = 3 WHERE id = $1`, [wide]);
      const mine = await freshness(manager);
      expect(mine).toMatchObject({ sources: [], counts: { FRESH: 0, LATE: 0, STALE: 0, NEVER: 0, ERROR: 0 }, branchTotal: 1, lateCount: 1 });
      expect(mine.branches[0]).toMatchObject({ branchId: A.branchId, state: 'ERROR', late: true, sourceName: null, lastSyncOkAt: null, limitMinutes: 60 });
      expect(JSON.stringify(mine)).not.toMatch(/gizli/i);
      const all = await freshness();
      expect(all.sources.find((s: any) => s.id === wide)).toMatchObject({ state: 'ERROR', error: 'gizli hata ayrıntısı' });
      expect(JSON.stringify(all.branches)).not.toContain('gizli hata');
      await db.query(`UPDATE sales_sources SET last_sync_error = NULL, sync_failures = 0 WHERE id = $1`, [wide]);
    });

    it('duraklatılan kasa uyarı değildir', async () => {
      await db.query(`UPDATE sales_sources SET paused_at = now() WHERE id = $1`, [bound]);
      expect(rowOf(await freshness(), moda)).toMatchObject({ state: 'PAUSED', late: false, lastDataAt: null, minutesSince: null, limitMinutes: null, sourceName: null });
      // Çekme kaynağının duraklatması kendi durum kaydındadır.
      await db.query(`UPDATE sales_sources SET paused_at = NULL, kind = 'PULL', sync_state = '{"paused":true}' WHERE id = $1`, [bound]);
      expect(rowOf(await freshness(), moda)).toMatchObject({ state: 'PAUSED', late: false });
      // Aynı durum kaydı başka türde bir kaynağı duraklatmaz.
      await db.query(`UPDATE sales_sources SET kind = 'API' WHERE id = $1`, [bound]);
      expect(rowOf(await freshness(), moda)).toMatchObject({ state: 'LATE', late: true });
      await db.query(`UPDATE sales_sources SET sync_state = NULL WHERE id = $1`, [bound]);
    });

    it('çalışma saati girilen şubede açık olup olmadığı yazılır', async () => {
      await db.query(`INSERT INTO branch_sales_targets (id, account_id, branch_id, daily_amounts, open_hour, close_hour, updated_at) VALUES (gen_random_uuid(), $1, $2, '{0,0,0,0,0,0,0}', 0, 24, now())`, [A.accountId, moda]);
      expect(rowOf(await freshness(), moda)).toMatchObject({ openNow: true });
      await db.query(`DELETE FROM branch_sales_targets WHERE branch_id = $1`, [moda]);
    });

    it('ayarlardaki haftalık çalışma saatleri ciro hedefi olmadan da geçerlidir; kapalı gün gecikme sayılmaz', async () => {
      const today = (new Date(`${istDay(0)}T00:00:00Z`).getUTCDay() + 6) % 7;
      const week = (day: (weekday: number) => object) => ({ days: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, closed: false, openMinute: 540, closeMinute: 1080, ...day(weekday) })) });
      const save = (body: object) => api(A).put(`/branches/${moda}/working-hours`).send(body).expect(200);
      expect(rowOf(await freshness(), moda)).toMatchObject({ openNow: null, late: true });

      // Dün, bugün ve yarın kapalı: son kapanıştan sonra gelen veri gecikmiş değildir.
      const closed = [6, 0, 1].map((n) => (today + n) % 7);
      const saved = (await save(week((weekday) => ({ closed: closed.includes(weekday) })))).body;
      expect(saved).toMatchObject({ configured: true, salesTarget: null, salesTargetSynced: false });
      const row = { state: 'LATE', openNow: false, late: false, limitMinutes: 30 };
      expect(rowOf(await freshness(), moda)).toMatchObject(row);
      expect((await freshness()).lateCount).toBe(1);
      // Hedef satırının tek saati kapalı günü bilmez; haftalık saat önce gelir.
      await db.query(`INSERT INTO branch_sales_targets (id, account_id, branch_id, daily_amounts, open_hour, close_hour, updated_at) VALUES (gen_random_uuid(), $1, $2, '{0,0,0,0,0,0,0}', 0, 24, now())`, [A.accountId, moda]);
      expect(rowOf(await freshness(), moda)).toMatchObject(row);
      await db.query(`DELETE FROM branch_sales_targets WHERE branch_id = $1`, [moda]);

      // On iki saat önce açılmış, on iki saat daha açık (testin çalıştığı saatten bağımsız).
      const now = new Date(Date.now() + 3 * 3_600_000);
      const gap = (now.getUTCHours() * 60 + now.getUTCMinutes() + 720) % 1440;
      await save(week(() => ({ openMinute: (gap + 1) % 1440, closeMinute: gap })));
      expect(rowOf(await freshness(), moda)).toMatchObject({ state: 'LATE', openNow: true, late: true });
      await db.query(`DELETE FROM branch_working_hours WHERE branch_id = $1`, [moda]);
    });

    it('izinler ve hesap ayrımı', async () => {
      const panoOnly = await withPermissions('Yalnız pano', [{ permission: 'PANO_VIEW', scope: 'ACCOUNT' }]);
      const salesOnly = await withPermissions('Yalnız satış', [{ permission: 'SALES_VIEW', scope: 'BRANCH' }]);
      expect((await api(panoOnly).get('/overview/freshness').expect(403)).body.message).toBe('Satışları görme yetkiniz yok.');
      await api(salesOnly).get('/overview/freshness').expect(403);
      const empty = { sources: [], branches: [], branchTotal: 0, lateCount: 0 };
      expect(await freshness(manager, { branchId: kadikoyId })).toMatchObject(empty);
      const other = (await api(B, B).get('/overview/freshness').query({ branchId: A.branchId }).expect(200)).body;
      expect(other).toMatchObject(empty);
      const own = (await api(B, B).get('/overview/freshness').expect(200)).body;
      expect(own.branches).toEqual([expect.objectContaining({ branchId: B.branchId, state: 'NO_SOURCE' })]);
    });
  });

  describe('yükselen ve düşen şubeler', () => {
    const period = async (p: { token: string } = A, query: object = {}) => (await api(p).get('/overview/period').query(query).expect(200)).body;

    beforeAll(async () => {
      // Tazelik bölümünün "200 dakika önce" satışı pazartesi gecesi son biten haftaya düşer.
      await db.query('DELETE FROM sales WHERE account_id = $1', [A.accountId]);
      const src = await newSource('Hafta kasası');
      await push(src, A.branchId, [
        { soldAt: ist(thisMonday, '00:05'), total: 5_000 },
        { soldAt: ist(last, '00:05'), total: 200 },
        { soldAt: ist(addDays(last, 6), '23:55'), total: 100 },
        { soldAt: ist(addDays(last, 1), '12:00'), total: 60, type: 'RETURN' },
        { soldAt: ist(addDays(last, 2), '12:00'), total: 900, status: 'CANCELLED' },
        { soldAt: ist(previous, '12:00'), total: 200 },
      ]);
      await push(src, kadikoyId, [
        { soldAt: ist(addDays(last, 3), '12:00'), total: 50 },
        { soldAt: ist(addDays(previous, 3), '12:00'), total: 60 },
        { soldAt: ist(addDays(previous, 4), '12:00'), total: 40 },
      ]);
      // Geçen hafta hiç satışı yok: %-100 değil, "karşılaştırılamadı".
      await push(src, moda, [{ soldAt: ist(addDays(previous, 2), '12:00'), total: 500 }]);
    });

    it('son biten hafta önceki haftayla karşılaştırılır; iade düşülür, iptal sayılmaz, pazartesi 00:05 yeni haftadır', async () => {
      const { trend } = await period();
      expect(trend.movers).toEqual({
        comparison: { from: last, to: addDays(last, 6), previousFrom: previous, previousTo: addDays(previous, 6) },
        risingCount: 1,
        fallingCount: 1,
        unchangedCount: 0,
        notComparedCount: 2,
        rising: [{ id: A.branchId, name: 'Merkez', businessName: 'Kart Kafe', net: 24_000, previousNet: 20_000, changePct: 20, salesDays: 2, previousSalesDays: 1 }],
        falling: [{ id: kadikoyId, name: 'Kadıköy', businessName: 'Kart Kafe', net: 5_000, previousNet: 10_000, changePct: -50, salesDays: 1, previousSalesDays: 2 }],
        notCompared: [
          { id: moda, name: 'Moda', businessName: 'Kart Kafe', reason: 'NO_SALES_LAST_WEEK' },
          { id: bos, name: 'Şişli', businessName: 'Kart Kafe', reason: 'NO_SALES' },
        ],
      });
      // Satışı olmayan şube öne çıkanlara ve cümleye girmez; haftalık toplamlar değişmez.
      expect(trend.topRiser).toEqual({ id: A.branchId, name: 'Merkez', changePct: 20 });
      expect(trend.topFaller).toEqual({ id: kadikoyId, name: 'Kadıköy', changePct: -50 });
      expect(trend.sentence).toContain('En çok düşen Kadıköy (%50).');
      expect(trend.sentence).not.toContain('Moda');
      const weekOf = (w: string) => trend.weeks.find((x: any) => x.week === w);
      expect(weekOf(last)).toEqual({ week: last, net: 29_000, partial: false });
      expect(weekOf(previous)).toEqual({ week: previous, net: 80_000, partial: false });
    });

    it('seçilen dönemden etkilenmez; tek şubede karşılaştırma yoktur', async () => {
      const base = (await period()).trend.movers;
      for (const q of [{ preset: 'yesterday' }, { preset: 'lastMonth' }, { preset: 'custom', from: istDay(3), to: istDay(1) }]) expect((await period(A, q)).trend.movers).toEqual(base);
      const single = await period(A, { branchId: kadikoyId });
      expect(single.trend).toMatchObject({ movers: null, topRiser: null, topFaller: null });
      expect((await period(manager)).trend.movers).toBeNull();
      expect((await period(manager, { branchId: kadikoyId })).trend.movers).toBeNull();
    });

    it('yalnız maliyet gören satış karşılaştırması almaz; başka hesabın şubesi bulunamaz', async () => {
      const payroll = await withPermissions('Yalnız maliyet', [{ permission: 'PANO_VIEW', scope: 'ACCOUNT' }, { permission: 'PAYROLL_VIEW', scope: 'BUSINESS' }]);
      const res = await period(payroll);
      expect(res).toMatchObject({ sales: null, trend: null });
      expect(JSON.stringify((await period()).trend.movers)).not.toMatch(/cost|labor/i);
      await api(B, B).get('/overview/period').query({ branchId: A.branchId }).expect(404);
      const other = (await api(B, B).get('/overview/period').expect(200)).body;
      expect(other.trend.movers).toBeNull();
    });
  });
});
