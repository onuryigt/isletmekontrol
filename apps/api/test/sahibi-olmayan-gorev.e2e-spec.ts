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

  it('devredilince satır kalkar, yeni kişiye bildirim gider; eski bilgiyle gelen istek 409 alır', async () => {
    const [item] = await list();
    const body = { assigneeId: icerde.membershipId, fromAssigneeId: item.owner.membershipId };
    const r = (await k.api(mudur).patch(`/tasks/${item.id}`).send(body).expect(200)).body;
    expect(r).toMatchObject({ assigneeId: icerde.membershipId, status: 'OPEN' });
    expect(await k.bildirimler(icerde, 'TASK_ASSIGNED')).toHaveLength(2);
    expect((await list()).some((i) => i.id === item.id)).toBe(false);
    expect((await k.api(mudur).patch(`/tasks/${item.id}`).send(body).expect(409)).body.code).toBe('TASK_MOVED');
  });

  it('öteki şubenin müdürü ve öteki hesap satır görmez; personel giremez', async () => {
    const uzak = await k.davet('Şube Müdürü', 'Kadıköy Müdür', [{ branchId: k.sube2 }]);
    expect(await list(uzak)).toEqual([]);
    expect(await list(k.A, { branchId: k.sube2 })).toEqual([]);
    expect((await k.api(k.B, k.B).get('/tasks/stranded').expect(200)).body.items).toEqual([]);
    await k.api(icerde).get('/tasks/stranded').expect(403);
  });
});
