/**
 * Toplu katalog işleri: 5.000 ürün tek istekte taşınır, arşivlenir ve geri
 * alınır; seçili ürünlerin alanları ön izlemedeki sayıyla değişir; şubede bir
 * kategori topluca kapatılır; şube farkları merkeze döner ve geri alınır.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import type { MailMessage, MailSender } from '../src/mail/mail';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(240_000);

/** Dışarı gönderen sürücü gibi davranır; iletiler bellekte kalır. */
class RealMail implements MailSender {
  readonly driver = 'smtp';
  readonly sent: MailMessage[] = [];
  async send(m: MailMessage) {
    this.sent.push(m);
  }
}

describe('Toplu katalog işleri', () => {
  const mail = new RealMail();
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

  beforeAll(async () => {
    app = await createTestApp({ mail });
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

  it('yetenek bayrakları', async () => {
    expect((await api(A).get('/pos/menu').query(biz()).expect(200)).body.bulkMax).toBe(5_000);
    expect((await api(A).get('/pos/option-groups').query(biz()).expect(200)).body.bulkMax).toBe(200);
  });

  describe('kapsamı kilitli toplu düzenleme', () => {
    let cat: string;
    let sub: string;
    let ids: string[];
    let group: string;
    let station: string;
    const preview = (body: object, status = 200) => post('/pos/menu/items/bulk-edit/preview', body, status);
    const edit = (body: object, status = 200) => post('/pos/menu/items/bulk-edit', body, status);

    beforeAll(async () => {
      cat = await category('Kahveler');
      sub = await category('Soğuk kahveler', cat);
      ids = [];
      for (const [name, menuCategoryId] of [['Filtre', cat], ['Latte', cat], ['Soğuk latte', sub]]) ids.push(await item({ name, menuCategoryId }));
      group = (await post('/pos/option-groups', { name: 'Süt seçimi', minSelect: 0, options: [{ name: 'Yulaf', priceDelta: 500 }] }, 201)).id;
      station = (await post('/pos/stations', { name: 'Bar' }, 201)).id;
    });

    it('istasyon, görünürlük, açıklama ve seçim grubu tek işlemde değişir; sayılar ön izlemeyle aynıdır', async () => {
      await api(A).patch(`/pos/menu/items/${ids[0]}`).send({ description: 'Yeni metin' }).expect(200);
      const body = { ids, set: { stationIds: [station], active: false, description: ' Yeni metin ', addGroupIds: [group] } };
      const seen = await preview(body);
      expect(seen).toEqual({ scope: 'BUSINESS', branchId: null, selected: 3, changed: 3, unchanged: 0, fields: { stationIds: 3, active: 3, description: 2, addGroupIds: 3 } });
      expect((await menu()).get(ids[1])).toMatchObject({ active: true });
      expect(await edit({ ...body, expected: seen.changed })).toEqual(seen);
      const after = await menu();
      for (const id of ids) expect(after.get(id)).toMatchObject({ active: false, description: 'Yeni metin' });
      expect((await db.query('SELECT count(*)::int AS n FROM pos_station_routes WHERE station_id = $1 AND menu_item_id = ANY($2::uuid[])', [station, ids])).rows[0].n).toBe(3);
      expect((await db.query('SELECT count(*)::int AS n FROM pos_menu_item_option_groups WHERE group_id = $1 AND item_id = ANY($2::uuid[])', [group, ids])).rows[0].n).toBe(3);
      expect((await audits('pos.item_updated', ids)).filter((a) => a.meta.bulk === 'edit')).toHaveLength(3);
      // Aynı istek yeniden gelirse hiçbir şey değişmez.
      expect(await edit(body)).toMatchObject({ changed: 0, unchanged: 3 });
    });

    it('tek yetkisiz ya da yabancı ürün, eski ön izleme ve bozuk alan hiçbir ürünü değiştirmez', async () => {
      const set = { active: true };
      await edit({ ids: [...ids, foreign], set }, 404);
      expect((await edit({ ids, set, expected: 2 }, 409))).toMatchObject({ code: 'POS_BULK_STALE', expected: 2, changed: 3 });
      expect((await edit({ ids, set: { ...set, addGroupIds: [randomUUID()] } }, 400)).code).toBe('POS_OPTIONS_INVALID');
      expect((await edit({ ids, set: { ...set, stationIds: [randomUUID()] } }, 400)).code).toBe('POS_STATION_NOT_FOUND');
      expect((await edit({ ids, set: {} }, 400)).code).toBe('POS_BULK_EMPTY');
      expect((await edit({ set }, 400)).code).toBe('POS_BULK_SELECTION');
      expect((await edit({ ids, categoryId: cat, set }, 400)).code).toBe('POS_BULK_SELECTION');
      await edit({ ids, set: { active: null } }, 400);
      await api(cashier).post('/pos/menu/items/bulk-edit').send({ ...biz(), ids, set }).expect(403);
      await api(manager).post('/pos/menu/items/bulk-edit').send({ ...biz(), ids, set }).expect(403);
      await api(B, B).post('/pos/menu/items/bulk-edit').send({ ...biz(), ids, set }).expect((r) => expect([403, 404]).toContain(r.status));
      const after = await menu();
      for (const id of ids) expect(after.get(id).active).toBe(false);
      await edit({ ids, set }, 200);
    });

    it('koşulu başka gruba bağlı grup çıkarılmaz; menü ürününe grup eklenmez', async () => {
      const option = (await db.query('SELECT id FROM pos_options WHERE group_id = $1', [group])).rows[0].id;
      const other = (await post('/pos/option-groups', { name: 'Köpük', minSelect: 0, options: [{ name: 'Bol', priceDelta: 0 }] }, 201)).id;
      await api(A).put(`/pos/menu/items/${ids[1]}/option-groups`).send({ groupIds: [group, other], conditions: [{ groupId: other, showWhenOptionIds: [option] }] }).expect(200);
      const res = await edit({ ids, set: { removeGroupIds: [group] } }, 400);
      expect(res).toMatchObject({ code: 'POS_GROUP_CONDITION', message: expect.stringContaining('Latte') });
      expect(await edit({ ids, set: { removeGroupIds: [group, other] } })).toMatchObject({ changed: 3 });
      const set = await item({ name: 'Kahvaltı menüsü', kind: 'SET' });
      expect(await edit({ ids: [set, ids[0]], set: { addGroupIds: [group] } }, 400)).toMatchObject({ code: 'POS_OPTIONS_INVALID', message: expect.stringContaining('Kahvaltı menüsü') });
    });

    it('bir kategori tek şubede topluca kapanır; diğer şube ve şube fiyatı aynı kalır, kasa menüsü yenilenir', async () => {
      await setBranch(ids[0], second, { price: 1_250 });
      const before = await till(second);
      const body = { categoryId: cat, branchId: second, set: { available: false } };
      const seen = await preview(body);
      expect(seen).toEqual({ scope: 'BRANCH', branchId: second, selected: 3, changed: 3, unchanged: 0, fields: { available: 3 } });
      // Yalnız o şubenin yöneticisi de kapatabilir; başka şubeyi kapatamaz.
      await api(manager).post('/pos/menu/items/bulk-edit').send({ ...biz(), ...body, branchId: A.branchId }).expect(403);
      await api(manager).post('/pos/menu/items/bulk-edit').send({ ...biz(), ...body, expected: 3 }).expect(200);
      const after = await till(second);
      expect(after.version ?? after.etag).not.toBe(before.version ?? before.etag);
      const here = await onTill(second);
      const there = await onTill(A.branchId);
      for (const id of ids) {
        expect(here.get(id)?.available ?? false).toBe(false);
        expect(there.has(id)).toBe(true);
      }
      await edit({ ...body, set: { available: true } });
      expect((await onTill(second)).get(ids[0]).price).toBe(1_250);
      expect((await edit({ ...body, set: { active: false } }, 400)).code).toBe('POS_BULK_SCOPE');
      expect((await edit({ ids, set: { available: false } }, 400)).code).toBe('POS_BULK_SCOPE');
    });

    it('5.000 ürünle ön izleme ve kayıt', async () => {
      const all = (await db.query("SELECT id FROM pos_menu_items WHERE business_id = $1 AND code LIKE 'B-%'", [A.businessId])).rows.map((r) => r.id);
      expect(all).toHaveLength(5_000);
      const body = { ids: all, set: { favorite: true, stationIds: [station], addGroupIds: [group] } };
      const seen = await preview(body);
      expect(seen.changed).toBe(5_000);
      expect(await edit({ ...body, expected: 5_000 })).toEqual(seen);
      const branch = { ids: all, branchId: second, set: { available: false }, expected: 5_000 };
      expect(await edit(branch)).toMatchObject({ changed: 5_000 });
    });
  });

  describe('şube farkları merkeze döner', () => {
    let ids: string[];
    const reset = (body: object, status = 200) => post('/pos/menu/items/branch-reset', body, status);
    const undo = (id: string, status = 200) => api(A).post(`/pos/menu/branch-resets/${id}/undo`).expect(status).then((r) => r.body);
    const last = async (as: Person | undefined = undefined) => (await (as ? api(as) : api(A)).get('/pos/menu/branch-resets/last').query(biz()).expect(200)).body.batch;
    const rows = async () => (await db.query('SELECT item_id, branch_id, price, available FROM pos_menu_item_prices WHERE item_id = ANY($1::uuid[]) ORDER BY item_id, branch_id', [ids])).rows;
    const history = async (reason: string) => (await db.query("SELECT product_name, branch_id, old_price, new_price FROM sale_price_changes WHERE account_id = $1 AND reason = $2 ORDER BY product_name, branch_id", [A.accountId, reason])).rows;

    beforeAll(async () => {
      ids = [];
      for (const name of ['Fark bir', 'Fark iki', 'Fark üç']) ids.push(await item({ name }));
      await setBranch(ids[0], second, { price: 1_300, available: false });
      await setBranch(ids[0], A.branchId, { price: 1_100 });
      await setBranch(ids[1], second, { available: false });
    });

    it('yetki dışı şube ya da yabancı ürün varsa hiçbiri değişmez', async () => {
      const before = await rows();
      expect(before).toHaveLength(3);
      await api(manager).post('/pos/menu/items/branch-reset').send({ ...biz(), ids }).expect(403);
      await api(manager).post('/pos/menu/items/branch-reset').send({ ...biz(), ids, branchIds: [second, A.branchId] }).expect(403);
      await reset({ ids: [...ids, foreign] }, 404);
      await reset({ ids, branchIds: [second, B.branchId] }, 404);
      expect(await reset({ ids, expected: 1 }, 409)).toMatchObject({ code: 'POS_BULK_STALE', changed: 3 });
      expect(await rows()).toEqual(before);
    });

    it('ön izleme ile sonuç aynıdır; fiyat geçmişine yazılır ve geri alınır', async () => {
      const before = await rows();
      const seen = await post('/pos/menu/items/branch-reset/preview', { ids });
      expect(seen).toMatchObject({ selected: 3, items: 2, changed: 3, cells: 3, prices: 2, availability: 2, unchangedItems: 1, batchId: null });
      const oldLast = (await api(A).get('/pos/menu/price-batches/last').query(biz()).expect(200)).body.batch;
      const done = await reset({ ids, expected: seen.changed, reason: 'Merkez dönüşü' });
      expect({ ...done, batchId: null }).toEqual(seen);
      expect(await rows()).toEqual([]);
      expect((await onTill(second)).get(ids[0])).toMatchObject({ price: 1_000 });
      const changes = await history('Merkez dönüşü');
      expect(changes).toHaveLength(2);
      expect(changes).toEqual(expect.arrayContaining([expect.objectContaining({ branch_id: second, old_price: 1_300, new_price: 1_000 }), expect.objectContaining({ branch_id: A.branchId, old_price: 1_100, new_price: 1_000 })]));

      // Eski ekranın "son toplu fiyatı geri al" düğmesi bu kaydı görmez.
      expect((await api(A).get('/pos/menu/price-batches/last').query(biz()).expect(200)).body.batch).toEqual(oldLast);
      await api(A).post(`/pos/menu/price-batches/${done.batchId}/undo`).expect(404);
      expect(await last()).toMatchObject({ id: done.batchId, cells: 3, reason: 'Merkez dönüşü' });
      // Merkez şubesini de kapsayan dönüşü yalnız ikinci şubenin yöneticisi görmez ve geri alamaz.
      expect(await last(manager)).toBeNull();
      await api(manager).post(`/pos/menu/branch-resets/${done.batchId}/undo`).expect(403);
      await api(B, B).post(`/pos/menu/branch-resets/${done.batchId}/undo`).expect(404);

      expect(await undo(done.batchId)).toEqual({ prices: 2, availability: 2, taxes: 0, skipped: [] });
      expect(await rows()).toEqual(before);
      expect((await undo(done.batchId, 400)).code).toBe('POS_BATCH_UNDONE');
      expect((await history('Toplu değişiklik geri alındı')).filter((h) => h.product_name === 'Fark bir')).toHaveLength(2);
    });

    it('dönüşten sonra elle değişen şube atlanır; sonraki dönüş önce geri alınır', async () => {
      const first = await api(manager).post('/pos/menu/items/branch-reset').send({ ...biz(), ids, branchIds: [second], parts: ['PRICE'] }).expect(200).then((r) => r.body);
      expect(first).toMatchObject({ cells: 1, prices: 1, availability: 0 });
      expect((await rows()).find((r) => r.item_id === ids[0] && r.branch_id === second)).toMatchObject({ price: null, available: false });
      expect((await last(manager)).id).toBe(first.batchId);
      await setBranch(ids[0], second, { price: 1_777 });
      const next = await reset({ ids, branchIds: [second], parts: ['PRICE'] });
      expect((await undo(first.batchId, 400)).code).toBe('POS_BATCH_NOT_LATEST');
      await undo(next.batchId);
      expect(await undo(first.batchId)).toEqual({ prices: 0, availability: 0, taxes: 0, skipped: ['Fark bir'] });
      expect((await rows()).find((r) => r.item_id === ids[0] && r.branch_id === second)).toMatchObject({ price: 1_777, available: false });
    });

    it('5.000 ürünün şube farkı tek istekte döner ve geri alınır', async () => {
      const all = (await db.query("SELECT id FROM pos_menu_items WHERE business_id = $1 AND code LIKE 'B-%'", [A.businessId])).rows.map((r) => r.id);
      await db.query('UPDATE pos_menu_item_prices SET price = 1900 WHERE item_id = ANY($1::uuid[]) AND branch_id = $2', [all, second]);
      const count = async () => (await db.query('SELECT count(*)::int AS n FROM pos_menu_item_prices WHERE item_id = ANY($1::uuid[]) AND branch_id = $2 AND price = 1900 AND NOT available', [all, second])).rows[0].n;
      expect(await count()).toBe(5_000);
      const done = await reset({ ids: all, branchIds: [second] });
      expect(done).toMatchObject({ cells: 5_000, prices: 5_000, availability: 5_000 });
      expect(await count()).toBe(0);
      expect(await undo(done.batchId)).toEqual({ prices: 5_000, availability: 5_000, taxes: 0, skipped: [] });
      expect(await count()).toBe(5_000);
    });
  });

  describe('seçim grupları topluca', () => {
    const bulk = (body: object, status = 200) => post('/pos/option-groups/bulk', body, status);
    const groups = async (): Promise<any[]> => (await api(A).get('/pos/option-groups').query(biz()).expect(200)).body.groups;
    let g: string[];
    const mine = async () => (await groups()).filter((x) => g.includes(x.id));

    beforeAll(async () => {
      g = [];
      for (const [name, n] of [['Boya', 3], ['Ek malzeme', 3], ['Tek seçenekli', 1], ['Sona kalan', 3]] as const) {
        g.push((await post('/pos/option-groups', { name, minSelect: 0, maxSelect: null, options: Array.from({ length: n }, (_, i) => ({ name: `Seçenek ${i + 1}`, priceDelta: 0 })) }, 201)).id);
      }
    });

    it('sıra ve ortak alan birlikte değişir; seçilmeyenin yeri korunur', async () => {
      const before = (await groups()).map((x) => x.id);
      // İkinci ile üçüncü yer değiştirir; dördüncü seçili değil.
      const res = await bulk({ ids: [g[2], g[1]], reorder: true, set: { maxSelect: 1, prompt: 'Birini seçin' } });
      expect(res).toEqual({ selected: 2, changed: 2, unchanged: 0, moved: 2 });
      const rows = await groups();
      const swap = (id: string) => (id === g[1] ? g[2] : id === g[2] ? g[1] : id);
      expect(rows.map((x) => x.id)).toEqual(before.map(swap));
      for (const id of [g[1], g[2]]) expect(rows.find((x) => x.id === id)).toMatchObject({ maxSelect: 1, prompt: 'Birini seçin' });
      expect(rows.find((x) => x.id === g[0])).toMatchObject({ maxSelect: null, prompt: null });
      expect(await bulk({ ids: [g[2], g[1]], reorder: true, set: { maxSelect: 1 } })).toEqual({ selected: 2, changed: 0, unchanged: 2, moved: 0 });
    });

    it('bir grup kurala uymazsa hiçbiri değişmez ve yanıt o grubu söyler', async () => {
      const before = await mine();
      // Tek seçenekli grupta en az 2 seçim olmaz.
      expect(await bulk({ ids: [g[0], g[3], g[2]], reorder: true, set: { minSelect: 2, maxSelect: 3, paused: true } }, 400)).toMatchObject({ code: 'POS_OPTIONS_INVALID', groupId: g[2], groupName: 'Tek seçenekli' });
      const other = (await api(B, B).post('/pos/option-groups').send({ businessId: B.businessId, name: 'Yabancı', options: [{ name: 'x' }] }).expect(201)).body.id;
      await bulk({ ids: [g[0], other], set: { paused: true } }, 404);
      await bulk({ ids: [g[0]] }, 400);
      await api(manager).post('/pos/option-groups/bulk').send({ ...biz(), ids: [g[0]], set: { paused: true } }).expect(403);
      await api(cashier).post('/pos/option-groups/bulk').send({ ...biz(), ids: [g[0]], set: { paused: true } }).expect(403);
      expect(await mine()).toEqual(before);
    });

    it('geçici kapatma ve arşivleme', async () => {
      expect(await bulk({ ids: [g[0], g[3]], set: { paused: true } })).toMatchObject({ changed: 2 });
      expect((await mine()).filter((x) => x.paused)).toHaveLength(2);
      expect(await bulk({ ids: g, set: { paused: false } })).toMatchObject({ changed: 2, unchanged: 2 });
      expect(await bulk({ ids: g, set: { archived: true } })).toMatchObject({ changed: 4 });
      expect((await mine()).every((x) => x.archived)).toBe(true);
    });
  });

  describe('toplu zam ön izlemesi', () => {
    let ids: string[];
    const preview = (items: object[], extra: object = {}) => post('/pos/menu/items/bulk/preview', { items, ...extra });
    const save = async (items: object[]) => (await api(A).put('/pos/menu/items/bulk').send({ ...biz(), items }).expect(200)).body;
    const age = (id: string, days: number) => db.query("UPDATE sale_price_changes SET changed_at = changed_at - make_interval(days => $2::int) WHERE external_id LIKE 'pos:' || $1::text || ':%'", [id, days]);

    beforeAll(async () => {
      ids = [];
      for (const name of ['Zamlı', 'Eski zam', 'İndirimli', 'Geri alınan', 'Şubede zamlı', 'Dokunulmamış']) ids.push(await item({ name }));
    });

    it('son 7 günde artanları tarihiyle verir, kaydı engellemez, sayılar kayıtla aynıdır', async () => {
      const [up, old, down, undone, branch, untouched] = ids;
      await save([{ id: old, price: 1_200 }]);
      await age(old, 8);
      await save([{ id: down, price: 900 }]);
      const batch = (await save([{ id: undone, price: 1_300 }])).batchId;
      await api(A).post(`/pos/menu/price-batches/${batch}/undo`).expect(200);
      await setBranch(branch, second, { price: 1_500 });
      await save([{ id: up, price: 1_100 }]);
      const items = [up, old, down, undone, branch, untouched].map((id) => ({ id, price: 2_000 }));
      items[5].price = 1_000;
      const seen = await preview(items);
      expect(seen).toMatchObject({ updated: 5, scheduled: 0, unchanged: 1, batchId: null, recentDays: 7 });
      expect(seen.recentIncreases).toEqual([{ itemId: up, name: 'Zamlı', branchId: null, oldPrice: 1_000, newPrice: 1_100, changedAt: expect.any(String), changedByName: 'Hesap Sahibi' }]);
      expect(Date.now() - Date.parse(seen.recentIncreases[0].changedAt)).toBeLessThan(600_000);
      expect((await menu()).get(up).price).toBe(1_100);

      // Excel ön izlemesi: şube sütunu da kendi şubesinin geçmişiyle uyarır.
      const excel = await post('/pos/menu/price-import', { dryRun: true, rows: [{ row: 2, id: up, price: '20,00' }, { row: 3, id: branch, branches: [{ branchId: second, price: '18,00' }] }] });
      expect(excel.recentIncreases.map((r: any) => [r.itemId, r.branchId]).sort()).toEqual([[up, null], [branch, second]].sort());

      const done = await save(items);
      expect({ updated: done.updated, scheduled: done.scheduled, unchanged: done.unchanged }).toEqual({ updated: seen.updated, scheduled: seen.scheduled, unchanged: seen.unchanged });
    });

    it('ileri tarih ve yetki', async () => {
      const at = new Date(Date.now() + 86_400_000).toISOString();
      expect(await preview([{ id: ids[0], price: 2_500 }], { effectiveFrom: at })).toMatchObject({ updated: 0, scheduled: 1, unchanged: 0 });
      expect((await db.query('SELECT count(*)::int AS n FROM pos_menu_price_schedules WHERE item_id = $1', [ids[0]])).rows[0].n).toBe(0);
      await api(manager).post('/pos/menu/items/bulk/preview').send({ ...biz(), items: [{ id: ids[0], price: 1 }] }).expect(403);
      await post('/pos/menu/items/bulk/preview', { items: [{ id: foreign, price: 1 }] }, 400);
    });

    it('5.000 ürünün hepsi yeni zamlıysa da ön izleme döner', async () => {
      const all = (await db.query("SELECT id FROM pos_menu_items WHERE business_id = $1 AND code LIKE 'B-%'", [A.businessId])).rows.map((r) => r.id);
      const seen = await preview(all.map((id) => ({ id, price: 1_800 })));
      expect(seen.updated).toBe(5_000);
      expect(seen.recentIncreases).toHaveLength(5_000);
    });
  });

  describe('terazi dosyası', () => {
    const ean = (d: string) => d + ((10 - ([...d].reduce((a, c, i) => a + Number(c) * (i % 2 ? 3 : 1), 0) % 10)) % 10);
    const get = (q: object, as?: Person) => (as ? api(as) : api(A)).get('/pos/menu/scale-export').query({ branchId: second, ...q });
    let ids: Record<string, string>;

    beforeAll(async () => {
      ids = {};
      const kg = { saleUnit: 'KG', price: 40_000 };
      ids.peynir = await item({ ...kg, name: 'Tartılı peynir', code: '12' });
      ids.zeytin = await item({ ...kg, name: 'Tartılı zeytin', barcode: '2700345' });
      ids.ikiz = await item({ ...kg, name: 'Aynı kodlu', code: '00012' });
      ids.kodsuz = await item({ ...kg, name: 'Kodsuz tartılı', code: 'PEY' });
      ids.kapali = await item({ ...kg, name: 'Kapalı tartılı', code: '77' });
      ids.adet = await item({ name: 'Adetli', code: '88' });
      await setBranch(ids.peynir, second, { price: 45_000 });
      await setBranch(ids.kapali, second, { available: false });
    });

    it('kod, ad ve şubenin kg fiyatı; dosyadaki kod kasada aynı ürünü bulur', async () => {
      const list = (await get({ format: 'json' }).expect(200)).body;
      expect(list.items).toEqual([
        { itemId: ids.peynir, code: '00012', name: 'Tartılı peynir', pricePerKg: 45_000 },
        { itemId: ids.zeytin, code: '00345', name: 'Tartılı zeytin', pricePerKg: 40_000 },
      ]);
      expect(list.skipped).toEqual([
        { itemId: ids.ikiz, name: 'Aynı kodlu', reason: 'CODE_TAKEN', takenBy: 'Tartılı peynir' },
        { itemId: ids.kodsuz, name: 'Kodsuz tartılı', reason: 'NO_CODE', takenBy: null },
      ]);
      const { device, session } = tills.get(second)!;
      const T = terminal(device, session);
      let t = (await T.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
      for (const i of list.items) t = (await kit.cmd(T, t, { type: 'ADD_ITEM', barcode: ean(`${list.prefix}${i.code}00500`) })).ticket;
      expect(t.lines.map((l: any) => [l.menuItemId, l.quantity, l.unitPrice])).toEqual(list.items.map((i: any) => [i.itemId, 0.5, i.pricePerKg]));
    });

    it('CSV ve Excel; yetki şubeyle sınırlı', async () => {
      const csv = await get({}).expect(200);
      expect(csv.headers['content-type']).toContain('text/csv');
      expect(csv.headers['x-skipped-items']).toBe('2');
      expect(csv.text.replace(/^\uFEFF/, '').trim().split(/\r?\n/)).toEqual(['Kod;Ürün;Kg fiyatı (TL)', '00012;Tartılı peynir;450', '00345;Tartılı zeytin;400'].map((l) => expect.stringMatching(new RegExp('^' + l.replace(/[()]/g, '\\$&') + '(,00)?$'))));
      expect((await get({ format: 'xlsx' }).expect(200)).headers['content-type']).toContain('spreadsheetml');
      await get({}, manager).expect(200);
      await get({ branchId: A.branchId }, manager).expect(403);
      await get({}, cashier).expect(403);
      await api(B, B).get('/pos/menu/scale-export').query({ branchId: second }).expect(404);
      await get({ prefix: '20' }).expect(400);
    });
  });

  it('terazi dosyası isteyenin kendi adresine ekli gider; başlık işletmenin birimindedir', async () => {
    const send = (q: object, as?: Person) => (as ? api(as) : api(A)).post('/pos/menu/scale-export/mail').send({ branchId: second, prefix: '27', format: 'csv', ...q });
    const me = (await db.query('SELECT email FROM users WHERE id = $1', [A.userId])).rows[0].email;
    expect((await api(A).get('/pos/menu/scale-export').query({ branchId: second, format: 'json' }).expect(200)).body).toMatchObject({ mailTo: me, currency: 'TRY' });
    await db.query(`UPDATE businesses SET currency = 'EUR' WHERE id = $1`, [A.businessId]);
    mail.sent.length = 0;
    expect((await send({}).expect(200)).body).toEqual({ to: me, items: 2 });
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0]).toMatchObject({ to: me, attachments: [{ filename: expect.stringMatching(/^terazi-27.*csv$/) }] });
    const text = mail.sent[0].attachments![0].content.toString('utf8');
    expect(text).toContain('Kg fiyatı (EUR)');
    expect(text).toContain('00012;Tartılı peynir;450');
    expect(mail.sent[0].subject).toBe('Terazi dosyası: İkinci');
    await send({}, manager).expect(200);
    await send({}, cashier).expect(403);
    await send({ branchId: A.branchId }, manager).expect(403);
    await api(B, B).post('/pos/menu/scale-export/mail').send({ branchId: second }).expect(404);
    // Adres seçilemez: dosya yalnız isteyene gider.
    await send({ to: 'baska@example.com' }).expect(400);
    // Dosyaya girecek ürün yoksa boş e-posta gitmez.
    expect((await api(B, B).post('/pos/menu/scale-export/mail').send({ branchId: B.branchId })).body.message).toBe('Dosyaya girecek ürün yok.');
    expect(mail.sent).toHaveLength(2);
    await db.query(`UPDATE businesses SET currency = 'TRY' WHERE id = $1`, [A.businessId]);
  });

  describe('kasada çok satanlar', () => {
    it('son 30 günün sırası; bugün satılamayan ve başka şubede satan girmez, adet ve ciro gitmez', async () => {
      const branch = (await post('/branches', { name: 'Üçüncü' }, 201)).id;
      const seller = await invite('Personel', [{ branchId: branch }], 'Üçüncü Kasiyer');
      await api(A).put(`/pos/staff/${seller.membershipId}/pin`).send({ pin: '3690' }).expect(200);
      const ids: Record<string, string> = {};
      for (const [k, extra] of [['az', {}], ['cok', {}], ['kapali', {}], ['eski', {}], ['bugun', {}], ['iade', {}], ['baska', {}], ['kilo', { saleUnit: 'KG' }]] as const) ids[k] = await item({ name: `Satan ${k}`, ...extra });
      const source = async (branchId: string) => (await db.query(`INSERT INTO sales_sources (id, account_id, business_id, branch_id, name, kind, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, 'Deneme', 'API', now()) RETURNING id`, [A.accountId, A.businessId, branchId])).rows[0].id;
      const src = await source(branch);
      const other = await source(second);
      const sale = async (key: string, quantity: number, daysAgo: number, opts: { branchId?: string; sourceId?: string; type?: string } = {}) => {
        const id = randomUUID();
        await db.query(
          `INSERT INTO sales (id, account_id, business_id, branch_id, source_id, external_id, sold_at, business_date, type, total, updated_at)
           VALUES ($1::uuid, $2, $3, $4, $5, $1::uuid::text, now() - make_interval(days => $6::int), (now() AT TIME ZONE 'Europe/Istanbul')::date - $6::int, $7::"SaleType", 1000, now())`,
          [id, A.accountId, A.businessId, opts.branchId ?? branch, opts.sourceId ?? src, daysAgo, opts.type ?? 'SALE'],
        );
        await db.query(
          `INSERT INTO sale_items (id, account_id, sale_id, name, product_key, quantity, unit_price, total)
           SELECT gen_random_uuid(), $1, $2, name, product_key, $4, 100, 1000 FROM pos_menu_items WHERE id = $3`,
          [A.accountId, id, ids[key], quantity],
        );
      };
      await sale('az', 2, 3);
      await sale('cok', 9, 30);
      await sale('kapali', 50, 2);
      await sale('eski', 80, 31);
      await sale('bugun', 70, 0);
      await sale('iade', 4, 5);
      await sale('iade', 4, 4, { type: 'RETURN' });
      await sale('baska', 60, 2, { branchId: second, sourceId: other });
      for (const day of [1, 2, 3]) await sale('kilo', 0.2, day);
      await setBranch(ids.kapali, branch, { available: false });
      const device = (await pairedTerminal(A, branch, 'Kasa 3')).deviceToken;
      tills.set(branch, { device, session: await login(device, seller.membershipId, '3690') });
      const body = await till(branch);
      expect(body.topSellingItemIds).toEqual([ids.cok, ids.kilo, ids.az]);
      expect(Object.keys(body).filter((k) => /revenue|sales|ciro/i.test(k))).toEqual([]);
      // Kapatılan ürün listeden hemen düşer; sıra gün içinde satışla oynamaz.
      await setBranch(ids.cok, branch, { available: false });
      expect((await till(branch)).topSellingItemIds).toEqual([ids.kilo, ids.az]);
    });
  });
});
