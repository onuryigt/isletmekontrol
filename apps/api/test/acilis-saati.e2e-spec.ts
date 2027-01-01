/** Şube zamanında açılıyor mu: geç açılış, erken kapanış, kaçan satış, kapalı gün, yetki ve başka hesap. */
import { randomUUID } from 'node:crypto';

import { addDays } from '../src/common/clock';
import { Kisi, merkezKit, MerkezKit } from './merkez-kit';
import { istanbulDay } from './saat-kit';

const today = istanbulDay();
const at = (day: string, hour: number, minute = 0) => new Date(Date.parse(`${day}T00:00:00+03:00`) + (hour * 60 + minute) * 60_000).toISOString();
const weekday = (day: string) => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
/** 01.00'de kapanan şubenin dünü 02.00'ye kadar bitmiş sayılmaz; pazartesi zaten kapalı. */
const dun = addDays(today, -1);
const dunSuruyor = () => Date.now() < Date.parse(at(dun, 26)) && weekday(dun) !== 0;
const pazar = () => (dunSuruyor() && weekday(dun) === 6 ? 3 : 4);

describe('şube zamanında açılıyor mu', () => {
  let k: MerkezKit;
  let ali: Kisi;
  let mudur: Kisi;
  const get = (who: { token: string } = k.A, q = '', account = k.A) => k.api(who, account).get(`/attendance/opening-times${q}`);
  const insert = async (table: string, cols: Record<string, unknown>) => {
    const all: Record<string, unknown> = { id: randomUUID(), account_id: k.A.accountId, updated_at: new Date().toISOString(), ...cols };
    await k.db.query(`INSERT INTO ${table} (${Object.keys(all).join(', ')}) VALUES (${Object.keys(all).map((_, i) => '$' + (i + 1)).join(', ')})`, Object.values(all));
    return all.id as string;
  };
  const week = (branchId: string, openMinute: number, closeMinute: number, closed: number[] = []) =>
    k.api(k.A).put(`/branches/${branchId}/working-hours`).send({ days: [0, 1, 2, 3, 4, 5, 6].map((w) => ({ weekday: w, closed: closed.includes(w), openMinute, closeMinute })) }).expect(200);
  /** Saat aylar önce yazılmış gibi: değişmeden önceki günlere bakılmaz. */
  const settled = (branchId: string) => k.db.query(`UPDATE branch_working_hours SET updated_at = now() - interval '90 days' WHERE branch_id = $1`, [branchId]);

  beforeAll(async () => {
    k = await merkezKit('Açılış');
    await k.api(k.A).put('/modules/SALES').send({ enabled: true }).expect(200);
    ali = await k.davet('Personel', 'Ali Bir', [{ branchId: k.A.branchId }, { branchId: k.sube2 }]);
    mudur = await k.davet('Şube Müdürü', 'Müdür İki', [{ branchId: k.sube2 }]);
    const user = (await k.db.query('SELECT user_id FROM memberships WHERE id = $1', [ali.membershipId])).rows[0].user_id;
    const source = await insert('sales_sources', { business_id: k.A.businessId, name: 'Kasa', kind: 'FILE' });
    const sale = (day: string, h: number, m: number, total: number) => {
      const id = randomUUID();
      return insert('sales', { id, business_id: k.A.businessId, branch_id: k.A.branchId, source_id: source, external_id: id, opened_at: at(day, h, m), sold_at: at(day, h, m + 15), type: 'SALE', status: 'COMPLETED', total });
    };
    await week(k.A.branchId, 540, 60, [0]);
    await settled(k.A.branchId);
    for (let n = 1; n <= 56; n++) {
      const day = addDays(today, -n);
      // Birinci şube pazartesi kapalı, son dört pazar 40 dk geç açıldı; kapanış gece 01:00.
      const late = weekday(day) === 6 && n <= 28;
      await insert('attendance_records', { branch_id: k.A.branchId, membership_id: ali.membershipId, clock_in_at: weekday(day) ? at(day, 9, late ? 40 : 0) : at(day, 12), clock_out_at: at(day, 25, 5) });
      if (weekday(day)) {
        await sale(day, 13, 0, 1_000);
        if (!late) await sale(day, 9, 20, 300);
        if (late) await insert('shifts', { branch_id: k.A.branchId, membership_id: ali.membershipId, starts_at: at(day, n <= 7 ? 9 : 10), ends_at: at(day, 25), created_by_id: user });
      }
      // İkinci şube her gün saatinden yarım saat önce kapanıyor.
      await insert('attendance_records', { branch_id: k.sube2, membership_id: mudur.membershipId, clock_in_at: at(day, 9), clock_out_at: at(day, 21, 30) });
    }
  }, 120_000);
  afterAll(() => k.kapat());

  it('saat girilmemiş şube söylenmez; geç açılan günü, vardiyasını ve kaçan satışı söyler', async () => {
    const d = (await get().expect(200)).body;
    expect(d.days).toBe(28);
    expect(d.items).toHaveLength(1);
    expect(d.items[0]).toMatchObject({ branchId: k.A.branchId, currency: 'TRY', canEditHours: true, targetHours: null });
    expect(d.items[0].issues).toHaveLength(1);
    expect(d.items[0].issues[0]).toMatchObject({ side: 'OPEN', days: dunSuruyor() ? 23 : 24, times: pazar(), minutes: 40, weekdays: [6], always: false, planned: pazar(), uncovered: 3, lost: { amount: 300 * pazar(), days: pazar() } });
    expect(d.items[0].issues[0].gaps).toBeUndefined();
  });

  it('hep erken kapanan şubede yazılı saat sorulur; müdür yalnız kendi şubesini görür', async () => {
    await week(k.sube2, 540, 1320);
    expect((await get(mudur).expect(200)).body.items).toEqual([]); // saat bugün yazıldı
    await settled(k.sube2);
    const d = (await get(mudur).expect(200)).body;
    expect(d.items.map((i: { branchId: string }) => i.branchId)).toEqual([k.sube2]);
    expect(d.items[0].issues).toMatchObject([{ side: 'CLOSE', times: 28, days: 28, minutes: 30, always: true, lost: null }]);
    expect((await get(k.A, `?branchId=${k.A.branchId}`).expect(200)).body.items).toHaveLength(1);
    expect((await get(mudur, `?branchId=${k.A.branchId}`).expect(200)).body.items).toEqual([]);
  });

  it('saati değişen günün geçmişi yeni saate göre yargılanmaz; değişmeyen gün bakılmaya devam eder', async () => {
    const days = (sunday: number) => [0, 1, 2, 3, 4, 5, 6].map((w) => ({ weekday: w, closed: w === 0, openMinute: w === 6 ? sunday : 540, closeMinute: 60 }));
    const save = (sunday: number) => k.api(k.A).put(`/branches/${k.A.branchId}/working-hours`).send({ days: days(sunday) }).expect(200);
    await save(540);
    expect((await get(k.A, `?branchId=${k.A.branchId}`).expect(200)).body.items[0].issues[0]).toMatchObject({ times: pazar(), weekdays: [6] });
    await save(480);
    expect((await get(k.A, `?branchId=${k.A.branchId}`).expect(200)).body.items).toEqual([]);
  });

  it('haftalık saat yoksa ciro hedefindeki saate bakılır ve bu söylenir; hedef bugün değiştiyse beklenir', async () => {
    await k.db.query('DELETE FROM branch_working_hours WHERE branch_id = $1', [k.sube2]);
    await insert('branch_sales_targets', { branch_id: k.sube2, daily_amounts: [0, 0, 0, 0, 0, 0, 0], open_hour: 9, close_hour: 22 });
    expect((await get(mudur).expect(200)).body.items).toEqual([]);
    await k.db.query(`UPDATE branch_sales_targets SET updated_at = now() - interval '90 days' WHERE branch_id = $1`, [k.sube2]);
    expect((await get(mudur).expect(200)).body.items[0]).toMatchObject({ targetHours: { open: 540, close: 1320 }, issues: [{ side: 'CLOSE', times: 28 }] });
  });

  it('çıkışı bilinmeyen gün erken kapanış sayılmaz; personel ve başka hesap göremez', async () => {
    await k.db.query('UPDATE attendance_records SET clock_out_missing = true WHERE branch_id = $1', [k.sube2]);
    expect((await get(mudur).expect(200)).body.items).toEqual([]);
    await k.api(ali).get('/attendance/opening-times').then((r) => expect(r.status === 403 || r.body.items.length === 0).toBe(true));
    expect((await get(k.B, '', k.B).expect(200)).body.items).toEqual([]);
  });
});
