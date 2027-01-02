/** Gelmeyenin yerine: uygun kişiler, tek kişi yazılması, kapsam ve kopyaya geçmemesi. */
import { WeeklySummaryService } from '../src/workforce/weekly-summary.service';
import { merkezKit, type Kisi, type MerkezKit } from './merkez-kit';

const H = 3_600_000;
// Saat bir kez okunur: dakika test sürerken değişirse beklenen saat, yazılmış vardiyadan kaymasın.
const START = Math.floor(Date.now() / 60_000) * 60_000;
const fromNow = (h: number) => new Date(START + h * H);

describe('gelmeyenin yerine', () => {
  let k: MerkezKit;
  let mudur: Kisi, yok: Kisi, bos: Kisi, dolu: Kisi, icerde: Kisi, uzak: Kisi;
  let vardiya: string;
  const shift = async (p: Kisi, a: number, b: number, branchId = k.A.branchId) =>
    (await k.db.query(`INSERT INTO shifts (id, account_id, branch_id, membership_id, starts_at, ends_at, created_by_id, updated_at) SELECT gen_random_uuid(), $1, $2, $3, $4, $5, user_id, now() FROM memberships WHERE id = $3 RETURNING id`, [k.A.accountId, branchId, p.membershipId, fromNow(a), fromNow(b)])).rows[0].id as string;
  const clockIn = (p: Kisi, h: number) => k.db.query(`INSERT INTO attendance_records (id, account_id, branch_id, membership_id, clock_in_at, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, now())`, [k.A.accountId, k.A.branchId, p.membershipId, fromNow(h)]);
  const cover = (id = vardiya, p: { token: string } = mudur) => k.api(p).get(`/shifts/${id}/cover`);
  const write = (o: any, p: Kisi, extra: object = {}) => k.api(mudur).post('/shifts').send({ branchId: o.branchId, membershipId: p.membershipId, startsAt: o.startsAt, endsAt: o.endsAt, coversShiftId: o.shiftId, allowWarnings: true, ...extra });

  beforeAll(async () => {
    k = await merkezKit('Yerine Kafe');
    mudur = await k.davet('Şube Müdürü', 'Merkez Müdürü', [{ branchId: k.A.branchId }]);
    const kisi = (ad: string, branchId = k.A.branchId) => k.davet('Personel', ad, [{ branchId }]);
    [yok, bos, dolu, icerde, uzak] = [await kisi('Yok Kişi'), await kisi('Boş Kişi'), await kisi('Dolu Kişi'), await kisi('İçerde Kişi'), await kisi('Uzak Kişi', k.sube2)];
    vardiya = await shift(yok, -2, 5);
    await shift(dolu, 1, 6);
    await clockIn(icerde, -6);
    await k.db.query(`UPDATE users SET phone = '+90555' || floor(random() * 8999999 + 1000000)::text WHERE id = (SELECT user_id FROM memberships WHERE id = $1)`, [bos.membershipId]);
  }, 60_000);
  afterAll(() => k.kapat());

  it('engeli olmayanı önerir, içeride olan önce; vardiyası olan ve başka şubede çalışan çıkmaz', async () => {
    const r = (await cover().expect(200)).body;
    expect(r).toMatchObject({ shiftId: vardiya, personName: 'Yok Kişi', short: false, endsAt: fromNow(5).toISOString() });
    expect(new Date(r.startsAt).getTime() % (15 * 60_000)).toBe(0);
    expect(new Date(r.startsAt).getTime()).toBeGreaterThanOrEqual(Date.now() - 60_000);
    const names = r.candidates.map((c: any) => c.personName);
    expect(names[0]).toBe('İçerde Kişi');
    expect(names).toContain('Boş Kişi');
    for (const n of ['Yok Kişi', 'Dolu Kişi', 'Uzak Kişi']) expect(names).not.toContain(n);
    expect(r.candidates.find((c: any) => c.personName === 'Boş Kişi')).toMatchObject({ presence: 'OUT', phone: expect.stringMatching(/^\+90555/) });
    expect(r.candidates[0]).toMatchObject({ presence: 'HERE', phone: null });
  });

  it('en az kişi kuralını bozuyorsa eksik saat yazılır', async () => {
    await k.db.query(`INSERT INTO staffing_rules (id, account_id, branch_id, start_minute, end_minute, min_people, updated_at) VALUES (gen_random_uuid(), $1, $2, 0, 1439, 1, now())`, [k.A.accountId, k.A.branchId]);
    expect((await cover().expect(200)).body.gaps[0]).toMatchObject({ required: 1, before: 1, after: 0 });
  });

  it('başlangıç ileri alınabilir; geçmiş ve çok geç başlangıç sınıra çekilir', async () => {
    const at = async (start: Date) => (await k.api(mudur).get(`/shifts/${vardiya}/cover`).query({ start: start.toISOString() }).expect(200)).body;
    const first = (await cover().expect(200)).body.earliestStart;
    const later = new Date(Date.parse(first) + 45 * 60_000);
    expect(await at(later)).toMatchObject({ startsAt: later.toISOString(), earliestStart: first });
    expect((await at(fromNow(-3))).startsAt).toBe(first);
    expect((await at(fromNow(9))).startsAt).toBe(fromNow(4.5).toISOString());
  });

  it('çıkışını unutan içeride sayılmaz; en çok kişi kuralı gelmeyeni saymaz', async () => {
    const kisi = await k.davet('Personel', 'Unutan Kişi', [{ branchId: k.A.branchId }]);
    await clockIn(kisi, -15);
    await k.db.query(`INSERT INTO staffing_rules (id, account_id, branch_id, start_minute, end_minute, min_people, max_people, updated_at) VALUES (gen_random_uuid(), $1, $2, 0, 1439, 0, 2, now())`, [k.A.accountId, k.A.branchId]);
    const o = (await cover().expect(200)).body;
    expect(o.candidates.filter((c: any) => c.presence === 'HERE').map((c: any) => c.personName)).toEqual(['İçerde Kişi']);
    // Planda Yok Kişi ve Dolu Kişi var; en çok iki kişi.
    expect(o.candidates.find((c: any) => c.personName === 'Boş Kişi').warnings).toEqual([]);
    const w = (await write(o, bos, { allowWarnings: false }).expect(201)).body;
    await k.api(mudur).delete(`/shifts/${w.id}`).expect(200);
    await k.db.query('DELETE FROM staffing_rules WHERE max_people = 2');
  });

  it('içerideki kişi yazılınca gelmiş sayılır: gelmedi listesi, geç kalanlar ve rapor', async () => {
    const o = (await cover().expect(200)).body;
    const w = (await write(o, icerde).expect(201)).body;
    // Saati ilerletmek yerine vardiya biraz önce başlamış gibi yazılır.
    await k.db.query('UPDATE shifts SET starts_at = $2 WHERE id = $1', [w.id, fromNow(-0.5)]);
    const missed = (await k.api(mudur).get('/attendance/missed').expect(200)).body.map((m: any) => m.shiftId);
    expect(missed).toContain(vardiya);
    expect(missed).not.toContain(w.id);
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(fromNow(-0.5));
    const late = (await k.api(mudur).get('/attendance/late').query({ day }).expect(200)).body.rows.find((r: any) => r.shiftId === w.id);
    expect(late.status).toBe('ON_TIME');
    await k.api(mudur).delete(`/shifts/${w.id}`).expect(200);
  });

  it('planlama yetkisi olmayan, öteki şubenin müdürü ve komşu hesap göremez', async () => {
    await cover(vardiya, bos).expect(403);
    const m = await k.davet('Şube Müdürü', 'Öteki Müdür', [{ branchId: k.sube2 }]);
    expect([403, 404]).toContain((await cover(vardiya, m)).status);
    await k.api(k.B, k.B).get(`/shifts/${vardiya}/cover`).expect(404);
  });

  it('kendisi, sonrası ve başka şubenin vardiyası yazılmaz', async () => {
    const o = (await cover().expect(200)).body;
    await write(o, yok).expect(400);
    await write(o, bos, { endsAt: fromNow(7).toISOString() }).expect(400);
    const other = await shift(uzak, -2, 5, k.sube2);
    await write(o, bos, { coversShiftId: other }).expect(404);
    // Pencere açık kalmış: geçmiş saate yazılmaz.
    expect((await write(o, bos, { startsAt: fromNow(-0.4).toISOString() }).expect(409)).body.code).toBe('COVER_START_PAST');
  });

  it('aynı anda iki kişi yazılamaz; yazılan listede görünür, haftayı kopyalayınca geçmez', async () => {
    const o = (await cover().expect(200)).body;
    const both = await Promise.all([write(o, bos), write(o, icerde)]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(both.find((r) => r.status === 409)!.body.code).toBe('SHIFT_COVERED');
    const written = both.find((r) => r.status === 201)!.body;
    expect(written.coversShiftId).toBe(vardiya);
    await cover().expect(409);
    const missed = (await k.api(mudur).get('/attendance/missed').expect(200)).body.find((m: any) => m.shiftId === vardiya);
    expect(missed).toMatchObject({ state: 'NOT_ARRIVED', cover: { personName: written.personName } });
    // Yerine yazılan silinirse yeniden yazılabilir.
    await k.api(mudur).delete(`/shifts/${written.id}`).expect(200);
    await cover().expect(200);
    const again = (await write(o, bos).expect(201)).body;
    const monday = (await k.db.query(`SELECT to_char(date_trunc('week', starts_at AT TIME ZONE 'UTC' AT TIME ZONE 'Europe/Istanbul'), 'YYYY-MM-DD') AS d FROM shifts WHERE id = $1`, [again.id])).rows[0].d as string;
    const next = new Date(Date.parse(`${monday}T00:00:00Z`) + 14 * 24 * H).toISOString().slice(0, 10);
    await k.api(mudur).post('/shift-drafts/copy-week').send({ branchId: k.A.branchId, fromWeek: monday, weekStart: next }).expect((r) => expect([200, 201, 400]).toContain(r.status));
    expect((await k.db.query('SELECT count(*)::int AS n FROM shift_drafts WHERE membership_id = $1', [bos.membershipId])).rows[0].n).toBe(0);
  });

  it('kişi giriş yaptıysa, vardiya başlamadıysa ya da bittiyse yerine yazılmaz', async () => {
    const p = await k.davet('Personel', 'Geç Kişi', [{ branchId: k.A.branchId }]);
    const code = async (id: string) => (await cover(id).expect(409)).body.code;
    expect(await code(await shift(p, 8, 10))).toBe('SHIFT_NOT_STARTED');
    expect(await code(await shift(p, -9, -8))).toBe('SHIFT_ENDED');
    const running = await shift(p, -1, 3);
    await clockIn(p, -0.5);
    expect(await code(running)).toBe('SHIFT_ATTENDED');
  });

  it('haftalık özet ve rapor alıcısı kişiye özel izne uyar', async () => {
    const over = (p: Kisi, izin: string, body: object) => k.api(k.A).put(`/members/${p.membershipId}/permission-overrides/${izin}`).send(body).expect((r) => expect(r.body.message ?? r.status).toBe(200));
    await over(mudur, 'SALES_VIEW', { effect: 'REVOKE' });
    await over(bos, 'SALES_VIEW', { effect: 'GRANT', scope: 'BRANCH', confirmSensitive: true });
    const list = (await k.api(k.A).get('/report-subscriptions/recipients').expect(200)).body as { id: string; canSeeSales: boolean }[];
    expect(list.find((x) => x.id === mudur.membershipId)?.canSeeSales).toBe(false);
    expect(list.find((x) => x.id === bos.membershipId)?.canSeeSales).toBe(true);

    // Haftası yalnız görevden oluşan kişinin görev izni kaldırılınca özet bildirimi gitmez.
    const [a, b] = [await k.davet('Personel', 'Özet A', [{ branchId: k.A.branchId }]), await k.davet('Personel', 'Özet B', [{ branchId: k.A.branchId }])];
    const tue = new Date('2027-03-02T09:00:00+03:00');
    for (const p of [a, b]) await k.db.query(`INSERT INTO tasks (id, account_id, branch_id, assignee_id, title, due_at, created_by_id, updated_at) SELECT gen_random_uuid(), $1, $2, $3, 'Dolap temizliği', '2027-02-24T15:00:00Z', user_id, now() FROM memberships WHERE id = $3`, [k.A.accountId, k.A.branchId, p.membershipId]);
    await over(b, 'TASK_VIEW', { effect: 'REVOKE' });
    await k.app.get(WeeklySummaryService).runAccount(k.A.accountId, tue);
    expect(await k.bildirimler(a, 'WEEKLY_SUMMARY_READY')).toHaveLength(1);
    expect(await k.bildirimler(b, 'WEEKLY_SUMMARY_READY')).toHaveLength(0);
  });
});
