/**
 * Kapatma turu, k4-personel:
 * - "Abonelik/üyelik satışı" hedef ölçütü (P14). Sayılan: plandaki abonelik
 *   ürünlerinin satış adedi (iade düşer) ve dönemde kaydedilen yeni sadakat
 *   üyeleri. Ürün listesi boşsa yalnız üyelikler.
 * - Rapor aboneliğinde çalışma saati farkı uyarısı (51): eşik boşken davranış
 *   değişmez; eşik verilince planlanan–gerçekleşen farkı aşan kişi yazılır.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const DAY = 86_400_000;
const today = new Date();
today.setUTCHours(0, 0, 0, 0);
const day = (n: number) => new Date(today.getTime() + n * DAY).toISOString().slice(0, 10);
const at = (n: number, hour: number) => new Date(today.getTime() + n * DAY + hour * 3_600_000).toISOString();

interface Person {
  token: string;
  membershipId: string;
}

describe('k4-personel: abonelik/üyelik satışı hedefi', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let s1: Person;
  let s2: Person;
  let code = 0;
  let saleNo = 0;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const base = () => ({ businessId: A.businessId, kind: 'TARGET', period: 'CUSTOM', startsOn: day(-10), endsOn: day(5), targetScope: 'ALL', metric: 'SUBSCRIPTIONS' });

  async function invite(name: string): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === 'Personel');
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('abone'), roleId: role.id, units: [{ branchId: A.branchId }] }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }

  async function addMember(createdById: string | null, createdAt: string, branchId: string | null) {
    await db.query(
      `INSERT INTO loyalty_members (id, account_id, business_id, code, name, consent_at, created_by_id, created_by_name, created_at, updated_at, branch_id)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, now(), $5, 'Test', $6, now(), $7)`,
      [A.accountId, A.businessId, `ABN-${++code}`, `Üye ${code}`, createdById, createdAt, branchId],
    );
  }

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Abonelik Kafe');
    s1 = await invite('Ayşe Abone');
    s2 = await invite('Burak Abone');
    await api(A).put('/modules/BONUS').send({ enabled: true }).expect(200);
    await api(A).put('/modules/LOYALTY').send({ enabled: true }).expect(200);
    const src = await api(A).post('/sales-sources').send({ businessId: A.businessId, name: 'Kasa', kind: 'API' }).expect(201);
    const key = await api(A).post(`/sales-sources/${src.body.id}/keys`).send({ branchId: A.branchId, name: 'Kasa 1' }).expect(201);
    const sales = [
      // 2 aylık abonelik + 3 latte; abonelikten 1 iade; aralık dışı abonelik sayılmaz.
      { soldAt: at(-3, 10), total: 1300, items: [{ name: 'Aylık Abonelik', quantity: 2, unitPrice: 500 }, { name: 'Latte', quantity: 3, unitPrice: 100 }] },
      { soldAt: at(-1, 10), total: 500, type: 'RETURN', items: [{ name: 'Aylık Abonelik', quantity: 1, unitPrice: 500 }] },
      { soldAt: at(-20, 10), total: 500, items: [{ name: 'Aylık Abonelik', quantity: 1, unitPrice: 500 }] },
    ];
    await request(app.getHttpServer())
      .post('/integrations/sales')
      .set('Authorization', `Bearer ${key.body.key}`)
      .send({ sales: sales.map((s) => ({ externalId: `abn${++saleNo}`, ...s })) })
      .expect(200);
    // Ayşe bu şubede 1 üye kaydetti; aralık dışı üye sayılmaz.
    await addMember(s1.membershipId, at(-2, 9), A.branchId);
    await addMember(s1.membershipId, at(-30, 9), A.branchId);
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('kategori ya da ödeme tipiyle daraltılamaz', async () => {
    const res = await api(A)
      .post('/bonus/plans')
      .send({ ...base(), name: 'Hatalı', targetScope: 'CATEGORY', categoryMatch: ['İçecek'], tiers: [{ min: 0, rate: 5 }] })
      .expect(400);
    expect(res.body.message).toMatch(/daraltılamaz/);
  });

  it('şube toplamı: abonelik ürünü adedi (iade düşer) + yeni üye herkese sayılır', async () => {
    const res = await api(A)
      .post('/bonus/plans')
      .send({ ...base(), name: 'Abonelik hedefi', attribution: 'BRANCH', branchId: A.branchId, productMatch: ['aylık abonelik'], tiers: [{ min: 0, rate: 10 }] })
      .expect(201);
    expect(res.body).toMatchObject({ metric: 'SUBSCRIPTIONS', metricLabel: 'Abonelik/üyelik satışı', productMatch: ['aylık abonelik'] });
    const r = await api(A).get(`/bonus/plans/${res.body.id}/results`).expect(200);
    const of = (p: Person) => r.body.members.find((m: any) => m.membershipId === p.membershipId);
    // (2 − 1) abonelik + 1 üye = 2; 2 × 10 TL.
    expect(of(s1)).toMatchObject({ value: 2, amount: 20 });
    expect(of(s2)).toMatchObject({ value: 2, amount: 20 });
    // Sadakat modülü kapalıyken yalnız abonelik ürünleri sayılır, plan hesaplanmaya devam eder.
    await api(A).put('/modules/LOYALTY').send({ enabled: false }).expect(200);
    try {
      const off = await api(A).get(`/bonus/plans/${res.body.id}/results`).expect(200);
      expect(off.body.members.find((m: any) => m.membershipId === s1.membershipId)).toMatchObject({ value: 1 });
    } finally {
      await api(A).put('/modules/LOYALTY').send({ enabled: true }).expect(200);
    }
  });

  it('ürün listesi boşsa yalnız kaydedilen üyelikler kaydedene sayılır', async () => {
    const res = await api(A)
      .post('/bonus/plans')
      .send({ ...base(), name: 'Üyelik satışı', attribution: 'SHIFT', tiers: [{ min: 0, rate: 5 }] })
      .expect(201);
    expect(res.body.attributionLabel).toMatch(/üyeyi kaydeden/);
    const r = await api(A).get(`/bonus/plans/${res.body.id}/results`).expect(200);
    const of = (p: Person) => r.body.members.find((m: any) => m.membershipId === p.membershipId);
    expect(of(s1)).toMatchObject({ value: 1, amount: 5 });
    expect(of(s2)).toMatchObject({ value: 0, amount: 0 });
  });
});

describe('k4-personel: rapor aboneliğinde çalışma saati farkı uyarısı', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let s1: Person;
  let s2: Person;

  const api = (p: { token: string }) => as(app, p.token, A.accountId);

  async function invite(name: string): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === 'Personel');
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('saat'), roleId: role.id, units: [{ branchId: A.branchId }] }).expect(201);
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
    A = await signup(app, 'Saat Kafe');
    s1 = await invite('Ayşe Saat');
    s2 = await invite('Burak Saat');
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('eşik boşken uyarı yok; eşik verilince planlanan–gerçekleşen farkı aşan kişi uyarıya yazılır', async () => {
    const owner = (await api(A).get('/report-subscriptions/recipients').expect(200)).body.find((r: any) => r.email === A.email).id;
    const draft = { name: 'Saat uyarısı', sections: ['alerts'], frequency: 'DAILY', sendHour: 8, memberIds: [owner], emails: [] };
    const first = (await api(A).post('/report-subscriptions/preview').send(draft).expect(200)).body;
    const d = first.period.from as string;
    // Şube saatiyle (İstanbul, UTC+3) 09:00–17:00 vardiya; Ayşe 2 saat, Burak 8 saat çalıştı.
    const utc = (h: number) => new Date(`${d}T${String(h - 3).padStart(2, '0')}:00:00Z`).toISOString();
    for (const [p, out] of [[s1, 11], [s2, 17]] as const) {
      await db.query(`INSERT INTO shifts (id, account_id, branch_id, membership_id, starts_at, ends_at, created_by_id, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $3, now())`, [
        A.accountId, A.branchId, p.membershipId, utc(9), utc(17),
      ]);
      await db.query(`INSERT INTO attendance_records (id, account_id, branch_id, membership_id, clock_in_at, clock_out_at, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, now())`, [
        A.accountId, A.branchId, p.membershipId, utc(9), utc(out),
      ]);
    }
    // Eşik tanımlı değil: davranış değişmez, uyarı ve eşik metni yok.
    const before = (await api(A).post('/report-subscriptions/preview').send(draft).expect(200)).body;
    expect(before.text).not.toContain('Çalışma saati farkı');
    expect(before.text).not.toContain('çalışma saati farkı');
    // Eşik: 60 dk. Eski istemci alanı göndermeden kaydederse eşik silinmez.
    const saved = (await api(A).put('/sales-report-settings').send({ paymentFees: [], workHoursDiffMin: 60 }).expect(200)).body;
    expect(saved.workHoursDiffMin).toBe(60);
    await api(A).put('/sales-report-settings').send({ paymentFees: [], workHoursDiffMin: 5 }).expect(400);
    expect((await api(A).put('/sales-report-settings').send({ paymentFees: [] }).expect(200)).body.workHoursDiffMin).toBe(60);
    const after = (await api(A).post('/report-subscriptions/preview').send(draft).expect(200)).body;
    expect(after.text.toLocaleLowerCase('tr')).toContain('çalışma saati farkı en çok 1 sa');
    expect(after.text).toContain('Ayşe Saat');
    expect(after.text).toContain('6 sa eksik');
    expect(after.text).not.toContain('Burak Saat');
  });
});

