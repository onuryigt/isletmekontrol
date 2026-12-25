import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import type { Client } from 'pg';
import { randomUUID } from 'node:crypto';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(120000);
type Step = { key: string; status: string; ready: boolean; relevant: boolean; summary: Record<string, unknown>; answer: object };
describe('kurulum sihirbazı', () => {
  let app: INestApplication, db: Client, a: DeliveryKit, b: DeliveryKit;
  const read = async (k: DeliveryKit) => (await k.api.get('/pos/setup/' + k.branchId).expect(200)).body;
  const step = (body: { steps: Step[] }, key: string) => body.steps.find(s => s.key === key)!;
  const save = (k: DeliveryKit, key: string, dto: object, status = 200) => k.api.put(`/pos/setup/${k.branchId}/steps/${key}`).send(dto).expect(status);
  const tables = async (k: DeliveryKit, areas: object[], dryRun = false, status = 200) => (await k.api.post(`/pos/setup/${k.branchId}/tables`).send({ dryRun, areas }).expect(status)).body;
  const undo = async (k: DeliveryKit, id: string, dto: object = {}, status = 200) => (await k.api.post(`/pos/setup/${k.branchId}/batches/${id}/undo`).send({ dryRun: false, ...dto }).expect(status)).body;
  const plan = async (k: DeliveryKit) => (await k.api.get('/pos/floor-plan').query({ branchId: k.branchId }).expect(200)).body.areas as { id: string; name: string; gridRows: number; tables: { id: string; name: string; seats: number; x: number; y: number }[] }[];
  const menu = async (k: DeliveryKit) => (await db.query('SELECT id, name FROM pos_menu_items WHERE business_id = $1 AND archived_at IS NULL ORDER BY name', [k.businessId])).rows as { id: string; name: string }[];
  const apply = (k: DeliveryKit, names: string[], category = 'Yeni kategori', status = 201) =>
    k.api.post(`/pos/onboarding/${k.branchId}/apply`).send({ confirmed: true, items: names.map(name => ({ name, category, description: name + ' açıklaması', price: 5000, taxRateBp: 1000 })) }).expect(status);
  const terminal = async (k: DeliveryKit) => (await k.t.get('/pos/menu/terminal').expect(200)).body;
  const lastBatch = async (k: DeliveryKit) => (await read(k)).batches[0];

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    a = await deliveryKit(app, 'Kurulum A'); b = await deliveryKit(app, 'Kurulum B');
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('cevap kendi adımında saklanır, kalınan yerden sürer ve sonradan değişir', async () => {
    const start = await read(a);
    expect(start).toMatchObject({ version: 0, currentStep: 'BUSINESS', next: 'BUSINESS', finishedAt: null });
    expect(start.steps.map((s: Step) => s.key)).toEqual(['BUSINESS', 'HOURS', 'MENU', 'TABLES', 'PAYMENT', 'TEAM', 'DEVICES', 'TRIAL']);
    const one = (await save(a, 'BUSINESS', { version: 0, services: ['counter'] })).body;
    expect(one).toMatchObject({ version: 1, currentStep: 'HOURS' });
    expect(step(one, 'TABLES').relevant).toBe(false);
    const two = (await a.api.post(`/pos/setup/${a.branchId}/steps/HOURS/skip`).send({ version: 1 }).expect(200)).body;
    expect(step(two, 'HOURS').status).toBe('SKIPPED');
    const three = (await save(a, 'BUSINESS', { version: 2, services: ['tables', 'qr'] })).body;
    expect(step(three, 'TABLES').relevant).toBe(true);
    expect(step(await read(a), 'BUSINESS')).toMatchObject({ status: 'DONE', answer: { services: ['tables', 'qr'] } });
  });

  it('iki ekrandan aynı anda kaydedilirse biri geçer, öteki güncel sürümü alır', async () => {
    const { version } = await read(a);
    const both = await Promise.all([1, 2].map(() => a.api.put(`/pos/setup/${a.branchId}/steps/PAYMENT`).send({ version })));
    expect(both.map(r => r.status).sort()).toEqual([200, 409]);
    expect(both.find(r => r.status === 409)!.body).toMatchObject({ code: 'SETUP_CHANGED', version: version + 1 });
  });

  it('türe göre saat ve bölüm önerir, adım yardımı istek dilinde gelir; öneri hiçbir şey kaydetmez', async () => {
    const read = async (lang: string) => {
      const body = (await b.api.get('/pos/setup/' + b.branchId).set('Accept-Language', lang).expect(200)).body;
      return (key: string) => body.steps.find((x: { key: string }) => x.key === key);
    };
    const { rows: [{ sector }] } = await db.query('SELECT sector FROM businesses WHERE id = $1', [b.businessId]);
    await db.query("UPDATE businesses SET sector = 'Kahvaltı salonu' WHERE id = $1", [b.businessId]);
    const tr = await read('tr'), en = await read('en');
    expect(tr('HOURS').summary.suggested).toEqual({ openHour: 8, closeHour: 17 });
    expect(tr('TABLES').summary).toMatchObject({ suggested: [{ name: 'Salon', count: 10, seats: 4 }, { name: 'Bahçe', count: 8, seats: 4 }] });
    expect(en('TABLES').summary.suggested.map((x: { name: string }) => x.name)).toEqual(['Dining room', 'Garden']);
    expect(tr('BUSINESS').help).toContain('hizmetleri seçin');
    expect(en('BUSINESS').help).toContain('Choose the services');
    expect((await db.query('SELECT 1 FROM pos_setups WHERE branch_id = $1', [b.branchId])).rowCount).toBe(0);
    // Saatler yalnız çalışma saatleri ekranından girildiyse de adım tamamdır.
    const target = await db.query('DELETE FROM branch_sales_targets WHERE branch_id = $1 RETURNING *', [b.branchId]);
    expect(target.rowCount).toBeLessThanOrEqual(1);
    await b.api.put(`/branches/${b.branchId}/working-hours`).send({ days: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, closed: false, openMinute: 8 * 60, closeMinute: 17 * 60 })) }).expect(200);
    const saved = (await read('tr'))('HOURS');
    expect(saved).toMatchObject({ ready: true, summary: { openHour: 8, closeHour: 17 } });
    await db.query("UPDATE businesses SET sector = 'Bilinmeyen' WHERE id = $1", [b.businessId]);
    expect((await read('tr'))('HOURS').summary.suggested).toBeNull();
    await db.query('UPDATE businesses SET sector = $2 WHERE id = $1', [b.businessId, sector]);
  });

  it('yazıdan masa taslağı: modül kapalıyken 403, başka hesap 404, eksik istek 400', async () => {
    const url = `/pos/onboarding/${a.branchId}/ai/tables`, body = { consent: true, requestId: randomUUID(), model: 'gpt-4.1-mini', expectedCredits: 1, description: 'Bahçede 8, salonda 12 masa' };
    await a.api.post(url).send(body).expect(403);
    await b.api.post(url).send(body).expect(404);
    await a.api.post(url).send({ ...body, consent: false }).expect(400);
  });

  it('zorunlu adım atlanmaz, yanlış cevap ve bilinmeyen adım reddedilir', async () => {
    const { version } = await read(a);
    expect((await a.api.post(`/pos/setup/${a.branchId}/steps/MENU/skip`).send({ version }).expect(400)).body.code).toBe('SETUP_STEP_REQUIRED');
    expect((await save(a, 'BUSINESS', { version }, 400)).body.code).toBe('SETUP_ANSWER_INVALID');
    expect((await save(a, 'HOURS', { version, services: ['qr'] }, 400)).body.code).toBe('SETUP_ANSWER_INVALID');
    await save(a, 'BUSINESS', { version, services: ['uçak'] }, 400);
    await save(a, 'YOK', { version }, 400);
    expect((await read(a)).version).toBe(version);
  });

  it('bölüm istenen masa sayısına tamamlanır; önizleme yazmaz, yineleme ikinci kez eklemez', async () => {
    const want = [{ name: 'Salon', count: 12, seats: 2 }, { name: 'Bahçe', count: 60, prefix: 'B' }];
    const preview = await tables(a, want, true);
    expect(preview).toMatchObject({ created: 0, batchId: null });
    expect(await plan(a)).toEqual([]);
    const done = await tables(a, want);
    expect(done.created).toBe(72);
    expect(done.areas.map((x: { added: string[] }) => x.added)).toEqual(preview.areas.map((x: { added: string[] }) => x.added));
    const [salon, bahce] = await plan(a);
    expect([salon.name, bahce.name]).toEqual(['Salon', 'Bahçe']);
    expect(salon.tables).toHaveLength(12);
    expect(salon.tables[0]).toMatchObject({ name: 'Masa 1', seats: 2 });
    expect(bahce.tables.map(t => t.name)).toContain('B 60');
    expect(bahce.gridRows).toBeGreaterThan(5);
    expect(new Set(bahce.tables.map(t => `${t.x},${t.y}`)).size).toBe(60);
    expect(await tables(a, want)).toMatchObject({ created: 0, batchId: null });
    const more = await tables(a, [{ name: ' SALON ', count: 14 }]);
    expect(more).toMatchObject({ created: 2, areas: [{ name: 'Salon', existing: 12, added: ['Masa 13', 'Masa 14'] }] });
    expect(await tables(a, [{ name: 'Salon', count: 3 }])).toMatchObject({ created: 0 });
    expect((await plan(a))[0].tables).toHaveLength(14);
    expect(step(await read(a), 'TABLES')).toMatchObject({ ready: true, summary: { areas: 2, tables: 74 } });
    // Izgara ve yer bozulmadı: salon ekranı aynı yerleşimi kaydedebiliyor.
    const area = (await a.api.get('/pos/floor-plan').query({ branchId: a.branchId }).expect(200)).body.areas[1];
    await a.api.put(`/pos/areas/${area.id}/layout`).send({ layoutVersion: area.layoutVersion, fixtures: [], tables: area.tables.map(({ id, name, shape, x, y, w, h, rotation, seats }: Record<string, unknown>) => ({ id, name, shape, x, y, w, h, rotation, seats })) }).expect(200);
  });

  it('aynı anda gelen iki masa isteği masayı iki kez açmaz', async () => {
    const both = await Promise.all([1, 2].map(() => tables(b, [{ name: 'Teras', count: 8 }])));
    expect(both.map(r => r.created).sort()).toEqual([0, 8]);
    expect((await plan(b))[0].tables).toHaveLength(8);
    await undo(b, both.find(r => r.batchId)!.batchId);
    expect(await plan(b)).toEqual([]);
  });

  it('aynı bölüm iki kez yazılırsa ya da masa sığmazsa hiçbir şey eklenmez', async () => {
    expect((await tables(b, [{ name: 'Kat', count: 1 }, { name: 'KAT', count: 2 }], false, 400)).code).toBe('SETUP_AREA_REPEATED');
    await tables(b, [{ name: 'Kat', count: 201 }], false, 400);
    await tables(b, [], false, 400);
    expect((await tables(b, [{ name: 'Kat', count: 200 }], true)).created).toBe(0);
    expect(await plan(b)).toEqual([]);
  });

  it('masalar geri alınırken adisyon açılmış masa kalır, nedeni yazılır; boşalan bölüm kalkar', async () => {
    const first = await tables(b, [{ name: 'Salon', count: 3 }, { name: 'Balkon', count: 2 }]);
    const salon = (await plan(b)).find(x => x.name === 'Salon')!;
    await b.t.post('/pos/tickets').send({ tableId: salon.tables[0].id, guestCount: 1, clientOpId: randomUUID() }).expect(200);
    const preview = await undo(b, first.batchId, { dryRun: true });
    expect(preview).toMatchObject({ kept: [{ name: 'Masa 1', reason: 'OPEN_TICKET' }], groups: [{ name: 'Balkon' }] });
    expect(preview.removed).toHaveLength(4);
    expect((await plan(b)).flatMap(x => x.tables)).toHaveLength(5);
    expect(await undo(b, first.batchId)).toMatchObject({ kept: preview.kept, removed: preview.removed, groups: preview.groups });
    expect((await plan(b)).map(x => [x.name, x.tables.map(t => t.name)])).toEqual([['Salon', ['Masa 1']]]);
    expect((await undo(b, first.batchId, {}, 409)).code).toBe('SETUP_BATCH_UNDONE');
    // Aynı sayı yeniden istenince eksikler geri gelir.
    expect(await tables(b, [{ name: 'Salon', count: 3 }])).toMatchObject({ created: 2 });
  });

  it('menü yükleme geri alınır: satılan ve düzenlenen ürün kalır, öteki kalkar ve aynı menü yeniden yüklenir', async () => {
    const before = await menu(a);
    await apply(a, ['Mercimek', 'Ezogelin', 'Lahmacun', 'Pide']);
    const id = async (name: string) => (await menu(a)).find(i => i.name === name)!.id;
    const batch = await lastBatch(a);
    expect(batch).toMatchObject({ kind: 'MENU', source: 'AI', count: 4, canUndo: true, undoneAt: null });
    await a.post('/orders', a.order({ items: [{ menuItemId: await id('Mercimek'), quantity: 1 }] }));
    await a.api.patch('/pos/menu/items/' + await id('Pide')).send({ price: 6500 }).expect(200);
    const preview = await undo(a, batch.id, { dryRun: true });
    expect(preview.kept.map((k: { name: string; reason: string }) => [k.name, k.reason]).sort()).toEqual([['Mercimek', 'OPEN_TICKET'], ['Pide', 'EDITED']]);
    expect(preview.groups).toEqual([]);
    expect(await menu(a)).toHaveLength(before.length + 4);
    expect((await undo(a, batch.id, { dryRun: true, includeEdited: true })).kept).toHaveLength(1);
    await undo(a, batch.id);
    expect((await menu(a)).map(i => i.name).sort()).toEqual([...before.map(i => i.name), 'Mercimek', 'Pide'].sort());
    const qr = (await db.query("SELECT settings->'qr'->'products' AS p FROM pos_delivery_settings WHERE branch_id = $1", [a.branchId])).rows[0].p as { description: string }[];
    expect(qr).toHaveLength(4);
    // Kaldırılanın yazısı yeni yüklemede yenilenir, ikinci kez eklenmez.
    await apply(a, ['Ezogelin', 'Lahmacun']);
    expect((await db.query("SELECT jsonb_array_length(settings->'qr'->'products') AS n FROM pos_delivery_settings WHERE branch_id = $1", [a.branchId])).rows[0].n).toBe(4);
  });

  it('örnek menü ve Excel yüklemesi de geri alınır; boş kalan kategori kalkar, eskiden olan kalır', async () => {
    const cats = async () => (await db.query('SELECT name FROM pos_menu_categories WHERE business_id = $1 ORDER BY name', [b.businessId])).rows.map(r => r.name);
    const oldCats = await cats(), oldItems = await menu(b);
    await b.api.post('/pos/menu/samples/import').send({ businessId: b.businessId, sector: 'CAFE', dryRun: false }).expect(200);
    expect((await cats()).length).toBeGreaterThan(oldCats.length);
    const sample = await lastBatch(b);
    expect(sample.source).toBe('SAMPLE');
    const out = await undo(b, sample.id);
    expect(out.kept).toEqual([]);
    expect(out.groups.length).toBeGreaterThan(0);
    expect([await cats(), await menu(b)]).toEqual([oldCats, oldItems]);

    const row = (n: number, name: string) => ({ row: n, category: 'Excel üst', subCategory: 'Excel alt', name, price: '45,00', taxPercent: 10 });
    await b.api.post('/pos/menu/items-import').send({ businessId: b.businessId, dryRun: false, rows: [row(2, 'Excel bir'), row(3, 'Excel iki')] }).expect(200);
    const excel = await lastBatch(b);
    expect(excel).toMatchObject({ source: 'EXCEL', count: 2 });
    // Kişi yeni kategoriye kendi ürününü koydu: üst kategoriyle birlikte yerinde kalır.
    const cat = (await db.query("SELECT id FROM pos_menu_categories WHERE business_id = $1 AND name = 'Excel alt'", [b.businessId])).rows[0].id;
    const own = (await b.api.post('/pos/menu/items').send({ businessId: b.businessId, name: 'Benim ürünüm', price: 100, taxRateBp: 1000, menuCategoryId: cat }).expect(201)).body.id;
    expect(await undo(b, excel.id)).toMatchObject({ kept: [], groups: [], removed: [{ name: 'Excel bir' }, { name: 'Excel iki' }] });
    expect(await cats()).toEqual([...oldCats, 'Excel alt', 'Excel üst'].sort());
    await b.api.patch('/pos/menu/items/' + own).send({ archived: true }).expect(200);
  });

  it('geri alınan ürün silinmez: aynı menü yeniden yüklenince kendi kimliğiyle, yeni fiyatla açılır', async () => {
    await apply(a, ['Tulumba', 'Kadayıf'], 'Tatlı');
    const [kadayif, tulumba] = (await menu(a)).filter(i => ['Tulumba', 'Kadayıf'].includes(i.name)).sort((x, y) => x.name.localeCompare(y.name, 'tr')).map(i => i.id);
    await db.query('INSERT INTO pos_menu_item_prices (id, account_id, item_id, branch_id, price, available, updated_at) VALUES ($1,$2,$3,$4,100,true,now()) ON CONFLICT DO NOTHING', [randomUUID(), a.accountId, tulumba, a.branchId]);
    const first = await lastBatch(a);
    expect((await undo(a, first.id, { dryRun: true })).kept).toEqual([{ id: tulumba, name: 'Tulumba', reason: 'EDITED' }]);
    expect(await undo(a, first.id, { includeEdited: true })).toMatchObject({ kept: [], groups: [{ name: 'Tatlı' }] });
    expect((await db.query('SELECT count(*)::int AS n FROM pos_menu_items WHERE id = ANY($1) AND archived_at IS NOT NULL', [[kadayif, tulumba]])).rows[0].n).toBe(2);
    await apply(a, ['Tulumba', 'Kadayıf'], 'Tatlı');
    expect((await menu(a)).filter(i => [kadayif, tulumba].includes(i.id))).toHaveLength(2);
    const sale = (await terminal(a)).items.find((i: { id: string }) => i.id === tulumba);
    expect(sale.price).toBe(5000);
    const qr = (await db.query("SELECT settings->'qr'->'products' AS p FROM pos_delivery_settings WHERE branch_id = $1", [a.branchId])).rows[0].p as { itemId: string }[];
    expect(qr.filter(p => p.itemId === tulumba)).toHaveLength(1);
    // Yeniden açılan ürün yeni yüklemenindir ve yine geri alınır; Excel de aynı ürünü açar.
    await undo(a, (await lastBatch(a)).id);
    const rows = [{ row: 2, category: 'Tatlı', name: 'Tulumba', price: '70,00', taxPercent: 10 }];
    const send = (dryRun: boolean) => a.api.post('/pos/menu/items-import').send({ businessId: a.businessId, dryRun, rows }).expect(200);
    expect((await send(true)).body.summary).toMatchObject({ create: 1, errors: 0 });
    await send(false);
    expect((await db.query('SELECT id, price FROM pos_menu_items WHERE business_id = $1 AND name = $2', [a.businessId, 'Tulumba'])).rows).toEqual([{ id: tulumba, price: 7000 }]);
    // Kişinin kendi arşivlediği ürün yükleme ile kendiliğinden açılmaz.
    await a.api.patch('/pos/menu/items/' + tulumba).send({ archived: true }).expect(200);
    expect((await send(true)).body.summary).toMatchObject({ create: 0, errors: 1 });
  });

  it('yeniden açılan ürün yeni açılmış gibidir: eski birim, KDV grubu, barkod, görsel, seçenek ve hiçbir bağ kalmaz', async () => {
    const excel = (name: string, more: object = {}) => a.api.post('/pos/menu/items-import').send({ businessId: a.businessId, dryRun: false, rows: [{ row: 2, category: 'Temiz', name, price: '400,00', taxPercent: 20, ...more }] }).expect(200);
    await excel('Kıyma', { unit: 'kg', barcode: '86900001', extraBarcodes: '86900002', description: 'Eski yazı' });
    const old = (await menu(a)).find(i => i.name === 'Kıyma')!.id, batch = await lastBatch(a);
    // Bütün sütunlar ve bağlı tablolar doldurulur; yeni bir ayar eklenir de sıfırlanmazsa bu test düşer.
    const other = a.item, [group, option, tag] = [randomUUID(), randomUUID(), randomUUID()];
    await db.query("INSERT INTO pos_option_groups (id, account_id, business_id, name, updated_at) VALUES ($1,$2,$3,'Boy',now())", [group, a.accountId, a.businessId]);
    await db.query("INSERT INTO pos_item_tags (id, account_id, business_id, name, name_key, updated_at) VALUES ($1,$2,$3,'Acılı','acılı',now())", [tag, a.accountId, a.businessId]);
    await db.query('INSERT INTO pos_menu_item_option_groups (id, account_id, item_id, group_id) VALUES ($1,$2,$3,$4)', [option, a.accountId, old, group]);
    await db.query('INSERT INTO pos_menu_item_tags (id, account_id, business_id, item_id, tag_id) VALUES ($1,$2,$3,$4,$5)', [randomUUID(), a.accountId, a.businessId, old, tag]);
    await db.query('INSERT INTO pos_item_suggestions (id, account_id, business_id, item_id, suggested_item_id, sort_order) VALUES ($1,$2,$3,$4,$5,0), ($6,$2,$3,$5,$4,0)', [randomUUID(), a.accountId, a.businessId, old, other, randomUUID()]);
    await db.query('INSERT INTO pos_daily_limits (account_id, branch_id, item_id, limits) VALUES ($1,$2,$3,$4)', [a.accountId, a.branchId, old, [1, 1, 1, 1, 1, 1, 1]]);
    await db.query('INSERT INTO pos_stock_outs (id, account_id, branch_id, menu_item_id, name, set_by_name) VALUES ($1,$2,$3,$4,\'Kıyma\',\'Kasa\')', [randomUUID(), a.accountId, a.branchId, old]);
    await db.query("INSERT INTO pos_channel_prices (id, account_id, branch_id, channel, target, price) VALUES ($1,$2,$3,'DELIVERY',$4,1)", [randomUUID(), a.accountId, a.branchId, 'item:' + old]);
    await db.query('INSERT INTO pos_menu_item_prices (id, account_id, item_id, branch_id, price, available, updated_at) VALUES ($1,$2,$3,$4,1,false,now())', [randomUUID(), a.accountId, old, a.branchId]);
    const version = randomUUID();
    await db.query("INSERT INTO pos_price_versions (id, account_id, business_id, number, status, updated_at) VALUES ($1,$2,$3,9001,'DRAFT',now())", [version, a.accountId, a.businessId]);
    await db.query('INSERT INTO pos_price_version_items (id, account_id, version_id, item_id, old_price, new_price, updated_at) VALUES ($1,$2,$3,$4,1,1234,now())', [randomUUID(), a.accountId, version, old]);
    const vat = randomUUID();
    await db.query('INSERT INTO pos_tax_groups (id, account_id, business_id, name, rate_bp) VALUES ($1,$2,$3,\'Yirmi\',2000)', [vat, a.accountId, a.businessId]);
    await db.query(`UPDATE pos_menu_items SET color='#ff0000', image_key='x', kiosk_image_key='y', open_price=true, split_options_per_unit=true, print_as_single_line=true, print_label=true, staff_allowed=true, staff_points=5,
      course_no=3, favorite=true, allergens='{A}', calories=10, prep_minutes=4, name_i18n='{"en":"x"}', description_i18n='{"en":"y"}', code='KY1', fiscal_tax_group_id=$2 WHERE id=$1`, [old, vat]);
    await db.query("UPDATE pos_delivery_settings SET settings = jsonb_set(settings, '{qr,products}', (settings #> '{qr,products}') || $2::jsonb) WHERE branch_id = $1", [a.branchId, JSON.stringify([{ itemId: old, description: 'Eski QR', rank: 1, hidden: true, allergens: 'süt' }])]);
    expect((await undo(a, batch.id, { dryRun: true })).kept).toMatchObject([{ reason: 'EDITED' }]);
    expect((await undo(a, batch.id, { includeEdited: true })).removed).toHaveLength(1);
    // Barkodu ve kodu bu arada başka ürün aldı: eski ürün yeniden yüklenirken engel olmaz.
    await a.api.post('/pos/menu/items').send({ businessId: a.businessId, name: 'Yeni sahip', price: 100, taxRateBp: 1000, barcode: '86900001', code: 'KY1' }).expect(201);
    await apply(a, ['Kıyma', 'Kıyma benzeri'], 'Temiz');
    const cols = async (name: string) => {
      const { id, name: _n, product_key: _k, created_at: _c, updated_at: _u, sort_order: _s, ...row } = (await db.query('SELECT * FROM pos_menu_items WHERE business_id = $1 AND name = $2', [a.businessId, name])).rows[0];
      return { id, row };
    };
    const [back, fresh] = [await cols('Kıyma'), await cols('Kıyma benzeri')];
    expect(back.id).toBe(old);
    expect(back.row).toEqual(fresh.row);
    expect(back.row).toMatchObject({ sale_unit: 'PIECE', price: 5000, tax_rate_bp: 1000, barcode: null, code: null });
    const { rows: refs } = await db.query("SELECT c.table_name AS t, c.column_name AS c FROM information_schema.columns c JOIN information_schema.tables x USING (table_schema, table_name) WHERE c.table_schema = 'public' AND x.table_type = 'BASE TABLE' AND c.data_type = 'uuid' AND c.column_name LIKE '%item_id'");
    expect(refs.length).toBeGreaterThan(20);
    const left = [];
    for (const { t, c } of refs) if ((await db.query(`SELECT 1 FROM "${t}" WHERE "${c}" = $1 LIMIT 1`, [old])).rowCount) left.push(t + '.' + c);
    expect(left).toEqual([]);
    expect((await db.query('SELECT 1 FROM pos_channel_prices WHERE target = $1', ['item:' + old])).rowCount).toBe(0);
    const qr = (await db.query("SELECT settings #> '{qr,products}' AS p FROM pos_delivery_settings WHERE branch_id = $1", [a.branchId])).rows[0].p as { itemId: string }[];
    expect(qr.filter(p => p.itemId === old)).toEqual([expect.objectContaining({ description: 'Kıyma açıklaması', hidden: false, allergens: '' })]);
    // Dokunulmamış ürün yeniden geri alınırken "düzenlenmiş" sayılmaz.
    expect(await undo(a, (await lastBatch(a)).id)).toMatchObject({ kept: [], removed: [{ name: 'Kıyma' }, { name: 'Kıyma benzeri' }] });
    await db.query("UPDATE pos_price_versions SET status = 'DISCARDED' WHERE id = $1", [version]);
  });

  it('yeniden yükleme yalnız kendi ürünlerinin QR satırını yeniler; arşivdeki ötekinin yazısı durur', async () => {
    const rows = async () => (await db.query("SELECT settings #> '{qr,products}' AS p FROM pos_delivery_settings WHERE branch_id = $1", [a.branchId])).rows[0].p as { itemId: string; description: string; hidden: boolean }[];
    await apply(a, ['Yazılı bir', 'Yazılı iki'], 'Yazılı');
    const [one, two] = (await menu(a)).filter(i => i.name.startsWith('Yazılı')).sort((x, y) => x.name.localeCompare(y.name, 'tr')).map(i => i.id);
    await db.query("UPDATE pos_delivery_settings SET settings = jsonb_set(settings, '{qr,products}', (SELECT jsonb_agg(CASE WHEN q->>'itemId' = $2 THEN q || '{\"hidden\":true}' ELSE q END) FROM jsonb_array_elements(settings #> '{qr,products}') q)) WHERE branch_id = $1", [a.branchId, one]);
    await undo(a, (await lastBatch(a)).id, { includeEdited: true });
    await apply(a, ['Başka biri'], 'Yazılı');
    expect((await rows()).filter(r => [one, two].includes(r.itemId))).toHaveLength(2);
    await a.api.post('/pos/menu/items-import').send({ businessId: a.businessId, dryRun: false, rows: [{ row: 2, category: 'Yazılı', name: 'Yazılı bir', price: '10,00', taxPercent: 10, description: 'Yeni yazı' }] }).expect(200);
    expect((await rows()).filter(r => r.itemId === one)).toEqual([]);
    await a.api.patch('/pos/menu/items/' + two).send({ archived: false }).expect(200);
    expect((await rows()).find(r => r.itemId === two)).toMatchObject({ description: 'Yazılı iki açıklaması' });
  });

  it('kişi ürünü arşivden alırken gelen yükleme onu ezmez; iki yükleme aynı ürünü birlikte açmaz', async () => {
    await apply(a, ['Yarışan'], 'Yarış');
    const id = (await menu(a)).find(i => i.name === 'Yarışan')!.id;
    await undo(a, (await lastBatch(a)).id);
    const excel = () => a.api.post('/pos/menu/items-import').send({ businessId: a.businessId, dryRun: false, rows: [{ row: 2, category: 'Yarış', name: 'Yarışan', price: '45,00', taxPercent: 10 }] });
    await db.query('BEGIN');
    await db.query('UPDATE pos_menu_items SET archived_at = NULL, price = 9900, updated_at = now() WHERE id = $1', [id]);
    const waiting = excel().then(r => r);
    await new Promise(r => setTimeout(r, 700));
    await db.query('COMMIT');
    expect(await waiting).toMatchObject({ status: 409, body: { code: 'POS_CATALOG_CHANGED' } });
    expect((await db.query('SELECT price FROM pos_menu_items WHERE id = $1', [id])).rows[0].price).toBe(9900);
    await apply(a, ['Paylaşılan'], 'Yarış');
    await undo(a, (await lastBatch(a)).id);
    const body = { confirmed: true, items: [{ name: 'Paylaşılan', category: 'Yarış', description: '', price: 100, taxRateBp: 1000 }] };
    await Promise.all([a.api.post(`/pos/onboarding/${a.branchId}/apply`).send(body), a.api.post('/pos/menu/items-import').send({ businessId: a.businessId, dryRun: false, rows: [{ row: 2, category: 'Yarış', name: 'Paylaşılan', price: '2,00', taxPercent: 10 }] })]);
    const shared = (await menu(a)).filter(i => i.name === 'Paylaşılan');
    expect(shared).toHaveLength(1);
    expect((await db.query('SELECT 1 FROM pos_setup_batches WHERE undone_at IS NULL AND $1 = ANY(item_ids)', [shared[0].id])).rowCount).toBe(1);
  });

  it('alt kategorideki ürün üst kategoriden dolan bölümün içinde sayılmaz; arşivdeki bölüm, iptal lansman ve kapalı ödül ürünü tutmaz', async () => {
    const send = (rows: object[]) => a.api.post('/pos/menu/items-import').send({ businessId: a.businessId, dryRun: false, rows: rows.map((r, i) => ({ row: i + 2, price: '10,00', taxPercent: 10, ...r })) }).expect(200);
    await send([{ category: 'Bar', name: 'Üstteki' }, { category: 'Bar', subCategory: 'Soğuk', name: 'Alttaki' }, { category: 'Bar', subCategory: 'Soğuk', name: 'Eski bağlı' }]);
    const batch = await lastBatch(a), id = async (name: string) => (await menu(a)).find(i => i.name === name)!.id;
    const bar = (await db.query("SELECT id FROM pos_menu_categories WHERE business_id = $1 AND name = 'Bar'", [a.businessId])).rows[0].id, old = await id('Eski bağlı'), slot = randomUUID();
    await db.query("INSERT INTO pos_set_menu_slots (id, account_id, business_id, name, source_category_id, updated_at) VALUES ($1,$2,$3,'Bar seçimi',$4,now())", [randomUUID(), a.accountId, a.businessId, bar]);
    await db.query("INSERT INTO pos_set_menu_slots (id, account_id, business_id, name, archived_at, updated_at) VALUES ($1,$2,$3,'Kalkan bölüm',now(),now())", [slot, a.accountId, a.businessId]);
    await db.query('INSERT INTO pos_set_menu_slot_items (id, account_id, slot_id, menu_item_id) VALUES ($1,$2,$3,$4)', [randomUUID(), a.accountId, slot, old]);
    await db.query("INSERT INTO product_launches (id, account_id, name, item_id, launch_on, status, updated_at) VALUES ($1,$2,'İptal',$3,now(),'CANCELLED',now())", [randomUUID(), a.accountId, old]);
    await db.query("INSERT INTO mobile_gift_products (id, account_id, business_id, name, points, active, menu_item_id, updated_at) VALUES ($1,$2,$3,'Kapalı',10,false,$4,now())", [randomUUID(), a.accountId, a.businessId, old]);
    const out = await undo(a, batch.id);
    expect(out.kept).toMatchObject([{ name: 'Üstteki', reason: 'IN_SET' }]);
    expect(out.removed.map((r: { name: string }) => r.name).sort()).toEqual(['Alttaki', 'Eski bağlı']);
    expect(out.groups.map((g: { name: string }) => g.name)).toEqual(['Soğuk']);
  });

  it('kategori sıralaması ile geri alma birbirini kilitlemez', async () => {
    const names = Array.from({ length: 12 }, (_, i) => 'Sıra ' + i);
    for (let n = 0; n < 4; n++) {
      await a.api.post('/pos/menu/items-import').send({ businessId: a.businessId, dryRun: false, rows: names.map((name, i) => ({ row: i + 2, category: name, name, price: '10,00', taxPercent: 10 })) }).expect(200);
      const batch = await lastBatch(a);
      const ids = (await db.query("SELECT id FROM pos_menu_categories WHERE business_id = $1 AND name LIKE 'Sıra %' ORDER BY id DESC", [a.businessId])).rows.map(r => r.id);
      const [done, ...orders] = await Promise.all([a.api.post(`/pos/setup/${a.branchId}/batches/${batch.id}/undo`).send({ dryRun: false, includeEdited: true }), ...[1, 2, 3].map(() => a.api.put('/pos/menu/categories/order').send({ businessId: a.businessId, ids }))]);
      expect(done.status).toBe(200);
      for (const r of orders) expect([200, 400]).toContain(r.status); // 400: kategori geri almayla kalktı
    }
  });

  it('açık QR taslağı ve önceki yayın, yeniden yüklenen ürünün eski satırını geri getirmez', async () => {
    const draft = `/pos/delivery/${a.branchId}/qr-menu/draft`;
    const excel = () => a.api.post('/pos/menu/items-import').send({ businessId: a.businessId, dryRun: false, rows: [{ row: 2, category: 'Taslak', name: 'Taslaklı', price: '10,00', taxPercent: 10 }] }).expect(200);
    await excel();
    const id = (await menu(a)).find(i => i.name === 'Taslaklı')!.id, batch = (await lastBatch(a)).id;
    const before = (await a.api.get(draft).expect(200)).body;
    const row = { itemId: id, description: 'Eski yazı', rank: 900, hidden: true, allergens: '' };
    const saved = (await a.api.put(draft).send({ revision: before.draft?.revision ?? null, content: { ...before.live, products: [...before.live.products, row] } }).expect(200)).body;
    await undo(a, batch);
    await excel();
    expect((await menu(a)).find(i => i.name === 'Taslaklı')!.id).toBe(id);
    // Eski taslağı açık tutan ekran satırı geri yazamaz.
    expect((await a.api.post(draft + '/publish').send({ revision: saved.revision }).expect(409)).body.code).toBe('QR_DRAFT_CHANGED');
    const now = (await a.api.get(draft).expect(200)).body;
    expect(now.draft.content.products.some((p: { itemId: string }) => p.itemId === id)).toBe(false);
    expect(now.draft.content.products).toHaveLength(before.live.products.length);
    await a.api.post(draft + '/publish').send({ revision: now.draft.revision }).expect(200);
    expect((await a.api.get(draft).expect(200)).body.live.products.some((p: { itemId: string }) => p.itemId === id)).toBe(false);
  });

  it('menü yüklenirken kanal fiyatı ve kategori sırası kaydedilir; hiçbiri ötekini kilitlemez', async () => {
    const names = Array.from({ length: 200 }, (_, i) => 'Yoğun ' + i);
    await a.api.put('/pos/price-versions/setting').send({ businessId: a.businessId, enabled: true }).expect(200);
    try {
      for (let n = 0; n < 5; n++) {
        await apply(a, names, 'Yoğun');
        await undo(a, (await lastBatch(a)).id);
        const results = await Promise.all([
          a.api.post(`/pos/onboarding/${a.branchId}/apply`).send({ confirmed: true, items: names.map(name => ({ name, category: 'Yoğun', description: '', price: 100, taxRateBp: 1000 })) }),
          ...Array.from({ length: 12 }, (_, i) => a.api.post(`/pos/delivery/${a.branchId}/prices`).send({ target: 'item:' + a.item, channel: 'DELIVERY', price: 1000 + i })),
        ]);
        expect(results.map(r => r.status).filter(c => c >= 400)).toEqual([]);
        await undo(a, (await lastBatch(a)).id);
      }
    } finally { await a.api.put('/pos/price-versions/setting').send({ businessId: a.businessId, enabled: false }).expect(200); }
    const groups = Array.from({ length: 40 }, (_, i) => 'Küme ' + i);
    const load = (tag: string, count: number) => a.api.post('/pos/menu/items-import').send({ businessId: a.businessId, dryRun: false, rows: Array.from({ length: count }, (_, i) => ({ row: i + 2, category: groups[(i * 7) % 40], name: `Küme ${tag} ${i}`, price: '10,00', taxPercent: 10 })) });
    await load('ilk', 40).expect(200);
    const ids = (await db.query("SELECT id FROM pos_menu_categories WHERE business_id = $1 AND name LIKE 'Küme %' ORDER BY id DESC", [a.businessId])).rows.map(r => r.id);
    for (let n = 0; n < 3; n++) {
      let going = true;
      const orders: number[] = [];
      const sorting = Promise.all([0, 1].map(async () => { while (going) orders.push((await a.api.put('/pos/menu/categories/order').send({ businessId: a.businessId, ids })).status); }));
      const loaded = await load('tur' + n, 1500);
      going = false;
      await sorting;
      expect(loaded.status).toBe(200);
      expect(orders.filter(c => c !== 200)).toEqual([]);
      expect(orders.length).toBeGreaterThan(2);
    }
  });

  it('başka ayarın gösterdiği ürün ve kategori kalır, nedeni yazılır', async () => {
    await apply(a, ['Ayran', 'Şalgam'], 'İçecekler');
    await apply(a, ['Kampanyalı', 'Eşlenen', 'Ödül', 'Kodlu', 'Koşullu', 'Boşta'], 'Bağlı');
    const id = async (name: string) => (await menu(a)).find(i => i.name === name)!.id;
    const cat = (await db.query("SELECT id FROM pos_menu_categories WHERE business_id = $1 AND name = 'İçecekler'", [a.businessId])).rows[0].id;
    const [linked, drinks] = (await read(a)).batches;
    await db.query("INSERT INTO pos_set_menu_slots (id, account_id, business_id, name, source_category_id, updated_at) VALUES ($1,$2,$3,'İçecek seçimi',$4,now())", [randomUUID(), a.accountId, a.businessId, cat]);
    const promo = 'INSERT INTO pos_promotions (id, account_id, business_id, name, effect_type, effect_value, item_ids, conditions, updated_at) VALUES ($1,$2,$3,$4,$5,1000,$6::uuid[],$7::jsonb,now())';
    await db.query(promo, [randomUUID(), a.accountId, a.businessId, 'Ürün', 'PERCENT', [await id('Kampanyalı')], null]);
    await db.query(promo, [randomUUID(), a.accountId, a.businessId, 'Koşul', 'CONDITIONS', [], JSON.stringify([{ primary: { itemIds: [await id('Koşullu')] } }])]);
    await db.query("UPDATE pos_delivery_settings SET settings = jsonb_set(settings, '{platforms}', $2::jsonb) WHERE branch_id = $1", [a.branchId, JSON.stringify({ GETIR: { mappings: [{ external: 'x', itemId: await id('Eşlenen') }] } })]);
    await db.query("INSERT INTO mobile_gift_products (id, account_id, business_id, name, points, menu_item_id, updated_at) VALUES ($1,$2,$3,'Ödül',10,$4,now())", [randomUUID(), a.accountId, a.businessId, await id('Ödül')]);
    await db.query("INSERT INTO pos_external_codes (id, account_id, kind, scope_id, external_id, item_id) VALUES ($1,$2,'ITEM',$3,'erp-1',$4)", [randomUUID(), a.accountId, a.businessId, await id('Kodlu')]);
    const one = await undo(a, drinks.id, { includeEdited: true });
    expect(one).toMatchObject({ removed: [], groups: [] });
    expect(one.kept.map((k: { reason: string }) => k.reason)).toEqual(['IN_SET', 'IN_SET']);
    const two = await undo(a, linked.id, { includeEdited: true });
    expect(two.removed.map((r: { name: string }) => r.name)).toEqual(['Boşta']);
    expect(two.kept.every((k: { reason: string }) => k.reason === 'LINKED')).toBe(true);
    expect(two.kept).toHaveLength(5);
  });

  it('geri alma, ürünü o anda düzenleyen işi bekler ve düzenlemeyi görür', async () => {
    await apply(a, ['Beklenen'], 'Bekleyen');
    const batch = await lastBatch(a), item = (await menu(a)).find(i => i.name === 'Beklenen')!.id;
    await db.query('BEGIN');
    await db.query("UPDATE pos_menu_items SET price = 9900, updated_at = now() + interval '1 second' WHERE id = $1", [item]);
    const waiting = undo(a, batch.id);
    await new Promise(r => setTimeout(r, 500));
    await db.query('COMMIT');
    expect((await waiting).kept).toEqual([{ id: item, name: 'Beklenen', reason: 'EDITED' }]);
  });

  it('arşivdeki bölümde kalan masa adı atlanır; düzenlenen masa kişi istemeden kaldırılmaz', async () => {
    await tables(b, [{ name: 'Eski kat', count: 3, prefix: 'K' }]);
    const old = (await plan(b)).find(x => x.name === 'Eski kat')!;
    await db.query('UPDATE pos_areas SET archived_at = now() WHERE id = $1', [old.id]);
    const again = await tables(b, [{ name: 'Eski kat', count: 2, prefix: 'K' }]);
    expect(again.areas[0]).toMatchObject({ newArea: true, added: ['K 4', 'K 5'] });
    const area = (await b.api.get('/pos/floor-plan').query({ branchId: b.branchId }).expect(200)).body.areas.find((x: { name: string }) => x.name === 'Eski kat');
    const layout = area.tables.map(({ id, name, shape, x, y, w, h, rotation, seats }: Record<string, unknown>) => ({ id, name: name === 'K 4' ? 'VIP' : name, shape, x, y, w, h, rotation, seats }));
    await b.api.put(`/pos/areas/${area.id}/layout`).send({ layoutVersion: area.layoutVersion, fixtures: [], tables: layout }).expect(200);
    const kept = (await undo(b, again.batchId, { dryRun: true })).kept as { name: string; reason: string }[];
    expect(kept.map(k => [k.name, k.reason]).sort()).toEqual([['K 5', 'EDITED'], ['VIP', 'EDITED']]);
    expect(await undo(b, again.batchId, { includeEdited: true })).toMatchObject({ kept: [], groups: [{ name: 'Eski kat' }] });
  });

  it('toplu masa ekleme ile masayı bölümler arasında taşıyan yerleşim kaydı birbirini kilitlemez', async () => {
    const areas = async () => (await a.api.get('/pos/floor-plan').query({ branchId: a.branchId }).expect(200)).body.areas as { id: string; name: string; layoutVersion: number; fixtures: object[]; tables: Record<string, unknown>[] }[];
    await db.query('UPDATE pos_areas SET grid_rows = 30 WHERE branch_id = $1', [a.branchId]);
    let saved = 0;
    for (let n = 0; n < 6; n++) {
      const [from, to] = (await areas()).sort((x, y) => x.id.localeCompare(y.id));
      const pick = ({ id, name, shape, w, h, rotation, seats, x, y }: Record<string, unknown>) => ({ id, name, shape, w, h, rotation, seats, x, y });
      const free = Array.from({ length: 900 }, (_, i) => ({ x: i % 10, y: Math.floor(i / 10) })).find(p => !to.tables.some(t => t.x === p.x && t.y === p.y))!;
      const [layout, bulk] = await Promise.all([
        a.api.put(`/pos/areas/${to.id}/layout`).send({ layoutVersion: to.layoutVersion, fixtures: to.fixtures, tables: [...to.tables.map(pick), { ...pick(from.tables[0]), ...free }] }),
        a.api.post(`/pos/setup/${a.branchId}/tables`).send({ dryRun: false, areas: [{ name: 'Salon', count: 14 + n }, { name: 'Bahçe', count: 60 }] }),
      ]);
      expect(bulk.status).toBe(200);
      expect([200, 409]).toContain(layout.status);
      if (layout.status === 200) saved++;
    }
    expect(saved).toBeGreaterThan(0);
  });

  it('geri alma sürerken paket siparişler ve adisyonlar düşmez', async () => {
    const names = Array.from({ length: 200 }, (_, i) => 'Yük ' + i);
    const orders = async () => (await Promise.all(Array.from({ length: 4 }, () => a.t.post(a.root + '/orders').send(a.order())))).map(r => r.status);
    for (let n = 0; n < 3; n++) {
      await apply(a, names, 'Yük');
      const { id } = await lastBatch(a);
      const [done, ...sales] = await Promise.all([undo(a, id), orders(), orders()]);
      expect(done.removed).toHaveLength(200);
      expect(sales.flat()).toEqual(Array(8).fill(201));
    }
  });

  it('zorunlu bilgi eksikken bitmez; bitince de düzenlenir ve yeniden açılır', async () => {
    const s = await read(b);
    const miss = (await b.api.post(`/pos/setup/${b.branchId}/finish`).send({ version: s.version }).expect(409)).body;
    expect(miss).toMatchObject({ code: 'SETUP_INCOMPLETE', missing: expect.arrayContaining(['BUSINESS']) });
    let v = (await save(b, 'BUSINESS', { version: s.version, services: ['tables'] })).body.version;
    await db.query('DELETE FROM pos_payment_methods WHERE business_id = $1', [b.businessId]);
    const done = (await b.api.post(`/pos/setup/${b.branchId}/finish`).send({ version: v }).expect(200)).body;
    expect(done.finishedAt).toBeTruthy();
    v = (await save(b, 'BUSINESS', { version: done.version, services: ['tables', 'qr'] })).body.version;
    expect((await read(b)).finishedAt).toBe(done.finishedAt);
    expect((await b.api.post(`/pos/setup/${b.branchId}/reopen`).send({ version: v }).expect(200)).body.finishedAt).toBeNull();
  });

  it('fiyatı 0 olan ürün sayısıyla bildirilir; hepsi 0 ise menü hazır sayılmaz', async () => {
    const { id } = (await b.api.post('/pos/menu/items').send({ businessId: b.businessId, name: 'Fiyatsız', price: 0, taxRateBp: 1000 }).expect(201)).body;
    expect(step(await read(b), 'MENU')).toMatchObject({ ready: true, summary: { zeroPrice: 1 } });
    await b.api.patch('/pos/menu/items/' + b.item).send({ active: false }).expect(200);
    expect(step(await read(b), 'MENU').ready).toBe(false);
    await b.api.patch('/pos/menu/items/' + b.item).send({ active: true }).expect(200);
    await b.api.patch('/pos/menu/items/' + id).send({ archived: true }).expect(200);
    expect(step(await read(b), 'MENU')).toMatchObject({ ready: true, summary: { zeroPrice: 0 } });
  });

  it('başka hesap, yetkisiz kişi ve yalnız şubeyi yöneten: göremez ya da menüyü geri alamaz', async () => {
    const batch = (await read(a)).batches.find((x: { kind: string; undoneAt: string | null }) => x.kind === 'MENU' && !x.undoneAt);
    await b.api.get('/pos/setup/' + a.branchId).expect(404);
    await b.api.post(`/pos/setup/${b.branchId}/batches/${batch.id}/undo`).send({ dryRun: true }).expect(404);
    const manager = await a.kit.invite('Şube Müdürü', [{ branchId: a.branchId }], 'Yalnız Şube');
    const api = a.kit.api(manager);
    const seen = (await api.get('/pos/setup/' + a.branchId).expect(200)).body;
    expect(seen.batches.find((x: { id: string }) => x.id === batch.id).canUndo).toBe(false);
    await api.post(`/pos/setup/${a.branchId}/batches/${batch.id}/undo`).send({ dryRun: true }).expect(403);
    const waiter = await a.kit.invite('Personel', [{ branchId: a.branchId }], 'Garson');
    await a.kit.api(waiter).get('/pos/setup/' + a.branchId).expect(403);
    const rls = await db.query("SELECT relname, relforcerowsecurity AS f FROM pg_class WHERE relname IN ('pos_setups','pos_setup_batches') ORDER BY 1");
    expect(rls.rows).toEqual([{ relname: 'pos_setup_batches', f: true }, { relname: 'pos_setups', f: true }]);
  });
});
