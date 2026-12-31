/**
 * Kadro ihtiyacı önerisi: son 8 haftanın saatlik cirosu ve planı → en az kişi
 * önerisi; seçilenler birlikte kural olur, aynısı ikinci kez yazılmaz.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { addDays, localParts } from '../src/workforce/availability';
import { mondayOf } from '../src/workforce/shift-template';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const TZ = 'Europe/Istanbul';
const at = (day: string, h: number, m = 0) => new Date(`${day}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00+03:00`).toISOString();

describe('kadro ihtiyacı önerisi', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let mgr: { token: string; membershipId: string };
  let fridays: string[];

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const suggest = (p: { token: string }, account = A) => api(p, account).get('/planning/staffing-rules/suggestions').query({ branchId: A.branchId });

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Öneri Kafe');
    B = await signup(app, 'Başka Öneri Kafe');
    const role = (await api(A).get('/roles').expect(200)).body.find((r: any) => r.name === 'Şube Müdürü');
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('kadro'), roleId: role.id, units: [{ branchId: A.branchId }] }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: 'Müdür', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    mgr = { token: acc.body.accessToken, membershipId: acc.body.membershipId };

    const monday = mondayOf(localParts(new Date(), TZ).day);
    fridays = [1, 2, 3, 4].map((w) => addDays(monday, 4 - 7 * w));
    const src = await api(A).post('/sales-sources').send({ businessId: A.businessId, name: 'Kasa', kind: 'API' }).expect(201);
    const key = (await api(A).post(`/sales-sources/${src.body.id}/keys`).send({ branchId: A.branchId, name: 'Kasa' }).expect(201)).body.key as string;
    // Cuma 10–22 açık: 12–14 saatte 300, öteki saatlerde 100.
    const sales = fridays.flatMap((day) =>
      Array.from({ length: 12 }, (_, i) => {
        const h = 10 + i;
        const total = h >= 12 && h < 14 ? 300 : 100;
        return { externalId: `${day}-${h}`, receiptNo: `${day}-${h}`, soldAt: at(day, h, 20), total, items: [{ name: 'Latte', quantity: 1, unitPrice: total }] };
      }),
    );
    await request(app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${key}`).send({ sales }).expect(200);
  });
  afterAll(() => app.close());

  it('haftanın hiçbir gününden üç satışlı gün yoksa "kural gerekmez" demez', async () => {
    const soon = new Date(Date.now() - 14 * 86_400_000);
    await api(B, B).get('/planning/staffing-rules/suggestions').query({ branchId: B.branchId }).expect(200).expect((r) => expect(r.body.status).toBe('NO_SALES'));
    const src = await api(B, B).post('/sales-sources').send({ businessId: B.businessId, name: 'Kasa', kind: 'API' }).expect(201);
    const key = (await api(B, B).post(`/sales-sources/${src.body.id}/keys`).send({ branchId: B.branchId, name: 'Kasa' }).expect(201)).body.key as string;
    const sales = [soon, new Date(soon.getTime() + 7 * 86_400_000)].map((d, i) => ({ externalId: `B${i}`, receiptNo: `B${i}`, soldAt: d.toISOString(), total: 100, items: [{ name: 'Latte', quantity: 1, unitPrice: 100 }] }));
    await request(app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${key}`).send({ sales }).expect(200);
    expect((await api(B, B).get('/planning/staffing-rules/suggestions').query({ branchId: B.branchId }).expect(200)).body).toMatchObject({ status: 'FEW_DAYS', items: [] });
  });

  it('planı olmayan geçmişte sayı uydurmaz', async () => {
    expect((await suggest(A).expect(200)).body).toMatchObject({ status: 'NO_SHIFTS', perPersonHour: null, items: [] });
  });

  it('yoğun saati ortalama kişi başı işe göre önerir', async () => {
    const db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    try {
      for (const day of fridays) {
        await db.query('INSERT INTO shifts (id, account_id, branch_id, membership_id, starts_at, ends_at, created_by_id, created_at, updated_at) SELECT gen_random_uuid(), $1, $2, m.id, $4, $5, m.user_id, now(), now() FROM memberships m WHERE m.id = $3', [
          A.accountId, A.branchId, mgr.membershipId, at(day, 10).replace('Z', ''), at(day, 22).replace('Z', ''),
        ]);
      }
    } finally {
      await db.end();
    }
    const s = (await suggest(A).expect(200)).body;
    // 1.600 / 12 kişi saati = 133,33; 300 / 133,33 = 2,25 → 2
    expect(s).toMatchObject({ status: 'OK', weeks: 8, currency: 'TRY', perPersonHour: 13333 });
    expect(s.items).toEqual([{ weekdays: [5], startMinute: 720, endMinute: 840, minPeople: 2, hourlyNet: 30000, plannedPeople: 1 }]);
  });

  it('seçilenler birlikte yazılır, tekrarı ikinci kural açmaz ve öneriden düşer', async () => {
    const item = { weekday: 5, startMinute: 720, endMinute: 840, minPeople: 2 };
    const first = (await api(A).post('/planning/staffing-rules/bulk').send({ branchId: A.branchId, items: [item, item] }).expect(201)).body;
    expect(first).toMatchObject({ created: [{ weekday: 5, start: '12:00', end: '14:00', minPeople: 2, maxPeople: null, mode: 'WARN' }], skipped: 1 });
    expect((await api(A).post('/planning/staffing-rules/bulk').send({ branchId: A.branchId, items: [item] }).expect(201)).body).toEqual({ created: [], skipped: 1 });
    expect((await suggest(A).expect(200)).body).toMatchObject({ status: 'OK', items: [] });
    // Biri geçersizse hiçbiri yazılmaz.
    await api(A).post('/planning/staffing-rules/bulk').send({ branchId: A.branchId, items: [{ ...item, weekday: 6 }, { ...item, startMinute: 900, endMinute: 840 }] }).expect(400);
    expect((await api(A).get('/planning/staffing-rules').query({ branchId: A.branchId }).expect(200)).body).toHaveLength(1);
  });

  it('başka hesap şubeyi göremez, yetkisiz kişi yazamaz', async () => {
    await suggest(B, B).expect(404);
    await api(B, B).post('/planning/staffing-rules/bulk').send({ branchId: A.branchId, items: [{ startMinute: 0, endMinute: 60, minPeople: 1 }] }).expect(404);
  });
});
