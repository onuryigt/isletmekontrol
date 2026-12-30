/** Şubenin tamamlanan denetim maddesine notu ve fotoğrafı, sonucun imzası (isletme-89). */
import { Kisi, merkezKit, MerkezKit } from './merkez-kit';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const CIZGI = [[10, 100, 60, 40, 120, 150], [200, 90, 260, 90]];

describe('denetim yanıtı ve imzası', () => {
  let k: MerkezKit;
  let mudur: Kisi;
  let mudur2: Kisi;
  let personel: Kisi;
  let denetci: Kisi;
  let yonetici: Kisi;
  let formId: string;

  const ayrinti = async (p: { token: string }, id: string) => (await k.api(p).get(`/inspections/${id}`).expect(200)).body;
  const not = (p: { token: string }, id: string, answerId: string, note: string | null, expected?: string | null) => k.api(p).put(`/inspections/${id}/answers/${answerId}/response`).send({ note, ...(expected !== undefined && { expected }) });
  const foto = (p: { token: string }, id: string, answerId: string) => k.api(p).post(`/inspections/${id}/answers/${answerId}/response/photos`).attach('photo', PNG, 'k.png');
  const imza = (p: { token: string }, id: string, body: object = { strokes: CIZGI }) => k.api(p).post(`/inspections/${id}/signatures`).send(body);

  async function denetim(bitir = true) {
    const id = (await k.api(denetci).post('/inspections').send({ branchId: k.A.branchId, formId, start: true }).expect(201)).body.id as string;
    const a = ((await ayrinti(denetci, id)).answers as { id: string }[]).map((x) => x.id);
    await k.api(denetci).patch(`/inspections/${id}/answers/${a[0]}`).send({ yes: false, note: 'Dolap 9 derece' }).expect(200);
    await k.api(denetci).patch(`/inspections/${id}/answers/${a[1]}`).send({ yes: true }).expect(200);
    if (bitir) await k.api(denetci).post(`/inspections/${id}/complete`).send({}).expect(200);
    return { id, a };
  }

  beforeAll(async () => {
    k = await merkezKit('Yanıt Kafe');
    mudur = await k.davet('Şube Müdürü', 'Müdür Merkez', [{ branchId: k.A.branchId }]);
    mudur2 = await k.davet('Şube Müdürü', 'Müdür Kadıköy', [{ branchId: k.sube2 }]);
    personel = await k.davet('Personel', 'Ali Personel', [{ branchId: k.A.branchId }]);
    denetci = await k.davet('Denetçi', 'Deniz Denetçi', [{ businessId: k.A.businessId }]);
    yonetici = await k.davet('İşletme Yöneticisi', 'Yeliz Yönetici', [{ businessId: k.A.businessId }]);
    const soru = async (b: object) => (await k.api(k.A).post('/inspections/questions').send({ weight: 10, ...b }).expect(201)).body.id as string;
    const q = [await soru({ text: 'Dolap 0-4 derece mi?' }), await soru({ text: 'Zemin temiz mi?' })];
    formId = (await k.api(k.A).post('/inspections/forms').send({ name: 'Haftalık', questionIds: q, passPct: 60, autoTasks: false }).expect(201)).body.id;
  });
  afterAll(() => k.kapat());

  it('şube maddeye not ve fotoğraf ekler; puan ve denetçinin kaydı değişmez, denetçiye bir kez haber gider', async () => {
    expect((await k.api(mudur).get('/inspections/meta').expect(200)).body.acceptsResponses).toBe(true);
    const { id, a } = await denetim();
    let d = await ayrinti(mudur, id);
    expect(d).toMatchObject({ canRespond: true, canSignAs: 'BRANCH', signatures: [], scorePct: 50 });
    expect(d.answers[0]).toMatchObject({ response: null, branchPhotos: [], photos: [] });

    const ilk = (await not(mudur, id, a[0], '  Dolap tamir edildi  ', null).expect(200)).body;
    expect(ilk.note).toBe('Dolap tamir edildi');
    const p = (await foto(mudur, id, a[0]).expect(201)).body;
    d = await ayrinti(yonetici, id);
    expect(d).toMatchObject({ scorePct: 50, failedCount: 1, passed: false });
    expect(d.answers[0]).toMatchObject({ note: 'Dolap 9 derece', photos: [], response: { note: 'Dolap tamir edildi', byName: 'Müdür Merkez', updatedAt: ilk.updatedAt, canEdit: true }, branchPhotos: [{ id: p.id, canRemove: true }] });
    expect((await ayrinti(denetci, id)).answers[0]).toMatchObject({ response: { canEdit: false }, branchPhotos: [{ canRemove: false }] });
    expect((await k.api(denetci).get(`/inspections/${id}/photos/${p.id}`).expect(200)).headers['content-type']).toBe('image/png');
    expect(await k.bildirimler(denetci, 'INSPECTION_RESPONDED')).toEqual([`Şube denetime yanıt verdi: ${d.branchName}`]);

    // Bu arada değişen notun üstüne yazılmaz; güncel hâliyle değişir, boş not kaldırır.
    expect((await not(mudur, id, a[0], 'Eski ekran', null).expect(409)).body.code).toBe('RESPONSE_CHANGED');
    const son = (await not(mudur, id, a[0], 'Servis fişi eklendi', ilk.updatedAt).expect(200)).body;
    await not(mudur, id, a[0], null, son.updatedAt).expect(200);
    await k.api(mudur).delete(`/inspections/${id}/photos/${p.id}`).expect(204);
    d = await ayrinti(mudur, id);
    expect(d.answers[0]).toMatchObject({ response: null, branchPhotos: [] });
    expect((await k.izler('inspection.response_note')).filter((x) => x.entityId === id).map((x) => [x.meta.before, x.meta.after])).toEqual(expect.arrayContaining([[null, 'Dolap tamir edildi'], ['Servis fişi eklendi', null]]));
  });

  it('başka şube, personel, denetimi yapan ve bitmemiş denetim yanıt veremez', async () => {
    const { id, a } = await denetim();
    await not(mudur2, id, a[0], 'x').expect(404);
    expect([403, 404]).toContain((await not(personel, id, a[0], 'x')).status);
    await not(denetci, id, a[0], 'x').expect(403);
    expect([403, 404]).toContain((await foto(denetci, id, a[0])).status);
    expect([403, 404]).toContain((await imza(personel, id)).status);
    await not(mudur, id, id, 'x').expect(404);
    await not(mudur, id, a[0], 'x'.repeat(1001)).expect(400);
    const acik = await denetim(false);
    expect((await not(mudur, acik.id, acik.a[0], 'x').expect(409)).body.code).toBe('RESPONSE_NOT_COMPLETED');
    expect((await imza(mudur, acik.id).expect(409)).body.code).toBe('RESPONSE_NOT_COMPLETED');
  });

  it('bir maddeye en çok 10 şube fotoğrafı eklenir', async () => {
    const { id, a } = await denetim();
    for (let i = 0; i < 10; i++) await foto(mudur, id, a[1]).expect(201);
    await foto(mudur, id, a[1]).expect(400);
    await foto(mudur, id, a[0]).expect(201);
  });

  it('şube ve denetçi ayrı imzalar; şube imzalayınca yanıt kilitlenir, yeniden bitirilen denetim yeniden imzalanır', async () => {
    const { id, a } = await denetim();
    await not(mudur, id, a[0], 'Görüldü').expect(200);
    for (const strokes of [[[1, 2, 3]], [[601, 10]], [[10, 201]], [['a', 1]], [[1.5, 2]], ['x'], [Array(8002).fill(1)]]) expect((await imza(mudur, id, { strokes }).expect(400)).body.code).toBe('SIGNATURE_INVALID');
    expect((await imza(mudur, id).expect(201)).body.role).toBe('BRANCH');
    expect((await imza(yonetici, id).expect(409)).body.code).toBe('SIGNATURE_EXISTS');
    expect((await ayrinti(denetci, id)).canSignAs).toBe('AUDITOR');
    expect((await imza(denetci, id, {}).expect(201)).body.role).toBe('AUDITOR');
    let d = await ayrinti(mudur, id);
    expect(d).toMatchObject({ canRespond: false, canSignAs: null, signatures: [{ role: 'BRANCH', name: 'Müdür Merkez', strokes: CIZGI, scorePct: 50, passed: false }, { role: 'AUDITOR', name: 'Deniz Denetçi', strokes: [] }] });
    expect(d.answers[0].response.canEdit).toBe(false);
    expect((await not(mudur, id, a[0], 'Sonradan').expect(409)).body.code).toBe('RESPONSE_SIGNED');
    expect((await foto(mudur, id, a[0]).expect(409)).body.code).toBe('RESPONSE_SIGNED');
    expect(await k.bildirimler(denetci, 'INSPECTION_SIGNED')).toHaveLength(1);
    const ben = (await k.api(mudur).get('/me/export').expect(200)).body.accounts[0];
    expect(ben.inspectionSignatures).toEqual([expect.objectContaining({ role: 'BRANCH', strokes: CIZGI })]);
    expect(ben.inspectionResponses).toEqual(expect.arrayContaining([expect.objectContaining({ note: 'Görüldü' })]));

    await k.api(yonetici).post(`/inspections/${id}/reopen`).send({ reason: 'Yeniden bakılacak' }).expect(200);
    expect(await ayrinti(mudur, id)).toMatchObject({ signatures: [], canSignAs: null, canRespond: false });
    await k.api(denetci).post(`/inspections/${id}/complete`).send({}).expect(200);
    d = await ayrinti(mudur, id);
    expect(d).toMatchObject({ signatures: [], canSignAs: 'BRANCH', canRespond: true });
    expect(d.answers[0].response.note).toBe('Görüldü');
  });

  it('şube fotoğrafı denetçinin zorunlu fotoğrafı yerine geçmez', async () => {
    const soru = (await k.api(k.A).post('/inspections/questions').send({ text: 'Tabela sağlam mı?', weight: 10, photoRule: 'ALWAYS' }).expect(201)).body.id;
    const form = (await k.api(k.A).post('/inspections/forms').send({ name: 'Fotoğraflı', questionIds: [soru], passPct: 60, autoTasks: false }).expect(201)).body.id;
    const id = (await k.api(denetci).post('/inspections').send({ branchId: k.A.branchId, formId: form, start: true }).expect(201)).body.id;
    const a = (await ayrinti(denetci, id)).answers[0].id;
    await k.api(denetci).patch(`/inspections/${id}/answers/${a}`).send({ yes: true }).expect(200);
    const kendi = (await k.api(denetci).post(`/inspections/${id}/answers/${a}/photos`).attach('photo', PNG, 'k.png').expect(201)).body.id;
    await k.api(denetci).post(`/inspections/${id}/complete`).send({}).expect(200);
    await foto(mudur, id, a).expect(201);
    await k.api(yonetici).post(`/inspections/${id}/reopen`).send({ reason: 'Fotoğraf yanlış' }).expect(200);
    await k.api(denetci).delete(`/inspections/${id}/photos/${kendi}`).expect(204);
    expect((await k.api(denetci).post(`/inspections/${id}/complete`).send({}).expect(400)).body.code).toBe('INSPECTION_INCOMPLETE');
  });
});
