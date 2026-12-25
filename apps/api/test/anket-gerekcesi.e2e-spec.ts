/** Günlük ankette soru başına isteğe bağlı gerekçe (isletme-85). */
import { Kisi, merkezKit, MerkezKit } from './merkez-kit';

const gun = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

describe('anket gerekçesi', () => {
  let k: MerkezKit;
  let ali: Kisi;
  let veli: Kisi;
  let mudur2: Kisi;
  let formId: string;
  let q1: string;
  let q2: string;
  const ozet = async (p: { token: string }) => (await k.api(p).get('/inspection-surveys/summary').query({ formId, from: gun(-1), to: gun(1) }).expect(200)).body;

  beforeAll(async () => {
    k = await merkezKit('Anket Kafe');
    ali = await k.davet('Personel', 'Ali Anket', [{ branchId: k.A.branchId }]);
    veli = await k.davet('Personel', 'Veli Anket', [{ branchId: k.A.branchId }]);
    mudur2 = await k.davet('Şube Müdürü', 'Müdür Kadıköy', [{ branchId: k.sube2 }]);
    const soru = async (text: string) => (await k.api(k.A).post('/inspections/questions').send({ text }).expect(201)).body.id as string;
    q1 = await soru('Dolap sıcaklığı uygun mu?');
    q2 = await soru('Zemin temiz mi?');
    formId = (await k.api(k.A).post('/inspections/forms').send({ name: 'Açılış anketi', questionIds: [q1, q2], dailySurvey: true }).expect(201)).body.id;
  });
  afterAll(() => k.kapat());

  it('gerekçe yanıtla saklanır; yönetici özetinde soru ve kişi satırında görünür', async () => {
    const my = (await k.api(ali).get('/inspection-surveys/my').expect(200)).body;
    expect(my.acceptsReason).toBe(true);
    const gonder = (answers: object[]) => k.api(ali).post('/inspection-surveys/my').send({ formId, branchId: k.A.branchId, answers });
    await gonder([{ questionId: q1, yes: false, reason: 'x'.repeat(501) }, { questionId: q2, yes: true }]).expect(400);
    await gonder([{ questionId: q1, yes: false, reason: 5 }, { questionId: q2, yes: true }]).expect(400);
    await gonder([{ questionId: q1, yes: false, reason: '  Kapı contası yırtık  ' }, { questionId: q2, yes: true, reason: '   ' }]).expect(201);

    const s = await ozet(k.A);
    const satir = s.responses.find((r: any) => r.personName === 'Ali Anket');
    // Boş gerekçe yazılmaz; `no` eski ekrandaki gibi yalnız soru metnidir.
    expect(satir.reasons).toEqual([{ questionId: q1, text: 'Dolap sıcaklığı uygun mu?', yes: false, reason: 'Kapı contası yırtık' }]);
    expect(satir.no).toEqual(['Dolap sıcaklığı uygun mu?']);
    expect(s.questions.find((x: any) => x.questionId === q1).reasonCount).toBe(1);
    expect(s.questions.find((x: any) => x.questionId === q2).reasonCount).toBe(0);
    const bugun = (await k.api(ali).get('/inspection-surveys/my').expect(200)).body.items[0];
    expect(bugun.answers).toEqual([{ questionId: q1, yes: false, reason: 'Kapı contası yırtık' }, { questionId: q2, yes: true, reason: null }]);
  });

  it('gerekçesiz eski istek aynen çalışır', async () => {
    const once = (await k.api(veli).get('/inspection-surveys/my').expect(200)).body.items[0];
    expect(once.answers).toBeNull();
    await k.api(veli).post('/inspection-surveys/my').send({ formId, branchId: k.A.branchId, answers: [{ questionId: q1, yes: true }, { questionId: q2, yes: true }] }).expect(201);
    const s = await ozet(k.A);
    expect(s.responses.find((r: any) => r.personName === 'Veli Anket').reasons).toEqual([]);
    expect(s.totals).toMatchObject({ responses: 2, yesPct: 75 });
  });

  it('gerekçeyi başka şubenin müdürü, izinsiz kişi ve başka hesap göremez', async () => {
    expect((await ozet(mudur2)).responses).toEqual([]);
    const q = { formId, from: gun(-1), to: gun(1) };
    await k.api(ali).get('/inspection-surveys/summary').query(q).expect(403);
    await k.api(k.B, k.B).get('/inspection-surveys/summary').query(q).expect(404);
  });
});
