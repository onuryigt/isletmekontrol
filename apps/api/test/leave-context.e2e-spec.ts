/**
 * İzin listesindeki karar bağlamı (`GET /leaves`): kişinin şubeleri, yıl içinde
 * kullandığı onaylı gün ve aynı şubeden aynı günlere düşen başka izinler.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

interface Person {
  token: string;
  membershipId: string;
}

describe('izin karar bağlamı', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let modaId: string;
  let ayse: Person;
  let can: Person;
  let deniz: Person;
  const api = (p: { token: string }) => as(app, p.token, A.accountId);

  async function invite(name: string, branchId: string): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === 'Personel');
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('izin'), roleId: role.id, units: [{ branchId }] }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }
  const leave = (p: Person, type: string, from: string, to: string, status: string) =>
    db.query(
      `INSERT INTO leave_requests (id, account_id, membership_id, type, start_date, end_date, status, updated_at)
       VALUES (gen_random_uuid(), $1, $2, $3, CURRENT_DATE + ${from}, CURRENT_DATE + ${to}, $4, now())`,
      [A.accountId, p.membershipId, type, status],
    );

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'İzin Kafe');
    modaId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Moda' }).expect(201)).body.id;
    ayse = await invite('Ayşe Yılmaz', A.branchId);
    can = await invite('Can Demir', A.branchId);
    deniz = await invite('Deniz Kaya', modaId);
    // Ayşe'nin bekleyen talebi 10-12. günler; Can aynı şubede 11-13 onaylı;
    // Deniz başka şubede 10-12 bekleyen; Can'ın reddedilen talebi çakışma sayılmaz.
    await leave(ayse, 'ANNUAL', '10', '12', 'PENDING');
    await leave(can, 'ANNUAL', '11', '13', 'APPROVED');
    await leave(can, 'EXCUSE', '12', '12', 'REJECTED');
    await leave(deniz, 'ANNUAL', '10', '12', 'PENDING');
    // Ayşe'nin bu yılki eski onaylı izinleri (yıl başında, kesin bu yıl): 2 + 1 gün.
    const y = new Date().getUTCFullYear();
    await db.query(
      `INSERT INTO leave_requests (id, account_id, membership_id, type, start_date, end_date, status, updated_at)
       VALUES (gen_random_uuid(), $1, $2, 'SICK', $3, $4, 'APPROVED', now()),
              (gen_random_uuid(), $1, $2, 'ANNUAL', $5, $5, 'APPROVED', now()),
              (gen_random_uuid(), $1, $2, 'ANNUAL', $6, $6, 'REJECTED', now())`,
      [A.accountId, ayse.membershipId, `${y}-01-05`, `${y}-01-06`, `${y}-01-09`, `${y}-01-12`],
    );
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('çakışan izinleri yalnız aynı şubeden ve geçerli olanlardan gösterir', async () => {
    const res = await api(A).get('/leaves').query({ status: 'PENDING' }).expect(200);
    const a = res.body.find((l: any) => l.membershipId === ayse.membershipId);
    expect(a.branchNames).toHaveLength(1);
    expect(a.overlaps).toHaveLength(1);
    expect(a.overlaps[0]).toMatchObject({ membershipId: can.membershipId, personName: 'Can Demir', status: 'APPROVED', type: 'ANNUAL' });
    const d = res.body.find((l: any) => l.membershipId === deniz.membershipId);
    expect(d.branchNames).toEqual(['Moda']);
    expect(d.overlaps).toEqual([]);
  });

  it('bu yıl kullanılan onaylı günleri sayar, kendisini ve reddedilenleri saymaz', async () => {
    const res = await api(A).get('/leaves').expect(200);
    const a = res.body.find((l: any) => l.membershipId === ayse.membershipId && l.status === 'PENDING');
    const sameYear = new Date(a.startDate).getUTCFullYear() === new Date().getUTCFullYear();
    expect(a.usedDaysThisYear).toBe(sameYear ? 3 : 0);
    const c = res.body.find((l: any) => l.membershipId === can.membershipId && l.status === 'APPROVED');
    expect(c.usedDaysThisYear).toBe(0);
    expect(c.overlaps.map((o: any) => o.personName)).toEqual(['Ayşe Yılmaz']);
    const r = res.body.find((l: any) => l.membershipId === can.membershipId && l.status === 'REJECTED');
    expect(r.overlaps).toEqual([]);
  });
});
