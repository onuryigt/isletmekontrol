/**
 * Toplu katalog işleri: 5.000 ürün tek istekte taşınır, arşivlenir ve geri
 * alınır.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(240_000);

describe('Toplu katalog işleri', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let second: string;
  /** Yalnız ikinci şubenin satış kataloğunu yönetir. */
  let manager: Person;
  let cashier: Person;
  let foreign: string;
  const tills = new Map<string, { device: string; session: string }>();
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login } = kit;
  const biz = () => ({ businessId: A.businessId });
  const post = (url: string, body: object, status = 200) => api(A).post(url).send({ ...biz(), ...body }).expect(status).then((r) => r.body);
  const item = async (body: Record<string, unknown>): Promise<string> => (await post('/pos/menu/items', { price: 1_000, taxRateBp: 1000, ...body }, 201)).id;
  const category = async (name: string, parentId?: string): Promise<string> => (await post('/pos/menu/categories', { name, parentId }, 201)).id;
  const menu = async () => new Map<string, any>((await api(A).get('/pos/menu').query(biz()).expect(200)).body.items.map((i: any) => [i.id, i]));
  const till = async (branchId: string) => {
    const { device, session } = tills.get(branchId)!;
    return (await terminal(device, session).get('/pos/menu/terminal').expect(200)).body;
  };
  const onTill = async (branchId: string) => new Map<string, any>((await till(branchId)).items.map((i: any) => [i.id, i]));
  const setBranch = (id: string, branchId: string, body: object) => api(A).put(`/pos/menu/items/${id}/branches/${branchId}`).send(body).expect(200);
  const audits = async (action: string, ids: string[]) => (await db.query('SELECT entity_id, meta FROM audit_logs WHERE account_id = $1 AND action = $2 AND entity_id = ANY($3::text[])', [A.accountId, action, ids])).rows;
  void [setBranch, onTill];

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Toplu Market');
    B = await signup(app, 'Yabancı Market');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    await api(B, B).put('/modules/POS').send({ enabled: true }).expect(200);
    second = (await post('/branches', { name: 'İkinci' }, 201)).id;
    manager = await invite('Şube Müdürü', [{ branchId: second }], 'İkinci Müdür');
    cashier = await invite('Personel', [{ branchId: A.branchId }, { branchId: second }], 'Toplu Kasiyer');
    await api(A).put(`/pos/staff/${cashier.membershipId}/pin`).send({ pin: '2580' }).expect(200);
    for (const [branchId, name] of [[A.branchId, 'Kasa 1'], [second, 'Kasa 2']]) {
      const device = (await pairedTerminal(A, branchId, name)).deviceToken;
      tills.set(branchId, { device, session: await login(device, cashier.membershipId, '2580') });
    }
    foreign = (await api(B, B).post('/pos/menu/items').send({ businessId: B.businessId, name: 'Yabancı ürün', price: 100 }).expect(201)).body.id;
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  describe('5.000 ürün tek istekte', () => {
    const N = 5_000;
    let from: string;
    let to: string;
    let ids: string[];
    const count = async (where: string) => (await db.query(`SELECT count(*)::int AS n FROM pos_menu_items WHERE business_id = $1 AND code LIKE 'B-%' AND ${where}`, [A.businessId])).rows[0].n;

    beforeAll(async () => {
      from = await category('Depo rafı');
      to = await category('Yeni raf');
      await db.query(
        `INSERT INTO pos_menu_items (id, account_id, business_id, menu_category_id, name, code, product_key, price, sort_order, updated_at)
         SELECT gen_random_uuid(), $1, $2, $3, 'Raf ürünü ' || n, 'B-' || n, 'toplu:' || n, 1000, n, now() FROM generate_series(1, $4::int) n`,
        [A.accountId, A.businessId, from, N],
      );
      ids = (await db.query("SELECT id FROM pos_menu_items WHERE business_id = $1 AND code LIKE 'B-%' ORDER BY sort_order", [A.businessId])).rows.map((r) => r.id);
    });

    it('taşınır; sıra korunur ve her ürüne kayıt düşer', async () => {
      expect(await post('/pos/menu/items/bulk-move', { ids, menuCategoryId: to })).toEqual({ moved: N, category: 'Yeni raf' });
      const rows = (await db.query('SELECT id FROM pos_menu_items WHERE menu_category_id = $1 ORDER BY sort_order', [to])).rows.map((r) => r.id);
      expect(rows).toEqual(ids);
      expect(await audits('pos.item_updated', ids)).toHaveLength(N);
    });

    it('fiyatı değişir', async () => {
      const res = (await api(A).put('/pos/menu/items/bulk').send({ ...biz(), items: ids.map((id) => ({ id, price: 1_500 })) }).expect(200)).body;
      expect(res).toMatchObject({ updated: N, unchanged: 0 });
      expect(await count('price = 1500')).toBe(N);
    });

    it('arşivlenir ve geri alınır; kodu o arada başka ürüne geçen atlanır', async () => {
      expect((await post('/pos/menu/items/bulk-archive', { ids })).archived).toBe(N);
      expect(await count('archived_at IS NOT NULL')).toBe(N);
      await item({ name: 'Kodu alan', code: 'b-7', productKey: 'n:kodu alan' });
      const back = await post('/pos/menu/items/bulk-unarchive', { ids });
      expect(back.restored).toBe(N - 1);
      expect(back.skipped).toEqual([{ id: ids[6], name: 'Raf ürünü 7', reason: 'B-7 kısa kodu "Kodu alan" ürününde kullanılıyor.' }]);
      expect(await count('archived_at IS NULL')).toBe(N - 1);
    });

    it('aynı kodu taşıyan iki arşivli üründen yalnız ilki geri alınır', async () => {
      const x = await item({ name: 'İkiz bir', barcode: '8691111111111' });
      await post('/pos/menu/items/bulk-archive', { ids: [x] });
      const y = await item({ name: 'İkiz iki', barcode: '8691111111111' });
      await post('/pos/menu/items/bulk-archive', { ids: [y] });
      const back = await post('/pos/menu/items/bulk-unarchive', { ids: [x, y] });
      expect(back).toMatchObject({ restored: 1, skipped: [{ reason: expect.stringContaining('8691111111111 barkodu "İkiz') }] });
    });

    it('listede başka hesabın ürünü varsa hiçbiri değişmez', async () => {
      const before = await count('menu_category_id = \'' + to + '\'');
      await post('/pos/menu/items/bulk-move', { ids: [...ids.slice(0, 100), foreign], menuCategoryId: from }, 404);
      expect(await count('menu_category_id = \'' + to + '\'')).toBe(before);
      await api(cashier).post('/pos/menu/items/bulk-move').send({ ...biz(), ids: ids.slice(0, 1), menuCategoryId: from }).expect(403);
      await api(manager).post('/pos/menu/items/bulk-move').send({ ...biz(), ids: ids.slice(0, 1), menuCategoryId: from }).expect(403);
    });
  });
});
