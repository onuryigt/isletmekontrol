import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';

import { DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(120000);

/**
 * k5-kapanis (9): sunucu kapsam dışı hazır notu ayıkladığında yanıt bunu
 * bildirir (`droppedNotes`: hangi satır/ürün, hangi not). Var olan yanıt
 * alanları değişmez; ayıklama yoksa alan hiç yazılmaz. Kasa komutu, not
 * düzeltme, tekrar gelen istek, çevrimdışı kuyruk (replay) ve paket formu.
 */
describe('k5-kapanis · ayıklanan not yanıtta bildirilir', () => {
  let app: INestApplication, db: Client, a: DeliveryKit;
  let meat: string;

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    a = await deliveryKit(app, 'Not Bildirim');
    const { businessId } = a;
    const cat = (await a.api.post('/pos/menu/categories').send({ businessId, name: 'Yemekler' }).expect(201)).body.id;
    meat = (await a.api.post('/pos/menu/items').send({ businessId, name: 'Köfte', price: 20000, taxRateBp: 1000, menuCategoryId: cat }).expect(201)).body.id;
    const note = (text: string, scope: object = {}) => a.api.post('/pos/note-presets').send({ businessId, text, ...scope }).expect(201);
    await note('Az pişmiş', { categoryIds: [cat] });
    await note('Bol buz', { itemIds: [a.item] });
    await note('Acısız');
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  const open = async () => (await a.t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;

  it('kasa komutu: yanıtta satır, ürün ve çıkan not; ayıklama yoksa alan yok', async () => {
    let t = await open();
    const res = await a.kit.cmd(a.t, t, { type: 'ADD_ITEM', menuItemId: meat, note: 'Az pişmiş · Bol buz · kapıda ver' });
    t = res.ticket;
    const line = t.lines.find((l: { menuItemId: string }) => l.menuItemId === meat);
    expect(res.droppedNotes).toEqual([{ lineId: line.id, menuItemId: meat, name: 'Köfte', notes: ['Bol buz'] }]);
    // Var olan alanlar yerinde.
    expect(res).toMatchObject({ duplicate: false, addedLineIds: [line.id], result: { droppedNotes: ['Bol buz'] } });

    const clean = await a.kit.cmd(a.t, t, { type: 'ADD_ITEM', menuItemId: a.item, note: 'Bol buz · Acısız' });
    expect(clean).not.toHaveProperty('droppedNotes');
    t = clean.ticket;

    // Not düzeltme de bildirir.
    const target = t.lines.find((l: { menuItemId: string }) => l.menuItemId === a.item);
    const set = await a.kit.cmd(a.t, t, { type: 'SET_NOTE', lineId: target.id, note: 'Acısız · Az pişmiş' });
    expect(set.droppedNotes).toEqual([{ lineId: target.id, menuItemId: null, name: target.name, notes: ['Az pişmiş'] }]);
  });

  it('tekrar gelen istek ve çevrimdışı kuyruk (replay): aynı bilgi eşitleme yanıtında', async () => {
    const t = await open();
    const body = { clientOpId: randomUUID(), version: t.version, type: 'ADD_ITEM', menuItemId: a.item, note: 'Az pişmiş · Acısız', offline: true, clientAt: new Date().toISOString() };
    const first = (await a.t.post('/pos/replay').send({ ops: [{ kind: 'COMMAND', ticketId: t.id, body }] }).expect(200)).body.results[0];
    expect(first).toMatchObject({ status: 'ok', droppedNotes: [{ menuItemId: a.item, name: 'Örnek ürün', notes: ['Az pişmiş'] }] });
    const again = (await a.t.post('/pos/replay').send({ ops: [{ kind: 'COMMAND', ticketId: t.id, body }] }).expect(200)).body.results[0];
    expect(again).toMatchObject({ status: 'duplicate', droppedNotes: first.droppedNotes });
    const direct = (await a.t.post(`/pos/tickets/${t.id}/commands`).send(body).expect(200)).body;
    expect(direct).toMatchObject({ duplicate: true, droppedNotes: first.droppedNotes });
  });

  it('paket sipariş formu: yanıtta ayıklanan notlar; tekrar gönderimde de', async () => {
    const order = a.order({ items: [{ menuItemId: a.item, quantity: 1, note: 'Az pişmiş · Bol buz' }, { menuItemId: meat, quantity: 1, note: 'Az pişmiş' }] });
    const res = (await a.post('/orders', order)).body;
    expect(res).toMatchObject({ duplicate: false, droppedNotes: [{ menuItemId: a.item, name: 'Örnek ürün', notes: ['Az pişmiş'] }] });
    expect(res.droppedNotes).toHaveLength(1);
    const again = (await a.post('/orders', order)).body;
    expect(again).toMatchObject({ id: res.id, duplicate: true, droppedNotes: res.droppedNotes });

    const clean = (await a.post('/orders', a.order({ items: [{ menuItemId: meat, quantity: 1, note: 'Az pişmiş' }] }))).body;
    expect(clean).not.toHaveProperty('droppedNotes');
  });
});
