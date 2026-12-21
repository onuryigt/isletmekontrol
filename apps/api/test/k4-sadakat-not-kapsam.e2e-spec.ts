import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';

import { DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(120000);

/**
 * k4-sadakat 4: kapsam dışı hazır not sunucuda ayıklanır (reddedilmez).
 * Personelin yazdığı yollarda (kasa komutu, paket sipariş formu) ayraçla
 * ayrılmış parça kapsam dışı bir hazır notla aynıysa çıkar; elle yazılan
 * başka metin ve kapsamdaki not kalır, çıkan parça olay kaydına yazılır.
 */
describe('k4-sadakat · hazır not kapsamı sunucuda', () => {
  let app: INestApplication, db: Client, a: DeliveryKit;
  let meat: string;

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    a = await deliveryKit(app, 'Kapsam A');
    const { businessId } = a;
    const parent = (await a.api.post('/pos/menu/categories').send({ businessId, name: 'Yemekler' }).expect(201)).body.id;
    const child = (await a.api.post('/pos/menu/categories').send({ businessId, name: 'Izgara', parentId: parent }).expect(201)).body.id;
    meat = (await a.api.post('/pos/menu/items').send({ businessId, name: 'Köfte', price: 20000, taxRateBp: 1000, menuCategoryId: child }).expect(201)).body.id;
    const note = (text: string, scope: object = {}) => a.api.post('/pos/note-presets').send({ businessId, text, ...scope }).expect(201);
    await note('Az pişmiş', { categoryIds: [parent] });
    await note('Bol buz', { itemIds: [a.item] });
    await note('Acısız');
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  const lineNotes = async (ticketId: string) =>
    (await db.query(`SELECT menu_item_id, note FROM pos_ticket_lines WHERE ticket_id=$1 AND parent_line_id IS NULL ORDER BY created_at, id`, [ticketId])).rows;

  it('kasa komutu: kapsam dışı parça çıkar, kapsamdaki ve elle yazılan kalır, kayda düşer', async () => {
    let t = (await a.t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    // Alt kategorideki ürün üst kategorinin notunu alır; "Bol buz" yalnız öbür üründe.
    t = (await a.kit.cmd(a.t, t, { type: 'ADD_ITEM', menuItemId: meat, note: 'Az pişmiş · Bol buz · kapıda ver' })).ticket;
    t = (await a.kit.cmd(a.t, t, { type: 'ADD_ITEM', menuItemId: a.item, note: 'az PİŞMİŞ' })).ticket;
    t = (await a.kit.cmd(a.t, t, { type: 'ADD_ITEM', menuItemId: a.item, note: 'Bol buz · Acısız' })).ticket;
    // Virgülle yazılmış serbest metin hazır notla birebir aynı değildir; dokunulmaz.
    t = (await a.kit.cmd(a.t, t, { type: 'ADD_ITEM', menuItemId: a.item, note: 'Az pişmiş, sıcak' })).ticket;
    expect(await lineNotes(t.id)).toEqual([
      { menu_item_id: meat, note: 'Az pişmiş · kapıda ver' },
      { menu_item_id: a.item, note: null },
      { menu_item_id: a.item, note: 'Bol buz · Acısız' },
      { menu_item_id: a.item, note: 'Az pişmiş, sıcak' },
    ]);
    const ev = await db.query(`SELECT payload FROM pos_ticket_events WHERE ticket_id=$1 AND type='ADD_ITEM' ORDER BY created_at`, [t.id]);
    expect(ev.rows.map((r) => r.payload.droppedNotes ?? null)).toEqual([['Bol buz'], ['az PİŞMİŞ'], null, null]);

    // Not düzeltme de aynı kurala uyar.
    const line = t.lines.find((l: { menuItemId: string; note: string | null }) => l.menuItemId === a.item && l.note === 'Bol buz · Acısız');
    t = (await a.kit.cmd(a.t, t, { type: 'SET_NOTE', lineId: line.id, note: 'Acısız · Az pişmiş' })).ticket;
    expect(t.lines.find((l: { id: string }) => l.id === line.id).note).toBe('Acısız');
    const setNote = await db.query(`SELECT payload FROM pos_ticket_events WHERE ticket_id=$1 AND type='SET_NOTE'`, [t.id]);
    expect(setNote.rows[0].payload).toMatchObject({ note: 'Acısız', droppedNotes: ['Az pişmiş'] });
  });

  it('paket sipariş formu: kapsam dışı parça çıkar, sipariş reddedilmez', async () => {
    const res = (await a.post('/orders', a.order({ items: [{ menuItemId: a.item, quantity: 1, note: 'Az pişmiş · Bol buz' }, { menuItemId: meat, quantity: 1, note: 'Az pişmiş' }] }))).body;
    const { rows: [d] } = await db.query(`SELECT ticket_id FROM pos_deliveries WHERE id=$1`, [res.id]);
    expect(await lineNotes(d.ticket_id)).toEqual([
      { menu_item_id: a.item, note: 'Bol buz' },
      { menu_item_id: meat, note: 'Az pişmiş' },
    ]);
  });
});
