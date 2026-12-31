/** Sabit program gerçekle uyuşuyor mu: giriş çıkış, elle değişen ve silinen vardiya; izin, kapsam ve düzeltme. */
import { addDays, localParts } from '../src/workforce/availability';
import { mondayOf } from '../src/workforce/shift-template';
import { merkezKit, type Kisi, type MerkezKit } from './merkez-kit';

const TZ = 'Europe/Istanbul';
const at = (day: string, hm: string) => new Date(`${day}T${hm}:00+03:00`);
const monday = mondayOf(localParts(new Date(), TZ).day);

describe('sabit program ile gerçeğin farkı', () => {
  let k: MerkezKit;
  let mudur: Kisi;
  let n = 0;
  const kisi = () => k.davet('Personel', `Kişi ${++n}`, [{ branchId: k.A.branchId }]);
  const drift = async (p: { token: string }, q: object = {}) => (await k.api(p).get('/fixed-shifts/drift').query(q).expect(200)).body.items as any[];
  const of = async (p: Kisi) => (await drift(k.A, { membershipId: p.membershipId }))[0];

  /** Salı 09:00-17:00 programı ve geçmiş `count` haftada onun yazdığı vardiyalar. */
  const program = async (p: Kisi, count = 4, weekday = 2, [start, end] = ['09:00', '17:00']) => {
    const id = (await k.api(k.A).post('/fixed-shifts').send({ branchId: k.A.branchId, membershipId: p.membershipId, weekdays: [weekday], start, end }).expect(201)).body.items[0].id as string;
    const days: { day: string; shiftId: string }[] = [];
    for (let w = count; w >= 1; w--) {
      const weekStart = addDays(monday, -7 * w);
      const day = addDays(weekStart, weekday - 1);
      const shiftId = (await k.db.query(`INSERT INTO shifts (id, account_id, branch_id, membership_id, starts_at, ends_at, source, created_by_id, updated_at) SELECT gen_random_uuid(), $1, $2, $3, $4, $5, 'FIXED', user_id, now() FROM memberships WHERE id = $3 RETURNING id`, [k.A.accountId, k.A.branchId, p.membershipId, at(day, start), at(end > start ? day : addDays(day, 1), end)])).rows[0].id;
      await k.db.query(`INSERT INTO fixed_shift_weeks (id, account_id, fixed_shift_id, week_start, outcome, starts_at, ends_at, shift_id) VALUES (gen_random_uuid(), $1, $2, $3, 'CREATED', $4, $5, $6)`, [k.A.accountId, id, weekStart, at(day, start), at(end > start ? day : addDays(day, 1), end), shiftId]);
      days.push({ day, shiftId });
    }
    return { id, days };
  };
  const punch = (p: Kisi, day: string, from: string, to: string | null) =>
    k.db.query(`INSERT INTO attendance_records (id, account_id, branch_id, membership_id, clock_in_at, clock_out_at, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, now())`, [k.A.accountId, k.A.branchId, p.membershipId, at(day, from), to && at(day, to)]);

  beforeAll(async () => {
    k = await merkezKit('Program Gerçek');
    mudur = await k.davet('Şube Müdürü', 'Kadıköy Müdürü', [{ branchId: k.sube2 }]);
  }, 60_000);
  afterAll(() => k.kapat());

  it('hep başka saatte çalışana alıştığı saati önerir; düzeltince satır kalkar', async () => {
    const p = await kisi();
    const { id, days } = await program(p);
    for (const [i, d] of days.entries()) await punch(p, d.day, ['09:40', '09:50', '09:45', '09:43'][i], ['18:02', '17:58', '18:05', '18:00'][i]);
    const row = await of(p);
    expect(row).toMatchObject({ fixedShiftId: id, weekday: 2, start: '09:00', end: '17:00', kind: 'HOURS', weeks: 4, offWeeks: 4, suggest: { start: '09:45', end: '18:00', minutesDelta: 15 }, canManage: true });
    expect(row.facts[0]).toEqual({ day: days[3].day, kind: 'WORKED', from: '09:43', to: '18:00' });

    await k.api(k.A).patch(`/fixed-shifts/${id}`).send({ start: '09:45', end: '18:00', expectedStart: '08:00', expectedEnd: '17:00', applyToUpcoming: true }).expect(409).expect((r) => expect(r.body.code).toBe('FIXED_SHIFT_CHANGED'));
    await k.api(k.A).patch(`/fixed-shifts/${id}`).send({ start: '09:45', end: '18:00', expectedStart: '09:00', expectedEnd: '17:00', applyToUpcoming: true }).expect(200);
    expect(await of(p)).toBeUndefined();
  });

  it('gece yarısından önce başlayana önceki gün önerilir, vardiya doğru geceye yazılır; hafta değişecekse önerilmez', async () => {
    const night = async (weekday: number) => {
      const p = await kisi();
      const { id, days } = await program(p, 4, weekday, ['00:00', '08:00']);
      for (const d of days) await k.db.query(`INSERT INTO attendance_records (id, account_id, branch_id, membership_id, clock_in_at, clock_out_at, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, now())`, [k.A.accountId, k.A.branchId, p.membershipId, at(addDays(d.day, -1), '23:32'), at(d.day, '08:00')]);
      return { p, id };
    };
    const { p, id } = await night(6);
    const row = await of(p);
    expect(row).toMatchObject({ weekday: 6, start: '00:00', suggest: { weekday: 5, start: '23:30', end: '08:00', minutesDelta: 30 } });
    const body = { weekday: 5, start: '23:30', end: '08:00', expectedStart: '00:00', expectedEnd: '08:00', applyToUpcoming: true };
    // Bu arada başka güne alınan programın üstüne yazılmaz.
    await k.api(k.A).patch(`/fixed-shifts/${id}`).send({ ...body, expectedWeekday: 4 }).expect(409).expect((r) => expect(r.body.code).toBe('FIXED_SHIFT_CHANGED'));
    Object.assign(body, { expectedWeekday: 6 });
    await k.api(k.A).post(`/fixed-shifts/${id}/preview`).send(body).expect((r) => expect(r.status).toBeLessThan(300));
    await k.api(k.A).patch(`/fixed-shifts/${id}`).send(body).expect(200);
    const next = (await k.db.query(`SELECT starts_at FROM shifts WHERE membership_id = $1 AND starts_at > now() ORDER BY 1 DESC LIMIT 1`, [p.membershipId])).rows[0].starts_at as Date;
    expect(next).toEqual(at(addDays(monday, 7 + 4), '23:30'));
    expect(await of(p)).toBeUndefined();
    // Pazartesi 00.00 pazar gecesine kayar: hafta da değişir.
    expect(await of((await night(1)).p)).toBeUndefined();
  });

  it('ertesi güne geçen öneri, son günü o gün olan programda çıkmaz: son vardiya silinirdi', async () => {
    const p = await kisi();
    const { id, days } = await program(p, 4, 5, ['23:30', '07:30']);
    for (const d of days) await k.db.query(`INSERT INTO attendance_records (id, account_id, branch_id, membership_id, clock_in_at, clock_out_at, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, now())`, [k.A.accountId, k.A.branchId, p.membershipId, at(addDays(d.day, 1), '00:15'), at(addDays(d.day, 1), '08:15')]);
    expect(await of(p)).toMatchObject({ weekday: 5, suggest: { weekday: 6, start: '00:15', end: '08:15' } });
    const until = (day: string) => k.db.query('UPDATE fixed_shifts SET ends_on = $2 WHERE id = $1', [id, day]);
    await until(addDays(monday, 14 + 4));
    expect(await of(p)).toBeUndefined();
    await until(addDays(monday, 14 + 5));
    expect((await of(p)).suggest.weekday).toBe(6);
  });

  it('ilk gün ileri alınınca bilerek kaldırılan vardiya yazılamadı sayılmaz', async () => {
    const p = await kisi();
    const { id } = await program(p, 1, 7);
    const r = (await k.api(k.A).patch(`/fixed-shifts/${id}`).send({ startsOn: addDays(monday, 14), applyToUpcoming: true }).expect(200)).body;
    expect(r.removed).toBeGreaterThan(0);
    expect(r.lost).toEqual([]);
  });

  it('programa uyan kişi ve az hafta söylenmez', async () => {
    const p = await kisi();
    const { days } = await program(p);
    for (const d of days) await punch(p, d.day, '08:52', '17:06');
    expect(await of(p)).toBeUndefined();
    const q = await kisi();
    for (const d of (await program(q, 2)).days) await punch(q, d.day, '10:00', '18:00');
    expect(await of(q)).toBeUndefined();
  });

  it('gelinmeyen gün söylenir, izinli hafta sayılmaz; giriş çıkış yapmayan kişi suçlanmaz', async () => {
    const p = await kisi();
    const { id, days } = await program(p);
    await punch(p, addDays(days[0].day, -1), '09:00', '17:00');
    await punch(p, addDays(days[3].day, 1), '09:00', '17:00');
    expect(await of(p)).toMatchObject({ kind: 'ABSENT', weeks: 4, offWeeks: 4, suggest: null });
    await k.db.query(`INSERT INTO leave_requests (id, account_id, membership_id, type, start_date, end_date, status, created_at, updated_at) VALUES (gen_random_uuid(), $1, $2, 'ANNUAL', $3, $4, 'APPROVED', now(), now())`, [k.A.accountId, p.membershipId, days[1].day, days[2].day]);
    expect(await of(p)).toBeUndefined();
    await k.db.query(`DELETE FROM leave_requests WHERE membership_id = $1`, [p.membershipId]);
    await k.api(k.A).patch(`/fixed-shifts/${id}`).send({ paused: true, expectedStart: '09:00', applyToUpcoming: true }).expect(200);
    expect(await of(p)).toBeUndefined();

    const hic = await kisi();
    await program(hic);
    expect(await of(hic)).toBeUndefined();
  });

  it('yöneticinin her hafta elle değiştirdiği saat de kanıttır', async () => {
    const p = await kisi();
    const { days } = await program(p);
    for (const d of days) await k.db.query(`UPDATE shifts SET starts_at = $2, ends_at = $3 WHERE id = $1`, [d.shiftId, at(d.day, '12:00'), at(d.day, '20:00')]);
    expect(await of(p)).toMatchObject({ kind: 'HOURS', offWeeks: 4, suggest: { start: '12:00', end: '20:00', minutesDelta: 0 } });
  });

  it('bölünmüş günde arada çıkmayan kişi "gelmedi" sayılmaz', async () => {
    const p = await kisi();
    const { days } = await program(p);
    const { id } = (await k.api(k.A).post('/fixed-shifts').send({ branchId: k.A.branchId, membershipId: p.membershipId, weekdays: [2], start: '18:00', end: '22:00' }).expect(201)).body.items[0];
    for (const d of days) {
      const shiftId = (await k.db.query(`INSERT INTO shifts (id, account_id, branch_id, membership_id, starts_at, ends_at, source, created_by_id, updated_at) SELECT gen_random_uuid(), $1, $2, $3, $4, $5, 'FIXED', user_id, now() FROM memberships WHERE id = $3 RETURNING id`, [k.A.accountId, k.A.branchId, p.membershipId, at(d.day, '18:00'), at(d.day, '22:00')])).rows[0].id;
      await k.db.query(`INSERT INTO fixed_shift_weeks (id, account_id, fixed_shift_id, week_start, outcome, starts_at, ends_at, shift_id) VALUES (gen_random_uuid(), $1, $2, $3, 'CREATED', $4, $5, $6)`, [k.A.accountId, id, addDays(d.day, -1), at(d.day, '18:00'), at(d.day, '22:00'), shiftId]);
      await punch(p, d.day, '09:00', '22:00');
    }
    expect(await drift(k.A, { membershipId: p.membershipId })).toEqual([]);
  });

  it('kayıt tutulmayan şubedeki program, öteki şubedeki kayıtlara bakılarak suçlanmaz', async () => {
    const p = await kisi();
    const { days } = await program(p);
    const other = (day: string, from: string, to: string) => k.db.query(`INSERT INTO attendance_records (id, account_id, branch_id, membership_id, clock_in_at, clock_out_at, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, now())`, [k.A.accountId, k.sube2, p.membershipId, at(day, from), at(day, to)]);
    for (const d of days) await other(addDays(d.day, 1), '09:00', '17:00');
    await other(addDays(days[0].day, -1), '09:00', '17:00');
    expect(await of(p)).toBeUndefined();
  });

  it('başka güne taşınan vardiya saat önerisi doğurmaz', async () => {
    const p = await kisi();
    for (const d of (await program(p)).days) await k.db.query(`UPDATE shifts SET starts_at = starts_at + interval '1 day', ends_at = ends_at + interval '1 day' WHERE id = $1`, [d.shiftId]);
    expect(await of(p)).toBeUndefined();
  });

  it('kurala takılıp yazılamayacak vardiya onaydan önce ve sonra söylenir; deneme bir şey değiştirmez', async () => {
    const p = await kisi();
    const { id } = await program(p);
    const mine = async () => (await k.db.query(`SELECT starts_at FROM shifts WHERE membership_id = $1 AND starts_at > now() ORDER BY starts_at`, [p.membershipId])).rows.map((r) => r.starts_at.toISOString());
    const before = await mine();
    expect(before.length).toBeGreaterThan(0);
    await k.api(k.A).put('/planning/rules').send({ businessId: k.A.businessId, minRestHours: 0, restMode: 'WARN', maxConsecutiveDays: null, consecutiveMode: 'WARN', weeklyMode: 'BLOCK' }).expect(200);
    await k.api(k.A).put('/timesheet/settings').send({ businessId: k.A.businessId, dailyLimitMinutes: null, weeklyLimitMinutes: 480, weeklyRestDay: 7 }).expect(200);
    const body = { start: '09:00', end: '17:30', expectedStart: '09:00', expectedEnd: '17:00', applyToUpcoming: true };
    const seen = (await k.api(k.A).post(`/fixed-shifts/${id}/preview`).send(body).expect(200)).body;
    expect(seen).toMatchObject({ removed: before.length, created: { shifts: 0 }, lost: before.map((startsAt) => ({ startsAt, reasons: ['WEEKLY_HOURS'] })) });
    expect(await mine()).toEqual(before);
    expect((await k.api(k.A).get('/fixed-shifts').query({ membershipId: p.membershipId }).expect(200)).body.items[0]).toMatchObject({ end: '17:00' });
    await k.api(mudur).post(`/fixed-shifts/${id}/preview`).send(body).expect(404);
    expect((await k.api(k.A).patch(`/fixed-shifts/${id}`).send(body).expect(200)).body.lost).toEqual(seen.lost);
    expect(await mine()).toEqual([]);
  });

  it('başka şubenin müdürü ve personel göremez, komşu hesap boş görür', async () => {
    expect(await drift(mudur)).toEqual([]);
    expect((await drift(k.A, { branchId: k.A.branchId })).length).toBeGreaterThan(0);
    await k.api(await kisi()).get('/fixed-shifts/drift').expect(403);
    expect((await k.api(k.B, k.B).get('/fixed-shifts/drift').expect(200)).body.items).toEqual([]);
  });
});
