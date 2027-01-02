/**
 * Personel kartı (`/members/:id/profile`) ve kişi listesi özeti
 * (`/members/overview`): ay özeti, dakiklik, izinler, ücret, satış, görevler
 * ve yetki sınırları.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { addMonths } from '../src/members/member-profile.service';
import { localParts } from '../src/workforce/availability';
import { addTillPerson, as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const TZ = 'Europe/Istanbul';
const at = (day: string, hm: string) => new Date(`${day}T${hm}:00+03:00`).toISOString();

interface Person {
  token: string;
  membershipId: string;
}

describe('personel kartı', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let ayse: Person;
  let burak: Person;
  let mgr: Person;
  let month: string;
  const d = (n: number) => `${month}-${String(n).padStart(2, '0')}`;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);

  async function invite(roleName: string, name: string, branchId: string): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('kart'), roleId: role.id, units: [{ branchId }] }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }

  const shift = (p: Person, branchId: string, day: string, from: string, to: string) =>
    api(A).post('/shifts').send({ branchId, membershipId: p.membershipId, startsAt: at(day, from), endsAt: at(day, to), allowWarnings: true }).expect(201);
  const record = (p: Person, branchId: string, inAt: string, outAt?: string) =>
    api(A).post('/attendance').send({ membershipId: p.membershipId, branchId, clockInAt: inAt, ...(outAt ? { clockOutAt: outAt } : {}) }).expect(201);
  const profile = (viewer: { token: string }, who: Person, q: Record<string, string> = { month }, account = A) =>
    api(viewer, account).get(`/members/${who.membershipId}/profile`).query(q);

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Kart Kafe');
    B = await signup(app, 'Başka Kafe');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    ayse = await invite('Personel', 'Ayşe Yılmaz', A.branchId);
    burak = await invite('Personel', 'Burak Kaya', kadikoyId);
    mgr = await invite('Şube Müdürü', 'Müdür Ali', A.branchId);
    // Önceki ay: hesap açılmadan önceki günler de kayıt alabilir. Geçen ay değil:
    // ayın ilk saatinde Ayşe'nin bir saat önceki girişi geçen aya düşer.
    month = addMonths(localParts(new Date(), TZ).day.slice(0, 7), -2);

    // 10: 20 dk geç; 11: gelmedi; 12: zamanında; 13: izinli; 14: vardiyasız 4 saat.
    await shift(ayse, A.branchId, d(10), '09:00', '17:00');
    await record(ayse, A.branchId, at(d(10), '09:20'), at(d(10), '17:00'));
    await shift(ayse, A.branchId, d(11), '09:00', '17:00');
    await shift(ayse, A.branchId, d(12), '09:00', '17:00');
    await record(ayse, A.branchId, at(d(12), '08:58'), at(d(12), '17:00'));
    await shift(ayse, A.branchId, d(13), '09:00', '17:00');
    await db.query(
      `INSERT INTO leave_requests (id, account_id, membership_id, type, start_date, end_date, status, updated_at)
       VALUES (gen_random_uuid(), $1, $2, 'ANNUAL', $3, $3, 'APPROVED', now())`,
      [A.accountId, ayse.membershipId, d(13)],
    );
    await record(ayse, A.branchId, at(d(14), '10:00'), at(d(14), '14:00'));
    // Ayşe şu an işte; bir de bekleyen izin talebi var.
    await record(ayse, A.branchId, new Date(Date.now() - 60 * 60_000).toISOString());
    await db.query(
      `INSERT INTO leave_requests (id, account_id, membership_id, type, start_date, end_date, status, updated_at)
       VALUES (gen_random_uuid(), $1, $2, 'EXCUSE', CURRENT_DATE + 20, CURRENT_DATE + 21, 'PENDING', now())`,
      [A.accountId, ayse.membershipId],
    );

    await api(A).post(`/payroll/members/${ayse.membershipId}/rates`).send({ payType: 'HOURLY', amount: 100, effectiveFrom: '2020-01-01' }).expect(201);
    await api(A).post('/tasks').send({ branchId: A.branchId, title: 'Vitrin', assigneeId: ayse.membershipId, dueAt: new Date(Date.now() - 60 * 60_000).toISOString() }).expect(201);
    await api(A).post('/tasks').send({ branchId: A.branchId, title: 'Sayım', assigneeId: ayse.membershipId }).expect(201);

    // Satışlar: Ayşe iki fiş (biri iade), ekipten Burak bir fiş.
    const src = await api(A).post('/sales-sources').send({ businessId: A.businessId, name: 'Kasa', kind: 'API' }).expect(201);
    const key = (await api(A).post(`/sales-sources/${src.body.id}/keys`).send({ branchId: A.branchId, name: 'Kasa' }).expect(201)).body.key as string;
    await request(app.getHttpServer())
      .post('/integrations/sales')
      .set('Authorization', `Bearer ${key}`)
      .send({
        sales: [
          { externalId: 'K1', receiptNo: '1', soldAt: at(d(10), '12:00'), total: 300, staff: { id: 'G1', name: 'Ayşe' }, items: [{ name: 'Latte', quantity: 2, unitPrice: 100 }, { name: 'Tost', quantity: 1, unitPrice: 100 }] },
          { externalId: 'K2', receiptNo: '2', soldAt: at(d(12), '13:00'), total: 100, staff: { id: 'G1', name: 'Ayşe' }, items: [{ name: 'Tost', quantity: 1, unitPrice: 100 }] },
          { externalId: 'K3', receiptNo: '3', soldAt: at(d(12), '14:00'), total: -100, type: 'RETURN', staff: { id: 'G1', name: 'Ayşe' }, items: [{ name: 'Tost', quantity: 1, unitPrice: 100 }] },
          { externalId: 'K4', receiptNo: '4', soldAt: at(d(12), '15:00'), total: 500, staff: { id: 'G2', name: 'Müdür' }, items: [{ name: 'Pasta', quantity: 1, unitPrice: 500 }] },
        ],
      })
      .expect(200);
    await db.query(`UPDATE sales SET staff_membership_id = $1 WHERE account_id = $2 AND staff_name = 'Ayşe'`, [ayse.membershipId, A.accountId]);
    await db.query(`UPDATE sales SET staff_membership_id = $1 WHERE account_id = $2 AND staff_name = 'Müdür'`, [mgr.membershipId, A.accountId]);
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('ay özeti: çalışılan/planlı saat, vardiya sonuçları ve dakiklik', async () => {
    const p = (await profile(A, ayse).expect(200)).body;
    expect(p.month).toBe(month);
    expect(p.person).toMatchObject({ fullName: 'Ayşe Yılmaz', status: 'ACTIVE', self: false });
    expect(p.person.units[0].label).toContain('Kart Kafe');
    expect(p.attendance).toMatchObject({
      workedMinutes: 460 + 482 + 240,
      plannedMinutes: 4 * 480,
      workedDays: 3,
      punctualityPct: 33.3,
      averageLateMinutes: 20,
      shifts: { total: 4, onTime: 1, late: 1, absent: 1, onLeave: 1, lateMinutes: 20 },
    });
    const day = Object.fromEntries(p.attendance.days.map((x: any) => [x.date, x]));
    expect(day[d(10)]).toMatchObject({ status: 'LATE', lateMinutes: 20, workedMinutes: 460, plannedMinutes: 480 });
    expect(day[d(11)]).toMatchObject({ status: 'ABSENT', workedMinutes: 0 });
    expect(day[d(12)]).toMatchObject({ status: 'ON_TIME' });
    expect(day[d(13)]).toMatchObject({ status: 'LEAVE', leaveType: 'ANNUAL' });
    expect(day[d(14)]).toMatchObject({ status: 'EXTRA', workedMinutes: 240, plannedMinutes: 0 });
    expect(day[d(15)]).toMatchObject({ status: 'NONE' });
    expect(p.attendance.trend).toHaveLength(6);
    expect(p.attendance.trend[5]).toMatchObject({ month, workedMinutes: 1182, plannedMinutes: 1920 });
  });

  it('şu anki durum, son kayıtlar, izinler ve görevler', async () => {
    const p = (await profile(A, ayse, {}).expect(200)).body;
    expect(p.month).toBe(addMonths(month, 2));
    expect(p.now).toMatchObject({ state: 'WORKING', branchName: expect.any(String) });
    expect(p.recent[0].clockOutAt).toBeNull();
    expect(p.recent.length).toBe(4);
    expect(p.leaves.pending).toHaveLength(1);
    expect(p.leaves.pending[0]).toMatchObject({ type: 'EXCUSE', days: 2 });
    expect(p.tasks).toMatchObject({ open: 2, overdue: 1, doneThisMonth: 0 });
  });

  it('yıl içinde kullanılan izin günleri', async () => {
    const p = (await profile(A, ayse).expect(200)).body;
    expect(p.leaves.year).toBe(Number(month.slice(0, 4)));
    expect(p.leaves.usedByType).toEqual([{ type: 'ANNUAL', days: 1 }]);
  });

  it('ücret: geçerli ücret, gerçekleşen ve planlanan maliyet', async () => {
    const p = (await profile(A, ayse).expect(200)).body;
    expect(p.pay).toMatchObject({ current: { payType: 'HOURLY', amount: 10000 }, missingRate: false });
    // 1182 dk × 100 TL/sa; planlı 32 sa.
    expect(p.pay.monthCost).toBe(197000);
    expect(p.pay.plannedCost).toBe(320000);
  });

  it('satış: net, fiş, ekip içinde sıra ve en çok satılanlar', async () => {
    const p = (await profile(A, ayse).expect(200)).body;
    expect(p.sales).toMatchObject({ net: 30000, receipts: 2, averageReceipt: 15000, rank: 2, teamSize: 2 });
    expect(p.sales.teamAverageNet).toBe(40000);
    expect(p.sales.topProducts[0]).toMatchObject({ name: 'Latte', quantity: 2, revenue: 20000 });
    expect(p.sales.topProducts.find((t: any) => t.name === 'Tost')).toMatchObject({ quantity: 1, revenue: 10000 });
    const dayNet = Object.fromEntries(p.sales.days.map((x: any) => [x.date, x.net]));
    expect(dayNet[d(10)]).toBe(30000);
    expect(dayNet[d(12)]).toBe(0);
  });

  it('şube müdürü: kendi şubesindekini görür, ücreti görmez; başka şubedekini göremez', async () => {
    const p = (await profile(mgr, ayse).expect(200)).body;
    expect(p.visible).toMatchObject({ attendance: true, pay: false, sales: true, leaves: true });
    expect(p.pay).toBeNull();
    expect(p.attendance.shifts.late).toBe(1);
    await profile(mgr, burak).expect(404);
  });

  it('personel kartlara bakamaz; başka hesap göremez; ay biçimi denetlenir', async () => {
    await profile(ayse, ayse).expect(403);
    await profile(B, ayse, { month }, B).expect(404);
    await profile(A, ayse, { month: '2026-13' }).expect(400);
    await api(A).get('/members/00000000-0000-4000-8000-000000000000/profile').expect(404);
  });

  it('e-postasız kasa personelinin kartı ve kişi listesi: e-posta boş metin, giriş biçimi TILL', async () => {
    const till = await addTillPerson(A, 'Kasım Kasa');
    const p = (await profile(A, { token: '', membershipId: till.membershipId }).expect(200)).body.person;
    expect(p).toMatchObject({ fullName: 'Kasım Kasa', email: '', phone: null, loginType: 'TILL' });
    expect((await profile(A, ayse).expect(200)).body.person.loginType).toBe('PANEL');

    const members = (await api(A).get('/members').expect(200)).body as any[];
    const row = members.find((m) => m.id === till.membershipId);
    expect(row).toMatchObject({ loginType: 'TILL', user: { fullName: 'Kasım Kasa', email: '', phone: null } });
    expect(row.user).not.toHaveProperty('tillAccountId');
    const panel = members.find((m) => m.id === ayse.membershipId);
    expect(panel.loginType).toBe('PANEL');
    expect(panel.user.email).toContain('@');

    // Genel arama da boş e-postayla çalışır.
    const hits = (await api(A).get('/search').query({ q: 'Kasım' }).expect(200)).body;
    expect(JSON.stringify(hits.groups)).toContain(till.membershipId);
  });

  it('kişi listesi özeti: şu anki durum ve ayın toplamları', async () => {
    const o = (await api(A).get('/members/overview').query({ month }).expect(200)).body;
    expect(o.month).toBe(month);
    const a = o.people.find((x: any) => x.membershipId === ayse.membershipId);
    expect(a).toMatchObject({ workedMinutes: 1182, plannedMinutes: 1920, late: 1, absent: 1, now: { state: 'WORKING' } });
    const b = o.people.find((x: any) => x.membershipId === burak.membershipId);
    expect(b).toMatchObject({ workedMinutes: 0, now: { state: 'OFF' } });

    const m = (await api(mgr).get('/members/overview').query({ month }).expect(200)).body;
    const ids = m.people.map((x: any) => x.membershipId);
    expect(ids).toContain(ayse.membershipId);
    expect(ids).not.toContain(burak.membershipId);
  });

  it('saatlik izinli kişi kartta da listede de yalnız izin saatinde izinli görünür', async () => {
    const [day, hm] = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul', dateStyle: 'short', timeStyle: 'short' }).format(new Date()).split(' ');
    const minute = Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3));
    const states = async () => {
      const o = (await api(A).get('/members/overview').query({ month }).expect(200)).body;
      return [(await profile(A, burak).expect(200)).body.now.state, o.people.find((x: any) => x.membershipId === burak.membershipId).now.state];
    };
    const setLeave = async (from: number, to: number) => {
      await db.query('DELETE FROM leave_requests WHERE membership_id = $1', [burak.membershipId]);
      await db.query(
        `INSERT INTO leave_requests (id, account_id, membership_id, type, start_date, end_date, start_minute, end_minute, status, updated_at)
         VALUES (gen_random_uuid(), $1, $2, 'EXCUSE', $3, $3, $4, $5, 'APPROVED', now())`,
        [A.accountId, burak.membershipId, day, from, to],
      );
    };
    await setLeave(...((minute < 720 ? [1320, 1380] : [60, 120]) as [number, number]));
    expect(await states()).toEqual(['OFF', 'OFF']);
    await setLeave(0, 1440);
    expect(await states()).toEqual(['ON_LEAVE', 'ON_LEAVE']);
  });
});
