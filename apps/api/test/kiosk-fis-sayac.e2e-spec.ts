/** Kioska özel fiş alt metni ve misafire gösterilen "bugün satılan" sayacı. */
import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import request from 'supertest';
import { PrismaService } from '../src/db/prisma.service';
import { PosReceiptsService } from '../src/pos/printing/receipts.service';
import { defaults } from '../src/pos/delivery/settings';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(180000);

describe('kiosk fiş metni ve satış sayacı', () => {
  let app: INestApplication, db: Client, a: DeliveryKit, b: DeliveryKit;
  let kiosk: ReturnType<DeliveryKit['kit']['terminal']>, token: string, tableId: string;
  const id: Record<string, string> = {};
  const path = '/pos/qr/kiosk';

  const category = async (name: string, parentId?: string) =>
    (await a.api.post('/pos/menu/categories').send({ businessId: a.businessId, name, ...(parentId ? { parentId } : {}) }).expect(201)).body.id as string;
  const item = async (name: string, menuCategoryId: string, extra: object = {}) =>
    (await a.api.post('/pos/menu/items').send({ businessId: a.businessId, name, price: 1000, taxRateBp: 1000, menuCategoryId, ...extra }).expect(201)).body.id as string;
  const setKiosk = async (dto: object, status = 200) => (await a.api.put(a.panel + '/kiosk').send(dto).expect(status)).body;
  const setCounter = async (dto: object, status = 200) => (await a.api.put(a.panel + '/sales-counter').send(dto).expect(status)).body;
  const sell = async (menuItemId: string, quantity: number) => {
    const m = (await kiosk.get(path).expect(200)).body;
    const order = (await kiosk.post(path + '/order').send({ session: m.session, ticketToken: m.ticketToken, requestId: randomUUID(), lines: [{ menuItemId, quantity }] }).expect(201)).body.id as string;
    return (await db.query('SELECT ticket_id FROM pos_qr_requests WHERE id = $1', [order])).rows[0].ticket_id as string;
  };
  const qr = async () => (await request(app.getHttpServer()).get('/pos/qr').set('x-menu-token', token).expect(200)).body.items as { id: string; soldToday?: number }[];
  const onKiosk = async () => (await kiosk.get(path).expect(200)).body.items as { id: string; soldToday?: number }[];
  const sold = (items: { id: string; soldToday?: number }[]) => Object.fromEntries(items.filter((i) => i.soldToday !== undefined).map((i) => [Object.keys(id).find((k) => id[k] === i.id), i.soldToday]));
  const footer = async (ticketId: string) => {
    const scope = { accountId: a.accountId, businessId: a.businessId, branchId: a.branchId };
    return app.get(PrismaService).run(scope, async (tx) => (await app.get(PosReceiptsService).billData(tx, scope, ticketId, 'RECEIPT')).footer);
  };

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    a = await deliveryKit(app, 'Sayaç A');
    b = await deliveryKit(app, 'Sayaç B');
    tableId = await a.table();
    const stationId = (await a.api.post('/pos/stations').send({ businessId: a.businessId, name: 'Mutfak', isDefault: true }).expect(201)).body.id;
    await a.api.post('/pos/printers').send({ branchId: a.branchId, name: 'Mutfak', kind: 'KDS', connection: 'NONE', stationId }).expect(201);
    await a.save('/menu', { ...defaults.qr, published: true, orders: true, kiosk: true, direct: true });
    token = (await a.api.get(a.panel).expect(200)).body.links.find((l: { id: string }) => l.id === tableId).url.split('#')[1];
    const food = await category('Yemekler');
    id.food = food;
    id.grill = await category('Izgaralar', food);
    id.drinks = await category('İçecekler');
    id.burger = await item('Burger', food);
    id.kofte = await item('Köfte', id.grill);
    id.cola = await item('Kola', id.drinks);
    const t = await a.kit.pairedTerminal(a.owner, a.branchId, 'KIOSK 1');
    const profile = (await a.api.post('/pos/terminal-profiles').send({ businessId: a.businessId, name: 'Kiosk', role: 'KIOSK' }).expect(201)).body;
    await a.api.patch('/pos/terminals/' + t.id).send({ profileId: profile.id }).expect(200);
    kiosk = a.kit.terminal(t.deviceToken);
    await a.api.put('/pos/branch-info/' + a.branchId).send({ receiptFooter: 'Yine bekleriz' }).expect(200);
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('kiosk fişi kendi alt metnini, masa fişi şubenin metnini basar', async () => {
    const order = await sell(id.cola, 1);
    expect(await footer(order)).toBe('Yine bekleriz');
    expect(await setKiosk({})).toMatchObject({ receiptFooter: null });
    expect(await setKiosk({ receiptFooter: '  Numaranız ekranda çağrılır.\nAfiyet olsun ' })).toMatchObject({ receiptFooter: 'Numaranız ekranda çağrılır.\nAfiyet olsun' });
    expect(await footer(order)).toBe('Numaranız ekranda çağrılır.\nAfiyet olsun');
    const table = (await a.t.post('/pos/tickets').send({ tableId, clientOpId: randomUUID() }).expect(200)).body;
    expect(await footer(table.id ?? table.ticket.id)).toBe('Yine bekleriz');
    await setKiosk({ receiptFooter: 'x'.repeat(301) }, 400);
    expect(await setKiosk({ outOfService: false })).toMatchObject({ receiptFooter: 'Numaranız ekranda çağrılır.\nAfiyet olsun' });
    for (const empty of ['   ', null]) {
      await setKiosk({ receiptFooter: 'Bir metin' });
      expect(await setKiosk({ receiptFooter: empty })).toMatchObject({ receiptFooter: null });
      expect(await footer(order)).toBe('Yine bekleriz');
    }
  });

  it('sayaç kapalıyken menüde sayı yoktur; açılınca yalnız seçilen yüzde ve en az adedi geçende görünür', async () => {
    expect((await a.api.get(a.panel).expect(200)).body.acceptsSalesCounter).toBe(true);
    expect((await a.api.get(a.panel + '/sales-counter').expect(200)).body).toEqual({ surfaces: [], categoryIds: [], minimum: 10 });
    await sell(id.burger, 6);
    await sell(id.burger, 5);
    await sell(id.kofte, 4);
    expect(sold(await qr())).toEqual({});
    expect(await setCounter({ surfaces: ['KIOSK'] })).toEqual({ surfaces: ['KIOSK'], categoryIds: [], minimum: 10 });
    expect(sold(await onKiosk())).toEqual({ burger: 11 });
    expect(sold(await qr())).toEqual({});
    await setCounter({ surfaces: ['QR', 'KIOSK'], minimum: 1 });
    expect(sold(await qr())).toEqual({ burger: 11, kofte: 4, cola: 1 });
  });

  it('kategori seçilince alt kategorileriyle sayılır; iptal edilen adisyon ve dünkü satış sayılmaz', async () => {
    await setCounter({ surfaces: ['QR'], minimum: 1, categoryIds: [id.food] });
    expect(sold(await qr())).toEqual({ burger: 11, kofte: 4 });
    await setCounter({ categoryIds: [id.grill] });
    expect(sold(await qr())).toEqual({ kofte: 4 });
    const late = await sell(id.kofte, 3), gone = await sell(id.kofte, 2);
    expect(sold(await qr())).toEqual({ kofte: 9 });
    await db.query(`UPDATE pos_ticket_lines SET created_at = created_at - interval '2 days' WHERE ticket_id = $1`, [late]);
    await db.query(`UPDATE pos_tickets SET status = 'CANCELLED' WHERE id = $1`, [gone]);
    expect(sold(await qr())).toEqual({ kofte: 4 });
  });

  it('QR ve kiosk ayarını kaydetmek sayacı silmez; hatalı ve yabancı istek reddedilir', async () => {
    const saved = await setCounter({ surfaces: ['QR'], minimum: 3, categoryIds: [id.grill] });
    await a.save('/menu', { ...defaults.qr, published: true, orders: true, kiosk: true, direct: true });
    await setKiosk({ idleSeconds: 60 });
    expect((await a.api.get(a.panel + '/sales-counter').expect(200)).body).toEqual(saved);
    await setCounter({ minimum: 0 }, 400);
    await setCounter({ surfaces: ['TV'] }, 400);
    expect((await setCounter({ categoryIds: [randomUUID()] }, 400)).code).toBe('POS_COUNTER_CATEGORY');
    await b.api.get(a.panel + '/sales-counter').expect(404);
    await b.api.put(a.panel + '/sales-counter').send({ surfaces: [] }).expect(404);
    expect(await setCounter({ surfaces: null, minimum: null, categoryIds: null })).toEqual({ surfaces: [], categoryIds: [], minimum: 10 });
  });
});
