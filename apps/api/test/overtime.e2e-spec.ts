/**
 * 41. aşama (2): ikinci onay (erken giriş, geç çıkış, erken çıkış), fazla
 * mesai bildirimi ve kararı, düzeltme geçmişi ve talepleri, puantaja akış.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';
import { istanbulDay } from './saat-kit';

interface Person {
  token: string;
  membershipId: string;
}
const MIN = 60_000;
const HOUR = 60 * MIN;

describe('fazla mesai, ikinci onay ve düzeltme geçmişi', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let ali: Person;
  let ece: Person;
  let cem: Person; // Kadıköy
  let mgr: Person; // Merkez şube müdürü
  let kadikoyMgr: Person;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const server = () => app.getHttpServer();

  async function invite(roleName: string, units: object[], name: string): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('fm'), roleId: role.id, units }).expect(201);
    const acc = await request(server())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }
  const notes = async (p: Person, kind: string) => (await api(p).get('/notifications?limit=30').expect(200)).body.items.filter((n: any) => n.kind === kind);
  const iso = (ms: number) => new Date(ms).toISOString();
  /** Vardiyayı doğrudan yazar: geçmişte başlayan vardiya uçtan eklenemeyebilir. */
  async function shift(p: Person, branchId: string, startMs: number, endMs: number) {
    const r = await db.query(
      `INSERT INTO shifts (id, account_id, branch_id, membership_id, starts_at, ends_at, created_by_id, updated_at)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, now()) RETURNING id`,
      [A.accountId, branchId, p.membershipId, new Date(startMs), new Date(endMs), A.userId],
    );
    return r.rows[0].id as string;
  }
  const clearShifts = (p: Person) => db.query(`DELETE FROM shifts WHERE membership_id = $1`, [p.membershipId]);
  const backdateOpen = (p: Person, minutes: number) =>
    db.query(`UPDATE attendance_records SET clock_in_at = clock_in_at - ($2 || ' minutes')::interval WHERE membership_id = $1 AND clock_out_at IS NULL`, [p.membershipId, minutes]);

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Mesai Kafe');
    B = await signup(app, 'Başka Hesap');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    ali = await invite('Personel', [{ branchId: A.branchId }], 'Ali Merkez');
    ece = await invite('Personel', [{ branchId: A.branchId }], 'Ece Merkez');
    cem = await invite('Personel', [{ branchId: kadikoyId }], 'Cem Kadıköy');
    mgr = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Müdür Merkez');
    kadikoyMgr = await invite('Şube Müdürü', [{ branchId: kadikoyId }], 'Müdür Kadıköy');
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  describe('ikinci onay', () => {
    it('kapalıyken (varsayılan) erken giriş sorulmaz', async () => {
      await shift(ali, A.branchId, Date.now() + 2 * HOUR, Date.now() + 8 * HOUR);
      const rec = await api(ali).post('/attendance/clock-in').send({}).expect(201);
      expect(rec.body.clockInConfirm).toBeNull();
      await api(ali).post('/attendance/clock-out').send({}).expect(201);
      await db.query(`DELETE FROM attendance_records WHERE membership_id = $1`, [ali.membershipId]);
    });

    it('açılınca erken girişte onay istenir; onayla giriş kaydedilir ve işaretlenir', async () => {
      await api(A).put('/attendance-policy').send({ businessId: A.businessId, secondConfirmEnabled: true, earlyCheckInMinutes: 30, lateCheckOutMinutes: 30, earlyCheckOutMinutes: 15 }).expect(200);
      const ask = await api(ali).post('/attendance/clock-in').send({}).expect(409);
      expect(ask.body).toMatchObject({ code: 'CONFIRM_REQUIRED', kind: 'EARLY_IN', ticket: null });
      expect(ask.body.minutes).toBeGreaterThanOrEqual(119);
      expect(ask.body.message).toContain('erken giriş yapıyorsunuz');
      expect((await api(ali).get('/attendance/me').expect(200)).body.open).toBeNull();
      // Yanlış türde onay kabul edilmez.
      await api(ali).post('/attendance/clock-in').send({ confirm: 'LATE_OUT' }).expect(409);
      const rec = await api(ali).post('/attendance/clock-in').send({ confirm: 'EARLY_IN' }).expect(201);
      expect(rec.body.clockInConfirm).toBe('EARLY_IN');
    });

    it('erken çıkışta onay istenir; onayla çıkış kaydedilir', async () => {
      const ask = await api(ali).post('/attendance/clock-out').send({}).expect(409);
      expect(ask.body).toMatchObject({ code: 'CONFIRM_REQUIRED', kind: 'EARLY_OUT' });
      const out = await api(ali).post('/attendance/clock-out').send({ confirm: 'EARLY_OUT' }).expect(201);
      expect(out.body.clockOutConfirm).toBe('EARLY_OUT');
      expect(out.body.overtime).toBeUndefined();
    });

    it('geç çıkış fazla mesai bildirimine dönüşür; müdüre bildirim gider', async () => {
      await clearShifts(ece);
      // Vardiya 8 saat önce başladı, 47 dk önce bitti; kişi vardiya başında giriş yapmış.
      await shift(ece, A.branchId, Date.now() - 8 * HOUR - 47 * MIN, Date.now() - 47 * MIN);
      await api(ece).post('/attendance/clock-in').send({}).expect(201);
      await backdateOpen(ece, 8 * 60 + 47);
      const ask = await api(ece).post('/attendance/clock-out').send({}).expect(409);
      expect(ask.body).toMatchObject({ code: 'CONFIRM_REQUIRED', kind: 'LATE_OUT', minutes: 47 });
      const out = await api(ece).post('/attendance/clock-out').send({ confirm: 'LATE_OUT', overtime: true, overtimeNote: 'Kapanış uzadı' }).expect(201);
      expect(out.body.clockOutConfirm).toBe('LATE_OUT');
      expect(out.body.overtime).toMatchObject({ declaredMinutes: 47, status: 'PENDING' });
      const team = await notes(mgr, 'OVERTIME_DECLARED');
      expect(team).toHaveLength(1);
      expect(team[0].title).toBe('Ece Merkez 47 dk fazla mesai bildirdi');
      expect(await notes(kadikoyMgr, 'OVERTIME_DECLARED')).toHaveLength(0);
      const mine = await api(ece).get('/overtime/mine').expect(200);
      expect(mine.body).toEqual([expect.objectContaining({ status: 'PENDING', declaredMinutes: 47, source: 'CLOCK_OUT', note: 'Kapanış uzadı', canCancel: true, canDecide: false })]);
    });

    it('geç çıkışta "fazla mesai değil" denirse bildirim açılmaz', async () => {
      await clearShifts(cem);
      await shift(cem, kadikoyId, Date.now() - 6 * HOUR, Date.now() - 40 * MIN);
      await api(cem).post('/attendance/clock-in').send({}).expect(201);
      await backdateOpen(cem, 6 * 60);
      const out = await api(cem).post('/attendance/clock-out').send({ confirm: 'LATE_OUT', overtime: false }).expect(201);
      expect(out.body.overtime).toBeUndefined();
      expect((await api(cem).get('/overtime/mine').expect(200)).body).toEqual([]);
    });

    it('kioskta onay sorusu bilet verir; bilet kodu yeniden okutmadan yanıtlamayı sağlar', async () => {
      const created = await api(A).post('/kiosks').send({ branchId: A.branchId, name: 'Kapı' }).expect(201);
      const paired = await request(server()).post('/kiosk/pair').send({ code: created.body.pairingCode }).expect(200);
      const qr = await request(server()).get('/kiosk/qr').set('Authorization', `Bearer ${paired.body.deviceToken}`).expect(200);
      await db.query(`DELETE FROM attendance_records WHERE membership_id = $1`, [ali.membershipId]);
      const ask = await api(ali).post('/attendance/qr').send({ token: qr.body.token }).expect(409);
      expect(ask.body).toMatchObject({ code: 'CONFIRM_REQUIRED', kind: 'EARLY_IN' });
      expect(ask.body.ticket).toMatch(/^T1\./);
      // Bilet kişiye bağlıdır: başkası kullanamaz.
      await api(ece).post('/attendance/qr').send({ token: ask.body.ticket, confirm: 'EARLY_IN' }).expect(400);
      const done = await api(ali).post('/attendance/qr').send({ token: ask.body.ticket, confirm: 'EARLY_IN' }).expect(200);
      expect(done.body).toMatchObject({ action: 'in', record: { clockInMethod: 'QR', clockInConfirm: 'EARLY_IN' } });
      await api(ali).post('/attendance/clock-out').send({ confirm: 'EARLY_OUT' }).expect(201);
    });
  });

  describe('fazla mesai kararı', () => {
    let eceOvertimeId: string;

    it('liste özet ve kişi toplamlarıyla gelir; müdür yalnızca kendi şubesini görür', async () => {
      const list = await api(mgr).get('/overtime').expect(200);
      expect(list.body.summary).toMatchObject({ total: 1, pending: { count: 1, minutes: 47 }, approved: { count: 0, minutes: 0 } });
      expect(list.body.people).toEqual([expect.objectContaining({ personName: 'Ece Merkez', pendingMinutes: 47, approvedMinutes: 0 })]);
      expect(list.body.rows[0]).toMatchObject({ canDecide: true, statusLabel: 'Onay bekliyor', sourceLabel: 'Çıkışta bildirildi' });
      eceOvertimeId = list.body.rows[0].id;
      expect((await api(kadikoyMgr).get('/overtime').expect(200)).body.rows).toEqual([]);
      // Personel listeyi yalnızca kendi kayıtlarıyla görür.
      expect((await api(ali).get('/overtime').expect(200)).body.rows).toEqual([]);
      expect((await api(ece).get('/overtime').expect(200)).body.rows).toHaveLength(1);
    });

    it('personel, başka şubenin müdürü ve başka hesap karar veremez', async () => {
      await api(ece).post(`/overtime/${eceOvertimeId}/decide`).send({ decision: 'APPROVED' }).expect(403);
      await api(kadikoyMgr).post(`/overtime/${eceOvertimeId}/decide`).send({ decision: 'APPROVED' }).expect(403);
      await api(B, B).post(`/overtime/${eceOvertimeId}/decide`).send({ decision: 'APPROVED' }).expect(404);
      expect((await api(B, B).get('/overtime').expect(200)).body.rows).toEqual([]);
      const bulk = await api(B, B).post('/overtime/bulk').send({ ids: [eceOvertimeId], decision: 'APPROVED' }).expect(200);
      expect(bulk.body).toMatchObject({ done: 0, failed: 1 });
    });

    it('süreyi düzelterek onaylamak neden ister; eski ve yeni süre kayıtta kalır', async () => {
      await api(mgr).post(`/overtime/${eceOvertimeId}/decide`).send({ decision: 'APPROVED', approvedMinutes: 30 }).expect(400);
      const res = await api(mgr).post(`/overtime/${eceOvertimeId}/decide`).send({ decision: 'APPROVED', approvedMinutes: 30, note: 'Kapanış 30 dk sürdü' }).expect(200);
      expect(res.body).toMatchObject({ status: 'APPROVED', declaredMinutes: 47, approvedMinutes: 30, adjusted: true, decisionNote: 'Kapanış 30 dk sürdü', decidedByName: 'Müdür Merkez' });
      const told = await notes(ece, 'OVERTIME_DECIDED');
      expect(told[0].title).toContain('30 dk olarak onaylandı');
      const log = await db.query(`SELECT meta FROM audit_logs WHERE action = 'overtime.decided' AND entity_id = $1`, [eceOvertimeId]);
      expect(log.rows[0].meta).toMatchObject({ before: { status: 'PENDING', approvedMinutes: null }, after: { status: 'APPROVED', approvedMinutes: 30 }, declaredMinutes: 47 });
    });

    it('verilmiş karar nedenle değiştirilir; reddetmek neden ister', async () => {
      await api(mgr).post(`/overtime/${eceOvertimeId}/decide`).send({ decision: 'REJECTED' }).expect(400);
      await api(mgr).post(`/overtime/${eceOvertimeId}/decide`).send({ decision: 'APPROVED', approvedMinutes: 30, note: 'aynı karar' }).expect(409);
      const again = await api(mgr).post(`/overtime/${eceOvertimeId}/decide`).send({ decision: 'APPROVED', note: 'Kamera kaydına bakıldı, 47 dk doğru' }).expect(200);
      expect(again.body).toMatchObject({ approvedMinutes: 47, adjusted: false });
    });

    it('yönetici elle ekler, çalışan sonradan bildirir ve geri çeker; toplu onay', async () => {
      const day = new Date().toISOString().slice(0, 10);
      await api(ali).post('/overtime').send({ membershipId: ali.membershipId, branchId: A.branchId, workDate: day, minutes: 60, note: 'Sayım' }).expect(403);
      await api(mgr).post('/overtime').send({ membershipId: cem.membershipId, branchId: kadikoyId, workDate: day, minutes: 60, note: 'Sayım' }).expect(403);
      await api(mgr).post('/overtime').send({ membershipId: cem.membershipId, branchId: A.branchId, workDate: day, minutes: 60, note: 'Sayım' }).expect(400);
      const manual = await api(mgr).post('/overtime').send({ membershipId: ali.membershipId, branchId: A.branchId, workDate: day, minutes: 60, note: 'Sayım gecesi' }).expect(201);
      expect(manual.body).toMatchObject({ status: 'APPROVED', approvedMinutes: 60, source: 'MANAGER' });
      const waiting = await api(mgr).post('/overtime').send({ membershipId: ali.membershipId, branchId: A.branchId, workDate: day, minutes: 20, note: 'Teslimat bekledi', approve: false }).expect(201);
      expect(waiting.body.status).toBe('PENDING');

      // Ali'nin kapanmış kaydı için sonradan bildirim.
      const recs = await api(ali).get('/attendance/me').expect(200);
      const recordId = recs.body.recent[0].id;
      await db.query(`UPDATE attendance_records SET clock_in_at = clock_out_at - interval '3 hours' WHERE id = $1`, [recordId]);
      await api(ece).post('/overtime/declare').send({ attendanceRecordId: recordId, minutes: 30 }).expect(404);
      await api(ali).post('/overtime/declare').send({ attendanceRecordId: recordId, minutes: 600 }).expect(400);
      const self = await api(ali).post('/overtime/declare').send({ attendanceRecordId: recordId, minutes: 30, note: 'Temizlik' }).expect(201);
      expect(self.body).toMatchObject({ status: 'PENDING', source: 'SELF' });
      await api(ali).post('/overtime/declare').send({ attendanceRecordId: recordId, minutes: 10 }).expect(409);
      await api(ece).post(`/overtime/${self.body.id}/cancel`).expect(404);
      const cancelled = await api(ali).post(`/overtime/${self.body.id}/cancel`).expect(200);
      expect(cancelled.body.status).toBe('CANCELLED');
      // Geri çekilen bildirimden sonra yenisi açılabilir.
      const self2 = await api(ali).post('/overtime/declare').send({ attendanceRecordId: recordId, minutes: 25 }).expect(201);

      const bulk = await api(mgr).post('/overtime/bulk').send({ ids: [waiting.body.id, self2.body.id, self.body.id], decision: 'APPROVED' }).expect(200);
      expect(bulk.body).toMatchObject({ done: 2, failed: 1 });
      expect(bulk.body.results.find((r: any) => r.id === self.body.id)).toMatchObject({ ok: false, message: 'Bu bildirim geri çekilmiş.' });
      const list = await api(mgr).get(`/overtime?membershipId=${ali.membershipId}&status=APPROVED`).expect(200);
      expect(list.body.rows).toHaveLength(3);
      expect(list.body.summary.approved).toMatchObject({ count: 3, minutes: 105 });
    });

    it('onaylı fazla mesai puantaja akar', async () => {
      // Aralık verilmezse bu ay gelir; ayın ilk saatlerinde saatler önceki mesai geçen aydadır.
      const range = `from=${istanbulDay(Date.now() - 7 * 24 * HOUR)}&to=${istanbulDay(Date.now())}`;
      const ts = await api(A).get(`/timesheet?businessId=${A.businessId}&${range}`).expect(200);
      const row = ts.body.rows.find((r: any) => r.membershipId === ali.membershipId);
      expect(row.approvedOvertimeMinutes).toBe(105);
      expect(row.pendingOvertimeMinutes).toBe(0);
      expect(Object.values(row.overtimeDays)).toEqual([{ approved: 105, pending: 0 }]);
      const eceRow = ts.body.rows.find((r: any) => r.membershipId === ece.membershipId);
      expect(eceRow.approvedOvertimeMinutes).toBe(47);
      expect(ts.body.totals.approvedOvertimeMinutes).toBe(152);
      const csv = await api(A).get(`/timesheet?businessId=${A.businessId}&${range}&format=csv`).expect(200);
      expect(csv.text).toContain('Onaylı fazla mesai (saat)');
    });
  });

  describe('düzeltme geçmişi ve talepleri', () => {
    let recordId: string;

    it('yönetici düzeltmesi neden ister; eski ve yeni değerler geçmişe yazılır', async () => {
      const start = Date.now() - 30 * HOUR;
      const added = await api(mgr).post('/attendance').send({ membershipId: ali.membershipId, branchId: A.branchId, clockInAt: iso(start), clockOutAt: iso(start + 8 * HOUR), note: 'Kart okumadı' }).expect(201);
      recordId = added.body.id;
      await api(mgr).patch(`/attendance/${recordId}`).send({ clockOutAt: iso(start + 9 * HOUR) }).expect(400);
      await api(mgr).patch(`/attendance/${recordId}`).send({ clockOutAt: iso(start + 9 * HOUR), reason: 'Kamera kaydına göre 1 saat geç çıktı' }).expect(200);
      const hist = await api(mgr).get(`/attendance-corrections?attendanceRecordId=${recordId}`).expect(200);
      expect(hist.body.map((h: any) => h.kind)).toEqual(['UPDATE', 'CREATE']);
      expect(hist.body[0]).toMatchObject({
        status: 'APPLIED',
        reason: 'Kamera kaydına göre 1 saat geç çıktı',
        requestedByName: 'Müdür Merkez',
        oldValues: { clockOutAt: iso(start + 8 * HOUR) },
        newValues: { clockOutAt: iso(start + 9 * HOUR) },
      });
      expect(hist.body[1].reason).toBe('Kart okumadı');
      // Çalışan kendi geçmişini görür; başka şubenin müdürü ve başka hesap görmez.
      expect((await api(ali).get(`/attendance-corrections?attendanceRecordId=${recordId}`).expect(200)).body).toHaveLength(2);
      expect((await api(ece).get(`/attendance-corrections?attendanceRecordId=${recordId}`).expect(200)).body).toEqual([]);
      expect((await api(kadikoyMgr).get(`/attendance-corrections?attendanceRecordId=${recordId}`).expect(200)).body).toEqual([]);
      expect((await api(B, B).get(`/attendance-corrections?attendanceRecordId=${recordId}`).expect(200)).body).toEqual([]);
    });

    it('çalışan düzeltme ister; müdür onaylayınca kayda uygulanır', async () => {
      const start = Date.now() - 30 * HOUR;
      await api(ece).post('/attendance-corrections').send({ attendanceRecordId: recordId, clockInAt: iso(start), clockOutAt: iso(start + 7 * HOUR), reason: 'Yanlış' }).expect(404);
      await api(ali).post('/attendance-corrections').send({ attendanceRecordId: recordId, clockInAt: iso(start), clockOutAt: iso(start + 7 * HOUR), reason: 'x' }).expect(400);
      const req = await api(ali).post('/attendance-corrections').send({ attendanceRecordId: recordId, clockInAt: iso(start - 30 * MIN), clockOutAt: iso(start + 9 * HOUR), reason: 'Yarım saat erken gelmiştim' }).expect(201);
      expect(req.body).toMatchObject({ status: 'PENDING', kind: 'UPDATE', canCancel: true, canDecide: false });
      await api(ali).post('/attendance-corrections').send({ attendanceRecordId: recordId, clockInAt: iso(start - 40 * MIN), clockOutAt: iso(start + 9 * HOUR), reason: 'İkinci talep' }).expect(409);
      expect(await notes(mgr, 'ATTENDANCE_CORRECTION_REQUESTED')).toHaveLength(1);
      await api(ali).post(`/attendance-corrections/${req.body.id}/decide`).send({ decision: 'APPROVED' }).expect(403);
      await api(kadikoyMgr).post(`/attendance-corrections/${req.body.id}/decide`).send({ decision: 'APPROVED' }).expect(403);
      await api(B, B).post(`/attendance-corrections/${req.body.id}/decide`).send({ decision: 'APPROVED' }).expect(404);
      const ok = await api(mgr).post(`/attendance-corrections/${req.body.id}/decide`).send({ decision: 'APPROVED' }).expect(200);
      expect(ok.body).toMatchObject({ status: 'APPROVED', decidedByName: 'Müdür Merkez' });
      const rec = await db.query(`SELECT clock_in_at FROM attendance_records WHERE id = $1`, [recordId]);
      expect(new Date(rec.rows[0].clock_in_at).toISOString()).toBe(iso(start - 30 * MIN));
      await api(mgr).post(`/attendance-corrections/${req.body.id}/decide`).send({ decision: 'REJECTED', note: 'geç' }).expect(409);
      expect((await notes(ali, 'ATTENDANCE_CORRECTION_DECIDED'))[0].title).toBe('Giriş-çıkış düzeltme talebiniz onaylandı');
    });

    it('eksik kayıt talebi onaylanınca kayıt açılır; ret neden ister; çalışan talebini geri çeker', async () => {
      const start = Date.now() - 80 * HOUR;
      const req = await api(ece).post('/attendance-corrections').send({ clockInAt: iso(start), clockOutAt: iso(start + 6 * HOUR), reason: 'Telefonum kapalıydı' }).expect(201);
      expect(req.body).toMatchObject({ kind: 'CREATE', attendanceRecordId: null, oldValues: null });
      await api(mgr).post(`/attendance-corrections/${req.body.id}/decide`).send({ decision: 'REJECTED' }).expect(400);
      const ok = await api(mgr).post(`/attendance-corrections/${req.body.id}/decide`).send({ decision: 'APPROVED' }).expect(200);
      expect(ok.body.attendanceRecordId).toEqual(expect.any(String));
      const second = await api(ece).post('/attendance-corrections').send({ clockInAt: iso(start - 24 * HOUR), clockOutAt: iso(start - 20 * HOUR), reason: 'Bir gün daha' }).expect(201);
      await api(ali).post(`/attendance-corrections/${second.body.id}/cancel`).expect(404);
      expect((await api(ece).post(`/attendance-corrections/${second.body.id}/cancel`).expect(200)).body.status).toBe('CANCELLED');
      const pending = await api(mgr).get('/attendance-corrections?status=PENDING').expect(200);
      expect(pending.body).toEqual([]);
    });

    it('silinen kaydın eski değerleri geçmişte kalır', async () => {
      await api(mgr).delete(`/attendance/${recordId}`).send({ reason: 'Çift kayıt' }).expect(200);
      const hist = await api(mgr).get(`/attendance-corrections?membershipId=${ali.membershipId}`).expect(200);
      expect(hist.body[0]).toMatchObject({ kind: 'DELETE', reason: 'Çift kayıt', attendanceRecordId: null, kindLabel: 'Kayıt silindi' });
      expect(hist.body[0].oldValues.clockInAt).toEqual(expect.any(String));
    });
  });
});
