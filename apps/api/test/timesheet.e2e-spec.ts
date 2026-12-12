/**
 * Puantaj ve fazla mesai (30. aşama): hesap, ayarlar, kapsam ve dışa aktarma.
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, uniqueEmail } from './helpers';

const DAY = 86_400_000;
const H = 60;

/** İki hafta önceki pazartesi (UTC gece yarısı). */
const monday = (() => {
  const d = new Date(Date.now() - 14 * DAY);
  d.setUTCHours(0, 0, 0, 0);
  const dow = (d.getUTCDay() + 6) % 7;
  return new Date(d.getTime() - dow * DAY);
})();
const day = (n: number) => new Date(monday.getTime() + n * DAY).toISOString().slice(0, 10);
/** Haftanın n. günü (0 pazartesi), UTC saat (İstanbul = UTC+3). */
const at = (n: number, hour: number, minute = 0) => new Date(monday.getTime() + n * DAY + hour * 3_600_000 + minute * 60_000).toISOString();

interface Person {
  token: string;
  membershipId: string;
}

function binaryParser(res: any, cb: (err: Error | null, body: Buffer) => void) {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
}

describe('puantaj', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let s1: Person;
  let s2: Person;
  let mgr: Person;
  const range = `from=${day(0)}&to=${day(6)}`;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const row = (body: any, name: string) => body.rows.find((r: any) => r.personName === name);

  async function invite(roleName: string, units: object[], name: string): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('puantaj'), roleId: role.id, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Puantaj Kafe');
    B = await signup(app, 'Başka Hesap');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    s1 = await invite('Personel', [{ branchId: A.branchId }], 'Ayşe Merkez');
    s2 = await invite('Personel', [{ branchId: kadikoyId }], 'Burak Kadıköy');
    mgr = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Müdür Merkez');

    const record = (who: Person, branchId: string, inAt: string, outAt: string) =>
      api(A).post('/attendance').send({ membershipId: who.membershipId, branchId, clockInAt: inAt, clockOutAt: outAt }).expect(201);

    // Ayşe: pazartesi 9,5 saat içinde 30 dk ücretsiz mola (net 9), salı–cumartesi 9'ar saat, pazar 4 saat.
    const mon = await record(s1, A.branchId, at(0, 6), at(0, 15, 30));
    await api(A).post(`/attendance/${mon.body.id}/breaks`).send({ startedAt: at(0, 9), endedAt: at(0, 9, 30) }).expect(201);
    for (let i = 1; i <= 5; i++) await record(s1, A.branchId, at(i, 6), at(i, 15));
    await record(s1, A.branchId, at(6, 6), at(6, 10));

    // Burak: salı vardiyasına gelmedi, çarşamba yıllık izinde, perşembe (tatil) 5 saat çalıştı.
    await api(A).post('/shifts').send({ branchId: kadikoyId, membershipId: s2.membershipId, startsAt: at(1, 6), endsAt: at(1, 14) }).expect(201);
    const leave = await api(s2).post('/leaves').send({ type: 'ANNUAL', startDate: day(2), endDate: day(2) }).expect(201);
    await api(A).post(`/leaves/${leave.body.id}/decide`).send({ decision: 'APPROVED' }).expect(201);
    await record(s2, kadikoyId, at(3, 6), at(3, 11));
    await api(A).post('/timesheet/holidays').send({ businessId: A.businessId, from: day(3), name: 'Deneme Bayramı' }).expect(201);
  });
  afterAll(() => app.close());

  it('varsayılan ayar: haftalık 45 saat, pazar hafta tatili', async () => {
    const res = await api(A).get(`/timesheet?${range}`).expect(200);
    expect(res.body.business).toEqual({ id: A.businessId, name: expect.any(String) });
    expect(res.body.settings).toMatchObject({ dailyLimitMinutes: null, weeklyLimitMinutes: 45 * H, weeklyRestDay: 7 });
    expect(res.body.days).toHaveLength(7);
    expect(res.body.days[3]).toMatchObject({ day: day(3), weekday: 4, holiday: 'Deneme Bayramı' });

    const ayse = row(res.body, 'Ayşe Merkez');
    expect(ayse.cells.map((c: any) => c.netMinutes)).toEqual([9 * H, 9 * H, 9 * H, 9 * H, 9 * H, 9 * H, 4 * H]);
    // 4. gün resmi tatil: o günün 9 saati ayrı sayılır; olağan günler 45 saat, fazla mesai yok.
    expect(ayse.totals).toMatchObject({
      workedDays: 7,
      netMinutes: 58 * H,
      regularMinutes: 45 * H,
      overtimeMinutes: 0,
      holidayWorkMinutes: 9 * H,
      restDayWorkMinutes: 4 * H,
    });
    expect(ayse.cells[6]).toMatchObject({ status: 'WORK', restDay: true });

    const burak = row(res.body, 'Burak Kadıköy');
    expect(burak.cells.map((c: any) => c.status)).toEqual(['NONE', 'ABSENT', 'LEAVE', 'WORK', 'NONE', 'NONE', 'REST']);
    expect(burak.totals).toMatchObject({ absentDays: 1, leaveDays: 1, leaveDaysByType: { ANNUAL: 1 }, holidayWorkMinutes: 5 * H, overtimeMinutes: 0 });
    // Etkin olup kaydı olmayan şube müdürü de listede (boş satır).
    expect(row(res.body, 'Müdür Merkez').totals.workedDays).toBe(0);
    expect(res.body.totals).toMatchObject({ people: 3, absentDays: 1 });
  });

  it('ayar değişince fazla mesai yeniden hesaplanır', async () => {
    // Tatili kaldır: Ayşe'nin olağan günleri 54 saat → 9 saat fazla mesai cumartesiye düşer.
    const settings = await api(A).get(`/timesheet/settings?businessId=${A.businessId}`).expect(200);
    expect(settings.body).toMatchObject({ isDefault: true, canEdit: true });
    const holiday = settings.body.holidays.find((h: any) => h.date === day(3));
    await api(A).delete(`/timesheet/holidays/${holiday.id}`).expect(204);
    let res = await api(A).get(`/timesheet?${range}`).expect(200);
    let ayse = row(res.body, 'Ayşe Merkez');
    expect(ayse.cells.map((c: any) => c.overtimeMinutes)).toEqual([0, 0, 0, 0, 0, 9 * H, 0]);
    expect(ayse.totals).toMatchObject({ regularMinutes: 45 * H, overtimeMinutes: 9 * H, restDayWorkMinutes: 4 * H });
    // Katsayılı: 45 + 9×1,5 + 4×1,5 = 64,5 saat.
    expect(ayse.totals.weightedMinutes).toBe(Math.round(64.5 * H));

    // Yalnızca günlük 8 saat sınırı: her gün 1 saat.
    await api(A)
      .put('/timesheet/settings')
      .send({ businessId: A.businessId, dailyLimitMinutes: 8 * H, weeklyLimitMinutes: null, weeklyRestDay: 7, overtimeRatePct: 200 })
      .expect(200);
    res = await api(A).get(`/timesheet?${range}`).expect(200);
    ayse = row(res.body, 'Ayşe Merkez');
    expect(ayse.totals).toMatchObject({ overtimeMinutes: 6 * H, regularMinutes: 48 * H });
    expect(res.body.settings).toMatchObject({ dailyLimitMinutes: 8 * H, weeklyLimitMinutes: null, overtimeRatePct: 200 });

    // Ayşe'nin hafta tatili yok: pazar da olağan gün (4 saat, sınırın altında).
    await api(A).put('/timesheet/rest-days').send({ businessId: A.businessId, membershipId: s1.membershipId, restDay: 0 }).expect(200);
    res = await api(A).get(`/timesheet?${range}`).expect(200);
    ayse = row(res.body, 'Ayşe Merkez');
    expect(ayse).toMatchObject({ restDay: null, restDaySource: 'person' });
    expect(ayse.totals).toMatchObject({ restDayWorkMinutes: 0, regularMinutes: 52 * H, restDays: 0 });
    // İşletme ayarına dön.
    await api(A).put('/timesheet/rest-days').send({ businessId: A.businessId, membershipId: s1.membershipId, restDay: null }).expect(200);
    res = await api(A).get(`/timesheet?${range}`).expect(200);
    expect(row(res.body, 'Ayşe Merkez')).toMatchObject({ restDay: 7, restDaySource: 'business' });
  });

  it('Türkiye resmi tatilleri: sabit günler bir kez eklenir', async () => {
    const first = await api(A).post('/timesheet/holidays/turkey').send({ businessId: A.businessId, year: 2030 }).expect(201);
    expect(first.body).toEqual({ added: 7, skipped: 0 });
    const again = await api(A).post('/timesheet/holidays/turkey').send({ businessId: A.businessId, year: 2030 }).expect(201);
    expect(again.body).toEqual({ added: 0, skipped: 7 });
    const s = await api(A).get(`/timesheet/settings?businessId=${A.businessId}`).expect(200);
    expect(s.body.holidays.filter((h: any) => h.date.startsWith('2030')).map((h: any) => h.date)).toContain('2030-10-29');
    await api(A).post('/timesheet/holidays').send({ businessId: A.businessId, from: '2030-01-01', to: '2030-03-01', name: 'Uzun' }).expect(400);
  });

  it('dışa aktarma: özet CSV, gün gün CSV ve Excel', async () => {
    const csv = await api(A).get(`/timesheet?${range}&format=csv`).expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.headers['content-disposition']).toContain(`puantaj_${day(0)}_${day(6)}_ozet.csv`);
    expect(csv.text).toContain('Fazla mesai (saat)');
    expect(csv.text).toContain('Yıllık izin (gün)');
    expect(csv.text.split('\r\n').find((l) => l.startsWith('Ayşe Merkez'))).toBeDefined();

    const grid = await api(A).get(`/timesheet?${range}&format=csv-grid`).expect(200);
    const header = grid.text.replace(/^﻿/, '').split('\r\n')[0].split(';');
    expect(header).toHaveLength(1 + 7 + 2);
    expect(grid.text.split('\r\n').find((l) => l.startsWith('Burak Kadıköy'))).toContain(';D;İ;5:00;');

    const xlsx = await api(A).get(`/timesheet?${range}&format=xlsx`).buffer(true).parse(binaryParser).expect(200);
    expect(xlsx.headers['content-type']).toContain('spreadsheetml');
    const body = xlsx.body as Buffer;
    expect(body.subarray(0, 2).toString()).toBe('PK');
    expect(body.toString('utf8')).toContain('Bordro özeti');

    const logs = await api(A).get('/account/audit-logs?action=report.exported').expect(200);
    expect(logs.body.items.some((e: any) => e.entityId === 'timesheet:xlsx')).toBe(true);
  });

  it('kapsam: şube müdürü kendi şubesi, personel göremez, başka hesap erişemez', async () => {
    const res = await api(mgr).get(`/timesheet?${range}`).expect(200);
    expect(res.body.rows.map((r: any) => r.personName).sort()).toEqual(['Ayşe Merkez', 'Müdür Merkez']);
    expect(res.body.branches.map((b: any) => b.id)).toEqual([A.branchId]);
    await api(mgr).get(`/timesheet?${range}&branchId=${kadikoyId}`).expect(403);
    await api(mgr)
      .put('/timesheet/settings')
      .send({ businessId: A.businessId, dailyLimitMinutes: null, weeklyLimitMinutes: 2700, weeklyRestDay: 7 })
      .expect(403);
    // Şube müdürü kendi şubesindeki kişinin hafta tatilini değiştirebilir, başka şubedekininkini değiştiremez.
    await api(mgr).put('/timesheet/rest-days').send({ businessId: A.businessId, membershipId: s1.membershipId, restDay: 6 }).expect(200);
    await api(mgr).put('/timesheet/rest-days').send({ businessId: A.businessId, membershipId: s2.membershipId, restDay: 6 }).expect(403);

    await api(s1).get(`/timesheet?${range}`).expect(403);

    await api(B, B).get(`/timesheet?${range}&businessId=${A.businessId}`).expect(404);
    await api(B, B).get(`/timesheet/settings?businessId=${A.businessId}`).expect(404);
    const own = await api(B, B).get(`/timesheet?${range}`).expect(200);
    expect(own.body.business.id).toBe(B.businessId);
    expect(own.body.rows.every((r: any) => r.personName !== 'Ayşe Merkez')).toBe(true);
    const settings = await api(A).get(`/timesheet/settings?businessId=${A.businessId}`).expect(200);
    await api(B, B).delete(`/timesheet/holidays/${settings.body.holidays[0].id}`).expect(404);
  });

  it('geçersiz istekler', async () => {
    await api(A).get('/timesheet?from=2026-01-01&to=2026-04-01').expect(400);
    await api(A).get('/timesheet?month=2026-13').expect(400);
    await api(A)
      .put('/timesheet/settings')
      .send({ businessId: A.businessId, dailyLimitMinutes: 10, weeklyLimitMinutes: 2700, weeklyRestDay: 7 })
      .expect(400);
    const month = await api(A).get('/timesheet?month=2026-02').expect(200);
    expect(month.body).toMatchObject({ from: '2026-02-01', to: '2026-02-28' });
    expect(month.body.days).toHaveLength(28);
  });
});
