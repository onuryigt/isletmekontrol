/**
 * Yeni sadakat üyesi hedefi ve personel kartındaki "Etkin hedefler":
 * üye kaydedene yazılır (LoyaltyMember.createdById) ya da şube toplamında
 * üyeliğin açıldığı şubeye (LoyaltyMember.branchId) sayılır,
 * sadakat modülü kapalıyken hesaplanmaz; yönetici tek istekle kişinin
 * etkin planlarını görür, kapsamı dışındaki kişiyi ya da başka hesabı göremez.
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

describe('sadakat üyeliği hedefi ve etkin hedefler', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let s1: Person;
  let s2: Person;
  let planId: string;
  let code = 0;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const base = () => ({ businessId: A.businessId, kind: 'TARGET', period: 'CUSTOM', startsOn: day(-10), endsOn: day(5), targetScope: 'ALL', metric: 'LOYALTY_MEMBERS' });

  async function invite(name: string): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === 'Personel');
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('uye'), roleId: role.id, units: [{ branchId: A.branchId }] }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }

  async function addMember(createdById: string | null, createdAt: string, opts: { deleted?: boolean; businessId?: string; accountId?: string; branchId?: string } = {}) {
    await db.query(
      `INSERT INTO loyalty_members (id, account_id, business_id, code, name, consent_at, created_by_id, created_by_name, created_at, updated_at, deleted_at, branch_id)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, now(), $5, 'Test', $6, now(), $7, $8)`,
      [opts.accountId ?? A.accountId, opts.businessId ?? A.businessId, `UYE-${++code}`, `Üye ${code}`, createdById, createdAt, opts.deleted ? new Date().toISOString() : null, opts.branchId ?? null],
    );
  }

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Üye Kafe');
    B = await signup(app, 'Başka Hesap');
    s1 = await invite('Ayşe Üye');
    s2 = await invite('Burak Üye');
    await api(A).put('/modules/BONUS').send({ enabled: true }).expect(200);
    await api(A).put('/modules/LOYALTY').send({ enabled: true }).expect(200);
    await api(B, B).put('/modules/BONUS').send({ enabled: true }).expect(200);
    // Aralık içinde: Ayşe 3 üye (biri silinmiş → 2), Burak 1 üye; kaydedeni belli olmayan 1 üye.
    await addMember(s1.membershipId, at(-3, 9));
    await addMember(s1.membershipId, at(-2, 9));
    await addMember(s1.membershipId, at(-2, 10), { deleted: true });
    await addMember(s2.membershipId, at(-1, 9));
    await addMember(null, at(-1, 10));
    // Aralık dışı sayılmaz.
    await addMember(s1.membershipId, at(-20, 9));
    // Şube toplamı için: A şubesinde açılan, kaydedeni plan dışı (sahip, null) iki üye; başka şubede bir üye.
    await addMember(null, at(-2, 11), { branchId: A.branchId });
    await addMember(null, at(-1, 11), { branchId: A.branchId });
    await addMember(null, at(-1, 12), { branchId: '00000000-0000-4000-8000-0000000000bb' });
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('kurallar: üye hedefi genel kapsamlıdır', async () => {
    const tiers = [{ min: 0, rate: 5 }];
    const bad = (body: object) => api(A).post('/bonus/plans').send({ ...base(), name: 'Hatalı', tiers, ...body }).expect(400);
    expect((await bad({ attribution: 'SHIFT', targetScope: 'PRODUCT', productMatch: ['Latte'] })).body.message).toMatch(/daraltılamaz/);
  });

  it('kaydeden kişiye sayılır; silinen, aralık dışı ve kaydedeni belirsiz üye kimseye yazılmaz', async () => {
    const res = await api(A)
      .post('/bonus/plans')
      .send({ ...base(), name: 'Üye kazanımı', attribution: 'SHIFT', tiers: [{ min: 0, max: 2, rate: 5 }, { min: 2, rate: 10, fixed: 20 }] })
      .expect(201);
    planId = res.body.id;
    expect(res.body).toMatchObject({ metric: 'LOYALTY_MEMBERS', metricLabel: 'Yeni sadakat üyesi', attributionLabel: 'Üyeyi kaydeden kişiye yazılır' });
    const r = await api(A).get(`/bonus/plans/${planId}/results`).expect(200);
    const of = (p: Person) => r.body.members.find((m: any) => m.membershipId === p.membershipId);
    // Ayşe 2 üye → ikinci kademe: 2 × 10 + 20 = 40 TL; Burak 1 üye → 5 TL.
    expect(of(s1)).toMatchObject({ value: 2, tierIndex: 1, amount: 40 });
    expect(of(s2)).toMatchObject({ value: 1, tierIndex: 0, amount: 5 });
  });

  it('yönetici kişinin etkin hedeflerini tek istekle görür; personel bu ucu kullanamaz; başka hesap göremez', async () => {
    const r = await api(A).get(`/bonus/people/${s1.membershipId}`).expect(200);
    expect(r.body.membershipId).toBe(s1.membershipId);
    const plan = r.body.plans.find((p: any) => p.id === planId);
    expect(plan).toBeDefined();
    expect(plan.current).toMatchObject({ value: 2, tierIndex: 1, amount: 40, salesUnavailable: null });
    await api(s2).get(`/bonus/people/${s1.membershipId}`).expect(403);
    const other = await api(B, B).get(`/bonus/people/${s1.membershipId}`);
    expect([403, 404]).toContain(other.status);
    await api(A).get('/bonus/people/00000000-0000-4000-8000-000000000000').expect(404);
  });

  it('silinen ya da süresi geçmiş plan etkin sayılmaz', async () => {
    const past = await api(A)
      .post('/bonus/plans')
      .send({ ...base(), name: 'Eski üye hedefi', attribution: 'SHIFT', startsOn: day(-40), endsOn: day(-31), tiers: [{ min: 0, rate: 5 }] })
      .expect(201);
    const r = await api(A).get(`/bonus/people/${s1.membershipId}`).expect(200);
    expect(r.body.plans.map((p: any) => p.id)).not.toContain(past.body.id);
  });

  it('sadakat modülü kapalıyken üye hedefi hesaplanmaz, nedeni yazılır', async () => {
    await api(A).put('/modules/LOYALTY').send({ enabled: false }).expect(200);
    try {
      const r = await api(A).get(`/bonus/people/${s1.membershipId}`).expect(200);
      const plan = r.body.plans.find((p: any) => p.id === planId);
      expect(plan.current.salesUnavailable).toBe('LOYALTY_MODULE_OFF');
      expect(plan.current.salesUnavailableText).toMatch(/Sadakat/);
    } finally {
      await api(A).put('/modules/LOYALTY').send({ enabled: true }).expect(200);
    }
  });

  it('şube toplamı: üyeliğin açıldığı şubedeki üyeler o şubedeki her kişiye sayılır; şubesi bilinmeyen yazılamayan kalır', async () => {
    const res = await api(A)
      .post('/bonus/plans')
      .send({ ...base(), name: 'Şube üye hedefi', attribution: 'BRANCH', branchId: A.branchId, tiers: [{ min: 0, rate: 5 }] })
      .expect(201);
    expect(res.body.attributionLabel).toMatch(/şubenin toplamı/);
    const r = await api(A).get(`/bonus/plans/${res.body.id}/results`).expect(200);
    const of = (p: Person) => r.body.members.find((m: any) => m.membershipId === p.membershipId);
    // A şubesinde açılan 2 üye her iki kişiye tam sayılır (2 × 5 = 10 TL); başka şubedeki üye yüklenmez.
    expect(of(s1)).toMatchObject({ value: 2, amount: 10 });
    expect(of(s2)).toMatchObject({ value: 2, amount: 10 });
    // Şubesi bilinmeyen aralık içi, silinmemiş 4 üye (Ayşe 2, Burak 1, belirsiz 1) yazılamayan.
    expect(r.body.unattributed).toBe(4);
  });

  it('panelden üye kaydı açıldığı şubeyi yazar; şube verilmezse kişinin tek şubesi kullanılır, yetki dışı şube reddedilir', async () => {
    const withBranch = await api(A).post('/loyalty/members').send({ businessId: A.businessId, name: 'Şubeli Üye', consent: true, branchId: A.branchId }).expect(201);
    const inferred = await api(A).post('/loyalty/members').send({ businessId: A.businessId, name: 'Tahminli Üye', consent: true }).expect(201);
    const rows = await db.query('SELECT id, branch_id FROM loyalty_members WHERE id = ANY($1::uuid[])', [[withBranch.body.id, inferred.body.id]]);
    for (const row of rows.rows) expect(row.branch_id).toBe(A.branchId);
    const foreign = await api(A).post('/loyalty/members').send({ businessId: A.businessId, name: 'Yabancı', consent: true, branchId: B.branchId });
    expect([403, 404]).toContain(foreign.status);
  });
});
