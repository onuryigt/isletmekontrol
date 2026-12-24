/** Dış programdan ürün yazma: sınır durumları (docs/sozlesme/dis-programdan-urun-yazma.md). */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import request from 'supertest';

import { ApiUsageRecorder } from '../src/api-access/api-key.guard';
import { as, createTestApp, signup, SignedUp, testEnv } from './helpers';

jest.setTimeout(180_000);

describe('dış programdan ürün yazma: sınır durumları', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let key: string;

  const api = () => as(app, A.token, A.accountId);
  const post = (path: string, body: object, headers: Record<string, string> = {}) =>
    request(app.getHttpServer()).post(`/v1/catalog/${path}?businessId=${A.businessId}`).set('Authorization', `Bearer ${key}`).set(headers).send(body);
  const items = async (rows: object[], headers = {}) => (await post('items', { items: rows }, headers).expect(200)).body;
  const groups = async (rows: object[]) => (await post('option-groups', { groups: rows }).expect(200)).body;
  const sql = async <T = any>(q: string, args: unknown[] = []) => (await db.query(q, args)).rows as T[];
  const row = (n: string, extra: object = {}) => ({ externalId: `D-${n}`, name: `Denetim ${n}`, category: 'Denetim', price: 10, ...extra });

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Dış Ürün Denetim');
    for (const m of ['API_ACCESS', 'SALES', 'POS']) await api().put('/modules/' + m).send({ enabled: true }).expect(200);
    key = (await api().post('/api-access/keys').send({ name: 'Denetim', scope: 'READ_WRITE', dataGroups: ['CATALOG_WRITE'] }).expect(201)).body.key;
  });
  afterAll(async () => {
    await app.get(ApiUsageRecorder).flush();
    await app.close();
    await db.end();
  });

  it('listede boş ya da nesne olmayan satır 400 döner', async () => {
    const out: unknown[] = [];
    for (const bad of [null, 5, 'x', []]) {
      out.push((await post('items', { items: [bad] })).status);
      out.push((await post('prices', { prices: [bad] })).status);
      out.push((await post('option-groups', { groups: [bad] })).status);
      out.push((await post('option-groups', { groups: [{ externalId: 'g', name: 'g', options: [bad] }] })).status);
    }
    expect(out).toEqual(Array(16).fill(400));
  });

  it('kimlik büyük harfle, seçim grubu kodu kenar boşluğuyla gelse de bulunur', async () => {
    const made = (await api().post('/pos/menu/items').send({ businessId: A.businessId, name: 'Büyük kimlik', price: 7000 }).expect(201)).body;
    expect(await items([{ externalId: 'D-kimlik', id: made.id.toUpperCase() }])).toMatchObject({ updated: 1, failed: 0 });
    expect(await groups([{ externalId: 'G-bosluk ', name: 'Boşluk', options: [{ externalId: 'a', name: 'A' }] }])).toMatchObject({ created: 1 });
    expect(await items([row('bosluk', { optionGroups: ['G-bosluk '] })])).toMatchObject({ created: 1, failed: 0 });
    const g = (await sql("SELECT group_id FROM pos_external_codes WHERE account_id = $1 AND external_id = 'G-bosluk'", [A.accountId]))[0].group_id;
    expect(await groups([{ externalId: 'G-bosluk', id: g.toUpperCase(), name: 'Boşluk 2' }])).toMatchObject({ updated: 1, failed: 0 });
  });

  it('kategoriden dolan grubun kuralları da ekrandaki gibi denetlenir', async () => {
    const cat = (await api().post('/pos/menu/categories').send({ businessId: A.businessId, name: 'Soslar kaynağı' }).expect(201)).body;
    for (const n of ['Ketçap', 'Mayonez']) await api().post('/pos/menu/items').send({ businessId: A.businessId, name: n, price: 100, menuCategoryId: cat.id }).expect(201);
    const g = (await api().post('/pos/option-groups').send({ businessId: A.businessId, name: 'Kaynaklı', minSelect: 0, maxSelect: 2, sourceCategoryId: cat.id, options: [] }).expect(201)).body;
    const res = await groups([{ externalId: 'G-kaynak', id: g.id, kind: 'PORTION' }]);
    expect(res.errors.map((e: any) => e.code)).toEqual(['GROUP_INVALID']);
    expect((await groups([{ externalId: 'G-kaynak', id: g.id, minSelect: 5, maxSelect: 6 }])).errors.map((e: any) => e.code)).toEqual(['GROUP_INVALID']);
    expect((await groups([{ externalId: 'G-kaynak', id: g.id, minSelect: 3, maxSelect: 1 }])).errors.map((e: any) => e.code)).toEqual(['GROUP_INVALID']);
    expect(await groups([{ externalId: 'G-kaynak', id: g.id, minSelect: 1, maxSelect: 2 }])).toMatchObject({ updated: 1, failed: 0 });
  });

  it('ürüne özgü seçim sınırı ve 30 grup sınırı dışarıdan yazarken de geçerlidir', async () => {
    const opts = (n: number) => Array.from({ length: n }, (_, i) => ({ externalId: `o${i}`, name: `Seçenek ${i}` }));
    expect(await groups([{ externalId: 'G-sinir', name: 'Sınırlı', maxSelect: 3, options: opts(3) }])).toMatchObject({ created: 1, failed: 0 });
    expect(await items([row('sinir', { optionGroups: ['G-sinir'] })])).toMatchObject({ created: 1, failed: 0 });
    const [{ item_id: item }] = await sql("SELECT item_id FROM pos_external_codes WHERE account_id = $1 AND external_id = 'D-sinir'", [A.accountId]);
    const [{ group_id: group }] = await sql("SELECT group_id FROM pos_external_codes WHERE account_id = $1 AND external_id = 'G-sinir'", [A.accountId]);
    await api().put(`/pos/menu/items/${item}/option-groups`).send({ groupIds: [group], limits: [{ groupId: group, minSelect: 2, maxSelect: 2 }] }).expect(200);
    // Grup kendi başına tutarlı; ama bu üründe en az iki seçim zorunlu.
    expect((await groups([{ externalId: 'G-sinir', options: opts(1) }])).errors.map((e: any) => e.code)).toEqual(['GROUP_INVALID']);
    expect((await groups([{ externalId: 'G-sinir', kind: 'PORTION' }])).updated).toBe(1);
    expect(await sql('SELECT min_select, max_select FROM pos_menu_item_option_groups WHERE item_id = $1', [item])).toEqual([{ min_select: null, max_select: null }]);

    const many = Array.from({ length: 31 }, (_, i) => `G-cok-${i}`);
    expect(await groups(many.map((externalId) => ({ externalId, name: externalId, options: opts(1) })))).toMatchObject({ created: 31, failed: 0 });
    const manual = (await api().post('/pos/option-groups').send({ businessId: A.businessId, name: 'Ekrandan', options: [{ name: 'X' }] }).expect(201)).body.id;
    await api().put(`/pos/menu/items/${item}/option-groups`).send({ groupIds: [manual] }).expect(200);
    expect((await items([{ externalId: 'D-sinir', optionGroups: many.slice(0, 30) }])).errors.map((e: any) => e.code)).toEqual(['GROUP_LIMIT']);
    expect(await items([{ externalId: 'D-sinir', optionGroups: many.slice(0, 29) }])).toMatchObject({ updated: 1, failed: 0 });
  });

  it('boy grubu dışarıdan seçeneğe çevrilince çarpan kalmaz; açık şubedeki eksi fark çevirmeyi durdurur', async () => {
    expect(await groups([{ externalId: 'G-boy', name: 'Boy', kind: 'PORTION', options: [{ externalId: 'tek', name: 'Tek' }, { externalId: 'bir', name: 'Bir buçuk' }] }])).toMatchObject({ created: 1, failed: 0 });
    const [{ group_id: group }] = await sql("SELECT group_id FROM pos_external_codes WHERE account_id = $1 AND external_id = 'G-boy'", [A.accountId]);
    const rows = await sql('SELECT id, name FROM pos_options WHERE group_id = $1 ORDER BY sort_order', [group]);
    await api().patch('/pos/option-groups/' + group).send({ options: rows.map((o: any, i: number) => ({ id: o.id, name: o.name, ...(i ? { multiplier: 1.5 } : {}) })) }).expect(200);
    // Dışarıdan yazılan ad çarpanı silmez.
    expect(await groups([{ externalId: 'G-boy', name: 'Boylar' }])).toMatchObject({ updated: 1, failed: 0 });
    expect(await sql('SELECT multiplier_milli FROM pos_options WHERE id = $1', [rows[1].id])).toEqual([{ multiplier_milli: 1500 }]);
    await sql('INSERT INTO pos_option_prices (id, account_id, branch_id, option_id, price_delta, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, -500, now())', [A.accountId, A.branchId, rows[0].id]);
    expect((await groups([{ externalId: 'G-boy', kind: 'OPTION' }])).errors.map((e: any) => e.code)).toEqual(['GROUP_INVALID']);
    await sql('DELETE FROM pos_option_prices WHERE option_id = $1', [rows[0].id]);
    expect(await groups([{ externalId: 'G-boy', kind: 'OPTION' }])).toMatchObject({ updated: 1, failed: 0 });
    expect(await sql('SELECT multiplier_milli FROM pos_options WHERE id = $1', [rows[1].id])).toEqual([{ multiplier_milli: null }]);
  });

  it('hatalı satırlı istek yinelenince aynı hatalar istenen dilde döner', async () => {
    const h = { 'idempotency-key': randomUUID() };
    const body = [row('h1', { category: 'a > b > c > d > e > f' }), { externalId: 'D-h2' }, row('h3', { optionGroups: ['yok {name}'] })];
    const first = await items(body, h);
    expect(first.failed).toBe(3);
    expect(await items(body, h)).toEqual({ ...first, replayed: true });
    const de = await items(body, { ...h, 'accept-language': 'de' });
    expect(de.errors[1].message).toBe('Ein neues Produkt braucht Name, Kategorie und Preis.');
    expect(de.errors[2].message).toContain('yok {name}');
  });

  it('ekrandan aynı anda kod değişse de istek 500 dönmez, kod tekil kalır', async () => {
    await items([row('es-1', { code: 'ES1' }), row('es-2', { code: 'ES2' })]);
    const id = (await sql("SELECT item_id FROM pos_external_codes WHERE account_id = $1 AND external_id = 'D-es-1'", [A.accountId]))[0].item_id;
    for (let i = 0; i < 8; i++) {
      const [p, q] = await Promise.all([api().patch('/pos/menu/items/' + id).send({ code: 'YARIS' + i }), post('items', { items: [{ externalId: 'D-es-2', code: 'yaris' + i }, { externalId: 'D-es-1', price: 11 + i }] })]);
      expect([200, 400, 409]).toContain(p.status);
      expect([200, 409]).toContain(q.status);
    }
  });

  it('ürün, fiyat, şube fiyatı, grup ve ekran aynı anda yazınca kilitlenme olmaz; fiyat geçmişi zinciri tutar', async () => {
    const codes = Array.from({ length: 30 }, (_, i) => `f-${i}`);
    await items(codes.map((c) => row(c)));
    await groups([{ externalId: 'G-f', name: 'Fırtına', options: [{ externalId: 'a', name: 'A' }] }]);
    const ids = await sql<{ id: string }>("SELECT item_id AS id FROM pos_external_codes WHERE account_id = $1 AND external_id LIKE 'D-f-%'", [A.accountId]);
    const branchPrices = (price: number, list: string[]) =>
      request(app.getHttpServer()).post(`/v1/catalog/prices?branchId=${A.branchId}`).set('Authorization', `Bearer ${key}`).send({ prices: list.map((c) => ({ externalId: `D-${c}`, price })) });
    for (let i = 0; i < 5; i++) {
      const back = [...codes].reverse();
      const res = await Promise.all([
        post('items', { items: codes.map((c) => ({ externalId: `D-${c}`, price: 20 + i, name: `Fırtına ${c} ${i}`, optionGroups: i % 2 ? [] : ['G-f'] })) }),
        post('prices', { prices: back.map((c) => ({ externalId: `D-${c}`, price: 40 + i })) }),
        branchPrices(60 + i, back),
        branchPrices(80 + i, codes),
        post('option-groups', { groups: [{ externalId: 'G-f', options: [{ externalId: 'a', name: `A${i}`, price: i }] }] }),
        api().put(`/pos/menu/items/${ids[i].id}/branches/${A.branchId}`).send({ price: 9900 + i }),
      ]);
      expect(res.slice(0, 5).map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
      expect(res[5].status).toBe(200);
    }
    // Her değişikliğin eski fiyatı, öncekinin yeni fiyatıdır: hiçbir yazım ötekini görmeden ezmedi.
    for (const { id } of ids) {
      const h = await sql<{ old_price: number; new_price: number }>('SELECT old_price, new_price FROM sale_price_changes WHERE account_id = $1 AND external_id LIKE $2', [A.accountId, `pos:${id}:%`]);
      const net = h.reduce((n, x) => n + x.new_price - x.old_price, 0);
      const [now] = await sql<{ p: number }>('SELECT COALESCE(b.price, i.price) AS p FROM pos_menu_items i LEFT JOIN pos_menu_item_prices b ON b.item_id = i.id AND b.branch_id = $2 WHERE i.id = $1', [id, A.branchId]);
      expect(net).toBe(now.p - 1000);
    }
  });

  it('beş bin ayrı kategoriyle gelen istek sunucuyu uzun süre meşgul etmez', async () => {
    let last = Date.now();
    let gap = 0;
    const timer = setInterval(() => { gap = Math.max(gap, Date.now() - last); last = Date.now(); }, 20);
    const res = await items(Array.from({ length: 5000 }, (_, i) => row(`kat-${i}`, { category: `K${i} > A${i} > B${i}`, code: `KK${i}` })));
    clearInterval(timer);
    expect(res).toMatchObject({ created: 5000, failed: 0 });
    expect(gap).toBeLessThan(5_000);
  });

  it('beş bin ürüne sekizer grup bağlanır ve topluca çözülür', async () => {
    const codes = Array.from({ length: 8 }, (_, i) => `G8-${i}`);
    expect(await groups(codes.map((c) => ({ externalId: c, name: c, options: [{ externalId: 'a', name: 'A' }] })))).toMatchObject({ created: 8 });
    const ids = Array.from({ length: 5000 }, (_, i) => `D-kat-${i}`);
    expect(await items(ids.map((externalId) => ({ externalId, optionGroups: codes })))).toMatchObject({ updated: 5000, failed: 0 });
    expect(await items(ids.map((externalId) => ({ externalId, optionGroups: codes })))).toMatchObject({ unchanged: 5000 });
    expect(await items(ids.map((externalId) => ({ externalId, optionGroups: [] })))).toMatchObject({ updated: 5000, failed: 0 });
    expect(await sql("SELECT count(*)::int AS n FROM pos_menu_item_option_groups l JOIN pos_external_codes c ON c.item_id = l.item_id WHERE c.account_id = $1 AND c.external_id LIKE 'D-kat-%'", [A.accountId])).toEqual([{ n: 0 }]);
  });
});
