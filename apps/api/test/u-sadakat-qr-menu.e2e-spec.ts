import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import request from 'supertest';

import { readZip } from '../src/pos-hub/zip';
import { defaults } from '../src/pos/delivery/settings';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(120000);

const binary = (res: NodeJS.ReadableStream, cb: (e: Error | null, b: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

/** u-sadakat-qr: hazır not kapsamı ve sırası (9), masa SVG/zip (22), QR menüde Wi-Fi karekodu (53). */
describe('Üstünlük turu · hazır not, masa SVG, Wi-Fi karekodu', () => {
  let app: INestApplication, db: Client, a: DeliveryKit, b: DeliveryKit;
  let table: string, token: string;
  const menu = { ...defaults.qr, published: true };
  const http = () => request(app.getHttpServer());
  const guestMenu = async () => (await http().get('/pos/qr').set('x-menu-token', token).expect(200)).body;

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    a = await deliveryKit(app, 'Not A'); b = await deliveryKit(app, 'Not B');
    table = await a.table();
    await a.save('/menu', menu);
    token = (await a.api.get(a.panel).expect(200)).body.links.find((l: { id: string }) => l.id === table).url.split('#')[1];
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('9 · hazır not kapsamı sunucuda denetlenir, pakette kapsam ve kullanım sırası gelir', async () => {
    const { businessId } = a;
    const parent = (await a.api.post('/pos/menu/categories').send({ businessId, name: 'Yemekler' }).expect(201)).body.id;
    const child = (await a.api.post('/pos/menu/categories').send({ businessId, name: 'Izgara', parentId: parent }).expect(201)).body.id;
    const meat = (await a.api.post('/pos/menu/items').send({ businessId, name: 'Köfte', price: 20000, taxRateBp: 1000, menuCategoryId: child }).expect(201)).body.id;
    const foreign = (await b.api.post('/pos/menu/items').send({ businessId: b.businessId, name: 'Yabancı', price: 100, taxRateBp: 1000 }).expect(201)).body.id;
    const note = (text: string, scope: object = {}, status = 201) => a.api.post('/pos/note-presets').send({ businessId, text, ...scope }).expect(status);
    const rare = (await note('Az pişmiş', { categoryIds: [parent] })).body;
    expect(rare).toMatchObject({ itemIds: [], categoryIds: [parent], uses: 0 });
    const ice = (await note('Bol buz', { itemIds: [a.item] })).body;
    const mild = (await note('Acısız')).body;
    // Başka hesabın ürünü ve var olmayan kategori kapsamda kullanılamaz.
    expect((await note('Yabancı', { itemIds: [foreign] }, 400)).body.message).toMatch(/ürün bu işletmede bulunamadı/);
    await note('Hayalet', { categoryIds: [randomUUID()] }, 400);
    await note('Çift', { itemIds: [a.item, a.item] }, 400);
    await a.api.patch('/pos/note-presets/' + mild.id).send({ itemIds: [foreign] }).expect(400);

    // Dün yazılan satır notları kullanım sayılır (bugünkü kullanım paketi gün içinde değiştirmez).
    let t = (await a.t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    for (const [id, text] of [[a.item, 'acısız'], [meat, 'Acısız, BOL BUZ'], [a.item, 'Bol buz'], [meat, 'Acısız']]) {
      t = (await a.kit.cmd(a.t, t, { type: 'ADD_ITEM', menuItemId: id, note: text })).ticket;
    }
    t = (await a.kit.cmd(a.t, t, { type: 'ADD_ITEM', menuItemId: a.item, note: 'Az pişmiş' })).ticket;
    await db.query(`UPDATE pos_ticket_lines SET created_at = now() - interval '1 day' WHERE ticket_id=$1 AND note <> 'Az pişmiş'`, [t.id]);
    const pkg = (await a.t.get('/pos/menu/terminal').expect(200)).body;
    expect(pkg.notePresets.map((n: { text: string }) => n.text)).toEqual(['Acısız', 'Bol buz', 'Az pişmiş']);
    expect(pkg.notePresets).toEqual(expect.arrayContaining([
      { id: rare.id, text: 'Az pişmiş', categoryIds: [parent] }, { id: ice.id, text: 'Bol buz', itemIds: [a.item] }, { id: mild.id, text: 'Acısız' },
    ]));
    const panel = (await a.api.get('/pos/note-presets').query({ businessId }).expect(200)).body;
    expect(panel).toMatchObject({ usageDays: 30, top: 5 });
    expect(Object.fromEntries(panel.notes.map((n: { text: string; uses: number }) => [n.text, n.uses]))).toEqual({ 'Az pişmiş': 0, 'Bol buz': 2, 'Acısız': 3 });

    // Kapsamı boşaltınca not her üründe görünür.
    expect((await a.api.patch('/pos/note-presets/' + rare.id).send({ categoryIds: [] }).expect(200)).body).toMatchObject({ categoryIds: [], itemIds: [] });
    const after = (await a.t.get('/pos/menu/terminal').expect(200)).body.notePresets.find((n: { id: string }) => n.id === rare.id);
    expect(after).toEqual({ id: rare.id, text: 'Az pişmiş' });
    expect((await db.query(`SELECT 1 FROM audit_logs WHERE account_id=$1 AND action='pos.note_preset_updated'`, [a.accountId])).rowCount).toBeGreaterThan(0);
  });

  it('22 · masa kodu tek masa için SVG, bütün masalar için SVG zip olarak iner', async () => {
    const svg = await a.api.get(a.panel + '/codes').query({ card: table, format: 'svg' }).buffer(true).parse(binary).expect(200);
    expect(svg.headers['content-type']).toContain('image/svg+xml');
    const text = (svg.body as Buffer).toString('utf8');
    expect(text).toContain('<svg');
    expect(text).toContain('>M1</text>');
    expect(text).toContain('width="60mm"');
    const zip = await a.api.get(a.panel + '/codes').query({ format: 'zip' }).buffer(true).parse(binary).expect(200);
    expect(zip.headers['content-type']).toContain('application/zip');
    const entries = readZip(zip.body as Buffer);
    expect(entries.map((e) => e.name)).toEqual(expect.arrayContaining(['masa-kodlari/M1.svg', 'masa-kodlari/Şube menüsü.svg', 'masa-kodlari/İşletme menüsü.svg']));
    expect(entries.every((e) => e.data.toString('utf8').includes('<svg'))).toBe(true);
    await a.api.get(a.panel + '/codes').query({ format: 'svg' }).expect(400);
    await a.api.get(a.panel + '/codes').query({ format: 'zip', card: table }).expect(400);
    await a.api.get(a.panel + '/codes').query({ format: 'png' }).expect(400);
    await a.api.get(a.panel + '/codes').expect(200).expect('Content-Type', /pdf/);
    await b.api.get(b.panel + '/codes').query({ card: table, format: 'svg' }).expect(404);
  });

  it('53 · Wi-Fi karekodu yalnız açıkken misafir menüsüne gelir', async () => {
    await a.api.put('/pos/branch-info/' + a.branchId).send({ wifi: [{ ssid: 'Kafe;Misafir', password: 'gizli:1', label: 'Bahçe' }, { ssid: 'Açık ağ' }] }).expect(200);
    expect((await guestMenu()).wifiNetworks).toEqual([]);
    await a.save('/menu', { ...menu, wifiQr: true });
    const wifi = (await guestMenu()).wifiNetworks;
    expect(wifi).toEqual([
      expect.objectContaining({ ssid: 'Kafe;Misafir', label: 'Bahçe', password: 'gizli:1' }),
      expect.objectContaining({ ssid: 'Açık ağ', password: null }),
    ]);
    for (const w of wifi) expect(Buffer.from(w.qr.replace('data:image/svg+xml;base64,', ''), 'base64').toString('utf8')).toContain('<svg');
    expect((await guestMenu()).style.wifiQr).toBe(true);
    await a.save('/menu', { ...menu, wifiQr: 'evet' }, 400);
    await a.save('/menu', menu);
  });
});
