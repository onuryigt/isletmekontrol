/**
 * 41. aşama (3): gün içi talepler (mola uzatma, ek mola, erken çıkış,
 * gecikme mazereti), birleşik onay kutusu ve sayısal kodla giriş.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

interface Person {
  token: string;
  membershipId: string;
}
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

describe('gün içi talepler, onay kutusu ve sayısal kod', () => {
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
  let kiosk: { id: string; deviceToken: string };

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const server = () => app.getHttpServer();

  async function invite(roleName: string, units: object[], name: string): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('onay'), roleId: role.id, units }).expect(201);
    const acc = await request(server())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }
  const notes = async (p: Person, kind: string) => (await api(p).get('/notifications?limit=50').expect(200)).body.items.filter((n: any) => n.kind === kind);
  async function shift(p: Person, branchId: string, startMs: number, endMs: number) {
    const r = await db.query(
      `INSERT INTO shifts (id, account_id, branch_id, membership_id, starts_at, ends_at, created_by_id, updated_at)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, now()) RETURNING id`,
      [A.accountId, branchId, p.membershipId, new Date(startMs), new Date(endMs), A.userId],
    );
    return r.rows[0].id as string;
  }
  const wipe = async (p: Person) => {
    await db.query(`DELETE FROM attendance_records WHERE membership_id = $1`, [p.membershipId]);
    await db.query(`DELETE FROM shifts WHERE membership_id = $1`, [p.membershipId]);
  };
  const backdateOpen = (p: Person, minutes: number) =>
    db.query(`UPDATE attendance_records SET clock_in_at = clock_in_at - ($2 || ' minutes')::interval WHERE membership_id = $1 AND clock_out_at IS NULL`, [p.membershipId, minutes]);
  const tab = (summary: any, key: string) => summary.tabs.find((t: any) => t.key === key);
  const kioskCode = async (mode?: 'break') =>
    (await request(server()).get(`/kiosk/qr${mode ? '?mode=break' : ''}`).set('Authorization', `Bearer ${kiosk.deviceToken}`).expect(200)).body.code as string;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Onay Kafe');
    B = await signup(app, 'Başka Hesap');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    ali = await invite('Personel', [{ branchId: A.branchId }], 'Ali Merkez');
    ece = await invite('Personel', [{ branchId: A.branchId }], 'Ece Merkez');
    cem = await invite('Personel', [{ branchId: kadikoyId }], 'Cem Kadıköy');
    mgr = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Müdür Merkez');
    kadikoyMgr = await invite('Şube Müdürü', [{ branchId: kadikoyId }], 'Müdür Kadıköy');
    const created = await api(A).post('/kiosks').send({ branchId: A.branchId, name: 'Kapı' }).expect(201);
    const paired = await request(server()).post('/kiosk/pair').send({ code: created.body.pairingCode }).expect(200);
    kiosk = { id: created.body.kiosk.id, deviceToken: paired.body.deviceToken };
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  describe('gün içi talepler', () => {
    let lateId: string;

    it('giriş yapmamış kişi ek mola isteyemez; gecikme mazereti neden ister', async () => {
      const no = await api(ali).post('/operational-requests').send({ kind: 'EXTRA_BREAK', minutes: 10 }).expect(409);
      expect(no.body.message).toBe('Ek mola için önce giriş yapmış olmalısınız.');
      await api(ali).post('/operational-requests').send({ kind: 'LATE_EXCUSE', minutes: 20 }).expect(400);
      await api(ali).post('/operational-requests').send({ kind: 'EXTRA_BREAK' }).expect(400);
      await api(ali).post('/operational-requests').send({ kind: 'TATIL', minutes: 5 }).expect(400);
    });

    it('gecikme mazereti açılır, şubenin müdürüne bildirim gider, ikinci bekleyen talep açılamaz', async () => {
      const r = await api(ali).post('/operational-requests').send({ kind: 'LATE_EXCUSE', minutes: 20, note: 'Vapur seferi iptal oldu' }).expect(201);
      lateId = r.body.id;
      expect(r.body).toMatchObject({ kind: 'LATE_EXCUSE', kindLabel: 'Gecikme mazereti', status: 'PENDING', minutes: 20, branchName: 'Merkez', canCancel: true, canDecide: false });
      expect(new Date(r.body.expiresAt).getTime()).toBeGreaterThan(Date.now() + 3 * HOUR);
      const team = await notes(mgr, 'OPREQ_CREATED');
      expect(team).toHaveLength(1);
      expect(team[0].title).toBe('Ali Merkez: gecikme mazereti talebi (20 dk)');
      expect(await notes(kadikoyMgr, 'OPREQ_CREATED')).toHaveLength(0);
      expect(await notes(ali, 'OPREQ_CREATED')).toHaveLength(0);
      const again = await api(ali).post('/operational-requests').send({ kind: 'LATE_EXCUSE', note: 'Yine geciktim' }).expect(409);
      expect(again.body.message).toBe('Yanıt bekleyen bir gecikme mazereti talebiniz var.');
    });

    it('personel yalnızca kendi talebini görür; başka şubenin müdürü ve başka hesap göremez, karar veremez', async () => {
      expect((await api(ali).get('/operational-requests').expect(200)).body.map((r: any) => r.id)).toEqual([lateId]);
      expect((await api(ece).get('/operational-requests').expect(200)).body).toHaveLength(0);
      expect((await api(kadikoyMgr).get('/operational-requests').expect(200)).body).toHaveLength(0);
      expect((await api(B, B).get('/operational-requests').expect(200)).body).toHaveLength(0);
      expect((await api(mgr).get('/operational-requests?status=PENDING').expect(200)).body[0]).toMatchObject({ id: lateId, canDecide: true });
      await api(ece).post(`/operational-requests/${lateId}/decide`).send({ decision: 'APPROVED' }).expect(403);
      await api(ali).post(`/operational-requests/${lateId}/decide`).send({ decision: 'APPROVED' }).expect(403);
      await api(kadikoyMgr).post(`/operational-requests/${lateId}/decide`).send({ decision: 'APPROVED' }).expect(403);
      await api(B, B).post(`/operational-requests/${lateId}/decide`).send({ decision: 'APPROVED' }).expect(404);
      await api(ece).post(`/operational-requests/${lateId}/cancel`).expect(404);
      await api(B, B).post(`/operational-requests/${lateId}/cancel`).expect(404);
    });

    it('müdür onaylar; çalışana bildirim gider, karar denetim kaydına düşer, sonuçlanan talep yeniden yanıtlanamaz', async () => {
      const d = await api(mgr).post(`/operational-requests/${lateId}/decide`).send({ decision: 'APPROVED', note: 'Tamam' }).expect(200);
      expect(d.body).toMatchObject({ status: 'APPROVED', statusLabel: 'Onaylandı', grantedMinutes: 20, decisionNote: 'Tamam', decidedByName: 'Müdür Merkez' });
      const mine = await notes(ali, 'OPREQ_DECIDED');
      expect(mine).toHaveLength(1);
      expect(mine[0].title).toBe('Gecikme mazereti talebiniz onaylandı (20 dk)');
      await api(mgr).post(`/operational-requests/${lateId}/decide`).send({ decision: 'REJECTED' }).expect(409);
      await api(ali).post(`/operational-requests/${lateId}/cancel`).expect(409);
      const log = await db.query(`SELECT action FROM audit_logs WHERE account_id = $1 AND entity_id = $2 ORDER BY created_at`, [A.accountId, lateId]);
      expect(log.rows.map((r) => r.action)).toEqual(['operational_request.created', 'operational_request.decided']);
    });

    it('müdür kendi talebini yanıtlayamaz; hesap sahibi yanıtlar', async () => {
      const own = await api(mgr).post('/operational-requests').send({ kind: 'LATE_EXCUSE', note: 'Toplantı uzadı' }).expect(201);
      expect(own.body.canDecide).toBe(false);
      await api(mgr).post(`/operational-requests/${own.body.id}/decide`).send({ decision: 'APPROVED' }).expect(403);
      await api(A).post(`/operational-requests/${own.body.id}/decide`).send({ decision: 'REJECTED', note: 'Uygun değil' }).expect(200);
    });

    it('onaylanan ek mola o günün mola hakkına eklenir; müdür süreyi düzelterek onaylayabilir', async () => {
      await api(A).put('/break-allowances').send({ businessId: A.businessId, target: 'BUSINESS', dailyMinutes: 10, maxBreaks: 1 }).expect(200);
      await api(ali).post('/attendance/clock-in').send({}).expect(201);
      const before = (await api(ali).get('/attendance/me').expect(200)).body.breakAllowance;
      expect(before).toMatchObject({ dailyMinutes: 10, maxBreaks: 1, extraMinutes: 0, remainingMinutes: 10 });
      // Mola uzatma yalnızca moladayken istenir.
      await api(ali).post('/operational-requests').send({ kind: 'BREAK_EXTENSION', minutes: 5 }).expect(409);
      const req = await api(ali).post('/operational-requests').send({ kind: 'EXTRA_BREAK', minutes: 15 }).expect(201);
      await api(mgr).post(`/operational-requests/${req.body.id}/decide`).send({ decision: 'APPROVED', grantedMinutes: 500 }).expect(400);
      const d = await api(mgr).post(`/operational-requests/${req.body.id}/decide`).send({ decision: 'APPROVED', grantedMinutes: 8 }).expect(200);
      expect(d.body).toMatchObject({ minutes: 15, grantedMinutes: 8 });
      const after = (await api(ali).get('/attendance/me').expect(200)).body.breakAllowance;
      expect(after).toMatchObject({ dailyMinutes: 10, extraMinutes: 8, extraBreaks: 1, remainingMinutes: 18 });
      expect((await notes(ali, 'OPREQ_DECIDED'))[0].body).toContain('İstediğiniz süre 15 dk.');
    });

    it('yanıtlanmayan talebin süresi dolar ve artık onaylanamaz', async () => {
      const req = await api(ali).post('/operational-requests').send({ kind: 'EXTRA_BREAK', minutes: 5 }).expect(201);
      await db.query(`UPDATE operational_requests SET expires_at = now() - interval '1 minute' WHERE id = $1`, [req.body.id]);
      const mine = (await api(ali).get('/operational-requests/mine').expect(200)).body.find((r: any) => r.id === req.body.id);
      expect(mine).toMatchObject({ status: 'EXPIRED', statusLabel: 'Süresi doldu', canCancel: false });
      const late = await api(mgr).post(`/operational-requests/${req.body.id}/decide`).send({ decision: 'APPROVED' }).expect(409);
      expect(late.body.message).toBe('Talebin süresi doldu.');
      // Süresi dolan talep yenisine engel olmaz; çalışan bekleyen talebini geri çekebilir.
      const next = await api(ali).post('/operational-requests').send({ kind: 'EXTRA_BREAK', minutes: 5 }).expect(201);
      expect((await api(ali).post(`/operational-requests/${next.body.id}/cancel`).expect(200)).body.status).toBe('CANCELLED');
      await api(ali).post('/attendance/clock-out').send({}).expect(201);
      await wipe(ali);
    });

    it('onaylanan erken çıkış izni ikinci onay sorusunu kaldırır', async () => {
      await api(A).put('/attendance-policy').send({ businessId: A.businessId, secondConfirmEnabled: true, earlyCheckInMinutes: 30, lateCheckOutMinutes: 30, earlyCheckOutMinutes: 15 }).expect(200);
      await shift(ece, A.branchId, Date.now() - 10 * MIN, Date.now() + 3 * HOUR);
      await api(ece).post('/attendance/clock-in').send({}).expect(201);
      const ask = await api(ece).post('/attendance/clock-out').send({}).expect(409);
      expect(ask.body).toMatchObject({ code: 'CONFIRM_REQUIRED', kind: 'EARLY_OUT' });
      await api(ece).post('/operational-requests').send({ kind: 'EARLY_LEAVE' }).expect(400);
      const req = await api(ece).post('/operational-requests').send({ kind: 'EARLY_LEAVE', minutes: 180, note: 'Doktor randevusu' }).expect(201);
      // Reddedilirse soru sürer.
      await api(mgr).post(`/operational-requests/${req.body.id}/decide`).send({ decision: 'REJECTED', note: 'Yoğun gün' }).expect(200);
      await api(ece).post('/attendance/clock-out').send({}).expect(409);
      const again = await api(ece).post('/operational-requests').send({ kind: 'EARLY_LEAVE', minutes: 180, note: 'Doktor randevusu, acil' }).expect(201);
      await api(mgr).post(`/operational-requests/${again.body.id}/decide`).send({ decision: 'APPROVED' }).expect(200);
      const out = await api(ece).post('/attendance/clock-out').send({}).expect(201);
      expect(out.body.clockOutConfirm).toBe('EARLY_OUT');
      await api(A).put('/attendance-policy').send({ businessId: A.businessId, secondConfirmEnabled: false }).expect(200);
      await wipe(ece);
    });
  });

  describe('birleşik onay kutusu', () => {
    let leaveId: string;
    let shiftReqId: string;
    let openShiftId: string;
    let applicationId: string;
    let eceOvertimeId: string;
    let cemOvertimeId: string;
    let correctionId: string;
    let opId: string;
    const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

    beforeAll(async () => {
      await db.query(`DELETE FROM operational_requests WHERE account_id = $1`, [A.accountId]);
      // İzin talebi
      leaveId = (await api(ali).post('/leaves').send({ type: 'ANNUAL', startDate: day(Date.now() + 20 * DAY), endDate: day(Date.now() + 22 * DAY), note: 'Aile ziyareti' }).expect(201)).body.id;
      // Vardiya saat değişikliği talebi
      const start = Date.now() + 5 * DAY;
      const sid = await shift(ece, A.branchId, start, start + 6 * HOUR);
      shiftReqId = (
        await api(ece)
          .post('/shift-requests')
          .send({ type: 'CHANGE', shiftId: sid, startsAt: new Date(start + HOUR).toISOString(), endsAt: new Date(start + 7 * HOUR).toISOString(), note: 'Bir saat geç gelebilir miyim' })
          .expect(201)
      ).body.id;
      // Açık vardiya ve başvuru
      const os = Date.now() + 8 * DAY;
      openShiftId = (await api(A).post('/open-shifts').send({ branchId: A.branchId, startsAt: new Date(os).toISOString(), endsAt: new Date(os + 5 * HOUR).toISOString() }).expect(201)).body.id;
      await api(ali).post(`/open-shifts/${openShiftId}/apply`).send({ note: 'Ben alabilirim' }).expect(201);
      const open = (await api(A).get('/open-shifts?state=OPEN').expect(200)).body.find((o: any) => o.id === openShiftId);
      applicationId = open.applications[0].id;
      // Fazla mesai: Ece (Merkez) ve Cem (Kadıköy) kapanmış kayıtları için bildirir
      for (const [p, branchId] of [[ece, A.branchId], [cem, kadikoyId]] as const) {
        const rec = await api(A)
          .post('/attendance')
          .send({ membershipId: p.membershipId, branchId, clockInAt: new Date(Date.now() - 10 * HOUR).toISOString(), clockOutAt: new Date(Date.now() - HOUR).toISOString(), reason: 'Unutulan kayıt' })
          .expect(201);
        const ot = await api(p).post('/overtime/declare').send({ attendanceRecordId: rec.body.id, minutes: 40, note: 'Sayım uzadı' }).expect(201);
        if (p === ece) eceOvertimeId = ot.body.id;
        else cemOvertimeId = ot.body.id;
      }
      // Eksik kayıt talebi
      correctionId = (
        await api(ali)
          .post('/attendance-corrections')
          .send({ clockInAt: new Date(Date.now() - 2 * DAY).toISOString(), clockOutAt: new Date(Date.now() - 2 * DAY + 8 * HOUR).toISOString(), reason: 'Telefonum kapalıydı' })
          .expect(201)
      ).body.id;
      // Gün içi talep
      opId = (await api(ali).post('/operational-requests').send({ kind: 'LATE_EXCUSE', minutes: 10, note: 'Trafik' }).expect(201)).body.id;
    });

    it('sayaçlar: hesap sahibi hepsini, şube müdürü yalnızca kendi şubesini görür', async () => {
      const owner = (await api(A).get('/approvals/summary').expect(200)).body;
      expect(owner.tabs.map((t: any) => [t.key, t.count])).toEqual([
        ['leaves', 1],
        ['shift-requests', 1],
        ['open-shifts', 1],
        ['overtime', 2],
        ['corrections', 1],
        ['operational', 1],
      ]);
      expect(owner.total).toBe(7);
      expect(tab(owner, 'open-shifts')).toMatchObject({ label: 'Açık vardiya başvuruları', available: true, bulkable: false });
      const merkez = (await api(mgr).get('/approvals/summary').expect(200)).body;
      expect(merkez.total).toBe(6);
      expect(tab(merkez, 'overtime').count).toBe(1);
      const kadikoy = (await api(kadikoyMgr).get('/approvals/summary').expect(200)).body;
      expect(kadikoy.total).toBe(1);
      expect(tab(kadikoy, 'overtime').count).toBe(1);
      expect(tab(kadikoy, 'leaves').count).toBe(0);
    });

    it('personel ve başka hesap onay kutusunda hiçbir şey göremez, karar veremez', async () => {
      const staff = (await api(ali).get('/approvals/summary').expect(200)).body;
      expect(staff.total).toBe(0);
      expect(staff.tabs.every((t: any) => t.available === false && t.count === 0)).toBe(true);
      expect((await api(ali).get('/approvals').expect(200)).body.items).toHaveLength(0);
      await api(ali).get('/approvals?tab=overtime').expect(403);
      await api(ali).post('/approvals/decide').send({ tab: 'overtime', id: eceOvertimeId, decision: 'APPROVED' }).expect(403);
      await api(ali).post('/approvals/bulk').send({ tab: 'leaves', ids: [leaveId], decision: 'APPROVED' }).expect(403);
      const other = (await api(B, B).get('/approvals/summary').expect(200)).body;
      expect(other.total).toBe(0);
      expect((await api(B, B).get('/approvals').expect(200)).body.items).toHaveLength(0);
      await api(B, B).post('/approvals/decide').send({ tab: 'overtime', id: eceOvertimeId, decision: 'APPROVED' }).expect(404);
      await api(B, B).post('/approvals/decide').send({ tab: 'leaves', id: leaveId, decision: 'APPROVED' }).expect(404);
      await api(B, B).post('/approvals/decide').send({ tab: 'operational', id: opId, decision: 'APPROVED' }).expect(404);
      const bulk = await api(B, B).post('/approvals/bulk').send({ tab: 'corrections', ids: [correctionId], decision: 'APPROVED' }).expect(200);
      expect(bulk.body).toMatchObject({ done: 0, failed: 1 });
      expect((await api(A).get('/approvals/summary').expect(200)).body.total).toBe(7);
    });

    it('liste her türü tek biçimde verir; sekmeye göre süzülür', async () => {
      const all = (await api(mgr).get('/approvals').expect(200)).body;
      expect(all.count).toBe(6);
      const byTab = (k: string) => all.items.filter((i: any) => i.tab === k);
      expect(byTab('leaves')[0]).toMatchObject({ id: leaveId, kindLabel: 'Yıllık izin', personName: 'Ali Merkez', branchName: 'Merkez', detail: '3 gün', note: 'Aile ziyareti', canDecide: true, bulkable: true });
      expect(byTab('shift-requests')[0]).toMatchObject({ id: shiftReqId, kindLabel: 'Saat değişikliği', personName: 'Ece Merkez', canDecide: true });
      expect(byTab('open-shifts')[0]).toMatchObject({ id: applicationId, openShiftId, personName: 'Ali Merkez', detail: 'Tek başvuru', bulkable: false });
      expect(byTab('overtime')[0]).toMatchObject({ id: eceOvertimeId, minutes: 40, personName: 'Ece Merkez', note: 'Sayım uzadı' });
      expect(byTab('corrections')[0]).toMatchObject({ id: correctionId, kindLabel: 'Eksik kayıt', note: 'Telefonum kapalıydı', link: expect.stringMatching(/^\/panel\/giris-cikis\?an=\d{4}-\d{2}-\d{2}T/) });
      expect(byTab('operational')[0]).toMatchObject({ id: opId, kindLabel: 'Gecikme mazereti', minutes: 10 });
      expect(byTab('operational')[0].expiresAt).toBeTruthy();
      const only = (await api(mgr).get('/approvals?tab=overtime').expect(200)).body;
      expect(only.items.map((i: any) => i.id)).toEqual([eceOvertimeId]);
      await api(mgr).get('/approvals?tab=bilinmeyen').expect(400);
    });

    it('tür, açıklama ve süre istek dilinde yazılır', async () => {
      const items = (await api(mgr).get('/approvals').set('accept-language', 'en').expect(200)).body.items;
      const of = (k: string) => items.find((i: any) => i.tab === k);
      expect(of('leaves')).toMatchObject({ kindLabel: 'Annual leave', detail: '3 days', note: 'Aile ziyareti' });
      expect(of('shift-requests').detail).toBe('Wants the shift time changed');
      expect(of('open-shifts')).toMatchObject({ kindLabel: 'Open shift application', detail: 'Only application' });
      expect(of('overtime').detail).toMatch(/^40 min \(/);
      expect(of('corrections')).toMatchObject({ kindLabel: 'Missing record', detail: 'Wants a missing clock-in/out record added' });
      expect(of('operational').detail).toBe('10 min');
    });

    it('toplu yanıt: kapsam dışındaki kayıt atlanır, diğerleri sonuçlanır', async () => {
      const r = await api(mgr).post('/approvals/bulk').send({ tab: 'overtime', ids: [eceOvertimeId, cemOvertimeId], decision: 'APPROVED' }).expect(200);
      expect(r.body).toMatchObject({ done: 1, failed: 1 });
      expect(r.body.results.find((x: any) => x.id === cemOvertimeId)).toMatchObject({ ok: false });
      expect(r.body.results.find((x: any) => x.id === cemOvertimeId).message).toContain('yetkiniz yok');
      const list = (await api(A).get('/overtime').expect(200)).body.rows;
      expect(list.find((x: any) => x.id === eceOvertimeId)).toMatchObject({ status: 'APPROVED', approvedMinutes: 40 });
      expect(list.find((x: any) => x.id === cemOvertimeId).status).toBe('PENDING');
      // Kendi şubesinin müdürü düzelterek onaylar.
      await api(kadikoyMgr).post('/approvals/decide').send({ tab: 'overtime', id: cemOvertimeId, decision: 'APPROVED', minutes: 30 }).expect(400);
      await api(kadikoyMgr).post('/approvals/decide').send({ tab: 'overtime', id: cemOvertimeId, decision: 'APPROVED', minutes: 30, note: 'Yarım saat sayıldı' }).expect(200);
      expect((await api(A).get('/overtime').expect(200)).body.rows.find((x: any) => x.id === cemOvertimeId)).toMatchObject({ status: 'APPROVED', approvedMinutes: 30, adjusted: true });
    });

    it('izin, vardiya talebi, düzeltme ve gün içi talep kutudan yanıtlanır', async () => {
      await api(mgr).post('/approvals/decide').send({ tab: 'leaves', id: leaveId, decision: 'APPROVED' }).expect(200);
      expect((await api(ali).get('/leaves/mine').expect(200)).body.find((l: any) => l.id === leaveId).status).toBe('APPROVED');
      const sr = await api(mgr).post('/approvals/bulk').send({ tab: 'shift-requests', ids: [shiftReqId], decision: 'REJECTED', note: 'O saat boş kalıyor' }).expect(200);
      expect(sr.body).toMatchObject({ done: 1, failed: 0 });
      expect((await api(ece).get('/shift-requests/mine').expect(200)).body.find((x: any) => x.id === shiftReqId).status).toBe('REJECTED');
      // Düzeltme reddi not ister.
      const noNote = await api(mgr).post('/approvals/bulk').send({ tab: 'corrections', ids: [correctionId], decision: 'REJECTED' }).expect(200);
      expect(noNote.body).toMatchObject({ done: 0, failed: 1 });
      await api(mgr).post('/approvals/decide').send({ tab: 'corrections', id: correctionId, decision: 'APPROVED' }).expect(200);
      const recs = await db.query(`SELECT count(*)::int AS n FROM attendance_records WHERE membership_id = $1`, [ali.membershipId]);
      expect(recs.rows[0].n).toBe(1);
      await api(mgr).post('/approvals/decide').send({ tab: 'operational', id: opId, decision: 'APPROVED', minutes: 5 }).expect(200);
      expect((await api(ali).get('/operational-requests/mine').expect(200)).body.find((x: any) => x.id === opId)).toMatchObject({ status: 'APPROVED', grantedMinutes: 5 });
    });

    it('açık vardiya başvurusu reddedilmez ve toplu yanıtlanmaz; seçilince vardiya yazılır', async () => {
      await api(mgr).post('/approvals/decide').send({ tab: 'open-shifts', id: applicationId, openShiftId, decision: 'REJECTED' }).expect(400);
      await api(mgr).post('/approvals/decide').send({ tab: 'open-shifts', id: applicationId, decision: 'APPROVED' }).expect(400);
      await api(mgr).post('/approvals/bulk').send({ tab: 'open-shifts', ids: [applicationId], decision: 'APPROVED' }).expect(400);
      await api(kadikoyMgr).post('/approvals/decide').send({ tab: 'open-shifts', id: applicationId, openShiftId, decision: 'APPROVED' }).expect(404);
      await api(mgr).post('/approvals/decide').send({ tab: 'open-shifts', id: applicationId, openShiftId, decision: 'APPROVED' }).expect(200);
      const shifts = await db.query(`SELECT count(*)::int AS n FROM shifts WHERE membership_id = $1 AND starts_at > now() + interval '7 days'`, [ali.membershipId]);
      expect(shifts.rows[0].n).toBe(1);
      expect((await api(A).get('/approvals/summary').expect(200)).body.total).toBe(0);
    });
  });

  describe('sayısal kodla giriş', () => {
    const wrongCode = async () => {
      const taken = new Set([await kioskCode(), await kioskCode('break')]);
      let c = 1234;
      while (taken.has(String(c).padStart(4, '0'))) c += 1111;
      return String(c).padStart(4, '0');
    };
    const unlock = (p: Person) => db.query(`UPDATE attendance_code_locks SET locked_until = NULL, failed_count = 0 WHERE membership_id = $1`, [p.membershipId]);

    beforeAll(async () => {
      await wipe(ali);
      await wipe(ece);
      await api(A).delete(`/break-allowances/${(await api(A).get(`/break-allowances?businessId=${A.businessId}`).expect(200)).body.business.id}`).expect(200);
    });

    it('kiosk ekranı giriş ve mola için ayrı dört haneli kod gösterir', async () => {
      const a = await kioskCode();
      const b = await kioskCode('break');
      expect(a).toMatch(/^\d{4}$/);
      expect(b).toMatch(/^\d{4}$/);
    });

    it('doğru kod giriş yaptırır; mola kodu molayı başlatır', async () => {
      const r = await api(ali).post('/attendance/code').send({ code: await kioskCode() }).expect(200);
      expect(r.body.action).toBe('in');
      const rec = await db.query(`SELECT clock_in_method FROM attendance_records WHERE membership_id = $1`, [ali.membershipId]);
      expect(rec.rows[0].clock_in_method).toBe('CODE');
      const br = await api(ali).post('/attendance/code').send({ code: await kioskCode('break') }).expect(200);
      expect(br.body.action).toBe('break-start');
      const row = await db.query(`SELECT method FROM attendance_breaks WHERE membership_id = $1`, [ali.membershipId]);
      expect(row.rows[0].method).toBe('CODE');
    });

    it('başka şubede çalışan ve başka hesap bu kodla giriş yapamaz', async () => {
      const code = await kioskCode();
      const cemTry = await api(cem).post('/attendance/code').send({ code }).expect(400);
      expect(cemTry.body.code).toBe('CODE_INVALID');
      const other = await api(B, B).post('/attendance/code').send({ code }).expect(400);
      expect(other.body.code).toBe('CODE_INVALID');
      await api(cem).post('/attendance/code').send({ code: '12' }).expect(400);
      await unlock(cem);
    });

    it('yanlış denemeler sayılır, sınırda kilitlenir; kilitliyken doğru kod da kabul edilmez', async () => {
      await api(A).put('/attendance-policy').send({ businessId: A.businessId, codeMaxAttempts: 3, codeLockSeconds: 120 }).expect(200);
      const bad = await wrongCode();
      const first = await api(ece).post('/attendance/code').send({ code: bad }).expect(400);
      expect(first.body).toMatchObject({ code: 'CODE_INVALID', remaining: 2 });
      expect((await api(ece).post('/attendance/code').send({ code: bad }).expect(400)).body.remaining).toBe(1);
      const locked = await api(ece).post('/attendance/code').send({ code: bad }).expect(429);
      expect(locked.body.code).toBe('CODE_LOCKED');
      expect(locked.body.retryAfterSeconds).toBeGreaterThan(100);
      const still = await api(ece).post('/attendance/code').send({ code: await kioskCode() }).expect(429);
      expect(still.body.code).toBe('CODE_LOCKED');
      expect((await api(ece).get('/attendance/me').expect(200)).body.open).toBeNull();
      const log = await db.query(`SELECT count(*)::int AS n FROM audit_logs WHERE account_id = $1 AND action = 'attendance.code_locked'`, [A.accountId]);
      expect(log.rows[0].n).toBe(1);
      // Kilit yalnızca o kişiyi bağlar.
      await unlock(ece);
      const ok = await api(ece).post('/attendance/code').send({ code: await kioskCode() }).expect(200);
      expect(ok.body.action).toBe('in');
    });

    it('işletme sayısal kodu kapatınca kod kabul edilmez ve kioskta gösterilmez', async () => {
      await api(A).put('/attendance-policy').send({ businessId: A.businessId, codeEntryEnabled: false }).expect(200);
      const off = await api(ece).post('/attendance/code').send({ code: '0000' }).expect(403);
      expect(off.body.code).toBe('CODE_DISABLED');
      const qr = await request(server()).get('/kiosk/qr').set('Authorization', `Bearer ${kiosk.deviceToken}`).expect(200);
      expect(qr.body.code).toBeNull();
    });
  });
});
