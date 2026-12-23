/**
 * Büyük katalog: 5.000 satırlık Excel yüklemesi, 10.000 ürünlü katalog (arşiv
 * dahil) panelde, dosyada, kasada ve QR menüde açılır; yükleme sürerken satış
 * yapılabilir. Süreler konsola yazılır, sınanmaz: makineye göre değişir.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import request from 'supertest';

import { defaults } from '../src/pos/delivery/settings';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { testEnv } from './helpers';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(240_000);

describe('Büyük katalog', () => {
  let app: INestApplication;
  let kitDb: Client;
  let db: Client;
  let k: DeliveryKit;
  const times: string[] = [];
  const timed = async <T>(name: string, work: PromiseLike<T>) => {
    const start = Date.now();
    const result = await work;
    times.push(`${name}: ${Date.now() - start} ms`);
    return result;
  };
  const file = (part: number) =>
    Array.from({ length: 5_000 }, (_, i) => ({
      row: i + 2,
      category: `Reyon ${(i % 40) + 1}`,
      subCategory: i % 2 ? `Raf ${(i % 200) + 1}` : null,
      name: `Ürün ${part}-${i + 1}`,
      code: `K${part}-${i + 1}`,
      price: '10,50',
      extraBarcodes: `EK-${part}-${i + 1}`,
    }));
  const load = (part: number) => k.api.post('/pos/menu/items-import').send({ businessId: k.businessId, dryRun: false, rows: file(part) });

  beforeAll(async () => {
    ({ app, db: kitDb } = await kitchenApp());
    k = await deliveryKit(app, 'Büyük Market');
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
  });
  afterAll(async () => {
    console.log(times.join('\n'));
    await db?.end();
    await kitDb?.end();
    await app?.close();
  });

  it('5.000 satırlık dosya kaydedilir; sıra, kategori ve barkod satırla aynıdır', async () => {
    const res = await timed('5.000 satır yükleme', load(1).expect(200));
    expect(res.body).toMatchObject({ created: 5_000, summary: { create: 5_000, errors: 0 } });
    const { categories, items } = (await k.api.get('/pos/menu').query({ businessId: k.businessId }).expect(200)).body;
    const pathOf = new Map(categories.map((c: any) => [c.id, c.path]));
    const of = (name: string) => items.find((i: any) => i.name === name);
    expect(of('Ürün 1-5000')).toMatchObject({ code: 'K1-5000', price: 1_050, taxRateBp: 1_000, barcodes: ['EK-1-5000'] });
    expect(pathOf.get(of('Ürün 1-5000').menuCategoryId)).toBe('Reyon 40 › Raf 200');
    // Aynı kategoride ürünler dosyadaki sırayla durur.
    expect([of('Ürün 1-1').sortOrder, of('Ürün 1-41').sortOrder, of('Ürün 1-81').sortOrder]).toEqual([0, 1, 2]);
  });

  it('ikinci yükleme sürerken kasa satış yapar', async () => {
    let loading = true;
    const upload = timed('5.000 satır yükleme (satışla birlikte)', load(2).expect(200)).finally(() => (loading = false));
    let sold = 0;
    let slowest = 0;
    while (loading) {
      const start = Date.now();
      const ticket = (await k.t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
      await k.kit.cmd(k.t, ticket, { type: 'ADD_ITEM', menuItemId: k.item, quantity: 1 });
      slowest = Math.max(slowest, Date.now() - start);
      if (loading) sold += 1;
    }
    expect((await upload).body.created).toBe(5_000);
    times.push(`yükleme sırasında ${sold} adisyon, en yavaşı ${slowest} ms`);
    expect(sold).toBeGreaterThan(0);
  });

  it('10.000 ürün panelde, dosyada, kasada ve QR menüde açılır', async () => {
    const at = [k.accountId, k.businessId, k.branchId];
    await db.query("UPDATE pos_menu_items SET archived_at = now() WHERE business_id = $1 AND name LIKE 'Ürün 2-1___'", [k.businessId]);
    await db.query(`INSERT INTO pos_menu_item_prices (id, account_id, item_id, branch_id, price, available, updated_at)
      SELECT gen_random_uuid(), $1, id, $3, 1200, name <> 'Ürün 1-2', now() FROM pos_menu_items WHERE business_id = $2 AND name LIKE 'Ürün%'`, at);
    const group = (await k.api.post('/pos/option-groups').send({ businessId: k.businessId, name: 'Paketleme', options: [{ name: 'Hediye paketi', priceDelta: 100 }] }).expect(201)).body.id;
    await db.query(`INSERT INTO pos_menu_item_option_groups (id, account_id, item_id, group_id, sort_order)
      SELECT gen_random_uuid(), $1, id, $3, 0 FROM pos_menu_items WHERE business_id = $2 AND name LIKE 'Ürün%'`, [k.accountId, k.businessId, group]);
    const biz = { businessId: k.businessId };

    const panel = (await timed('panel kataloğu', k.api.get('/pos/menu').query(biz).expect(200))).body.items;
    expect(panel).toHaveLength(10_001);
    expect(panel.filter((i: any) => i.archived)).toHaveLength(1_000);
    expect(panel.find((i: any) => i.name === 'Ürün 1-2')).toMatchObject({ optionGroupIds: [group], barcodes: ['EK-1-2'], branchPrices: [{ branchId: k.branchId, price: 1_200, available: false }] });

    const csv = (await timed('dışa aktarma (csv)', k.api.get('/pos/menu/export').query({ ...biz, format: 'csv', includeArchived: 'true' }).expect(200))).text.trim().split(/\r?\n/);
    expect(csv).toHaveLength(10_002);
    expect(csv.find((l) => l.includes('Ürün 1-2;'))).toMatch(/EK-1-2;.*Paketleme;.*;12;Hayır/);
    await timed('dışa aktarma (xlsx)', k.api.get('/pos/menu/export').query({ ...biz, includeArchived: 'true' }).expect(200));

    const till = (await timed('kasa menü paketi', k.t.get('/pos/menu/terminal').expect(200))).body;
    expect(till.items).toHaveLength(9_000);
    expect(till.items.find((i: any) => i.name === 'Ürün 1-1')).toMatchObject({ price: 1_200, barcodes: ['EK-1-1'] });
    expect(till.items.some((i: any) => i.name === 'Ürün 1-2')).toBe(false);
    expect(till.optionGroups).toEqual([expect.objectContaining({ id: group, options: [expect.objectContaining({ name: 'Hediye paketi' })] })]);

    const matrix = (await timed('şube fiyat tablosu', k.api.get('/pos/menu/branch-matrix').query(biz).expect(200))).body;
    expect(JSON.stringify(matrix)).toContain('Ürün 1-2');
    await timed('fiyat dosyası ön izleme', k.api.post('/pos/menu/price-import').send({ ...biz, dryRun: true, rows: [{ row: 2, name: 'Ürün 1-1', price: '12' }] }).expect(200));
    await timed('kurulum durumu', k.api.get(`/pos/onboarding/${k.branchId}/readiness`).expect(200));

    const board = (await timed('tükenenler panosu', k.api.get('/pos/branch-stock-outs/board').query({ branchId: k.branchId }).expect(200))).body.items;
    expect(board).toHaveLength(9_001);
    expect(board.find((i: any) => i.name === 'Ürün 1-1').groupIds).toEqual([group]);

    const table = await k.table();
    await k.save('/menu', { ...defaults.qr, published: true, orders: true });
    const token = (await k.api.get(k.panel).expect(200)).body.links.find((l: { id: string }) => l.id === table).url.split('#')[1];
    const guest = (await timed('QR menü', request(app.getHttpServer()).get('/pos/qr').set('x-menu-token', token).expect(200))).body.items;
    expect(guest).toHaveLength(9_000);
  });
});
