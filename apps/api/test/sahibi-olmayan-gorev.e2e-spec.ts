/** Sahibi bugün olmayan görevler: neden, öneri, devretme, kapsam ve hesap ayrımı. */
import { type Kisi, merkezKit, type MerkezKit } from './merkez-kit';
import { zoneAt } from './saat-kit';

describe('sahibi bugün olmayan görevler', () => {
  let k: MerkezKit;
  let zone: string;
  let mudur: Kisi;
  let icerde: Kisi;
  const h = (n: number) => new Date(Date.now() + n * 3_600_000);
  const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(new Date());
  const kisi = (ad: string, branchId = k.A.branchId) => k.davet('Personel', ad, [{ branchId }]);
  const gorev = async (p: Kisi, title: string, due = h(3)) => (await k.api(k.A).post('/tasks').send({ branchId: k.A.branchId, title, assigneeId: p.membershipId, dueAt: due.toISOString() }).expect(201)).body.id as string;
  const list = async (p: { token: string } = k.A, q: object = {}) => (await k.api(p).get('/tasks/stranded').query(q).expect(200)).body.items as any[];
  const shift = (p: Kisi, a: Date, b: Date) => k.db.query(`INSERT INTO shifts (id, account_id, branch_id, membership_id, starts_at, ends_at, created_by_id, updated_at) SELECT gen_random_uuid(), $1, $2, $3, $4, $5, user_id, now() FROM memberships WHERE id = $3`, [k.A.accountId, k.A.branchId, p.membershipId, a, b]);
  const record = (p: Kisi, a: Date, b: Date | null = null) => k.db.query(`INSERT INTO attendance_records (id, account_id, branch_id, membership_id, clock_in_at, clock_out_at, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, now())`, [k.A.accountId, k.A.branchId, p.membershipId, a, b]);

  beforeAll(async () => {
    k = await merkezKit('Sahipsiz');
    // Yerel saat öğlen olsun: gün sınırı sonucu değiştirmesin.
    zone = zoneAt(12).name;
    await k.db.query('UPDATE branches SET timezone = $2 WHERE account_id = $1', [k.A.accountId, zone]);
    mudur = await k.davet('Şube Müdürü', 'Merkez Müdür', [{ branchId: k.A.branchId }]);
    icerde = await kisi('İçeride Olan');
    await record(icerde, h(-2));
    await shift(icerde, h(-2), h(5));
  }, 60_000);
  afterAll(() => k.kapat());

  it('izinli, gelmemiş, çıkmış ve vardiyasız kişinin görevi nedeniyle çıkar; içeridekininki çıkmaz', async () => {
    const [izinli, gelmedi, cikti, bos] = [await kisi('İzinli'), await kisi('Gelmedi'), await kisi('Çıktı'), await kisi('Boş')];
    await k.db.query(`INSERT INTO leave_requests (id, account_id, membership_id, type, start_date, end_date, status, updated_at) VALUES (gen_random_uuid(), $1, $2, 'ANNUAL', $3, $3, 'APPROVED', now())`, [k.A.accountId, izinli.membershipId, today()]);
    await shift(gelmedi, h(-1), h(5));
    await record(cikti, h(-4), h(-1));
    for (const [p, t] of [[izinli, 'A'], [gelmedi, 'B'], [cikti, 'C'], [bos, 'D'], [icerde, 'E']] as const) await gorev(p, `Görev ${t}`);
    await gorev(bos, 'Yarının işi', h(26));
    const items = await list(mudur);
    expect(items.map((i) => [i.title, i.reason.kind]).sort()).toEqual([['Görev A', 'LEAVE'], ['Görev B', 'NO_SHOW'], ['Görev C', 'OUT'], ['Görev D', 'OFF']]);
    expect(items[0].takeovers).toEqual([{ membershipId: icerde.membershipId, personName: 'İçeride Olan', presence: 'HERE', startsAt: null, openTasks: 1 }]);
  });

  it('dünkü vardiyası gece bitmiş, gece çıkmış, vardiyaya yazılmayan ve saatlik izinli kişi yanlış nedenle çıkmaz', async () => {
    const [gece, kapanis, yonetici, saatlik, unutan] = [await kisi('Gece'), await kisi('Kapanış'), await kisi('Yönetici'), await kisi('Saatlik'), await kisi('Unutan')];
    const d = (await k.db.query(`SELECT (date_trunc('day', now() AT TIME ZONE $1) AT TIME ZONE $1) AS t`, [zone])).rows[0].t as Date;
    const at = (hour: number) => new Date(d.getTime() + hour * 3_600_000);
    // Vardiyası 00.30'da bitti, 23.54'te çıktı: bugün gelmemiş değil, vardiyası yok.
    await shift(gece, at(-7), at(0.5));
    await record(gece, at(-7), at(-0.1));
    // Vardiya planına yazılmamış kapanışçı 02.02'de çıktı.
    await record(kapanis, at(-6), at(2.03));
    await k.db.query('UPDATE memberships SET shift_enabled = false WHERE id = ANY($1)', [[kapanis.membershipId, yonetici.membershipId]]);
    await shift(saatlik, h(-1), h(5));
    await k.db.query(`INSERT INTO leave_requests (id, account_id, membership_id, type, start_date, end_date, start_minute, end_minute, status, updated_at) VALUES (gen_random_uuid(), $1, $2, 'ANNUAL', $3, $3, 540, 1020, 'APPROVED', now())`, [k.A.accountId, saatlik.membershipId, today()]);
    await shift(unutan, h(-3), h(5));
    await k.db.query(`INSERT INTO attendance_records (id, account_id, branch_id, membership_id, clock_in_at, clock_out_at, clock_out_missing, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, $4, true, now())`, [k.A.accountId, k.A.branchId, unutan.membershipId, h(-3)]);
    for (const p of [gece, kapanis, yonetici, saatlik, unutan]) await gorev(p, `Yeni ${p.membershipId}`);
    const mine = (await list()).filter((i) => i.title.startsWith('Yeni'));
    expect(mine.map((i) => [i.owner.personName, i.reason.kind])).toEqual([['Gece', 'OFF']]);
  });

  it('gece yarısını geçen kapanış görevi akşamdan görünür; aynı görevi almış kişiye devret denmez', async () => {
    const p = await kisi('Kapatan');
    const gece = new Date((await k.db.query(`SELECT ((date_trunc('day', now() AT TIME ZONE $1) + interval '1 day') AT TIME ZONE $1) AS t`, [zone])).rows[0].t.getTime() + 30 * 60_000);
    const id = await gorev(p, 'Kasayı kapat', gece);
    const find = async () => (await list()).find((i) => i.id === id);
    expect((await find()).takeovers.map((t: any) => t.membershipId)).toEqual([icerde.membershipId]);
    const same = await gorev(icerde, 'Kasayı kapat', gece);
    await k.db.query('UPDATE tasks SET group_id = $2 WHERE id = ANY($1)', [[id, same], id]);
    expect((await find()).takeovers).toEqual([]);
  });

  it('devredilince satır kalkar, yeni kişiye bildirim gider; eski bilgiyle gelen istek 409 alır', async () => {
    const [item] = await list();
    const body = { assigneeId: icerde.membershipId, fromAssigneeId: item.owner.membershipId };
    const r = (await k.api(mudur).patch(`/tasks/${item.id}`).send(body).expect(200)).body;
    expect(r).toMatchObject({ assigneeId: icerde.membershipId, status: 'OPEN' });
    expect(await k.bildirimler(icerde, 'TASK_ASSIGNED')).toHaveLength(3);
    expect((await list()).some((i) => i.id === item.id)).toBe(false);
    expect((await k.api(mudur).patch(`/tasks/${item.id}`).send(body).expect(409)).body.code).toBe('TASK_MOVED');
  });

  it('gece yarısından sonra: dün izinli olan gelmemiş sayılmaz; yeni çıkan kapanışçının bu akşamki işi sahipsiz değildir', async () => {
    const gece = zoneAt(1);
    await k.db.query('UPDATE branches SET timezone = $2 WHERE account_id = $1', [k.A.accountId, gece.name]);
    const [dunIzinli, kapanisci] = [await kisi('Dün İzinli'), await kisi('Kapanışçı')];
    await k.db.query('UPDATE memberships SET shift_enabled = false WHERE id = $1', [kapanisci.membershipId]);
    await k.db.query(`INSERT INTO leave_requests (id, account_id, membership_id, type, start_date, end_date, status, updated_at) VALUES (gen_random_uuid(), $1, $2, 'ANNUAL', $3, $3, 'APPROVED', now())`, [k.A.accountId, dunIzinli.membershipId, gece.day(1)]);
    await shift(dunIzinli, h(-3), h(4));
    await record(kapanisci, h(-8), h(-0.5));
    await gorev(dunIzinli, 'Gece izinli', h(1));
    await gorev(kapanisci, 'Gece bu gecenin', h(1));
    await gorev(kapanisci, 'Gece akşamın', h(18));
    const mine = (await list()).filter((i) => i.title.startsWith('Gece '));
    expect(mine.map((i) => [i.title, i.reason.kind, i.reason.until ?? null]).sort()).toEqual([['Gece bu gecenin', 'OUT', null], ['Gece izinli', 'LEAVE', gece.day(1)]]);
    await k.db.query('UPDATE branches SET timezone = $2 WHERE account_id = $1', [k.A.accountId, zone]);
  });

  it('gece çalışıp sabah çıkan kişinin sabaha yazılı işi çıkar, akşamki işi çıkmaz', async () => {
    const sabah = zoneAt(7);
    await k.db.query('UPDATE branches SET timezone = $2 WHERE account_id = $1', [k.A.accountId, sabah.name]);
    const gececi = await kisi('Gececi');
    await k.db.query('UPDATE memberships SET shift_enabled = false WHERE id = $1', [gececi.membershipId]);
    await record(gececi, h(-9), h(-1));
    await gorev(gececi, 'Sabah sayımı', h(0.9));
    await gorev(gececi, 'Sabah gecikmiş', h(0.5));
    await k.db.query(`UPDATE tasks SET due_at = $2 WHERE account_id = $1 AND title = 'Sabah gecikmiş'`, [k.A.accountId, h(-0.1)]);
    await gorev(gececi, 'Sabah değil akşam', h(10));
    expect((await list()).filter((i) => i.title.startsWith('Sabah')).map((i) => [i.title, i.reason.kind]).sort()).toEqual([['Sabah gecikmiş', 'OUT'], ['Sabah sayımı', 'OUT']]);
    await k.db.query('UPDATE branches SET timezone = $2 WHERE account_id = $1', [k.A.accountId, zone]);
  });

  it('öteki şubenin müdürü ve öteki hesap satır görmez; personel giremez', async () => {
    const uzak = await k.davet('Şube Müdürü', 'Kadıköy Müdür', [{ branchId: k.sube2 }]);
    expect(await list(uzak)).toEqual([]);
    expect(await list(k.A, { branchId: k.sube2 })).toEqual([]);
    expect((await k.api(k.B, k.B).get('/tasks/stranded').expect(200)).body.items).toEqual([]);
    await k.api(icerde).get('/tasks/stranded').expect(403);
  });
});
