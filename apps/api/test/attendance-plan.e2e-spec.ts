/**
 * Giriş-çıkış ekranı: her kaydın planlanan vardiyası (geç giriş, erken çıkış)
 * ve girişi yapılmamış vardiyalar (gelmedi / henüz gelmedi); izinli kişi,
 * başka şubede giriş, yetki kapsamı ve hesaplar arası ayrım.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const DAY = 86_400_000;
const TZ = 'Europe/Istanbul';
const istDay = (back: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - back * DAY));
const ist = (day: string, hm: string) => new Date(`${day}T${hm}:00+03:00`).toISOString();

interface Person {
  token: string;
  membershipId: string;
  name: string;
}

describe('giriş-çıkış: vardiyayla karşılaştırma', () => {
  let app: INestApplication;
  let owner: Client;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let mgr: Person;
  let ali: Person;
  let ayse: Person;
  let berk: Person;
  let deniz: Person;
  let cem: Person;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const D = istDay(2);
  const range = `from=${encodeURIComponent(ist(D, '00:00'))}&to=${encodeURIComponent(ist(istDay(1), '00:00'))}`;

  async function invite(roleName: string, units: object[], name: string): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('plan'), roleId: role.id, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId, name };
  }
  const shift = (p: Person, branchId: string, startsAt: string, endsAt: string) =>
    api(A).post('/shifts').send({ branchId, membershipId: p.membershipId, startsAt, endsAt, allowWarnings: true, allowUnavailable: true }).expect(201);
  const clock = (p: Person, branchId: string, clockInAt: string, clockOutAt?: string) =>
    api(A).post('/attendance').send({ membershipId: p.membershipId, branchId, clockInAt, ...(clockOutAt ? { clockOutAt } : {}) }).expect(201);

  beforeAll(async () => {
    app = await createTestApp();
    owner = new Client({ connectionString: testEnv().ownerUrl });
    await owner.connect();
    A = await signup(app, 'Plan Kafe');
    B = await signup(app, 'Başka Plan');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    mgr = await invite('Şube Müdürü', [{ branchId: kadikoyId }], 'Müdür Kadıköy');
    ali = await invite('Personel', [{ branchId: A.branchId }, { branchId: kadikoyId }], 'Ali Zamanında');
    ayse = await invite('Personel', [{ branchId: A.branchId }], 'Ayşe Geç');
    berk = await invite('Personel', [{ branchId: A.branchId }], 'Berk Gelmedi');
    deniz = await invite('Personel', [{ branchId: A.branchId }], 'Deniz İzinli');
    cem = await invite('Personel', [{ branchId: A.branchId }], 'Cem Vardiyasız');

    await shift(ali, A.branchId, ist(D, '09:00'), ist(D, '17:00'));
    await shift(ayse, A.branchId, ist(D, '09:00'), ist(D, '17:00'));
    await shift(berk, A.branchId, ist(D, '12:00'), ist(D, '20:00'));
    await shift(deniz, A.branchId, ist(D, '10:00'), ist(D, '18:00'));
    // Ali vardiyası Merkez'de ama Kadıköy'de giriş yaptı: gelmiş sayılır.
    await clock(ali, kadikoyId, ist(D, '08:58'), ist(D, '17:01'));
    await clock(ayse, A.branchId, ist(D, '09:25'), ist(D, '16:20'));
    await clock(cem, A.branchId, ist(D, '11:00'), ist(D, '15:00'));
    await owner.query(
      `INSERT INTO leave_requests (id, account_id, membership_id, type, start_date, end_date, status, updated_at)
       VALUES (gen_random_uuid(), $1, $2, 'ANNUAL', $3, $3, 'APPROVED', now())`,
      [A.accountId, deniz.membershipId, D],
    );
  });
  afterAll(async () => {
    await owner.end();
    await app.close();
  });

  it('her kayıt vardiyasıyla gelir: geç giriş, erken çıkış; vardiyasız kayıtta plan yok', async () => {
    const res = await api(A).get(`/attendance?${range}`).expect(200);
    const by = (name: string) => res.body.find((r: any) => r.personName === name);
    expect(by('Ali Zamanında').plan).toMatchObject({ startsAt: ist(D, '09:00'), endsAt: ist(D, '17:00'), lateMinutes: 0, earlyLeaveMinutes: 0 });
    expect(by('Ali Zamanında').branchName).toBe('Kadıköy');
    expect(by('Ayşe Geç').plan).toMatchObject({ lateMinutes: 25, earlyLeaveMinutes: 40 });
    expect(by('Cem Vardiyasız').plan).toBeNull();
  });

  it('girişi yapılmamış vardiyalar: gelmeyen döner, izinli ve başka şubede gelen dönmez', async () => {
    const res = await api(A).get(`/attendance/missed?${range}`).expect(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0]).toMatchObject({ personName: 'Berk Gelmedi', branchName: 'Merkez', state: 'ABSENT', startsAt: ist(D, '12:00') });
  });

  it('sürmekte olan vardiyada henüz gelmeyen; başlamamış vardiya dönmez', async () => {
    const now = Date.now();
    const iso = (ms: number) => new Date(ms).toISOString();
    await shift(cem, A.branchId, iso(now - 30 * 60_000), iso(now + 60 * 60_000));
    await shift(berk, A.branchId, iso(now + 30 * 60_000), iso(now + 90 * 60_000));
    const res = await api(A).get(`/attendance/missed?from=${encodeURIComponent(iso(now - DAY / 2))}&to=${encodeURIComponent(iso(now + DAY / 2))}`).expect(200);
    expect(res.body.map((r: any) => [r.personName, r.state])).toEqual([['Cem Vardiyasız', 'NOT_ARRIVED']]);
  });

  it('şube müdürü yalnız kendi şubesini görür; personel yalnız kendini', async () => {
    const m = await api(mgr).get(`/attendance/missed?${range}`).expect(200);
    expect(m.body).toEqual([]);
    // Ali'nin Kadıköy kaydını görür; vardiyası Merkez'de olduğundan plan gösterilmez.
    const list = await api(mgr).get(`/attendance?${range}`).expect(200);
    expect(list.body.map((r: any) => [r.personName, r.plan])).toEqual([['Ali Zamanında', null]]);
    const own = await api(berk).get(`/attendance/missed?${range}`);
    // Personelde ATTENDANCE_VIEW yoksa 403, kendi kapsamıysa yalnızca kendisi.
    if (own.status === 200) expect(own.body.every((r: any) => r.personName === 'Berk Gelmedi')).toBe(true);
    else expect(own.status).toBe(403);
  });

  it('başka hesap bu kayıtları görmez', async () => {
    const res = await api(B, B).get(`/attendance/missed?${range}`).expect(200);
    expect(res.body).toEqual([]);
    const list = await api(B, B).get(`/attendance?${range}`).expect(200);
    expect(list.body).toEqual([]);
  });

  it('saatlik izin bütün günü kapatmaz: izinden sonra gelen geç kalmaz, hiç gelmeyen gelmedi görünür', async () => {
    const E = istDay(4);
    for (const p of [ali, berk, cem]) await shift(p, A.branchId, ist(E, '09:00'), ist(E, '17:00'));
    const hourly = (p: Person, from: number, to: number) =>
      owner.query(
        `INSERT INTO leave_requests (id, account_id, membership_id, type, start_date, end_date, start_minute, end_minute, status, updated_at)
         VALUES (gen_random_uuid(), $1, $2, 'EXCUSE', $3, $3, $4, $5, 'APPROVED', now())`,
        [A.accountId, p.membershipId, E, from, to],
      );
    await hourly(ali, 540, 600);
    await hourly(berk, 540, 600);
    await hourly(cem, 540, 1020);
    await clock(ali, A.branchId, ist(E, '10:02'), ist(E, '17:00'));
    const q = `from=${encodeURIComponent(ist(E, '00:00'))}&to=${encodeURIComponent(ist(istDay(3), '00:00'))}`;
    const list = (await api(A).get(`/attendance?${q}`).expect(200)).body;
    expect(list.find((r: any) => r.personName === 'Ali Zamanında').plan).toMatchObject({ lateMinutes: 0, earlyLeaveMinutes: 0 });
    expect((await api(A).get(`/attendance/missed?${q}`).expect(200)).body.map((r: any) => [r.personName, r.state])).toEqual([['Berk Gelmedi', 'ABSENT']]);

    const people = (await api(A).get('/reports/punctuality').query({ from: E, to: E }).expect(200)).body.rows;
    const of = (rows: any[], p: Person) => rows.find((r) => r.membershipId === p.membershipId);
    expect(of(people, ali)).toMatchObject({ onTime: 1, late: 0, onLeave: 0 });
    expect(of(people, berk)).toMatchObject({ absent: 1, onLeave: 0 });
    expect(of(people, cem)).toMatchObject({ absent: 0, onLeave: 1 });

    const day = (await api(A).get('/overview/team').query({ day: E }).expect(200)).body;
    const states = JSON.stringify(day.shifts.map((x: any) => [x.personName, x.state]).sort());
    expect(states).toBe(JSON.stringify([['Ali Zamanında', 'DONE'], ['Berk Gelmedi', 'ABSENT'], ['Cem Vardiyasız', 'ON_LEAVE']]));

    const late = (await api(A).get('/attendance/late').query({ day: E }).expect(200)).body.rows;
    expect(of(late, ali)).toMatchObject({ status: 'ON_TIME', lateMinutes: 0 });
    expect(of(late, berk)).toMatchObject({ status: 'ABSENT' });
    expect(of(late, cem)).toMatchObject({ status: 'ON_LEAVE' });

    const sheet = (await api(A).get('/timesheet').query({ from: E, to: E }).expect(200)).body.rows;
    expect(of(sheet, berk).totals).toMatchObject({ absentDays: 1, leaveDays: 0 });
    expect(of(sheet, cem).totals).toMatchObject({ absentDays: 0, leaveDays: 1 });
  });

  const hourlyLeave = (p: Person, day: string, from: number, to: number) =>
    owner.query(
      `INSERT INTO leave_requests (id, account_id, membership_id, type, start_date, end_date, start_minute, end_minute, status, updated_at)
       VALUES (gen_random_uuid(), $1, $2, 'EXCUSE', $3, $3, $4, $5, 'APPROVED', now())`,
      [A.accountId, p.membershipId, day, from, to],
    );

  it('bölünmüş vardiyada ilki izinli, ikincisine gelmeyen o gün gelmedi sayılır', async () => {
    const E = istDay(6);
    await shift(berk, A.branchId, ist(E, '10:00'), ist(E, '14:00'));
    await shift(berk, A.branchId, ist(E, '18:00'), ist(E, '22:00'));
    await hourlyLeave(berk, E, 600, 840);
    const sheet = (await api(A).get('/timesheet').query({ from: E, to: E }).expect(200)).body.rows;
    expect(sheet.find((r: any) => r.membershipId === berk.membershipId).totals).toMatchObject({ absentDays: 1, leaveDays: 0 });
  });

  it('gece vardiyasının gece yarısından sonraki izni de okunur', async () => {
    const E = istDay(8);
    await shift(cem, A.branchId, ist(E, '18:00'), ist(istDay(7), '02:00'));
    await hourlyLeave(cem, E, 1080, 1439);
    await hourlyLeave(cem, istDay(7), 0, 120);
    const day = (await api(A).get('/overview/team').query({ day: E }).expect(200)).body;
    expect(day.shifts.map((x: any) => [x.personName, x.state])).toEqual([['Cem Vardiyasız', 'ON_LEAVE']]);
    const rows = (await api(A).get('/reports/punctuality').query({ from: E, to: E }).expect(200)).body.rows;
    expect(rows.find((r: any) => r.membershipId === cem.membershipId)).toMatchObject({ absent: 0, onLeave: 1 });
  });

  it('şubenin saat dilimi boşsa izin işletmenin saatine göre okunur', async () => {
    const E = istDay(10);
    const berlin = (iso: string) => {
      const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)).split(':').map(Number);
      return h * 60 + m;
    };
    const start = ist(E, '12:00');
    const end = ist(E, '18:00');
    for (const p of [ali, berk]) await shift(p, A.branchId, start, end);
    await owner.query(`UPDATE branches SET timezone = NULL WHERE id = $1`, [A.branchId]);
    await owner.query(`UPDATE businesses SET timezone = 'Europe/Berlin' WHERE id = $1`, [A.businessId]);
    await hourlyLeave(ali, E, berlin(start), berlin(start) + 60);
    await hourlyLeave(berk, E, berlin(start), berlin(end));
    await clock(ali, A.branchId, ist(E, '13:00'), end);
    const q = `from=${encodeURIComponent(ist(E, '00:00'))}&to=${encodeURIComponent(ist(istDay(9), '00:00'))}`;
    const list = (await api(A).get(`/attendance?${q}`).expect(200)).body;
    expect(list.find((r: any) => r.personName === 'Ali Zamanında').plan).toMatchObject({ lateMinutes: 0, earlyLeaveMinutes: 0 });
    expect((await api(A).get(`/attendance/missed?${q}`).expect(200)).body).toEqual([]);
  });
});
