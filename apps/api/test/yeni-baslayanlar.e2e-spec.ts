/** Yeni başlayanlar: kim listelenir, neyi kim görür, bildirim bir kez mi gider. */
import { StartersService } from '../src/personnel/starters.service';
import { probationEnd } from '../src/personnel/starters';
import { addDays } from '../src/workforce/leave-terms';
import { Kisi, merkezKit, MerkezKit } from './merkez-kit';
import { istanbulDay } from './saat-kit';

const today = istanbulDay();
/** Deneme süresinin bitmesine `left` gün kalacak bir işe giriş günü. */
const hiredWith = (left: number) => {
  for (let i = 40; i < 70; i += 1) if (probationEnd(addDays(today, -i)) === addDays(today, left)) return addDays(today, -i);
  // Ay sonu kısalığında tam gün tutmayabilir: en yakın, daha az kalan güne iner.
  for (let i = 40; i < 70; i += 1) if (probationEnd(addDays(today, -i)) <= addDays(today, left) && probationEnd(addDays(today, -i)) >= today) return addDays(today, -i);
  throw new Error('gün bulunamadı');
};

describe('yeni başlayanlar', () => {
  let k: MerkezKit;
  let ali: Kisi;
  let ece: Kisi;
  let can: Kisi;
  let yeni: Kisi;
  let mudur: Kisi;
  const list = async (p: { token: string }, q = '', account = k.A) => (await k.api(p, account).get(`/personnel/starters${q}`).expect(200)).body;
  const notify = () => k.app.get(StartersService).notifyAccount(k.A.accountId);

  beforeAll(async () => {
    k = await merkezKit('Yeni Başlayan');
    ali = await k.davet('Personel', 'Ali Deneme', [{ branchId: k.A.branchId }]);
    ece = await k.davet('Personel', 'Ece Bir Yıl', [{ branchId: k.A.branchId }]);
    can = await k.davet('Personel', 'Can Öteki', [{ branchId: k.sube2 }]);
    yeni = await k.davet('Personel', 'Yeni Tarihsiz', [{ branchId: k.A.branchId }]);
    mudur = await k.davet('Şube Müdürü', 'Müdür Merkez', [{ branchId: k.A.branchId }]);
    const hire = (p: Kisi, day: string | null) => k.db.query('UPDATE memberships SET hired_on = $2::date WHERE id = $1', [p.membershipId, day]);
    await hire(ali, hiredWith(5));
    await hire(ece, addDays(today, -355));
    await hire(can, hiredWith(12));
    await hire(yeni, null);
    await hire(mudur, addDays(today, -800));
    // Ali: birine vaktinde, birine 20 dakika geç geldi, birine gelmedi; 12 gün önce şube giriş çıkışa daha başlamamıştı.
    for (const [ago, late] of [[12, null], [10, 0], [9, 20], [8, null]] as const) {
      const at = `${addDays(today, -ago)}T09:00:00Z`;
      await k.db.query(`INSERT INTO shifts (id, account_id, branch_id, membership_id, created_by_id, starts_at, ends_at, updated_at) SELECT gen_random_uuid(), $1, $2, id, user_id, $4::timestamp, $4::timestamp + interval '8 hours', now() FROM memberships WHERE id = $3`, [k.A.accountId, k.A.branchId, ali.membershipId, at]);
      if (late !== null) await k.db.query(`INSERT INTO attendance_records (id, account_id, branch_id, membership_id, clock_in_at, clock_out_at, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4::timestamp + $5 * interval '1 minute', $4::timestamp + interval '8 hours', now())`, [k.A.accountId, k.A.branchId, ali.membershipId, at, late]);
    }
    // Öteki şube giriş çıkış kullanmıyor; Ece'nin şubesi kullanıyor ama kendisi yalnız bir ay önce bir kez denemiş.
    await k.db.query(`INSERT INTO attendance_records (id, account_id, branch_id, membership_id, clock_in_at, clock_out_at, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4::timestamp, $4::timestamp + interval '1 hour', now())`, [k.A.accountId, k.A.branchId, ece.membershipId, `${addDays(today, -30)}T09:00:00Z`]);
    for (const [kisi, sube] of [[can, k.sube2], [ece, k.A.branchId]] as const) for (const ago of [10, 9]) await k.db.query(`INSERT INTO shifts (id, account_id, branch_id, membership_id, created_by_id, starts_at, ends_at, updated_at) SELECT gen_random_uuid(), $1, $2, id, user_id, $4::timestamp, $4::timestamp + interval '8 hours', now() FROM memberships WHERE id = $3`, [k.A.accountId, sube, kisi.membershipId, `${addDays(today, -ago)}T09:00:00Z`]);
  });
  afterAll(() => k.kapat());

  it('deneme süresi bitecek olan önce, yılı dolacak olan sonra; kayıtları sayılır; tarihi olmayan ayrı', async () => {
    const d = await list(k.A);
    expect(d.rows.map((r: any) => [r.personName, r.kind])).toEqual([['Ali Deneme', 'PROBATION'], ['Can Öteki', 'PROBATION'], ['Ece Bir Yıl', 'YEAR']]);
    expect(d.rows[0]).toMatchObject({ attendance: { shifts: 3, late: 1, absent: 1 }, tasks: { due: 0, onTime: 0 }, warnings: 0, rehired: false, canDepart: true });
    expect(d.rows.slice(1).map((r: any) => r.attendance)).toEqual([null, null]);
    expect(d.noDate.map((p: any) => p.personName)).toEqual(['Yeni Tarihsiz']);
    expect((await list(k.A, `?branchId=${k.sube2}`)).rows.map((r: any) => r.personName)).toEqual(['Can Öteki']);
    expect((await list(k.B, '', k.B)).rows).toEqual([]);
  });

  it('yanlış girilen ayrılış geri alınınca yeniden alınmış sayılmaz, yeni tarihle alınan sayılır', async () => {
    const rehired = async () => (await list(k.A)).rows.find((r: any) => r.personName === 'Ece Bir Yıl')?.rehired;
    const hired = (await k.db.query('SELECT hired_on::text AS d FROM memberships WHERE id = $1', [ece.membershipId])).rows[0].d;
    const leave = (leftOn: string) => k.api(k.A).post(`/personnel/people/${ece.membershipId}/departure`).send({ leftOn, reason: 'RESIGNED' }).expect((r) => { if (r.status >= 300) throw new Error(JSON.stringify(r.body)); });
    const back = (body: object) => k.api(k.A).post(`/personnel/people/${ece.membershipId}/rehire`).send(body).expect(200);
    await leave(addDays(today, -1));
    await back({});
    expect(await rehired()).toBe(false);
    await k.db.query(`UPDATE memberships SET hired_on = $2::date WHERE id = $1`, [ece.membershipId, addDays(today, -700)]);
    await leave(addDays(today, -400));
    await back({ hiredOn: hired });
    expect(await rehired()).toBe(true);
  });

  it('şube müdürü yalnız kendi şubesini görür; çalışan göremez', async () => {
    expect((await list(mudur)).rows.map((r: any) => r.personName)).toEqual(['Ali Deneme', 'Ece Bir Yıl']);
    await k.api(ali).get('/personnel/starters').expect(403);
  });

  it('bir hafta kala bir kez bildirilir, bildirim silinse de yinelenmez; kişinin kendisine gitmez; tarih düzelirse yeniden gider', async () => {
    const version = async () => (await k.db.query('SELECT updated_at::text AS v FROM memberships WHERE id = $1', [ali.membershipId])).rows[0].v;
    const before = await version();
    expect(await notify()).toBe(2);
    expect(await version()).toBe(before);
    const mine = await k.bildirimler(mudur, 'PERSONNEL_PROBATION_ENDING');
    expect(mine).toHaveLength(1);
    expect(mine[0]).toContain('Ali Deneme');
    expect(await k.bildirimler(ali, 'PERSONNEL_PROBATION_ENDING')).toEqual([]);
    await k.db.query(`DELETE FROM notifications WHERE kind = 'PERSONNEL_PROBATION_ENDING' AND account_id = $1`, [k.A.accountId]);
    expect(await notify()).toBe(0);
    await k.db.query('UPDATE memberships SET hired_on = $2::date WHERE id = $1', [ali.membershipId, hiredWith(2)]);
    expect(await k.app.get(StartersService).notifyDue()).toBeGreaterThanOrEqual(2);
  });
});
