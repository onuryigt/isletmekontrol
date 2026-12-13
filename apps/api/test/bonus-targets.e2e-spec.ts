/**
 * Hedef türleri (38. aşama, P36): ürün, kategori ve ödeme tipi satış hedefi;
 * serbest tarih aralığı, kişiler, kademeli ödül; aktif / geçmiş / silinen
 * ayrımı ve geri alma; kurallar, hesaplar arası ayrım, modül kilidi.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const DAY = 86_400_000;
const today = new Date();
today.setUTCHours(0, 0, 0, 0);
const day = (n: number) => new Date(today.getTime() + n * DAY).toISOString().slice(0, 10);
/** n gün önce/sonra, UTC saat (İstanbul = UTC+3). */
const at = (n: number, hour: number) => new Date(today.getTime() + n * DAY + hour * 3_600_000).toISOString();

interface Person {
  token: string;
  membershipId: string;
}

describe('hedef türleri', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let s1: Person;
  let s2: Person;
  let productPlanId: string;
  let categoryPlanId: string;
  let paymentPlanId: string;
  let pastPlanId: string;
  let saleNo = 0;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const member = (body: any, p: Person) => body.members.find((m: any) => m.membershipId === p.membershipId);
  const base = () => ({ businessId: A.businessId, branchId: A.branchId, kind: 'TARGET', attribution: 'BRANCH', period: 'CUSTOM', startsOn: day(-10), endsOn: day(5) });

  async function invite(name: string): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === 'Personel');
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('hedef'), roleId: role.id, units: [{ branchId: A.branchId }] }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Hedef Kafe');
    B = await signup(app, 'Başka Hesap');
    s1 = await invite('Ayşe Hedef');
    s2 = await invite('Burak Hedef');
    await api(A).put('/modules/BONUS').send({ enabled: true }).expect(200);
    await api(B, B).put('/modules/BONUS').send({ enabled: true }).expect(200);
    const src = await api(A).post('/sales-sources').send({ businessId: A.businessId, name: 'Kasa', kind: 'API' }).expect(201);
    const key = await api(A).post(`/sales-sources/${src.body.id}/keys`).send({ branchId: A.branchId, name: 'Kasa 1' }).expect(201);
    const sales = [
      // Aralık içinde: 3 latte (300), 2 tost (700); nakit 400, kart 600.
      {
        soldAt: at(-3, 10), total: 1000,
        items: [{ name: 'Latte', category: 'İçecek', quantity: 3, unitPrice: 100 }, { name: 'Tost', category: 'Yemek', quantity: 2, unitPrice: 350 }],
        payments: [{ method: 'Nakit', amount: 400 }, { method: 'Kredi Kartı', amount: 600 }],
      },
      // Aralık içinde: 1 çay (50) ve bir ikram latte (hedefe girmez); tamamı kart.
      {
        soldAt: at(-2, 10), total: 50,
        items: [{ name: 'Çay', category: 'İçecek', quantity: 1, unitPrice: 50 }, { name: 'Latte', category: 'İçecek', quantity: 1, unitPrice: 100, treat: true }],
        payments: [{ method: 'Kredi Kartı', amount: 50 }],
      },
      // İade: 1 latte geri; nakit iade.
      { soldAt: at(-1, 10), total: 100, type: 'RETURN', items: [{ name: 'Latte', category: 'İçecek', quantity: 1, unitPrice: 100 }], payments: [{ method: 'Nakit', amount: 100 }] },
      // İptal ve aralık dışı satışlar sayılmaz.
      { soldAt: at(-2, 12), total: 900, status: 'CANCELLED', items: [{ name: 'Latte', category: 'İçecek', quantity: 9, unitPrice: 100 }], payments: [{ method: 'Nakit', amount: 900 }] },
      { soldAt: at(-20, 10), total: 500, items: [{ name: 'Latte', category: 'İçecek', quantity: 5, unitPrice: 100 }], payments: [{ method: 'Nakit', amount: 500 }] },
    ];
    await request(app.getHttpServer())
      .post('/integrations/sales')
      .set('Authorization', `Bearer ${key.body.key}`)
      .send({ sales: sales.map((s) => ({ externalId: `h${++saleNo}`, ...s })) })
      .expect(200);
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('kurallar: tür, eşleşme listesi ve tarih aralığı denetlenir', async () => {
    const tiers = [{ min: 1, rate: 5 }];
    const bad = (body: object) => api(A).post('/bonus/plans').send({ ...base(), name: 'Hatalı', tiers, ...body }).expect(400);
    expect((await bad({ targetScope: 'PRODUCT', metric: 'REVENUE' })).body.message).toMatch(/en az bir ürün/);
    expect((await bad({ targetScope: 'CATEGORY', metric: 'QUANTITY' })).body.message).toMatch(/en az bir kategori/);
    expect((await bad({ targetScope: 'PAYMENT', metric: 'REVENUE' })).body.message).toMatch(/en az bir ödeme tipi/);
    await bad({ targetScope: 'PAYMENT', metric: 'REVENUE', paymentMethods: ['HAVALE'] });
    expect((await bad({ targetScope: 'PAYMENT', metric: 'QUANTITY', paymentMethods: ['CASH'] })).body.message).toMatch(/ciro ya da fiş/);
    expect((await bad({ targetScope: 'ALL', metric: 'QUANTITY' })).body.message).toMatch(/ürün ya da kategori/);
    expect((await bad({ metric: 'REVENUE', startsOn: undefined })).body.message).toMatch(/başlangıç ve bitiş/);
    expect((await bad({ metric: 'REVENUE', startsOn: day(5), endsOn: day(-5) })).body.message).toMatch(/başlangıçtan önce/);
    expect((await bad({ metric: 'REVENUE', startsOn: day(-400), endsOn: day(5) })).body.message).toMatch(/en fazla 366 gün/);
    const points = await api(A)
      .post('/bonus/plans')
      .send({ ...base(), kind: 'POINTS', name: 'Puan', pointsPerTask: 5, rewards: [{ points: 10, label: 'Kahve' }] })
      .expect(400);
    expect(points.body.message).toMatch(/haftalık ya da aylık/);
  });

  it('ürün hedefi: seçilen kişiler, adet ve kademeli ödül; ikram ve iptal sayılmaz', async () => {
    const res = await api(A)
      .post('/bonus/plans')
      .send({
        ...base(), name: 'Latte kampanyası', targetScope: 'PRODUCT', metric: 'QUANTITY', productMatch: ['latte'], memberIds: [s1.membershipId],
        tiers: [{ min: 1, max: 2, rate: 5 }, { min: 2, rate: 10, fixed: 50 }],
      })
      .expect(201);
    productPlanId = res.body.id;
    expect(res.body).toMatchObject({ period: 'CUSTOM', periodLabel: 'Tarih aralığı', targetScope: 'PRODUCT', targetScopeLabel: 'Ürün satış hedefi', startsOn: day(-10), endsOn: day(5), state: 'ACTIVE' });
    const r = await api(A).get(`/bonus/plans/${productPlanId}/results`).expect(200);
    expect(r.body.period).toMatchObject({ start: day(-10), end: day(5), ended: false, current: true });
    expect(r.body.previous).toBeNull();
    expect(r.body.next).toBeNull();
    expect(r.body.members).toHaveLength(1);
    // 3 latte satış - 1 iade = 2 adet → ikinci kademe: 2 × 10 TL + 50 TL.
    expect(member(r.body, s1)).toMatchObject({ value: 2, tierIndex: 1, amount: 70 });
    // Ürün cirosu: aynı ürünün kalem tutarı (300 - 100 = 200 TL), yüzde 10.
    const rev = await api(A)
      .post('/bonus/plans')
      .send({ ...base(), name: 'Latte cirosu', targetScope: 'PRODUCT', metric: 'REVENUE', productMatch: ['Latte'], tiers: [{ min: 100, rate: 10 }] })
      .expect(201);
    const rr = await api(A).get(`/bonus/plans/${rev.body.id}/results`).expect(200);
    expect(member(rr.body, s1)).toMatchObject({ value: 200, amount: 20 });
    expect(member(rr.body, s2)).toMatchObject({ value: 200, amount: 20 });
  });

  it('kategori hedefi: kategorideki kalemlerin adedi ve cirosu', async () => {
    const res = await api(A)
      .post('/bonus/plans')
      .send({ ...base(), name: 'İçecek hedefi', targetScope: 'CATEGORY', metric: 'QUANTITY', categoryMatch: ['içecek'], tiers: [{ min: 1, rate: 2 }] })
      .expect(201);
    categoryPlanId = res.body.id;
    expect(res.body).toMatchObject({ targetScope: 'CATEGORY', categoryMatch: ['içecek'], productMatch: [] });
    const r = await api(A).get(`/bonus/plans/${categoryPlanId}/results`).expect(200);
    // 3 latte + 1 çay - 1 iade latte = 3 adet (ikram latte sayılmaz) → 3 × 2 TL.
    expect(member(r.body, s1)).toMatchObject({ value: 3, amount: 6 });
    const upd = await api(A).put(`/bonus/plans/${categoryPlanId}`).send({ metric: 'REVENUE', targetScope: 'CATEGORY', categoryMatch: ['Yemek'], tiers: [{ min: 100, rate: 10 }] }).expect(200);
    expect(upd.body).toMatchObject({ metric: 'REVENUE', targetScope: 'CATEGORY', categoryMatch: ['Yemek'] });
    const r2 = await api(A).get(`/bonus/plans/${categoryPlanId}/results`).expect(200);
    expect(member(r2.body, s2)).toMatchObject({ value: 700, amount: 70 });
  });

  it('ödeme tipi hedefi: seçilen tiplerle ödenen tutar ve fiş sayısı', async () => {
    const res = await api(A)
      .post('/bonus/plans')
      .send({ ...base(), name: 'Nakit hedefi', targetScope: 'PAYMENT', metric: 'REVENUE', paymentMethods: ['CASH'], tiers: [{ min: 100, rate: 1, fixed: 25 }] })
      .expect(201);
    paymentPlanId = res.body.id;
    expect(res.body).toMatchObject({ targetScope: 'PAYMENT', targetScopeLabel: 'Ödeme tipi hedefi', paymentMethods: ['CASH'] });
    const r = await api(A).get(`/bonus/plans/${paymentPlanId}/results`).expect(200);
    // Nakit: 400 - 100 iade = 300 TL → yüzde 1 + 25 TL.
    expect(member(r.body, s1)).toMatchObject({ value: 300, amount: 28 });
    const cards = await api(A)
      .post('/bonus/plans')
      .send({ ...base(), name: 'Kartlı fiş', targetScope: 'PAYMENT', metric: 'RECEIPTS', paymentMethods: ['CARD', 'MEAL_CARD'], tiers: [{ min: 1, rate: 3 }] })
      .expect(201);
    const rc = await api(A).get(`/bonus/plans/${cards.body.id}/results`).expect(200);
    expect(member(rc.body, s1)).toMatchObject({ value: 2, amount: 6 });
  });

  it('personel kendi hedefini türü ve aralığıyla görür; seçilmeyen kişi görmez', async () => {
    const mine = await api(s1).get('/bonus/my').expect(200);
    const p = mine.body.plans.find((x: any) => x.id === productPlanId);
    expect(p).toMatchObject({ period: 'CUSTOM', targetScope: 'PRODUCT', productMatch: ['latte'], history: [] });
    expect(p.current).toMatchObject({ periodStart: day(-10), periodEnd: day(5), value: 2, amount: 70 });
    const other = await api(s2).get('/bonus/my').expect(200);
    expect(other.body.plans.some((x: any) => x.id === productPlanId)).toBe(false);
    expect(other.body.plans.some((x: any) => x.id === paymentPlanId)).toBe(true);
  });

  it('geçmiş hedef: aralık bitince geçmişe düşer ve hakediş ödenir', async () => {
    const res = await api(A)
      .post('/bonus/plans')
      .send({ ...base(), name: 'Geçen hafta latte', startsOn: day(-10), endsOn: day(-1), targetScope: 'PRODUCT', metric: 'QUANTITY', productMatch: ['Latte'], tiers: [{ min: 1, rate: 5 }] })
      .expect(201);
    pastPlanId = res.body.id;
    expect(res.body.state).toBe('PAST');
    const ids = async (state?: string) => (await api(A).get(`/bonus/plans${state ? `?state=${state}` : ''}`).expect(200)).body.map((x: any) => x.id);
    expect(await ids('past')).toEqual([pastPlanId]);
    expect(await ids('active')).toEqual(expect.arrayContaining([productPlanId, categoryPlanId, paymentPlanId]));
    expect(await ids('active')).not.toContain(pastPlanId);
    expect(await ids()).toContain(pastPlanId);
    expect(await ids('deleted')).toEqual([]);
    const r = await api(A).get(`/bonus/plans/${pastPlanId}/results`).expect(200);
    expect(r.body.period).toMatchObject({ ended: true });
    expect(member(r.body, s1)).toMatchObject({ value: 2, amount: 10 });
    // Yürüyen hedefte ödeme işaretlenmez; bitende işaretlenir.
    await api(A).post('/bonus/payouts').send({ planId: productPlanId, membershipId: s1.membershipId, periodStart: day(-10) }).expect(400);
    await api(A).post('/bonus/payouts').send({ planId: pastPlanId, membershipId: s1.membershipId, periodStart: day(-9) }).expect(400);
    const paid = await api(A).post('/bonus/payouts').send({ planId: pastPlanId, membershipId: s1.membershipId, periodStart: day(-10) }).expect(201);
    expect(paid.body.amount).toBe(10);
    // Ödeme varken başlangıç günü değişmez; bitiş uzatılabilir.
    const moved = await api(A).put(`/bonus/plans/${pastPlanId}`).send({ startsOn: day(-9) }).expect(400);
    expect(moved.body.message).toMatch(/başlangıç günü değiştirilemez/);
    await api(A).put(`/bonus/plans/${pastPlanId}`).send({ endsOn: day(-2) }).expect(200);
  });

  it('silinen hedef: listeden düşer, silinenlerde görünür, geri alınır', async () => {
    await api(A).delete(`/bonus/plans/${paymentPlanId}`).expect(204);
    const deleted = await api(A).get('/bonus/plans?state=deleted').expect(200);
    expect(deleted.body.map((x: any) => x.id)).toEqual([paymentPlanId]);
    expect(deleted.body[0]).toMatchObject({ state: 'DELETED' });
    expect(deleted.body[0].archivedAt).toBeTruthy();
    expect((await api(A).get('/bonus/plans?state=active').expect(200)).body.map((x: any) => x.id)).not.toContain(paymentPlanId);
    await api(A).get(`/bonus/plans/${paymentPlanId}/results`).expect(404);
    const back = await api(A).post(`/bonus/plans/${paymentPlanId}/restore`).expect(201);
    expect(back.body).toMatchObject({ id: paymentPlanId, state: 'ACTIVE', archivedAt: null });
    await api(A).get(`/bonus/plans/${paymentPlanId}/results`).expect(200);
    const log = await db.query(`SELECT entity_id FROM audit_logs WHERE account_id = $1 AND action = 'bonus_plan.restored'`, [A.accountId]);
    expect(log.rows).toEqual([{ entity_id: paymentPlanId }]);
  });

  it('eski istemci: tür gönderilmeyen adet hedefi ürün hedefidir, ciro hedefi geneldir', async () => {
    const q = await api(A)
      .post('/bonus/plans')
      .send({ businessId: A.businessId, branchId: A.branchId, name: 'Eski adet', kind: 'TARGET', metric: 'QUANTITY', productMatch: ['Tost'], tiers: [{ min: 1, rate: 1 }] })
      .expect(201);
    expect(q.body).toMatchObject({ targetScope: 'PRODUCT', period: 'MONTHLY', startsOn: null, endsOn: null, state: 'ACTIVE' });
    const rev = await api(A).put(`/bonus/plans/${q.body.id}`).send({ metric: 'REVENUE', tiers: [{ min: 0, rate: 1 }] }).expect(200);
    expect(rev.body).toMatchObject({ targetScope: 'ALL', productMatch: [] });
  });

  it('başka hesap hedefi göremez, değiştiremez, geri alamaz; modül kapalıyken uçlar kilitli', async () => {
    expect((await api(B, B).get('/bonus/plans?state=active').expect(200)).body).toEqual([]);
    await api(B, B).get(`/bonus/plans/${productPlanId}/results`).expect(404);
    await api(B, B).put(`/bonus/plans/${productPlanId}`).send({ name: 'Ele geçirildi' }).expect(404);
    await api(B, B).delete(`/bonus/plans/${productPlanId}`).expect(404);
    await api(B, B).post(`/bonus/plans/${productPlanId}/restore`).expect(404);
    await api(s1).post(`/bonus/plans/${productPlanId}/restore`).expect(403);
    await api(A).put('/modules/BONUS').send({ enabled: false }).expect(200);
    for (const res of [await api(A).get('/bonus/plans?state=past'), await api(A).post(`/bonus/plans/${productPlanId}/restore`)]) {
      expect(res.status).toBe(403);
      expect(res.body).toMatchObject({ code: 'MODULE_DISABLED', module: 'BONUS' });
    }
  });
});
