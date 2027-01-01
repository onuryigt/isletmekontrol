/** Masrafını çıkarmayan saatler: giriş çıkış ve plan, malzeme payı, yetki ve başka hesap. */
import { randomUUID } from 'node:crypto';
import request from 'supertest';

import { addDays } from '../src/workforce/availability';
import { uniqueEmail } from './helpers';
import { Kisi, merkezKit, MerkezKit } from './merkez-kit';
import { istanbulDay } from './saat-kit';

const today = istanbulDay();
const days = Array.from({ length: 8 }, (_, i) => addDays(today, -7 * (i + 1)));
const weekday = ((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
/** İstanbul saati. */
const at = (day: string, hour: number) => new Date(`${day}T${String(hour).padStart(2, '0')}:00:00+03:00`).toISOString();

describe('masrafını çıkarmayan saatler', () => {
  let k: MerkezKit;
  let ali: Kisi;
  let veli: Kisi;
  let mudur: Kisi;
  const get = (who: { token: string } = k.A, branchId = k.A.branchId, account = k.A) => k.api(who, account).get(`/reports/labor-cost/weak-hours?branchId=${branchId}`);
  const insert = async (table: string, cols: Record<string, unknown>) => {
    const all: Record<string, unknown> = { id: randomUUID(), account_id: k.A.accountId, updated_at: new Date().toISOString(), ...cols };
    await k.db.query(`INSERT INTO ${table} (${Object.keys(all).join(', ')}) VALUES (${Object.keys(all).map((_, i) => '$' + (i + 1)).join(', ')})`, Object.values(all));
    return all.id as string;
  };

  beforeAll(async () => {
    k = await merkezKit('Saat Kârı');
    for (const m of ['FINANCE', 'SALES']) await k.api(k.A).put(`/modules/${m}`).send({ enabled: true }).expect(200);
    ali = await k.davet('Personel', 'Ali Bir', [{ branchId: k.A.branchId }]);
    veli = await k.davet('Personel', 'Veli İki', [{ branchId: k.A.branchId }, { branchId: k.sube2 }]);
    const source = await insert('sales_sources', { business_id: k.A.businessId, name: 'Kasa', kind: 'FILE' });
    const sale = (day: string, branch: string, from: number, to: number, total: number, tax = 0) => {
      const id = randomUUID();
      return insert('sales', { id, business_id: k.A.businessId, branch_id: branch, source_id: source, external_id: id, opened_at: at(day, from), sold_at: at(day, to), type: 'SALE', status: 'COMPLETED', total, tax_total: tax });
    };
    for (const d of days) {
      for (const b of [k.A.branchId, k.sube2]) {
        await sale(d, b, 9, 11, 55_000, 5_000);
        await sale(d, b, 11, 17, 600_000);
      }
      for (const m of [ali, veli]) await insert('attendance_records', { branch_id: k.A.branchId, membership_id: m.membershipId, clock_in_at: at(d, 8), clock_out_at: at(d, 18) });
      const owner = (await k.db.query('SELECT user_id FROM memberships WHERE id = $1', [veli.membershipId])).rows[0].user_id;
      await insert('shifts', { branch_id: k.sube2, membership_id: veli.membershipId, starts_at: at(d, 8), ends_at: at(d, 18), created_by_id: owner });
    }
  }, 120_000);
  afterAll(() => k.kapat());

  it('satış, personel ya da ücret yoksa nedenini söyler', async () => {
    expect((await get(k.B, k.B.branchId, k.B).expect(200)).body).toMatchObject({ status: 'NO_SALES', items: [] });
    expect((await get().expect(200)).body).toMatchObject({ status: 'NO_RATES', missingRates: 2, items: [] });
  });

  it('gider yokken satışın kendisiyle, gider girilince malzeme sonrası kalanla kıyaslar', async () => {
    const first = addDays(today, -70);
    await k.api(k.A).post(`/payroll/members/${ali.membershipId}/rates`).send({ payType: 'HOURLY', amount: 100, effectiveFrom: first }).expect(201);
    await k.api(k.A).post(`/payroll/members/${veli.membershipId}/rates`).send({ payType: 'MONTHLY', amount: 22_500, monthlyHours: 225, effectiveFrom: first }).expect(201);
    // İki saatte 500 TL satış, 400 TL personel: malzeme bilinmeden çıkarıyor görünür.
    expect((await get().expect(200)).body).toMatchObject({ status: 'OK', materialPct: null, items: [] });

    const et = await insert('expense_categories', { business_id: k.A.businessId, name: 'Et', system_key: 'SUPPLIES' });
    for (const d of days) await insert('expenses', { business_id: k.A.businessId, branch_id: k.A.branchId, category_id: et, business_date: d, amount: 262_000, payment_method: 'CASH', created_by_name: 'Test' });
    const r = (await get().expect(200)).body;
    expect(r).toMatchObject({ status: 'OK', currency: 'TRY', weeks: 8, days: 8, plannedDays: 0, missingRates: 0, materialPct: 40, monthlyPct: 50, weeklyGap: 10_000 });
    expect(r.items).toEqual([
      { kind: 'START', weekdays: [weekday], startMinute: 540, endMinute: 660, sales: 50_000, kept: 30_000, cost: 40_000, weeklyGap: 10_000, people: 2, affordable: 1, lostDays: 8, days: 8 },
    ]);
    // Giriş çıkış tutmayan şubede plan sayılır; tek kişi masrafını çıkarır.
    expect((await get(k.A, k.sube2).expect(200)).body).toMatchObject({ status: 'OK', plannedDays: 8, materialPct: null, items: [] });
  });

  it('muhasebeyi görmeyene malzeme payı gitmez; ücreti görmeyen ve başka hesap okuyamaz', async () => {
    const rol = (await k.api(k.A).post('/roles').send({ name: 'Ücret ve satış', permissions: [{ permission: 'PAYROLL_VIEW', scope: 'BRANCH' }, { permission: 'SALES_VIEW', scope: 'BRANCH' }] }).expect(201)).body.id;
    const davet = (await k.api(k.A).post('/invitations').send({ email: uniqueEmail('ucret'), roleId: rol, units: [{ branchId: k.A.branchId }] }).expect(201)).body.token;
    const kabul = await request(k.app.getHttpServer()).post('/invitations/accept').send({ token: davet, fullName: 'Ücret Bakan', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200);
    mudur = { token: kabul.body.accessToken, membershipId: kabul.body.membershipId };
    expect((await get(mudur).expect(200)).body).toMatchObject({ status: 'OK', materialPct: null, items: [] });
    await get(mudur, k.sube2).expect(403);
    await get(ali).expect(403);
    await get(k.B, k.A.branchId, k.B).expect(404);
  });
});
