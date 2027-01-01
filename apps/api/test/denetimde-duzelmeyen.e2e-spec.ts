/** Denetimde düzelmeyen madde: docs/sozlesme/denetimde-duzelmeyen-madde.md. Dizi kuralları src/inspections/repeat-fails.spec.ts'te. */
import { Kisi, merkezKit, MerkezKit } from './merkez-kit';
import { istDayAgo } from './saat-kit';

describe('denetimde düzelmeyen madde', () => {
  let k: MerkezKit;
  let mudur2: Kisi;
  let personel: Kisi;
  let formId: string;

  /** Yanıtlar: dolap, zemin. Denetim `back` gün önce yapılmış sayılır. */
  async function denetim(back: number, dolap: boolean, zemin: boolean, branchId = k.A.branchId) {
    const id = (await k.api(k.A).post('/inspections').send({ branchId, formId, start: true }).expect(201)).body.id as string;
    const a = (await k.api(k.A).get(`/inspections/${id}`).expect(200)).body.answers as { id: string }[];
    await k.api(k.A).patch(`/inspections/${id}/answers/${a[0].id}`).send({ yes: dolap, note: dolap ? undefined : `${back} gün önce 9 derece` }).expect(200);
    await k.api(k.A).patch(`/inspections/${id}/answers/${a[1].id}`).send({ yes: zemin }).expect(200);
    await k.api(k.A).post(`/inspections/${id}/complete`).send({}).expect(200);
    await k.db.query(`UPDATE inspections SET planned_day = $2::date, completed_at = now() - make_interval(days => $3) WHERE id = $1`, [id, istDayAgo(back), back]);
    return id;
  }
  const liste = async (p: { token: string } = k.A, q: object = {}) => (await k.api(p).get('/inspections/repeat-fails').query(q).expect(200)).body.items as any[];

  beforeAll(async () => {
    k = await merkezKit('Düzelmeyen');
    mudur2 = await k.davet('Şube Müdürü', 'Müdür Kadıköy', [{ branchId: k.sube2 }]);
    personel = await k.davet('Personel', 'Ali', [{ branchId: k.A.branchId }]);
    const soru = async (b: object) => (await k.api(k.A).post('/inspections/questions').send({ weight: 10, ...b }).expect(201)).body.id as string;
    const q = [await soru({ text: 'Dolap 0-4 derece mi?', critical: true }), await soru({ text: 'Zemin temiz mi?' })];
    formId = (await k.api(k.A).post('/inspections/forms').send({ name: 'Haftalık', questionIds: q, passPct: 60, autoTasks: true }).expect(201)).body.id;
  });
  afterAll(() => k.kapat());

  it('görevi bitirilen madde yine kalınca söylenir; son denetimde geçen madde söylenmez', async () => {
    const ilk = await denetim(21, false, false);
    expect(await liste()).toEqual([]);
    await k.db.query(`UPDATE tasks SET status = 'DONE', completed_at = now() - interval '18 days' WHERE id IN (SELECT corrective_task_id FROM inspection_answers WHERE inspection_id = $1)`, [ilk]);
    const son = await denetim(7, false, true);
    await k.api(k.A).post('/inspections').send({ branchId: k.A.branchId, formId, plannedDay: istDayAgo(-5) }).expect(201);
    expect(await liste()).toEqual([
      expect.objectContaining({
        text: 'Dolap 0-4 derece mi?', critical: true, branchId: k.A.branchId, formName: 'Haftalık', streak: 2, since: istDayAgo(21), failedFixes: 1, state: 'OPEN', nextDay: istDayAgo(-5),
        last: { inspectionId: son, day: istDayAgo(7), note: '7 gün önce 9 derece' },
      }),
    ]);
    await k.db.query(`UPDATE inspection_answers SET corrective_task_id = NULL WHERE inspection_id = $1`, [son]);
    expect((await liste())[0].state).toBe('RETURNED');
  });

  it('her şube kendi dizisiyle sayılır; arşivlenen denetim sayılmaz', async () => {
    await denetim(6, false, true, k.sube2);
    expect(await liste(mudur2)).toEqual([]);
    const ikinci = await denetim(2, false, true, k.sube2);
    expect((await liste(mudur2)).map((i) => [i.branchName, i.streak])).toEqual([['Kadıköy', 2]]);
    expect(await liste(k.A, { branchId: k.sube2 })).toHaveLength(1);
    await k.api(k.A).post(`/inspections/${ikinci}/archive`).send({});
    expect(await liste(mudur2)).toEqual([]);
  });

  it('son denetimde uygulanamaz denen madde düzelmiş sayılmaz; formdan çıkarılan soru ve arşivlenen form listeden düşer', async () => {
    const before = await liste(k.A, { branchId: k.A.branchId });
    expect(before).toHaveLength(1);
    const id = await denetim(1, true, true);
    await k.db.query(`UPDATE inspection_answers SET na = true, passed = NULL WHERE inspection_id = $1 AND question_id = $2`, [id, before[0].questionId]);
    expect(await liste(k.A, { branchId: k.A.branchId })).toEqual([expect.objectContaining({ questionId: before[0].questionId, streak: 2 })]);
    const ids = (await k.db.query('SELECT question_ids FROM inspection_forms WHERE id = $1', [formId])).rows[0].question_ids;
    await k.db.query('UPDATE inspection_forms SET question_ids = array_remove(question_ids, $2::uuid) WHERE id = $1', [formId, before[0].questionId]);
    expect(await liste(k.A, { branchId: k.A.branchId })).toEqual([]);
    await k.db.query('UPDATE inspection_forms SET question_ids = $2::uuid[], archived_at = now() WHERE id = $1', [formId, ids]);
    expect(await liste(k.A, { branchId: k.A.branchId })).toEqual([]);
    await k.db.query('UPDATE inspection_forms SET archived_at = NULL WHERE id = $1', [formId]);
  });

  it('personel giremez, komşu hesap göremez', async () => {
    await k.api(personel).get('/inspections/repeat-fails').expect(403);
    expect(await k.api(k.B, k.B).get('/inspections/repeat-fails').then((r) => r.body.items ?? [])).toEqual([]);
  });
});
