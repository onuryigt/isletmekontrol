/**
 * 41. aşama (4): altı sütunlu çalışma saatleri raporu, indirilebilir vardiya
 * listesi ve giriş-çıkış kayıtlarında rol bilgisi.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

interface Person {
  token: string;
  membershipId: string;
}

describe('çalışma saatleri raporu ve vardiya listesi', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let ali: Person;
  let ece: Person;
  let cem: Person; // Kadıköy
  let mgr: Person; // Merkez şube müdürü
  let staffRoleId: string;
  // Geçen ayın ilk haftası: bugünden bağımsız sabit günler (İstanbul saatiyle).
  const now = new Date();
  const base = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 5));
  const day = (offset: number) => new Date(base.getTime() + offset * 86_400_000).toISOString().slice(0, 10);
  /** İstanbul saatiyle (UTC+3) verilen gün ve saat. */
  const at = (offset: number, h: number, m = 0) => new Date(base.getTime() + offset * 86_400_000 + (h - 3) * 3_600_000 + m * 60_000);
  const from = day(0);
  const to = day(6);

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const server = () => app.getHttpServer();

  async function invite(roleName: string, units: object[], name: string): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('cs'), roleId: role.id, units }).expect(201);
    const acc = await request(server())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }
  const shift = (p: Person, branchId: string, s: Date, e: Date) =>
    db.query(
      `INSERT INTO shifts (id, account_id, branch_id, membership_id, starts_at, ends_at, created_by_id, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, now())`,
      [A.accountId, branchId, p.membershipId, s, e, A.userId],
    );
  async function worked(p: Person, branchId: string, s: Date, e: Date, breaks: [Date, Date][] = []) {
    const rec = await api(A).post('/attendance').send({ membershipId: p.membershipId, branchId, clockInAt: s.toISOString(), clockOutAt: e.toISOString(), reason: 'Geçmiş kayıt' }).expect(201);
    for (const [bs, be] of breaks) {
      await db.query(
        `INSERT INTO attendance_breaks (id, account_id, attendance_record_id, membership_id, started_at, ended_at, limit_minutes, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, 30, now())`,
        [A.accountId, rec.body.id, p.membershipId, bs, be],
      );
    }
    return rec.body.id as string;
  }
  const row = (body: any, p: Person) => body.rows.find((r: any) => r.membershipId === p.membershipId);

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Rapor Kafe');
    B = await signup(app, 'Başka Hesap');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    ali = await invite('Personel', [{ branchId: A.branchId }], 'Ali Merkez');
    ece = await invite('Vardiya Sorumlusu', [{ branchId: A.branchId }], 'Ece Merkez');
    cem = await invite('Personel', [{ branchId: kadikoyId }], 'Cem Kadıköy');
    mgr = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Müdür Merkez');
    staffRoleId = (await api(A).get('/roles').expect(200)).body.find((r: any) => r.name === 'Personel').id;

    // Ali: 1. gün 09-17 vardiya, 08:30-18:00 çalıştı, 12:00-12:30 mola. 2. gün 09-17 vardiya, gelmedi.
    await shift(ali, A.branchId, at(0, 9), at(0, 17));
    await worked(ali, A.branchId, at(0, 8, 30), at(0, 18), [[at(0, 12), at(0, 12, 30)]]);
    await shift(ali, A.branchId, at(1, 9), at(1, 17));
    // Ece: 1. gün 10-16 vardiya, 10:20-15:00 çalıştı (geç geldi, erken çıktı). 3. gün vardiyasız 3 saat.
    await shift(ece, A.branchId, at(0, 10), at(0, 16));
    await worked(ece, A.branchId, at(0, 10, 20), at(0, 15));
    await worked(ece, A.branchId, at(2, 9), at(2, 12));
    // Cem (Kadıköy): 2. gün 12-20 vardiya, tam çalıştı.
    await shift(cem, kadikoyId, at(1, 12), at(1, 20));
    await worked(cem, kadikoyId, at(1, 12), at(1, 20));
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  describe('çalışma saatleri raporu', () => {
    it('altı sütunu kişi bazında hesaplar; gün gün ayrıntı ve toplam verir', async () => {
      const r = await api(A).get(`/reports/working-hours?from=${from}&to=${to}`).expect(200);
      expect(r.body.rows.map((x: any) => x.personName)).toEqual(['Ali Merkez', 'Cem Kadıköy', 'Ece Merkez']);
      expect(row(r.body, ali)).toMatchObject({
        roleName: 'Personel', branchNames: ['Merkez'], shiftCount: 2, workedDays: 1, missedShifts: 1,
        plannedMinutes: 960, presenceMinutes: 570, breakMinutes: 30, activeMinutes: 540, limitedMinutes: 450, differenceMinutes: -510,
      });
      expect(row(r.body, ali).days).toEqual([
        { day: day(0), shiftCount: 1, recordCount: 1, plannedMinutes: 480, presenceMinutes: 570, breakMinutes: 30, activeMinutes: 540, limitedMinutes: 450, differenceMinutes: -30 },
        { day: day(1), shiftCount: 1, recordCount: 0, plannedMinutes: 480, presenceMinutes: 0, breakMinutes: 0, activeMinutes: 0, limitedMinutes: 0, differenceMinutes: -480 },
      ]);
      expect(row(r.body, ece)).toMatchObject({ roleName: 'Vardiya Sorumlusu', plannedMinutes: 360, presenceMinutes: 460, breakMinutes: 0, activeMinutes: 460, limitedMinutes: 280, differenceMinutes: -80, missedShifts: 0 });
      expect(row(r.body, cem)).toMatchObject({ branchNames: ['Kadıköy'], plannedMinutes: 480, limitedMinutes: 480, differenceMinutes: 0 });
      expect(r.body.totals).toMatchObject({ people: 3, shiftCount: 4, missedShifts: 1, plannedMinutes: 1800, presenceMinutes: 1510, breakMinutes: 30, activeMinutes: 1480, limitedMinutes: 1210, differenceMinutes: -590 });
      expect(r.body.roles.map((x: any) => x.name)).toEqual(['Personel', 'Vardiya Sorumlusu']);
    });

    it('şube, rol ve kişiye göre süzülür; dönem sınırı ve tarih doğrulanır', async () => {
      const byBranch = await api(A).get(`/reports/working-hours?from=${from}&to=${to}&branchId=${kadikoyId}`).expect(200);
      expect(byBranch.body.rows.map((x: any) => x.personName)).toEqual(['Cem Kadıköy']);
      const byRole = await api(A).get(`/reports/working-hours?from=${from}&to=${to}&roleId=${staffRoleId}`).expect(200);
      expect(byRole.body.rows.map((x: any) => x.personName)).toEqual(['Ali Merkez', 'Cem Kadıköy']);
      expect(byRole.body.totals.people).toBe(2);
      const one = await api(A).get(`/reports/working-hours?from=${from}&to=${to}&membershipId=${ece.membershipId}`).expect(200);
      expect(one.body.rows).toHaveLength(1);
      const dayOnly = await api(A).get(`/reports/working-hours?from=${day(1)}&to=${day(1)}`).expect(200);
      expect(dayOnly.body.rows.map((x: any) => x.personName)).toEqual(['Ali Merkez', 'Cem Kadıköy']);
      await api(A).get(`/reports/working-hours?from=${to}&to=${from}`).expect(400);
      await api(A).get(`/reports/working-hours?from=2026-01-01&to=2026-12-31`).expect(400);
      await api(A).get(`/reports/working-hours?from=dün`).expect(400);
    });

    it('şube müdürü yalnızca kendi şubesini görür; personel ve başka hesap göremez', async () => {
      const merkez = await api(mgr).get(`/reports/working-hours?from=${from}&to=${to}`).expect(200);
      expect(merkez.body.rows.map((x: any) => x.personName)).toEqual(['Ali Merkez', 'Ece Merkez']);
      const other = await api(mgr).get(`/reports/working-hours?from=${from}&to=${to}&branchId=${kadikoyId}`).expect(200);
      expect(other.body.rows).toHaveLength(0);
      await api(ali).get(`/reports/working-hours?from=${from}&to=${to}`).expect(403);
      const b = await api(B, B).get(`/reports/working-hours?from=${from}&to=${to}&branchId=${A.branchId}`).expect(200);
      expect(b.body.rows).toHaveLength(0);
      const b2 = await api(B, B).get(`/reports/working-hours?from=${from}&to=${to}&membershipId=${ali.membershipId}`).expect(200);
      expect(b2.body.rows).toHaveLength(0);
    });

    it('CSV ve Excel olarak iner; indirme denetim kaydına düşer', async () => {
      const csv = await api(A).get(`/reports/working-hours?from=${from}&to=${to}&format=csv`).expect(200);
      expect(csv.headers['content-type']).toContain('text/csv');
      expect(csv.headers['content-disposition']).toBe(`attachment; filename="calisma-saatleri_${from}_${to}.csv"`);
      const lines = csv.text.replace(/^﻿/, '').trim().split('\r\n');
      expect(lines[0]).toBe('Kişi;Rol;Şube;Vardiya sayısı;Çalışılan gün;Gelinmeyen vardiya günü;Tanımlı vardiya (saat);Vardiyada geçen (saat);Mola (saat);Aktif çalışma (saat);Vardiyayla sınırlı (saat);Fark (saat)');
      expect(lines[1]).toBe("Ali Merkez;Personel;Merkez;2;1;1;16;9,50;0,50;9;7,50;'-8,50".replace("'-8,50", '-8,50'));
      const xlsx = await api(A).get(`/reports/working-hours?from=${from}&to=${to}&format=xlsx`).buffer(true).parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      }).expect(200);
      expect(xlsx.headers['content-type']).toContain('spreadsheetml');
      expect((xlsx.body as Buffer).subarray(0, 2).toString()).toBe('PK');
      await api(mgr).get(`/reports/working-hours?from=${from}&to=${to}&format=pdf`).expect(400);
      const log = await db.query(`SELECT entity_id FROM audit_logs WHERE account_id = $1 AND action = 'report.exported' AND entity_id LIKE 'working-hours:%' ORDER BY created_at`, [A.accountId]);
      expect(log.rows.map((x) => x.entity_id)).toEqual(['working-hours:csv', 'working-hours:xlsx']);
    });
  });

  describe('vardiya listesi', () => {
    it('gün gün tabloyu, günlük toplamları ve kişi toplamlarını verir', async () => {
      const r = await api(A).get(`/shift-list?from=${from}&to=${to}`).expect(200);
      expect(r.body.days).toHaveLength(7);
      expect(r.body.title).toBe('Tüm şubeler');
      expect(r.body.rows.map((x: any) => x.personName)).toEqual(['Ali Merkez', 'Cem Kadıköy', 'Ece Merkez']);
      const a = row(r.body, ali);
      expect(a).toMatchObject({ shiftCount: 2, totalMinutes: 960, roleName: 'Personel' });
      expect(a.cells[day(0)]).toMatchObject({ text: '09:00–17:00 (Merkez)', minutes: 480 });
      expect(a.cells[day(2)]).toBeUndefined();
      expect(r.body.dayTotals[day(0)]).toEqual({ people: 2, minutes: 840 });
      expect(r.body.dayTotals[day(1)]).toEqual({ people: 2, minutes: 960 });
      expect(r.body.totals).toEqual({ people: 3, shiftCount: 4, totalMinutes: 1800 });
      // Tek şube seçilince şube adı hücrede yinelenmez.
      const one = await api(A).get(`/shift-list?from=${from}&to=${to}&branchId=${A.branchId}`).expect(200);
      expect(one.body.title).toBe('Rapor Kafe · Merkez');
      expect(row(one.body, ali).cells[day(0)].text).toBe('09:00–17:00');
      expect(one.body.rows).toHaveLength(2);
      const role = await api(A).get(`/shift-list?from=${from}&to=${to}&roleId=${staffRoleId}`).expect(200);
      expect(role.body.rows.map((x: any) => x.personName)).toEqual(['Ali Merkez', 'Cem Kadıköy']);
    });

    it('personel yalnızca kendi vardiyalarını, şube müdürü kendi şubesini alır; başka hesap boş görür', async () => {
      const mine = await api(ali).get(`/shift-list?from=${from}&to=${to}`).expect(200);
      expect(mine.body.rows.map((x: any) => x.personName)).toEqual(['Ali Merkez']);
      const merkez = await api(mgr).get(`/shift-list?from=${from}&to=${to}`).expect(200);
      expect(merkez.body.rows.map((x: any) => x.personName)).toEqual(['Ali Merkez', 'Ece Merkez']);
      expect((await api(mgr).get(`/shift-list?from=${from}&to=${to}&branchId=${kadikoyId}`).expect(200)).body.rows).toHaveLength(0);
      const b = await api(B, B).get(`/shift-list?from=${from}&to=${to}&branchId=${A.branchId}`).expect(200);
      expect(b.body.rows).toHaveLength(0);
      expect(b.body.title).toBe('Tüm şubeler');
    });

    it('aralık zorunludur ve en çok 62 gündür; CSV ve Excel olarak iner', async () => {
      await api(A).get('/shift-list').expect(400);
      await api(A).get(`/shift-list?from=${from}&to=${day(70)}`).expect(400);
      const csv = await api(A).get(`/shift-list?from=${from}&to=${day(1)}&format=csv`).expect(200);
      const lines = csv.text.replace(/^﻿/, '').trim().split('\r\n');
      expect(lines[0].split(';').slice(0, 2)).toEqual(['Kişi', 'Rol']);
      expect(lines[0].split(';')).toHaveLength(6);
      expect(lines[1]).toBe('Ali Merkez;Personel;09:00–17:00 (Merkez);09:00–17:00 (Merkez);2;16');
      const xlsx = await api(ali).get(`/shift-list?from=${from}&to=${to}&format=xlsx`).expect(200);
      expect(xlsx.headers['content-disposition']).toBe(`attachment; filename="vardiya-listesi_${from}_${to}.xlsx"`);
    });
  });

  it('giriş-çıkış kayıtları rol bilgisiyle gelir (role göre süzmek için)', async () => {
    const list = await api(A).get(`/attendance?from=${at(0, 0).toISOString()}&to=${at(7, 0).toISOString()}`).expect(200);
    const mine = list.body.find((r: any) => r.membershipId === ece.membershipId);
    expect(mine).toMatchObject({ roleName: 'Vardiya Sorumlusu' });
    expect(list.body.find((r: any) => r.membershipId === ali.membershipId).roleId).toBe(staffRoleId);
  });
});
