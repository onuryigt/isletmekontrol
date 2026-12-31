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
  const impact = (id: string, p: { token: string } = mgr) => api(p).get(`/leaves/${id}/impact`);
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
    expect((await decide(id, { decision: 'APPROVED', cover: [{ shiftId: s.id, membershipId: ece.membershipId, allowWarnings: true }] }).expect(409)).body.code).toBe('SHIFT_CONFLICT');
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
    expect((await decide(id, { decision: 'APPROVED', cover: [cover] }).expect(409)).body.code).toBe('SHIFT_WARNING');
    expect(await status(id)).toBe('PENDING');
    await decide(id, { decision: 'APPROVED', cover: [{ ...cover, allowWarnings: true }] }).expect(201);
    expect(await owner(s.id, next)).toBe(can.membershipId);
  });
});
