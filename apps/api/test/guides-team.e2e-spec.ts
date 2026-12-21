/**
 * Rehber tamamlanma izleme (Kardo üstünlük, rehber): hesap sahibi ekibin
 * hangi turları bitirdiğini, yarıda bıraktığını ve atladığını görür.
 * Yalnız sahip; personel ve şube müdürü 403. İkinci hesabın üyeleri ve
 * ilerlemesi listeye karışmaz.
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, uniqueEmail } from './helpers';

interface Person {
  token: string;
  membershipId: string;
}

describe('rehber: ekibin tamamlanma durumu', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let staff: Person;
  let mgr: Person;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);

  async function invite(roleName: string, name: string): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: { name: string }) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('rhb'), roleId: role.id, units: [{ branchId: A.branchId }] }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Rehber Kafe');
    B = await signup(app, 'Rehber Başka');
    staff = await invite('Personel', 'Rehber Personel');
    mgr = await invite('Şube Müdürü', 'Rehber Müdür');
  });

  afterAll(async () => {
    await app.close();
  });

  it('sahip ekibin bitirdiği, yarıda bıraktığı ve atladığı turları görür', async () => {
    await api(staff).put('/guides/progress/genel-bakis').send({ status: 'DONE' }).expect(200);
    await api(staff).put('/guides/progress/stok-girisi').send({ status: 'STARTED', step: 2 }).expect(200);
    await api(staff).put('/guides/progress/sayfa-akis').send({ status: 'SKIPPED' }).expect(200);
    await api(staff).put('/guides/progress/*').send({ status: 'DISMISSED' }).expect(200);
    await api(A).put('/guides/progress/kabuk').send({ status: 'DONE' }).expect(200);
    // İkinci hesabın ilerlemesi birinci hesabın listesine karışmamalı.
    await api(B, B).put('/guides/progress/c-market').send({ status: 'DONE' }).expect(200);

    const res = await api(A).get('/guides/team').expect(200);
    expect(res.body).toHaveLength(3);
    const row = res.body.find((r: { membershipId: string }) => r.membershipId === staff.membershipId);
    expect(row).toMatchObject({ name: 'Rehber Personel', role: 'Personel', done: ['genel-bakis'], started: ['stok-girisi'], skipped: 1 });
    expect(row.lastActivityAt).toEqual(expect.any(String));
    const me = res.body.find((r: { done: string[] }) => r.done.includes('kabuk'));
    expect(me.started).toEqual([]);
    const m = res.body.find((r: { membershipId: string }) => r.membershipId === mgr.membershipId);
    expect(m).toMatchObject({ done: [], started: [], skipped: 0, lastActivityAt: null });
    expect(JSON.stringify(res.body)).not.toContain('c-market');
  });

  it('personel ve şube müdürü ekip listesini göremez', async () => {
    await api(staff).get('/guides/team').expect(403);
    await api(mgr).get('/guides/team').expect(403);
  });

  it('ikinci hesap yalnız kendi üyesini görür', async () => {
    const res = await api(B, B).get('/guides/team').expect(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0].done).toEqual(['c-market']);
  });
});
