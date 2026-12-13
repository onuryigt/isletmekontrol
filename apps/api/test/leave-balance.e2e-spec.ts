/**
 * 40. aşama: izin bakiyesi, yöneticinin izin ataması ve iptali, izin türü
 * ayarları (ücretli / ücretsiz), tarihli çalışma koşulları ve değişken hafta
 * tatili; vardiya planı, puantaj ve hesap ayrımıyla birlikte.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const DAY = 86_400_000;
const iso = (d: Date) => d.toISOString().slice(0, 10);
// Bugünden en az 8 hafta sonraki pazartesi: işe giriş yıl dönümünden uzak, hep aynı izin yılında.
const monday = (() => {
  const d = new Date(Date.now() + 56 * DAY);
  const utc = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  return new Date(utc.getTime() + ((8 - (utc.getUTCDay() || 7)) % 7) * DAY);
})();
const day = (n: number) => iso(new Date(monday.getTime() + n * DAY));
// Europe/Istanbul (UTC+3) saatleri.
const at = (n: number, hour: number) => new Date(monday.getTime() + n * DAY + (hour - 3) * 3_600_000).toISOString();
const today = new Date();
const hiredOn = iso(new Date(Date.UTC(today.getUTCFullYear() - 3, today.getUTCMonth(), today.getUTCDate()) - 30 * DAY));

interface Person {
  token: string;
  membershipId: string;
}

describe('izin bakiyesi, izin atama ve çalışma koşulları', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let ayse: Person;
  let can: Person;
  let deniz: Person;
  let assignedId: string;
  let ayseRequestId: string;
  let weeklyOffId: string;
  const api = (p: { token: string }, accountId = A.accountId) => as(app, p.token, accountId);

  async function invite(name: string): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === 'Personel');
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('bakiye'), roleId: role.id, units: [{ branchId: A.branchId }] }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Bakiye Kafe');
    B = await signup(app, 'Başka Kafe');
    ayse = await invite('Ayşe Bakiye');
    can = await invite('Can Bakiye');
    deniz = await invite('Deniz Bakiye');
    // Can ve Deniz üç yılı aşkın süredir çalışıyor; Ayşe'nin işe giriş tarihi yok.
    await db.query(`UPDATE memberships SET hired_on = $1 WHERE id = ANY($2)`, [hiredOn, [can.membershipId, deniz.membershipId]]);
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('izin ayarları varsayılanla gelir; yalnızca hesap kapsamında izin yöneten değiştirir', async () => {
    const res = await api(A).get('/leave-settings').expect(200);
    expect(res.body.types.find((t: any) => t.type === 'ANNUAL')).toMatchObject({ paid: true, deductsBalance: true, requestable: true, customized: false });
    expect(res.body.types.find((t: any) => t.type === 'UNPAID')).toMatchObject({ paid: false, deductsBalance: false });
    expect(res.body.policy).toMatchObject({ daysTier1: 14, daysTier2: 20, daysTier3: 26, minDaysYoungOld: 20, defaultWeeklyDays: 6 });
    expect(res.body.legalNote).toContain('hukuki danışmanlık değildir');
    expect(res.body.canEdit).toBe(true);

    const staff = await api(ayse).get('/leave-settings').expect(200);
    expect(staff.body.canEdit).toBe(false);
    await api(ayse).put('/leave-settings').send({ reset: true }).expect(403);

    const policy = { ...res.body.policy, maxCarryDays: 5 };
    const upd = await api(A)
      .put('/leave-settings')
      .send({ types: [{ type: 'OTHER', paid: true, deductsBalance: false, requestable: false }], policy })
      .expect(200);
    expect(upd.body.types.find((t: any) => t.type === 'OTHER')).toMatchObject({ paid: true, requestable: false, customized: true });
    expect(upd.body.policy.maxCarryDays).toBe(5);
    expect(upd.body.policyCustomized).toBe(true);

    // Talep edilemeyen tür personel formunda reddedilir.
    const bad = await api(ayse).post('/leaves').send({ type: 'OTHER', startDate: day(14), endDate: day(14) }).expect(400);
    expect(bad.body.message).toContain('yöneticiniz atar');
  });

  it('ön izleme iş gününü hafta tatili ve resmi tatili düşerek sayar', async () => {
    const q = { membershipId: can.membershipId, type: 'ANNUAL', startDate: day(0), endDate: day(6) };
    let res = await api(A).get('/leaves/preview').query(q).expect(200);
    expect(res.body).toMatchObject({ calendarDays: 7, workDays: 6, paid: true, deductsBalance: true });
    expect(res.body.balance.status).toBe('OK');

    await api(A).post('/timesheet/holidays').send({ businessId: A.businessId, from: day(2), name: 'Deneme Bayramı' }).expect(201);
    res = await api(A).get('/leaves/preview').query(q).expect(200);
    expect(res.body.workDays).toBe(5);
    expect(res.body.offDays).toEqual(expect.arrayContaining([expect.objectContaining({ day: day(2) })]));

    // Saatlik izin günün kesri olarak sayılır (varsayılan günlük 7,5 saat).
    res = await api(A)
      .get('/leaves/preview')
      .query({ membershipId: can.membershipId, type: 'EXCUSE', startDate: day(3), endDate: day(3), startTime: '09:00', endTime: '12:45' })
      .expect(200);
    expect(res.body).toMatchObject({ hourly: true, workDays: 0.5 });
  });

  it('personelin talebi iş gününü saklar; yönetici iş gününü düzeltir', async () => {
    const res = await api(ayse).post('/leaves').send({ type: 'ANNUAL', startDate: day(7), endDate: day(8) }).expect(201);
    ayseRequestId = res.body.id;
    expect(res.body).toMatchObject({ workDays: 2, paid: true, deductsBalance: true, assigned: false });
    await api(ayse).patch(`/leaves/${ayseRequestId}/work-days`).send({ workDays: 1, note: 'deneme' }).expect(403);
    const fixed = await api(A).patch(`/leaves/${ayseRequestId}/work-days`).send({ workDays: 1.5, note: 'Yarım gün geldi' }).expect(200);
    expect(fixed.body.workDays).toBe(1.5);
    await api(A).patch(`/leaves/${ayseRequestId}/work-days`).send({ workDays: 3, note: 'fazla' }).expect(400);
    // Bekleyen talep listede bakiye bağlamıyla gelir; işe giriş tarihi yoksa bakiye hesaplanmaz.
    const list = await api(A).get('/leaves').query({ status: 'PENDING' }).expect(200);
    expect(list.body.find((l: any) => l.id === ayseRequestId).balance).toMatchObject({ status: 'NO_HIRE_DATE' });
  });

  it('yönetici izin atar; vardiya çakışması onay ister, vardiyalar kaldırılabilir', async () => {
    const shift = await api(A).post('/shifts').send({ branchId: A.branchId, membershipId: can.membershipId, startsAt: at(1, 9), endsAt: at(1, 17) }).expect(201);
    const body = { membershipId: can.membershipId, type: 'ANNUAL', startDate: day(0), endDate: day(3), note: 'Yıllık izin planı' };
    await api(ayse).post('/leaves/assign').send(body).expect(403);
    const conflict = await api(A).post('/leaves/assign').send(body).expect(409);
    expect(conflict.body).toMatchObject({ code: 'LEAVE_SHIFT_CONFLICT' });
    expect(conflict.body.shifts).toHaveLength(1);

    const res = await api(A).post('/leaves/assign').send({ ...body, shifts: 'remove' }).expect(201);
    assignedId = res.body.id;
    // 4 takvim günü, araya düşen resmi tatil sayılmaz.
    expect(res.body).toMatchObject({ status: 'APPROVED', assigned: true, workDays: 3, removedShifts: 1, paid: true });
    const shifts = await api(A).get('/shifts').query({ from: at(0, 0), to: at(7, 0) }).expect(200);
    const items = Array.isArray(shifts.body) ? shifts.body : shifts.body.items;
    expect(items.find((s: any) => s.id === shift.body.id)).toBeUndefined();

    // Aynı günlere ikinci izin atanamaz; izin içindeki güne vardiya yazılamaz.
    await api(A).post('/leaves/assign').send({ ...body, type: 'EXCUSE' }).expect(409);
    const blocked = await api(A).post('/shifts').send({ branchId: A.branchId, membershipId: can.membershipId, startsAt: at(1, 9), endsAt: at(1, 17) }).expect(409);
    expect(blocked.body.message).toContain('onaylı izinde');

    // Kişiye bildirim gider.
    const notes = await api(can).get('/notifications').expect(200);
    const list = Array.isArray(notes.body) ? notes.body : notes.body.items;
    expect(list.map((n: any) => n.title)).toContain('Size izin tanımlandı');
  });

  it('saatlik izin yalnız kendi saatlerindeki vardiyayı engeller', async () => {
    await api(A)
      .post('/leaves/assign')
      .send({ membershipId: deniz.membershipId, type: 'EXCUSE', startDate: day(1), endDate: day(1), startTime: '10:00', endTime: '12:00' })
      .expect(201);
    await api(A).post('/shifts').send({ branchId: A.branchId, membershipId: deniz.membershipId, startsAt: at(1, 13), endsAt: at(1, 18) }).expect(201);
    const res = await api(A).post('/shifts').send({ branchId: A.branchId, membershipId: deniz.membershipId, startsAt: at(1, 7), endsAt: at(1, 11) }).expect(409);
    expect(res.body.message).toContain('saatlik izinde');
    // Ücretsiz izin puantajda ücretsiz gün olarak sayılır.
    await api(A).post('/leaves/assign').send({ membershipId: deniz.membershipId, type: 'UNPAID', startDate: day(3), endDate: day(4) }).expect(201);
  });

  it('puantaj ücretli ve ücretsiz izin gününü ayırır', async () => {
    const res = await api(A).get(`/timesheet?from=${day(0)}&to=${day(6)}`).expect(200);
    expect(res.body.paidLeaveTypes).toEqual(expect.arrayContaining(['ANNUAL', 'EXCUSE']));
    const row = (name: string) => res.body.rows.find((r: any) => r.personName === name);
    const canRow = row('Can Bakiye');
    expect(canRow.cells[0]).toMatchObject({ status: 'LEAVE', leavePaid: true });
    expect(canRow.totals.paidLeaveDays).toBeGreaterThanOrEqual(3);
    expect(canRow.totals.unpaidLeaveDays).toBe(0);
    const denizRow = row('Deniz Bakiye');
    expect(denizRow.cells[3]).toMatchObject({ status: 'LEAVE', leavePaid: false });
    expect(denizRow.totals.unpaidLeaveDays).toBe(2);
  });

  it('ekip bakiyesi kıdeme göre hakkı, kullanılan ve kalan günü verir', async () => {
    await api(ayse).get('/leave-balances').expect(403);
    const res = await api(A).get('/leave-balances').expect(200);
    const c = res.body.rows.find((r: any) => r.membershipId === can.membershipId);
    expect(c).toMatchObject({ status: 'OK', serviceYears: 3, entitled: 14, used: 3 });
    expect(c.remaining).toBeCloseTo(c.entitled + c.carriedIn + c.adjustments - c.used, 2);
    // Devreden gün ayardaki üst sınırı aşmaz.
    expect(c.carriedIn).toBeLessThanOrEqual(5);
    const a = res.body.rows.find((r: any) => r.membershipId === ayse.membershipId);
    expect(a).toMatchObject({ status: 'NO_HIRE_DATE', remaining: null, pending: 1.5 });
    expect(res.body.totals).toMatchObject({ noHireDate: expect.any(Number) });
    expect(res.body.totals.noHireDate).toBeGreaterThanOrEqual(1);

    // Kişi kendi bakiyesini görür, başkasınınkini görmez.
    const me = await api(can).get('/leave-balances/me').expect(200);
    expect(me.body).toMatchObject({ membershipId: can.membershipId, status: 'OK', canManage: false });
    expect(me.body.leaves.map((l: any) => l.id)).toContain(assignedId);
    await api(can).get(`/leave-balances/${deniz.membershipId}`).expect(404);
  });

  it('bakiye düzeltmesi eklenir ve kaldırılır; parası ödenen gün düşer', async () => {
    const before = (await api(A).get(`/leave-balances/${can.membershipId}`).expect(200)).body;
    await api(can).post(`/leave-balances/${can.membershipId}/adjustments`).send({ effectiveOn: iso(today), days: 2, kind: 'CORRECTION', note: 'deneme' }).expect(403);
    let res = await api(A)
      .post(`/leave-balances/${can.membershipId}/adjustments`)
      .send({ effectiveOn: iso(today), days: 2, kind: 'OPENING', note: 'Önceki sistemden devir' })
      .expect(201);
    expect(res.body.current.remaining).toBeCloseTo(before.current.remaining + 2, 2);
    res = await api(A)
      .post(`/leave-balances/${can.membershipId}/adjustments`)
      .send({ effectiveOn: iso(today), days: 1, kind: 'PAID_OUT', note: 'Bir gün ücreti ödendi' })
      .expect(201);
    expect(res.body.current.remaining).toBeCloseTo(before.current.remaining + 1, 2);
    expect(res.body.adjustments.find((x: any) => x.kind === 'PAID_OUT').days).toBe(-1);
    for (const adj of res.body.adjustments) await api(A).delete(`/leave-adjustments/${adj.id}`).expect(200);
    res = await api(A).get(`/leave-balances/${can.membershipId}`).expect(200);
    expect(res.body.current.remaining).toBeCloseTo(before.current.remaining, 2);
  });

  it('onaylı izin iptal edilir, bakiyeye geri döner', async () => {
    await api(A).post(`/leaves/${assignedId}/revoke`).send({ note: 'a' }).expect(400);
    const res = await api(A).post(`/leaves/${assignedId}/revoke`).send({ note: 'Plan değişti' }).expect(201);
    expect(res.body).toMatchObject({ status: 'CANCELLED', revoked: true, cancelNote: 'Plan değişti' });
    await api(A).post(`/leaves/${assignedId}/revoke`).send({ note: 'Yine' }).expect(409);
    const bal = await api(A).get(`/leave-balances/${can.membershipId}`).expect(200);
    expect(bal.body.current.used).toBe(0);
    const notes = await api(can).get('/notifications').expect(200);
    const list = Array.isArray(notes.body) ? notes.body : notes.body.items;
    expect(list.map((n: any) => n.title)).toContain('İzniniz iptal edildi');
  });

  it('tarihli çalışma koşulu iş günü sayısını ve kişiye özel hakkı değiştirir', async () => {
    let res = await api(A).get(`/work-conditions/${can.membershipId}`).expect(200);
    expect(res.body.current).toMatchObject({ weeklyDays: 6, dailyMinutes: 450, source: 'default' });
    expect(res.body.legalAnnualLeaveDays).toBe(14);
    expect(res.body.canEdit).toBe(true);

    await api(can).post(`/work-conditions/${can.membershipId}`).send({ effectiveFrom: iso(today), weeklyDays: 5, dailyMinutes: 540, paidWeeklyOff: true }).expect(403);
    res = await api(A)
      .post(`/work-conditions/${can.membershipId}`)
      // İzin hakkı izin yılının başındaki koşuldan okunur: koşul işe girişten beri geçerli.
      .send({ effectiveFrom: hiredOn, weeklyDays: 5, dailyMinutes: 540, paidWeeklyOff: true, annualLeaveDays: 18, overtimeRatePct: 200, note: 'Sözleşme' })
      .expect(201);
    expect(res.body.current).toMatchObject({ weeklyDays: 5, dailyMinutes: 540, annualLeaveDays: 18 });
    expect(res.body.versions[0]).toMatchObject({ state: 'CURRENT', belowLegal: false });
    expect(res.body.weeklyMinutes).toBe(5 * 540);

    // Kişi kendi koşulunu görür, başkasınınkini görmez.
    await api(can).get(`/work-conditions/${can.membershipId}`).expect(200);
    await api(can).get(`/work-conditions/${deniz.membershipId}`).expect(404);

    // 5 gün çalışan kişide pazar ve cumartesi düşer; tatil de düşer: 7 günde 4 iş günü.
    const prev = await api(A).get('/leaves/preview').query({ membershipId: can.membershipId, type: 'ANNUAL', startDate: day(0), endDate: day(6) }).expect(200);
    expect(prev.body.workDays).toBe(4);
    const bal = await api(A).get(`/leave-balances/${can.membershipId}`).expect(200);
    expect(bal.body.current).toMatchObject({ entitled: 18, personal: true });

    // Yasal hakkın altındaki kişisel hak işaretlenir; sürüm silinebilir.
    res = await api(A)
      .post(`/work-conditions/${can.membershipId}`)
      .send({ effectiveFrom: day(21), weeklyDays: 6, dailyMinutes: 450, paidWeeklyOff: true, annualLeaveDays: 10 })
      .expect(201);
    const upcoming = res.body.versions.find((v: any) => v.effectiveFrom === day(21));
    expect(upcoming).toMatchObject({ state: 'UPCOMING', belowLegal: true });
    await api(A).delete(`/work-conditions/versions/${upcoming.id}`).expect(200);
  });

  it('değişken hafta tatili işaretlenir, aynı haftada öncekinin yerine geçer', async () => {
    let res = await api(A).post('/weekly-offs').send({ membershipId: deniz.membershipId, day: day(16) }).expect(201);
    await api(A).post('/weekly-offs').send({ membershipId: deniz.membershipId, day: day(16) }).expect(409);
    await api(ayse).post('/weekly-offs').send({ membershipId: deniz.membershipId, day: day(17) }).expect(403);
    res = await api(A).post('/weekly-offs').send({ membershipId: deniz.membershipId, day: day(17), note: 'Pazar çalışacak' }).expect(201);
    weeklyOffId = res.body.id;
    expect(res.body.replaced).toEqual([day(16)]);
    const list = await api(A).get('/weekly-offs').query({ from: day(14), to: day(20) }).expect(200);
    expect(list.body.map((w: any) => w.day)).toEqual([day(17)]);

    // İşaretli haftada pazar iş günü sayılır, işaretli gün düşer.
    const prev = await api(A).get('/leaves/preview').query({ membershipId: deniz.membershipId, type: 'ANNUAL', startDate: day(14), endDate: day(20) }).expect(200);
    expect(prev.body.workDays).toBe(6);
    expect(prev.body.offDays).toEqual([expect.objectContaining({ day: day(17) })]);

    // Vardiya planı haftalık özeti izin günlerini gösterir.
    const week = await api(A).get('/shifts/week-summary').query({ branchId: A.branchId, weekStart: day(14) }).expect(200);
    const off = week.body.offDays.filter((o: any) => o.membershipId === deniz.membershipId);
    expect(off).toEqual([expect.objectContaining({ day: day(17), reason: 'WEEKLY_OFF', weeklyOffId })]);
    // İşaretsiz kişide pazar hafta tatilidir.
    expect(week.body.offDays).toEqual(expect.arrayContaining([expect.objectContaining({ membershipId: can.membershipId, day: day(20), reason: 'REST' })]));
    const personal = await api(deniz).get('/weekly-offs').query({ from: day(14), to: day(20) }).expect(200);
    expect(personal.body).toHaveLength(1);
  });

  it('başka hesap izin, bakiye, koşul ve hafta tatili verisine erişemez', async () => {
    await api(B, B.accountId).get(`/leave-balances/${can.membershipId}`).expect(404);
    await api(B, B.accountId).get(`/work-conditions/${can.membershipId}`).expect(404);
    await api(B, B.accountId).post('/leaves/assign').send({ membershipId: can.membershipId, type: 'ANNUAL', startDate: day(28), endDate: day(28) }).expect(404);
    await api(B, B.accountId).post(`/leaves/${ayseRequestId}/revoke`).send({ note: 'Başka hesap' }).expect(404);
    await api(B, B.accountId).patch(`/leaves/${ayseRequestId}/work-days`).send({ workDays: 1, note: 'Başka hesap' }).expect(404);
    await api(B, B.accountId).post(`/work-conditions/${can.membershipId}`).send({ effectiveFrom: iso(today), weeklyDays: 5, dailyMinutes: 540, paidWeeklyOff: true }).expect(404);
    await api(B, B.accountId).post('/weekly-offs').send({ membershipId: deniz.membershipId, day: day(18) }).expect(404);
    await api(B, B.accountId).delete(`/weekly-offs/${weeklyOffId}`).expect(404);
    const bal = await api(B, B.accountId).get('/leave-balances').expect(200);
    expect(bal.body.rows.map((r: any) => r.membershipId)).not.toContain(can.membershipId);
    const settings = await api(B, B.accountId).get('/leave-settings').expect(200);
    expect(settings.body.types.find((t: any) => t.type === 'OTHER').requestable).toBe(true);
    const offs = await api(B, B.accountId).get('/weekly-offs').query({ from: day(14), to: day(20) }).expect(200);
    expect(offs.body).toEqual([]);
  });

  it('işaret kaldırılır; ayarlar varsayılana döner; işlemler kayıtta', async () => {
    await api(A).delete(`/weekly-offs/${weeklyOffId}`).expect(200);
    const reset = await api(A).put('/leave-settings').send({ reset: true }).expect(200);
    expect(reset.body.policyCustomized).toBe(false);
    expect(reset.body.types.every((t: any) => !t.customized)).toBe(true);
    for (const action of ['leave.assigned', 'leave.revoked', 'leave.work_days_changed', 'leave.balance_adjusted', 'work_condition.saved', 'weekly_off.marked', 'leave.settings_updated']) {
      const logs = await api(A).get('/account/audit-logs').query({ action }).expect(200);
      expect(logs.body.items.length).toBeGreaterThan(0);
      expect(logs.body.items[0].label).not.toBe(action);
    }
  });
});
