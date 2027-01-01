/** Yıllık 270 saat fazla mesai sınırı: kişi toplamı, kapsam ve eksik çıkış. */
import { Kisi, merkezKit, MerkezKit } from './merkez-kit';
import { istanbulDay } from './saat-kit';

const DAY = 86_400_000;
const geçen = Number(istanbulDay().slice(0, 4)) - 1;

describe('yıllık fazla mesai sınırı', () => {
  let k: MerkezKit;
  let ali: Kisi;
  let ece: Kisi;
  let mudur: Kisi;
  let mudur2: Kisi;

  /** Geçen yılın ilk pazartesisinden `weeks` hafta, pazartesi-cumartesi `hours` saat. */
  async function work(p: Kisi, branchId: string, weeks: number, hours: number, startWeek = 0) {
    const first = Date.parse(`${geçen}-01-01T00:00:00Z`);
    const monday = first + ((8 - (new Date(first).getUTCDay() || 7)) % 7) * DAY;
    const days: string[] = [];
    for (let w = startWeek; w < startWeek + weeks; w++) for (let d = 0; d < 6; d++) days.push(new Date(monday + (w * 7 + d) * DAY + 6 * 3_600_000).toISOString());
    await k.db.query(
      `INSERT INTO attendance_records (id, account_id, branch_id, membership_id, clock_in_at, clock_out_at, updated_at)
       SELECT gen_random_uuid(), $1, $2, $3, t::timestamp, t::timestamp + ($5 || ' hours')::interval, now() FROM unnest($4::text[]) t`,
      [k.A.accountId, branchId, p.membershipId, days, hours],
    );
  }
  const year = (p: { token: string }, q = `?year=${geçen}`) => k.api(p).get(`/overtime/year${q}`);

  beforeAll(async () => {
    k = await merkezKit('Yıl Sınırı');
    ali = await k.davet('Personel', 'Ali Çalışkan', [{ branchId: k.A.branchId }, { branchId: k.sube2 }]);
    ece = await k.davet('Personel', 'Ece Sakin', [{ branchId: k.A.branchId }]);
    mudur = await k.davet('Şube Müdürü', 'Müdür Merkez', [{ branchId: k.A.branchId }]);
    mudur2 = await k.davet('Şube Müdürü', 'Müdür İki', [{ branchId: k.sube2 }]);
    // Haftada 12 saat fazla: 15 hafta merkezde, 10 hafta ikinci şubede = 300 saat.
    await work(ali, k.A.branchId, 15, 9.5);
    await work(ali, k.sube2, 10, 9.5, 15);
    await work(ece, k.A.branchId, 30, 8);
  });
  afterAll(() => k.kapat());

  it('iki şubedeki çalışma kişide toplanır; sınırı aşmayan listelenmez', async () => {
    const res = (await year(k.A).expect(200)).body;
    expect(res).toMatchObject({ year: geçen, limitMinutes: 16200 });
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0]).toMatchObject({ personName: 'Ali Çalışkan', minutes: 300 * 60, level: 'OVER', remainingMinutes: 0, otherPlaces: false, missingClockOuts: 0 });
  });

  it('şube müdürü kişinin toplamını görür, başka şubenin süresi olduğu söylenir; kapsam dışı kişi gelmez', async () => {
    expect((await year(mudur).expect(200)).body.rows[0]).toMatchObject({ minutes: 300 * 60, otherPlaces: true });
    const iki = (await year(mudur2).expect(200)).body;
    expect(iki.rows.map((r: any) => r.personName)).toEqual(['Ali Çalışkan']);
    // Birimi olmayan hesap sahibi her şubede sayılır: sahip, Ali, ikinci müdür.
    expect((await year(k.A, `?year=${geçen}&branchId=${k.sube2}`).expect(200)).body.people).toBe(3);
    expect((await year(k.A, `?year=${geçen}&membershipId=${ece.membershipId}`).expect(200)).body).toMatchObject({ people: 1, rows: [] });
    // Çalışan yalnız kendisini görür.
    expect((await year(ece).expect(200)).body).toMatchObject({ people: 1, rows: [] });
    expect((await year(ali).expect(200)).body).toMatchObject({ people: 1, rows: [{ personName: 'Ali Çalışkan', otherPlaces: false }] });
    expect((await k.api(k.B, k.B).get(`/overtime/year?year=${geçen}`).expect(200)).body.rows).toEqual([]);
  });

  it('ücretsiz mola düşülür, ücretli mola düşülmez', async () => {
    const mola = (paid: boolean) =>
      k.db.query(
        `INSERT INTO attendance_breaks (id, account_id, attendance_record_id, membership_id, started_at, ended_at, paid, limit_minutes, updated_at)
         SELECT gen_random_uuid(), account_id, id, membership_id, clock_in_at + interval '4 hours', clock_in_at + interval '5 hours', $2, 60, now()
           FROM attendance_records WHERE membership_id = $1`,
        [ali.membershipId, paid],
      );
    await mola(true);
    expect((await year(k.A).expect(200)).body.rows[0].minutes).toBe(300 * 60);
    await k.db.query(`DELETE FROM attendance_breaks WHERE membership_id = $1`, [ali.membershipId]);
    await mola(false); // haftada 6 saat: 150 saat
    expect((await year(k.A).expect(200)).body.rows).toEqual([]);
    await k.db.query(`DELETE FROM attendance_breaks WHERE membership_id = $1`, [ali.membershipId]);
  });

  it('çıkışı eksik gün süreye girmez, sayısı söylenir; onaylı bildirimi kanıt sayılır', async () => {
    const son = await k.db.query(
      `UPDATE attendance_records SET clock_out_missing = true WHERE id = (SELECT id FROM attendance_records WHERE membership_id = $1 ORDER BY clock_in_at DESC LIMIT 1) RETURNING id, clock_in_at::date::text AS day`,
      [ali.membershipId],
    );
    expect((await year(k.A).expect(200)).body.rows[0]).toMatchObject({ missingClockOuts: 1, minutes: 300 * 60 - 9.5 * 60 });
    const ekle = (kayit: string | null, minutes: number) =>
      k.db.query(
        `INSERT INTO overtime_records (id, account_id, branch_id, membership_id, attendance_record_id, work_date, declared_minutes, approved_minutes, status, updated_at)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5::date, $6, $6, 'APPROVED', now())`,
        [k.A.accountId, k.sube2, ali.membershipId, kayit, son.rows[0].day, minutes],
      );
    await ekle(son.rows[0].id, 720);
    expect((await year(k.A).expect(200)).body.rows[0].minutes).toBe(300 * 60);
    // Çıkışı tamam kayda bağlı bildirim süreyi ikinci kez saydırmaz.
    await k.db.query(`UPDATE attendance_records SET clock_out_missing = false WHERE id = $1`, [son.rows[0].id]);
    await k.db.query(`UPDATE overtime_records SET approved_minutes = 900 WHERE membership_id = $1`, [ali.membershipId]);
    expect((await year(k.A).expect(200)).body.rows[0].minutes).toBe(300 * 60);
  });

  it('onay kutusunda karar bekleyen kişinin sınırı uyarı olarak yazılır; öteki kişide uyarı yoktur', async () => {
    // Bir kayıt en çok 16 saattir.
    const ekle = (p: Kisi, minutes: number, status: string, times = 1) =>
      k.db.query(
        `INSERT INTO overtime_records (id, account_id, branch_id, membership_id, work_date, declared_minutes, approved_minutes, status, updated_at)
         SELECT gen_random_uuid(), $1, $2, $3, $4::date, $5::int, CASE WHEN $6 = 'APPROVED' THEN $5::int END, $6::"OvertimeStatus", now() FROM generate_series(1, $7::int)`,
        [k.A.accountId, k.A.branchId, p.membershipId, `${geçen + 1}-01-01`, minutes, status, times],
      );
    await ekle(ali, 960, 'APPROVED', 15);
    await ekle(ali, 60, 'PENDING');
    await ekle(ece, 60, 'PENDING');
    const uyari = async () => new Map((await k.api(mudur).get('/approvals?tab=overtime').expect(200)).body.items.map((i: any) => [i.personName, i.warning]));
    let w = await uyari();
    expect(w.get('Ali Çalışkan')).toBe('Bu yılki fazla mesaisi 240 sa; yıllık 270 saatlik yasal sınıra 30 sa kaldı.');
    expect(w.get('Ece Sakin')).toBeNull();
    await ekle(ali, 930, 'APPROVED', 2);
    w = await uyari();
    expect(w.get('Ali Çalışkan')).toBe('Bu yılki fazla mesaisi 271 sa; yıllık 270 saatlik yasal sınır aşıldı.');
  });

  it('bu yıl ve geçen yıl dışında yıl istenemez', async () => {
    await year(k.A, `?year=${geçen + 2}`).expect(400);
    await year(k.A, `?year=${geçen - 1}`).expect(400);
    expect((await year(k.A, '').expect(200)).body).toMatchObject({ year: geçen + 1, currentYear: geçen + 1 });
  });
});
