/** Şubenin tamamlanan denetime itirazı ve bağımsız karar (isletme-89), soru başına 10 fotoğraf (bildirim-mobil-33). */
import { Kisi, merkezKit, MerkezKit } from './merkez-kit';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

describe('denetim itirazı', () => {
  let k: MerkezKit;
  let mudur: Kisi;
  let mudur2: Kisi;
  let personel: Kisi;
  let denetci: Kisi;
  let yonetici: Kisi;
  let formId: string;
  let q: string[];

  const ayrinti = async (p: { token: string }, id: string) => (await k.api(p).get(`/inspections/${id}`).expect(200)).body;
  const itiraz = (p: { token: string }, id: string, body: object = { reason: 'Dolap o gün arızalıydı' }) => k.api(p).post(`/inspections/${id}/appeals`).send(body);
  const karar = (p: { token: string }, id: string, appealId: string, body: object) => k.api(p).post(`/inspections/${id}/appeals/${appealId}/decide`).send(body);

  /** Denetçi yapar: ilk soru hayır, ikinci evet, üçüncü 1 puan. Sonuç: ağırlıklı 10/30. */
  async function denetim(kim: { token: string } = denetci, branchId = k.A.branchId) {
    const id = (await k.api(kim).post('/inspections').send({ branchId, formId, start: true }).expect(201)).body.id as string;
    const a = (await ayrinti(kim, id)).answers as { id: string }[];
    await k.api(kim).patch(`/inspections/${id}/answers/${a[0].id}`).send({ yes: false, note: 'Dolap 9 derece' }).expect(200);
    await k.api(kim).patch(`/inspections/${id}/answers/${a[1].id}`).send({ yes: true }).expect(200);
    await k.api(kim).patch(`/inspections/${id}/answers/${a[2].id}`).send({ scale: 1 }).expect(200);
    await k.api(kim).post(`/inspections/${id}/complete`).send({}).expect(200);
    return { id, a: a.map((x) => x.id) };
  }

  beforeAll(async () => {
    k = await merkezKit('İtiraz Kafe');
    mudur = await k.davet('Şube Müdürü', 'Müdür Merkez', [{ branchId: k.A.branchId }]);
    mudur2 = await k.davet('Şube Müdürü', 'Müdür Kadıköy', [{ branchId: k.sube2 }]);
    personel = await k.davet('Personel', 'Ali Personel', [{ branchId: k.A.branchId }]);
    denetci = await k.davet('Denetçi', 'Deniz Denetçi', [{ businessId: k.A.businessId }]);
    yonetici = await k.davet('İşletme Yöneticisi', 'Yeliz Yönetici', [{ businessId: k.A.businessId }]);
    const soru = async (b: object) => (await k.api(k.A).post('/inspections/questions').send({ weight: 10, ...b }).expect(201)).body.id as string;
    q = [await soru({ text: 'Dolap 0-4 derece mi?' }), await soru({ text: 'Zemin temiz mi?' }), await soru({ text: 'Servis düzeni', answerType: 'SCALE' })];
    formId = (await k.api(k.A).post('/inspections/forms').send({ name: 'Haftalık', questionIds: q, passPct: 60, autoTasks: false }).expect(201)).body.id;
  });
  afterAll(() => k.kapat());

  it('şube itiraz eder, denetçiden başkası kabul eder; puan değişir ve eski puan izde kalır', async () => {
    const { id, a } = await denetim();
    let d = await ayrinti(mudur, id);
    expect(d).toMatchObject({ scorePct: 33.3, passed: false, appeals: [], canAppeal: true, canDecideAppeal: false, appealStatus: null });
    const c = (await itiraz(mudur, id, { reason: '  Ölçüm kapı açıkken alındı  ', items: [{ answerId: a[0], note: 'Servis fişi var' }] }).expect(201)).body;
    expect(c).toMatchObject({ status: 'PENDING', deciders: 2 });
    expect(await k.bildirimler(yonetici, 'INSPECTION_APPEALED')).toEqual(['Denetime itiraz edildi: ' + d.branchName]);
    expect(await k.bildirimler(denetci, 'INSPECTION_APPEALED')).toEqual([]);

    d = await ayrinti(yonetici, id);
    expect(d).toMatchObject({ canAppeal: false, canDecideAppeal: true, appealStatus: 'PENDING', scorePct: 33.3 });
    expect(d.appeals[0]).toMatchObject({ reason: 'Ölçüm kapı açıkken alındı', createdByName: 'Müdür Merkez', items: [{ answerId: a[0], text: 'Dolap 0-4 derece mi?', note: 'Servis fişi var' }] });
    const bekleyen = (await k.api(yonetici).get('/inspections').query({ appeal: 'PENDING' }).expect(200)).body.items;
    expect(bekleyen.map((x: any) => x.id)).toEqual([id]);

    // Değişiklik içermeyen kabul ve geçersiz yanıt kabul edilmez.
    expect((await karar(yonetici, id, c.id, { accept: true, note: 'Haklı' }).expect(400)).body.code).toBe('APPEAL_NO_CHANGE');
    expect((await karar(yonetici, id, c.id, { accept: true, note: 'Haklı', answers: [{ answerId: a[1], yes: true }] }).expect(400)).body.code).toBe('APPEAL_NO_CHANGE');
    await karar(yonetici, id, c.id, { accept: true, note: 'Haklı', answers: [{ answerId: a[2], scale: 9 }] }).expect(400);
    await karar(yonetici, id, c.id, { accept: true, note: 'Haklı', answers: [{ answerId: a[0], scale: 5 }] }).expect(400);
    await karar(yonetici, id, c.id, { accept: true, answers: [{ answerId: a[0], yes: true }] }).expect(400);

    const r = (await karar(yonetici, id, c.id, { accept: true, note: 'Servis fişi görüldü', answers: [{ answerId: a[0], yes: true }] }).expect(200)).body;
    expect(r).toMatchObject({ status: 'ACCEPTED', scoreBefore: 33.3, scoreAfter: 66.7, passedBefore: false, passedAfter: true });
    d = await ayrinti(mudur, id);
    expect(d).toMatchObject({ status: 'COMPLETED', scorePct: 66.7, passed: true, failedCount: 1, appealStatus: 'ACCEPTED', completedByName: 'Deniz Denetçi' });
    expect(d.answers[0]).toMatchObject({ yes: true, passed: true, note: 'Dolap 9 derece', answeredByName: 'Deniz Denetçi' });
    expect(d.appeals[0]).toMatchObject({
      decidedByName: 'Yeliz Yönetici', decisionNote: 'Servis fişi görüldü', scoreBefore: 33.3, scoreAfter: 66.7,
      changes: [{ answerId: a[0], text: 'Dolap 0-4 derece mi?', before: { na: false, yes: false }, after: { na: false, yes: true } }],
    });
    const iz = (await k.izler('inspection.appeal_decided')).find((x) => x.entityId === id)!;
    expect(iz.meta).toMatchObject({ accepted: true, scoreBefore: 33.3, scoreAfter: 66.7, note: 'Servis fişi görüldü' });
    expect(await k.bildirimler(mudur, 'INSPECTION_APPEAL_DECIDED')).toEqual(['İtiraz kabul edildi: ' + d.branchName]);
    expect(await k.bildirimler(denetci, 'INSPECTION_APPEAL_DECIDED')).toHaveLength(1);
    // Rapor yeni puanı görür.
    const rapor = (await k.api(k.A).get('/inspections').query({ status: 'COMPLETED', result: 'passed' }).expect(200)).body.items;
    expect(rapor.map((x: any) => x.id)).toContain(id);
    // Karar verilmiş itiraz yeniden karara bağlanmaz, aynı sonuca ikinci itiraz açılmaz.
    expect((await karar(yonetici, id, c.id, { accept: false, note: 'Vazgeçtim' }).expect(409)).body.code).toBe('APPEAL_CLOSED');
    expect((await itiraz(mudur, id).expect(409)).body.code).toBe('APPEAL_DECIDED');
  });

  it('ret puanı değiştirmez', async () => {
    const { id, a } = await denetim();
    const c = (await itiraz(mudur, id).expect(201)).body;
    await karar(k.A, id, c.id, { accept: false, note: 'Olmaz', answers: [{ answerId: a[0], yes: true }] }).expect(400);
    await karar(k.A, id, c.id, { accept: false, note: 'Ölçüm doğru' }).expect(200);
    const d = await ayrinti(mudur, id);
    expect(d).toMatchObject({ scorePct: 33.3, passed: false, appealStatus: 'REJECTED' });
    expect(d.appeals[0]).toMatchObject({ scoreBefore: 33.3, scoreAfter: 33.3, changes: [], decisionNote: 'Ölçüm doğru' });
    expect(await k.bildirimler(mudur, 'INSPECTION_APPEAL_DECIDED')).toContain('İtiraz reddedildi: ' + d.branchName);
  });

  it('denetçi kendi denetiminin itirazına karar veremez, kendi denetimine itiraz edemez', async () => {
    // Yönetici denetimi kendisi yaptı: karar yetkisi olsa da bu denetimde bağımsız değildir.
    const { id, a } = await denetim(yonetici);
    expect((await itiraz(yonetici, id).expect(403)).body.code).toBe('APPEAL_OWN_AUDIT');
    const c = (await itiraz(mudur, id).expect(201)).body;
    expect(c.deciders).toBe(1);
    expect(await ayrinti(yonetici, id)).toMatchObject({ canDecideAppeal: false });
    const kabul = { accept: true, note: 'Tamam', answers: [{ answerId: a[0], yes: true }] };
    expect((await karar(yonetici, id, c.id, kabul).expect(403)).body.code).toBe('APPEAL_OWN_AUDIT');
    expect((await k.api(yonetici).post(`/inspections/${id}/reopen`).send({ reason: 'Düzelteceğim' }).expect(409)).body.code).toBe('APPEAL_PENDING');
    expect((await k.api(k.A).post(`/inspections/${id}/archive`).expect(409)).body.code).toBe('APPEAL_PENDING');
    await karar(k.A, id, c.id, kabul).expect(200);
    // Karardan sonra da denetçi denetimi açıp puanı eski hâline getiremez; bağımsız yönetici açabilir.
    expect((await k.api(yonetici).post(`/inspections/${id}/reopen`).send({ reason: 'Düzelteceğim' }).expect(403)).body.code).toBe('APPEAL_OWN_AUDIT');
    await k.api(k.A).post(`/inspections/${id}/reopen`).send({ reason: 'Yeniden bakılacak' }).expect(200);
    await k.api(yonetici).post(`/inspections/${id}/complete`).send({}).expect(200);
    await itiraz(mudur, id).expect(201);
  });

  it('atanmamış ama yanıt vermiş kişi de denetçi sayılır; itiraz eden kendi itirazına karar veremez', async () => {
    const id = (await k.api(denetci).post('/inspections').send({ branchId: k.A.branchId, formId, start: true }).expect(201)).body.id as string;
    const a = (await ayrinti(denetci, id)).answers as { id: string }[];
    await k.api(yonetici).patch(`/inspections/${id}/answers/${a[0].id}`).send({ yes: false }).expect(200);
    await k.api(denetci).patch(`/inspections/${id}/answers/${a[1].id}`).send({ yes: true }).expect(200);
    await k.api(denetci).patch(`/inspections/${id}/answers/${a[2].id}`).send({ scale: 3 }).expect(200);
    await k.api(denetci).post(`/inspections/${id}/complete`).send({}).expect(200);
    const c = (await itiraz(k.A, id).expect(201)).body;
    expect(c.deciders).toBe(0);
    const ret = { accept: false, note: 'Olmaz' };
    expect((await karar(yonetici, id, c.id, ret).expect(403)).body.code).toBe('APPEAL_OWN_AUDIT');
    expect((await karar(k.A, id, c.id, ret).expect(403)).body.code).toBe('APPEAL_OWN');
    // İtiraz eden geri alır; geri alınan itiraz yenisini engellemez.
    await k.api(mudur).post(`/inspections/${id}/appeals/${c.id}/withdraw`).expect(403);
    await k.api(k.A).post(`/inspections/${id}/appeals/${c.id}/withdraw`).expect(200);
    expect((await ayrinti(mudur, id)).appealStatus).toBe('WITHDRAWN');
    await itiraz(mudur, id).expect(201);
  });

  it('yetki: başka şube, izinsiz personel, şube müdürü ve başka hesap', async () => {
    const { id, a } = await denetim();
    await itiraz(mudur2, id).expect(404);
    await itiraz(personel, id).expect(403);
    await k.api(k.B, k.B).post(`/inspections/${id}/appeals`).send({ reason: 'Bizim değil' }).expect(404);
    await itiraz(mudur, id, { reason: 'x' }).expect(400);
    await itiraz(mudur, id, { reason: 'Yanlış soru', items: [{ answerId: id }] }).expect(400);
    const c = (await itiraz(mudur, id).expect(201)).body;
    const kabul = { accept: true, note: 'Tamam', answers: [{ answerId: a[0], yes: true }] };
    // Şube müdürü kendi şubesinin itirazını sonuçlandıramaz.
    const ikinci = await k.davet('Şube Müdürü', 'İkinci Müdür', [{ branchId: k.A.branchId }]);
    await karar(ikinci, id, c.id, kabul).expect(403);
    await karar(mudur2, id, c.id, kabul).expect(404);
    await k.api(k.B, k.B).post(`/inspections/${id}/appeals/${c.id}/decide`).send(kabul).expect(404);
    // Başka denetimin itirazı bu denetim üstünden bulunmaz.
    const baska = await denetim();
    await karar(k.A, baska.id, c.id, kabul).expect(404);
    expect((await ayrinti(mudur, id)).scorePct).toBe(33.3);
  });

  it('tamamlanmamış denetime itiraz edilmez; aynı anda iki itiraz ve iki karardan biri geçer', async () => {
    const acik = (await k.api(denetci).post('/inspections').send({ branchId: k.A.branchId, formId, start: true }).expect(201)).body.id;
    expect((await itiraz(mudur, acik).expect(409)).body.code).toBe('APPEAL_NOT_COMPLETED');
    const { id, a } = await denetim();
    const iki = await Promise.all([itiraz(mudur, id), itiraz(mudur, id)]);
    expect(iki.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(iki.find((r) => r.status === 409)!.body.code).toBe('APPEAL_PENDING');
    const c = iki.find((r) => r.status === 201)!.body;
    const kararlar = await Promise.all([
      karar(k.A, id, c.id, { accept: true, note: 'Kabul', answers: [{ answerId: a[0], yes: true }] }),
      karar(yonetici, id, c.id, { accept: false, note: 'Ret' }),
    ]);
    expect(kararlar.map((r) => r.status).sort()).toEqual([200, 409]);
    const kabulGecti = kararlar[0].status === 200;
    expect((await ayrinti(mudur, id)).scorePct).toBe(kabulGecti ? 66.7 : 33.3);
  });

  it('tamamlanmayı bekleyen itiraz yeni sonuca yazılır; tamamlanan denetim iptal yarışında silinmez', async () => {
    const { id } = await denetim();
    // Tamamlama sürerken gelen itiraz kilitte bekler.
    await k.db.query('BEGIN');
    await k.db.query(`UPDATE inspections SET status = 'IN_PROGRESS', completed_at = NULL WHERE id = $1`, [id]);
    const bekleyen = itiraz(mudur, id).then((r) => r);
    await new Promise((ok) => setTimeout(ok, 400));
    await k.db.query(`UPDATE inspections SET status = 'COMPLETED', completed_at = clock_timestamp() AT TIME ZONE 'UTC' WHERE id = $1`, [id]);
    await k.db.query('COMMIT');
    expect((await bekleyen).status).toBe(201);
    expect(await ayrinti(mudur, id)).toMatchObject({ appealStatus: 'PENDING', canAppeal: false });

    await k.db.query(`UPDATE inspections SET status = 'IN_PROGRESS' WHERE id = $1`, [id]);
    await k.db.query('BEGIN');
    await k.db.query(`UPDATE inspections SET status = 'COMPLETED' WHERE id = $1`, [id]);
    const iptal = k.api(k.A).post(`/inspections/${id}/cancel`).send({ reason: 'Gerek kalmadı' }).then((r) => r);
    await new Promise((ok) => setTimeout(ok, 400));
    await k.db.query('COMMIT');
    expect((await iptal).status).toBe(400);
    expect((await ayrinti(mudur, id)).status).toBe('COMPLETED');
  });

  it('bir soruya 10 fotoğraf eklenir, on birincisi reddedilir; itiraz kaydı hesap dışa aktarımında yer alır', async () => {
    const id = (await k.api(denetci).post('/inspections').send({ branchId: k.A.branchId, formId, start: true }).expect(201)).body.id;
    const a = (await ayrinti(denetci, id)).answers[0].id;
    const ekle = () => k.api(denetci).post(`/inspections/${id}/answers/${a}/photos`).attach('photo', PNG, 'f.png');
    for (let i = 0; i < 9; i++) await ekle().expect(201);
    // Son yer için iki istek yarışırsa sınır aşılmaz.
    expect((await Promise.all([ekle(), ekle()])).map((r) => r.status).sort()).toEqual([201, 400]);
    await ekle().expect(400);
    expect((await ayrinti(denetci, id)).answers[0].photos).toHaveLength(10);
    expect((await k.api(denetci).get('/inspections/meta').expect(200)).body).toMatchObject({ maxPhotosPerAnswer: 10, acceptsAppeals: true });
  });
});
