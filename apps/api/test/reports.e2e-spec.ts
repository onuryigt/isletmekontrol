/**
 * Yönetici raporları: kapsam (kim neyi görür), hesaplamalar ve CSV.
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, uniqueEmail } from './helpers';

const DAY = 86_400_000;
const MIN = 60_000;
/** Bugünden n gün önce/sonra, verilen UTC saat ve dakikasında. */
const at = (days: number, hour: number, minute = 0) => {
  const d = new Date(Date.now() + days * DAY);
  d.setUTCHours(hour, minute, 0, 0);
  return d.toISOString();
};
const dayOf = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);

interface Person {
  token: string;
  membershipId: string;
}

describe('raporlar', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let s1: Person;
  let s2: Person;
  let mgr: Person;
  const range = `from=${dayOf(-6)}&to=${dayOf(1)}`;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);

  async function invite(roleName: string, units: object[], name: string): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('rapor'), roleId: role.id, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Rapor Kafe');
    B = await signup(app, 'Başka Hesap');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    s1 = await invite('Personel', [{ branchId: A.branchId }], 'Ayşe Merkez');
    s2 = await invite('Personel', [{ branchId: kadikoyId }], 'Burak Kadıköy');
    mgr = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Müdür Merkez');

    const shift = (who: Person, branchId: string, d: number) =>
      api(A).post('/shifts').send({ branchId, membershipId: who.membershipId, startsAt: at(d, 9), endsAt: at(d, 17) }).expect(201);
    const record = (who: Person, branchId: string, inAt: string, outAt: string) =>
      api(A).post('/attendance').send({ membershipId: who.membershipId, branchId, clockInAt: inAt, clockOutAt: outAt }).expect(201);

    // s1: dün 20 dk geç geldi; iki gün önce hiç gelmedi.
    await shift(s1, A.branchId, -1);
    await record(s1, A.branchId, at(-1, 9, 20), at(-1, 17));
    await shift(s1, A.branchId, -2);
    // s2: dün zamanında geldi, 1 saat erken çıktı; üç gün önce onaylı izinliydi.
    await shift(s2, kadikoyId, -1);
    await record(s2, kadikoyId, at(-1, 8, 55), at(-1, 16));
    await shift(s2, kadikoyId, -3);
    const leave = await api(s2).post('/leaves').send({ type: 'ANNUAL', startDate: dayOf(-3), endDate: dayOf(-3) }).expect(201);
    await api(A).post(`/leaves/${leave.body.id}/decide`).send({ decision: 'APPROVED' }).expect(201);

    // Görevler: s1'e biri tamamlanmış, biri süresi geçmiş açık.
    const t1 = await api(A).post('/tasks').send({ branchId: A.branchId, title: 'Sayım', assigneeId: s1.membershipId }).expect(201);
    await api(s1).post(`/tasks/${t1.body.id}/complete`).send({ done: true }).expect(201);
    await api(A).post('/tasks').send({ branchId: A.branchId, title: 'Vitrin', assigneeId: s1.membershipId, dueAt: new Date(Date.now() - 60 * MIN).toISOString() }).expect(201);
    await api(A).post('/tasks').send({ branchId: kadikoyId, title: 'Temizlik' }).expect(201);
  });
  afterAll(() => app.close());

  const person = (rows: any[], name: string) => rows.find((r) => r.personName === name);

  it('geç kalma ve devamsızlık: vardiya ile giriş kayıtları eşleşir', async () => {
    const res = await api(A).get(`/reports/punctuality?${range}`).expect(200);
    expect(person(res.body.rows, 'Ayşe Merkez')).toMatchObject({ shifts: 2, late: 1, lateMinutes: 20, absent: 1, onTime: 0 });
    expect(person(res.body.rows, 'Burak Kadıköy')).toMatchObject({ shifts: 2, onTime: 1, onLeave: 1, absent: 0, earlyLeave: 1, earlyLeaveMinutes: 60 });
    expect(res.body.incidents.map((i: any) => i.outcome).sort()).toEqual(['ABSENT', 'LATE', 'ON_TIME']);
    // Tanınan süre 30 dakikaysa 20 dakika gecikme sayılmaz.
    const lenient = await api(A).get(`/reports/punctuality?${range}&graceMinutes=30`).expect(200);
    expect(person(lenient.body.rows, 'Ayşe Merkez')).toMatchObject({ late: 0, onTime: 1 });
  });

  it('mesai: çalışılan ve planlanan süre', async () => {
    const res = await api(A).get(`/reports/attendance?${range}`).expect(200);
    expect(person(res.body.rows, 'Ayşe Merkez')).toMatchObject({ workedMinutes: 460, plannedMinutes: 960, differenceMinutes: -500, records: 1, editedRecords: 1 });
    expect(person(res.body.rows, 'Burak Kadıköy')).toMatchObject({ workedMinutes: 425, plannedMinutes: 960 });
    expect(res.body.totals.workedMinutes).toBe(885);
  });

  it('izin ve görev raporu', async () => {
    const leaves = await api(A).get(`/reports/leaves?${range}`).expect(200);
    expect(person(leaves.body.rows, 'Burak Kadıköy')).toMatchObject({ approvedTotal: 1, approvedDays: { ANNUAL: 1 } });
    expect(person(leaves.body.rows, 'Ayşe Merkez')).toBeUndefined();

    const tasks = await api(A).get(`/reports/tasks?${range}`).expect(200);
    const ayse = tasks.body.byAssignee.find((r: any) => r.name === 'Ayşe Merkez');
    expect(ayse).toMatchObject({ created: 2, done: 1, open: 1, overdue: 1, completionRate: 50 });
    expect(tasks.body.byAssignee.find((r: any) => r.key === null)).toMatchObject({ name: 'Şubedeki herkes', created: 1 });
    expect(tasks.body.byBranch).toHaveLength(2);
  });

  it('filtreler: işletme, şube ve kişi', async () => {
    const kadikoy = await api(A).get(`/reports/punctuality?${range}&branchId=${kadikoyId}`).expect(200);
    expect(kadikoy.body.rows.map((r: any) => r.personName)).toEqual(['Burak Kadıköy']);
    const one = await api(A).get(`/reports/attendance?${range}&membershipId=${s1.membershipId}`).expect(200);
    expect(one.body.rows.map((r: any) => r.personName)).toEqual(['Ayşe Merkez']);
    const business = await api(A).get(`/reports/attendance?${range}&businessId=${A.businessId}`).expect(200);
    expect(business.body.rows).toHaveLength(2);
  });

  it('şube müdürü yalnızca kendi şubesini görür', async () => {
    const res = await api(mgr).get(`/reports/punctuality?${range}`).expect(200);
    expect(res.body.rows.map((r: any) => r.personName)).toEqual(['Ayşe Merkez']);
    expect(res.body.branches.map((b: any) => b.id)).toEqual([A.branchId]);
    await api(mgr).get(`/reports/punctuality?${range}&branchId=${kadikoyId}`).expect(403);
    const leaves = await api(mgr).get(`/reports/leaves?${range}`).expect(200);
    expect(person(leaves.body.rows, 'Burak Kadıköy')).toBeUndefined();
    const tasks = await api(mgr).get(`/reports/tasks?${range}`).expect(200);
    expect(tasks.body.byBranch).toHaveLength(1);
  });

  it('personel rapor göremez', async () => {
    await api(s1).get(`/reports/attendance?${range}`).expect(403);
    await api(s1).get(`/reports/tasks?${range}`).expect(403);
  });

  it('başka hesabın verisi rapora girmez', async () => {
    const res = await api(B, B).get(`/reports/attendance?${range}`).expect(200);
    expect(res.body.rows).toEqual([]);
    await api(B, B).get(`/reports/attendance?${range}&branchId=${kadikoyId}`).expect(404);
    await api(B, B).get(`/reports/attendance?${range}&membershipId=${s1.membershipId}`).expect(404);
  });

  it('tarih aralığı denetlenir', async () => {
    await api(A).get('/reports/attendance?from=2025-01-01&to=2026-06-01').expect(400);
    await api(A).get(`/reports/attendance?from=${dayOf(0)}&to=${dayOf(-2)}`).expect(400);
    await api(A).get('/reports/attendance?from=2026-13-01').expect(400);
    const def = await api(A).get('/reports/attendance').expect(200);
    expect(def.body).toMatchObject({ timeZone: 'Europe/Istanbul' });
  });

  it('CSV indirme: Excel uyumlu ve işlem kaydına yazılır', async () => {
    const res = await api(A).get(`/reports/punctuality?${range}&format=csv`).expect(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="gec-kalma_/);
    expect(res.text.charCodeAt(0)).toBe(0xfeff);
    const lines = res.text.slice(1).trim().split('\r\n');
    expect(lines[0].split(';')[0]).toBe('Kişi');
    expect(lines.some((l) => l.startsWith('Ayşe Merkez;2;0;1;20;1'))).toBe(true);

    for (const r of ['attendance', 'leaves', 'tasks']) {
      const csv = await api(A).get(`/reports/${r}?${range}&format=csv`).expect(200);
      expect(csv.headers['content-type']).toContain('text/csv');
    }
    const logs = await api(A).get('/account/audit-logs?action=report.exported').expect(200);
    expect(logs.body.items.length).toBeGreaterThanOrEqual(4);
    expect(logs.body.items[0]).toMatchObject({ action: 'report.exported', label: expect.any(String) });
  });
});
