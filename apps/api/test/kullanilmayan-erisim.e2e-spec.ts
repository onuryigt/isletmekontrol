/** Uzun süredir kullanılmayan erişim: hangi hareket sayılır, "erişimi kalsın", kapsam ve yetki. */
import { Kisi, merkezKit, MerkezKit } from './merkez-kit';

describe('uzun süredir kullanılmayan erişim', () => {
  let k: MerkezKit;
  let muhasebeci: Kisi;
  let garson: Kisi;
  let mudur: Kisi;
  const liste = async (who: { token: string } = k.A) => (await k.api(who).get('/members/idle').expect(200)).body.items;
  const adlar = async (who?: { token: string }) => (await liste(who)).map((p: any) => p.personName);
  const kalsin = (who: { token: string }, id: string, account = k.A) => k.api(who, account).post(`/members/${id}/idle/keep`);
  const eski = async (p: Kisi, gun: number) => {
    await k.db.query(`UPDATE memberships SET created_at = now() - interval '200 days' WHERE id = $1`, [p.membershipId]);
    await k.db.query(`UPDATE member_sessions SET last_seen_at = now() - make_interval(days => $2) WHERE membership_id = $1`, [p.membershipId, gun]);
  };

  beforeAll(async () => {
    k = await merkezKit('Eski Erişim');
    muhasebeci = await k.davet('İşletme Yöneticisi', 'Muhasebeci Ece', [{ businessId: k.A.businessId }]);
    garson = await k.davet('Personel', 'Garson Ali', [{ branchId: k.sube2 }]);
    mudur = await k.davet('Şube Müdürü', 'Kadıköy Müdürü', [{ branchId: k.sube2 }]);
  }, 120_000);
  afterAll(() => k.kapat());

  it('yeni üye ve yakında giren kişi sorulmaz; eskiyen, yetkisi geniş olan önce yazılır', async () => {
    expect(await liste()).toEqual([]);
    for (const p of [muhasebeci, garson]) await k.api(p).get('/notifications?limit=1').expect(200);
    await eski(garson, 90);
    await eski(muhasebeci, 50);
    expect(await adlar()).toEqual(['Garson Ali']);
    await eski(muhasebeci, 70);
    const d = await liste();
    expect(d.map((p: any) => [p.personName, p.wide, p.till])).toEqual([['Muhasebeci Ece', true, false], ['Garson Ali', false, false]]);
    expect(d[1]).toMatchObject({ membershipId: garson.membershipId, roleName: 'Personel', unitNames: ['Kadıköy'] });
    expect(Math.round((Date.now() - Date.parse(d[1].lastAt)) / 86_400_000)).toBe(90);
  });

  it('müdür kendi şubesindekini görür, yetkisi geniş olanı görmez ve onaylayamaz', async () => {
    expect(await adlar(mudur)).toEqual(['Garson Ali']);
    await kalsin(mudur, muhasebeci.membershipId).expect(403);
    await k.api(garson).get('/members/idle').expect(403);
    await eski(garson, 90); // istek girişi tazeler
    await kalsin(k.B, garson.membershipId, k.B).expect(404);
  });

  it('girişi olmasa da mesaisi, ileri tarihli vardiyası ya da süren izni olan sorulmaz', async () => {
    const ids = [k.A.accountId, k.sube2, garson.membershipId];
    const deneme = async (ekle: string, tablo: string) => {
      await k.db.query(ekle, ids);
      expect(await adlar()).toEqual(['Muhasebeci Ece']);
      await k.db.query(`DELETE FROM ${tablo} WHERE membership_id = $1`, [garson.membershipId]);
      expect(await adlar()).toContain('Garson Ali');
    };
    await deneme(`INSERT INTO attendance_records (id, account_id, branch_id, membership_id, clock_in_at, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, now() - interval '20 days', now())`, 'attendance_records');
    await deneme(`INSERT INTO shifts (id, account_id, branch_id, membership_id, starts_at, ends_at, created_by_id, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, now() + interval '5 days', now() + interval '6 days', $3, now())`, 'shifts');
    await deneme(`INSERT INTO leave_requests (id, account_id, membership_id, type, start_date, end_date, status, updated_at) SELECT gen_random_uuid(), $1, $3, 'UNPAID', now() - interval '100 days', now() + interval '20 days', 'APPROVED', now() WHERE $2::uuid IS NOT NULL`, 'leave_requests');
  });

  it('yeniden açılan erişim ve kasada PIN olmayan personel sorulmaz', async () => {
    await k.api(k.A).patch(`/members/${garson.membershipId}`).send({ status: 'DISABLED' }).expect(200);
    await k.api(k.A).patch(`/members/${garson.membershipId}`).send({ status: 'ACTIVE' }).expect(200);
    expect(await adlar()).not.toContain('Garson Ali');
    await k.db.query(`UPDATE audit_logs SET created_at = now() - interval '61 days' WHERE entity_id = $1`, [garson.membershipId]);
    expect(await adlar()).toContain('Garson Ali');
    await k.db.query(`UPDATE users SET till_account_id = $2, email = NULL, password_hash = '!', phone = NULL, email_verified_at = NULL WHERE id = (SELECT user_id FROM memberships WHERE id = $1)`, [garson.membershipId, k.A.accountId]);
    expect(await adlar()).not.toContain('Garson Ali');
    await k.db.query(`INSERT INTO pos_staff_pins (id, account_id, membership_id, pin_hash, updated_at) VALUES (gen_random_uuid(), $2, $1, 'x', now())`, [garson.membershipId, k.A.accountId]);
    expect(await adlar()).toContain('Garson Ali');
  });

  it('"erişimi kalsın" denince altı ay sorulmaz; pasif ve ayrılan kişi yazılmaz', async () => {
    await kalsin(k.A, garson.membershipId).expect(200);
    expect(await adlar()).toEqual(['Muhasebeci Ece']);
    expect((await k.izler('member.idle_kept')).map((i) => i.meta.name)).toEqual(['Garson Ali']);
    await k.db.query(`UPDATE member_security SET idle_kept_at = now() - interval '181 days' WHERE membership_id = $1`, [garson.membershipId]);
    expect(await adlar()).toContain('Garson Ali');
    await k.db.query(`UPDATE memberships SET status = 'DISABLED' WHERE id = ANY($1::uuid[])`, [[garson.membershipId, muhasebeci.membershipId]]);
    expect(await liste()).toEqual([]);
  });
});
