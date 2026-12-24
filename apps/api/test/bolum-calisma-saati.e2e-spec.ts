/** Bölümler: tanım, girişte seçim, yönetici düzeltmesi ve çalışma saatinin bölüme göre ayrılması. */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { addDays, localParts } from '../src/workforce/availability';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';
import { raceKit } from './yaris-kit';

describe('bölümler', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let ali: { token: string; membershipId: string };
  let mgr: { token: string; membershipId: string };
  let mutfak: string;
  let servis: string;
  let yabanci: string;
  const yesterday = addDays(localParts(new Date(), 'Europe/Istanbul').day, -1);
  const ist = (hhmm: string) => new Date(`${yesterday}T${hhmm}:00+03:00`).toISOString();

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  async function invite(roleName: string, name: string) {
    const role = (await api(A).get('/roles').expect(200)).body.find((r: any) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('bolum'), roleId: role.id, units: [{ branchId: A.branchId }] }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken as string, membershipId: acc.body.membershipId as string };
  }
  const add = (p: { token: string }, body: object, account = A) => api(p, account).post('/departments').send({ businessId: account.businessId, ...body });
  const list = (p: { token: string }, extra = '', account = A) => api(p, account).get(`/departments?businessId=${A.businessId}${extra}`);

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Bölüm Kafe');
    B = await signup(app, 'Başka Bölüm Kafe');
    ali = await invite('Personel', 'Ali Merkez');
    mgr = await invite('Şube Müdürü', 'Müdür Merkez');
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('bölüm eklenir, adı değişir, arşivlenir; yetki ve hesap ayrımı', async () => {
    mutfak = (await add(A, { name: ' Mutfak ' }).expect(201)).body.id;
    servis = (await add(A, { name: 'Servis' }).expect(201)).body.id;
    expect((await add(A, { name: 'mutfak' }).expect(409)).body.code).toBe('NAME_TAKEN');
    await add(A, { name: ' ' }).expect(400);
    const depo = (await add(A, { name: 'Depo' }).expect(201)).body;
    expect(depo).toEqual({ id: depo.id, businessId: A.businessId, name: 'Depo', sortOrder: 2, archived: false });
    expect((await api(A).patch(`/departments/${depo.id}`).send({ name: 'Ana depo', sortOrder: 0 }).expect(200)).body).toMatchObject({ name: 'Ana depo', sortOrder: 0 });
    await api(A).patch(`/departments/${depo.id}`).send({ name: 'Servis' }).expect(409);
    expect((await api(A).post(`/departments/${depo.id}/archive`).expect(200)).body.archived).toBe(true);
    expect((await list(A).expect(200)).body.map((d: any) => d.name)).toEqual(['Mutfak', 'Servis']);
    expect((await list(A, '&archived=true').expect(200)).body.map((d: any) => d.name)).toEqual(['Ana depo']);
    await add(A, { name: 'Ana depo' }).expect(201);
    await api(A).post(`/departments/${depo.id}/restore`).expect(409);

    expect((await list(mgr).expect(200)).body).toHaveLength(3);
    await add(mgr, { name: 'Bar' }).expect(403);
    await add(ali, { name: 'Bar' }).expect(403);
    yabanci = (await add(B, { name: 'Yabancı' }, B).expect(201)).body.id;
    expect((await list(B, '', B).expect(200)).body).toEqual([]);
    await add(B, { name: 'Sızma', businessId: A.businessId }, B).expect((r) => expect([403, 404]).toContain(r.status));
    await api(B, B).patch(`/departments/${mutfak}`).send({ name: 'Sızma' }).expect(404);
    await api(B, B).post(`/departments/${mutfak}/archive`).expect(404);
    const log = await db.query(`SELECT action FROM audit_logs WHERE account_id = $1 AND action LIKE 'department.%'`, [A.accountId]);
    expect(new Set(log.rows.map((r) => r.action))).toEqual(new Set(['department.created', 'department.updated', 'department.archived']));
  });

  it('işlem geçmişi bölümün ve giriş kaydının değişikliğini alan adıyla, istek dilinde gösterir', async () => {
    const trail = async (action: string, lang = 'tr') => (await api(A).get(`/audit-trail?action=${action}&limit=1`).set('Accept-Language', lang).expect(200)).body.items[0];
    const { id: bar, sortOrder } = (await add(A, { name: 'Bar' }).expect(201)).body;
    await api(A).patch(`/departments/${bar}`).send({ name: 'Bar ve kahve', sortOrder: 7 }).expect(200);
    const change = (c: any) => [c.label, c.from, c.to];
    const updated = await trail('department.updated');
    expect(updated.meta).toMatchObject({ name: 'Bar ve kahve', businessId: A.businessId });
    expect(updated.changes.map(change)).toEqual([['Ad', 'Bar', 'Bar ve kahve'], ['Sıra', sortOrder, 7]]);
    await api(A).post(`/departments/${bar}/archive`).expect(200);
    const archived = await trail('department.archived', 'en');
    expect([archived.meta.businessId, archived.changes.map(change)]).toEqual([A.businessId, [['Archived', false, true]]]);

    const made = (await api(mgr).post('/attendance').send({ membershipId: ali.membershipId, branchId: A.branchId, departmentId: mutfak, clockInAt: ist('02:00'), clockOutAt: ist('03:00') }).expect(201)).body.id;
    expect((await trail('attendance.created')).meta).toMatchObject({ department: 'Mutfak' });
    await api(mgr).patch(`/attendance/${made}`).send({ departmentId: servis }).expect(200);
    expect((await trail('attendance.updated')).changes.map(change)).toEqual([['Çalışma bölümü', 'Mutfak', 'Servis']]);
    expect((await trail('attendance.updated', 'de')).changes.map(change)).toEqual([['Abteilung', 'Mutfak', 'Servis']]);
    await db.query(`DELETE FROM attendance_records WHERE account_id = $1`, [A.accountId]);
  });

  it('neden yazılmadan yapılan düzeltmenin nedeni okuyanın dilinde gelir; yazılmış neden değişmez', async () => {
    const id = (await api(mgr).post('/attendance').send({ membershipId: ali.membershipId, branchId: A.branchId, clockInAt: ist('02:00'), clockOutAt: ist('03:00') }).expect(201)).body.id;
    await api(mgr).patch(`/attendance/${id}`).send({ departmentId: mutfak }).expect(200);
    await api(mgr).patch(`/attendance/${id}`).send({ note: 'Kontrol' }).expect(200);
    await api(mgr).patch(`/attendance/${id}`).send({ note: 'Yeniden', reason: 'Vardiya uzadı' }).expect(200);
    // Kişinin kendi yazdığı istek, metni aynı olsa da çevrilmez.
    await api(ali).post('/attendance-corrections').send({ attendanceRecordId: id, clockInAt: ist('02:00'), clockOutAt: ist('03:30'), reason: 'Not güncellendi' }).expect(201);
    const reasons = async (lang: string, who = mgr) => (await api(who).get(`/attendance-corrections?attendanceRecordId=${id}`).set('Accept-Language', lang).expect(200)).body.map((r: any) => r.reason);
    expect(await reasons('tr')).toEqual(['Not güncellendi', 'Vardiya uzadı', 'Not güncellendi', 'Bölüm güncellendi', 'Yönetici kaydı elle ekledi']);
    const en = await reasons('en', ali);
    expect(en).toEqual(['Not güncellendi', 'Vardiya uzadı', 'Note updated', 'Department updated', 'Record added by a manager']);
    await db.query(`DELETE FROM attendance_corrections WHERE account_id = $1`, [A.accountId]);
    await db.query(`DELETE FROM attendance_records WHERE account_id = $1`, [A.accountId]);
  });

  it('yönetici açık kaydı düzeltirken yapılan çıkış silinmez', async () => {
    const holder = new Client({ connectionString: testEnv().ownerUrl });
    await holder.connect();
    const { race } = raceKit(() => db, () => holder);
    try {
      // İkincisi bugünkü ekranın isteği: açık kaydın saatlerini değişmeden gönderir.
      for (const body of [() => ({ departmentId: servis }), (clockInAt: string) => ({ clockInAt, clockOutAt: null, note: 'Kontrol' })]) {
        const open = (await api(ali).post('/attendance/clock-in').send({ branchId: A.branchId }).expect(201)).body;
        // Kişinin çıkışı yazılırken yöneticinin isteği kaydı açık okur ve yazmak için bekler.
        const leaving = { sql: `UPDATE attendance_records SET clock_out_at = clock_in_at + interval '1 minute' WHERE id = $1`, params: [open.id] };
        const [edit] = await race(leaving, () => api(mgr).patch(`/attendance/${open.id}`).send(body(open.clockInAt)));
        expect(edit).toMatchObject({ status: 200, body: { clockOutAt: expect.any(String) } });
        await db.query(`DELETE FROM attendance_corrections WHERE account_id = $1`, [A.accountId]);
        await db.query(`DELETE FROM attendance_records WHERE account_id = $1`, [A.accountId]);
      }
    } finally {
      await holder.end();
    }
  });

  it('girişte bölüm seçilir; seçmeyen eski cihaz aynen girer ve sonradan seçebilir', async () => {
    const me = (await api(ali).get('/attendance/me').expect(200)).body;
    expect(me.branches[0].departments).toEqual([{ id: mutfak, name: 'Mutfak' }, { id: servis, name: 'Servis' }, expect.objectContaining({ name: 'Ana depo' })]);
    for (const departmentId of [yabanci, '11111111-2222-4333-8444-555555555555']) {
      expect((await api(ali).post('/attendance/clock-in').send({ departmentId }).expect(400)).body.code).toBe('DEPARTMENT_NOT_FOUND');
    }
    await api(ali).post('/attendance/department').send({ departmentId: mutfak }).expect(409);
    const plain = await api(ali).post('/attendance/clock-in').send({}).expect(201);
    expect(plain.body).toMatchObject({ departmentId: null, departmentName: null });
    expect((await api(ali).post('/attendance/department').send({ departmentId: servis }).expect(200)).body).toMatchObject({ id: plain.body.id, departmentName: 'Servis' });
    await api(ali).post('/attendance/department').send({ departmentId: yabanci }).expect(400);
    // Süre geçince kişi kendi bölümünü değiştiremez.
    await db.query(`UPDATE attendance_records SET clock_in_at = clock_in_at - interval '20 minutes' WHERE id = $1`, [plain.body.id]);
    expect((await api(ali).post('/attendance/department').send({ departmentId: mutfak }).expect(409)).body.code).toBe('DEPARTMENT_CHOICE_CLOSED');
    await api(ali).post('/attendance/clock-out').send({}).expect(201);
    const chosen = await api(ali).post('/attendance/clock-in').send({ departmentId: mutfak }).expect(201);
    expect(chosen.body).toMatchObject({ departmentId: mutfak, departmentName: 'Mutfak' });
    await api(ali).post('/attendance/clock-out').send({}).expect(201);
    await db.query(`DELETE FROM attendance_records WHERE account_id = $1`, [A.accountId]);
  });

  it('yönetici bölümü yazar ve düzeltir; çalışma saati bölüme göre ayrılır', async () => {
    const manual = (from: string, to: string, extra: object = {}) =>
      api(mgr).post('/attendance').send({ membershipId: ali.membershipId, branchId: A.branchId, clockInAt: ist(from), clockOutAt: ist(to), ...extra });
    await manual('08:00', '12:00', { departmentId: yabanci }).expect(400);
    await manual('08:00', '12:00', { departmentId: mutfak }).expect(201);
    const second = (await manual('13:00', '16:00').expect(201)).body;
    await manual('17:00', '19:00').expect(201);
    const fixed = await api(mgr).patch(`/attendance/${second.id}`).send({ departmentId: servis }).expect(200);
    expect(fixed.body).toMatchObject({ departmentName: 'Servis', clockInAt: ist('13:00'), clockOutAt: ist('16:00') });
    // Bölüm göndermeyen eski ekran bölümü silmez.
    expect((await api(mgr).patch(`/attendance/${second.id}`).send({ note: 'Kontrol' }).expect(200)).body.departmentName).toBe('Servis');
    const history = await db.query(`SELECT old_values, new_values, reason FROM attendance_corrections WHERE attendance_record_id = $1 ORDER BY created_at`, [second.id]);
    expect(history.rows[1]).toMatchObject({ old_values: { department: null }, new_values: { department: 'Servis' }, reason: 'Bölüm güncellendi' });

    await api(A).post(`/departments/${servis}/archive`).expect(200);
    const report = (await api(mgr).get(`/reports/working-hours?from=${yesterday}&to=${yesterday}&branchId=${A.branchId}`).expect(200)).body;
    const row = report.rows.find((r: any) => r.membershipId === ali.membershipId);
    expect(row.activeMinutes).toBe(540);
    const split = [
      { departmentId: mutfak, departmentName: 'Mutfak', recordCount: 1, presenceMinutes: 240, breakMinutes: 0, activeMinutes: 240 },
      { departmentId: servis, departmentName: 'Servis', recordCount: 1, presenceMinutes: 180, breakMinutes: 0, activeMinutes: 180 },
      { departmentId: null, departmentName: null, recordCount: 1, presenceMinutes: 120, breakMinutes: 0, activeMinutes: 120 },
    ];
    expect(row.departments).toEqual(split);
    expect(report.departments).toEqual(split.map((d) => ({ ...d, people: 1 })));
    const own = (await api(ali).get(`/reports/working-hours?from=${yesterday}&to=${yesterday}`));
    if (own.status === 200) expect(own.body.rows).toHaveLength(1);
    const csv = await api(mgr).get(`/reports/working-hours?from=${yesterday}&to=${yesterday}&branchId=${A.branchId}&format=csv`).expect(200);
    expect(csv.text).not.toContain('Mutfak');
    await api(mgr).get(`/reports/working-hours?from=${yesterday}&to=${yesterday}&branchId=${A.branchId}&format=xlsx`).expect(200);
  });

  it('aynı anda eklenen ya da geri alınan aynı adın yalnız biri kalır', async () => {
    const both = await Promise.all(['Paket', 'PAKET', 'paket'].map((name) => add(A, { name })));
    expect(both.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect(both.filter((r) => r.status === 409).every((r) => r.body.code === 'NAME_TAKEN')).toBe(true);
    const first = both.find((r) => r.status === 201)!.body.id;
    await api(A).post(`/departments/${first}/archive`).expect(200);
    const second = (await add(A, { name: 'Paket' }).expect(201)).body.id;
    await api(A).post(`/departments/${second}/archive`).expect(200);
    const back = await Promise.all([first, second].map((id) => api(A).post(`/departments/${id}/restore`)));
    expect(back.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it('saniyeli girişlerde raporun bölümleri kişinin ve raporun toplamını verir', async () => {
    const day = addDays(yesterday, -3);
    for (const [h, dep] of [[8, mutfak], [10, null], [12, servis]] as const) {
      await db.query(
        `INSERT INTO attendance_records (id, account_id, branch_id, membership_id, clock_in_at, clock_out_at, department_id, source, created_at, updated_at)
         VALUES (gen_random_uuid(), $1, $2, $3, ($4::timestamptz AT TIME ZONE 'UTC'), ($4::timestamptz AT TIME ZONE 'UTC') + interval '1 hour 20 seconds', $5, 'SELF', now(), now())`,
        [A.accountId, A.branchId, ali.membershipId, `${day}T${String(h).padStart(2, '0')}:00:00+03:00`, dep],
      );
    }
    const report = (await api(mgr).get(`/reports/working-hours?from=${day}&to=${day}&branchId=${A.branchId}`).expect(200)).body;
    const total = (list: any[]) => list.reduce((n, d) => n + d.activeMinutes, 0);
    expect(report.totals.activeMinutes).toBe(181);
    expect(report.rows.map((r: any) => total(r.departments))).toEqual(report.rows.map((r: any) => r.activeMinutes));
    expect(total(report.departments)).toBe(181);

    // Süreye göre dağıtılan havuz aynı saati kullanır.
    await api(A).put('/modules/BONUS').send({ enabled: true }).expect(200);
    const share = (await api(A).post('/bonus/shares').send({ businessId: A.businessId, branchId: A.branchId, name: 'Saat', periodStart: day, periodEnd: day, method: 'HOURS', poolAmount: 1000 }).expect(201)).body;
    expect(share.lines.find((l: any) => l.membershipId === ali.membershipId).minutes).toBe(181);
  });
});
