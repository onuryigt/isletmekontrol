/** Dönem bittikten sonra onaylanan görev: önceki dönemin primi ve değerlendirme kuyruğu. */
import { BonusService } from '../src/bonus/bonus.service';
import { PrismaService } from '../src/db/prisma.service';
import { RemindersService } from '../src/notices/reminders.service';
import { Kisi, merkezKit, MerkezKit } from './merkez-kit';

const GUN = 86_400_000;

describe('geç onaylanan görev', () => {
  let k: MerkezKit;
  let ali: Kisi;
  let mudur: Kisi;
  let yonetici: Kisi;
  let planId: string;
  /** Şube görevi önceki ayın son günü öğlen (İstanbul) gönderdi. */
  const [yil, ay] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date()).split('-').map(Number);
  const gonderim = new Date(Date.UTC(yil, ay - 1, 0, 9));
  const gun = gonderim.toISOString().slice(0, 10);

  const gonder = async (title: string, an: Date | null) => {
    const id = (await k.api(k.A).post('/tasks').send({ branchId: k.A.branchId, title, approvalRequired: true }).expect(201)).body.id as string;
    await k.api(ali).post(`/tasks/${id}/complete`).send({ done: true }).expect(201);
    if (an) await k.db.query('UPDATE tasks SET submitted_at = $2, created_at = $2 WHERE id = $1', [id, an]);
    return id;
  };
  const onayla = async (id: string) => {
    const r = (await k.api(yonetici).post(`/tasks/${id}/approve`).expect(200)).body;
    await k.app.get(PrismaService).settleBackground();
    return r;
  };
  const sonuc = async (day?: string) => {
    const r = (await k.api(k.A).get(`/bonus/plans/${planId}/results`).query(day ? { day } : {}).expect(200)).body;
    return { ...r, ali: r.members.find((m: any) => m.membershipId === ali.membershipId) };
  };

  beforeAll(async () => {
    k = await merkezKit('Geç Onay');
    ali = await k.davet('Personel', 'Ali Görev', [{ branchId: k.A.branchId }]);
    mudur = await k.davet('Şube Müdürü', 'Müdür Merkez', [{ branchId: k.A.branchId }]);
    yonetici = await k.davet('İşletme Yöneticisi', 'Yeliz Yönetici', [{ businessId: k.A.businessId }]);
    await k.api(k.A).put('/modules/BONUS').send({ enabled: true }).expect(200);
    planId = (
      await k.api(k.A).post('/bonus/plans').send({
        businessId: k.A.businessId, branchId: k.A.branchId, name: 'Görev puanı', kind: 'POINTS', period: 'MONTHLY', attribution: 'SHIFT', pointsPerTask: 10,
        rewards: [{ points: 10, label: 'Kahve' }, { points: 20, label: 'Tatlı' }],
      }).expect(201)
    ).body.id;
  });
  afterAll(() => k.kapat());

  it('biten dönemde onay bekleyen puan görünür; onayla o aya yazılır ve kazandığı ödül yöneticiye bildirilir', async () => {
    const [a, b, c] = [await gonder('Vitrin', gonderim), await gonder('Depo', gonderim), await gonder('Kasa önü', gonderim)];
    let r = await sonuc(gun);
    expect(r.period.ended).toBe(true);
    expect(r.ali).toMatchObject({ taskPoints: 0, pendingTaskPoints: 30, rewardsEarned: [] });
    expect(r.totals).toMatchObject({ rewardsEarned: 0, pendingTaskPoints: 30 });
    const kendi = (await k.api(ali).get('/bonus/my').expect(200)).body.plans[0];
    expect(kendi.current).toMatchObject({ pendingTaskPoints: 0 });
    expect(kendi.history[0]).toMatchObject({ taskPoints: 0, pendingTaskPoints: 30 });

    await onayla(a);
    r = await sonuc(gun);
    expect(r.ali).toMatchObject({ taskPoints: 10, pendingTaskPoints: 20, rewardsEarned: [{ points: 10, label: 'Kahve' }] });
    expect((await sonuc()).ali).toMatchObject({ taskPoints: 0, pendingTaskPoints: 0 });
    const haber = ['Geç onaylanan görev ödül kazandırdı: Ali Görev'];
    for (const p of [k.A, yonetici]) expect(await k.bildirimler(p, 'TASK_LATE_REWARD')).toEqual(haber);
    for (const p of [ali, mudur]) expect(await k.bildirimler(p, 'TASK_LATE_REWARD')).toEqual([]);

    // Verilen ödül kalır; yeni eşik ayrıca bildirilir ve ayrıca verilir.
    const ode = (rewardPoints: number) => k.api(k.A).post('/bonus/payouts').send({ planId, membershipId: ali.membershipId, periodStart: r.period.start, rewardPoints });
    await ode(10).expect(201);
    await ode(20).expect(400);
    await onayla(b);
    expect(await k.bildirimler(yonetici, 'TASK_LATE_REWARD')).toEqual([...haber, ...haber]);
    await ode(20).expect(201);
    // Yeni ödül kazandırmayan onay haber vermez.
    await onayla(c);
    expect(await k.bildirimler(yonetici, 'TASK_LATE_REWARD')).toHaveLength(2);
    expect((await sonuc(gun)).ali).toMatchObject({ taskPoints: 30, pendingTaskPoints: 0 });
  });

  it('süren dönemin onayı haber vermez; geri çekilen görev beklemez', async () => {
    const once = (await k.bildirimler(yonetici, 'TASK_LATE_REWARD')).length;
    const [a, b] = [await gonder('Bugün', null), await gonder('Vazgeçilen', null)];
    expect((await sonuc()).ali).toMatchObject({ taskPoints: 0, pendingTaskPoints: 20 });
    await onayla(a);
    await k.api(ali).post(`/tasks/${b}/complete`).send({ done: false }).expect(201);
    expect((await sonuc()).ali).toMatchObject({ taskPoints: 10, pendingTaskPoints: 0 });
    expect(await k.bildirimler(yonetici, 'TASK_LATE_REWARD')).toHaveLength(once);
  });

  it('değerlendirme süresi onaydan başlar; çok geç onaylanan görev de kuyruğa düşer', async () => {
    const kuyruk = async () => (await k.api(k.A).get('/tasks/review-queue').expect(200)).body;
    const geciken = async () => (await k.api(k.A).get('/tasks/overdue').expect(200)).body.lateReviews as number;
    const once = { late: (await kuyruk()).summary.late, geciken: await geciken() };
    const [yeni, eski] = [await gonder('Beş gün bekleyen', new Date(Date.now() - 5 * GUN)), await gonder('Kırk gün bekleyen', new Date(Date.now() - 40 * GUN))];
    expect(await onayla(yeni)).toMatchObject({ status: 'DONE', reviewPending: true, waitingHours: 0 });
    await onayla(eski);
    let q = await kuyruk();
    expect(q.tasks.filter((x: any) => [yeni, eski].includes(x.id)).map((x: any) => [x.id, x.waitingHours])).toEqual([[yeni, 0], [eski, 0]]);
    expect([q.summary.late, await geciken()]).toEqual([once.late, once.geciken]);

    // Onaydan iki gün sonra değerlendirme gerçekten gecikir.
    await k.db.query('UPDATE tasks SET approved_at = $2 WHERE id = $1', [yeni, new Date(Date.now() - 49 * 3_600_000)]);
    q = await kuyruk();
    expect(q.tasks[0]).toMatchObject({ id: yeni, waitingHours: 49 });
    expect([q.summary.late, await geciken()]).toEqual([once.late + 1, once.geciken + 1]);

    const reminders = k.app.get(RemindersService);
    const aksam = new Date();
    aksam.setUTCHours(18, 0, 0, 0);
    await k.db.query("UPDATE tasks SET rating = 5 WHERE account_id = $1 AND status = 'DONE' AND id <> $2", [k.A.accountId, eski]);
    await reminders.runAccount(k.A.accountId, aksam);
    expect((await k.bildirimler(yonetici, 'TASK_DIGEST')).filter((x) => x.includes('değerlendirme'))).toEqual([]);
  });

  it('aynı anda onaylanan iki görevin geçtiği hiçbir ödül eşiği bildirimsiz kalmaz', async () => {
    const veli = await k.davet('Personel', 'Veli Görev', [{ branchId: k.A.branchId }]);
    const idler: string[] = [];
    for (const title of ['Teras', 'Mutfak']) {
      const id = (await k.api(k.A).post('/tasks').send({ branchId: k.A.branchId, title, approvalRequired: true }).expect(201)).body.id as string;
      await k.api(veli).post(`/tasks/${id}/complete`).send({ done: true }).expect(201);
      await k.db.query('UPDATE tasks SET submitted_at = $2, created_at = $2 WHERE id = $1', [id, gonderim]);
      idler.push(id);
    }
    // Hesap, iki onay da kaydedildikten sonra çalışır.
    const bonus = k.app.get(BonusService);
    const asil = bonus.lateTaskApproved.bind(bonus);
    let ac!: () => void;
    const kapi = new Promise<void>((r) => (ac = r));
    const casus = jest.spyOn(bonus, 'lateTaskApproved').mockImplementation(async (...a) => (await kapi, asil(...a)));
    try {
      for (const id of idler) await k.api(yonetici).post(`/tasks/${id}/approve`).expect(200);
      ac();
      await k.app.get(PrismaService).settleBackground();
    } finally {
      casus.mockRestore();
    }
    const govde = (await k.db.query(`SELECT body FROM notifications WHERE account_id = $1 AND kind = 'TASK_LATE_REWARD' AND membership_id = $2 AND title LIKE '%Veli%'`, [k.A.accountId, yonetici.membershipId])).rows.map((x) => x.body).join(' | ');
    expect(govde).toContain('Kahve');
    expect(govde).toContain('Tatlı');
  });
});
