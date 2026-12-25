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
