/**
 * Para birimi sözleşmesi, özetler: asistan özeti, franchise günlük raporu ve
 * ciro hedefi bildirimleri tutarı satışın saklanan birimiyle yazar; farklı
 * birimleri toplamaz ve birbiriyle kıyaslamaz.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { eskiBirimDegisimi } from './birim-kit';
import { as, createTestApp, setBusinessModel, signup, SignedUp, testEnv } from './helpers';
// Uygulama kodu test ortamı kurulduktan sonra yüklenmeli: sıra önemli.
import type { Access } from '../src/access/access';
import { AccessService } from '../src/access/access.service';
import { PrismaService } from '../src/db/prisma.service';
import { assistantBranchDay } from '../src/franchise-office/franchise-daily';
import { NotificationsService } from '../src/notifications/notifications.service';
import { AssistantBriefService } from '../src/report-delivery/assistant-brief.service';
import { ReportSubscriptionsService } from '../src/report-delivery/report-subscriptions.service';
import { SalesTargetsService } from '../src/sales/targets.service';

const at = (day: string, hm: string) => new Date(`${day}T${hm}:00+03:00`);
const base = new Date(Date.now() - 6 * 86_400_000).toISOString().slice(0, 10);
const day = (n: number) => new Date(Date.parse(base) + n * 86_400_000).toISOString().slice(0, 10);

describe('özetlerde para birimi', () => {
  let app: INestApplication;
  let db: Client;
  let no = 0;
  const api = (who: SignedUp) => as(app, who.token, who.accountId);
  const setCurrency = (who: SignedUp, currency: string, businessId = who.businessId) => eskiBirimDegisimi(businessId, currency);
  const keyFor = async (who: SignedUp, businessId = who.businessId, branchId = who.branchId) => {
    const src = await api(who).post('/sales-sources').send({ businessId, name: `Kasa ${++no}`, kind: 'API' }).expect(201);
    return (await api(who).post(`/sales-sources/${src.body.id}/keys`).send({ branchId, name: 'Kasa' }).expect(201)).body.key as string;
  };
  const push = (key: string, rows: [day: string, total: number, hm?: string][]) => request(app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${key}`)
    .send({ sales: rows.map(([d, total, hm = '12:00']) => ({ externalId: `o${++no}`, soldAt: at(d, hm).toISOString(), total })) }).expect(200);
  const accessOf = async (who: SignedUp) => ((await app.get(AccessService).load(who.userId, who.accountId)) as { access: Access }).access;
  const notes = async (who: SignedUp, kind: string) => (await db.query('SELECT title, body FROM notifications WHERE account_id = $1 AND kind = $2 ORDER BY created_at', [who.accountId, kind])).rows as { title: string; body: string }[];

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  describe('asistan özeti', () => {
    let C: SignedUp;
    const brief = async (n: number) => {
      const now = at(day(n), '09:00');
      app.get(NotificationsService).now = () => now;
      expect(await app.get(AssistantBriefService).runAccount(C.accountId, now)).toBe(1);
      return (await notes(C, 'ASSISTANT_BRIEF')).at(-1)!.body;
    };
    beforeAll(async () => {
      C = await signup(app, 'Değişen özet');
      await api(C).put('/modules/AI').send({ enabled: true }).expect(200);
      const key = await keyFor(C);
      await push(key, [[day(-8), 1000], [day(-7), 1000], [day(-6), 1000], [day(-1), 600], [day(0), 600]]);
      await setCurrency(C, 'EUR');
      await push(key, [[day(0), 300], [day(1), 100]]);
      app.get(NotificationsService).now = () => at(day(0), '08:00');
      await api(C).put('/notifications/preferences').send({ assistantBrief: { enabled: true, branchId: C.branchId, sendHour: 9, risksOnly: false } }).expect(200);
    });

    it('ayar değişse de satışın kendi birimini yazar', async () => {
      const body = await brief(0);
      expect(body).toContain('Net ciro ₺600,00');
      expect(body).toContain('Geçen hafta ₺1.000,00 (-%40)');
      expect(body).toContain('Ciro düştü');
      expect(body).not.toContain('€');
    });

    it('iki birimli günde ayrı toplam yazar, kıyas ve düşüş önerisi vermez', async () => {
      const body = await brief(1);
      expect(body).toBe('Net ciro €300,00 + ₺600,00 · Fiş sayısı 2 · Ortalama hesap €300,00 + ₺600,00');
    });

    it('geçen hafta başka birimdeyse kıyas ve düşüş önerisi yoktur', async () => {
      expect(await brief(2)).toBe('Net ciro €100,00 · Fiş sayısı 1 · Ortalama hesap €100,00');
    });

    it('cari ve ikramı dışarıda bırakan ortalama da birim başına hesaplanır', async () => {
      await api(C).put('/modules/POS').send({ enabled: true }).expect(200);
      await api(C).put('/pos/settings').send({ businessId: C.businessId, settings: { averageExcludesAccountAndTreat: true } }).expect(200);
      const access = await accessOf(C);
      const row = await app.get(PrismaService).run(access, (tx) => assistantBranchDay(tx, access, day(0), C.branchId));
      expect(row).toMatchObject({ currency: null, net: null, avgBasket: null, receipts: 2,
        currencyTotals: [{ currency: 'EUR', net: 30_000, avgBasket: 30_000 }, { currency: 'TRY', net: 60_000, avgBasket: 60_000 }] });
      const single = await app.get(PrismaService).run(access, (tx) => assistantBranchDay(tx, access, day(-1), C.branchId));
      expect(single).toMatchObject({ currency: 'TRY', net: 60_000, avgBasket: 60_000, currencyTotals: [] });
    });
  });

  describe('franchise günlük raporu', () => {
    let M: SignedUp;
    const branch: Record<string, { businessId: string; branchId: string; key: string }> = {};
    const report = async (d: string) => (await api(M).get('/franchise-daily').query({ day: d }).expect(200)).body;
    beforeAll(async () => {
      M = await signup(app, 'Lira ağı');
      await setBusinessModel(M.accountId, 'FRANCHISE');
      await db.query(`UPDATE branches SET name = 'Lira' WHERE id = $1`, [M.branchId]);
      branch.lira = { businessId: M.businessId, branchId: M.branchId, key: await keyFor(M) };
      for (const [name, currency] of [['Avro', 'EUR'], ['Geçen', 'TRY']]) {
        const businessId = (await api(M).post('/businesses').send({ name: name + ' işletmesi', currency }).expect(201)).body.id;
        const branchId = (await api(M).post('/branches').send({ businessId, name }).expect(201)).body.id;
        branch[name] = { businessId, branchId, key: await keyFor(M, businessId, branchId) };
      }
      await push(branch.lira.key, [[day(-8), 50], [day(-1), 100], [day(0), 100], [day(-7), 100], [day(1), 100], [day(-6), 80]]);
      await push(branch.Avro.key, [[day(-8), 60], [day(-1), 90], [day(0), 90], [day(-7), 60], [day(-6), 60]]);
      await push(branch['Geçen'].key, [[day(-7), 1000]]);
      await setCurrency(M, 'EUR', branch['Geçen'].businessId);
      await push(branch['Geçen'].key, [[day(0), 30]]);
    });

    it('farklı birimler toplanmaz; her birimin toplamı ve kıyası ayrıdır', async () => {
      const r = await report(day(-1));
      expect(r).toMatchObject({ currency: null, currencies: ['EUR', 'TRY'], alertCount: 0, silentCount: 1 });
      expect(r.totals).toEqual({ net: null, receipts: 2, avgBasket: null, discount: null, treat: null, cancelledCount: 0, returnCount: 0, prevNet: null, change: null });
      expect(r.currencyTotals).toEqual([
        { currency: 'EUR', net: 9_000, receipts: 1, avgBasket: 9_000, discount: 0, treat: 0, cancelledCount: 0, cancelledTotal: 0, returnCount: 0, returnTotal: 0, prevNet: 6_000, change: 50 },
        { currency: 'TRY', net: 10_000, receipts: 1, avgBasket: 10_000, discount: 0, treat: 0, cancelledCount: 0, cancelledTotal: 0, returnCount: 0, returnTotal: 0, prevNet: 5_000, change: 100 },
      ]);
      // Tutarlar yan yana konamaz: sıra adadır, pay kendi biriminin içindedir.
      expect(r.rows.map((x: any) => [x.rank, x.branch, x.currency, x.net, x.share])).toEqual([[1, 'Avro', 'EUR', 9_000, 100], [2, 'Geçen', 'EUR', 0, 0], [3, 'Lira', 'TRY', 10_000, 100]]);
      expect(r.rows[0]).toMatchObject({ prevNet: 6_000, change: 50, currencyTotals: [] });
    });

    it('birimi değişen şube geçen haftayla kıyaslanmaz, düşüş uyarısı almaz; ağ toplamı da kıyaslanmaz', async () => {
      const r = await report(day(0));
      const row = r.rows.find((x: any) => x.branch === 'Geçen');
      expect(row).toMatchObject({ currency: 'EUR', net: 3_000, prevNet: null, change: null, alerts: [] });
      expect(r.rows.find((x: any) => x.branch === 'Avro')).toMatchObject({ prevNet: 6_000, change: 50 });
      expect(r.currencyTotals).toEqual([expect.objectContaining({ currency: 'EUR', net: 12_000, prevNet: null, change: null }), expect.objectContaining({ currency: 'TRY', net: 10_000, prevNet: null, change: null })]);
    });

    it('gün tek birimliyse alanlar eskisi gibidir; satışsız şube uyarısını kendi biriminde korur', async () => {
      const r = await report(day(1));
      expect(r).toMatchObject({ currency: 'TRY', currencies: ['TRY'], currencyTotals: [], totals: { net: 10_000, avgBasket: 10_000, prevNet: null, change: null } });
      expect(r.rows[0]).toMatchObject({ branch: 'Lira', net: 10_000, prevNet: 8_000, change: 25, share: 100 });
      expect(r.rows.find((x: any) => x.branch === 'Avro')).toMatchObject({ currency: 'EUR', net: 0, prevNet: 6_000, alerts: ['Satış yok'] });
    });

    it('e-posta bölümü her şubeyi kendi birimiyle yazar', async () => {
      const draft = { name: 'Ağ', sections: ['franchise'], frequency: 'DAILY', sendHour: 8, memberIds: [], emails: ['merkez@ornek.test'] } as any;
      const { text } = await app.get(ReportSubscriptionsService).previewDraft(await accessOf(M), draft, at(day(1), '12:00'));
      expect(text).toContain('  Lira · 100,00 TL · 1 · 100,00 TL · 80,00 TL · +25% · —');
      expect(text).toContain('  Avro · 0,00 EUR · 0 · 0,00 EUR · 60,00 EUR · -100% · Satış yok');
    });
  });

  describe('ciro hedefi', () => {
    let E: SignedUp;
    let C: SignedUp;
    const svc = () => app.get(SalesTargetsService);
    const target = (who: SignedUp) => api(who).put(`/sales-targets/${who.branchId}`)
      .send({ dailyAmounts: Array(7).fill(200), alertEnabled: true, checkHour: 9, openHour: 9, closeHour: 23, intradayEnabled: true, intradayFromHour: 13 }).expect(200);
    beforeAll(async () => {
      E = await signup(app, 'Avro hedef');
      C = await signup(app, 'Karışık hedef');
      await setCurrency(E, 'EUR');
      await push(await keyFor(E), [[day(0), 100], [day(1), 20, '10:00']]);
      const key = await keyFor(C);
      await push(key, [[day(0), 150], [day(1), 20, '10:00'], [day(2), 250]]);
      await setCurrency(C, 'EUR');
      await push(key, [[day(0), 100], [day(3), 250]]);
      for (const who of [E, C]) await target(who);
    });

    it('avro işletmesinin bildirimi avro yazar', async () => {
      expect(await svc().checkAccount(E.accountId, at(day(1), '09:30'))).toMatchObject([{ status: 'MISSED', notified: 1 }]);
      expect((await notes(E, 'SALES_TARGET_MISSED'))[0].body).toBe('Net ciro 100 EUR, hedef 200 EUR (%50).');
      expect(await svc().checkIntraday(E.accountId, at(day(1), '22:00'))).toMatchObject([{ kind: 'BEHIND_TARGET', notified: 1 }]);
      const [{ body }] = await notes(E, 'SALES_BEHIND_TARGET');
      expect(body).toContain('net ciro 20 EUR');
      expect(body).toContain('Günlük hedef 200 EUR.');
      expect(body).not.toContain('TL');
    });

    it('hedefle aynı birimde olmayan ya da karışık gün ne tutmuş ne kaçmış sayılır', async () => {
      // 150 TL + 100 EUR: toplanırsa 200'lük hedef tutmuş görünürdü. Üçüncü gün yalnız eski birimdedir.
      for (const n of [1, 3]) expect(await svc().checkAccount(C.accountId, at(day(n), '09:30'))).toEqual([]);
      expect(await svc().checkIntraday(C.accountId, at(day(1), '22:00'))).toEqual([]);
      const [view] = (await api(C).get('/sales-targets').expect(200)).body;
      expect(view).toMatchObject({ recent: [], alerts: [] });
      expect(await notes(C, 'SALES_TARGET_MISSED')).toEqual([]);
      // Önceki birimde kaydedilmiş sonuç yeni birimle yan yana gösterilmez.
      await db.query(`INSERT INTO branch_sales_target_results (id, account_id, branch_id, day, target, net, receipts, status)
        VALUES (gen_random_uuid(), $1, $2, $3::date, 20000, 25000, 1, 'MET')`, [C.accountId, C.branchId, day(2)]);
      expect((await api(C).get('/sales-targets').expect(200)).body).toMatchObject([{ currency: 'EUR', recent: [] }]);
      // Yeni birimin ilk tam gününden sonra kontrol sürer.
      expect(await svc().checkAccount(C.accountId, at(day(4), '09:30'))).toMatchObject([{ status: 'MET' }]);
    });
  });
});
