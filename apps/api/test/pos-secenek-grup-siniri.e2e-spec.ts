/**
 * Bir üründe en çok 30 seçim grubu: ürün formu, toplu düzenleme, tek grup
 * düzenlemesi ve stoktan seçenek ekleme aynı kuralı uygular. Sınırı önceden
 * aşmış üründen grup çıkarılabilir.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { posKit } from './pos-helpers';

jest.setTimeout(240_000);

describe('Ürün başına seçim grubu sınırı', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let full: string;
  let near: string;
  let free: string;
  let gids: string[];
  const { api } = posKit(() => app, () => A);
  const post = (url: string, body: object, status = 200) => api(A).post(url).send({ businessId: A.businessId, ...body }).expect(status).then((r) => r.body);
  const item = async (name: string): Promise<string> => (await post('/pos/menu/items', { name, price: 1_000, taxRateBp: 1000 }, 201)).id;
  const links = async (id: string): Promise<string[]> => (await db.query('SELECT group_id FROM pos_menu_item_option_groups WHERE item_id = $1 ORDER BY sort_order', [id])).rows.map((r) => r.group_id);
  const limit = (name: string) => ({ code: 'POS_GROUP_LIMIT', message: `${name}: bir üründe en çok 30 seçim grubu olabilir.` });

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Sınırlı Kafe');
    for (const m of ['POS', 'STOCK']) await api(A).put(`/modules/${m}`).send({ enabled: true }).expect(200);
    gids = [];
    for (let i = 0; i < 32; i++) gids.push((await post('/pos/option-groups', { name: `Grup ${i}`, options: [{ name: 'Var' }] }, 201)).id);
    full = await item('Dolu');
    near = await item('Neredeyse');
    free = await item('Boş');
    await api(A).put(`/pos/menu/items/${full}/option-groups`).send({ groupIds: gids.slice(0, 30) }).expect(200);
    await api(A).put(`/pos/menu/items/${near}/option-groups`).send({ groupIds: gids.slice(0, 29) }).expect(200);
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('ürün formu 31. grubu reddeder', async () => {
    await api(A).put(`/pos/menu/items/${free}/option-groups`).send({ groupIds: gids.slice(0, 31) }).expect(400);
    expect(await links(free)).toEqual([]);
  });

  it('toplu düzenleme: ön izleme ve kayıt reddeder, hiçbir ürün değişmez; yer açan istek geçer', async () => {
    const body = { ids: [free, full], set: { addGroupIds: [gids[30]] } };
    expect(await post('/pos/menu/items/bulk-edit/preview', body, 400)).toMatchObject(limit('Dolu'));
    expect(await post('/pos/menu/items/bulk-edit', { ...body, expected: 2 }, 400)).toMatchObject(limit('Dolu'));
    expect(await links(free)).toEqual([]);
    // Aynı istekte biri çıkıp biri giriyor: sayı değişmez.
    await post('/pos/menu/items/bulk-edit', { ids: [full], expected: 1, set: { addGroupIds: [gids[30]], removeGroupIds: [gids[0]] } });
    expect(await links(full)).toEqual([...gids.slice(1, 30), gids[30]]);
    // Zaten bağlı grup yeni sayılmaz.
    await post('/pos/menu/items/bulk-edit', { ids: [full, near], expected: 1, set: { addGroupIds: [gids[1], gids[29]] } });
    expect(await links(near)).toHaveLength(30);
    await post('/pos/menu/items/bulk-edit', { ids: [near], expected: 1, set: { removeGroupIds: [gids[29]] } });
  });

  it('tek grup düzenlemesi dolu ürüne bağlanmaz, bağlı olanlar kalır', async () => {
    const r = await api(A).patch(`/pos/option-groups/${gids[31]}`).send({ itemIds: [free, full] }).expect(400);
    expect(r.body).toMatchObject(limit('Dolu'));
    expect(await links(free)).toEqual([]);
    // Grubun kendi alanları dolu üründe de değişir.
    await api(A).patch(`/pos/option-groups/${gids[30]}`).send({ name: 'Grup otuz', itemIds: [full] }).expect(200);
  });

  it('aynı anda gelen iki ekleme sınırı aşamaz', async () => {
    const res = await Promise.all([gids[30], gids[31]].map((g) => api(A).patch(`/pos/option-groups/${g}`).send({ itemIds: g === gids[30] ? [full, near] : [near] })));
    expect(res.map((r) => r.status).sort()).toEqual([200, 400]);
    expect(await links(near)).toHaveLength(30);
  });

  it('stoktan seçenek ekleme dolu ürüne yeni grup bağlamaz; var olan gruba ekler', async () => {
    const unitId = (await api(A).get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'g').id;
    const categoryId = (await post('/stock/categories', { name: 'Mutfak' }, 201)).id;
    const stockProductId = (await post('/stock/products', { name: 'Kaşar', categoryId, unitId, type: 'RAW' }, 201)).id;
    const body = { stockProductId, quantity: 20, unitId, priceDelta: 500, optionName: 'Ekstra kaşar' };
    expect(await post('/pos/option-groups/from-stock', { ...body, groupName: 'Yeni ekstralar', itemIds: [free, full] }, 400)).toMatchObject(limit('Dolu'));
    expect(await links(free)).toEqual([]);
    expect((await db.query(`SELECT 1 FROM pos_option_groups WHERE business_id = $1 AND name = 'Yeni ekstralar'`, [A.businessId])).rowCount).toBe(0);
    await post('/pos/option-groups/from-stock', { ...body, groupId: gids[1], itemIds: [full] });
  });

  it('sınırı önceden aşmış üründen grup çıkarılır, eklenemez', async () => {
    const over = await item('Taşmış');
    await db.query(`INSERT INTO pos_menu_item_option_groups (id, account_id, item_id, group_id, sort_order) SELECT gen_random_uuid(), $1, $2, g, n FROM unnest($3::uuid[]) WITH ORDINALITY AS x(g, n)`, [A.accountId, over, gids]);
    await post('/pos/menu/items/bulk-edit', { ids: [over], expected: 1, set: { removeGroupIds: [gids[0]] } });
    expect(await links(over)).toHaveLength(31);
    expect(await post('/pos/menu/items/bulk-edit/preview', { ids: [over], set: { addGroupIds: [gids[0]] } }, 400)).toMatchObject(limit('Taşmış'));
    await api(A).patch(`/pos/option-groups/${gids[2]}`).send({ itemIds: [over, full, near] }).expect(200);
  });
});
