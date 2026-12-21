import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import request from 'supertest';
import { defaults } from '../src/pos/delivery/settings';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(120000);
describe('QR görüşleri, şikâyet akışı ve QR raporu', () => {
  let app: INestApplication, db: Client, a: DeliveryKit, b: DeliveryKit;
  let table: string, token: string;
  const feedback = (dto: object, session = randomUUID(), code = token, status = 201) =>
    request(app.getHttpServer()).post('/pos/qr/feedback').set('x-menu-token', code).send({ session, ...dto }).expect(status);
  const base = (k: DeliveryKit) => '/pos/complaints/' + k.branchId;

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    a = await deliveryKit(app, 'Şikâyet A'); b = await deliveryKit(app, 'Şikâyet B');
    table = await a.table();
    await a.save('/menu', { ...defaults.qr, published: true });
    token = (await a.api.get(a.panel).expect(200)).body.links.find((l: { id: string }) => l.id === table).url.split('#')[1];
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('olumsuz ve yorumlu görüş masa bilgisiyle kendiliğinden şikâyet olur, olumlu görüş olmaz', async () => {
    await feedback({ stars: 5, comment: 'Harika' });
    await feedback({ stars: 3 });
    const session = randomUUID();
    await feedback({ stars: 1, comment: 'Yemek soğuktu' }, session);
    await feedback({ stars: 2, comment: 'Yemek soğuk ve geç geldi' }, session);
    const list = (await a.api.get(base(a)).expect(200)).body;
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ number: 1, source: 'QR', status: 'NEW', category: 'UNCLASSIFIED', stars: 2, summary: 'Yemek soğuk ve geç geldi' });
    expect(list.items[0].table).toBeTruthy();
    expect(list.counts).toMatchObject({ NEW: 1, ALL: 1, OVERDUE: 0, CLOSED: 0 });
    const detail = (await a.api.get(base(a) + '/' + list.items[0].id).expect(200)).body;
    expect(detail.events).toEqual([expect.objectContaining({ kind: 'OPENED', actor: null })]);
    expect((await b.api.get(base(b)).expect(200)).body.items).toEqual([]);
    await b.api.get(base(b) + '/' + list.items[0].id).expect(404);
    await b.api.get(base(a)).expect(404);
  });

  it('akış sırası zorunludur: sınıf → açıklama → müşteriye dönüş → kapatma; gıda güvenliği kritik olur', async () => {
    const { id } = (await a.api.post(base(a)).send({ source: 'PHONE', summary: 'Tatlıda yabancı madde' }).expect(201)).body;
    const act = (body: object, status = 201) => a.api.post(base(a) + '/' + id + '/action').send(body).expect(status);
    await act({ action: 'EXPLAIN', note: 'İnceledik' }, 400);
    await act({ action: 'CLASSIFY', category: 'FOOD_SAFETY' });
    await act({ action: 'CLOSE' }, 409);
    await act({ action: 'REPLY', channel: 'NO_CONTACT', note: 'Döndük' }, 400);
    const explained = (await act({ action: 'EXPLAIN', note: 'Mutfak kontrol edildi, parti ayrıldı.' })).body;
    expect(explained).toMatchObject({ status: 'IN_PROGRESS', critical: true, category: 'FOOD_SAFETY', explanation: 'Mutfak kontrol edildi, parti ayrıldı.' });
    expect(explained.firstResponseAt).toBeTruthy();
    await act({ action: 'REPLY', channel: 'PHONE', note: 'Arandı' }, 400);
    await act({ action: 'CONTACT', contact: '05000000000' }, 400);
    await act({ action: 'CONTACT', contact: '05000000000', consent: 'EXPLICIT_CONSENT' });
    const raw = (await db.query('SELECT contact_cipher FROM pos_complaints WHERE id=$1', [id])).rows[0].contact_cipher;
    expect(raw).toBeTruthy();
    expect(raw).not.toContain('5000000000');
    await act({ action: 'REPLY', channel: 'PHONE', note: 'Arandı, özür dilendi.' });
    const closed = (await act({ action: 'CLOSE', satisfied: true, note: 'Müşteri memnun' })).body;
    expect(closed).toMatchObject({ status: 'CLOSED', satisfied: true, contact: '05000000000' });
    expect(closed.events.map((e: { kind: string }) => e.kind)).toEqual(['OPENED', 'CLASSIFIED', 'EXPLAINED', 'UPDATED', 'REPLIED', 'CLOSED']);
    expect(JSON.stringify(closed.events)).not.toContain('05000000000');
    await act({ action: 'EXPLAIN', note: 'Tekrar' }, 409);
    await act({ action: 'REOPEN' }, 400);
    expect((await act({ action: 'REOPEN', note: 'Müşteri yeniden aradı' })).body.status).toBe('IN_PROGRESS');
    const counts = (await a.api.get(base(a) + '?tab=CRITICAL').expect(200)).body;
    expect(counts.items.map((i: { id: string }) => i.id)).toEqual([id]);
    expect((await a.api.get(base(a) + '?q=yabancı').expect(200)).body.items).toHaveLength(1);
    await b.api.post(base(b) + '/' + id + '/action').send({ action: 'NOTE', note: 'x' }).expect(404);
  });

  it('süresi geçen açıklama ayrı sekmede görünür; görüş elle bir kez çevrilir', async () => {
    const { id } = (await a.api.post(base(a)).send({ source: 'GOOGLE', summary: 'Garson ilgisizdi', stars: 2 }).expect(201)).body;
    await db.query("UPDATE pos_complaints SET due_at=now() - interval '1 hour' WHERE id=$1", [id]);
    const overdue = (await a.api.get(base(a) + '?tab=OVERDUE').expect(200)).body;
    expect(overdue.items).toEqual([expect.objectContaining({ id, overdue: true })]);
    const session = randomUUID();
    await feedback({ stars: 4, comment: 'Müzik çok yüksekti' }, session);
    const report = (await a.api.get(a.panel + '/report').expect(200)).body;
    const row = report.feedback.find((f: { comment: string }) => f.comment === 'Müzik çok yüksekti');
    expect(row).toMatchObject({ complaint: null });
    const first = (await a.api.post(base(a) + '/from-feedback/' + row.id).expect(201)).body;
    const second = (await a.api.post(base(a) + '/from-feedback/' + row.id).expect(201)).body;
    expect(first.created).toBe(true);
    expect(second).toEqual({ id: first.id, created: false });
    await b.api.post(base(b) + '/from-feedback/' + row.id).expect(404);
  });

  it('QR raporu tarih aralığı, toplamlar ve görüş özetini verir', async () => {
    const r = (await a.api.get(a.panel + '/report').expect(200)).body;
    expect(r.range.to >= r.range.from).toBe(true);
    expect(r.totals).toMatchObject({ feedback: 4, complaints: 2 });
    expect(r.totals.avgStars).toBe(3.5);
    expect(Array.isArray(r.categories)).toBe(true);
    expect(r.hours).toHaveLength(24);
    const old = (await a.api.get(a.panel + '/report?from=2020-01-01&to=2020-01-31').expect(200)).body;
    expect(old.totals.feedback).toBe(0);
    await a.api.get(a.panel + '/report?from=2020-02-01&to=2020-01-01').expect(400);
  });
});
