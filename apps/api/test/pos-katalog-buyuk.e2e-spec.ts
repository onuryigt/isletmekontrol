/**
 * Büyük katalog: 5.000 satırlık Excel yüklemesi, 10.000 ürünlü katalog (arşiv
 * dahil) panelde, dosyada, kasada ve QR menüde açılır; yükleme sürerken satış
 * yapılabilir. 5.000 satırlık fiyat dosyası (şube sütunuyla), taslağa yazma,
 * sürüm yayını, ileri tarihli yayın ve geri alma da tek istekte biter.
 * Süreler konsola yazılır, sınanmaz: makineye göre değişir.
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

  describe('5.000 ürünün fiyatı', () => {
    const N = 5_000;
    const LIRA = 100;
    let p: DeliveryKit;
    let second: string;
    let ids: string[];
    let biz: { businessId: string };
    const one = async (sql: string, args: unknown[] = []) => (await db.query(sql, args)).rows[0];
    const send = (rows: object[], extra: object = {}) => p.api.post('/pos/menu/price-import').send({ ...biz, dryRun: false, rows, ...extra });
    /** Her satır: varsayılan fiyat ile ikinci şubenin fiyatı ve satış durumu. */
    const rows = (base: number) => ids.map((id, i) => ({ row: i + 2, id, price: `${base + (i % 50)},45`, branches: [{ branchId: second, price: base + 100 + (i % 50), available: i % 10 ? 'Evet' : 'Hayır' }] }));
    const stateSql = `SELECT count(*) FILTER (WHERE i.price = ($2 + n % 50) * 100 + 45)::int AS items, count(*) FILTER (WHERE x.price = ($2 + 100 + n % 50) * 100)::int AS branch
      FROM (SELECT *, substring(code from 3)::int - 1 AS n FROM pos_menu_items WHERE business_id = $1 AND code LIKE 'F-%') i
      LEFT JOIN pos_menu_item_prices x ON x.item_id = i.id AND x.branch_id = $3`;
    const state = (base: number) => one(stateSql, [biz.businessId, base, second]);
    const history = (like: string) => one(`SELECT count(*)::int AS n FROM sale_price_changes WHERE business_id = $1 AND (reason LIKE $2 OR external_id LIKE $2)`, [biz.businessId, like]).then((r) => r.n);
    const audits = (action: string) => one('SELECT count(*)::int AS n, count(DISTINCT created_at)::int AS moments FROM audit_logs WHERE account_id = $1 AND action = $2', [p.accountId, action]);
    /** Zamanlanmış bütün fiyatların ve sürümlerin zamanı gelir. */
    const due = async () => {
      await db.query("UPDATE pos_menu_price_schedules SET effective_from = now() - interval '1 minute' WHERE business_id = $1 AND applied_at IS NULL AND cancelled_at IS NULL", [biz.businessId]);
      await db.query("UPDATE pos_price_versions SET effective_at = now() - interval '1 minute' WHERE business_id = $1 AND status = 'SCHEDULED'", [biz.businessId]);
    };
    const tomorrow = () => new Date(Date.now() + 86_400_000).toISOString();
    const versioning = (enabled: boolean) => p.api.put('/pos/price-versions/setting').send({ ...biz, enabled }).expect(200);

    beforeAll(async () => {
      p = await deliveryKit(app, 'Fiyat Market');
      biz = { businessId: p.businessId };
      second = (await p.api.post('/branches').send({ ...biz, name: 'İkinci' }).expect(201)).body.id;
      const products = Array.from({ length: N }, (_, i) => ({ row: i + 2, category: 'Reyon', name: `Fiyat ${i + 1}`, code: `F-${i + 1}`, price: '10' }));
      await p.api.post('/pos/menu/items-import').send({ ...biz, dryRun: false, rows: products }).expect(200);
      ids = (await db.query("SELECT id FROM pos_menu_items WHERE business_id = $1 AND code LIKE 'F-%' ORDER BY substring(code from 3)::int", [biz.businessId])).rows.map((r) => r.id);
      expect(ids).toHaveLength(N);
    });

    it('fiyat dosyası varsayılan fiyatı ve şube sütununu tek istekte yazar; geçmiş ve denetim kaydı eksiksizdir', async () => {
      const res = await timed('5.000 satır fiyat + şube sütunu', send(rows(20)).expect(200));
      expect(res.body).toMatchObject({ applied: 2 * N, branchApplied: N, summary: { changes: N, same: 0, errors: 0, notFound: 0 } });
      expect(await state(20)).toEqual({ items: N, branch: N });
      expect((await one('SELECT count(*)::int AS n FROM pos_menu_item_prices WHERE branch_id = $1 AND NOT available', [second])).n).toBe(N / 10);
      // Varsayılan fiyat iki şubede, sonra ikinci şubenin kendi fiyatı: ürün başına üç kayıt.
      expect(await history('Excel ile fiyat')).toBe(3 * N);
      // Kayıtların anı ayrıdır: işlem kaydı sayfası ana göre ilerler.
      expect(await audits('pos.branch_price_set')).toEqual({ n: N, moments: N });
      const batch = await one('SELECT source, jsonb_array_length(entries) AS n FROM pos_price_batches WHERE id = $1', [res.body.batchId]);
      expect(batch).toEqual({ source: 'IMPORT', n: N });
      const past = (await p.api.get(`/pos/menu/items/${ids[0]}/price-history`).expect(200)).body.changes;
      expect(past.filter((c: any) => c.branchId === second).map((c: any) => [c.oldPrice, c.newPrice])).toEqual([[2_045, 120 * LIRA], [1_000, 2_045]]);
      const till = (await p.t.get('/pos/menu/terminal').expect(200)).body.items;
      expect(till.find((i: any) => i.id === ids[7]).price).toBe(2_745);
    });

    it('fiyat dosyası yazılırken kasa satış yapar', async () => {
      let loading = true;
      const upload = timed('5.000 satır fiyat (satışla birlikte)', send(rows(30)).expect(200)).finally(() => (loading = false));
      let sold = 0;
      let slowest = 0;
      while (loading) {
        const start = Date.now();
        const ticket = (await p.t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
        await p.kit.cmd(p.t, ticket, { type: 'ADD_ITEM', menuItemId: ids[sold % N], quantity: 1 });
        slowest = Math.max(slowest, Date.now() - start);
        if (loading) sold += 1;
      }
      expect((await upload).body.applied).toBe(2 * N);
      times.push(`fiyat yazılırken ${sold} adisyon, en yavaşı ${slowest} ms`);
      expect(sold).toBeGreaterThan(0);
      expect(await state(30)).toEqual({ items: N, branch: N });
    });

    it('yalnız değişen satırlar yazılır', async () => {
      const stamp = 'SELECT id, updated_at FROM pos_menu_items WHERE business_id = $1 UNION ALL SELECT id, updated_at FROM pos_menu_item_prices WHERE branch_id = $2';
      const read = async () => new Map((await db.query(stamp, [biz.businessId, second])).rows.map((r) => [r.id, r.updated_at.getTime()]));
      const [before, changes, entries] = [await read(), await history('%'), (await audits('pos.branch_price_set')).n];
      const file = rows(30);
      file[10].price = '99';
      file[20].branches[0].price = 98;
      Object.assign(file[30], { taxPercent: '20' });
      const res = await timed('5.000 satırda 3 değişiklik', send(file).expect(200));
      expect(res.body).toMatchObject({ applied: 3, branchApplied: 1, summary: { changes: 3, same: N - 3 } });
      const after = await read();
      expect([...after].filter(([id, at]) => before.get(id) !== at)).toHaveLength(3);
      // İkinci şubenin kendi fiyatı var: varsayılan fiyat yalnız ilk şubede değişir.
      expect(await history('%')).toBe(changes + 2);
      expect((await audits('pos.branch_price_set')).n).toBe(entries + 1);
      expect(await one('SELECT price, tax_rate_bp FROM pos_menu_items WHERE id = $1', [ids[30]])).toEqual({ price: 6_045, tax_rate_bp: 2_000 });
      await send(rows(30).map((r) => ({ ...r, taxPercent: '10' }))).expect(200);
    });

    it('geçersiz satırın hiçbir alanı yazılmaz; reddedilen istek hiçbir şey yazmaz', async () => {
      const file = rows(40);
      Object.assign(file[0], { price: 'bozuk' });
      Object.assign(file[1].branches[0], { price: 'bozuk' });
      Object.assign(file[2], { taxPercent: 'bozuk' });
      Object.assign(file[3].branches[0], { branchId: randomUUID() });
      const bad = ids.slice(0, 4);
      const read = async () => (await db.query('SELECT i.id, i.price, i.tax_rate_bp, i.updated_at, x.price AS own, x.available, x.updated_at AS at FROM pos_menu_items i LEFT JOIN pos_menu_item_prices x ON x.item_id = i.id AND x.branch_id = $2 WHERE i.id = ANY($1) ORDER BY i.id', [bad, second])).rows;
      const before = await read();
      const res = await send(file).expect(200);
      expect(res.body).toMatchObject({ applied: 2 * (N - 4), summary: { changes: N - 4, errors: 4 } });
      expect(await read()).toEqual(before);
      expect(await state(40)).toEqual({ items: N - 4, branch: N - 4 });

      const changes = await history('%');
      await send(rows(50), { effectiveFrom: '2020-01-01T00:00:00.000Z' }).expect(400);
      await p.api.put('/pos/menu/items/bulk').send({ ...biz, items: [...ids.slice(0, 1_000).map((id) => ({ id, price: 1 })), { id: k.item, price: 1 }] }).expect(400);
      expect(await state(40)).toEqual({ items: N - 4, branch: N - 4 });
      expect(await history('%')).toBe(changes);
      await send(rows(40)).expect(200);
    });

    it('fiyat dosyası geri alınır', async () => {
      const { batchId } = (await send(rows(45).map(({ branches: _, ...r }) => r)).expect(200)).body;
      expect((await state(45)).items).toBe(N);
      const undone = await timed('5.000 ürünün fiyatını geri alma', p.api.post(`/pos/menu/price-batches/${batchId}/undo`).send({}).expect(200));
      expect(undone.body).toEqual({ prices: N, taxes: 0, cancelled: 0, skipped: [], branchPrices: 0, branchAvailability: 0, branchSkipped: [] });
      expect(await state(40)).toEqual({ items: N, branch: N });
    });

    it('ileri tarihli fiyat dosyası zamanı gelince kasada geçer', async () => {
      const res = await timed('5.000 satır ileri tarihli fiyat', send(rows(60).map(({ branches: _, ...r }) => r), { effectiveFrom: tomorrow() }).expect(200));
      expect(res.body.applied).toBe(N);
      expect((await state(40)).items).toBe(N);
      await due();
      // İki kasa aynı anda açılır: fiyatlar bir kez uygulanır, ikisi de yanıt alır.
      const changes = await history('İleri tarihli fiyat%');
      const [till] = await timed('zamanı gelen 5.000 fiyatla iki kasa', Promise.all([p.t.get('/pos/menu/terminal').expect(200), p.t.get('/pos/menu/terminal').expect(200)]));
      expect(till.body.items.find((i: any) => i.id === ids[7]).price).toBe(6_745);
      expect(await state(60)).toMatchObject({ items: N });
      expect(await history('İleri tarihli fiyat%')).toBe(changes + N);
    });

    it('5.000 ürünlük sürüm yayınlanır', async () => {
      await versioning(true);
      const version = (await p.api.post('/pos/price-versions').send(biz).expect(201)).body;
      await db.query(`INSERT INTO pos_price_version_items (id, account_id, version_id, item_id, branch_id, old_price, new_price, updated_at)
        SELECT gen_random_uuid(), $1, $2, i.id, b.id, 0, CASE WHEN b.id IS NULL THEN ($4 + n % 50) * 100 + 45 ELSE ($4 + 100 + n % 50) * 100 END, now()
        FROM (SELECT id, substring(code from 3)::int - 1 AS n FROM pos_menu_items WHERE business_id = $3 AND code LIKE 'F-%') i CROSS JOIN (VALUES (NULL::uuid), ($5::uuid)) AS b(id)`, [p.accountId, version.id, biz.businessId, 70, second]);
      const res = await timed('5.000 ürünlük sürüm yayını (10.000 kalem)', p.api.post(`/pos/price-versions/${version.id}/publish`).send({}).expect(200));
      expect(res.body).toMatchObject({ changed: 2 * N, version: { status: 'PUBLISHED', itemCount: 2 * N } });
      expect(await state(70)).toEqual({ items: N, branch: N });
      // Şubenin kendi fiyatı var: varsayılan fiyat o şubeye ayrıca yazılmaz.
      expect(await history(`%:ver-${version.id}`)).toBe(2 * N);
      expect(await one('SELECT count(*) FILTER (WHERE old_price > 0)::int AS n FROM pos_price_version_items WHERE version_id = $1', [version.id])).toEqual({ n: 2 * N });
    });

    it('sürüm açıkken fiyat dosyası taslağa yazılır; ileri tarihli yayın zamanı gelince geçer', async () => {
      const file = rows(80);
      const res = await timed('5.000 satırı taslağa yazma', send(file).expect(200));
      expect(res.body).toMatchObject({ priceDraft: true, drafted: N, branchApplied: N });
      expect(await state(70)).toEqual({ items: N, branch: N });
      const draft = (await p.api.get('/pos/price-versions').query({ ...biz, status: 'DRAFT' }).expect(200)).body.versions[0];
      expect(draft.itemCount).toBe(2 * N);
      // Kalemler dosyadaki sırayla durur.
      const items = (await timed('10.000 kalemlik taslağın sayfası', p.api.get(`/pos/price-versions/${draft.id}`).expect(200))).body.items;
      expect(items.slice(0, N).map((l: any) => l.itemId)).toEqual(ids);
      await timed('10.000 kalemlik ileri tarihli yayın', p.api.post(`/pos/price-versions/${draft.id}/publish`).send({ at: tomorrow() }).expect(200));
      await due();
      const till = (await timed('zamanı gelen 10.000 kalemle kasa menüsü', p.t.get('/pos/menu/terminal').expect(200))).body.items;
      expect(till.find((i: any) => i.id === ids[7]).price).toBe(8_745);
      expect(await state(80)).toEqual({ items: N, branch: N });
      expect((await p.api.get('/pos/price-versions').query({ ...biz, status: 'PUBLISHED' }).expect(200)).body.versions.map((v: any) => v.id)).toContain(draft.id);
      await versioning(false);
    });

    it('sorgunun değişken sınırını aşan sürüm (5.000 ürün, 7 kanal) zamanlanır, geri çekilir ve kasada geçer', async () => {
      const id = (await p.api.post('/pos/price-versions').send(biz).expect(201)).body.id;
      const channels = ['TAKEAWAY', 'DELIVERY', 'GETIR', 'YEMEKSEPETI', 'TRENDYOL', 'MIGROS', 'QR'];
      await db.query(`INSERT INTO pos_price_version_items (id, account_id, version_id, item_id, branch_id, channel, old_price, new_price, updated_at)
        SELECT gen_random_uuid(), $1, $2, i, $3, c, 0, 7700, now() FROM unnest($4::uuid[]) i CROSS JOIN unnest($5::text[]) c`, [p.accountId, id, second, ids, channels]);
      const total = N * channels.length;
      await timed('35.000 kalemlik ileri tarihli yayın', p.api.post(`/pos/price-versions/${id}/publish`).send({ at: tomorrow() }).expect(200));
      await timed('35.000 kalemlik zamanlamayı kaldırma', p.api.post(`/pos/price-versions/${id}/unschedule`).send({}).expect(200));
      expect((await one('SELECT count(*)::int AS n FROM pos_menu_price_schedules WHERE business_id = $1 AND applied_at IS NULL AND cancelled_at IS NULL', [biz.businessId])).n).toBe(0);
      await p.api.post(`/pos/price-versions/${id}/publish`).send({ at: tomorrow() }).expect(200);
      await due();
      await timed('zamanı gelen 35.000 kalemle kasa menüsü', p.t.get('/pos/menu/terminal').expect(200));
      expect((await one('SELECT count(*)::int AS n FROM pos_channel_prices WHERE branch_id = $1 AND price = 7700', [second])).n).toBe(total);
      expect((await p.api.get(`/pos/price-versions/${id}`).expect(200)).body.version).toMatchObject({ status: 'PUBLISHED', itemCount: total });
    });
  });
});
