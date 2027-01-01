/** Avans dayanağı: aya kadar hak edilen, alınan ve kalan; kapsam ve hesap ayrımı. */
import request from 'supertest';

import { uniqueEmail } from './helpers';
import { merkezKit, type Kisi, type MerkezKit } from './merkez-kit';

const iso = (d: Date) => d.toISOString().slice(0, 10);
const now = new Date();
/** Geçen ayın 10'u: ay başından o güne on gün. */
const month = (back: number, day: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, day));
const D = iso(month(1, 10));
const [prevStart, prevEnd] = [iso(month(2, 1)), iso(month(1, 0))];
const days = Number(iso(month(0, 0)).slice(8));

describe('avans dayanağı', () => {
  let k: MerkezKit;
  let ali: Kisi;
  const read = async (p: { token: string } = k.A, q: object = { day: D }, id = ali.membershipId) => k.api(p).get(`/pay-estimates/${id}/advance`).query(q);
  const pay = async (category: string, amount: number, entryDate: string, extra: object = {}) =>
    (await k.api(k.A).post('/staff-payments').send({ membershipId: ali.membershipId, kind: 'PAYMENT', category, amount, entryDate, method: 'CASH', ...extra }).expect(201)).body.id as string;

  beforeAll(async () => {
    k = await merkezKit('Avans');
    ali = await k.davet('Personel', 'Ali Avans', [{ branchId: k.A.branchId }]);
  }, 60_000);
  afterAll(() => k.kapat());

  it('ücret kaydı yoksa söyler; geçen ayın maaşı yazılmamışsa kalanı ekler, yazılınca yalnız bu ay sayılır', async () => {
    expect((await read()).body).toMatchObject({ priced: false, available: 0 });
    // Günlük pay 1.000 TL.
    await k.api(k.A).post(`/payroll/members/${ali.membershipId}/rates`).send({ payType: 'MONTHLY', amount: days * 1000, effectiveFrom: prevStart }).expect(201);
    expect((await read()).body).toEqual({
      day: D, priced: true, partial: false, leftOn: null, unpricedDays: 0,
      current: { from: iso(month(1, 1)), to: D, earned: 1_000_000, advances: 0, paid: 0 },
      previous: { from: prevStart, to: prevEnd, earned: days * 100_000, advances: 0, paid: 0 },
      available: 1_000_000 + days * 100_000, overdrawn: 0, undated: 0,
    });
    await pay('SALARY', 2_000_000, iso(month(1, 5)));
    const first = await pay('ADVANCE', 300_000, iso(month(1, 8)));
    expect((await read()).body).toMatchObject({ current: { advances: 300_000, paid: 0 }, previous: null, available: 700_000 });
    // Düzeltilen kaydın kendi tutarı sayılmaz.
    expect((await read(k.A, { day: D, exceptId: first })).body).toMatchObject({ current: { advances: 0 }, available: 1_000_000 });
    // Eski kayıt düzeltilirken sonradan verilen avans sayılmaz.
    const old = await pay('ADVANCE', 100_000, iso(month(1, 3)));
    expect((await read(k.A, { day: iso(month(1, 3)), exceptId: old })).body.current).toMatchObject({ earned: 300_000, advances: 0 });
    await k.api(k.A).delete(`/staff-payments/${old}`).expect((r) => expect(r.status).toBeLessThan(300));
    // Ücreti ayın 6'sında başlayan kişide ilk beş gün sayılmaz ve söylenir; ayrılan kişide ayrıldığı gün döner.
    const yeni = await k.davet('Personel', 'Yeni Başlayan', [{ branchId: k.A.branchId }]);
    await k.api(k.A).post(`/payroll/members/${yeni.membershipId}/rates`).send({ payType: 'MONTHLY', amount: days * 1000, effectiveFrom: iso(month(1, 6)) }).expect(201);
    expect((await read(k.A, { day: D }, yeni.membershipId)).body).toMatchObject({ priced: true, unpricedDays: 5, current: { earned: 500_000 }, previous: null });
    // Ücret kaydının bu ay başlaması geçen ay çalışmadığını göstermez: ayı bilinmeyen maaş düşülmez, söylenir. İşe bu ay başladıysa düşülür.
    await k.api(k.A).post('/staff-payments').send({ membershipId: yeni.membershipId, kind: 'PAYMENT', category: 'SALARY', amount: 400_000, entryDate: iso(month(1, 7)), method: 'CASH' }).expect(201);
    expect((await read(k.A, { day: D }, yeni.membershipId)).body).toMatchObject({ current: { paid: 0 }, available: 500_000, undated: 400_000 });
    await k.db.query(`UPDATE memberships SET hired_on = $2 WHERE id = $1`, [yeni.membershipId, iso(month(1, 6))]);
    expect((await read(k.A, { day: D }, yeni.membershipId)).body).toMatchObject({ current: { paid: 400_000 }, available: 100_000, undated: 0 });
    await k.db.query(`UPDATE memberships SET hired_on = $2, left_on = $3, status = 'DISABLED', leave_reason = 'DISMISSED' WHERE id = $1`, [yeni.membershipId, iso(month(3, 1)), iso(month(3, 20))]);
    expect((await read(k.A, { day: D }, yeni.membershipId)).body).toMatchObject({ priced: false, leftOn: iso(month(3, 20)) });
    // İleri tarih bugüne kadar hesaplanır.
    const future = (await read(k.A, { day: iso(new Date(now.getTime() + 20 * 86_400_000)) })).body;
    expect(future.day <= iso(new Date(now.getTime() + 86_400_000))).toBe(true);
  });

  it('gelmediği gün hak edişten düşer; çalışması görülemeyen kişide eksik olabileceği söylenir', async () => {
    const gun = iso(month(1, 9));
    await k.db.query(`INSERT INTO shifts (id, account_id, branch_id, membership_id, starts_at, ends_at, created_by_id, updated_at) SELECT gen_random_uuid(), $1, $2, $3, $4, $5, user_id, now() FROM memberships WHERE id = $3`, [k.A.accountId, k.A.branchId, ali.membershipId, `${gun}T09:00:00+03:00`, `${gun}T17:00:00+03:00`]);
    expect((await read()).body).toMatchObject({ current: { earned: 900_000 }, available: 600_000 });
    const roleId = (await k.api(k.A).post('/roles').send({ name: 'Şube Ücret', permissions: [{ permission: 'PAYROLL_VIEW', scope: 'BRANCH' }] }).expect(201)).body.id;
    const ucret = async (fullName: string, branchId: string): Promise<{ token: string }> => {
      const inv = await k.api(k.A).post('/invitations').send({ email: uniqueEmail('avans'), roleId, units: [{ branchId }] }).expect(201);
      return { token: (await request(k.app.getHttpServer()).post('/invitations/accept').send({ token: inv.body.token, fullName, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200)).body.accessToken };
    };
    const near = await ucret('Merkez Ücret', k.A.branchId);
    const far = await ucret('Öteki Ücret', k.sube2);
    const both = await k.davet('Personel', 'İki Şubeli', [{ branchId: k.A.branchId }, { branchId: k.sube2 }]);
    expect((await read(near)).body).toMatchObject({ partial: false, available: 600_000 });
    expect((await read(near, { day: D }, both.membershipId)).body.partial).toBe(true);
    expect((await read(far)).status).toBe(403);
    expect((await read(ali)).status).toBe(403);
    expect((await read(k.A, { day: '2026-02-31' })).status).toBe(400);
  });
});
