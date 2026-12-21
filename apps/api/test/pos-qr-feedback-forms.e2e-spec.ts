import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import request from 'supertest';
import { defaults } from '../src/pos/delivery/settings';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(120000);
describe('qr2 · özel QR geri bildirim formları', () => {
  let app: INestApplication, db: Client, a: DeliveryKit, b: DeliveryKit;
  let token: string;
  const forms = (k: DeliveryKit) => k.panel + '/feedback-forms';
  const guestForm = async (code = token) => (await request(app.getHttpServer()).get('/pos/qr/feedback-form').set('x-menu-token', code).expect(200)).body.form;
  const send = (dto: object, status = 201, session = randomUUID(), code = token) =>
    request(app.getHttpServer()).post('/pos/qr/feedback').set('x-menu-token', code).send({ session, ...dto }).expect(status);
  const questions = [
    { kind: 'STARS', label: 'Yemekler nasıldı?', required: true, i18n: { en: 'How was the food?' } },
    { kind: 'YES_NO', label: 'Tekrar gelir misiniz?' },
    { kind: 'CHOICE', label: 'Bizi nereden duydunuz?', options: [{ label: 'Arkadaş' }, { label: 'Sosyal medya' }, { label: 'Geçerken' }] },
    { kind: 'TEXT', label: 'Eklemek istedikleriniz' },
  ];

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    a = await deliveryKit(app, 'Form A'); b = await deliveryKit(app, 'Form B');
    const table = await a.table();
    await a.save('/menu', { ...defaults.qr, published: true });
    token = (await a.api.get(a.panel).expect(200)).body.links.find((l: { id: string }) => l.id === table).url.split('#')[1];
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('form yokken misafir sabit formu kullanır; form açılınca sorular sırayla gelir, şube başına tek etkin form', async () => {
    expect(await guestForm()).toBeNull();
    await send({ stars: 4, comment: 'Eski form' });
    await a.api.post(forms(a)).send({ name: 'Boş', questions: [] }).expect(400);
    await a.api.post(forms(a)).send({ name: 'Tek seçenek', questions: [{ kind: 'CHOICE', label: 'Seç', options: [{ label: 'Bir' }] }] }).expect(400);
    await a.api.post(forms(a)).send({ name: 'Bozuk dil', questions: [{ kind: 'TEXT', label: 'Not', i18n: { xx: 'a' } }] }).expect(400);
    const first = (await a.api.post(forms(a)).send({ name: 'Akşam formu', welcome: 'Görüşünüz bizim için değerli.', i18n: { name: { en: 'Evening' } }, questions }).expect(201)).body;
    expect(first.questions.map((q: { kind: string }) => q.kind)).toEqual(['STARS', 'YES_NO', 'CHOICE', 'TEXT']);
    expect(first.questions[2].options).toHaveLength(3);
    expect(first.active).toBe(false);
    expect(await guestForm()).toBeNull();
    await a.api.post(forms(a) + '/' + first.id + '/active').send({ active: true }).expect(200);
    const g = await guestForm();
    expect(g).toMatchObject({ id: first.id, welcome: 'Görüşünüz bizim için değerli.', i18n: { name: { en: 'Evening' } } });
    expect(g.questions[0]).toMatchObject({ kind: 'STARS', required: true, i18n: { en: 'How was the food?' } });
    const second = (await a.api.post(forms(a)).send({ name: 'Öğle formu', questions: [{ kind: 'TEXT', label: 'Not' }] }).expect(201)).body;
    const list = (await a.api.post(forms(a) + '/' + second.id + '/active').send({ active: true }).expect(200)).body.forms;
    expect(list.filter((f: { active: boolean }) => f.active).map((f: { id: string }) => f.id)).toEqual([second.id]);
    expect((await guestForm()).id).toBe(second.id);
    await a.api.post(forms(a) + '/' + first.id + '/active').send({ active: true }).expect(200);
    const audits = (await db.query(`SELECT action FROM audit_logs WHERE account_id=$1 AND action LIKE 'pos.qr_form_%'`, [a.accountId])).rows.map(r => r.action);
    expect(audits).toEqual(expect.arrayContaining(['pos.qr_form_created', 'pos.qr_form_activated']));
    // Başka hesap görmez ve değiştiremez; yetkisiz personel giremez.
    expect((await b.api.get(forms(b)).expect(200)).body.forms).toEqual([]);
    await b.api.get(forms(a)).expect(404);
    await b.api.post(forms(b) + '/' + first.id + '/active').send({ active: false }).expect(404);
    const staff = await a.kit.invite('Personel', [{ branchId: a.branchId }], 'Form Personeli');
    await a.kit.api(staff).get(forms(a)).expect(403);
  });

  it('yanıtlar sunucuda doğrulanır, tek oturum tek görüş, olumsuz yorum şikâyete döner ve rapor soru bazlıdır', async () => {
    const f = await guestForm();
    const [stars, yesNo, choice, text] = f.questions.map((q: { id: string }) => q.id);
    const opts = f.questions[2].options.map((o: { id: string }) => o.id);
    const answer = (...pairs: [string, unknown][]) => ({ formId: f.id, answers: pairs.map(([questionId, value]) => ({ questionId, value })) });
    await send(answer([yesNo, true]), 400); // zorunlu yıldız eksik
    await send(answer([stars, 6]), 400);
    await send(answer([stars, 4], [yesNo, 'evet']), 400);
    await send(answer([stars, 4], [choice, 'yok']), 400);
    await send(answer([stars, 4], [randomUUID(), 'x']), 409);
    await send({ ...answer([stars, 4]), formId: randomUUID() }, 409);
    await send(answer([stars, 4]), 403, randomUUID(), token.replace(a.accountId, b.accountId));
    const session = randomUUID();
    await send(answer([stars, 3], [yesNo, true]), 201, session);
    await send(answer([stars, 5], [yesNo, true], [choice, opts[0]], [text, 'Çok iyiydi']), 201, session);
    await send(answer([stars, 1], [yesNo, false], [choice, opts[1]], [text, 'Çorba soğuktu']));
    await send(answer([stars, 4], [choice, opts[1]]));
    const rows = (await db.query('SELECT count(*)::int AS n FROM pos_qr_feedback WHERE account_id=$1 AND form_id=$2', [a.accountId, f.id])).rows[0].n;
    expect(rows).toBe(3);
    const complaints = (await a.api.get('/pos/complaints/' + a.branchId).expect(200)).body.items;
    expect(complaints).toEqual([expect.objectContaining({ summary: 'Çorba soğuktu', stars: 1 })]);
    const r = (await a.api.get(forms(a) + '/' + f.id + '/report').expect(200)).body;
    expect(r.responses).toBe(3);
    const [s, y, c, t] = r.questions;
    expect(s).toMatchObject({ count: 3, average: 3.3 });
    expect(s.distribution.map((d: { count: number }) => d.count)).toEqual([1, 0, 0, 1, 1]);
    expect(y).toMatchObject({ count: 2, yes: 1, no: 1, yesBp: 5000 });
    expect(c.options.map((o: { count: number }) => o.count)).toEqual([1, 2, 0]);
    expect(t).toMatchObject({ count: 2 });
    expect(r.rows).toHaveLength(3);
    expect(r.rows.some((row: { answers: Record<string, string> }) => row.answers[yesNo] === 'Hayır')).toBe(true);
    const future = (await a.api.get(forms(a) + '/' + f.id + '/report?from=2099-01-01&to=2099-01-02').expect(200)).body;
    expect(future).toMatchObject({ responses: 0, range: { from: '2099-01-01', to: '2099-01-02' } });
    await b.api.get(forms(b) + '/' + f.id + '/report').expect(404);
    // Eski QR raporu da form görüşlerini yıldız ve yorumla gösterir.
    const qr = (await a.api.get(a.panel + '/report').expect(200)).body;
    expect(qr.feedback).toEqual(expect.arrayContaining([expect.objectContaining({ stars: 1, comment: 'Çorba soğuktu' })]));
  });

  it('yanıtlı soru silinmez arşivlenir, türü değişmez; yanıtsız soru silinir; seçenek arşivi raporda kalır', async () => {
    const f = (await a.api.get(forms(a)).expect(200)).body.forms.find((x: { active: boolean }) => x.active);
    const detail = (await a.api.get(forms(a) + '/' + f.id).expect(200)).body;
    const [stars, yesNo, choice, text] = detail.questions;
    expect(stars.answers).toBe(3);
    const keep = (q: { id: string; kind: string; label: string; required: boolean; options?: { id: string; label: string }[] }) =>
      ({ id: q.id, kind: q.kind, label: q.label, required: q.required, options: q.options?.map(o => ({ id: o.id, label: o.label })) });
    await a.api.post(forms(a) + '/' + f.id).send({ name: f.name, questions: [{ ...keep(stars), kind: 'TEXT' }] }).expect(400);
    const unused = (await a.api.post(forms(a) + '/' + f.id).send({ name: f.name, questions: [keep(stars), keep(yesNo), keep(choice), keep(text), { kind: 'TEXT', label: 'Geçici' }] }).expect(200)).body;
    expect(unused.questions).toHaveLength(5);
    // Sıra değişir, yanıtlı metin sorusu ve "Arkadaş" seçeneği kaldırılır, yanıtsız "Geçici" silinir.
    const choiceEdited = { ...keep(choice), options: keep(choice).options!.slice(1) };
    const saved = (await a.api.post(forms(a) + '/' + f.id).send({ name: 'Akşam formu 2', questions: [keep(yesNo), keep(stars), choiceEdited] }).expect(200)).body;
    expect(saved.questions.map((q: { id: string }) => q.id)).toEqual([yesNo.id, stars.id, choice.id]);
    expect(saved.archived.map((q: { id: string }) => q.id)).toEqual([text.id]);
    expect((await db.query('SELECT count(*)::int AS n FROM pos_qr_feedback_questions WHERE form_id=$1', [f.id])).rows[0].n).toBe(4);
    const g = await guestForm();
    expect(g.questions.map((q: { id: string }) => q.id)).toEqual([yesNo.id, stars.id, choice.id]);
    expect(g.questions[2].options.map((o: { label: string }) => o.label)).toEqual(['Sosyal medya', 'Geçerken']);
    await send({ formId: f.id, answers: [{ questionId: text.id, value: 'Eski soru' }, { questionId: stars.id, value: 5 }] }, 409);
    await send({ formId: f.id, answers: [{ questionId: choice.id, value: choice.options[0].id }, { questionId: stars.id, value: 5 }] }, 400);
    const r = (await a.api.get(forms(a) + '/' + f.id + '/report').expect(200)).body;
    const archived = r.questions.find((q: { id: string }) => q.id === text.id);
    expect(archived).toMatchObject({ archived: true, count: 2 });
    const opt = r.questions.find((q: { id: string }) => q.id === choice.id).options.find((o: { label: string }) => o.label === 'Arkadaş');
    expect(opt).toMatchObject({ archived: true, count: 1 });
    // Arşivlenen form misafirden kalkar; misafir sabit forma döner.
    await a.api.post(forms(a) + '/' + f.id + '/archive').expect(200);
    expect(await guestForm()).toBeNull();
    await send({ stars: 5, mood: 'GOOD' });
    const actions = (await db.query(`SELECT action FROM audit_logs WHERE account_id=$1 AND entity_id=$2`, [a.accountId, f.id])).rows.map(r => r.action);
    expect(actions).toEqual(expect.arrayContaining(['pos.qr_form_updated', 'pos.qr_form_archived']));
  });
});
