/** Yüz yüze eğitimde katılana puan, gelmeyene "katılmadı"; belge yalnız katılana (bildirim-mobil-34). */
import { Kisi, merkezKit, MerkezKit } from './merkez-kit';

const dk = (m: number) => new Date(Date.now() + m * 60_000).toISOString();

describe('eğitim puanı ve katılmadı işareti', () => {
  let k: MerkezKit;
  let ali: Kisi;
  let veli: Kisi;
  let can: Kisi;
  let mudur: Kisi;
  let mudur2: Kisi;

  const oturum = async (ekstra: object = {}) =>
    (await k.api(k.A).post('/training-sessions')
      .send({ title: 'Hijyen', location: 'Salon', trainerName: 'Şef', branchId: k.A.branchId, startsAt: dk(-10), endsAt: dk(50), membershipIds: [ali.membershipId, veli.membershipId, can.membershipId], ...ekstra })
      .expect(201)).body.id as string;
  const ayrinti = async (id: string) => (await k.api(k.A).get(`/training-sessions/${id}`).expect(200)).body;
  const kisi = (d: any, p: Kisi) => d.attendees.find((a: any) => a.membershipId === p.membershipId);
  const benim = async (p: Kisi, id: string) => (await k.api(p).get('/training-sessions/my').expect(200)).body.items.find((x: any) => x.id === id);
  const yokla = (p: { token: string }, id: string, body: object) => k.api(p).post(`/training-sessions/${id}/check-in`).send(body);
  const puan = (p: { token: string }, id: string, kim: Kisi, score: unknown, hesap = k.A) => k.api(p, hesap).put(`/training-sessions/${id}/attendees/${kim.membershipId}/score`).send({ score });

  beforeAll(async () => {
    k = await merkezKit('Eğitim Puanı Kafe');
    ali = await k.davet('Personel', 'Ali Puan', [{ branchId: k.A.branchId }]);
    veli = await k.davet('Personel', 'Veli Puan', [{ branchId: k.A.branchId }]);
    can = await k.davet('Personel', 'Can Puan', [{ branchId: k.A.branchId }]);
    mudur = await k.davet('Şube Müdürü', 'Müdür Merkez', [{ branchId: k.A.branchId }]);
    mudur2 = await k.davet('Şube Müdürü', 'Müdür Kadıköy', [{ branchId: k.sube2 }]);
  });
  afterAll(() => k.kapat());

  it('katılana puan yazılır, gelmeyen katılmadı olur, belge yalnız katılanda ve puanlıdır', async () => {
    const id = await oturum();
    await yokla(k.A, id, { membershipId: ali.membershipId, present: true, score: 85 }).expect(200);
    // Gelmeyene ve yoklaması alınmayana puan yazılmaz.
    expect((await puan(k.A, id, veli, 50).expect(409)).body.code).toBe('ATTENDEE_NOT_PRESENT');
    await yokla(k.A, id, { membershipId: veli.membershipId, present: false, score: 50 }).expect(400);
    await yokla(k.A, id, { membershipId: veli.membershipId, present: true, absent: true }).expect(400);
    for (const kotu of [-1, 101, 55.5, '70']) await puan(k.A, id, ali, kotu).expect(400);
    await yokla(k.A, id, { membershipId: veli.membershipId, present: false, absent: true }).expect(200);
    let d = await ayrinti(id);
    expect(kisi(d, ali)).toMatchObject({ attendance: 'PRESENT', score: 85 });
    expect(kisi(d, veli)).toMatchObject({ attendance: 'ABSENT', score: null });
    expect(kisi(d, can)).toMatchObject({ attendance: null, score: null });
    expect(d.counts).toMatchObject({ attended: 1, absent: 1 });

    expect((await k.api(k.A).post(`/training-sessions/${id}/close`).expect(200)).body).toMatchObject({ attended: 1, absent: 2, certificates: 1 });
    d = await ayrinti(id);
    expect(kisi(d, can)).toMatchObject({ attendance: 'ABSENT', certificateId: null });
    expect(kisi(d, veli).certificateId).toBeNull();
    const belgeler = async () => (await k.db.query('SELECT membership_id, score FROM training_certificates WHERE account_id = $1 AND session_id = $2', [k.A.accountId, id])).rows;
    expect(await belgeler()).toEqual([{ membership_id: ali.membershipId, score: 85 }]);
    expect(await benim(ali, id)).toMatchObject({ attendance: 'PRESENT', score: 85 });
    expect(await benim(can, id)).toMatchObject({ attendance: 'ABSENT', score: null, canRate: false });

    // Puan sonradan düzeltilir: belgedeki de değişir ve izde eski puan kalır.
    await puan(k.A, id, ali, 90).expect(200);
    expect(await belgeler()).toEqual([{ membership_id: ali.membershipId, score: 90 }]);
    expect((await puan(k.A, id, can, 90).expect(409)).body.code).toBe('ATTENDEE_NOT_PRESENT');
    expect((await k.izler('training.session_scored')).filter((x) => x.entityId === id).map((x) => [x.meta.previousScore ?? null, x.meta.score])).toEqual([[null, 85], [85, 90]]);
  });

  it('katılmadı işareti geri alınır; koduyla gelen katılmış sayılır; işaretlenenin yeri boşalır', async () => {
    const id = await oturum({ capacity: 1, waitlist: false });
    await k.api(ali).post(`/training-sessions/my/${id}/respond`).send({ answer: 'ACCEPT' }).expect(200);
    await yokla(k.A, id, { membershipId: veli.membershipId, present: true }).expect(409);
    await yokla(k.A, id, { membershipId: ali.membershipId, present: false, absent: true }).expect(200);
    await yokla(k.A, id, { membershipId: veli.membershipId, present: true }).expect(200);
    const code = (await ayrinti(id)).checkInCode;
    // Yeri verilen kişi kodla kontenjanı aşamaz.
    await k.api(ali).post('/training-sessions/my/check-in').send({ code }).expect(409);
    await yokla(k.A, id, { membershipId: veli.membershipId, present: false }).expect(200);
    expect(kisi(await ayrinti(id), veli)).toMatchObject({ attendance: null });
    await yokla(k.A, id, { membershipId: veli.membershipId, present: false, absent: true }).expect(200);
    await k.api(ali).post('/training-sessions/my/check-in').send({ code }).expect(200);
    expect(kisi(await ayrinti(id), ali)).toMatchObject({ attendance: 'PRESENT' });
  });

  it('son yer iki kişiye verilmez: katılmadı işareti kalkarken, yanıtta ve kodla girişte', async () => {
    let id = await oturum({ capacity: 1, waitlist: false });
    const yanit = (p: Kisi) => k.api(p).post(`/training-sessions/my/${id}/respond`).send({ answer: 'ACCEPT' });
    await yanit(ali).expect(200);
    await yokla(k.A, id, { membershipId: ali.membershipId, present: false, absent: true }).expect(200);
    await yokla(k.A, id, { membershipId: veli.membershipId, present: true }).expect(200);
    // Yeri verilen kişinin işareti yer açılmadan kalkmaz; kişi "katılacağım" diyerek de geri alamaz.
    await yokla(k.A, id, { membershipId: ali.membershipId, present: false }).expect(409);
    await yanit(ali).expect(409);
    // İşaretli kişi yeniden "katılacağım" derse yeri gerçekten tutulur.
    await yokla(k.A, id, { membershipId: veli.membershipId, present: false, absent: true }).expect(200);
    await yanit(ali).expect(200);
    await yanit(can).expect(409);
    for (let i = 0; i < 4; i++) {
      id = await oturum({ capacity: 1, waitlist: false });
      expect((await Promise.all([ali, veli, can].map(yanit))).map((r) => r.status).sort()).toEqual([200, 409, 409]);
      id = await oturum({ capacity: 1, waitlist: false });
      const { checkInCode: code } = await ayrinti(id);
      expect((await Promise.all([ali, veli, can].map((p) => k.api(p).post('/training-sessions/my/check-in').send({ code })))).map((r) => r.status).sort()).toEqual([200, 409, 409]);
    }
  });

  it('kapanışla aynı anda kodla giren ya katılmış ve belgelidir ya da katılmamıştır', async () => {
    for (let i = 0; i < 8; i++) {
      const id = await oturum();
      const { checkInCode: code } = await ayrinti(id);
      const [, giris] = await Promise.all([k.api(k.A).post(`/training-sessions/${id}/close`), k.api(ali).post('/training-sessions/my/check-in').send({ code })]);
      const a = kisi(await ayrinti(id), ali);
      expect([a.attendance, !!a.certificateId]).toEqual(giris.status === 200 ? ['PRESENT', true] : ['ABSENT', false]);
    }
  });

  it('yoklama geri alınınca puan da kalkar; iptal edilen oturuma puan yazılmaz', async () => {
    const id = await oturum();
    await yokla(k.A, id, { membershipId: ali.membershipId, present: true, score: 60 }).expect(200);
    // Puan göndermeyen eski ekran puanı silmez.
    await yokla(k.A, id, { membershipId: ali.membershipId, present: true }).expect(200);
    expect(kisi(await ayrinti(id), ali).score).toBe(60);
    await yokla(k.A, id, { membershipId: ali.membershipId, present: false }).expect(200);
    expect(kisi(await ayrinti(id), ali)).toMatchObject({ attendance: null, score: null });
    await k.api(k.A).post(`/training-sessions/${id}/cancel`).send({ reason: 'Eğitmen gelmedi' }).expect(200);
    await puan(k.A, id, ali, 60).expect(409);
  });

  it('puanı yalnız oturumun şubesini yöneten yazar', async () => {
    const id = await oturum();
    await yokla(mudur, id, { membershipId: ali.membershipId, present: true }).expect(200);
    await puan(mudur, id, ali, 70).expect(200);
    await puan(mudur2, id, ali, 10).expect(404);
    await puan(ali, id, ali, 100).expect(403);
    await puan(k.B, id, ali, 10, k.B).expect(404);
    expect(kisi(await ayrinti(id), ali).score).toBe(70);
  });

  it('eskiden bitirilmiş oturumda yoklaması olmayan katılmadı görünür', async () => {
    const id = await oturum();
    await yokla(k.A, id, { membershipId: ali.membershipId, present: true }).expect(200);
    await k.api(k.A).post(`/training-sessions/${id}/close`).expect(200);
    await k.db.query('UPDATE training_session_attendees SET absent_at = NULL WHERE session_id = $1', [id]);
    const d = await ayrinti(id);
    expect([kisi(d, ali).attendance, kisi(d, can).attendance]).toEqual(['PRESENT', 'ABSENT']);
    expect(d.counts.absent).toBe(2);
  });
});
