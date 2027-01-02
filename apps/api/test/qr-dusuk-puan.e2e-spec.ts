import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import request from 'supertest';
import { defaults } from '../src/pos/delivery/settings';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(120000);
describe('düşük puanın hesabı ve nedeni', () => {
  let app: INestApplication, db: Client, a: DeliveryKit, tableId: string, token: string, pide: string;
  const ticket = async () => (await a.t.post('/pos/tickets').send({ tableId, clientOpId: randomUUID() }).expect(200)).body.ticket;
  const close = (ago = '0 minutes') => db.query("UPDATE pos_tickets SET status='PAID', closed_at=now() - $2::interval WHERE table_id=$1 AND status='OPEN'", [tableId, ago]);
  const send = (dto: object, session: string = randomUUID()) => request(app.getHttpServer()).post('/pos/qr/feedback').set('x-menu-token', token).send({ session, ...dto }).expect(201);
  const visit = async () => { const session = randomUUID(); await request(app.getHttpServer()).post('/pos/qr/visit').set('x-menu-token', token).send({ session }).expect(201); return session; };
  const report = async () => (await a.api.get(a.panel + '/report').expect(200)).body;
  const last = async () => (await report()).feedback[0];
  /** Bir hesap açılır, ürün eklenir, puan verilir ve ödenir. */
  const meal = async (stars: number, menuItemId: string, wait = 10) => {
    let tk = await ticket();
    tk = (await a.kit.cmd(a.t, tk, { type: 'ADD_ITEM', menuItemId, quantity: 1 })).ticket;
    tk = (await a.kit.cmd(a.t, tk, { type: 'SEND' })).ticket;
    await db.query(`UPDATE pos_kitchen_items SET sent_at = now() - make_interval(mins => $2), ready_at = now() WHERE ticket_id = $1`, [tk.id, wait]);
    await send({ stars });
    await close();
    return tk;
  };

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    a = await deliveryKit(app, 'Puan Kafe');
    tableId = await a.table();
    await a.save('/menu', { ...defaults.qr, published: true });
    token = ((await a.api.get(a.panel).expect(200)).body.links as { id: string | null; url: string }[]).find((l) => l.id === tableId)!.url.split('#')[1];
    pide = (await a.api.post('/pos/menu/items').send({ businessId: a.businessId, name: 'Pide', price: 9000, taxRateBp: 1000 }).expect(201)).body.id;
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('memnun kalmayanların yorumlarında üç kez geçen konu sayısıyla gelir, memnun kalanınki sayılmaz', async () => {
    await send({ stars: 5, comment: 'Hiç beklemedik' });
    for (const comment of ['Yemek soğuk geldi', 'ÇORBA SOĞUKTU']) await send({ stars: 2, comment });
    expect((await report()).topics).toBeNull();
    await send({ mood: 'BAD', comment: 'soguk ve cok bekledik' });
    const r = await report();
    expect(r.topics).toEqual({ comments: 3, topics: [{ key: 'COLD', count: 3 }] });
    expect(r.feedback.map((f: { topics: string[] }) => f.topics)).toEqual([['WAIT', 'COLD'], ['COLD'], ['COLD'], []]);
    // Kendi formunda sorunun metni misafirin sözü sayılmaz.
    const form = (await a.api.post(a.panel + '/feedback-forms').send({ name: 'Form', questions: [{ kind: 'STARS', label: 'Puan' }, { kind: 'TEXT', label: 'Temizlik' }, { kind: 'TEXT', label: 'Çorba' }] }).expect(201)).body;
    await a.api.post(a.panel + '/feedback-forms/' + form.id + '/active').send({ active: true }).expect(200);
    for (let n = 0; n < 3; n++) await send({ formId: form.id, answers: form.questions.map((q: { id: string; kind: string; label: string }) => (q.kind === 'STARS' ? { questionId: q.id, value: 1 } : { questionId: q.id, value: q.label === 'Çorba' ? 'soğuktu' : 'iyiydi' })) });
    const f = await report();
    expect(f.feedback[0].comment).toContain('Temizlik: iyiydi');
    expect(f.feedback[0].topics).toEqual(['COLD']);
    expect(f.topics).toEqual({ comments: 6, topics: [{ key: 'COLD', count: 6 }] });
    await a.api.post(a.panel + '/feedback-forms/' + form.id + '/active').send({ active: false }).expect(200);
    await db.query('DELETE FROM pos_qr_feedback WHERE branch_id = $1', [a.branchId]);
  });

  it('görüş o an masadaki hesaba bağlanır; ödedikten az sonra verilen puan da sayılır, boş masanınki bağlanmaz', async () => {
    await send({ stars: 1 });
    expect((await last()).bill).toBeNull();
    const tk = await meal(5, pide);
    expect((await last()).bill).toEqual({ number: tk.number, products: ['Pide'], wait: 10 });
    await send({ stars: 4 });
    expect((await last()).bill).toMatchObject({ number: tk.number });
    // Kapanan hesaptan sonra menüyü yeni okutan, masaya yeni oturmuş olabilir.
    await send({ stars: 4 }, await visit());
    expect((await last()).bill).toBeNull();
    // Mutfak "hazır"a ödemeden sonra basarsa süre yazılmaz.
    await db.query("UPDATE pos_kitchen_items SET ready_at = now() + interval '3 hours' WHERE ticket_id = $1", [tk.id]);
    await send({ stars: 4 });
    expect((await last()).bill).toMatchObject({ number: tk.number, wait: null });
    await db.query("UPDATE pos_tickets SET opened_at = opened_at - interval '2 hours', closed_at = now() - interval '40 minutes' WHERE id = $1", [tk.id]);
    await send({ stars: 4 });
    expect((await last()).bill).toBeNull();
  });

  it('kimin hesabı olduğu belli değilse bağlanmaz: yeni oturan, çok önce okutan ve masası değişen', async () => {
    await meal(5, pide);
    await ticket();
    await send({ stars: 1 });
    expect((await last()).bill).toBeNull();
    await db.query("UPDATE pos_tickets SET closed_at = now() - interval '40 minutes' WHERE table_id = $1 AND status = 'PAID'", [tableId]);
    const old = await visit();
    await db.query("UPDATE pos_qr_visits SET created_at = created_at - interval '50 minutes' WHERE account_id = $1", [a.accountId]);
    await send({ stars: 1 }, old);
    expect((await last()).bill).toBeNull();
    await send({ stars: 3 }, await visit());
    expect((await last()).bill).not.toBeNull();
    await close('40 minutes');

    const moved = await visit();
    const tk = await ticket();
    const area = (await a.api.post('/pos/areas').send({ branchId: a.branchId, name: 'Bahçe' }).expect(201)).body.id;
    const other = (await a.api.put(`/pos/areas/${area}/layout`).send({ layoutVersion: 1, tables: [{ name: 'B1', shape: 'RECT', x: 0, y: 0, w: 1, h: 1, rotation: 0, seats: 4 }], fixtures: [] }).expect(200)).body.tables[0].id;
    await a.kit.cmd(a.t, tk, { type: 'MOVE_TABLE', tableId: other });
    await ticket();
    await send({ stars: 1 }, moved);
    expect((await last()).bill).toBeNull();
    await close('40 minutes');

    // Hesabı başka masanın hesabıyla birleşen misafirin puanı da eski masaya oturanlara yazılmaz.
    const joined = await visit();
    await a.kit.cmd(a.t, await ticket(), { type: 'MERGE', targetTicketId: tk.id });
    await ticket();
    await send({ stars: 1 }, joined);
    expect((await last()).bill).toBeNull();
    await close('40 minutes');

    // Aynı masadaki iki hesap birleşince misafirin hesabı yine masasındadır.
    const both = await visit(), kept = await ticket();
    const other2 = (await a.t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    await db.query('UPDATE pos_tickets SET table_id = $2 WHERE id = $1', [other2.id, tableId]);
    await a.kit.cmd(a.t, other2, { type: 'MERGE', targetTicketId: kept.id });
    await send({ stars: 1 }, both);
    expect((await last()).bill).toMatchObject({ number: kept.number });
    await close('40 minutes');
  });

  it('düşük puanlı hesaplarda öne çıkan ürün bulunur; üçten az düşük puanda neden yazılmaz', async () => {
    await db.query('DELETE FROM pos_qr_feedback WHERE account_id = $1', [a.accountId]);
    const aside = async () => {
      await db.query("UPDATE pos_tickets SET opened_at = opened_at - interval '1 hour', closed_at = closed_at - interval '1 hour' WHERE table_id = $1", [tableId]);
      await db.query("UPDATE pos_kitchen_items SET sent_at = sent_at - interval '1 hour', ready_at = ready_at - interval '1 hour' WHERE ticket_id IN (SELECT id FROM pos_tickets WHERE table_id = $1)", [tableId]);
      await db.query("UPDATE pos_qr_feedback SET created_at = created_at - interval '1 hour' WHERE account_id = $1", [a.accountId]);
    };
    const round = async (stars: number, id: string) => { await aside(); await meal(stars, id, stars < 3 ? 35 : 12); };
    for (const s of [1, 2, 5, 4]) await round(s, a.item);
    for (let i = 0; i < 6; i++) await round(5, pide);
    expect((await report()).lowScores).toBeNull();
    for (const s of [1, 2]) await round(s, a.item);
    expect((await report()).lowScores).toMatchObject({ bills: 12, low: 4, products: [{ itemId: a.item, name: 'Örnek ürün', bills: 6, low: 4 }], wait: { low: 35, others: 12 } });
  });
});
