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

  it('menü yükleme geri alınır: satılan ve düzenlenen ürün kalır, öteki silinir ve aynı menü yeniden yüklenir', async () => {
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
    expect(qr.map(p => p.description).sort()).toEqual(['Mercimek açıklaması', 'Pide açıklaması']);
    await apply(a, ['Ezogelin', 'Lahmacun']);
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

  it('zorunlu bilgi eksikken bitmez; bitince de düzenlenir ve yeniden açılır', async () => {
    const s = await read(b);
    const miss = (await b.api.post(`/pos/setup/${b.branchId}/finish`).send({ version: s.version }).expect(409)).body;
    expect(miss).toMatchObject({ code: 'SETUP_INCOMPLETE', missing: expect.arrayContaining(['BUSINESS']) });
    let v = (await save(b, 'BUSINESS', { version: s.version, services: ['tables'] })).body.version;
    await b.api.get('/pos/payment-methods').query({ businessId: b.businessId }).expect(200);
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
