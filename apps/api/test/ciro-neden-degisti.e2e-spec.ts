/** Ciro neden değişti (docs/sozlesme/ciro-neden-degisti.md). */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { AccessService } from '../src/access/access.service';
import { OverviewService } from '../src/overview/overview.service';
import { RevenueWhyService } from '../src/sales/revenue-why.service';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const DAY = 86_400_000;
const now = Date.now();
/** `days` gün önce, İstanbul öğleni. */
const noon = (days: number) => `${new Date(now + 3 * 3_600_000 - days * DAY).toISOString().slice(0, 10)}T09:00:00Z`;
const dayOf = (days: number) => noon(days).slice(0, 10);

describe('ciro neden değişti', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let ikinci: string;
  let mudur: string;
  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const why = async (q: string, p: { token: string } = A) => (await api(p).get(`/sales/why?${q}`).expect(200)).body;

  async function push(branchId: string, sales: object[]) {
    const src = await api(A).post('/sales-sources').send({ businessId: A.businessId, name: `Kasa ${branchId.slice(0, 4)}`, kind: 'API' }).expect(201);
    const key = (await api(A).post(`/sales-sources/${src.body.id}/keys`).send({ branchId, name: 'Kasa' }).expect(201)).body.key as string;
    const r = await request(app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${key}`).send({ sales }).expect(200);
    expect(r.body).toMatchObject({ created: sales.length });
  }
  const sale = (id: string, soldAt: string, lines: [string, number, number][], extra: object = {}) => ({
    externalId: id, soldAt, total: lines.reduce((s, [, q, p]) => s + q * p, 0), channel: 'Salon', items: lines.map(([name, quantity, unitPrice]) => ({ name, quantity, unitPrice, total: quantity * unitPrice })), ...extra,
  });

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Neden Kafe');
    B = await signup(app, 'Öbür Kafe');
    ikinci = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'İkinci' }).expect(201)).body.id;
    const role = (await api(A).get('/roles').expect(200)).body.find((r: { name: string }) => r.name === 'Şube Müdürü');
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('neden'), roleId: role.id, units: [{ branchId: ikinci }] }).expect(201);
    mudur = (await request(app.getHttpServer()).post('/invitations/accept').send({ token: inv.body.token, fullName: 'Müdür', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200)).body.accessToken;
    // Geçen hafta (9 gün önce): merkez 4 fiş × 200, ikinci 1 fiş 100. Bu hafta (2 gün önce): merkez 2 fiş × 250, ikinci yok.
    await push(A.branchId, [
      ...[1, 2, 3, 4].map((n) => sale(`G${n}`, noon(9), [['Latte', 1, 80], ['Tost', 1, 120]])),
      sale('B1', noon(2), [['Latte', 1, 80], ['Kek', 1, 170]]),
      sale('B2', noon(2), [['Latte', 1, 80], ['Kek', 1, 170]], { channel: 'Paket' }),
      sale('IPTAL', noon(2), [['Tost', 1, 120]], { status: 'CANCELLED' }),
      sale('IADE', noon(2), [['Latte', 1, 80]], { type: 'RETURN' }),
    ]);
    await push(ikinci, [sale('I1', noon(9), [['Latte', 1, 100]])]);
  });
  afterAll(() => app.close());

  it('farkı fiş, sepet ve iadeye böler; şube, kanal, saat ve ürün dökümü farkı verir', async () => {
    const r = await why(`from=${dayOf(2)}&to=${dayOf(2)}`);
    expect(r).toMatchObject({ compare: 'week', comparable: true, currency: 'TRY', previous: { from: dayOf(9), to: dayOf(9) } });
    const x = r.result;
    expect(x.before).toMatchObject({ net: 90_000, gross: 90_000, returns: 0, receipts: 5, avgBasket: 18_000, days: 1, itemsPerReceipt: 1.8 });
    expect(x.after).toMatchObject({ net: 42_000, gross: 50_000, returns: 8_000, receipts: 2, avgBasket: 25_000, cancelled: 12_000, itemsPerReceipt: 2 });
    expect(x.diff).toBe(-48_000);
    // 3 fiş az × ortalama 215; 3,5 fişte 70 fazla; 80 iade.
    expect(x.split).toEqual({ receipts: -64_500, basket: 24_500, returns: -8_000 });
    for (const k of ['branches', 'channels', 'hours']) expect(x[k].items.reduce((s: number, i: { diff: number }) => s + i.diff, x[k].rest.diff)).toBe(-48_000);
    expect(x.branches.items.map((i: { name: string; diff: number }) => [i.name, i.diff])).toEqual([[expect.any(String), -38_000], ['İkinci', -10_000]]);
    expect(x.channels.items.map((i: { name: string; before: number; after: number }) => [i.name, i.before, i.after])).toEqual([['Salon', 90_000, 17_000], ['Paket', 0, 25_000]]);
    expect(x.hours.items).toEqual([{ key: '12', name: null, before: 90_000, after: 42_000, diff: -48_000 }]);
    expect(x.products.items.map((i: { name: string; diff: number; beforeQty: number; afterQty: number }) => [i.name, i.diff, i.beforeQty, i.afterQty])).toEqual([['Tost', -48_000, 4, 0], ['Kek', 34_000, 0, 2], ['Latte', -34_000, 5, 1]]);
    expect(x.hints).toEqual({ laterSales: 0, fewerDays: [{ branchId: ikinci, name: 'İkinci', before: 1, after: 0 }] });
  });

  it('özetin rakamlarıyla aynıdır; süren günde kıyas aynı saatte kesilir', async () => {
    const q = `from=${dayOf(8)}&to=${dayOf(0)}`;
    const sum = (await api(A).get(`/sales/summary?${q}&compare=previous`).expect(200)).body;
    const x = await why(`${q}&compare=previous`);
    expect(x.previous).toEqual({ from: dayOf(17), to: dayOf(9) });
    expect([x.result.after.net, x.result.before.net]).toEqual([sum.totals.net, sum.compare.totals.net]);
    // Geçen haftanın bu saatinden sonraki fiş. Gece yarısına denk gelirse ertesi iş gününe düşer, o zaman kıyasta hiç yoktur.
    const later = new Date(now - 7 * DAY + 20 * 60_000);
    const local = (t: Date) => new Date(t.getTime() + 3 * 3_600_000).toISOString().slice(0, 10);
    const net = local(later) === dayOf(7) ? 30_000 : 0;
    await push(A.branchId, [sale('SONRA', later.toISOString(), [['Latte', 1, 300]])]);
    const day = `from=${dayOf(0)}&to=${dayOf(0)}`;
    const full = (await why(day)).result;
    expect([full.before.net, full.hints.laterSales]).toEqual([net, net]);
    const cut = (await why(`${day}&sameTime=1`)).result;
    expect([cut.before.net, cut.hints.laterSales]).toEqual([0, 0]);
  });

  it('ana sayfa gibi yalnız açık şubeleri sayar; iki işletmede aynı ürün ayrı satırdır', async () => {
    const biz = (await api(A).post('/businesses').send({ name: 'İkinci İşletme' }).expect(201)).body.id;
    const sube = (await api(A).post('/branches').send({ businessId: biz, name: 'Kapanan' }).expect(201)).body.id;
    const src = await api(A).post('/sales-sources').send({ businessId: biz, name: 'Kasa 2', kind: 'API' }).expect(201);
    const key = (await api(A).post(`/sales-sources/${src.body.id}/keys`).send({ branchId: sube, name: 'Kasa' }).expect(201)).body.key;
    await request(app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${key}`).send({ sales: [sale('K1', noon(2), [['Latte', 1, 90]])] }).expect(200);
    const day = `from=${dayOf(2)}&to=${dayOf(2)}`;
    const names = (r: { result: { products: { items: { name: string; diff: number }[] } } }) => r.result.products.items.filter((i) => i.name.startsWith('Latte')).map((i) => [i.name, i.diff]);
    const both = await why(day);
    expect(both.result.after.net).toBe(51_000);
    expect(names(both).sort()).toEqual([['Latte · Neden Kafe', -34_000], ['Latte · İkinci İşletme', 9_000]].sort());
    await api(A).post(`/branches/${sube}/archive`).send({}).expect((r) => expect([200, 201]).toContain(r.status));
    expect((await why(day)).result.after.net).toBe(51_000);
    expect((await why(`${day}&open=1`)).result.after.net).toBe(42_000);
  });

  it('kapanış saati farklı şubelerde gece 01.00 kıyası ana sayfadaki kartla aynıdır', async () => {
    const C = await signup(app, 'Gece Kafe');
    const c = api(C, C);
    const erken = (await c.post('/branches').send({ businessId: C.businessId, name: 'Erken' }).expect(201)).body.id;
    const db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    await db.query('UPDATE branches SET day_cutoff_hour = 4 WHERE id = $1', [C.branchId]).finally(() => db.end());
    const src = (await c.post('/sales-sources').send({ businessId: C.businessId, name: 'Kasa', kind: 'API' }).expect(201)).body.id;
    // `gece`: iki gün önce İstanbul 01.00. Merkezin günü bir önceki takvim günüdür.
    const gece = new Date(Date.parse(`${dayOf(2)}T00:00:00Z`) - 2 * 3_600_000);
    const at = (days: number, hours: number) => new Date(gece.getTime() - days * DAY + hours * 3_600_000).toISOString();
    for (const [branchId, sales] of [
      [C.branchId, [sale('m1', at(0, -5), [['Çay', 1, 500]]), sale('m2', at(7, -5), [['Çay', 1, 450]]), sale('m3', at(7, 1), [['Çay', 1, 70]]), sale('m4', at(7, 12), [['Çay', 1, 4000]])]],
      [erken, [sale('e1', at(0, -0.5), [['Çay', 1, 40]]), sale('e2', at(7, -0.5), [['Çay', 1, 30]]), sale('e3', at(7, 10), [['Çay', 1, 900]])]],
    ] as [string, object[]][]) {
      const key = (await c.post(`/sales-sources/${src}/keys`).send({ branchId, name: 'Kasa' }).expect(201)).body.key;
      await request(app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${key}`).send({ sales }).expect(200);
    }
    const loaded = await app.get(AccessService).load(C.userId, C.accountId);
    if (!loaded.ok) throw new Error('Yetki okunamadı.');
    const { access } = loaded;
    for (const q of [{}, { day: dayOf(2) }, { branchId: C.branchId }, { branchId: erken }]) {
      const card = await app.get(OverviewService).daily(access, q, gece);
      const total = card.sales!.total;
      const w = await app.get(RevenueWhyService).why(access, { from: card.day, to: card.day, sameTime: '1', open: '1', ...('branchId' in q ? { branchId: q.branchId } : {}), ...('day' in q ? {} : { ownDay: '1' }) }, gece);
      expect([q, w.result!.after.net, w.result!.before.net]).toEqual([q, total.day.net, total.lastWeekSameTime!.net]);
    }
    const all = await app.get(RevenueWhyService).why(access, { from: dayOf(2), to: dayOf(2), sameTime: '1', ownDay: '1' }, gece);
    expect([all.result!.before.net, all.result!.after.net]).toEqual([48_000, 54_000]);
    const later = await app.get(RevenueWhyService).why(access, { from: dayOf(2), to: dayOf(2), ownDay: '1' }, gece);
    expect([later.result!.before.net, later.result!.hints.laterSales]).toEqual([145_000, 97_000]);
  });

  it('şube yetkilisi yalnız kendi şubesini görür; başka hesap ve bozuk istek kapalı', async () => {
    const m = await why(`from=${dayOf(2)}&to=${dayOf(2)}`, { token: mudur });
    expect(m.result.diff).toBe(-10_000);
    expect(m.result.split).toEqual({ receipts: -10_000, basket: 0, returns: 0 });
    await api({ token: mudur }).get(`/sales/why?branchId=${A.branchId}`).expect(403);
    await api(B, B).get(`/sales/why?branchId=${A.branchId}`).expect(404);
    await api(A).get('/sales/why?compare=dun').expect(400);
  });
});
