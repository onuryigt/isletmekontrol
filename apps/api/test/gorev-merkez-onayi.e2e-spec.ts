/** Merkez onayı isteyen görev: şube bitirince bekler, merkez onaylayınca kapanır (isletme-90). */
import { Kisi, merkezKit, MerkezKit } from './merkez-kit';

const saat = (n: number) => new Date(Date.now() + n * 3_600_000).toISOString();
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

describe('görevde merkez onayı', () => {
  let k: MerkezKit;
  let ali: Kisi;
  let mudur: Kisi;
  let mudur2: Kisi;
  let yonetici: Kisi;

  const ac = async (ekstra: object = {}, kim: { token: string } = k.A) =>
    (await k.api(kim).post('/tasks').send({ branchId: k.A.branchId, title: 'Vitrini yenile', dueAt: saat(5), approvalRequired: true, ...ekstra }).expect(201)).body;
  const gorev = async (p: { token: string }, id: string) => (await k.api(p).get(`/tasks/${id}`).expect(200)).body;
  const bitir = (p: { token: string }, id: string, body: object = { done: true }) => k.api(p).post(`/tasks/${id}/complete`).send(body);
  const onayla = (p: { token: string }, id: string) => k.api(p).post(`/tasks/${id}/approve`);
  const iade = (p: { token: string }, id: string, body: object = { reason: 'Fiyat etiketi eksik' }) => k.api(p).post(`/tasks/${id}/return`).send(body);

  beforeAll(async () => {
    k = await merkezKit('Onay Kafe');
    ali = await k.davet('Personel', 'Ali Görev', [{ branchId: k.A.branchId }]);
    mudur = await k.davet('Şube Müdürü', 'Müdür Merkez', [{ branchId: k.A.branchId }]);
    mudur2 = await k.davet('Şube Müdürü', 'Müdür Kadıköy', [{ branchId: k.sube2 }]);
    yonetici = await k.davet('İşletme Yöneticisi', 'Yeliz Yönetici', [{ businessId: k.A.businessId }]);
  });
  afterAll(() => k.kapat());

  it('şube bitirince beklemeye geçer, merkez onaylayınca kapanır; tamamlanma anı şubenin bitirdiği andır', async () => {
    const g = await ac({ noteRequired: true });
    expect(g).toMatchObject({ approvalRequired: true, awaitingApproval: false, status: 'OPEN', canApprove: false });
    // Tamamlama koşulları gönderirken aranır.
    await bitir(ali, g.id).expect(400);
    expect((await onayla(yonetici, g.id).expect(409)).body.code).toBe('TASK_NOT_SUBMITTED');
    const b = (await bitir(ali, g.id, { done: true, note: 'Vitrin hazır' }).expect(201)).body;
    expect(b).toMatchObject({ status: 'OPEN', awaitingApproval: true, submittedByName: 'Ali Görev', completionNote: 'Vitrin hazır', completedAt: null, canComplete: false, canWithdraw: true, canApprove: false });
    expect(await k.bildirimler(yonetici, 'TASK_COMPLETED')).toEqual(['Görev onayınızı bekliyor: Vitrini yenile']);
    // Tekrarlanan istek gönderim anını değiştirmez.
    expect((await bitir(ali, g.id).expect(201)).body.submittedAt).toBe(b.submittedAt);
    // Şube müdürü kendi şubesinin işini onaylayamaz.
    await onayla(mudur, g.id).expect(403);
    await onayla(ali, g.id).expect(403);
    await onayla(mudur2, g.id).expect(404);
    await k.api(k.B, k.B).post(`/tasks/${g.id}/approve`).expect(404);
    const kuyruk = (await k.api(yonetici).get('/tasks/approval-queue').expect(200)).body.tasks;
    expect(kuyruk.map((x: any) => [x.id, x.canApprove])).toEqual([[g.id, true]]);
    expect((await k.api(mudur).get('/tasks/approval-queue').expect(200)).body.tasks).toEqual([]);

    const o = (await onayla(yonetici, g.id).expect(200)).body;
    expect(o).toMatchObject({ status: 'DONE', awaitingApproval: false, completedAt: b.submittedAt, completedByName: 'Ali Görev', approvedByName: 'Yeliz Yönetici', onTime: true });
    expect(await k.bildirimler(ali, 'TASK_REVIEWED')).toEqual(['Göreviniz onaylandı: Vitrini yenile']);
    expect((await k.izler('task.approved')).map((x) => x.entityId)).toEqual([g.id]);
    expect((await onayla(yonetici, g.id).expect(409)).body.code).toBe('TASK_NOT_SUBMITTED');
    // Onaylanan görevi şube yeniden açamaz; merkez açar ve onay düşer.
    await bitir(mudur, g.id, { done: false }).expect(403);
    expect((await bitir(yonetici, g.id, { done: false }).expect(201)).body).toMatchObject({ status: 'OPEN', awaitingApproval: false, approvedAt: null });
  });

  it('geri gönderilen görev gerekçesiyle şubeye döner ve yeniden gönderilir', async () => {
    const g = await ac({ title: 'Menü panosu' });
    await bitir(ali, g.id).expect(201);
    await iade(yonetici, g.id, {}).expect(400);
    await iade(mudur, g.id).expect(403);
    const r = (await iade(yonetici, g.id).expect(200)).body;
    expect(r).toMatchObject({ status: 'OPEN', awaitingApproval: false, returned: { reason: 'Fiyat etiketi eksik', byName: 'Yeliz Yönetici' } });
    expect(await k.bildirimler(ali, 'TASK_ASSIGNED')).toContain('Göreviniz geri gönderildi: Menü panosu');
    expect((await k.izler('task.returned'))[0].meta).toMatchObject({ reason: 'Fiyat etiketi eksik' });
    expect((await gorev(ali, g.id)).canComplete).toBe(true);
    await bitir(ali, g.id).expect(201);
    await onayla(k.A, g.id).expect(200);
  });

  it('beklerken görev kilitlidir; gönderen geri çekebilir', async () => {
    const g = await ac({ title: 'Depo', checklist: [{ text: 'Raf' }] });
    const f = (await k.api(ali).post(`/tasks/${g.id}/photos`).attach('photo', PNG, 'f.png').expect(201)).body.photos[0].id;
    await bitir(ali, g.id).expect(201);
    const kilit = async (r: any) => expect((await r.expect(409)).body.code).toBe('TASK_AWAITING_APPROVAL');
    await kilit(k.api(ali).post(`/tasks/${g.id}/photos`).attach('photo', PNG, 'f.png'));
    await kilit(k.api(ali).delete(`/tasks/${g.id}/photos/${f}`));
    await kilit(k.api(ali).post(`/tasks/${g.id}/checklist/0`).send({ done: true }));
    await kilit(k.api(ali).post(`/tasks/${g.id}/start`).send({}));
    await kilit(k.api(yonetici).patch(`/tasks/${g.id}`).send({ approvalRequired: false }));
    expect((await bitir(ali, g.id, { done: false }).expect(201)).body).toMatchObject({ awaitingApproval: false, canComplete: true });
    await k.api(ali).post(`/tasks/${g.id}/checklist/0`).send({ done: true }).expect(201);
  });

  it('gönderen kendi işini onaylayamaz', async () => {
    const g = await ac({ title: 'Kendi işim' });
    await bitir(yonetici, g.id).expect(201);
    expect((await onayla(yonetici, g.id).expect(403)).body.code).toBe('TASK_OWN_SUBMISSION');
    await iade(yonetici, g.id).expect(403);
    await onayla(k.A, g.id).expect(200);
  });

  it('onay koşulunu ve görevin tanımını yalnız merkez belirler', async () => {
    await k.api(mudur).post('/tasks').send({ branchId: k.A.branchId, title: 'Şube işi', approvalRequired: true }).expect(403);
    const g = await ac({ title: 'Tanım', description: 'Eski', checklist: [{ text: 'Bir' }] });
    const degis = (body: object, kim: { token: string } = mudur) => k.api(kim).patch(`/tasks/${g.id}`).send(body);
    for (const body of [{ approvalRequired: false }, { title: 'Başka' }, { description: 'Yeni' }, { dueAt: saat(50) }, { photoRequired: true }, { checklist: [{ text: 'İki' }] }]) {
      expect((await degis(body).expect(403)).body.code).toBe('TASK_HQ_ONLY');
    }
    await k.api(mudur).delete(`/tasks/${g.id}`).expect(403);
    // Bugünkü ekran bütün alanları aynı değerle gönderir: kişi ataması çalışır.
    const m = (await gorev(mudur, g.id)) as any;
    expect((await degis({ title: m.title, description: m.description, dueAt: m.dueAt, photoRequired: false, noteRequired: false, checklist: m.checklist.map((c: any) => ({ id: c.id, text: c.text, done: c.done })), assigneeId: ali.membershipId }).expect(200)).body.assigneeName).toBe('Ali Görev');
    expect((await degis({ approvalRequired: false, title: 'Başka' }, yonetici).expect(200)).body).toMatchObject({ approvalRequired: false, title: 'Başka' });
    expect((await k.izler('task.approval_changed')).filter((x) => x.entityId === g.id).map((x) => x.meta.required)).toEqual([false]);
    // Onaysız görev bugünkü gibi hemen kapanır.
    expect((await bitir(ali, g.id).expect(201)).body.status).toBe('DONE');
    await degis({ approvalRequired: true }, yonetici).expect(409);
  });

  it('bekleyen görev gecikmiş sayılmaz ve hatırlatılmaz', async () => {
    const g = await ac({ title: 'Geç onay', assigneeId: ali.membershipId, dueAt: saat(1) });
    await bitir(ali, g.id).expect(201);
    await k.db.query(`UPDATE tasks SET due_at = now() - interval '2 hours', submitted_at = now() - interval '3 hours' WHERE id = $1`, [g.id]);
    expect((await gorev(ali, g.id)).overdueHours).toBeNull();
    expect((await k.api(yonetici).get('/tasks/overdue').expect(200)).body.tasks.map((x: any) => x.id)).not.toContain(g.id);
    await k.api(yonetici).post(`/tasks/${g.id}/remind`).expect(409);
    const gun = (await k.api(yonetici).get('/tasks/day').expect(200)).body;
    expect(gun).toMatchObject({ acceptsApproval: true });
    expect(gun.summary.awaitingApproval).toBeGreaterThanOrEqual(1);
    expect(gun.tasks.find((x: any) => x.id === g.id)).toMatchObject({ awaitingApproval: true, overdueHours: null });
    const ekip = (await k.api(k.A).get('/overview/team').expect(200)).body.tasks;
    expect(ekip.next.map((x: any) => x.id)).not.toContain(g.id);
    const rapor = (await k.api(k.A).get('/reports/tasks').query({ branchId: k.A.branchId }).expect(200)).body.byAssignee.find((x: any) => x.key === ali.membershipId);
    expect(rapor.overdue).toBe(0);
    expect((await onayla(yonetici, g.id).expect(200)).body.onTime).toBe(true);
  });

  it('aynı anda onay ve geri çekmeden biri geçer', async () => {
    for (let i = 0; i < 3; i++) {
      const g = await ac({ title: `Yarış ${i}` });
      await bitir(ali, g.id).expect(201);
      const [o] = await Promise.all([onayla(yonetici, g.id), bitir(ali, g.id, { done: false })]);
      const son = await gorev(k.A, g.id);
      expect([son.status, son.awaitingApproval]).toEqual([o.status === 200 ? 'DONE' : 'OPEN', false]);
    }
  });

  it('merkezden çok şubeye onaylı görev dağıtılır; bekleyen şube geç sayılmaz ve hatırlatılmaz', async () => {
    const d = (await k.api(k.A).post('/network/dispatches').send({ title: 'Kampanya afişi', branchIds: [k.A.branchId, k.sube2], dueAt: saat(2), approvalRequired: true })).body;
    expect(d.created).toBe(2);
    const satir = async () => (await k.api(k.A).get('/network/dispatches').expect(200)).body.find((x: any) => x.id === d.id);
    const b = (await satir()).branches.find((x: any) => x.branchId === k.A.branchId);
    await bitir(ali, b.taskId).expect(201);
    await k.db.query(`UPDATE tasks SET due_at = now() - interval '1 hour' WHERE group_id = $1`, [d.id]);
    expect(await satir()).toMatchObject({ approvalRequired: true, awaitingApproval: 1, done: 0, late: 1 });
    expect((await k.api(k.A).post(`/network/dispatches/${d.id}/remind`)).body.reminded).toBe(1);
  });
});
