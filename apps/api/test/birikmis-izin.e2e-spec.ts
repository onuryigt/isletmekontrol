/** Birikmiş izin: kim listelenir, tutarı kim görür, önerilen tarih atanabilir mi. */
import { addDays, eachDay, weekdayOf } from '../src/workforce/leave-terms';
import { Kisi, merkezKit, MerkezKit } from './merkez-kit';
import { istanbulDay } from './saat-kit';

const today = istanbulDay();
/** Yıl dönümü bugünden `days` gün sonra, `years` yıl önce başlamış. */
const hired = (years: number, days: number) => {
  const d = addDays(today, days);
  return addDays(`${Number(d.slice(0, 4)) - years}${d.slice(4) === '-02-29' ? '-02-28' : d.slice(4)}`, 0);
};

describe('birikmiş izin', () => {
  let k: MerkezKit;
  let ali: Kisi;
  let ece: Kisi;
  let can: Kisi;
  let mudur: Kisi;
  const list = async (p: { token: string }, q = '', account = k.A) => (await k.api(p, account).get(`/leave-balances/backlog${q}`).expect(200)).body;
  const rowOf = (d: any, p: Kisi) => d.rows.find((r: any) => r.membershipId === p.membershipId);

  beforeAll(async () => {
    k = await merkezKit('Birikmiş İzin');
    ali = await k.davet('Personel', 'Ali Eski', [{ branchId: k.A.branchId }]);
    ece = await k.davet('Personel', 'Ece Yakın', [{ branchId: k.A.branchId }]);
    can = await k.davet('Personel', 'Can Uzak', [{ branchId: k.sube2 }]);
    mudur = await k.davet('Şube Müdürü', 'Müdür Merkez', [{ branchId: k.A.branchId }]);
    const set = (p: Kisi, day: string) => k.db.query('UPDATE memberships SET hired_on = $2::date, created_at = $2::date WHERE id = $1', [p.membershipId, day]);
    await set(ali, hired(3, 200));
    await set(ece, hired(2, 60));
    await set(can, hired(2, 200));
    await k.db.query(`INSERT INTO member_pay_rates (id, account_id, membership_id, pay_type, amount, effective_from, updated_at) VALUES (gen_random_uuid(), $1, $2, 'MONTHLY', 3000000, '2020-01-01', now())`, [k.A.accountId, ali.membershipId]);
  });
  afterAll(() => k.kapat());

  it('eski yıldan kalanı ve yakında yenilenecek olanı söyler; yenilenmesi uzak olanı söylemez', async () => {
    const d = await list(k.A);
    expect(d.rows.map((r: any) => [r.personName, r.kind, r.left, r.old])).toEqual([['Ali Eski', 'OLD', 28, 14], ['Ece Yakın', 'SOON', 14, 0]]);
    // 30.000 TL aylık: günü 1.000 TL, 28 gün. Ece ile Can'ın ücreti yok.
    expect(rowOf(d, ali).cost).toBe(2800000);
    expect(d.debt).toEqual({ amount: 2800000, people: 1, noRate: 2 });
    expect((await list(k.A, `?branchId=${k.sube2}`)).rows).toEqual([]);
    expect((await list(k.B, '', k.B)).rows).toEqual([]);
  });

  it('şube müdürü kendi şubesini görür, ücret yetkisi yoksa tutar gelmez; çalışan göremez', async () => {
    const d = await list(mudur);
    expect(d.rows.map((r: any) => r.personName)).toEqual(['Ali Eski', 'Ece Yakın']);
    expect(d.debt).toBeNull();
    expect(d.rows.every((r: any) => r.cost === null)).toBe(true);
    await k.api(ali).get('/leave-balances/backlog').expect(403);
  });

  it('önerilen tarihler üst üste binmez; atanınca birikim düşer ve öteki kişiye başka tarih çıkar', async () => {
    const before = await list(k.A);
    const a = rowOf(before, ali).window;
    const e = rowOf(before, ece).window;
    expect(a).toMatchObject({ workDays: 10, away: 0, sales: null });
    expect(weekdayOf(a.from)).toBe(1);
    expect(e.from > a.to).toBe(true);
    const preview = (await k.api(k.A).get(`/leaves/preview?membershipId=${ali.membershipId}&type=ANNUAL&startDate=${a.from}&endDate=${a.to}`).expect(200)).body;
    expect(preview).toMatchObject({ workDays: 10, overlap: null });
    await k.api(k.A).post('/leaves/assign').send({ membershipId: ece.membershipId, type: 'ANNUAL', startDate: a.from, endDate: a.to }).expect(201);
    const after = await list(k.A);
    expect(rowOf(after, ece)).toBeUndefined();
    expect(rowOf(after, ali).window).toMatchObject({ away: 0 });
    expect(rowOf(after, ali).window.from > a.to).toBe(true);
  });

  it('geçen yıl sakin geçen hafta önerilir', async () => {
    const source = (await k.db.query(`INSERT INTO sales_sources (id, account_id, business_id, name, kind, updated_at) VALUES (gen_random_uuid(), $1, $2, 'Kasa', 'FILE', now()) RETURNING id`, [k.A.accountId, k.A.businessId])).rows[0].id;
    const quiet = addDays(addDays(today, 70), 1 - weekdayOf(addDays(today, 70)));
    const days = eachDay(today, addDays(today, 165)).map((d) => ({ d: addDays(d, -364), n: d >= quiet && d < addDays(quiet, 14) ? 1000 : 9000 }));
    await k.db.query(
      `INSERT INTO sales (id, account_id, business_id, branch_id, source_id, external_id, sold_at, business_date, total, updated_at)
       SELECT gen_random_uuid(), $1, $2, $3, $4, 's-' || d, d::date + interval '12 hours', d::date, n, now() FROM unnest($5::text[], $6::int[]) AS x(d, n)`,
      [k.A.accountId, k.A.businessId, k.A.branchId, source, days.map((x) => x.d), days.map((x) => x.n)],
    );
    const w = rowOf(await list(k.A), ali).window;
    expect(w.from).toBe(quiet);
    expect(w.sales).toBeLessThan(0.2);
  });

  it('uygulamadan önceki izni bilinmeyen kişi birikmiş sayılmaz; açılış bakiyesi 0 da olsa yazılınca sayılır', async () => {
    await k.db.query('UPDATE memberships SET created_at = now() WHERE id = $1', [ali.membershipId]);
    const d = await list(k.A);
    expect(rowOf(d, ali)).toBeUndefined();
    expect(d.unknown).toEqual([{ membershipId: ali.membershipId, personName: 'Ali Eski' }]);
    expect(d.debt).toMatchObject({ amount: 0, people: 0 });
    const add = (days: number, kind: string) => k.api(k.A).post(`/leave-balances/${ali.membershipId}/adjustments`).send({ days, kind, effectiveOn: today, note: 'Önceki kayıtlar' });
    await add(0, 'CORRECTION').expect(400);
    await add(0, 'OPENING').expect(201);
    expect(rowOf(await list(k.A), ali)).toMatchObject({ kind: 'OLD', left: 28 });
  });

  it('devir sınırı varsa yanacak gün yeni yıldan önceye önerilir', async () => {
    await k.db.query('UPDATE memberships SET hired_on = $2::date WHERE id = $1', [can.membershipId, hired(2, 60)]);
    await k.api(k.A).put('/leave-settings').send({ policy: { ...(await k.api(k.A).get('/leave-settings').expect(200)).body.defaults, maxCarryDays: 4 } }).expect(200);
    const r = rowOf(await list(k.A), can);
    expect(r).toMatchObject({ kind: 'LOST', left: 14, lost: 10, renewsOn: addDays(today, 60) });
    expect(r.window.from < r.renewsOn).toBe(true);
  });
});
