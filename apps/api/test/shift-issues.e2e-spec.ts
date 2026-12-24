/**
 * Vardiya çakışma ve uyarı diyaloğu (36. aşama).
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { addDays, isoWeekday, localParts } from '../src/workforce/availability';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';
import { codes, raceKit } from './yaris-kit';

const TZ = 'Europe/Istanbul';
const H = 60;
const ist = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+03:00`).toISOString();
const span = (day: string, from: string, to: string, endDay = day) => ({ startsAt: ist(day, from), endsAt: ist(endDay, to) });

/** Bugünden en az `after` gün sonraki ilk pazartesi (İstanbul). Her test kendi haftasını kullanır. */
function mondayAfter(after: number) {
  const day = addDays(localParts(new Date(), TZ).day, after);
  return addDays(day, (8 - isoWeekday(day)) % 7);
}

interface Person {
  token: string;
  membershipId: string;
}

describe('vardiya çakışma ve uyarıları', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let ayse: Person;
  let mehmet: Person;
  let zeynep: Person; // başka şubede
  let mgr: Person;
  let bStaff: Person;
  let kadikoyId: string;

  const W1 = mondayAfter(14);
  const W2 = addDays(W1, 7);
  const W3 = addDays(W1, 14);
  const W4 = addDays(W1, 21);
  const W5 = addDays(W1, 28);
  const W6 = addDays(W1, 35);

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);

  async function invite(account: SignedUp, roleName: string, units: object[], name: string): Promise<Person> {
    const roles = await api(account, account).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === roleName);
    const inv = await api(account, account).post('/invitations').send({ email: uniqueEmail('cakisma'), roleId: role.id, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }

  const shift = (who: Person, s: object, extra: object = {}, branchId = A.branchId) =>
    api(mgr).post('/shifts').send({ branchId, membershipId: who.membershipId, ...s, ...extra });
  const check = (who: Person, s: object, extra: object = {}) =>
    api(mgr).post('/shifts/check').send({ branchId: A.branchId, membershipId: who.membershipId, ...s, ...extra });

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Çakışma Kafe');
    B = await signup(app, 'Başka Kafe');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    ayse = await invite(A, 'Personel', [{ branchId: A.branchId }], 'Ayşe Yılmaz');
    mehmet = await invite(A, 'Personel', [{ branchId: A.branchId }], 'Mehmet Demir');
    zeynep = await invite(A, 'Personel', [{ branchId: kadikoyId }], 'Zeynep Kaya');
    mgr = await invite(A, 'Şube Müdürü', [{ branchId: A.branchId }], 'Müdür Ali');
    bStaff = await invite(B, 'Personel', [{ branchId: B.branchId }], 'Yabancı Kişi');
  });
  afterAll(() => app.close());

  it('sorunsuz saat: önizleme temiz, vardiya onaysız yazılır', async () => {
    const s = span(W1, '09:00', '17:00');
    const pre = await check(ayse, s).expect(200);
    expect(pre.body).toEqual({ ok: true, blocked: false, needsConfirmation: false, issues: [], weekMinutes: 0, alternatives: [] });
    const res = await shift(ayse, s).expect(201);
    expect(res.body.warnings).toEqual([]);
    // Liste yanıtında uyarı alanı yoktur.
    const plan = await api(mgr).get(`/shifts?branchId=${A.branchId}&from=${s.startsAt}&to=${s.endsAt}`).expect(200);
    expect(plan.body.find((x: any) => x.id === res.body.id).warnings).toBeUndefined();
  });

  it('aynı saatte vardiya: engel, hangi vardiya olduğu ve uygun kişiler', async () => {
    const first = (await shift(ayse, span(addDays(W1, 1), '09:00', '17:00')).expect(201)).body;
    const s = span(addDays(W1, 1), '15:00', '20:00');
    const res = await shift(ayse, s).expect(409);
    expect(res.body.code).toBe('SHIFT_CONFLICT');
    expect(res.body.message).toContain('Ayşe Yılmaz: aynı saatlerde başka bir vardiyası var');
    expect(res.body.message).toContain('09:00–17:00 · Merkez');
    expect(res.body.issues).toEqual([expect.objectContaining({ kind: 'OVERLAP', severity: 'BLOCK', shift: expect.objectContaining({ id: first.id, branchName: 'Merkez' }) })]);
    // Engel onayla aşılamaz.
    await shift(ayse, s, { allowWarnings: true, allowUnavailable: true }).expect(409);

    const pre = await check(ayse, s).expect(200);
    expect(pre.body).toMatchObject({ ok: false, blocked: true, needsConfirmation: false });
    const names = pre.body.alternatives.map((a: any) => a.personName);
    // Aynı şubenin personeli önce; hesabın tamamında çalışan hesap sahibi en sonda.
    expect(names).toEqual(['Mehmet Demir', 'Müdür Ali', 'Hesap Sahibi']);
    expect(names).not.toContain('Zeynep Kaya');
    expect(pre.body.alternatives[0]).toMatchObject({ membershipId: mehmet.membershipId, roleName: 'Personel', weekMinutes: 0, warnings: [] });
    // Mehmet'in de o saatte vardiyası olursa önerilmez.
    await shift(mehmet, span(addDays(W1, 1), '18:00', '23:00')).expect(201);
    const again = await check(ayse, s).expect(200);
    expect(again.body.alternatives.map((a: any) => a.personName)).toEqual(['Müdür Ali', 'Hesap Sahibi']);
  });

  it('düzenlenen vardiya kendisiyle çakışmaz; başka vardiyayla çakışırsa engellenir', async () => {
    const a = (await shift(ayse, span(W2, '09:00', '13:00')).expect(201)).body;
    const b = (await shift(ayse, span(W2, '14:00', '18:00')).expect(201)).body;
    const moved = span(W2, '10:00', '13:30');
    expect((await check(ayse, moved).expect(200)).body.blocked).toBe(true);
    expect((await check(ayse, moved, { exceptShiftId: a.id }).expect(200)).body).toMatchObject({ ok: true, blocked: false });
    await api(mgr).patch(`/shifts/${a.id}`).send(moved).expect(200);
    const res = await api(mgr).patch(`/shifts/${b.id}`).send(span(W2, '13:00', '18:00')).expect(409);
    expect(res.body).toMatchObject({ code: 'SHIFT_CONFLICT', issues: [{ kind: 'OVERLAP', shift: { id: a.id } }] });
  });

  it('onaylı izin: engel ve izin günleri', async () => {
    const day = addDays(W2, 2);
    const leave = await api(ayse).post('/leaves').send({ type: 'ANNUAL', startDate: day, endDate: addDays(day, 1) }).expect(201);
    await api(mgr).post(`/leaves/${leave.body.id}/decide`).send({ decision: 'APPROVED' }).expect(201);
    const res = await shift(ayse, span(addDays(day, 1), '09:00', '17:00'), { allowWarnings: true }).expect(409);
    expect(res.body.code).toBe('SHIFT_CONFLICT');
    expect(res.body.issues[0]).toMatchObject({ kind: 'LEAVE', severity: 'BLOCK', leave: { id: leave.body.id, startDate: day, endDate: addDays(day, 1) } });
    expect(res.body.message).toContain('Ayşe Yılmaz: o tarihte onaylı izinde');
    // İzinden önceki gün gece yarısında biten vardiya izne takılmaz.
    await shift(ayse, span(addDays(day, -1), '16:00', '00:00', day)).expect(201);
  });

  it('izin onaylanınca önceden yazılmış vardiya silinmez; o şubenin vardiya yöneticilerine bildirilir', async () => {
    const day = addDays(W3, 63);
    const inside = (await shift(ayse, span(day, '14:00', '22:00')).expect(201)).body;
    await shift(ayse, span(addDays(day, 1), '09:00', '12:00')).expect(201);
    const hourly = { type: 'ANNUAL', startDate: day, endDate: day, startTime: '09:00', endTime: '12:00' };
    const conflicts = async (id: string) => (await api(mgr).get('/leaves').query({ status: 'PENDING' }).expect(200)).body.find((l: any) => l.id === id).shiftConflicts;
    const notices = async (p: { token: string }) =>
      (await api(p).get('/notifications').query({ limit: 50 }).expect(200)).body.items.filter((n: any) => n.kind === 'LEAVE_SHIFT_CONFLICT');
    // Saatlik izin yalnız kendi saatindeki vardiyayla çakışır.
    const morning = (await api(ayse).post('/leaves').send(hourly).expect(201)).body.id;
    expect(await conflicts(morning)).toBe(0);
    expect((await api(mgr).post(`/leaves/${morning}/decide`).send({ decision: 'APPROVED' }).expect(201)).body.keptShifts).toEqual([]);
    expect(await notices(mgr)).toEqual([]);

    const evening = (await api(ayse).post('/leaves').send({ ...hourly, startTime: '13:00', endTime: '15:00' }).expect(201)).body.id;
    expect(await conflicts(evening)).toBe(1);
    const res = await api(mgr).post(`/leaves/${evening}/decide`).send({ decision: 'APPROVED' }).expect(201);
    expect(res.body).toMatchObject({ status: 'APPROVED', keptShifts: [{ id: inside.id, branchName: 'Merkez' }] });
    const plan = await api(mgr).get(`/shifts?branchId=${A.branchId}&from=${inside.startsAt}&to=${inside.endsAt}`).expect(200);
    expect(plan.body.map((x: any) => x.id)).toContain(inside.id);
    // Onaylayan müdür ve hesap sahibi görür; personel ve başka hesap görmez.
    for (const p of [mgr, A]) {
      expect(await notices(p)).toEqual([expect.objectContaining({ title: 'Ayşe Yılmaz izinli ama vardiyası duruyor', entityId: evening, body: expect.stringMatching(/^Merkez: .*14:00–22:00 · Vardiyayı kaldırın ya da başkasına verin\.$/) })]);
    }
    for (const p of [ayse, mehmet, zeynep]) expect(await notices(p)).toEqual([]);

    // Reddedilen izin bildirim üretmez.
    const rejected = (await api(ayse).post('/leaves').send({ type: 'ANNUAL', startDate: addDays(day, 1), endDate: addDays(day, 1) }).expect(201)).body.id;
    expect((await api(mgr).post(`/leaves/${rejected}/decide`).send({ decision: 'REJECTED' }).expect(201)).body.keptShifts).toEqual([]);
    expect(await notices(mgr)).toHaveLength(1);
  });

  it('aynı izin aynı anda onaylanır ve reddedilir ya da geri çekilirse yalnız ilk karar geçer', async () => {
    const [db, holder] = [0, 1].map(() => new Client({ connectionString: testEnv().ownerUrl }));
    await db.connect();
    await holder.connect();
    try {
      const { race, row } = raceKit(() => db, () => holder);
      const day = addDays(W3, 77);
      const id = (await api(ayse).post('/leaves').send({ type: 'ANNUAL', startDate: day, endDate: day }).expect(201)).body.id;
      const decide = (decision: string) => () => api(mgr).post(`/leaves/${id}/decide`).send({ decision });
      expect(codes(await race(row('memberships', ayse.membershipId), decide('APPROVED'), decide('REJECTED')))).toEqual([201, 409]);
      expect((await db.query('SELECT status FROM leave_requests WHERE id = $1', [id])).rows).toEqual([{ status: 'APPROVED' }]);
      const next = addDays(day, 1);
      const other = (await api(ayse).post('/leaves').send({ type: 'ANNUAL', startDate: next, endDate: next }).expect(201)).body.id;
      expect(codes(await race(row('memberships', ayse.membershipId), () => api(mgr).post(`/leaves/${other}/decide`).send({ decision: 'APPROVED' }), () => api(ayse).post(`/leaves/${other}/cancel`)))).toEqual([201, 409]);
    } finally {
      await db.end();
      await holder.end();
    }
  });

  it('iptal edilen ya da reddedilen iznin durumu, bekleyen ikinci istek tarafından ezilmez', async () => {
    const [db, holder] = [0, 1].map(() => new Client({ connectionString: testEnv().ownerUrl }));
    await db.connect();
    await holder.connect();
    try {
      const { race, row } = raceKit(() => db, () => holder);
      const ask = async (n: number) => {
        const day = addDays(W3, n);
        return (await api(ayse).post('/leaves').send({ type: 'ANNUAL', startDate: day, endDate: day }).expect(201)).body.id as string;
      };
      const decide = (id: string, decision: string) => api(mgr).post(`/leaves/${id}/decide`).send({ decision });
      const revoke = (id: string, note: string) => () => api(A).post(`/leaves/${id}/revoke`).send({ note });
      const half = (id: string) => () => api(A).patch(`/leaves/${id}/work-days`).send({ workDays: 0.5, note: 'Yarım gün' });
      const kept = async (id: string) => (await db.query('SELECT status, cancel_note AS note, work_days::float8 AS days FROM leave_requests WHERE id = $1', [id])).rows[0];
      const logs = async (id: string) => (await db.query(`SELECT action FROM audit_logs WHERE entity_id = $1 AND action IN ('leave.revoked', 'leave.work_days_changed')`, [id])).rows.map((r) => r.action);

      const twice = await ask(84);
      await decide(twice, 'APPROVED').expect(201);
      const before = (await kept(twice)).days;
      expect(codes(await race(row('leave_requests', twice), revoke(twice, 'Birinci neden'), revoke(twice, 'İkinci neden')))).toEqual([201, 409]);
      expect(await kept(twice)).toEqual({ status: 'CANCELLED', note: 'Birinci neden', days: before });
      expect(await logs(twice)).toEqual(['leave.revoked']);

      const revoked = await ask(85);
      await decide(revoked, 'APPROVED').expect(201);
      expect(codes(await race(row('leave_requests', revoked), revoke(revoked, 'Plan değişti'), half(revoked)))).toEqual([201, 409]);
      expect(await logs(revoked)).toEqual(['leave.revoked']);

      const rejected = await ask(86);
      expect(codes(await race(row('leave_requests', rejected), () => decide(rejected, 'REJECTED'), half(rejected)))).toEqual([201, 409]);
      expect(await kept(rejected)).toMatchObject({ status: 'REJECTED', days: before });
      expect(await logs(rejected)).toEqual([]);
    } finally {
      await db.end();
      await holder.end();
    }
  });

  it('kapanıştan sonra açılış: uyarır, onayla yazılır ve onaylanan uyarıyı döner', async () => {
    await shift(ayse, span(W3, '16:00', '00:00', addDays(W3, 1))).expect(201);
    const s = span(addDays(W3, 1), '08:00', '16:00');
    const res = await shift(ayse, s).expect(409);
    expect(res.body.code).toBe('SHIFT_WARNING');
    expect(res.body.issues).toEqual([expect.objectContaining({ kind: 'REST', severity: 'WARN', restMinutes: 8 * H, requiredRestMinutes: 11 * H })]);
    expect(res.body.message).toContain('8 saat sonra başlıyor');
    // Yalnız müsaitlik onayı dinlenme uyarısını kapatmaz.
    await shift(ayse, s, { allowUnavailable: true }).expect(409);
    const pre = await check(ayse, s).expect(200);
    expect(pre.body).toMatchObject({ ok: false, blocked: false, needsConfirmation: true, weekMinutes: 8 * H });
    expect(pre.body.alternatives[0].personName).toBe('Mehmet Demir');
    const ok = await shift(ayse, s, { allowWarnings: true }).expect(201);
    expect(ok.body.warnings).toEqual([expect.objectContaining({ kind: 'REST' })]);
    // Yalnız not değişince yeniden sorulmaz; saat değişince sorulur.
    await api(mgr).patch(`/shifts/${ok.body.id}`).send({ note: 'açılış' }).expect(200);
    await api(mgr).patch(`/shifts/${ok.body.id}`).send(span(addDays(W3, 1), '09:00', '16:00')).expect(409);
    // 11 saat dinlenme bırakılınca onaysız geçer.
    const moved = await api(mgr).patch(`/shifts/${ok.body.id}`).send(span(addDays(W3, 1), '11:00', '19:00')).expect(200);
    expect(moved.body.warnings).toEqual([]);
  });

  it('haftalık sınır: aşan vardiyada uyarır; işletme sınırı kaldırınca sormaz', async () => {
    for (let i = 0; i < 5; i++) await shift(ayse, span(addDays(W4, i), '09:00', '18:00')).expect(201);
    const s = span(addDays(W4, 5), '10:00', '18:00');
    const res = await shift(ayse, s).expect(409);
    expect(res.body.code).toBe('SHIFT_WARNING');
    expect(res.body.issues).toEqual([expect.objectContaining({ kind: 'WEEKLY_HOURS', plannedMinutes: 53 * H, limitMinutes: 45 * H })]);
    expect(res.body.message).toContain('53 saat');
    expect((await check(ayse, s).expect(200)).body).toMatchObject({ needsConfirmation: true, weekMinutes: 45 * H });

    // İşletme haftalık sınırı 60 saate çıkarır: uyarı kalkar.
    await api(A).put('/timesheet/settings').send({ businessId: A.businessId, dailyLimitMinutes: null, weeklyLimitMinutes: 60 * H, weeklyRestDay: 7 }).expect(200);
    expect((await check(ayse, s).expect(200)).body).toMatchObject({ ok: true, issues: [] });
    // Sınırı tümüyle kapatır: yine sormaz.
    await api(A).put('/timesheet/settings').send({ businessId: A.businessId, dailyLimitMinutes: null, weeklyLimitMinutes: null, weeklyRestDay: 7 }).expect(200);
    await shift(ayse, s).expect(201);
    await api(A).put('/timesheet/settings').send({ businessId: A.businessId, dailyLimitMinutes: null, weeklyLimitMinutes: 45 * H, weeklyRestDay: 7 }).expect(200);
  });

  it('tek uyarı müsaitlikse eski yanıt korunur; iki uyarı birlikte SHIFT_WARNING olur', async () => {
    const day = addDays(W5, 1);
    await api(mehmet).post('/availability/mine/dates').send({ date: day, start: '00:00', end: '24:00', kind: 'UNAVAILABLE' }).expect(201);
    const s = span(day, '08:00', '16:00');
    const only = await shift(mehmet, s).expect(409);
    expect(only.body).toMatchObject({ code: 'AVAILABILITY', availability: { status: 'UNAVAILABLE' } });
    expect(only.body.issues).toEqual([expect.objectContaining({ kind: 'AVAILABILITY', severity: 'WARN' })]);

    // Önceki gece kapanış eklenince iki uyarı olur.
    await shift(mehmet, span(W5, '16:00', '00:00', day), { allowWarnings: true }).expect(201);
    const both = await shift(mehmet, s).expect(409);
    expect(both.body.code).toBe('SHIFT_WARNING');
    expect(both.body.issues.map((i: any) => i.kind)).toEqual(['REST', 'AVAILABILITY']);
    expect(both.body.message).toBe('Bu vardiya için 2 uyarı var. Görüp onaylarsanız kaydedilir.');
    // Yalnız müsaitlik onayı yetmez: kalan uyarı sorulur.
    const rest = await shift(mehmet, s, { allowUnavailable: true }).expect(409);
    expect(rest.body.code).toBe('SHIFT_WARNING');
    const ok = await shift(mehmet, s, { allowWarnings: true }).expect(201);
    expect(ok.body.warnings.map((i: any) => i.kind)).toEqual(['REST', 'AVAILABILITY']);
    expect(ok.body.availability).toMatchObject({ status: 'UNAVAILABLE' });
  });

  it('yetki ve hesap ayrımı: personel, başka şube ve başka hesap önizleme yapamaz', async () => {
    const s = span(W6, '09:00', '17:00');
    await api(ayse).post('/shifts/check').send({ branchId: A.branchId, membershipId: ayse.membershipId, ...s }).expect(403);
    // Müdür başka şubeyi planlayamaz.
    await api(mgr).post('/shifts/check').send({ branchId: kadikoyId, membershipId: zeynep.membershipId, ...s }).expect(403);
    // O şubede çalışmayan kişi.
    const wrong = await check(zeynep, s).expect(400);
    expect(wrong.body.message).toContain('çalışmıyor');
    // Başka hesabın şubesi ve kişisi bulunamaz.
    await api(B, B).post('/shifts/check').send({ branchId: A.branchId, membershipId: ayse.membershipId, ...s }).expect(404);
    await check(bStaff, s).expect(404);
    // Başka hesabın vardiyası çakışma sayılmaz ve önerilerde başka hesabın kişisi yoktur.
    await api(B, B).post('/shifts').send({ branchId: B.branchId, membershipId: bStaff.membershipId, ...s }).expect(201);
    await shift(ayse, s).expect(201);
    const pre = await check(ayse, span(W6, '12:00', '20:00')).expect(200);
    expect(pre.body.blocked).toBe(true);
    expect(pre.body.alternatives.map((a: any) => a.personName)).not.toContain('Yabancı Kişi');
    // Ters saat ve eksik alan.
    await check(ayse, span(W6, '17:00', '09:00')).expect(400);
    await api(mgr).post('/shifts/check').send({ branchId: A.branchId, ...s }).expect(400);
  });
});
