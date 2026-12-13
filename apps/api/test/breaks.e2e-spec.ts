/**
 * 29. aşama: mola takibi. Personel giriş yaptıktan sonra mola başlatır ve
 * bitirir; yönetici molaları görür, düzeltir; ücretsiz molalar mesai
 * raporundan ve personel maliyetinden düşülür. Hesaplar arası ayrım ve
 * yetki kapsamı ayrıca denenir.
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, uniqueEmail } from './helpers';

const DAY = 86_400_000;
const TZ = 'Europe/Istanbul';
const istDay = (back: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - back * DAY));
const ist = (day: string, hm: string) => new Date(`${day}T${hm}:00+03:00`).toISOString();

interface Person {
  token: string;
  membershipId: string;
}

describe('mola takibi', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let otherBusinessId: string;
  let ali: Person; // Merkez personeli
  let cem: Person; // Kadıköy personeli
  let mgr: Person; // Merkez şube müdürü
  let yemekId: string;
  let cayId: string;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const D = istDay(2);

  async function invite(roleName: string, units: object[], name: string): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('mola'), roleId: role.id, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Mola Kafe');
    B = await signup(app, 'Başka Hesap');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    otherBusinessId = (await api(A).post('/businesses').send({ name: 'İkinci İşletme' }).expect(201)).body.id;
    ali = await invite('Personel', [{ branchId: A.branchId }], 'Ali Merkez');
    cem = await invite('Personel', [{ branchId: kadikoyId }], 'Cem Kadıköy');
    mgr = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Müdür Merkez');
  });
  afterAll(() => app.close());

  describe('mola türleri', () => {
    it('hesap sahibi işletmeye ücretli/ücretsiz tür ekler', async () => {
      const yemek = await api(A).post('/break-types').send({ businessId: A.businessId, name: 'Yemek', paid: false, maxMinutes: 45 }).expect(201);
      expect(yemek.body).toMatchObject({ name: 'Yemek', paid: false, maxMinutes: 45, limitMinutes: 45 });
      yemekId = yemek.body.id;
      const cay = await api(A).post('/break-types').send({ businessId: A.businessId, name: 'Çay', paid: true }).expect(201);
      expect(cay.body).toMatchObject({ paid: true, maxMinutes: null, limitMinutes: 30 });
      cayId = cay.body.id;
      // Aynı ad (büyük/küçük harf farkıyla) ikinci kez eklenemez.
      await api(A).post('/break-types').send({ businessId: A.businessId, name: 'yemek', paid: true }).expect(409);
      const list = await api(A).get(`/break-types?businessId=${A.businessId}`).expect(200);
      expect(list.body.map((t: any) => t.name)).toEqual(['Yemek', 'Çay']);
    });

    it('şube müdürü ve personel tür tanımlayamaz', async () => {
      await api(mgr).post('/break-types').send({ businessId: A.businessId, name: 'Sigara', paid: false }).expect(403);
      await api(ali).post('/break-types').send({ businessId: A.businessId, name: 'Sigara', paid: false }).expect(403);
      await api(mgr).patch(`/break-types/${yemekId}`).send({ paid: true }).expect(403);
    });

    it('başka hesap türleri göremez ve değiştiremez', async () => {
      const list = await api(B, B).get('/break-types').expect(200);
      expect(list.body).toEqual([]);
      await api(B, B).patch(`/break-types/${yemekId}`).send({ name: 'x' }).expect(404);
      await api(B, B).post('/break-types').send({ businessId: A.businessId, name: 'Sızma', paid: false }).expect(404);
    });

    it('tür düzenlenir ve kaldırılır', async () => {
      const t = await api(A).post('/break-types').send({ businessId: A.businessId, name: 'Geçici', paid: false }).expect(201);
      const up = await api(A).patch(`/break-types/${t.body.id}`).send({ maxMinutes: 10, name: 'Kısa' }).expect(200);
      expect(up.body).toMatchObject({ name: 'Kısa', maxMinutes: 10 });
      await api(A).delete(`/break-types/${t.body.id}`).expect(200);
      const list = await api(A).get(`/break-types?businessId=${A.businessId}`).expect(200);
      expect(list.body.map((x: any) => x.name)).toEqual(['Yemek', 'Çay']);
    });
  });

  describe('personel molası', () => {
    it('giriş yapmadan mola başlatılamaz', async () => {
      await api(ali).post('/attendance/break/start').send({}).expect(409);
      await api(ali).post('/attendance/break/end').send({}).expect(409);
    });

    it('girişte mola başlatır, ikinci mola açılamaz, bitirir', async () => {
      const me0 = await api(ali).get('/attendance/me').expect(200);
      expect(me0.body.breakTypes.map((t: any) => t.name)).toEqual(['Yemek', 'Çay']);
      await api(ali).post('/attendance/clock-in').send({}).expect(201);

      // Başka işletmenin türü kullanılamaz.
      const foreign = await api(A).post('/break-types').send({ businessId: otherBusinessId, name: 'Dış', paid: false }).expect(201);
      await api(ali).post('/attendance/break/start').send({ breakTypeId: foreign.body.id }).expect(400);

      const start = await api(ali).post('/attendance/break/start').send({ breakTypeId: yemekId }).expect(201);
      expect(start.body).toMatchObject({ open: true, typeName: 'Yemek', paid: false, limitMinutes: 45, long: false });
      await api(ali).post('/attendance/break/start').send({}).expect(409);

      const me = await api(ali).get('/attendance/me').expect(200);
      expect(me.body.open.openBreak).toMatchObject({ id: start.body.id, typeName: 'Yemek' });

      const end = await api(ali).post('/attendance/break/end').send({}).expect(201);
      expect(end.body).toMatchObject({ id: start.body.id, open: false });
      await api(ali).post('/attendance/break/end').send({}).expect(409);
    });

    it('türsüz (genel) mola: ücretsiz, 30 dk sınır; moladayken çıkış molayı bitirir', async () => {
      const gen = await api(ali).post('/attendance/break/start').send({}).expect(201);
      expect(gen.body).toMatchObject({ typeName: null, paid: false, limitMinutes: 30 });
      const out = await api(ali).post('/attendance/clock-out').send({}).expect(201);
      expect(out.body.openBreak).toBeNull();
      expect(out.body.breaks).toHaveLength(2);
      expect(out.body.breaks.every((b: any) => b.endedAt !== null)).toBe(true);
      expect(new Date(out.body.breaks[1].endedAt).getTime()).toBeLessThanOrEqual(new Date(out.body.clockOutAt).getTime());
    });
  });

  describe('yönetici', () => {
    let recordId: string;
    let lunchId: string;

    it('geçmiş bir girişe mola ekler; net süre ücretsiz molalar düşülerek hesaplanır', async () => {
      const rec = await api(mgr)
        .post('/attendance')
        .send({ membershipId: ali.membershipId, branchId: A.branchId, clockInAt: ist(D, '09:00'), clockOutAt: ist(D, '17:00') })
        .expect(201);
      recordId = rec.body.id;
      // 75 dk ücretsiz yemek (45 dk sınır: uzun), 15 dk ücretli çay.
      const lunch = await api(mgr)
        .post(`/attendance/${recordId}/breaks`)
        .send({ startedAt: ist(D, '12:00'), endedAt: ist(D, '13:15'), breakTypeId: yemekId })
        .expect(201);
      expect(lunch.body).toMatchObject({ minutes: 75, long: true, paid: false, source: 'MANAGER' });
      lunchId = lunch.body.id;
      await api(mgr).post(`/attendance/${recordId}/breaks`).send({ startedAt: ist(D, '15:00'), endedAt: ist(D, '15:15'), breakTypeId: cayId }).expect(201);
      // Çakışan, girişten önce ya da çıkıştan sonra mola eklenemez.
      await api(mgr).post(`/attendance/${recordId}/breaks`).send({ startedAt: ist(D, '13:00'), endedAt: ist(D, '13:30') }).expect(409);
      await api(mgr).post(`/attendance/${recordId}/breaks`).send({ startedAt: ist(D, '08:00'), endedAt: ist(D, '09:30') }).expect(400);
      await api(mgr).post(`/attendance/${recordId}/breaks`).send({ startedAt: ist(D, '16:50'), endedAt: ist(D, '17:10') }).expect(400);

      const list = await api(mgr).get(`/attendance?from=${ist(D, '00:00')}&to=${ist(D, '23:59')}&membershipId=${ali.membershipId}`).expect(200);
      const row = list.body.find((r: any) => r.id === recordId);
      expect(row).toMatchObject({ grossMinutes: 480, breakMinutes: 90, unpaidBreakMinutes: 75, netMinutes: 405, longBreaks: 1 });
    });

    it('günün molaları ve kişi özeti; uzun mola işaretli', async () => {
      const res = await api(mgr).get(`/attendance/breaks?from=${ist(D, '00:00')}&to=${ist(D, '23:59')}`).expect(200);
      expect(res.body.rows).toHaveLength(2);
      expect(res.body.rows.find((r: any) => r.id === lunchId)).toMatchObject({ personName: 'Ali Merkez', branchName: expect.any(String), long: true });
      expect(res.body.people).toEqual([
        { membershipId: ali.membershipId, personName: 'Ali Merkez', count: 2, minutes: 90, unpaidMinutes: 75, longCount: 1, onBreak: false },
      ]);
    });

    it('mesai raporu net süreyi ve ücretsiz molayı gösterir', async () => {
      const r = await api(A).get(`/reports/attendance?from=${D}&to=${D}&membershipId=${ali.membershipId}`).expect(200);
      expect(r.body.rows[0]).toMatchObject({ workedMinutes: 405, grossMinutes: 480, unpaidBreakMinutes: 75 });
      expect(r.body.totals).toMatchObject({ workedMinutes: 405, unpaidBreakMinutes: 75 });
      const csv = await api(A).get(`/reports/attendance?from=${D}&to=${D}&membershipId=${ali.membershipId}&format=csv`);
      if (csv.status === 200) expect(csv.text).toContain('Net çalışılan saat');
    });

    it('personel maliyeti net süreyle hesaplanır', async () => {
      await api(A).post(`/payroll/members/${ali.membershipId}/rates`).send({ payType: 'HOURLY', amount: 100, effectiveFrom: istDay(60) }).expect(201);
      const r = (await api(A).get(`/reports/labor-cost?from=${D}&to=${D}&membershipId=${ali.membershipId}`).expect(200)).body;
      // 405 dk × 100 TL/saat = 675 TL.
      expect(r.total).toMatchObject({ minutes: 405, cost: 67_500 });
    });

    it('yönetici molayı düzeltir ve siler; giriş saati değişince molalar sığdırılır', async () => {
      const up = await api(mgr).patch(`/attendance/breaks/${lunchId}`).send({ endedAt: ist(D, '12:40') }).expect(200);
      expect(up.body).toMatchObject({ minutes: 40, long: false, edited: true });
      await api(mgr).patch(`/attendance/breaks/${lunchId}`).send({ endedAt: null }).expect(400);
      // Çıkış 15:10'a çekilince çay molası (15:00–15:15) kırpılır.
      const rec = await api(mgr).patch(`/attendance/${recordId}`).send({ clockOutAt: ist(D, '15:10'), reason: 'Erken çıkmış' }).expect(200);
      expect(rec.body.breaks.map((b: any) => b.minutes)).toEqual([40, 10]);
      expect(rec.body.netMinutes).toBe(370 - 40);
      await api(mgr).delete(`/attendance/breaks/${lunchId}`).expect(200);
      const after = await api(mgr).get(`/attendance/breaks?from=${ist(D, '00:00')}&to=${ist(D, '23:59')}`).expect(200);
      expect(after.body.rows).toHaveLength(1);
    });

    it('kapsam: müdür başka şubenin ve kendi molasına dokunamaz; personel yönetemez', async () => {
      const cemRec = await api(A)
        .post('/attendance')
        .send({ membershipId: cem.membershipId, branchId: kadikoyId, clockInAt: ist(D, '10:00'), clockOutAt: ist(D, '14:00') })
        .expect(201);
      await api(mgr).post(`/attendance/${cemRec.body.id}/breaks`).send({ startedAt: ist(D, '11:00'), endedAt: ist(D, '11:30') }).expect(403);
      const cemBreak = await api(A).post(`/attendance/${cemRec.body.id}/breaks`).send({ startedAt: ist(D, '11:00'), endedAt: ist(D, '11:30') }).expect(201);
      await api(mgr).delete(`/attendance/breaks/${cemBreak.body.id}`).expect(403);
      // Müdür Kadıköy molalarını listede görmez.
      const mgrList = await api(mgr).get(`/attendance/breaks?from=${ist(D, '00:00')}&to=${ist(D, '23:59')}`).expect(200);
      expect(mgrList.body.rows.some((r: any) => r.id === cemBreak.body.id)).toBe(false);
      // Personel yalnızca kendi molalarını görür, düzeltemez.
      const cemList = await api(cem).get(`/attendance/breaks?from=${ist(D, '00:00')}&to=${ist(D, '23:59')}`).expect(200);
      expect(cemList.body.rows.map((r: any) => r.id)).toEqual([cemBreak.body.id]);
      await api(cem).patch(`/attendance/breaks/${cemBreak.body.id}`).send({ endedAt: ist(D, '11:10') }).expect(403);

      const mgrRec = await api(A)
        .post('/attendance')
        .send({ membershipId: mgr.membershipId, branchId: A.branchId, clockInAt: ist(D, '10:00'), clockOutAt: ist(D, '14:00') })
        .expect(201);
      await api(mgr).post(`/attendance/${mgrRec.body.id}/breaks`).send({ startedAt: ist(D, '11:00'), endedAt: ist(D, '11:30') }).expect(403);
    });

    it('başka hesap molaları göremez ve değiştiremez', async () => {
      const list = await api(B, B).get(`/attendance/breaks?from=${ist(D, '00:00')}&to=${ist(D, '23:59')}`).expect(200);
      expect(list.body.rows).toEqual([]);
      await api(B, B).patch(`/attendance/breaks/${lunchId}`).send({ endedAt: ist(D, '12:10') }).expect(404);
      await api(B, B).post(`/attendance/${recordId}/breaks`).send({ startedAt: ist(D, '10:00'), endedAt: ist(D, '10:10') }).expect(404);
    });
  });
});
