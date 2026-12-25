import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import request from 'supertest';
import { defaults } from '../src/pos/delivery/settings';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(120000);
type Entry = { id: string; comment?: string | null; seenAt: string | null; seenBy: string | null };
describe('QR görüşünü görüldü yapma', () => {
  let app: INestApplication, db: Client, a: DeliveryKit, b: DeliveryKit;
  let token: string, form: { id: string; questions: { id: string }[] };
  const send = (dto: object, session = randomUUID(), code = token) =>
    request(app.getHttpServer()).post('/pos/qr/feedback').set('x-menu-token', code).send({ session, ...dto }).expect(201);
  const report = async (query = '') => (await a.api.get(a.panel + '/report' + query).expect(200)).body;
  const formReport = async (query = '') => (await a.api.get(`${a.panel}/feedback-forms/${form.id}/report${query}`).expect(200)).body;
  const seen = (dto: object, status = 200, api = a.api) => api.post(a.panel + '/feedback/seen').send(dto).expect(status);
  const byComment = async (comment: string) => (await report()).feedback.find((f: Entry) => f.comment === comment) as Entry;

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    a = await deliveryKit(app, 'Görüş A'); b = await deliveryKit(app, 'Görüş B');
    await a.save('/menu', { ...defaults.qr, published: true });
    token = (await a.api.get(a.panel).expect(200)).body.links.find((l: { id: string | null }) => l.id === null).url.split('#')[1];
    await send({ stars: 5, comment: 'Sabit bir' });
    await send({ stars: 4, comment: 'Sabit iki' });
    form = (await a.api.post(a.panel + '/feedback-forms').send({ name: 'Kısa form', questions: [{ kind: 'STARS', label: 'Puan' }, { kind: 'TEXT', label: 'Not' }] }).expect(201)).body;
    await a.api.post(`${a.panel}/feedback-forms/${form.id}/active`).send({ active: true }).expect(200);
  });
  afterAll(async () => { await db?.end(); await app?.close(); });
  const answers = (stars: number, note: string) => ({ formId: form.id, answers: [{ questionId: form.questions[0].id, value: stars }, { questionId: form.questions[1].id, value: note }] });

  it('kişi ve saat yazılır, görülmemişler süzülür, sayılar döner; ikinci işaret ilkini ezmez', async () => {
    await send(answers(5, 'Form bir')); await send(answers(3, 'Form iki'));
    let r = await report();
    expect(r.totals).toMatchObject({ feedback: 4, unseen: 4 });
    expect(r.feedback[0]).toMatchObject({ seenAt: null, seenBy: null });
    const one = await byComment('Form bir');
    const before = Date.now();
    const done = (await seen({ ids: [one.id], asOf: r.asOf })).body;
    expect(done).toEqual({ updated: 1, unseen: 3, items: [{ id: one.id, seenAt: expect.any(String), seenBy: expect.any(String) }] });
    expect(done.items[0].seenBy).not.toBe('');
    expect(Math.abs(Date.parse(done.items[0].seenAt) - before)).toBeLessThan(60_000);

    r = await report('?seen=false');
    expect(r.totals).toMatchObject({ feedback: 4, unseen: 3 });
    expect(r.feedback.map((f: Entry) => f.comment).sort()).toEqual(['Form iki', 'Sabit bir', 'Sabit iki']);
    expect((await report('?seen=true')).feedback.map((f: Entry) => f.id)).toEqual([one.id]);
    const f = await formReport('?seen=false');
    expect(f).toMatchObject({ responses: 2, unseen: 1 });
    expect(f.rows).toEqual([expect.objectContaining({ seenAt: null, seenBy: null })]);
    expect((await formReport('?seen=true')).rows).toEqual([expect.objectContaining({ id: one.id, seenBy: done.items[0].seenBy })]);
    expect((await formReport()).rows).toHaveLength(2);
    const list = (await a.api.get(a.panel + '/feedback-forms').expect(200)).body;
    expect(list).toMatchObject({ unseen: 3, forms: [{ id: form.id, unseen: 1 }] });

    const manager = a.kit.api(await a.kit.invite('Şube Müdürü', [{ branchId: a.branchId }], 'İkinci Müdür'));
    expect((await seen({ ids: [one.id] }, 200, manager)).body).toMatchObject({ updated: 0, items: done.items });
    const other = await byComment('Sabit bir');
    expect((await seen({ ids: [other.id, one.id, other.id] }, 200, manager)).body).toMatchObject({ updated: 1, unseen: 2, items: [{ id: other.id, seenBy: 'İkinci Müdür' }, done.items[0]] });
    // İşaret kaldırılabilir.
    expect((await seen({ ids: [other.id], seen: false })).body).toEqual({ updated: 1, unseen: 3, items: [{ id: other.id, seenAt: null, seenBy: null }] });
    const audits = (await db.query("SELECT action, meta FROM audit_logs WHERE account_id=$1 AND action LIKE 'pos.qr_feedback_%' ORDER BY created_at", [a.accountId])).rows;
    expect(audits.map(x => [x.action, x.meta.count])).toEqual([['pos.qr_feedback_seen', 1], ['pos.qr_feedback_seen', 1], ['pos.qr_feedback_unseen', 1]]);
  });

  it('misafir yanıtını değiştirince görüş yeniden görülmemiş olur; aynı isteğin tekrarı işareti kaldırmaz', async () => {
    const session = randomUUID();
    await send(answers(4, 'Değişecek'), session);
    const entry = await byComment('Değişecek');
    await seen({ ids: [entry.id] });
    await send(answers(4, 'Değişecek'), session);
    expect((await byComment('Değişecek')).seenAt).not.toBeNull();
    const { asOf } = await report();
    await send(answers(2, 'Değişecek'), session); // yalnız yıldız değişti
    expect(await byComment('Değişecek')).toMatchObject({ id: entry.id, seenAt: null, seenBy: null });
    // Ekrandaki eski listeyle işaretleyen kişi yeni yanıtı görmemiştir.
    expect((await seen({ ids: [entry.id], asOf })).body).toMatchObject({ updated: 0, items: [{ id: entry.id, seenAt: null }] });
    expect((await seen({ ids: [entry.id], asOf: (await report()).asOf })).body).toMatchObject({ updated: 1 });
  });

  it('iki kişi aynı anda işaretlerse tek kişi yazılır', async () => {
    await send(answers(5, 'Yarış'));
    const entry = await byComment('Yarış');
    const manager = a.kit.api(await a.kit.invite('Şube Müdürü', [{ branchId: a.branchId }], 'Üçüncü Müdür'));
    const [x, y] = await Promise.all([seen({ ids: [entry.id] }), seen({ ids: [entry.id] }, 200, manager)]);
    expect(x.body.updated + y.body.updated).toBe(1);
    expect(x.body.items).toEqual(y.body.items);
  });

  it('başka hesap, başka şube, izinsiz personel ve bozuk istek reddedilir; biri yabancıysa hiçbiri yazılmaz', async () => {
    const mine = await byComment('Sabit iki');
    await b.save('/menu', { ...defaults.qr, published: true });
    const code = (await b.api.get(b.panel).expect(200)).body.links.find((l: { id: string | null }) => l.id === null).url.split('#')[1];
    await send({ stars: 5 }, randomUUID(), code);
    const foreign = (await b.api.get(b.panel + '/report').expect(200)).body.feedback[0].id;
    await seen({ ids: [mine.id, foreign] }, 404);
    expect((await byComment('Sabit iki')).seenAt).toBeNull();
    await seen({ ids: [mine.id] }, 404, b.api);
    const other = (await a.api.post('/branches').send({ businessId: a.businessId, name: 'Öteki' }).expect(201)).body.id;
    await a.api.post(`/pos/delivery/${other}/feedback/seen`).send({ ids: [mine.id] }).expect(404);
    const manager = a.kit.api(await a.kit.invite('Şube Müdürü', [{ branchId: other }], 'Öteki müdür'));
    expect([403, 404]).toContain((await manager.post(a.panel + '/feedback/seen').send({ ids: [mine.id] })).status);
    await seen({ ids: [mine.id] }, 403, a.kit.api(await a.kit.invite('Personel', [{ branchId: a.branchId }], 'Görüş Personeli')));
    for (const dto of [{ ids: [] }, { ids: ['x'] }, {}, { ids: [mine.id], asOf: 'dün' }, { ids: [mine.id], asOf: '2026-W10-1' }, { ids: [mine.id], asOf: '20261224T101500Z' }]) await seen(dto, 400);
    await a.api.get(a.panel + '/report?seen=belki').expect(400);
    await a.api.get(`${a.panel}/feedback-forms/${form.id}/report?seen=1`).expect(400);
  });
});
