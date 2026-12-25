/** Merkez onayı, denetim itirazı ve QR görüşünün açık ekranlara giden canlı işaretleri. */
import request from 'supertest';

import { defaults } from '../src/pos/delivery/settings';
import { LiveStream, openLive, QUIET_MS, sleep } from './canli-akis-kit';
import { Kisi, merkezKit, MerkezKit } from './merkez-kit';

jest.setTimeout(60_000);

describe('merkez işlerinin canlı işaretleri', () => {
  let k: MerkezKit;
  let ali: Kisi;
  let mudur: Kisi;
  let mudur2: Kisi;
  let yonetici: Kisi;
  let denetci: Kisi;
  let akis: Record<'sahip' | 'ali' | 'mudur' | 'mudur2' | 'yonetici', LiveStream>;

  /** Hazırlık işinin olayları gelip geçsin. */
  const hazirla = async (is: PromiseLike<unknown>) => (await is, await sleep(QUIET_MS));
  /** İşi yapar; konu beklenen kişilere gider, ötekilere gitmez. */
  async function gider(topic: string, kime: (keyof typeof akis)[], is: () => PromiseLike<unknown>) {
    Object.values(akis).forEach((s) => s.reset());
    await is();
    const eksik: string[] = [];
    for (const ad of kime) await akis[ad].waitFor((s) => s.topics().includes(topic), 3_000).catch(() => eksik.push(ad));
    expect(eksik).toEqual([]);
    await sleep(QUIET_MS);
    expect(Object.entries(akis).filter(([, s]) => s.topics().includes(topic)).map(([ad]) => ad).sort()).toEqual([...kime].sort());
  }

  beforeAll(async () => {
    k = await merkezKit('Canlı Merkez');
    ali = await k.davet('Personel', 'Ali Görev', [{ branchId: k.A.branchId }]);
    mudur = await k.davet('Şube Müdürü', 'Müdür Merkez', [{ branchId: k.A.branchId }]);
    mudur2 = await k.davet('Şube Müdürü', 'Müdür Kadıköy', [{ branchId: k.sube2 }]);
    yonetici = await k.davet('İşletme Yöneticisi', 'Yeliz Yönetici', [{ businessId: k.A.businessId }]);
    denetci = await k.davet('Denetçi', 'Deniz Denetçi', [{ businessId: k.A.businessId }]);
    const ac = (p: { token: string }) => openLive(k.app, p, k.A.accountId);
    akis = { sahip: await ac(k.A), ali: await ac(ali), mudur: await ac(mudur), mudur2: await ac(mudur2), yonetici: await ac(yonetici) };
    for (const s of Object.values(akis)) await s.waitFor('hello');
  });
  afterAll(async () => {
    Object.values(akis ?? {}).forEach((s) => s.close());
    await k.kapat();
  });

  it('onay kuyruğu gönderme, geri çekme, karar ve silmede bütün merkezde tazelenir', async () => {
    const g = (await k.api(k.A).post('/tasks').send({ branchId: k.A.branchId, title: 'Vitrin', approvalRequired: true, assigneeId: ali.membershipId }).expect(201)).body;
    const bitir = (done: boolean) => k.api(ali).post(`/tasks/${g.id}/complete`).send({ done }).expect(201);
    await sleep(QUIET_MS);
    await gider('TASKS', ['sahip', 'yonetici', 'ali'], () => bitir(true));
    await gider('TASKS', ['sahip', 'yonetici', 'ali'], () => bitir(false));
    await hazirla(bitir(true));
    await gider('TASKS', ['sahip', 'yonetici', 'ali'], () => k.api(yonetici).post(`/tasks/${g.id}/return`).send({ reason: 'Etiket eksik' }).expect(200));
    await hazirla(bitir(true));
    await gider('TASKS', ['sahip', 'yonetici', 'ali'], () => k.api(yonetici).post(`/tasks/${g.id}/approve`).expect(200));
    const b = (await k.api(k.A).post('/tasks').send({ branchId: k.A.branchId, title: 'Depo', approvalRequired: true, assigneeId: ali.membershipId }).expect(201)).body;
    await hazirla(k.api(ali).post(`/tasks/${b.id}/complete`).send({ done: true }).expect(201));
    await gider('TASKS', ['sahip', 'yonetici', 'ali'], () => k.api(k.A).delete(`/tasks/${b.id}`).expect(200));
  });

  it('itiraz açılınca, geri alınınca ve karara bağlanınca karar verebilenler ve itiraz eden tazelenir', async () => {
    const q = (await k.api(k.A).post('/inspections/questions').send({ weight: 10, text: 'Zemin temiz mi?' }).expect(201)).body.id;
    const formId = (await k.api(k.A).post('/inspections/forms').send({ name: 'Haftalık', questionIds: [q], passPct: 60, autoTasks: false }).expect(201)).body.id;
    const id = (await k.api(denetci).post('/inspections').send({ branchId: k.A.branchId, formId, start: true }).expect(201)).body.id;
    const a = (await k.api(denetci).get(`/inspections/${id}`).expect(200)).body.answers[0].id;
    await k.api(denetci).patch(`/inspections/${id}/answers/${a}`).send({ yes: false, note: 'Lekeli' }).expect(200);
    await hazirla(k.api(denetci).post(`/inspections/${id}/complete`).send({}).expect(200));
    const itiraz = async () => (await k.api(mudur).post(`/inspections/${id}/appeals`).send({ reason: 'Temizlik sürüyordu' }).expect(201)).body.id as string;
    let appeal = '';
    await gider('INSPECTIONS', ['sahip', 'yonetici', 'mudur'], async () => (appeal = await itiraz()));
    await gider('INSPECTIONS', ['sahip', 'yonetici', 'mudur'], () => k.api(mudur).post(`/inspections/${id}/appeals/${appeal}/withdraw`).expect(200));
    appeal = await itiraz();
    await sleep(QUIET_MS);
    await gider('INSPECTIONS', ['sahip', 'yonetici', 'mudur'], () => k.api(yonetici).post(`/inspections/${id}/appeals/${appeal}/decide`).send({ accept: false, note: 'Fotoğraf açık' }).expect(200));
  });

  it('QR görüşü gelince ve görüldü yapılınca şubenin satış yöneticileri tazelenir', async () => {
    await k.api(k.A).put('/modules/POS').send({ enabled: true }).expect(200);
    const panel = `/pos/delivery/${k.A.branchId}`;
    await k.api(k.A).post(`${panel}/menu`).send({ ...defaults.qr, published: true }).expect(201);
    await sleep(QUIET_MS);
    const link = (await k.api(k.A).get(panel).expect(200)).body.links.find((l: { id: string | null }) => l.id === null).url.split('#')[1];
    const gonder = () => request(k.app.getHttpServer()).post('/pos/qr/feedback').set('x-menu-token', link).send({ session: '6f1c9a54-0d0c-4e59-9c0f-2b1f4e6a7d10', stars: 5, comment: 'Güzel' }).expect(201);
    await gider('COMPLAINTS', ['sahip', 'yonetici', 'mudur'], gonder);
    // Aynı yanıtın tekrarı bir şey değiştirmez.
    await gider('COMPLAINTS', [], gonder);
    const id = (await k.api(mudur).get(`${panel}/report`).expect(200)).body.feedback[0].id;
    const goruldu = (seen: boolean) => k.api(mudur).post(`${panel}/feedback/seen`).send({ ids: [id], seen }).expect(200);
    await gider('COMPLAINTS', ['sahip', 'yonetici', 'mudur'], () => goruldu(true));
    await gider('COMPLAINTS', [], () => goruldu(true));
    await gider('COMPLAINTS', ['sahip', 'yonetici', 'mudur'], () => goruldu(false));
  });
});
