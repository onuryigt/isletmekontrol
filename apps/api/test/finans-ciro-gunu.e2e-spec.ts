/**
 * Ciro ile kasaya giren para ayrıdır.
 *
 * Ciro (satış raporları, finans, genel bakış, hedef ve bütçe) fişin ciro dışı
 * kısmını saymaz ve satışın kayıtlı iş gününe yazılır. Kasa kapanışı ve Z
 * mutabakatı alınan paranın tamamını karşılaştırır: ciro dışı tutar da
 * kasadadır, yalancı fark doğurmaz.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import type { Access } from '../src/access/access';
import { AccessService } from '../src/access/access.service';
import { AiToolsService } from '../src/ai/tools';
import { OverviewService } from '../src/overview/overview.service';
import { PanoService } from '../src/overview/pano.service';
import { PanoHomeService } from '../src/overview/pano-home.service';
import { readZip } from '../src/pos-hub/zip';
import { branchDaySales, branchHourlyProfile, SalesTargetsService } from '../src/sales/targets.service';
import { as, createTestApp, signup, SignedUp, testEnv, secretScan } from './helpers';
import { PrismaService } from '../src/db/prisma.service';

const DAY = 86_400_000;
const TZ = 'Europe/Istanbul';
const istDay = (back: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - back * DAY));
const ist = (day: string, hm: string) => new Date(`${day}T${hm}:00+03:00`).toISOString();

describe('ciro dışı tutar ve kayıtlı iş günü', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let access: Access;
  let line: Record<string, string>;
  const D3 = istDay(3);
  const D2 = istDay(2);
  const D4 = istDay(4);
  const api = () => as(app, A.token, A.accountId);
  const get = async (url: string, q: object = {}) => (await api().get(url).query(q).expect(200)).body;
  const range = (from: string, to = from) => ({ from, to });
  /** Kart 100, nakit 960 (1.000 satış - 40 iade): kasaya giren 1.060 TL, ciro 860 TL. */
  const REVENUE = 86_000;
  const RECEIVED = 106_000;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Ciro Günü Kafe');
    for (const m of ['FINANCE', 'POS_HUB', 'AI', 'STOCK']) await api().put(`/modules/${m}`).send({ enabled: true }).expect(200);
    // Gün 04:00'te biter; satış hedefinin saatlerinde gece yarısı geçilmez.
    await db.query('UPDATE branches SET day_cutoff_hour = 4 WHERE id = $1', [A.branchId]);
    const src = await api().post('/sales-sources').send({ businessId: A.businessId, name: 'Kasa', kind: 'API' }).expect(201);
    const key = await api().post(`/sales-sources/${src.body.id}/keys`).send({ branchId: A.branchId, name: 'Kasa 1' }).expect(201);
    await request(app.getHttpServer())
      .post('/integrations/sales')
      .set('Authorization', `Bearer ${key.body.key}`)
      .send({
        sales: [
          { externalId: 'ana', soldAt: ist(D3, '12:00'), total: 1000, payments: [{ method: 'CASH', amount: 1000 }] },
          // Gece yarısından sonra, kesim saatinden önce: D3 iş günü.
          { externalId: 'gece', soldAt: ist(D2, '01:30'), total: 100, payments: [{ method: 'CARD', amount: 100 }] },
          { externalId: 'iade', soldAt: ist(D3, '15:00'), type: 'RETURN', total: -40, payments: [{ method: 'CASH', amount: -40 }] },
          // Kasa kendi iş gününü gönderdi: D3 akşamında ama D2'nin satışı.
          { externalId: 'kasagunu', soldAt: ist(D3, '22:00'), businessDate: D2, total: 50, payments: [{ method: 'CASH', amount: 50 }] },
        ],
      })
      .expect(200);
    // Satış ekranının ciro dışı kategorisi (depozito, poşet): 1.000 TL'lik fişin 200 TL'si.
    await db.query("UPDATE sales SET non_revenue_total = 20000 WHERE account_id = $1 AND external_id = 'ana'", [A.accountId]);
    const lines = (await get('/finance/payment-lines', { businessId: A.businessId })) as any;
    line = Object.fromEntries((lines.items ?? lines).map((l: any) => [l.kind, l.id]));
    const loaded = await app.get(AccessService).load(A.userId, A.accountId);
    access = ((loaded as any).access ?? loaded) as Access;
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('finans günlük özeti satış raporuyla aynı ciroyu aynı güne yazar', async () => {
    const report = await get('/sales/summary', { ...range(D3), branchId: A.branchId });
    expect(report.totals.net).toBe(REVENUE);
    const daily = await get('/finance/reports/daily', range(D3, D2));
    const of = (d: string) => daily.days.find((x: any) => x.date === d);
    expect(of(D3).revenue).toBe(REVENUE);
    expect(of(D2).revenue).toBe(5_000);
    expect(daily.total.revenue).toBe(REVENUE + 5_000);
    const csv = await api().get('/finance/reports/daily/export').query({ ...range(D3), format: 'csv' }).expect(200);
    expect(csv.text).toContain('860');
    expect(csv.text).not.toMatch(/1\.?060/);
  });

  it('gider grafiği, gider listesi ve tahmini kâr ciro dışı tutarı saymaz', async () => {
    const chart = await get('/finance/reports/expenses', range(D3));
    expect(chart.revenueSources?.till ?? chart.buckets?.[0]?.revenueBySource.till).toBe(REVENUE);
    expect((await get('/finance/expenses', { ...range(D3), branchId: A.branchId })).revenue.net).toBe(REVENUE);
    expect((await get('/finance/reports/profit', range(D3))).total.revenue).toBe(REVENUE);
  });

  it('gün dökümünde ciro ile ödemeler arasındaki tutar ciro dışı olarak ayrılır', async () => {
    const d = await get('/finance/reports/daily/day', { branchId: A.branchId, businessDate: D3 });
    expect(d.revenue).toMatchObject({ source: 'TILL', net: REVENUE, nonRevenue: 20_000, unallocated: 0 });
    expect(d.revenue.lines.reduce((a: number, l: any) => a + l.amount, 0)).toBe(RECEIVED);
  });

  it('elle ciro ekranı raporlarda kullanılan ciroyu gösterir', async () => {
    const saved = await api().put('/finance/manual-revenue').send({ branchId: A.branchId, businessDate: D3, lines: [{ lineId: line.CASH, amount: 1 }] }).expect(200);
    expect(saved.body).toMatchObject({ ignored: true, tillNet: REVENUE });
    expect((await get('/finance/manual-revenue/day', { branchId: A.branchId, businessDate: D3 })).tillNet).toBe(REVENUE);
    expect((await get('/finance/manual-revenue', range(D3))).items[0].tillNet).toBe(REVENUE);
  });

  it('kasa kapanışı alınan paranın tamamını karşılaştırır, yalancı fark çıkmaz', async () => {
    const body = { branchId: A.branchId, businessDate: D3, openingFloat: 0, countedCash: 96_000, carryOver: 0, lines: [{ lineId: line.CARD, declared: 10_000 }], submit: true, acknowledgeWarnings: true };
    const sent = (await api().put('/finance/closings').send(body).expect(200)).body;
    expect(sent).toMatchObject({ declaredTotal: RECEIVED, totalDiff: 0, verdict: 'OK', systemChanged: false });
    expect(sent.system).toMatchObject({ total: RECEIVED, unallocated: 0 });
    await api().post(`/finance/closings/${sent.id}/approve`).send({ reason: 'Deneme' }).expect(200);
    const list = await get('/finance/closings', range(D3));
    expect(list.items[0]).toMatchObject({ status: 'APPROVED', systemTotal: RECEIVED, totalDiff: 0, systemChanged: false });
    const cell = (await get('/finance/reports/daily', range(D3))).days[0].branches[0];
    expect(cell).toMatchObject({ revenue: REVENUE, diff: 0, verdict: 'OK' });
  });

  it('eski tanımla onaylanmış kapanışın kaydı değişmez; günü değişen satış "sistem değişti" olarak görünür', async () => {
    const body = { branchId: A.branchId, businessDate: D4, openingFloat: 0, countedCash: 0, carryOver: 0, lines: [], submit: true, acknowledgeWarnings: true };
    const sent = (await api().put('/finance/closings').send(body).expect(200)).body;
    await api().post(`/finance/closings/${sent.id}/approve`).send({ reason: 'Deneme' }).expect(200);
    const read = async () => (await db.query('SELECT status, system_snapshot, counted_cash, updated_at FROM cash_closings WHERE id = $1', [sent.id])).rows[0];
    await db.query(`UPDATE cash_closings SET system_snapshot = '{"source":"TILL","total":7000}' WHERE id = $1`, [sent.id]);
    const before = await read();
    expect((await get('/finance/closings', range(D4))).items[0].systemChanged).toBe(true);
    await get('/finance/reports/daily', range(D4));
    expect(await read()).toEqual(before);
  });

  it('Z mutabakatı kayıtlı iş gününün tam fiş tutarını karşılaştırır', async () => {
    const z = await api().post('/pos-hub/day-closes').send({ branchId: A.branchId, businessDate: D3, zNo: '1', total: 1060 }).expect(201);
    expect(z.body).toMatchObject({ zTotal: 1060, ourTotal: 1060, diff: 0, status: 'OK' });
    const list = await get('/pos-hub/day-closes', range(D3));
    expect(list.groups[0]).toMatchObject({ ourTotal: 1060, status: 'OK' });
  });

  it('genel bakış, dönem kartı, işçilik raporu ve gün hedefi aynı ciroyu verir', async () => {
    const o = await get('/overview/daily', { day: D3 });
    expect(o.sales.total.day).toMatchObject({ net: REVENUE, gross: 90_000, returns: 4_000, receipts: 2, avgBasket: 45_000 });
    expect(o.sales.hourly.day.reduce((a: number, x: number) => a + x, 0)).toBe(REVENUE);
    expect(o.sales.hourly.day[1]).toBe(10_000);
    expect(o.sales.hourly.day[12]).toBe(80_000);
    const p = await get('/overview/period', { preset: 'custom', from: D3, to: D2 });
    expect(p.sales.total.net).toBe(REVENUE + 5_000);
    expect(p.sales.daily.map((d: any) => [d.day, d.net])).toEqual([[D3, REVENUE], [D2, 5_000]]);
    const labor = await get('/reports/labor-cost', range(D3));
    expect(JSON.stringify(labor)).toContain(`"net":${REVENUE}`);
    const day = await app.get(PrismaService).run(access, (tx) => branchDaySales(tx, A.branchId, new Date(`${D3}T00:00:00.000Z`)));
    expect(day).toEqual({ net: REVENUE, receipts: 2 });
  });

  it('bugün: aynı saate kadar karşılaştırma, canlı şerit ve haftalık soru ciro dışını saymaz', async () => {
    const o = await app.get(OverviewService).daily(access, {}, new Date(ist(D3, '13:00')));
    expect(o.sales!.total.day.net).toBe(REVENUE);
    const next = await app.get(OverviewService).daily(access, {}, new Date(ist(D2, '13:00')));
    // Dün 13:00'e kadar: 800. Gece satışı ve iade henüz olmamıştı.
    expect(next.sales!.total.previousDaySameTime!.net).toBe(80_000);
    expect(next.sales!.total.previousDay.net).toBe(REVENUE);
    expect((await app.get(PanoService).pulse(access, new Date(ist(D3, '13:00')))).todayNet).toBe(REVENUE);
    const yesterday = await app.get(AiToolsService).run('revenue_yesterday', access, new Date(ist(D2, '13:00')));
    expect((yesterday.data as any).net).toBe(REVENUE);
    const week = await app.get(AiToolsService).run('revenue_week', access, new Date(ist(D2, '23:00')));
    const monday = new Date(Date.parse(`${D2}T00:00:00Z`) - ((new Date(`${D2}T00:00:00Z`).getUTCDay() + 6) % 7) * DAY).toISOString().slice(0, 10);
    expect((week.data as any).net).toBe(monday <= D3 ? REVENUE + 5_000 : 5_000);
  });

  it('gün içi hedef uyarısı ve saat payları ciro dışını saymaz, gece satışını kendi iş gününe yazar', async () => {
    const targets = app.get(SalesTargetsService);
    // 10-16 arası açık, 13:00'te hedefin yarısı (900 TL) beklenir: ciro 800, kasaya giren 1.000.
    await api().put(`/sales-targets/${A.branchId}`).send({ dailyAmounts: Array(7).fill(1800), alertEnabled: false, openHour: 10, closeHour: 16, checkHour: 20, intradayEnabled: true, intradayFromHour: 13, intradayThresholdPct: 100 }).expect(200);
    expect(await targets.checkIntraday(A.accountId, new Date(ist(D3, '13:00')))).toEqual([expect.objectContaining({ kind: 'BEHIND_TARGET', day: D3, net: 80_000, expected: 90_000 })]);
    const nextWeek = new Date(Date.parse(ist(D3, '04:00')) + 7 * DAY);
    const isoDow = new Date(`${D3}T00:00:00Z`).getUTCDay() || 7;
    const profile = await app.get(PrismaService).run(access, (tx) => branchHourlyProfile(tx, A.branchId, nextWeek, TZ, isoDow));
    expect(profile.days).toBe(1);
    expect(Object.fromEntries(profile.hourly.map((v, h) => [h, v] as const).filter(([, v]) => v))).toEqual({ 12: 80_000, 15: -4_000, 25: 10_000 });
  });

  it('hedef dosyasındaki dört hafta ortalaması ciro dışını saymaz ve kayıtlı güne yazar', async () => {
    const file = await app.get(SalesTargetsService).exportTargets(access);
    const sheet = readZip(file.body).find((f) => f.name.endsWith('sheet2.xml'))!.data.toString('utf8');
    const row = sheet.split('<row').at(-1)!;
    const values = [...row.matchAll(/<v>([^<]*)<\/v>/g)].map((m) => Number(m[1])).slice(-7);
    const expected = Array(7).fill(0);
    for (const [day, net] of [[D3, 860], [D2, 50]] as const) expected[(new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7] = net / 4;
    expect(values).toEqual(expected);
  });

  it('haftalık seyir, süren dönemin aynı saat karşılaştırması ve ürün nabzı aynı kuralı kullanır', async () => {
    const pano = app.get(PanoService);
    const p = await pano.period(access, { preset: 'today' }, new Date(ist(D2, '13:00')));
    // Dün 13:00'e kadar 800; gece satışı ve iade henüz olmamıştı.
    expect(p.sales!.total.previousNet).toBe(80_000);
    expect(p.sales!.daily[0]).toMatchObject({ day: D2, previousDay: D3, previousNet: 80_000 });
    const mondayOf = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) - ((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7) * DAY).toISOString().slice(0, 10);
    const weeks = Object.fromEntries((await pano.period(access, { preset: 'today' }, new Date(ist(D2, '23:30')))).trend!.weeks.filter((w) => w.net).map((w) => [w.week, w.net]));
    expect(weeks).toEqual(mondayOf(D2) === mondayOf(D3) ? { [mondayOf(D3)]: REVENUE + 5_000 } : { [mondayOf(D3)]: REVENUE, [mondayOf(D2)]: 5_000 });

    for (const [externalId, quantity, total, excluded] of [['ana', 1, 80_000, false], ['ana', 1, 20_000, true], ['gece', 5, 10_000, false], ['kasagunu', 2, 5_000, false]] as const) {
      await db.query(
        `INSERT INTO sale_items (id, account_id, sale_id, name, quantity, unit_price, total, non_revenue)
         SELECT gen_random_uuid(), account_id, id, $2, $3, $4, $4, $5 FROM sales WHERE account_id = $1 AND external_id = $6`,
        [A.accountId, excluded ? 'Depozito' : 'Kahve', quantity, total, excluded, externalId],
      );
    }
    const sold = async (day: string) => {
      const pulse = await app.get(PanoHomeService).stockPulse(access, { preset: 'custom', from: day, to: day });
      return pulse.lines.find((l) => l.kind === 'sale')!;
    };
    // Gece 01:30 satışı önceki iş gününün ürünüdür; depozito ciroya girmez.
    expect(await sold(D3)).toMatchObject({ quantity: 7, revenue: 90_000 });
    expect(await sold(D2)).toMatchObject({ quantity: 2, revenue: 5_000 });
    await db.query('DELETE FROM sale_items WHERE account_id = $1', [A.accountId]);
  });

  it('aylık bütçe gerçekleşeni ciro dışını saymaz', async () => {
    const year = Number(D3.slice(0, 4));
    const b = await get('/sales-targets/budgets', { year });
    const branch = b.branches[0];
    const sum = branch.months.reduce((a: number, m: any) => a + m.actual, 0);
    expect(sum).toBe(D2.slice(0, 4) === D3.slice(0, 4) ? REVENUE + 5_000 : REVENUE);
  });

  it('personel kartı ve vardiya haftasının beklenen cirosu da ciro dışını saymaz', async () => {
    const membershipId = access.membershipId;
    await db.query('UPDATE sales SET staff_membership_id = $2 WHERE account_id = $1', [A.accountId, membershipId]);
    const p = await get(`/members/${membershipId}/profile`, { month: D3.slice(0, 7) });
    expect(p.sales.days.find((x: any) => x.date === D3).net).toBe(REVENUE);
    const weekday = (new Date(`${D3}T00:00:00Z`).getUTCDay() + 6) % 7;
    const nextWeek = new Date(Date.parse(`${D3}T00:00:00Z`) + (7 - weekday) * DAY).toISOString().slice(0, 10);
    const week = await get('/shifts/week-summary', { branchId: A.branchId, weekStart: nextWeek });
    // Saat planı takvim saatine göredir: D3'ün gündüz satışları (800 - 40) ve 22:00'deki 50.
    expect(week.days[weekday].expectedNet).toBe(81_000);
  });

  it('cari ve ikramsız ortalama sepet de ciro dışını saymaz; şube raporu genel bakışla aynıdır', async () => {
    await api().put('/modules/POS').send({ enabled: true }).expect(200);
    await api().put('/pos/settings').send({ businessId: A.businessId, settings: { averageExcludesAccountAndTreat: true } }).expect(200);
    expect((await get('/overview/daily', { day: D3 })).sales.total.day.avgBasket).toBe(45_000);
    expect((await get('/overview/period', { preset: 'custom', ...range(D3) })).sales.total.avgBasket).toBe(45_000);
    const r = await get('/sales-reports/branches', range(D3));
    expect(secretScan(r.rows[0])).toContain('45000');
    expect(secretScan(r.rows[0])).not.toContain('55000');
  });
});
