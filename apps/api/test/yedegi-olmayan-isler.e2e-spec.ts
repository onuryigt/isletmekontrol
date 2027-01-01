/** Yedeği olmayan işler: istasyon, açılış, kapanış, yaklaşan izin, yetki ve başka hesap. */
import { randomUUID } from 'node:crypto';

import { addDays } from '../src/workforce/availability';
import { Kisi, merkezKit, MerkezKit } from './merkez-kit';
import { istanbulDay } from './saat-kit';

const today = istanbulDay();
const at = (day: string, hour: number, minute = 0) => new Date(Date.parse(`${day}T00:00:00+03:00`) + (hour * 60 + minute) * 60_000).toISOString();

describe('yedeği olmayan işler', () => {
  let k: MerkezKit;
  let ali: Kisi;
  let veli: Kisi;
  let can: Kisi;
  let bar: string;
  const get = (who: { token: string } = k.A, branchId = k.A.branchId, account = k.A) => k.api(who, account).get(`/shifts/sole-people?branchId=${branchId}`);
  const insert = async (table: string, cols: Record<string, unknown>) => {
    const all: Record<string, unknown> = { id: randomUUID(), account_id: k.A.accountId, updated_at: new Date().toISOString(), ...cols };
    await k.db.query(`INSERT INTO ${table} (${Object.keys(all).join(', ')}) VALUES (${Object.keys(all).map((_, i) => '$' + (i + 1)).join(', ')})`, Object.values(all));
  };

  beforeAll(async () => {
    k = await merkezKit('Yedek');
    const birim = [{ branchId: k.A.branchId }];
    [ali, veli, can] = [await k.davet('Personel', 'Ali Bir', birim), await k.davet('Personel', 'Veli İki', birim), await k.davet('Personel', 'Can Üç', birim)];
    bar = (await k.api(k.A).post('/planning/stations').send({ businessId: k.A.businessId, name: 'Bar' }).expect(201)).body.id;
    const user = (await k.db.query('SELECT user_id FROM memberships WHERE id = $1', [ali.membershipId])).rows[0].user_id;
    for (let n = 1; n <= 20; n++) {
      const day = addDays(today, -n);
      // Barda ve açılışta hep Ali; iki gün Veli. Kapanışı Veli ile Can paylaşır, gece yarısını geçer.
      const first = n <= 2 ? veli : ali;
      await insert('shifts', { branch_id: k.A.branchId, membership_id: first.membershipId, station_id: bar, starts_at: at(day, 8), ends_at: at(day, 16), created_by_id: user });
      await insert('attendance_records', { branch_id: k.A.branchId, membership_id: first.membershipId, clock_in_at: at(day, 8), clock_out_at: at(day, 16) });
      await insert('attendance_records', { branch_id: k.A.branchId, membership_id: (n % 2 ? veli : can).membershipId, clock_in_at: at(day, 17), clock_out_at: at(day, 23) });
    }
  }, 120_000);
  afterAll(() => k.kapat());

  it('istasyonu ve açılışı hep yapan kişiyi, yedeğini ve yaklaşan iznini söyler', async () => {
    const d = (await get().expect(200)).body;
    const person = { membershipId: ali.membershipId, name: 'Ali Bir' };
    expect(d).toMatchObject({ weeks: 8, to: addDays(today, -1) });
    expect(d.items).toEqual([
      { kind: 'OPEN', station: null, person, days: 20, personDays: 18, leave: null, backup: { membershipId: veli.membershipId, name: 'Veli İki', days: 2 } },
      { kind: 'STATION', station: { id: bar, name: 'Bar' }, person, days: 20, personDays: 18, leave: null, backup: { membershipId: veli.membershipId, name: 'Veli İki', days: 2 } },
    ]);
    const leave = (from: number, to: number, status: string) => insert('leave_requests', { membership_id: ali.membershipId, type: 'ANNUAL', start_date: addDays(today, from), end_date: addDays(today, to), status });
    await leave(40, 45, 'APPROVED');
    await leave(5, 6, 'REJECTED');
    expect((await get().expect(200)).body.items[0].leave).toBeNull();
    await leave(10, 12, 'PENDING');
    expect((await get().expect(200)).body.items[0].leave).toEqual({ from: addDays(today, 10), to: addDays(today, 12), pending: true, covered: false });
    // İzin günlerine açılışa Can yazılınca açılışta yeniden sorulmaz; istasyon boş kaldığı için barda sorulur.
    const user = (await k.db.query('SELECT user_id FROM memberships WHERE id = $1', [can.membershipId])).rows[0].user_id;
    const write = (n: number, hour: number) => insert('shifts', { branch_id: k.A.branchId, membership_id: can.membershipId, starts_at: at(addDays(today, n), hour), ends_at: at(addDays(today, n), hour + 6), created_by_id: user });
    for (const n of [10, 11]) await write(n, 8);
    // Her gün bir saat sonra gelen kişi yedek değildir: açılışta yine kimse yok.
    await write(12, 9);
    const covered = async () => Object.fromEntries((await get().expect(200)).body.items.map((i: any) => [i.kind, i.leave.covered]));
    expect(await covered()).toEqual({ OPEN: false, STATION: false });
    await write(12, 8);
    expect(await covered()).toEqual({ OPEN: true, STATION: false });
  });

  it('yalnız bir kişi giriş yapıyorsa plana bakılır; yedekleyen ayrıldıysa sıradaki yazılır', async () => {
    const user = (await k.db.query('SELECT user_id FROM memberships WHERE id = $1', [can.membershipId])).rows[0].user_id;
    await insert('shifts', { branch_id: k.A.branchId, membership_id: can.membershipId, station_id: bar, starts_at: at(addDays(today, -1), 8), ends_at: at(addDays(today, -1), 16), created_by_id: user });
    await k.db.query(`UPDATE memberships SET status = 'DISABLED' WHERE id = $1`, [veli.membershipId]);
    const station = async () => (await get().expect(200)).body.items.find((i: any) => i.kind === 'STATION');
    expect((await station()).backup).toEqual({ membershipId: can.membershipId, name: 'Can Üç', days: 1 });
    await k.db.query(`UPDATE memberships SET status = 'ACTIVE' WHERE id = $1`, [veli.membershipId]);
    // Girişi yalnız Can yapıyor: açan da kapatan da o sanılmaz.
    await k.db.query(`DELETE FROM attendance_records WHERE branch_id = $1`, [k.A.branchId]);
    for (let n = 1; n <= 20; n++) await insert('attendance_records', { branch_id: k.A.branchId, membership_id: can.membershipId, clock_in_at: at(addDays(today, -n), 12), clock_out_at: at(addDays(today, -n), 15) });
    expect((await get().expect(200)).body.items.map((i: any) => [i.kind, i.person.name])).not.toContainEqual(['OPEN', 'Can Üç']);
    // Açan Ali dışında herkes giriş yapıyor: ikinci gelen "tek açan" sanılmaz, plan okunur.
    const ece = await k.davet('Personel', 'Ece Dört', [{ branchId: k.A.branchId }]);
    for (let n = 1; n <= 20; n++) {
      const day = addDays(today, -n);
      await insert('shifts', { branch_id: k.A.branchId, membership_id: ece.membershipId, starts_at: at(day, 10), ends_at: at(day, 15), created_by_id: user });
      await insert('attendance_records', { branch_id: k.A.branchId, membership_id: ece.membershipId, clock_in_at: at(day, 10), clock_out_at: at(day, 15) });
      await insert('attendance_records', { branch_id: k.A.branchId, membership_id: veli.membershipId, clock_in_at: at(day, 11), clock_out_at: at(day, 15) });
    }
    // Ali birkaç gün giriş yapmış olsa da kaydı olmayan günlerde planı sayılır.
    for (const n of [3, 4]) await insert('attendance_records', { branch_id: k.A.branchId, membership_id: ali.membershipId, clock_in_at: at(addDays(today, -n), 8), clock_out_at: at(addDays(today, -n), 16) });
    const opener = async () => (await get().expect(200)).body.items.find((i: any) => i.kind === 'OPEN');
    expect(await opener()).toMatchObject({ person: { name: 'Ali Bir' }, leave: { covered: true } });
    // Ali bölünmüş vardiya çalışır (08-16 ve 18-23): olağan açılışı yine 08.00'dir, öğlen gelen yedek sayılmaz.
    for (let n = 3; n <= 20; n++) await insert('shifts', { branch_id: k.A.branchId, membership_id: ali.membershipId, starts_at: at(addDays(today, -n), 18), ends_at: at(addDays(today, -n), 23), created_by_id: user });
    await k.db.query(`UPDATE shifts SET starts_at = starts_at + interval '4 hours', ends_at = ends_at + interval '4 hours' WHERE membership_id = $1 AND starts_at > now()`, [can.membershipId]);
    expect((await opener()).leave.covered).toBe(false);
  });

  it('ayrılan kişinin işi söylenmez; planlayamayan ve başka hesap okuyamaz; az kişili şubede boştur', async () => {
    await get(ali).expect(403);
    await get(k.B, k.A.branchId, k.B).expect(404);
    expect((await get(k.A, k.sube2).expect(200)).body.items).toEqual([]);
    await k.db.query(`UPDATE memberships SET status = 'DISABLED' WHERE id = $1`, [ali.membershipId]);
    expect((await get().expect(200)).body.items).toEqual([]);
  });

  it('planda yazmayan müdür girişlerinden bulunur; onun yedeği vardiyayla aranır', async () => {
    const user = (await k.db.query('SELECT user_id FROM memberships WHERE id = $1', [can.membershipId])).rows[0].user_id;
    await k.db.query(`DELETE FROM attendance_records WHERE branch_id = $1`, [k.A.branchId]);
    await k.db.query(`DELETE FROM shifts WHERE branch_id = $1`, [k.A.branchId]);
    const ela = await k.davet('Personel', 'Ela Beş', [{ branchId: k.A.branchId }]);
    for (let n = 1; n <= 20; n++) {
      const day = addDays(today, -n);
      // Can 08.30'da açar, 23.20'de kapatır, plana yazılmaz. Ela ve Veli plandadır ama giriş yapmaz; Veli izinliyken plandaki 07.00'si sayılmaz.
      await insert('attendance_records', { branch_id: k.A.branchId, membership_id: can.membershipId, clock_in_at: at(day, 8, 30), clock_out_at: at(day, 23, 20) });
      await insert('shifts', { branch_id: k.A.branchId, membership_id: ela.membershipId, starts_at: at(day, 10), ends_at: at(day, 18), created_by_id: user });
      await insert('shifts', { branch_id: k.A.branchId, membership_id: veli.membershipId, starts_at: at(day, n <= 6 ? 7 : 12), ends_at: at(day, 20), created_by_id: user });
    }
    await insert('leave_requests', { membership_id: veli.membershipId, type: 'ANNUAL', start_date: addDays(today, -6), end_date: addDays(today, -1), status: 'APPROVED' });
    await insert('leave_requests', { membership_id: can.membershipId, type: 'ANNUAL', start_date: addDays(today, 7), end_date: addDays(today, 7), status: 'APPROVED' });
    await insert('shifts', { branch_id: k.A.branchId, membership_id: ela.membershipId, starts_at: at(addDays(today, 7), 15), ends_at: at(addDays(today, 7), 23), created_by_id: user });
    expect((await get().expect(200)).body.items.map((i: any) => [i.kind, i.person.name, i.days, i.personDays, i.leave.covered]).sort()).toEqual([['CLOSE', 'Can Üç', 20, 20, true], ['OPEN', 'Can Üç', 20, 20, false]]);
  });
});
