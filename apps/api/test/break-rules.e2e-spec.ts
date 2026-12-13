/**
 * 41. aşama (1): mola hakkı kuralları, günlük toplam mola hakkı (kişi > rol >
 * vardiya kuralı > işletme), aşım ve unutulan mola bildirimi, kioskun mola
 * modu. Hesap ayrımı ve yetki kapsamı ayrıca denenir.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { BreakPolicyService } from '../src/workforce/break-policy.service';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

interface Person {
  token: string;
  membershipId: string;
}

describe('mola kuralları ve günlük mola hakkı', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let ali: Person; // Merkez personeli
  let ece: Person; // Merkez personeli
  let cem: Person; // Kadıköy personeli
  let mgr: Person; // Merkez şube müdürü
  let staffRoleId: string;
  let kiosk: { id: string; deviceToken: string };

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const server = () => app.getHttpServer();

  async function invite(roleName: string, units: object[], name: string): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('hak'), roleId: role.id, units }).expect(201);
    const acc = await request(server())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }
  const notes = async (p: Person, kind: string) => (await api(p).get('/notifications?limit=30').expect(200)).body.items.filter((n: any) => n.kind === kind);
  /** Süren molanın başlangıcını geriye çeker (testte beklemek yerine). */
  const backdateBreak = (membershipId: string, minutes: number) =>
    db.query(`UPDATE attendance_breaks SET started_at = started_at - ($2 || ' minutes')::interval WHERE membership_id = $1 AND ended_at IS NULL`, [membershipId, minutes]);
  /** Biten molaları geriye çeker; art arda okutma koruması devreden çıksın diye. */
  const settleBreaks = (membershipId: string) =>
    db.query(`UPDATE attendance_breaks SET ended_at = ended_at - interval '5 minutes', started_at = started_at - interval '5 minutes' WHERE membership_id = $1 AND ended_at IS NOT NULL`, [membershipId]);
  const backdateRecord = (membershipId: string, minutes: number) =>
    db.query(`UPDATE attendance_records SET clock_in_at = clock_in_at - ($2 || ' minutes')::interval WHERE membership_id = $1 AND clock_out_at IS NULL`, [membershipId, minutes]);

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Hak Kafe');
    B = await signup(app, 'Başka Hesap');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    ali = await invite('Personel', [{ branchId: A.branchId }], 'Ali Merkez');
    ece = await invite('Personel', [{ branchId: A.branchId }], 'Ece Merkez');
    cem = await invite('Personel', [{ branchId: kadikoyId }], 'Cem Kadıköy');
    mgr = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Müdür Merkez');
    staffRoleId = (await api(A).get('/roles').expect(200)).body.find((r: any) => r.name === 'Personel').id;
    const created = await api(A).post('/kiosks').send({ branchId: A.branchId, name: 'Kapı' }).expect(201);
    const paired = await request(server()).post('/kiosk/pair').send({ code: created.body.pairingCode }).expect(200);
    kiosk = { id: created.body.kiosk.id, deviceToken: paired.body.deviceToken };
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  describe('mola hakkı kuralları (vardiya uzunluğu aralığı)', () => {
    let ruleId: string;

    it('işletmeyi düzenleyen kural ekler; aralıklar çakışamaz', async () => {
      const r1 = await api(A).post('/break-rules').send({ businessId: A.businessId, minShiftMinutes: 240, maxShiftMinutes: 480, breakMinutes: 30, maxBreaks: 2 }).expect(201);
      expect(r1.body).toMatchObject({ minShiftMinutes: 240, maxShiftMinutes: 480, breakMinutes: 30, maxBreaks: 2, rangeLabel: '4 saat – 8 saat arası vardiya' });
      ruleId = r1.body.id;
      const r2 = await api(A).post('/break-rules').send({ businessId: A.businessId, minShiftMinutes: 480, breakMinutes: 60 }).expect(201);
      expect(r2.body).toMatchObject({ maxShiftMinutes: null, maxBreaks: null, rangeLabel: '8 saat ve üzeri vardiya' });
      const clash = await api(A).post('/break-rules').send({ businessId: A.businessId, minShiftMinutes: 420, maxShiftMinutes: 540, breakMinutes: 45 }).expect(409);
      expect(clash.body.code).toBe('BREAK_RULE_OVERLAP');
      await api(A).post('/break-rules').send({ businessId: A.businessId, minShiftMinutes: 300, maxShiftMinutes: 200, breakMinutes: 10 }).expect(400);
      const list = await api(A).get(`/break-rules?businessId=${A.businessId}`).expect(200);
      expect(list.body.map((r: any) => r.minShiftMinutes)).toEqual([240, 480]);
    });

    it('şube müdürü ve personel kural tanımlayamaz ama görür', async () => {
      await api(mgr).post('/break-rules').send({ businessId: A.businessId, minShiftMinutes: 0, maxShiftMinutes: 100, breakMinutes: 5 }).expect(403);
      await api(ali).post('/break-rules').send({ businessId: A.businessId, minShiftMinutes: 0, maxShiftMinutes: 100, breakMinutes: 5 }).expect(403);
      await api(mgr).patch(`/break-rules/${ruleId}`).send({ breakMinutes: 99 }).expect(403);
      expect((await api(mgr).get(`/break-rules?businessId=${A.businessId}`).expect(200)).body).toHaveLength(2);
    });

    it('kural arşivlenir ve geri alınır; arşivdeki aralık boşalır', async () => {
      await api(A).patch(`/break-rules/${ruleId}`).send({ breakMinutes: 40 }).expect(200);
      const archived = await api(A).post(`/break-rules/${ruleId}/archive`).expect(200);
      expect(archived.body.archived).toBe(true);
      expect((await api(A).get(`/break-rules?businessId=${A.businessId}`).expect(200)).body).toHaveLength(1);
      expect((await api(A).get(`/break-rules?businessId=${A.businessId}&archived=true`).expect(200)).body).toHaveLength(1);
      // Arşivdeyken aynı aralığa yeni kural yazılırsa geri alma çakışır.
      const other = await api(A).post('/break-rules').send({ businessId: A.businessId, minShiftMinutes: 240, maxShiftMinutes: 480, breakMinutes: 20 }).expect(201);
      await api(A).post(`/break-rules/${ruleId}/restore`).expect(409);
      await api(A).post(`/break-rules/${other.body.id}/archive`).expect(200);
      const restored = await api(A).post(`/break-rules/${ruleId}/restore`).expect(200);
      expect(restored.body).toMatchObject({ archived: false, breakMinutes: 40 });
    });

    it('başka hesap kuralları göremez, değiştiremez', async () => {
      expect((await api(B, B).get(`/break-rules?businessId=${A.businessId}`).expect(200)).body).toEqual([]);
      await api(B, B).patch(`/break-rules/${ruleId}`).send({ breakMinutes: 1 }).expect(404);
      await api(B, B).post(`/break-rules/${ruleId}/archive`).expect(404);
      await api(B, B).post('/break-rules').send({ businessId: A.businessId, minShiftMinutes: 0, maxShiftMinutes: 60, breakMinutes: 5 }).expect(404);
    });
  });

  describe('günlük toplam mola hakkı: işletme, rol, kişi', () => {
    it('üç düzey tanımlanır; liste sayaçlarıyla döner', async () => {
      await api(A).put('/break-allowances').send({ businessId: A.businessId, target: 'BUSINESS', dailyMinutes: 45 }).expect(200);
      await api(A).put('/break-allowances').send({ businessId: A.businessId, target: 'ROLE', roleId: staffRoleId, dailyMinutes: 20, maxBreaks: 2 }).expect(200);
      await api(A).put('/break-allowances').send({ businessId: A.businessId, target: 'MEMBER', membershipId: ece.membershipId, dailyMinutes: 10 }).expect(200);
      // Aynı hedef yeniden yazılırsa güncellenir, ikinci satır açılmaz.
      await api(A).put('/break-allowances').send({ businessId: A.businessId, target: 'BUSINESS', dailyMinutes: 50 }).expect(200);
      const list = await api(A).get(`/break-allowances?businessId=${A.businessId}`).expect(200);
      expect(list.body.business).toMatchObject({ dailyMinutes: 50 });
      expect(list.body.roles).toEqual([expect.objectContaining({ roleName: 'Personel', dailyMinutes: 20, maxBreaks: 2 })]);
      expect(list.body.members).toEqual([expect.objectContaining({ personName: 'Ece Merkez', dailyMinutes: 10 })]);
      expect(list.body.counts).toEqual({ total: 3, business: 1, role: 1, member: 1 });
      await api(A).put('/break-allowances').send({ businessId: A.businessId, target: 'ROLE', dailyMinutes: 20 }).expect(400);
    });

    it('öncelik: kişi > rol > işletme; müdür kendi rolünde olmadığı için işletme hakkını alır', async () => {
      const eceEff = await api(A).get(`/break-allowances/effective?membershipId=${ece.membershipId}`).expect(200);
      expect(eceEff.body.allowance).toMatchObject({ source: 'MEMBER', dailyMinutes: 10, sourceLabel: 'Kişiye özel' });
      const aliEff = await api(A).get(`/break-allowances/effective?membershipId=${ali.membershipId}`).expect(200);
      expect(aliEff.body.allowance).toMatchObject({ source: 'ROLE', dailyMinutes: 20, maxBreaks: 2 });
      const mgrEff = await api(A).get(`/break-allowances/effective?membershipId=${mgr.membershipId}`).expect(200);
      expect(mgrEff.body.allowance).toMatchObject({ source: 'BUSINESS', dailyMinutes: 50 });
    });

    it('şube müdürü kendi şubesindeki kişiye özel hak tanımlar; başka şubedekine ve işletme düzeyine tanımlayamaz', async () => {
      await api(mgr).put('/break-allowances').send({ businessId: A.businessId, target: 'MEMBER', membershipId: ali.membershipId, dailyMinutes: 25 }).expect(200);
      await api(mgr).put('/break-allowances').send({ businessId: A.businessId, target: 'MEMBER', membershipId: cem.membershipId, dailyMinutes: 25 }).expect(403);
      await api(mgr).put('/break-allowances').send({ businessId: A.businessId, target: 'BUSINESS', dailyMinutes: 5 }).expect(403);
      await api(mgr).put('/break-allowances').send({ businessId: A.businessId, target: 'ROLE', roleId: staffRoleId, dailyMinutes: 5 }).expect(403);
      await api(ali).put('/break-allowances').send({ businessId: A.businessId, target: 'MEMBER', membershipId: ali.membershipId, dailyMinutes: 500 }).expect(403);
      const list = await api(A).get(`/break-allowances?businessId=${A.businessId}`).expect(200);
      const own = list.body.members.find((m: any) => m.membershipId === ali.membershipId);
      await api(cem).delete(`/break-allowances/${own.id}`).expect(403);
      await api(mgr).delete(`/break-allowances/${own.id}`).expect(200);
    });

    it('personel yalnızca kendi hakkını görür; başka hesap hiçbirini', async () => {
      await api(ali).get(`/break-allowances/effective?membershipId=${ali.membershipId}`).expect(200);
      await api(ali).get(`/break-allowances/effective?membershipId=${ece.membershipId}`).expect(403);
      await api(B, B).get(`/break-allowances/effective?membershipId=${ali.membershipId}`).expect(404);
      const other = await api(B, B).get(`/break-allowances?businessId=${A.businessId}`).expect(200);
      expect(other.body).toMatchObject({ business: null, roles: [], members: [] });
      await api(B, B).put('/break-allowances').send({ businessId: A.businessId, target: 'BUSINESS', dailyMinutes: 5 }).expect(404);
    });
  });

  describe('kullanım, aşım ve unutulan mola bildirimi', () => {
    it('personel ekranı kalan mola hakkını gösterir', async () => {
      await api(ali).post('/attendance/clock-in').send({}).expect(201);
      const me = await api(ali).get('/attendance/me').expect(200);
      expect(me.body.breakAllowance).toMatchObject({ source: 'ROLE', dailyMinutes: 20, usedMinutes: 0, remainingMinutes: 20, exhausted: false });
      expect(me.body.policy).toMatchObject({ breakBlockOnExhausted: false, secondConfirmEnabled: false });
    });

    it('hak aşılınca mola bitiminde çalışana ve şube müdürüne bildirim gider; başka şubenin müdürüne gitmez', async () => {
      const started = await api(ali).post('/attendance/break/start').send({}).expect(201);
      expect(started.body.allowance).toMatchObject({ usedCount: 1, remainingMinutes: 20 });
      await backdateRecord(ali.membershipId, 60);
      await backdateBreak(ali.membershipId, 26);
      const ended = await api(ali).post('/attendance/break/end').expect(201);
      expect(ended.body.allowance).toMatchObject({ usedMinutes: 26, exceededMinutes: 6, remainingMinutes: 0, exhausted: true });
      const own = await notes(ali, 'ATTENDANCE_BREAK_EXCEEDED');
      expect(own).toHaveLength(1);
      expect(own[0].title).toBe('Günlük mola hakkınızı 6 dk aştınız');
      const team = await notes(mgr, 'ATTENDANCE_BREAK_EXCEEDED_TEAM');
      expect(team).toHaveLength(1);
      expect(team[0].title).toContain('Ali Merkez');
      expect(await notes(cem, 'ATTENDANCE_BREAK_EXCEEDED_TEAM')).toHaveLength(0);
      expect(await notes(ece, 'ATTENDANCE_BREAK_EXCEEDED_TEAM')).toHaveLength(0);
    });

    it('zamanlayıcı süren molada kademeli uyarır ve aynı kademeyi yinelemez; unutulan molayı bir kez bildirir', async () => {
      const policy = app.get(BreakPolicyService);
      await api(ece).post('/attendance/clock-in').send({}).expect(201);
      await api(ece).post('/attendance/break/start').send({}).expect(201);
      await backdateRecord(ece.membershipId, 300);
      await backdateBreak(ece.membershipId, 12); // hak 10 dk: 2 dk aşım → 1. kademe
      await policy.monitorAccount(A.accountId);
      await policy.monitorAccount(A.accountId);
      expect(await notes(ece, 'ATTENDANCE_BREAK_EXCEEDED')).toHaveLength(1);
      await backdateBreak(ece.membershipId, 20); // 22 dk aşım → 2. kademe
      await policy.monitorAccount(A.accountId);
      expect(await notes(ece, 'ATTENDANCE_BREAK_EXCEEDED')).toHaveLength(2);
      expect(await notes(ece, 'ATTENDANCE_BREAK_FORGOTTEN')).toHaveLength(0);
      await backdateBreak(ece.membershipId, 100); // 132 dk: unutulmuş
      await policy.monitorDue();
      await policy.monitorDue();
      expect(await notes(ece, 'ATTENDANCE_BREAK_EXCEEDED')).toHaveLength(3);
      expect(await notes(ece, 'ATTENDANCE_BREAK_FORGOTTEN')).toHaveLength(1);
      expect(await notes(mgr, 'ATTENDANCE_BREAK_FORGOTTEN_TEAM')).toHaveLength(1);
      await api(ece).post('/attendance/break/end').expect(201);
      // Mola bitince aynı kademe için yeniden bildirim gitmez.
      expect(await notes(ece, 'ATTENDANCE_BREAK_EXCEEDED')).toHaveLength(3);
      await api(ece).post('/attendance/clock-out').send({}).expect(201);
    });

    it('bildirim kategorisi kapatılırsa bildirim oluşmaz', async () => {
      const prefs = await api(mgr).get('/notifications/preferences').expect(200);
      expect(prefs.body.categories.map((c: any) => c.code)).toContain('ATTENDANCE');
      await api(mgr).put('/notifications/preferences').send({ categories: [{ code: 'ATTENDANCE', inApp: false, push: false }] }).expect(200);
      const before = (await notes(mgr, 'ATTENDANCE_BREAK_EXCEEDED_TEAM')).length;
      await api(ali).post('/attendance/break/start').send({}).expect(201);
      await backdateBreak(ali.membershipId, 5);
      await api(ali).post('/attendance/break/end').expect(201);
      expect(await notes(mgr, 'ATTENDANCE_BREAK_EXCEEDED_TEAM')).toHaveLength(before);
      await api(mgr).put('/notifications/preferences').send({ categories: [{ code: 'ATTENDANCE', inApp: true, push: true }] }).expect(200);
    });

    it('"hak bitince onay iste" açıkken yeni mola başlatılamaz; kapalıyken başlar', async () => {
      await api(mgr).put('/attendance-policy').send({ businessId: A.businessId, breakBlockOnExhausted: true }).expect(403);
      const saved = await api(A).put('/attendance-policy').send({ businessId: A.businessId, breakBlockOnExhausted: true, forgottenBreakMinutes: 90 }).expect(200);
      expect(saved.body).toMatchObject({ saved: true, breakBlockOnExhausted: true, forgottenBreakMinutes: 90, earlyCheckInMinutes: 30 });
      const blocked = await api(ali).post('/attendance/break/start').send({}).expect(409);
      expect(blocked.body.code).toBe('BREAK_ALLOWANCE_EXHAUSTED');
      await api(A).put('/attendance-policy').send({ businessId: A.businessId, breakBlockOnExhausted: false }).expect(200);
      await api(ali).post('/attendance/break/start').send({}).expect(201);
      await api(ali).post('/attendance/break/end').expect(201);
      await api(A).put('/attendance-policy').send({ businessId: A.businessId, forgottenBreakMinutes: 5 }).expect(400);
      expect((await api(mgr).get(`/attendance-policy?businessId=${A.businessId}`).expect(200)).body).toMatchObject({ canManage: false, forgottenBreakMinutes: 90 });
      await api(B, B).get(`/attendance-policy?businessId=${A.businessId}`).expect(404);
      await api(B, B).put('/attendance-policy').send({ businessId: A.businessId, breakNotifyEnabled: false }).expect(404);
    });
  });

  describe('kioskun mola modu', () => {
    const kioskQr = (mode?: string) => request(server()).get(`/kiosk/qr${mode ? `?mode=${mode}` : ''}`).set('Authorization', `Bearer ${kiosk.deviceToken}`);

    it('kiosk iki modda ayrı kod ve dört haneli sayısal kod verir', async () => {
      const shift = await kioskQr().expect(200);
      const brk = await kioskQr('break').expect(200);
      expect(shift.body).toMatchObject({ mode: 'shift' });
      expect(shift.body.token).toMatch(/^K1\./);
      expect(brk.body).toMatchObject({ mode: 'break' });
      expect(brk.body.token).toMatch(/^M1\./);
      expect(shift.body.code).toMatch(/^\d{4}$/);
      expect(brk.body.code).toMatch(/^\d{4}$/);
    });

    it('mola kodu molayı başlatır, türler yanıtla gelir; tür sonradan seçilir; ikinci okutma bitirir', async () => {
      const yemek = await api(A).post('/break-types').send({ businessId: A.businessId, name: 'Yemek', paid: false, maxMinutes: 45 }).expect(201);
      const brk = await kioskQr('break').expect(200);
      await settleBreaks(ali.membershipId);
      const start = await api(ali).post('/attendance/qr').send({ token: brk.body.token }).expect(200);
      expect(start.body.action).toBe('break-start');
      expect(start.body.break).toMatchObject({ open: true, method: 'QR', typeName: null });
      expect(start.body.breakTypes.map((t: any) => t.name)).toEqual(['Yemek']);
      const typed = await api(ali).post('/attendance/break/type').send({ breakTypeId: yemek.body.id }).expect(200);
      expect(typed.body).toMatchObject({ typeName: 'Yemek', paid: false, limitMinutes: 45 });
      // Kamera aynı kodu art arda okursa mola hemen bitmez.
      const dup = await api(ali).post('/attendance/qr').send({ token: brk.body.token }).expect(409);
      expect(dup.body.code).toBe('QR_DUPLICATE');
      await backdateBreak(ali.membershipId, 3);
      const end = await api(ali).post('/attendance/qr').send({ token: brk.body.token }).expect(200);
      expect(end.body.action).toBe('break-end');
      expect(end.body.break.open).toBe(false);
      await api(ali).post('/attendance/break/type').send({ breakTypeId: yemek.body.id }).expect(409);
    });

    it('giriş yapmamış kişi mola kodunu kullanamaz; mola kodu giriş açmaz', async () => {
      const brk = await kioskQr('break').expect(200);
      const res = await api(mgr).post('/attendance/qr').send({ token: brk.body.token }).expect(409);
      expect(res.body.code).toBe('NOT_IN');
      expect((await api(mgr).get('/attendance/me').expect(200)).body.open).toBeNull();
    });

    it('başka şubenin personeli ve başka hesap mola kodunu kullanamaz', async () => {
      const brk = await kioskQr('break').expect(200);
      const cemRes = await api(cem).post('/attendance/qr').send({ token: brk.body.token }).expect(403);
      expect(cemRes.body.code).toBe('QR_OTHER_BRANCH');
      const other = await api(B, B).post('/attendance/qr').send({ token: brk.body.token }).expect(403);
      expect(other.body.code).toBe('QR_OTHER_ACCOUNT');
    });

    it('moladayken giriş-çıkış kodu çıkış yapar ve molayı kapatır', async () => {
      const brk = await kioskQr('break').expect(200);
      await settleBreaks(ali.membershipId);
      await api(ali).post('/attendance/qr').send({ token: brk.body.token }).expect(200);
      const shift = await kioskQr().expect(200);
      const out = await api(ali).post('/attendance/qr').send({ token: shift.body.token }).expect(200);
      expect(out.body.action).toBe('out');
      expect(out.body.record.openBreak).toBeNull();
    });
  });
});
