/** Tamamlanacak giriş çıkış kayıtları: dayanak, öneri, kapsam ve üstüne yazmama. */
import { merkezKit, type Kisi, type MerkezKit } from './merkez-kit';

const day = (back: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date(Date.now() - back * 86_400_000));
const at = (d: string, hm: string) => new Date(`${d}T${hm}:00+03:00`);

describe('tamamlanacak giriş çıkış kayıtları', () => {
  let k: MerkezKit;
  let mudur: Kisi;
  let businessId: string;
  let n = 0;
  const D = day(3);
  const kisi = (branchId = k.A.branchId) => k.davet('Personel', `Kişi ${++n}`, [{ branchId }]);
  const gaps = async (p: { token: string }, q: object = {}) => (await k.api(p).get('/attendance/gaps').query({ from: at(day(5), '00:00').toISOString(), to: at(day(1), '00:00').toISOString(), ...q }).expect(200)).body.items as any[];
  const of = async (p: Kisi) => (await gaps(k.A, { membershipId: p.membershipId }))[0];
  const shift = (p: Kisi, from: string, to: string, d = D) => k.db.query(`INSERT INTO shifts (id, account_id, branch_id, membership_id, starts_at, ends_at, created_by_id, updated_at) SELECT gen_random_uuid(), $1, $2, $3, $4, $5, user_id, now() FROM memberships WHERE id = $3`, [k.A.accountId, k.A.branchId, p.membershipId, at(d, from), at(d, to)]);
  const record = async (p: Kisi, from: string, to: string | null = null, d = D) =>
    (await k.db.query(`INSERT INTO attendance_records (id, account_id, branch_id, membership_id, clock_in_at, clock_out_at, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, now()) RETURNING id`, [k.A.accountId, k.A.branchId, p.membershipId, at(d, from), to && at(d, to)])).rows[0].id as string;
  /** Kişinin kasadaki işlemleri; `offline`: sunucuya ertesi gün ulaşmış. */
  const till = async (p: Kisi, times: string[], offline = false, branchId = k.A.branchId) => {
    const ticket = (await k.db.query(`INSERT INTO pos_tickets (id, account_id, business_id, branch_id, number, status, opened_by_name, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, 'OPEN', 'Kasa', now()) RETURNING id`, [k.A.accountId, businessId, branchId, 9000 + ++n])).rows[0].id;
    for (const t of times) await k.db.query(`INSERT INTO pos_ticket_events (id, account_id, ticket_id, type, version_after, membership_id, actor_name, client_at, created_at) VALUES (gen_random_uuid(), $1, $2, 'ADD_ITEMS', 1, $3, 'X', $4, $5)`, [k.A.accountId, ticket, p.membershipId, at(D, t), offline ? at(day(2), '12:00') : at(D, t)]);
  };

  beforeAll(async () => {
    k = await merkezKit('Eksik Kayıt');
    businessId = k.A.businessId;
    mudur = await k.davet('Şube Müdürü', 'Merkez Müdürü', [{ branchId: k.A.branchId }]);
  }, 60_000);
  afterAll(() => k.kapat());

  it('unutulan çıkışa vardiya ve kasadan saat önerir; yazılan çıkışın üstüne ikinci kez yazmaz', async () => {
    const p = await kisi();
    await shift(p, '09:00', '17:00');
    const id = await record(p, '09:04');
    await till(p, ['09:20', '17:25'], true);
    const g = await of(p);
    expect(g).toMatchObject({ kind: 'NO_CLOCK_OUT', recordId: id, till: { count: 2, last: at(D, '17:25').toISOString() }, suggest: { clockOutAt: at(D, '17:25').toISOString(), sure: true, minutes: 501 } });
    const body = { clockOutAt: g.suggest.clockOutAt, reason: 'Unutulan çıkış', onlyIfMissing: true };
    await k.api(k.A).patch(`/attendance/${id}`).send(body).expect(200);
    expect(await of(p)).toBeUndefined();
    await k.api(k.A).patch(`/attendance/${id}`).send({ ...body, clockOutAt: at(D, '20:00').toISOString() }).expect(409).expect((r) => expect(r.body.code).toBe('ATTENDANCE_COMPLETED'));
  });

  it('vardiya yoksa alıştığı süre; hiçbir dayanak yoksa öneri yok', async () => {
    const p = await kisi();
    for (const b of [10, 11, 12, 13, 14]) await record(p, '10:00', '18:10', day(b));
    await record(p, '10:05');
    expect((await of(p)).suggest).toMatchObject({ clockOutAt: at(D, '18:15').toISOString(), sure: true });
    const q = await kisi();
    await record(q, '10:00');
    expect(await of(q)).toMatchObject({ till: null, shift: null, suggest: null });
  });

  it('kasada çalıştığı görülen kayıtsız vardiya çıkar; işlemi olmayan ve başka şubede işlem yapan çıkmaz', async () => {
    const p = await kisi();
    await shift(p, '09:00', '17:00');
    expect(await of(p)).toBeUndefined();
    await till(p, ['09:10', '16:00'], false, k.sube2);
    expect(await of(p)).toBeUndefined();
    await till(p, ['09:15', '12:00', '16:50']);
    const g = await of(p);
    expect(g).toMatchObject({ kind: 'NO_RECORD', recordId: null, till: { count: 3 }, suggest: { clockInAt: at(D, '09:00').toISOString(), clockOutAt: at(D, '17:00').toISOString(), sure: true } });
    await k.api(k.A).post('/attendance').send({ membershipId: p.membershipId, branchId: k.A.branchId, clockInAt: g.suggest.clockInAt, clockOutAt: g.suggest.clockOutAt, reason: 'Unutulan giriş çıkış' }).expect(201);
    expect(await of(p)).toBeUndefined();
  });

  it('girişi unutup çıkarken okutanın tek satırı çıkar, iki saat birden önerilir', async () => {
    for (const scan of ['17:03', '16:55']) {
      const p = await kisi();
      await shift(p, '09:00', '17:00');
      await till(p, ['09:10', '13:00', '16:50']);
      const id = await record(p, scan);
      const mine = await gaps(k.A, { membershipId: p.membershipId });
      expect(mine).toHaveLength(1);
      expect(mine[0]).toMatchObject({ kind: 'NO_CLOCK_OUT', recordId: id, swapped: true, till: { count: 3 }, suggest: { clockInAt: at(D, '09:00').toISOString(), clockOutAt: at(D, scan).toISOString(), sure: true } });
      await k.api(k.A).patch(`/attendance/${id}`).send({ clockInAt: mine[0].suggest.clockInAt, clockOutAt: mine[0].suggest.clockOutAt, reason: 'Çıkışta okutulan giriş', onlyIfMissing: true }).expect(200);
      expect(await gaps(k.A, { membershipId: p.membershipId })).toEqual([]);
    }
  });

  it('vardiya sonunda ya da kasada çalıştıktan sonra yapılan giriş kesin sayılmaz', async () => {
    const late = await kisi();
    await shift(late, '09:00', '17:00');
    await record(late, '16:55');
    expect((await of(late)).suggest?.sure ?? false).toBe(false);
    const noon = await kisi();
    await shift(noon, '09:00', '17:00');
    await till(noon, ['09:10', '10:00', '16:50']);
    await record(noon, '12:00');
    expect(await of(noon)).toMatchObject({ swapped: false, suggest: { clockOutAt: at(D, '17:00').toISOString(), sure: false } });
  });

  it('molaya çıkıp dönüşü okutmayanın çıkarken okuttuğu kesin sayılmaz; başlangıç kasadaki ilk işlemdir', async () => {
    for (const planned of [true, false]) {
      const p = await kisi();
      for (const b of [10, 11, 12, 13, 14]) await record(p, '09:00', '17:00', day(b));
      if (planned) await shift(p, '09:00', '17:00');
      await record(p, '09:00', '13:00');
      await till(p, ['13:40', '15:00', '16:55']);
      await record(p, '17:03');
      expect(await of(p)).toMatchObject({ swapped: true, till: { count: 3 }, suggest: { clockInAt: at(D, '13:40').toISOString(), clockOutAt: at(D, '17:03').toISOString(), sure: false } });
    }
    const quiet = await kisi();
    await shift(quiet, '09:00', '17:00');
    await record(quiet, '09:00', '13:00');
    await record(quiet, '16:55');
    expect((await of(quiet)).suggest?.sure ?? false).toBe(false);
  });

  it('vardiya planlanmayan işletmede kasada çalıştıktan sonraki giriş çıkış sayılır; gerçek sabah girişi etkilenmez', async () => {
    const p = await kisi();
    for (const b of [10, 11, 12, 13, 14]) await record(p, '09:00', '17:00', day(b));
    await till(p, ['09:10', '16:50']);
    await record(p, '17:03');
    expect(await of(p)).toMatchObject({ swapped: true, suggest: { clockInAt: at(D, '09:10').toISOString(), clockOutAt: at(D, '17:03').toISOString(), sure: false } });
    const q = await kisi();
    for (const b of [10, 11, 12, 13, 14]) await record(q, '09:00', '17:00', day(b));
    await record(q, '09:00');
    await till(q, ['09:10', '16:50']);
    expect((await of(q)).suggest).toMatchObject({ clockOutAt: at(D, '17:00').toISOString(), sure: true });
  });

  it('kasada işlemi olmayanın çıkarken okuttuğu alışkanlıkla kesinleşmez; sabah girip çıkışı unutan kesin kalır', async () => {
    const habit = async (from = '09:00', to = '17:00') => {
      const p = await kisi();
      for (const b of [10, 11, 12, 13, 14]) await record(p, from, to, day(b));
      return p;
    };
    // Moladan dönüşü okutmamış, çıkarken okutmuş.
    const back = await habit('09:00', '13:00');
    await record(back, '09:00', '13:00');
    await record(back, '17:03');
    expect(await of(back)).toMatchObject({ till: null, swapped: false, suggest: { sure: false } });
    // Sabah girişi unutmuş, çıkarken okutmuş: saat alıştığı giriş değil.
    const evening = await habit('09:00', '13:00');
    await record(evening, '17:03');
    expect((await of(evening)).suggest.sure).toBe(false);
    // Alıştığı saat uysa da öteki şubedeki vardiyası yeni bitmiş.
    const other = await habit('17:00', '21:00');
    await k.db.query(`INSERT INTO shifts (id, account_id, branch_id, membership_id, starts_at, ends_at, created_by_id, updated_at) SELECT gen_random_uuid(), $1, $2, $3, $4, $5, user_id, now() FROM memberships WHERE id = $3`, [k.A.accountId, k.sube2, other.membershipId, at(D, '09:00'), at(D, '16:00')]);
    await record(other, '17:03');
    expect((await of(other)).suggest.sure).toBe(false);
    // İki ayrı saatte çalışan kişinin ikisi de alıştığı giriştir.
    const both = await habit();
    for (const b of [15, 16, 17]) await record(both, '15:00', '23:00', day(b));
    await record(both, '15:20');
    expect((await of(both)).suggest).toMatchObject({ clockOutAt: at(D, '23:20').toISOString(), sure: true });
    const plain = await habit();
    await record(plain, '09:20');
    expect((await of(plain)).suggest).toMatchObject({ clockOutAt: at(D, '17:20').toISOString(), sure: true });
  });

  it('çıkış okuttuktan hemen sonra kasada iş bitirip moladan dönenin girişi, giriş kalır', async () => {
    const p = await kisi();
    await shift(p, '09:00', '17:00');
    await record(p, '09:00', '13:00');
    await till(p, ['13:01', '13:02']);
    await record(p, '14:00');
    expect(await of(p)).toMatchObject({ swapped: false, suggest: { clockInAt: at(D, '14:00').toISOString(), clockOutAt: at(D, '17:00').toISOString() } });
  });

  it('başka şubede çalışılan vardiya dayanak olarak yazılır, sonunda okutulan kesin sayılmaz', async () => {
    const add = (p: Kisi, from: string) => k.db.query(`INSERT INTO attendance_records (id, account_id, branch_id, membership_id, clock_in_at, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, now())`, [k.A.accountId, k.sube2, p.membershipId, at(D, from)]);
    const [p, q] = [await kisi(), await kisi()];
    for (const x of [p, q]) await shift(x, '09:00', '17:00');
    await add(p, '09:05');
    await add(q, '16:55');
    expect(await of(p)).toMatchObject({ shift: { endsAt: at(D, '17:00').toISOString() }, suggest: { sure: true } });
    expect((await of(q)).suggest?.sure ?? false).toBe(false);
  });

  it('iki yönetici aynı eksik çıkışı aynı anda yazarsa biri yazılır', async () => {
    const p = await kisi();
    const id = await record(p, '09:00');
    const r = await Promise.all(['17:00', '18:00', '19:00'].map((h) => k.api(k.A).patch(`/attendance/${id}`).send({ clockOutAt: at(D, h).toISOString(), reason: 'Unutulan çıkış', onlyIfMissing: true })));
    expect(r.map((x) => x.status).sort()).toEqual([200, 409, 409]);
  });

  it('günde iki vardiyada her işlem kendi vardiyasına sayılır', async () => {
    const p = await kisi();
    await shift(p, '10:00', '14:00');
    await shift(p, '16:00', '21:00');
    await till(p, ['10:05', '14:10', '16:05', '20:50']);
    const mine = await gaps(k.A, { membershipId: p.membershipId });
    expect(mine.map((g) => [g.suggest.clockInAt, g.suggest.clockOutAt])).toEqual([[at(D, '16:00').toISOString(), at(D, '21:00').toISOString()], [at(D, '10:00').toISOString(), at(D, '14:10').toISOString()]]);
  });

  it('ayrılmış ya da şubeden alınmış kişinin eklenemeyecek kaydı önerilmez', async () => {
    const p = await kisi();
    await shift(p, '09:00', '17:00');
    await till(p, ['09:10', '16:50']);
    expect(await of(p)).toBeDefined();
    await k.db.query('UPDATE membership_units SET branch_id = $1 WHERE membership_id = $2', [k.sube2, p.membershipId]);
    expect(await of(p)).toBeUndefined();
  });

  it('aynı kayıt aynı anda iki kez eklenirse biri yazılır; tek harflik neden anlaşılır hata verir', async () => {
    const p = await kisi();
    const body = { membershipId: p.membershipId, branchId: k.A.branchId, clockInAt: at(D, '18:00').toISOString(), clockOutAt: at(D, '23:00').toISOString(), reason: 'Unutulan kayıt' };
    const codes = (await Promise.all([1, 2, 3].map(() => k.api(k.A).post('/attendance').send(body)))).map((r) => r.status).sort();
    expect(codes).toEqual([201, 409, 409]);
    const other = { ...body, clockInAt: at(day(4), '18:00').toISOString(), clockOutAt: at(day(4), '23:00').toISOString() };
    await k.api(k.A).post('/attendance').send({ ...other, reason: 'x' }).expect(400);
    await k.api(k.A).post('/attendance').send({ ...other, reason: undefined, note: 'x' }).expect(201);
  });

  it('kişinin bekleyen düzeltme talebi varsa satır çıkmaz', async () => {
    const p = await kisi();
    const id = await record(p, '09:00');
    expect(await of(p)).toBeDefined();
    await k.db.query(`INSERT INTO attendance_corrections (id, account_id, branch_id, membership_id, attendance_record_id, kind, status, reason, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, 'UPDATE', 'PENDING', 'Unuttum', now())`, [k.A.accountId, k.A.branchId, p.membershipId, id]);
    expect(await of(p)).toBeUndefined();
  });

  it('müdür kendi kaydını ve başka şubeyi görmez; personel giremez; komşu hesap boştur', async () => {
    await record(mudur, '09:00');
    const seen = await gaps(mudur);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.map((g) => g.membershipId)).not.toContain(mudur.membershipId);
    const obur = await k.davet('Şube Müdürü', 'Kadıköy Müdürü', [{ branchId: k.sube2 }]);
    expect((await gaps(obur)).filter((g) => g.branchId !== k.sube2)).toEqual([]);
    await k.api(await kisi()).get('/attendance/gaps').expect(403);
    expect((await k.api(k.B, k.B).get('/attendance/gaps').expect(200)).body.items).toEqual([]);
  });
});
