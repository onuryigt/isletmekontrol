/**
 * Satış kırılımları: haftanın günü × saat yoğunluğu, garsona göre satış,
 * KDV dökümü, indirim; ürün ayrıntısı; fiş arama ve fişteki garson/KDV.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const DAY = 86_400_000;
const at = (days: number, hour: number, minute = 0) => {
  const d = new Date(Date.now() + days * DAY);
  d.setUTCHours(hour, minute, 0, 0);
  return d.toISOString();
};
/** İstanbul saatine göre ISO haftanın günü (1 = Pazartesi). */
const isoDow = (iso: string) => {
  const local = new Date(Date.parse(iso) + 3 * 3_600_000);
  return ((local.getUTCDay() + 6) % 7) + 1;
};

describe('satış kırılımları', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let ownerMembership: string;
  let mgrToken: string;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const push = (key: string) => request(app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${key}`);

  async function keyFor(branchId: string) {
    const src = await api(A).post('/sales-sources').send({ businessId: A.businessId, name: `Kasa ${branchId.slice(0, 4)}`, kind: 'API' }).expect(201);
    return (await api(A).post(`/sales-sources/${src.body.id}/keys`).send({ branchId, name: 'Kasa' }).expect(201)).body.key as string;
  }

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Kırılım Kafe');
    B = await signup(app, 'Öbür Hesap');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    ownerMembership = (await db.query('SELECT id FROM memberships WHERE account_id = $1 LIMIT 1', [A.accountId])).rows[0].id;

    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === 'Şube Müdürü');
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('kirilim'), roleId: role.id, units: [{ branchId: kadikoyId }] }).expect(201);
    mgrToken = (
      await request(app.getHttpServer())
        .post('/invitations/accept')
        .send({ token: inv.body.token, fullName: 'Müdür Kadıköy', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
        .expect(200)
    ).body.accessToken;

    const merkez = await keyFor(A.branchId);
    const kadikoy = await keyFor(kadikoyId);
    await push(merkez)
      .send({
        sales: [
          {
            externalId: 'M1',
            receiptNo: '1001',
            soldAt: at(-1, 6),
            total: 220,
            discountTotal: 20,
            staff: { id: 'G1', name: 'Ali Garson' },
            items: [
              { name: 'Latte', quantity: 2, unitPrice: 60, total: 110, taxRate: 10, category: 'Kahve' },
              { name: 'Tost', quantity: 1, unitPrice: 120, total: 110, taxRate: 20, category: 'Yemek' },
            ],
            payments: [{ method: 'CARD', amount: 220 }],
          },
          {
            externalId: 'M2',
            receiptNo: '1002',
            soldAt: at(-1, 6, 30),
            total: 55,
            staff: { name: 'Veli' },
            items: [{ name: 'Latte', quantity: 1, unitPrice: 55, taxRate: 10 }],
            payments: [{ method: 'CASH', amount: 55 }],
          },
          {
            externalId: 'M3',
            receiptNo: '1003',
            soldAt: at(-2, 12),
            total: 40,
            items: [{ name: 'Su', quantity: 2, unitPrice: 20 }],
          },
          { externalId: 'M4', receiptNo: '1004', soldAt: at(-2, 13), total: -55, type: 'RETURN', staff: { id: 'G1', name: 'Ali Garson' }, items: [{ name: 'Latte', quantity: 1, unitPrice: 55, taxRate: 10 }] },
          { externalId: 'M5', receiptNo: '1005', soldAt: at(-2, 14), total: 999, status: 'CANCELLED', items: [{ name: 'Latte', quantity: 9, unitPrice: 111, taxRate: 10 }] },
          { externalId: 'OLD', receiptNo: '900', soldAt: at(-40, 9), total: 50, items: [{ name: 'Latte', quantity: 1, unitPrice: 50, taxRate: 10 }] },
        ],
      })
      .expect(200);
    await push(kadikoy)
      .send({ sales: [{ externalId: 'K1', receiptNo: '7001', soldAt: at(-1, 8), total: 66, items: [{ name: 'Latte', quantity: 1, unitPrice: 66, taxRate: 10 }] }] })
      .expect(200);
    // Ali Garson hesap sahibine eşlenmiş sayılır (eşleme ekranının yaptığı gibi).
    await db.query(`UPDATE sales SET staff_membership_id = $1 WHERE account_id = $2 AND staff_name = 'Ali Garson'`, [ownerMembership, A.accountId]);
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('yoğunluk: haftanın günü × saat, gün başına ortalama', async () => {
    const res = await api(A).get('/sales/breakdown').expect(200);
    const b = res.body;
    const cell = b.heatmap.find((c: any) => c.weekday === isoDow(at(-1, 6)) && c.hour === 9);
    expect(cell).toMatchObject({ net: 27500, receipts: 2 });
    expect(b.weekdays).toHaveLength(7);
    expect(b.weekdays[0].label).toBe('Pazartesi');
    expect(b.weekdays.reduce((s: number, w: any) => s + w.net, 0)).toBe(27500 + 4000 - 5500 + 6600);
    const wd = b.weekdays.find((w: any) => w.weekday === isoDow(at(-1, 6)));
    expect(wd.days).toBeGreaterThanOrEqual(4);
    expect(wd.avgNet).toBe(Math.round(wd.net / wd.days));
  });

  it('garson: eşlenen kişi adıyla, eşlenmemiş kasa adıyla, bilgisiz fişler en sonda', async () => {
    const b = (await api(A).get('/sales/breakdown').expect(200)).body;
    const names = b.staff.map((r: any) => r.name);
    expect(names[names.length - 1]).toBe('Garson bilgisi yok');
    const owner = b.staff.find((r: any) => r.membershipId === ownerMembership);
    expect(owner).toMatchObject({ mapped: true, net: 22000 - 5500, receipts: 1, avgBasket: 22000, itemsPerReceipt: 3, discount: 2000 });
    expect(b.staff.find((r: any) => r.name === 'Veli')).toMatchObject({ mapped: false, membershipId: null, net: 5500, receipts: 1 });
    expect(b.staff.find((r: any) => r.name === 'Garson bilgisi yok')).toMatchObject({ net: 4000 + 6600, receipts: 2 });
    expect(b.staff.reduce((s: number, r: any) => s + r.share, 0)).toBeCloseTo(100, 0);
  });

  it('KDV dökümü ve indirim', async () => {
    const b = (await api(A).get('/sales/breakdown').expect(200)).body;
    const by = Object.fromEntries(b.tax.map((t: any) => [t.label, t]));
    expect(by['%10']).toEqual({ rateBp: 1000, label: '%10', gross: 11000 + 5500 - 5500 + 6600, base: 16000, tax: 1600 });
    expect(by['%20']).toMatchObject({ gross: 11000, base: 9167, tax: 1833 });
    expect(by['Oranı bilinmiyor']).toMatchObject({ gross: 4000, base: null, tax: null });
    expect(b.taxTotals).toEqual({ gross: 17600 + 11000 + 4000, base: 16000 + 9167, tax: 1600 + 1833, unknownGross: 4000, unknownLines: 4000 });
    expect(b.discount).toEqual({ total: 2000, receipts: 1, rate: Math.round((2000 / (22000 + 5500 + 4000 + 6600 + 2000)) * 1000) / 10 });
  });

  it('ürün ayrıntısı: dönem, önceki dönem, şubeler, saatler, garsonlar, payı', async () => {
    const res = await api(A).get('/sales/product').query({ name: 'Latte' }).expect(200);
    const p = res.body;
    expect(p).toMatchObject({ name: 'Latte', category: 'Kahve', quantity: 2 + 1 - 1 + 1, revenue: 11000 + 5500 - 5500 + 6600, receipts: 3 });
    expect(p.avgPrice).toBe(Math.round(17600 / 3));
    expect(p.days).toHaveLength(30);
    expect(p.days.reduce((s: number, d: any) => s + d.revenue, 0)).toBe(17600);
    expect(p.hours.find((h: any) => h.hour === 9).quantity).toBe(3);
    expect(p.branches.map((r: any) => [r.branchName, r.revenue])).toEqual([
      [expect.any(String), 11000],
      ['Kadıköy', 6600],
    ]);
    expect(p.staff.find((s: any) => s.membershipId === ownerMembership)).toMatchObject({ mapped: true, quantity: 1, revenue: 5500 });
    expect(p.receiptShare).toBe(75);
    expect(p.revenueShare).toBe(Math.round((17600 / 32600) * 1000) / 10);
    // Önceki 30 gün: 40 gün önceki fiş oraya düşer.
    expect(p.previous).toEqual({ quantity: 1, revenue: 5000 });
    expect(p.change).toEqual({ quantity: 200, revenue: 252 });
    const none = await api(A).get('/sales/product').query({ name: 'Olmayan' }).expect(200);
    expect(none.body).toMatchObject({ quantity: 0, revenue: 0, receipts: 0 });
    await api(A).get('/sales/product').expect(400);
  });

  it('fiş arama, listede ve ayrıntıda garson ve KDV', async () => {
    const found = await api(A).get('/sales?kind=ALL&q=100').expect(200);
    expect(found.body.rows.map((r: any) => r.receiptNo).sort()).toEqual(['1001', '1002', '1003', '1004', '1005']);
    const one = await api(A).get('/sales?kind=ALL&q=1001').expect(200);
    expect(one.body.total).toBe(1);
    expect(one.body.rows[0].staffName).toBe((await db.query('SELECT full_name FROM users WHERE id = $1', [A.userId])).rows[0].full_name);
    const veli = (await api(A).get('/sales?kind=ALL&q=1002').expect(200)).body.rows[0];
    expect(veli.staffName).toBe('Veli');
    const d = await api(A).get(`/sales/${one.body.rows[0].id}`).expect(200);
    expect(d.body).toMatchObject({ staffMapped: true, discountTotal: 2000 });
    // Fiş ayrıntısı satır sırası taahhüt etmez. Ürün ve KDV çiftlerini tekrarlarıyla karşılaştır.
    expect(d.body.items.map((i: any) => [i.name, i.taxRateBp]).sort()).toEqual([
      ['Latte', 1000],
      ['Tost', 2000],
    ]);
  });

  it('CSV: garson ve KDV tabloları', async () => {
    const staff = await api(A).get('/sales/export?table=staff').expect(200);
    expect(staff.text).toContain('Fiş başına ürün');
    expect(staff.text).toContain('Veli;Hayır;55;');
    const tax = await api(A).get('/sales/export?table=tax').expect(200);
    expect(tax.text).toContain('%20;110;91,67;18,33');
  });

  it('şube müdürü yalnızca kendi şubesini görür; başka hesap göremez', async () => {
    const m = (await api({ token: mgrToken }).get('/sales/breakdown').expect(200)).body;
    expect(m.staff).toEqual([expect.objectContaining({ name: 'Garson bilgisi yok', net: 6600 })]);
    const mp = (await api({ token: mgrToken }).get('/sales/product').query({ name: 'Latte' }).expect(200)).body;
    expect(mp.branches).toEqual([expect.objectContaining({ branchName: 'Kadıköy', revenue: 6600 })]);
    await api({ token: mgrToken }).get(`/sales/breakdown?branchId=${A.branchId}`).expect(403);
    const other = (await api(B, B).get('/sales/breakdown').expect(200)).body;
    expect(other.staff).toEqual([]);
    expect(other.heatmap).toEqual([]);
    await api(B, B).get(`/sales/breakdown?branchId=${A.branchId}`).expect(404);
  });
});
