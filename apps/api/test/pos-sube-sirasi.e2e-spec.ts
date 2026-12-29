/** Şubeye özel ürün sırası (docs/sozlesme/sube-urun-sirasi.md): kasa, tükendi listesi, QR ve basılı menü; geri dönüş, kopyalama, yetki. */
import request from 'supertest';

import { defaults } from '../src/pos/delivery/settings';
import { PrismaService } from '../src/db/prisma.service';
import { printedMenu } from '../src/pos/qr/menu-admin';
import { menuToken } from '../src/pos/qr/menu';
import { signup } from './helpers';
import { Pos5, pos5Setup } from './pos5-kit';

jest.setTimeout(180_000);

const URL = '/pos-admin/branch-item-order';

describe('Şubeye özel ürün sırası', () => {
  let k: Pos5;
  let hot: string, food: string, second: string;
  const id: Record<string, string> = {};
  const api = () => k.kit.api(k.A);
  const nameOf = (x: string) => Object.keys(id).find((n) => id[n] === x);
  const names = (rows: { id: string }[]) => rows.map((r) => nameOf(r.id)).filter(Boolean).join(' ');
  const till = async (branchId = k.A.branchId) => names((await api().get('/pos/menu/preview').query({ branchId }).expect(200)).body.items);
  const board = async (branchId = k.A.branchId) => names((await api().get('/pos/branch-stock-outs/board').query({ branchId }).expect(200)).body.items);
  const set = (categoryId: string | null, list: string[], status = 200, branchId = k.A.branchId) =>
    api().put(URL).send({ branchId, categoryId, itemIds: list.map((n) => id[n] ?? n) }).expect(status);

  beforeAll(async () => {
    k = await pos5Setup('Sıralı Kafe');
    const category = async (name: string) => (await api().post('/pos/menu/categories').send({ businessId: k.A.businessId, name }).expect(201)).body.id;
    hot = await category('Sıcaklar');
    food = await category('Yemekler');
    const item = async (name: string, menuCategoryId: string | null) => {
      id[name] = (await api().post('/pos/menu/items').send({ businessId: k.A.businessId, name, price: 1_000, taxRateBp: 1000, menuCategoryId }).expect(201)).body.id;
    };
    for (const [n, c] of [['a', hot], ['p', food], ['b', hot], ['r', food], ['c', hot]] as const) await item(n, c);
    await api().put('/pos/menu/items/order').send({ businessId: k.A.businessId, ids: ['a', 'p', 'b', 'r', 'c'].map((n) => id[n]) }).expect(200);
    second = (await api().post('/branches').send({ businessId: k.A.businessId, name: 'İkinci şube' }).expect(201)).body.id;
  });
  afterAll(async () => { await k?.close(); });

  it('sıra yalnız o şubede ve o kategoride değişir', async () => {
    expect((await api().get(URL).query({ branchId: k.A.branchId }).expect(200)).body).toEqual({ categories: [] });
    expect(await till()).toBe('a p b r c');
    const before = (await k.W().get('/pos/menu/terminal').expect(200)).body.version;

    expect((await set(hot, ['c', 'a', 'b'])).body.categories).toEqual([{ categoryId: hot, itemIds: ['c', 'a', 'b'].map((n) => id[n]) }]);
    expect(await till()).toBe('c p a r b');
    expect(await board()).toBe('c p a r b');
    const pack = (await k.W().get('/pos/menu/terminal').expect(200)).body;
    expect(names(pack.items)).toBe('c p a r b');
    expect(pack.version).not.toBe(before);
    expect(await till(second)).toBe('a p b r c');
    const menu = (await api().get('/pos/menu').query({ businessId: k.A.businessId }).expect(200)).body;
    expect(menu.branchItemOrder).toBe(true);
    expect(names(menu.items)).toBe('a p b r c');
  });

  it('QR ve basılı menü şubenin sırasını izler', async () => {
    await api().put('/modules/SALES').send({ enabled: true }).expect(200);
    await api().post(`/pos/delivery/${k.A.branchId}/menu`).send({ ...defaults.qr, published: true }).expect(201);
    const token = menuToken({ accountId: k.A.accountId, branchId: k.A.branchId, tableId: null });
    const guest = (await request(k.app.getHttpServer()).get('/pos/qr').set('x-menu-token', token).expect(200)).body;
    expect(names(guest.items)).toBe('c p a r b');
    const s = { accountId: k.A.accountId, businessId: k.A.businessId, branchId: k.A.branchId, timezone: 'Europe/Istanbul' };
    const printed = await k.app.get(PrismaService).run({ accountId: k.A.accountId }, (tx) => printedMenu(tx, s, { lang: 'tr', description: false, allergens: false, calories: false, qr: false }));
    expect(printed.groups.find((g) => g.name === 'Sıcaklar')!.items.map((i) => i.name)).toEqual(['c', 'a', 'b']);
  });

  it('yeni ürün sona gelir; başka kategorinin ürünü, tekrar ve eksik alan reddedilir', async () => {
    id.d = (await api().post('/pos/menu/items').send({ businessId: k.A.businessId, name: 'd', price: 1_000, taxRateBp: 1000, menuCategoryId: hot }).expect(201)).body.id;
    expect((await till()).replace(/[pr] /g, '')).toBe('c a b d');
    expect((await set(hot, ['c', 'p'], 400)).body.code).toBe('POS_ITEM_ORDER_INVALID');
    await set(hot, ['c', 'c'], 400);
    await api().put(URL).send({ branchId: k.A.branchId, itemIds: [id.c] }).expect(400);
    expect((await set('00000000-0000-4000-8000-000000000000', [], 404)).body.code).toBe('POS_CATEGORY_NOT_FOUND');
  });

  it('kategorisiz ürünlerin tek sırası olur; aynı anda iki kayıt birbirini bozmaz', async () => {
    Object.assign(id, { cay: k.items.cay, kebap: k.items.kebap });
    await Promise.all([set(null, ['kebap', 'cay']), set(null, ['kebap', 'cay'])]);
    expect((await k.db.query('SELECT count(*)::int AS n FROM pos_branch_item_orders WHERE branch_id = $1', [k.A.branchId])).rows[0].n).toBe(2);
    expect((await till()).indexOf('kebap')).toBeLessThan((await till()).indexOf('cay'));
    expect((await till(second)).indexOf('cay')).toBeLessThan((await till(second)).indexOf('kebap'));
  });

  it('şube kopyalanınca sıra da taşınır; boş liste işletmenin sırasına döndürür', async () => {
    const copy = (await api().post(`/branches/${k.A.branchId}/copy`).send({ name: 'Kopya şube' }).expect(201)).body;
    expect(copy.copied.itemOrders).toBe(2);
    expect(await till(copy.branch.id)).toBe(await till());

    expect((await set(hot, [])).body.categories.map((c: any) => c.categoryId)).toEqual([null]);
    await set(null, []);
    expect(await till()).toBe(await till(second));
    expect(await till(copy.branch.id)).not.toBe(await till());
    const actions = (await k.db.query(`SELECT action FROM audit_logs WHERE account_id = $1 AND action LIKE 'pos.branch_item_order_%' ORDER BY created_at`, [k.A.accountId])).rows.map((r) => r.action.slice(22));
    expect(actions).toEqual(['set', 'set', 'set', 'cleared', 'cleared']);
  });

  it('favori şubede ayrı seçilir; öteki şube ve katalog değişmez, merkezle aynı seçim ayrı kayıt tutmaz', async () => {
    const FAV = '/pos-admin/branch-favorites';
    const stars = async (branchId = k.A.branchId) => (await api().get('/pos/menu/preview').query({ branchId }).expect(200)).body.items.filter((i: any) => i.favorite).map((i: any) => nameOf(i.id)).join(' ');
    const star = async (item: string, favorite: boolean, branchId = k.A.branchId) => (await api().put(FAV).send({ branchId, itemId: id[item], favorite }).expect(200)).body.favorites;
    await api().patch(`/pos/menu/items/${id.a}`).send({ favorite: true }).expect(200);
    expect([await stars(), await stars(second)]).toEqual(['a', 'a']);
    const before = (await k.W().get('/pos/menu/terminal').expect(200)).body.version;

    expect(await star('a', false)).toEqual([{ itemId: id.a, favorite: false }]);
    expect(await star('b', true)).toEqual(expect.arrayContaining([{ itemId: id.a, favorite: false }, { itemId: id.b, favorite: true }]));
    expect([await stars(), await stars(second)]).toEqual(['b', 'a']);
    const pack = (await k.W().get('/pos/menu/terminal').expect(200)).body;
    expect(pack.items.filter((i: any) => i.favorite).map((i: any) => nameOf(i.id))).toEqual(['b']);
    expect(pack.version).not.toBe(before);
    const menu = (await api().get('/pos/menu').query({ businessId: k.A.businessId }).expect(200)).body;
    expect(menu.branchFavorites).toBe(true);
    expect(menu.items.filter((i: any) => i.favorite).map((i: any) => i.id)).toEqual([id.a]);

    // Şube fiyatı silinince favori seçimi durur.
    await api().put('/pos/menu/branch-matrix').send({ businessId: k.A.businessId, cells: [{ itemId: id.b, branchId: k.A.branchId, price: 900, was: null }] }).expect(200);
    await api().put('/pos/menu/branch-matrix').send({ businessId: k.A.businessId, cells: [{ itemId: id.b, branchId: k.A.branchId, price: null, was: 900 }] }).expect(200);
    expect(await stars()).toBe('b');

    const copy = (await api().post(`/branches/${k.A.branchId}/copy`).send({ name: 'Favorili kopya' }).expect(201)).body;
    expect(copy.copied.favorites).toBe(2);
    expect(await stars(copy.branch.id)).toBe('b');

    // Aynı anda basılan iki istek tek kayıttır; merkezle aynı seçim kaydı kaldırır, sonra merkezi izler.
    await Promise.all([star('b', true), star('b', true)]);
    expect(await star('b', false)).toEqual([{ itemId: id.a, favorite: false }]);
    expect(await star('a', true)).toEqual([]);
    await api().patch(`/pos/menu/items/${id.a}`).send({ favorite: false }).expect(200);
    expect(await stars()).toBe('');
    expect((await api().get(FAV).query({ branchId: k.A.branchId }).expect(200)).body).toEqual({ favorites: [] });
    await api().put(FAV).send({ branchId: k.A.branchId, itemId: '00000000-0000-4000-8000-000000000000', favorite: true }).expect(404);
    await api().put(FAV).send({ branchId: k.A.branchId, itemId: id.a }).expect(400);
  });

  it('yabancı hesap okuyamaz, yazamaz', async () => {
    const B = await signup(k.app, 'Yabancı Kafe');
    const other = k.kit.api(B, B);
    await other.put('/modules/POS').send({ enabled: true }).expect(200);
    await other.get(URL).query({ branchId: k.A.branchId }).expect(404);
    await other.put(URL).send({ branchId: k.A.branchId, categoryId: hot, itemIds: [] }).expect(404);
    await other.get('/pos-admin/branch-favorites').query({ branchId: k.A.branchId }).expect(404);
    await other.put('/pos-admin/branch-favorites').send({ branchId: k.A.branchId, itemId: id.a, favorite: true }).expect(404);
  });
});
