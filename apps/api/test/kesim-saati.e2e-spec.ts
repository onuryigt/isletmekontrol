/**
 * Kesim saati olan şubede gün: satışın kayıtlı iş günü kesim saatinde (ör.
 * 05:00) değişir. Gece yarısından kesim saatine kadar "bugün" hâlâ önceki
 * gündür; uyarılar, hedef sonucu, canlı şerit, dönem kartı ve genel bakış
 * aynı günü kullanır.
 */
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import type { Access } from '../src/access/access';
import { AccessService } from '../src/access/access.service';
import { AiToolsService } from '../src/ai/tools';
import { FinanceReportsService } from '../src/finance/finance-reports.service';
import { OverviewService } from '../src/overview/overview.service';
import { PanoService } from '../src/overview/pano.service';
import { SalesTargetsService } from '../src/sales/targets.service';
import { as, createTestApp, signup, SignedUp, testEnv } from './helpers';

const DAY = 86_400_000;
const istDay = (back: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - back * DAY));
const ist = (day: string, hm: string) => new Date(`${day}T${hm}:00+03:00`);
const every = (tl: number) => Array(7).fill(tl);

describe('kesim saati olan şubede bugün', () => {
  let app: INestApplication;
  let db: Client;
  let no = 0;
  /** D: süren iş günü, N: takvimde ertesi gün, E: önceki iş günü. */
  const E = istDay(3);
  const D = istDay(2);
  const N = istDay(1);
  const targets = () => app.get(SalesTargetsService);

  type Sale = [day: string, hm: string, total: number];
  const load = async (A: SignedUp) => {
    const loaded = (await app.get(AccessService).load(A.userId, A.accountId)) as any;
    return (loaded.access ?? loaded) as Access;
  };
  async function account(name: string) {
    const A = await signup(app, name);
    await as(app, A.token, A.accountId).put('/modules/AI').send({ enabled: true }).expect(200);
    return { A, access: await load(A) };
  }
  /** Kesim saati ve hedefi verilen şubeye satış yükler. */
  async function setup(A: SignedUp, branchId: string, cutoff: number | null, sales: Sale[], target?: Record<string, unknown>) {
    const api = as(app, A.token, A.accountId);
    await db.query('UPDATE branches SET day_cutoff_hour = $2 WHERE id = $1', [branchId, cutoff]);
    if (target) await api.put(`/sales-targets/${branchId}`).send({ dailyAmounts: every(1000), alertEnabled: false, ...target }).expect(200);
    const src = await api.post('/sales-sources').send({ businessId: A.businessId, name: `Kasa ${++no}`, kind: 'API' }).expect(201);
    const key = await api.post(`/sales-sources/${src.body.id}/keys`).send({ branchId, name: 'Kasa' }).expect(201);
    const push = (list: Sale[]) =>
      request(app.getHttpServer())
        .post('/integrations/sales')
        .set('Authorization', `Bearer ${key.body.key}`)
        .send({ sales: list.map(([day, hm, total]) => ({ externalId: `k${++no}`, soldAt: ist(day, hm).toISOString(), total })) })
        .expect(200);
    await push(sales);
    return push;
  }

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  describe('satış yok uyarısı', () => {
    const allDay = { openHour: 0, closeHour: 24, checkHour: 9, noSalesMinutes: 120 };

    it('24 saat açık şubede gece satış sürerken uyarı gitmez; sessizlik son satıştan sayılır ve gün dönümünde yinelenmez', async () => {
      const { A } = await account('Hep Açık Kafe');
      const push = await setup(A, A.branchId, 5, [[D, '23:30', 100], [N, '01:00', 100], [N, '02:50', 100]], allDay);
      const check = (hm: string) => targets().checkIntraday(A.accountId, ist(N, hm));
      expect(await check('03:00')).toEqual([]);
      expect(await check('04:40')).toEqual([]);
      expect(await check('04:55')).toEqual([expect.objectContaining({ kind: 'NO_SALES', day: D, net: 30_000 })]);
      const [n] = (await as(app, A.token, A.accountId).get('/notifications?limit=20').expect(200)).body.items.filter((x: any) => x.kind === 'SALES_NO_ACTIVITY');
      expect(n.body).toContain('Son satış saat 02:50');
      // Kesim saati geçince aynı sessizlik yeni bir uyarı değildir.
      expect(await check('05:10')).toEqual([]);
      await push([[N, '05:30', 100]]);
      expect(await check('07:00')).toEqual([]);
      expect(await check('07:40')).toEqual([expect.objectContaining({ kind: 'NO_SALES', day: N, net: 10_000 })]);
    });

    it('24 saat açık şubede kesim saatinden hemen sonra önceki günün son satışı sayılır', async () => {
      const { A } = await account('Sabaha Kadar Kafe');
      await setup(A, A.branchId, 5, [[N, '04:30', 100]], allDay);
      expect(await targets().checkIntraday(A.accountId, ist(N, '06:00'))).toEqual([]);
      expect(await targets().checkIntraday(A.accountId, ist(N, '06:35'))).toEqual([expect.objectContaining({ kind: 'NO_SALES', day: N, net: 0 })]);
    });

    it('kesim saatinden önce açılan şubede açılıştan sonraki satış sayılır', async () => {
      const { A } = await account('Erken Açılan Fırın');
      await setup(A, A.branchId, 5, [[D, '20:00', 100], [N, '04:10', 100]], { openHour: 4, closeHour: 22, checkHour: 23, noSalesMinutes: 60 });
      for (const hm of ['04:40', '05:05']) expect(await targets().checkIntraday(A.accountId, ist(N, hm))).toEqual([]);
      expect(await targets().checkIntraday(A.accountId, ist(N, '05:15'))).toEqual([expect.objectContaining({ kind: 'NO_SALES' })]);
      const [n] = (await as(app, A.token, A.accountId).get('/notifications?limit=20').expect(200)).body.items.filter((x: any) => x.kind === 'SALES_NO_ACTIVITY');
      expect(n.body).toContain('Son satış saat 04:10');
    });
  });

  it('kontrol saati kesim saatinden önceyse dünün sonucu gün bitince yazılır', async () => {
    const { A } = await account('Geç Biten Gün');
    await setup(A, A.branchId, 5, [[D, '20:00', 900], [N, '04:00', 200]], { openHour: 9, closeHour: 23, checkHour: 3, alertEnabled: true });
    const stored = async () => (await db.query('SELECT day::text, net, status FROM branch_sales_target_results WHERE branch_id = $1', [A.branchId])).rows;
    expect((await targets().checkAccount(A.accountId, ist(N, '03:10'))).filter((r) => r.day === D)).toEqual([]);
    expect((await stored()).filter((r) => r.day === D)).toEqual([]);
    const done = await targets().checkAccount(A.accountId, ist(N, '05:10'));
    expect(done).toEqual([expect.objectContaining({ day: D })]);
    expect(done[0].status).not.toBe('MISSED');
    expect((await stored()).find((r) => r.day === D)).toMatchObject({ net: 110_000 });
  });

  it('hedefin gerisinde uyarısı ve hedef kartı gece de süren iş gününün payını kullanır', async () => {
    const { A, access } = await account('Gece Hedefi');
    await setup(A, A.branchId, 5, [[D, '21:00', 600]], { openHour: 0, closeHour: 24, checkHour: 9, intradayEnabled: true, intradayFromHour: 13, intradayThresholdPct: 100 });
    // 05:00'ten 01:30'a 20,5 saat geçti: beklenen 1.000 TL'nin 20,5/24'ü.
    const expected = Math.round((100_000 * 20.5) / 24);
    const [alert] = await targets().checkIntraday(A.accountId, ist(N, '01:30'));
    expect(alert).toMatchObject({ kind: 'BEHIND_TARGET', day: D, net: 60_000 });
    expect(Math.abs(alert.expected! - expected)).toBeLessThanOrEqual(1);
    const o = await app.get(OverviewService).daily(access, {}, ist(N, '01:30'));
    expect(o.target).toMatchObject({ target: 100_000, net: 60_000 });
    expect(Math.abs(o.target!.expectedNow! - expected)).toBeLessThanOrEqual(1);
  });

  describe('01:30\'da canlı şerit, dönem kartı ve genel bakış', () => {
    const now = ist(N, '01:30');
    let A: SignedUp;
    let access: Access;

    beforeAll(async () => {
      ({ A, access } = await account('Gece Yarısı Kafe'));
      await setup(A, A.branchId, 5, [
        [E, '21:00', 400], [D, '01:00', 100], [D, '02:00', 50],
        [D, '21:00', 600], [N, '01:00', 300],
      ]);
    });

    it('bugün süren iş günüdür; önceki gün aynı saate kadar gece yarısından sonrasıyla karşılaştırılır', async () => {
      const pulse = await app.get(PanoService).pulse(access, now);
      expect(pulse.todayNet).toBe(90_000);
      expect(new Date(pulse.lastSaleAt!)).toEqual(ist(N, '01:00'));

      const p = await app.get(PanoService).period(access, { preset: 'today' }, now);
      expect(p.period).toMatchObject({ from: D, to: D, includesToday: true });
      expect(p.sales!.total).toMatchObject({ net: 90_000, previousNet: 50_000, receipts: 2 });
      expect(p.sales!.daily).toEqual([{ day: D, net: 90_000, previousDay: E, previousNet: 50_000 }]);
      const week = p.trend!.weeks.at(-1)!;
      expect(week.partial).toBe(true);
      expect(week.net).toBeGreaterThanOrEqual(90_000);

      const o = await app.get(OverviewService).daily(access, {}, now);
      expect(o).toMatchObject({ day: D, previousDay: E, isToday: true });
      expect(o.sales!.total.day.net).toBe(90_000);
      expect(o.sales!.total.previousDaySameTime!.net).toBe(50_000);
      expect(o.sales!.total.previousDay.net).toBe(55_000);
      // Akşam saatleri grafikte gelecek sayılmaz.
      expect(o.sales!.hourly!.day[21]).toBe(60_000);
      expect(o.sales!.hourly!.day[1]).toBe(30_000);
      expect(o.sales!.hourly!.currentHour).toBeNull();
    });

    it('asistanın dün ve bugün yanıtları aynı günleri verir', async () => {
      const run = (key: string) => app.get(AiToolsService).run(key, access, now);
      expect((await run('revenue_today')).text).toContain('900,00 TL');
      expect(((await run('revenue_yesterday')).data as any).net).toBe(55_000);
    });

    it('takvimin bugünü seçilebilir; kesim saatinden sonra bugün yeni gündür', async () => {
      const o = await app.get(OverviewService).daily(access, { day: N }, now);
      expect(o).toMatchObject({ day: N, isToday: false });
      expect(o.sales!.total.day.net).toBe(0);
      const morning = await app.get(OverviewService).daily(access, {}, ist(N, '05:30'));
      expect(morning).toMatchObject({ day: N, isToday: true });
      expect(morning.sales!.total.day.net).toBe(0);
      expect((await app.get(PanoService).pulse(access, ist(N, '05:30'))).todayNet).toBe(0);
    });

    it('kesim saatleri farklı şubelerin her biri kendi gününden sayılır', async () => {
      const second = (await as(app, A.token, A.accountId).post('/branches').send({ businessId: A.businessId, name: 'Gündüz' }).expect(201)).body.id;
      await setup(A, second, null, [[D, '00:30', 20], [D, '12:00', 40], [N, '00:30', 70]]);
      const all = await load(A);
      expect((await app.get(PanoService).pulse(all, now)).todayNet).toBe(97_000);
      const p = await app.get(PanoService).period(all, { preset: 'today' }, now);
      expect(p.sales!.total).toMatchObject({ net: 97_000, previousNet: 52_000 });
      expect(p.sales!.daily).toEqual([{ day: N, net: 97_000, previousDay: D, previousNet: 52_000 }]);
      const o = await app.get(OverviewService).daily(all, {}, now);
      expect(o.day).toBe(N);
      expect(o.sales!.total.day.net).toBe(97_000);
      expect(o.sales!.total.previousDaySameTime!.net).toBe(52_000);
    });
  });

  describe('ayın ilk gecesi 01:30\'da finans', () => {
    const now = ist('2027-01-01', '01:30');
    let A: SignedUp;
    let access: Access;

    beforeAll(async () => {
      ({ A, access } = await account('Yılbaşı Kafe'));
      const api = as(app, A.token, A.accountId);
      await api.put('/modules/FINANCE').send({ enabled: true }).expect(200);
      await db.query('UPDATE branches SET day_cutoff_hour = 5 WHERE id = $1', [A.branchId]);
      const category = randomUUID();
      await db.query("INSERT INTO expense_categories(id,account_id,business_id,name,updated_at) VALUES ($1,$2,$3,'Malzeme',now())", [category, A.accountId, A.businessId]);
      for (const [day, amount] of [['2026-12-10', 12_300], ['2027-01-01', 45_600]] as const) {
        await db.query("INSERT INTO expenses(id,account_id,business_id,branch_id,category_id,business_date,amount,payment_method,created_by_name,updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,'CASH','Test',now())", [randomUUID(), A.accountId, A.businessId, A.branchId, category, day, amount]);
      }
      // Kesim saati olmayan arşiv şubesinin takvimi 1 Ocak'a geçmiştir; günü o belirlemez.
      const old = (await api.post('/branches').send({ businessId: A.businessId, name: 'Eski Şube' }).expect(201)).body.id;
      await db.query('UPDATE branches SET archived_at = now() WHERE id = $1', [old]);
      access = await load(A);
    });

    it('asistanın "bu ay gider" yanıtı süren iş gününün ayıdır', async () => {
      const expenses = (at: Date) => app.get(AiToolsService).run('expenses_month', access, at, {});
      expect((await expenses(now)).data).toMatchObject({ from: '2026-12-01', to: '2026-12-31', total: 12_300 });
      expect((await expenses(ist('2027-01-01', '05:30'))).data).toMatchObject({ from: '2027-01-01', to: '2027-01-01', total: 45_600 });
    });

    it('finans raporunun bugünü genel bakışla aynıdır; arşivdeki şube günü değiştirmez', async () => {
      const reports = app.get(FinanceReportsService);
      const clock = reports.now;
      reports.now = () => now;
      try {
        const daily = (await as(app, A.token, A.accountId).get('/finance/reports/daily').expect(200)).body;
        expect(daily.to).toBe('2026-12-31');
        expect((await app.get(OverviewService).daily(access, {}, now)).day).toBe(daily.to);
      } finally {
        reports.now = clock;
      }
    });
  });
});
