/** İzin talebinde "onaylarsam ne olur": boşalan vardiya, yerine geçebilecekler, eksik kalan saat ve onayla birlikte devir. */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';

import { addDays, isoWeekday, localParts } from '../src/workforce/availability';
import { as, createTestApp, signup, SignedUp, uniqueEmail } from './helpers';

const ist = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+03:00`).toISOString();
const monday = (() => {
  const day = addDays(localParts(new Date(), 'Europe/Istanbul').day, 14);
  return addDays(day, (8 - isoWeekday(day)) % 7);
})();

interface Person {
  token: string;
  membershipId: string;
}

describe('izin onayının etkisi', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let mgr: Person;
  let hr: Person;
  let kmgr: Person;
  let ali: Person;
  let can: Person;
  let ece: Person;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  async function invite(roleName: string, branchId: string, name: string): Promise<Person> {
    const role = (await api(A).get('/roles').expect(200)).body.find((r: any) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('etki'), roleId: role.id, units: [{ branchId }] }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }
  const shift = async (who: Person, day: string, from: string, to: string) =>
    (await api(mgr).post('/shifts').send({ branchId: A.branchId, membershipId: who.membershipId, startsAt: ist(day, from), endsAt: ist(day, to) }).expect(201)).body;
  const ask = async (who: Person, day: string, end = day) => (await api(who).post('/leaves').send({ type: 'ANNUAL', startDate: day, endDate: end }).expect(201)).body.id as string;
  type Cover = { shiftId: string; membershipId: string }[];
  const impact = (id: string, p: { token: string } = mgr, cover: Cover = []) => api(p).get(`/leaves/${id}/impact${cover.length ? `?cover=${cover.map((c) => `${c.shiftId}:${c.membershipId}`).join(',')}` : ''}`);
  const decide = (id: string, body: object, p: { token: string } = mgr) => api(p).post(`/leaves/${id}/decide`).send(body);
  const owner = async (shiftId: string, day: string) =>
    (await api(mgr).get(`/shifts?branchId=${A.branchId}&from=${ist(day, '00:00')}&to=${ist(day, '23:59')}`).expect(200)).body.find((s: any) => s.id === shiftId)?.membershipId;
  const status = async (id: string) => (await api(mgr).get('/leaves').expect(200)).body.find((l: any) => l.id === id).status;

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Etki Kafe');
    B = await signup(app, 'Başka Etki Kafe');
    const kadikoy = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    await api(A).post('/roles').send({ name: 'İzin onaycısı', permissions: [{ permission: 'LEAVE_APPROVE', scope: 'BRANCH' }] }).expect(201);
    mgr = await invite('Şube Müdürü', A.branchId, 'Müdür Merkez');
    kmgr = await invite('Şube Müdürü', kadikoy, 'Müdür Kadıköy');
    hr = await invite('İzin onaycısı', A.branchId, 'Onaycı Merkez');
    ali = await invite('Personel', A.branchId, 'Ali Merkez');
    can = await invite('Personel', A.branchId, 'Can Merkez');
    ece = await invite('Personel', A.branchId, 'Ece Merkez');
    await api(mgr).post('/planning/staffing-rules').send({ branchId: A.branchId, startMinute: 720, endMinute: 900, minPeople: 2 }).expect(201);
  });
  afterAll(() => app.close());

  it('boşalan vardiyayı, eksik kalan saati ve yerine geçebilecekleri söyler; izin isteyen sona düşer', async () => {
    const s = await shift(ali, monday, '10:00', '18:00');
    await shift(ece, monday, '11:00', '19:00');
    const id = await ask(ali, monday);
    await ask(can, monday);
    const { body } = await impact(id).expect(200);
    expect(body.shiftCount).toBe(1);
    expect(body.shifts[0]).toMatchObject({ id: s.id, day: monday, start: '10:00', end: '18:00', branchName: 'Merkez', canCover: true });
    const names = body.shifts[0].candidates.map((c: any) => c.personName);
    expect(names).not.toContain('Ali Merkez');
    expect(names).not.toContain('Ece Merkez');
    expect(names[names.length - 1]).toBe('Can Merkez');
    expect(body.shifts[0].candidates.find((c: any) => c.personName === 'Can Merkez')).toMatchObject({ leavePending: true, warnings: [] });
    expect(body.gaps).toEqual([{ day: monday, start: '12:00', end: '15:00', required: 2, before: 2, after: 1, branchId: A.branchId, branchName: 'Merkez' }]);
    // Plan yetkisi olmayan onaycıya kişi önerilmez, boşalan vardiya ve eksik yine görünür.
    const limited = (await impact(id, hr).expect(200)).body;
    expect(limited.shifts[0]).toMatchObject({ canCover: false, candidates: [] });
    expect(limited.gaps).toHaveLength(1);
    // Başka şube, başka hesap ve yetkisiz personel göremez.
    await impact(id, kmgr).expect(404);
    await api(B, B).get(`/leaves/${id}/impact`).expect(404);
    await impact(id, can).expect(403);
  });

  it('onayla birlikte vardiya devredilir: tek işlem, geride çakışma bildirimi kalmaz', async () => {
    const day = addDays(monday, 1);
    const s = await shift(ali, day, '10:00', '18:00');
    const id = await ask(ali, day);
    const res = await decide(id, { decision: 'APPROVED', cover: [{ shiftId: s.id, membershipId: can.membershipId }] }).expect(201);
    expect(res.body).toMatchObject({ status: 'APPROVED', keptShifts: [] });
    expect(await owner(s.id, day)).toBe(can.membershipId);
    const kinds = async (p: Person) => (await api(p).get('/notifications?limit=50').expect(200)).body.items.map((n: any) => n.kind);
    expect(await kinds(mgr)).not.toContain('LEAVE_SHIFT_CONFLICT');
    expect(await kinds(can)).toContain('SHIFT_ASSIGNED');
    await impact(id).expect(409);
  });

  it('devir yapılamıyorsa izin de onaylanmaz', async () => {
    const day = addDays(monday, 2);
    const s = await shift(ali, day, '10:00', '18:00');
    const other = await shift(ece, day, '12:00', '20:00');
    const id = await ask(ali, day);
    // Dolu kişi, izne düşmeyen vardiya, plan yetkisi olmayan onaycı, retle devir, aynı vardiya iki kez.
    expect((await decide(id, { decision: 'APPROVED', cover: [{ shiftId: s.id, membershipId: ece.membershipId }] }).expect(409)).body.code).toBe('SHIFT_CONFLICT');
    expect((await decide(id, { decision: 'APPROVED', cover: [{ shiftId: other.id, membershipId: can.membershipId }] }).expect(409)).body.code).toBe('SHIFT_CHANGED');
    await decide(id, { decision: 'APPROVED', cover: [{ shiftId: s.id, membershipId: can.membershipId }] }, hr).expect(403);
    await decide(id, { decision: 'REJECTED', cover: [{ shiftId: s.id, membershipId: can.membershipId }] }).expect(400);
    await decide(id, { decision: 'APPROVED', cover: [1, 2].map(() => ({ shiftId: s.id, membershipId: can.membershipId })) }).expect(400);
    await decide(id, { decision: 'APPROVED', cover: [{ shiftId: s.id, membershipId: '3f0a6a52-4c1e-4f0b-9d5e-7a1c2b3d4e5f' }] }).expect(404);
    expect(await status(id)).toBe('PENDING');
    expect(await owner(s.id, day)).toBe(ali.membershipId);
    // Eski istemci: devirsiz onay bugünkü gibi çalışır.
    expect((await decide(id, { decision: 'APPROVED' }).expect(201)).body.keptShifts).toHaveLength(1);
  });

  it('uyarısı olan kişi görülüp onaylanmadan yazılmaz', async () => {
    const day = addDays(monday, 3);
    // Bir önceki gece 23:30'da çıkan Can için 08:00 vardiyası 11 saatlik dinlenmeyi bozar.
    await shift(can, addDays(day, 0), '18:00', '23:30');
    const next = addDays(day, 1);
    const s = await shift(ali, next, '08:00', '14:00');
    const id = await ask(ali, next);
    const c = (await impact(id).expect(200)).body.shifts[0].candidates.find((x: any) => x.membershipId === can.membershipId);
    expect(c.warnings.map((w: any) => w.kind)).toEqual(['REST']);
    const cover = { shiftId: s.id, membershipId: can.membershipId };
    const asked = (await decide(id, { decision: 'APPROVED', cover: [cover] }).expect(409)).body;
    expect(asked).toMatchObject({ code: 'SHIFT_WARNING', issues: [{ kind: 'REST' }] });
    expect(await status(id)).toBe('PENDING');
    // Pencerenin gördüğü uyarı ile kaydederken bulunan aynıysa yeniden sorulmaz.
    expect((await impact(id, mgr, [cover]).expect(200)).body.warningKey).toBe(asked.warningKey);
    await decide(id, { decision: 'APPROVED', cover: [cover], warningKey: asked.warningKey }).expect(201);
    expect(await owner(s.id, next)).toBe(can.membershipId);
  });

  it('aynı kişi birden çok vardiyaya seçilince haftanın son toplamı söylenir ve o toplam onaylanır', async () => {
    const mon = addDays(monday, 7);
    const days = [0, 1, 2, 3, 4].map((n) => addDays(mon, n));
    await shift(can, addDays(mon, 5), '08:00', '18:00');
    await shift(can, addDays(mon, 6), '08:00', '18:00');
    const cover: Cover = [];
    for (const d of days) cover.push({ shiftId: (await shift(ali, d, '10:00', '19:00')).id, membershipId: can.membershipId });
    const id = await ask(ali, days[0], days[4]);
    const weekly = (body: any) => body.shifts.map((s: any) => s.candidates.find((c: any) => c.membershipId === can.membershipId).warnings.find((w: any) => w.kind === 'WEEKLY_HOURS')?.plannedMinutes);
    expect(weekly((await impact(id).expect(200)).body)).toEqual(days.map(() => undefined));
    // Tek seçim sınırı aşmaz: onay sorulmadan geçerdi; beşi birlikte 65 saat.
    const all = (await impact(id, mgr, cover).expect(200)).body;
    expect(weekly(all)).toEqual(days.map(() => 65 * 60));
    expect(all.gaps).toEqual([]);
    const res = (await decide(id, { decision: 'APPROVED', cover, warningKey: 'eski' }).expect(409)).body;
    expect(res.code).toBe('SHIFT_WARNING');
    expect(res.issues.filter((i: any) => i.kind === 'WEEKLY_HOURS').map((i: any) => i.plannedMinutes)).toEqual(days.map(() => 65 * 60));
    expect(res.warningKey).toBe(all.warningKey);
    expect(await status(id)).toBe('PENDING');
    await decide(id, { decision: 'APPROVED', cover, warningKey: all.warningKey }).expect(201);
  });

  it('gece vardiyası boşalınca ertesi günün eksiği; saatlik izinde yalnız o saat eksilir ve vardiya devredilmez', async () => {
    const day = addDays(monday, 15);
    const next = addDays(day, 1);
    await api(mgr).post('/planning/staffing-rules').send({ branchId: A.branchId, startMinute: 120, endMinute: 360, minPeople: 1 }).expect(201);
    const s = (await api(mgr).post('/shifts').send({ branchId: A.branchId, membershipId: ali.membershipId, startsAt: ist(day, '22:00'), endsAt: ist(next, '06:00') }).expect(201)).body;
    const id = await ask(ali, day);
    expect((await impact(id).expect(200)).body.gaps).toMatchObject([{ day: next, start: '02:00', end: '06:00', required: 1, before: 1, after: 0 }]);
    expect((await impact(id, mgr, [{ shiftId: s.id, membershipId: can.membershipId }]).expect(200)).body.gaps).toEqual([]);

    const later = addDays(monday, 18);
    const long = await shift(ali, later, '10:00', '18:00');
    await shift(ece, later, '10:00', '18:00');
    const hourly = (await api(ali).post('/leaves').send({ type: 'ANNUAL', startDate: later, endDate: later, startTime: '13:00', endTime: '14:00' }).expect(201)).body.id;
    const seen = (await impact(hourly).expect(200)).body;
    expect(seen.shifts).toMatchObject([{ id: long.id, partial: true, canCover: false, candidates: [] }]);
    expect(seen.gaps).toMatchObject([{ day: later, start: '13:00', end: '14:00', before: 2, after: 1 }]);
    expect((await decide(hourly, { decision: 'APPROVED', cover: [{ shiftId: long.id, membershipId: can.membershipId }] }).expect(409)).body.code).toBe('SHIFT_CHANGED');
  });

  it('şu an saatlik izinde olan kişinin giriş ekranı izin bitişini söyler', async () => {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date());
    const me = async (p: Person) => (await api(p).get('/attendance/me').expect(200)).body.hourlyLeaveUntil;
    const { id } = (await api(ece).post('/leaves').send({ type: 'EXCUSE', startDate: today, endDate: today, startTime: '00:00', endTime: '23:59' }).expect(201)).body;
    expect(await me(ece)).toBeNull();
    await decide(id, { decision: 'APPROVED' }).expect(201);
    expect(new Date(await me(ece)).toISOString()).toBe(new Date(`${today}T23:59:00+03:00`).toISOString());
    expect(await me(can)).toBeNull();
  });
});
