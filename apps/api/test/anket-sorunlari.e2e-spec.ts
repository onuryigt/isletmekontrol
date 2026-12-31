/** Günlük ankette tekrar eden "Hayır", soruya bağlı görev ve görevin sonucu (isletme-85). */
import { Client } from 'pg';

import { Kisi, merkezKit, MerkezKit } from './merkez-kit';
import { testEnv } from './helpers';

describe('ankette tekrar eden sorunlar', () => {
  let k: MerkezKit;
  let ali: Kisi;
  let mudur2: Kisi;
  let formId: string;
  let q1: string;
  let q2: string;
  const sorunlar = async (p: { token: string }, query: object = {}) => (await k.api(p).get('/inspection-surveys/issues').query(query).expect(200)).body;
  const sql = async (text: string, values: unknown[]) => {
    const c = new Client({ connectionString: testEnv().ownerUrl });
    await c.connect();
    try { await c.query(text, values); } finally { await c.end(); }
  };
  /** Yanıt bir kez verilir; geçmiş günler satırı kopyalayarak kurulur. */
  const gecmis = (n: number, yes: boolean) =>
    sql(
      `INSERT INTO inspection_survey_responses (id, account_id, form_id, branch_id, membership_id, person_name, day, answers, yes_count, total, created_at)
       SELECT gen_random_uuid(), account_id, form_id, branch_id, membership_id, person_name, day - $2::int, jsonb_set(answers, '{0,yes}', $3::jsonb), yes_count, total, created_at - make_interval(days => $2::int)
       FROM inspection_survey_responses WHERE form_id = $1::uuid ORDER BY day DESC LIMIT 1`,
      [formId, n, String(yes)],
    );
  const gorev = (p: { token: string }, over: object = {}, task: object = {}) =>
    k.api(p).post('/inspection-surveys/tasks').send({ formId, questionId: q1, task: { branchId: k.A.branchId, title: 'Dolap contası değişsin', ...task }, ...over });

  beforeAll(async () => {
    k = await merkezKit('Sorun Kafe');
    ali = await k.davet('Personel', 'Ali Sorun', [{ branchId: k.A.branchId }]);
    mudur2 = await k.davet('Şube Müdürü', 'Müdür Kadıköy', [{ branchId: k.sube2 }]);
    const soru = async (text: string) => (await k.api(k.A).post('/inspections/questions').send({ text }).expect(201)).body.id as string;
    q1 = await soru('Dolap sıcaklığı uygun mu?');
    q2 = await soru('Zemin temiz mi?');
    formId = (await k.api(k.A).post('/inspections/forms').send({ name: 'Açılış anketi', questionIds: [q1, q2], dailySurvey: true }).expect(201)).body.id;
    await k.api(ali).post('/inspection-surveys/my').send({ formId, branchId: k.A.branchId, answers: [{ questionId: q1, yes: false, reason: 'Conta yırtık' }, { questionId: q2, yes: true }] }).expect(201);
  });
  afterAll(() => k.kapat());

  it('ilk "Hayır" sorun değildir; ertesi gün de sürerse şube, süre ve gerekçeyle çıkar', async () => {
    expect((await sorunlar(k.A)).items).toEqual([]);
    await gecmis(1, false);
    const s = await sorunlar(k.A, { formId });
    expect(s.days).toBe(35);
    expect(s.items).toHaveLength(1);
    expect(s.items[0]).toMatchObject({ state: 'REPEATING', questionId: q1, formName: 'Açılış anketi', branchId: k.A.branchId, streak: 2, noDays: 2, task: null, canTask: true, reasons: [{ personName: 'Ali Sorun', reason: 'Conta yırtık' }] });
  });

  it('başka şubenin müdürü göremez ve görev açamaz; izinsiz kişi ve başka hesap da', async () => {
    expect((await sorunlar(mudur2)).items).toEqual([]);
    await k.api(mudur2).get('/inspection-surveys/issues').query({ branchId: k.A.branchId }).expect(403);
    await gorev(mudur2).expect(403);
    await k.api(ali).get('/inspection-surveys/issues').expect(403);
    await gorev(ali).expect(403);
    expect((await k.api(k.B, k.B).get('/inspection-surveys/issues').expect(200)).body.items).toEqual([]);
    await k.api(k.B, k.B).post('/inspection-surveys/tasks').send({ formId, questionId: q1, task: { branchId: k.B.branchId, title: 'Yabancı' } }).expect(404);
    await gorev(k.A, { questionId: formId }).expect(404);
    await gorev(k.A, { task: undefined }).expect(400);
  });

  it('iki yönetici aynı anda açsa da tek görev açılır; bitince sonuç yanıtlardan okunur', async () => {
    const r = await Promise.all([gorev(k.A), gorev(k.A)]);
    expect(r.map((x) => x.status).sort()).toEqual([201, 409]);
    expect(r.find((x) => x.status === 409)!.body.code).toBe('TASK_EXISTS');
    const id = r.find((x) => x.status === 201)!.body.id as string;
    expect((await sorunlar(k.A)).items[0]).toMatchObject({ state: 'TASKED', task: { id, title: 'Dolap contası değişsin', done: false, overdue: false } });

    await k.api(k.A).post(`/tasks/${id}/complete`).send({ done: true }).expect((x) => { if (x.status >= 300) throw new Error(JSON.stringify(x.body)); });
    expect((await sorunlar(k.A)).items[0]).toMatchObject({ state: 'CHECKING', task: { done: true }, after: { days: 0, noDays: 0 } });
    // Görev dün bitmiş olsaydı bugünkü "Hayır" sorunun geri döndüğünü söylerdi.
    await sql(`UPDATE tasks SET completed_at = completed_at - interval '12 hours' WHERE id = $1::uuid`, [id]);
    expect((await sorunlar(k.A)).items[0]).toMatchObject({ state: 'RETURNED', after: { days: 1, noDays: 1 } });
    // Biten görevden sonra yenisi açılabilir; satır yeni görevi gösterir.
    const yeni = (await gorev(k.A, {}, { title: 'Dolap servise' }).expect(201)).body.id;
    expect((await sorunlar(k.A)).items[0]).toMatchObject({ state: 'TASKED', task: { id: yeni } });
    // Yeni görev bitip eskisi yeniden açılırsa satır açık olanı gösterir.
    await sql(`UPDATE tasks SET status = 'DONE', completed_at = now() - interval '12 hours' WHERE id = $1::uuid`, [yeni]);
    await sql(`UPDATE tasks SET status = 'OPEN', completed_at = NULL WHERE id = $1::uuid`, [id]);
    expect((await sorunlar(k.A)).items[0]).toMatchObject({ state: 'TASKED', task: { id } });
    // Sonra bitirilen eski görev, önce bitmiş yeni görevin gölgesinde kalmaz.
    await sql(`UPDATE tasks SET status = 'DONE', completed_at = now() WHERE id = $1::uuid`, [id]);
    expect((await sorunlar(k.A)).items[0]).toMatchObject({ state: 'CHECKING', task: { id } });
    await sql(`UPDATE tasks SET completed_at = now() - interval '12 hours' WHERE id = $1::uuid`, [id]);
    // Görev silinince bağ da kalkar.
    await sql('DELETE FROM tasks WHERE id = $1::uuid', [yeni]);
    expect((await sorunlar(k.A)).items[0].state).toBe('RETURNED');
  });

  it('formdan çıkarılan soru artık sorun sayılmaz', async () => {
    await k.api(k.A).post(`/inspections/questions/${q1}/archive`).send({}).expect((x) => { if (x.status >= 300) throw new Error(JSON.stringify(x.body)); });
    expect((await sorunlar(k.A)).items).toEqual([]);
  });
});
