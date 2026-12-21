/**
 * Genel bakış "Günün ekibi": vardiya durumları (geldi, geç, gelmedi, izinli,
 * çalışıyor, molada, henüz başlamadı), vardiyasız girişler, günün görevleri;
 * yetki kapsamı ve hesaplar arası ayrım.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { AccessService } from '../src/access/access.service';
import { TeamService } from '../src/overview/team.service';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const DAY = 86_400_000;
const HOUR = 3_600_000;
const TZ = 'Europe/Istanbul';
const istDay = (back: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - back * DAY));
const ist = (day: string, hm: string) => new Date(`${day}T${hm}:00+03:00`).toISOString();

interface Person {
  token: string;
  membershipId: string;
  name: string;
}

describe('genel bakış: günün ekibi', () => {
  let app: INestApplication;
  let owner: Client;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let mgr: Person;
  let ali: Person;
  let ayse: Person;
  let berk: Person;
  let deniz: Person;
  let cem: Person;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const D = istDay(1);

  async function invite(roleName: string, units: object[], name: string): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('ekip'), roleId: role.id, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId, name };
  }

  const shift = (p: Person, branchId: string, startsAt: string, endsAt: string) =>
    api(A).post('/shifts').send({ branchId, membershipId: p.membershipId, startsAt, endsAt, allowWarnings: true, allowUnavailable: true }).expect(201);
  const clock = (p: Person, branchId: string, clockInAt: string, clockOutAt?: string) =>
    api(A).post('/attendance').send({ membershipId: p.membershipId, branchId, clockInAt, ...(clockOutAt ? { clockOutAt } : {}) }).expect(201);

  beforeAll(async () => {
    app = await createTestApp();
    owner = new Client({ connectionString: testEnv().ownerUrl });
    await owner.connect();
    A = await signup(app, 'Ekip Kafe');
    B = await signup(app, 'Başka Ekip');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    mgr = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Müdür Merkez');
    ali = await invite('Personel', [{ branchId: A.branchId }], 'Ali Zamanında');
    ayse = await invite('Personel', [{ branchId: A.branchId }], 'Ayşe Geç');
    berk = await invite('Personel', [{ branchId: A.branchId }], 'Berk Gelmedi');
    deniz = await invite('Personel', [{ branchId: A.branchId }], 'Deniz İzinli');
    cem = await invite('Personel', [{ branchId: kadikoyId }], 'Cem Kadıköy');

    // Dün, Merkez: Ali zamanında geldi, Ayşe 20 dk geç, Berk gelmedi, Deniz izinli.
    await shift(ali, A.branchId, ist(D, '09:00'), ist(D, '17:00'));
    await shift(ayse, A.branchId, ist(D, '09:00'), ist(D, '17:00'));
    await shift(berk, A.branchId, ist(D, '12:00'), ist(D, '20:00'));
    await shift(deniz, A.branchId, ist(D, '10:00'), ist(D, '18:00'));
    await clock(ali, A.branchId, ist(D, '08:55'), ist(D, '17:02'));
    await clock(ayse, A.branchId, ist(D, '09:20'), ist(D, '17:00'));
    await owner.query(
      `INSERT INTO leave_requests (id, account_id, membership_id, type, start_date, end_date, status, updated_at)
       VALUES (gen_random_uuid(), $1, $2, 'ANNUAL', $3, $3, 'APPROVED', now())`,
      [A.accountId, deniz.membershipId, D],
    );
    // Dün, Kadıköy: Cem'in vardiyası yok ama giriş yaptı.
    await clock(cem, kadikoyId, ist(D, '11:00'), ist(D, '15:00'));

    // Dünün görevleri: Merkez'de 3 (1 bitti), Kadıköy'de 1.
    const t1 = await api(A).post('/tasks').send({ branchId: A.branchId, title: 'Vitrini sil', dueAt: ist(D, '10:00') }).expect(201);
    await api(A).post('/tasks').send({ branchId: A.branchId, title: 'Kasa sayımı', dueAt: ist(D, '22:00'), photoRequired: true }).expect(201);
    await api(A).post('/tasks').send({ branchId: A.branchId, title: 'Soğuk oda kontrol', dueAt: ist(D, '15:00'), assigneeId: ali.membershipId }).expect(201);
    await api(A).post('/tasks').send({ branchId: kadikoyId, title: 'Teras düzeni', dueAt: ist(D, '12:00') }).expect(201);
    await owner.query(`UPDATE tasks SET status = 'DONE', completed_at = now() WHERE id = $1`, [t1.body.id]);
  });
  afterAll(async () => {
    await owner.end();
    await app.close();
  });

  it('geçmiş günde her vardiyanın sonucu; vardiyasız giriş ayrı listelenir', async () => {
    const res = await api(A).get(`/overview/team?day=${D}`).expect(200);
    const b = res.body;
    expect(b.isToday).toBe(false);
    expect(b.statusKnown).toBe(true);
    const by = (name: string) => b.shifts.find((s: any) => s.personName === name);
    expect(by('Ali Zamanında')).toMatchObject({ state: 'DONE', lateMinutes: 0, branchName: 'Merkez', roleName: 'Personel' });
    expect(by('Ayşe Geç')).toMatchObject({ state: 'DONE', lateMinutes: 20 });
    expect(by('Berk Gelmedi').state).toBe('ABSENT');
    expect(by('Deniz İzinli').state).toBe('ON_LEAVE');
    // Başlangıca göre sıralı.
    expect(b.shifts.map((s: any) => s.personName)).toEqual(['Ali Zamanında', 'Ayşe Geç', 'Deniz İzinli', 'Berk Gelmedi']);
    expect(b.unplanned).toHaveLength(1);
    expect(b.unplanned[0]).toMatchObject({ personName: 'Cem Kadıköy', branchName: 'Kadıköy', lastClockOut: ist(D, '15:00') });
    expect(b.counts).toMatchObject({ planned: 4, late: 1, absent: 1, onLeave: 1, unplanned: 1, working: 0 });
  });

  it('günün görevleri: toplam, biten, fotoğraf bekleyen, şubelere göre ve sıradakiler', async () => {
    const res = await api(A).get(`/overview/team?day=${D}`).expect(200);
    const t = res.body.tasks;
    expect(t).toMatchObject({ total: 4, done: 1, open: 3, photoPending: 1 });
    expect(t.branches.find((x: any) => x.branchName === 'Merkez')).toMatchObject({ total: 3, done: 1 });
    expect(t.next.map((x: any) => x.title)).toEqual(['Teras düzeni', 'Soğuk oda kontrol', 'Kasa sayımı']);
    expect(t.next.find((x: any) => x.title === 'Soğuk oda kontrol').assigneeName).toBe('Ali Zamanında');
  });

  /**
   * `now` anında: Ali 30 dk önce başladı ve çalışıyor, Ayşe molada, Berk gelmedi, Deniz 5 dk sonra başlıyor.
   * Saat sabit verilir; sonuç testin günün hangi saatinde koştuğuna bağlı değildir.
   */
  async function at(now: number) {
    const iso = (minutes: number) => new Date(now + minutes * 60_000).toISOString();
    await shift(ali, A.branchId, iso(-30), iso(30));
    await shift(ayse, A.branchId, iso(-20), iso(40));
    await shift(berk, A.branchId, iso(-10), iso(50));
    await shift(deniz, A.branchId, iso(5), iso(15));
    const recs = [await clock(ali, A.branchId, iso(-31), iso(40)), await clock(ayse, A.branchId, iso(-20), iso(40))].map((r) => r.body.id);
    // Uç, sonraki günlerle çakışan açık giriş kabul etmez: çıkış yalnız sahne boyunca silinir.
    const leaveAt = (out: string | null) => owner.query('UPDATE attendance_records SET clock_out_at = $2 WHERE id = ANY($1::uuid[])', [recs, out]);
    await leaveAt(null);
    await owner.query(
      `INSERT INTO attendance_breaks (id, account_id, attendance_record_id, membership_id, started_at, limit_minutes, updated_at)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, 15, now())`,
      [A.accountId, recs[1], ayse.membershipId, iso(-5)],
    );
    const loaded = await app.get(AccessService).load(A.userId, A.accountId);
    if (!loaded.ok) throw new Error('Yetki yüklenemedi.');
    const team = async (day?: string) => {
      const res = await app.get(TeamService).team(loaded.access, { day }, new Date(now));
      return { ...res, states: Object.fromEntries((res.shifts ?? []).map((x) => [x.personName, x.state])) };
    };
    const close = async () => {
      await owner.query('UPDATE attendance_breaks SET ended_at = $2 WHERE attendance_record_id = $1', [recs[1], iso(10)]);
      await leaveAt(iso(40));
    };
    return { team, close };
  }

  it('bugün: henüz başlamadı, gelmedi, çalışıyor, molada', async () => {
    const day = istDay(3);
    const { team, close } = await at(new Date(ist(day, '14:00')).getTime());
    const b = await team();
    expect(b).toMatchObject({ isToday: true, day });
    expect(b.states).toEqual({ 'Ali Zamanında': 'WORKING', 'Ayşe Geç': 'ON_BREAK', 'Berk Gelmedi': 'NOT_ARRIVED', 'Deniz İzinli': 'UPCOMING' });
    expect(b.counts).toMatchObject({ planned: 4, working: 2, onBreak: 1, notArrived: 1 });
    await close();
    // Uç, gün verilmezse şubenin saat dilimindeki bugünü açar.
    const before = istDay(0);
    const res = await api(A).get('/overview/team').expect(200);
    expect(res.body.isToday).toBe(true);
    expect([before, istDay(0)]).toContain(res.body.day);
  });

  it('gün sınırı: gece yarısından önce başlayan vardiya başladığı günde kalır', async () => {
    const day = istDay(5);
    const { team, close } = await at(new Date(ist(day, '00:12')).getTime());
    const today = await team();
    expect(today).toMatchObject({ isToday: true, day });
    expect(today.states).toEqual({ 'Berk Gelmedi': 'NOT_ARRIVED', 'Deniz İzinli': 'UPCOMING' });
    expect(today.unplanned).toEqual([]);
    const previous = await team(istDay(6));
    expect(previous.isToday).toBe(false);
    expect(previous.states).toEqual({ 'Ali Zamanında': 'WORKING', 'Ayşe Geç': 'ON_BREAK' });
    await close();
  });

  it('şube müdürü yalnızca kendi şubesini görür; personel bu bölümü hiç almaz', async () => {
    const m = await api(mgr).get(`/overview/team?day=${D}`).expect(200);
    expect(m.body.shifts.every((s: any) => s.branchName === 'Merkez')).toBe(true);
    expect(m.body.unplanned).toEqual([]);
    expect(m.body.tasks.total).toBe(3);
    await api(mgr).get(`/overview/team?branchId=${kadikoyId}`).expect(200).expect((r) => {
      expect(r.body.shifts).toEqual([]);
      expect(r.body.tasks.total).toBe(0);
    });
    const p = await api(cem).get(`/overview/team?day=${D}`).expect(200);
    expect(p.body).toMatchObject({ shifts: null, unplanned: null, tasks: null, counts: null, statusKnown: false });
  });

  it('başka hesabın şubesi bulunamaz; tarih biçimi denetlenir', async () => {
    await api(B, B).get(`/overview/team?branchId=${A.branchId}`).expect(404);
    const other = await api(B, B).get(`/overview/team?day=${D}`).expect(200);
    expect(other.body.shifts).toEqual([]);
    expect(other.body.unplanned).toEqual([]);
    await api(A).get('/overview/team?day=13-12-2026').expect(400);
  });
});
