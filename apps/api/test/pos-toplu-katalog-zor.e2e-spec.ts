/**
 * Toplu katalog işlerinin zor yanları: aynı anda gelen istekler, zamanı gelmiş
 * ileri tarihli fiyat, on şubeli büyük katalog, çok barkodlu işletme ve yoğun
 * satışlı şubede kasa menüsünün süresi.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { posKit } from './pos-helpers';

jest.setTimeout(400_000);

describe('Toplu katalog işleri (zor)', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  const { api, invite, pairedTerminal, terminal, login, cmd } = posKit(() => app, () => A);
  const biz = () => ({ businessId: A.businessId });
  const post = (url: string, body: object, status = 200) => api(A).post(url).send({ ...biz(), ...body }).expect(status).then((r) => r.body);
  const item = async (body: Record<string, unknown>): Promise<string> => (await post('/pos/menu/items', { price: 1_000, taxRateBp: 1000, ...body }, 201)).id;
  const setBranch = (id: string, branchId: string, body: object) => api(A).put(`/pos/menu/items/${id}/branches/${branchId}`).send(body).expect(200);
  const schedule = async (id: string, price: number) => {
    await api(A).post(`/pos/menu/items/${id}/scheduled-prices`).send({ branchId: A.branchId, price, effectiveFrom: new Date(Date.now() + 3_600_000).toISOString() }).expect(201);
    // Saat geçti; arada kasa da panel de menüyü okumadı.
    await db.query("UPDATE pos_menu_price_schedules SET effective_from = now() - interval '1 minute' WHERE item_id = $1 AND applied_at IS NULL", [id]);
  };
  /** Paketin şube sınırına takılmadan. */
  const branches = async (name: string, n: number): Promise<string[]> =>
    (await db.query("INSERT INTO branches (id, account_id, business_id, name, updated_at) SELECT gen_random_uuid(), $1, $2, $3 || ' ' || n, now() FROM generate_series(1, $4::int) n RETURNING id", [A.accountId, A.businessId, name, n])).rows.map((r) => r.id);
  const own = async (id: string) => (await db.query('SELECT price, available FROM pos_menu_item_prices WHERE item_id = $1 AND branch_id = $2', [id, A.branchId])).rows[0] ?? null;
  /** Hazır ürünler; adları ve kodları önekle ayrılır. */
  const many = async (prefix: string, n: number): Promise<string[]> =>
    (
      await db.query(
        `INSERT INTO pos_menu_items (id, account_id, business_id, name, code, product_key, price, sort_order, updated_at)
         SELECT gen_random_uuid(), $1, $2, $3 || ' ' || n, $3 || n, $3 || ':' || n, 1000, n, now() FROM generate_series(1, $4::int) n RETURNING id`,
        [A.accountId, A.businessId, prefix, n],
      )
    ).rows.map((r) => r.id);
  const timed = async <T>(name: string, run: () => Promise<T>, limit: number): Promise<T> => {
    const t = Date.now();
    const out = await run();
    const ms = Date.now() - t;
    if (process.env.SURE_YAZ) process.stderr.write(`SURE ${name}: ${ms} ms\n`);
    expect({ name, ok: ms < limit, ms: ms < limit ? 0 : ms }).toEqual({ name, ok: true, ms: 0 });
    return out;
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Zor Toplu Market');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('zamanı gelmiş ileri tarihli şube fiyatı merkeze dönüşten sonra geri gelmez', async () => {
    const id = await item({ name: 'Zamanı gelmiş' });
    await schedule(id, 1_400);
    const seen = await post('/pos/menu/items/branch-reset/preview', { ids: [id] });
    expect(seen).toMatchObject({ prices: 1, changed: 1 });
    const done = await post('/pos/menu/items/branch-reset', { ids: [id], expected: 1 });
    await api(A).get('/pos/menu').query(biz()).expect(200);
    expect((await own(id))?.price ?? null).toBeNull();
    // Geri alma da dönüşten sonra zamanı gelen fiyatı ezmez.
    await schedule(id, 1_600);
    expect(await post(`/pos/menu/branch-resets/${done.batchId}/undo`, {})).toEqual({ prices: 0, availability: 0, taxes: 0, skipped: ['Zamanı gelmiş'] });
    expect((await own(id)).price).toBe(1_600);
  });

  it('aynı anda gelen istekler bir kez işler; elle yazılan fiyat ezilmez', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 6; i++) ids.push(await item({ name: `Yarış ${i}` }));
    for (const id of ids) await setBranch(id, A.branchId, { price: 1_200, available: false });
    const send = (url: string, body: object) => api(A).post(url).send({ ...biz(), ...body }).then((r) => r);

    const resets = await Promise.all([1, 2, 3].map(() => send('/pos/menu/items/branch-reset', { ids, expected: 6 })));
    expect(resets.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    const batch = resets.find((r) => r.status === 200)!.body.batchId;

    const [, ...undos] = await Promise.all([setBranch(ids[0], A.branchId, { price: 1_999 }), ...[1, 2, 3].map(() => send(`/pos/menu/branch-resets/${batch}/undo`, {}))]);
    expect(undos.map((r) => r.status).sort()).toEqual([200, 400, 400]);
    expect((await own(ids[0])).price).toBe(1_999);
    for (const id of ids.slice(1)) expect(await own(id)).toEqual({ price: 1_200, available: false });

    const edits = await Promise.all([ids, [...ids].reverse(), ids].map((list) => send('/pos/menu/items/bulk-edit', { ids: list, set: { favorite: true }, expected: 6 })));
    expect(edits.map((r) => r.status).sort()).toEqual([200, 409, 409]);

    // Ekleme, kaldırma ve grup düzenleme iç içe gelirse kilitlenme ya da çift bağ olmaz.
    const groups: string[] = [];
    for (const name of ['Yarış A', 'Yarış B']) groups.push((await post('/pos/option-groups', { name, minSelect: 0, options: [{ name: 'Bir' }, { name: 'İki' }] }, 201)).id);
    const mixed = await Promise.all([
      send('/pos/menu/items/bulk-edit', { ids, set: { addGroupIds: groups } }),
      send('/pos/menu/items/bulk-edit', { ids: [...ids].reverse(), set: { addGroupIds: [...groups].reverse() } }),
      send('/pos/option-groups/bulk', { ids: groups, reorder: true, set: { maxSelect: 2 } }),
      send('/pos/option-groups/bulk', { ids: [...groups].reverse(), reorder: true, set: { paused: true } }),
    ]);
    expect(mixed.map((r) => r.status)).toEqual([200, 200, 200, 200]);
    expect((await db.query('SELECT count(*)::int AS n FROM pos_menu_item_option_groups WHERE item_id = ANY($1::uuid[])', [ids])).rows[0].n).toBe(12);
  });

  it('personel puanı taşıyan şube kaydı dönüşte silinmez', async () => {
    const [id] = await many('Puanlı', 1);
    await db.query('INSERT INTO pos_menu_item_prices (id, account_id, item_id, branch_id, price, available, staff_points, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, 1500, false, 7, now())', [A.accountId, id, A.branchId]);
    await post('/pos/menu/items/branch-reset', { ids: [id] });
    expect((await db.query('SELECT price, available, staff_points FROM pos_menu_item_prices WHERE item_id = $1', [id])).rows).toEqual([{ price: null, available: true, staff_points: 7 }]);
  });

  it('aynı anda açılmış iki ürün aynı terazi koduna uyuyorsa dosya ile kasa aynı ürünü seçer', async () => {
    const seller = await invite('Personel', [{ branchId: A.branchId }], 'Terazi Kasiyeri');
    await api(A).put(`/pos/staff/${seller.membershipId}/pin`).send({ pin: '6204' }).expect(200);
    const device = (await pairedTerminal(A, A.branchId, 'Terazi kasası')).deviceToken;
    const T = terminal(device, await login(device, seller.membershipId, '6204'));
    // İçe aktarma tek anda yazar: "7" ile "00007" eşittir, sıra tarihten çıkmaz.
    await db.query(
      `INSERT INTO pos_menu_items (id, account_id, business_id, name, code, product_key, price, sale_unit, sort_order, created_at, updated_at)
       SELECT gen_random_uuid(), $1, $2, 'Eş ' || n || '-' || k, CASE k WHEN 1 THEN n::text ELSE lpad(n::text, 5, '0') END, 'es:' || n || ':' || k, 40000, 'KG', k, '2027-01-01', now() FROM generate_series(1, 12) n CROSS JOIN generate_series(1, 2) k ORDER BY random()`,
      [A.accountId, A.businessId],
    );
    const list = (await api(A).get('/pos/menu/scale-export').query({ branchId: A.branchId, format: 'json' }).expect(200)).body;
    expect(list.items).toHaveLength(12);
    const ean = (d: string) => d + ((10 - ([...d].reduce((a, c, i) => a + Number(c) * (i % 2 ? 3 : 1), 0) % 10)) % 10);
    let t = (await T.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    for (const i of list.items) t = (await cmd(T, t, { type: 'ADD_ITEM', barcode: ean(`27${i.code}00500`) })).ticket;
    expect(t.lines.map((l: any) => l.menuItemId)).toEqual(list.items.map((i: any) => i.itemId));
  });

  it('ek barkodu çok olan işletmede arşivden çıkarma', async () => {
    const all = await many('Barkodlu', 12_000);
    await db.query(
      `INSERT INTO pos_menu_item_barcodes (id, account_id, business_id, item_id, barcode) SELECT gen_random_uuid(), $1, $2, x, 'EK' || n FROM unnest($3::uuid[]) WITH ORDINALITY t(x, n)`,
      [A.accountId, A.businessId, all],
    );
    const free = await item({ name: 'Boştaki' });
    await post('/pos/menu/items/bulk-archive', { ids: [free] });
    expect(await timed('arşivden çıkarma', () => post('/pos/menu/items/bulk-unarchive', { ids: [free] }), 15_000)).toMatchObject({ restored: 1, skipped: [] });
  });

  it('on şubede 5.000 ürünün farkı döner ve geri alınır', async () => {
    const ids = await many('Zincir', 5_000);
    await db.query(
      `INSERT INTO pos_menu_item_prices (id, account_id, item_id, branch_id, price, available, updated_at)
       SELECT gen_random_uuid(), $1, i, b, 1500, false, now() FROM unnest($2::uuid[]) i CROSS JOIN unnest($3::uuid[]) b`,
      [A.accountId, ids, [A.branchId, ...(await branches('Zincir', 9))]],
    );
    const n = async () => (await db.query('SELECT count(*)::int AS n FROM pos_menu_item_prices WHERE item_id = ANY($1::uuid[]) AND price = 1500 AND NOT available', [ids])).rows[0].n;
    const done = await timed('dönüş', () => post('/pos/menu/items/branch-reset', { ids, expected: 50_000 }), 50_000);
    expect(done).toMatchObject({ cells: 50_000, prices: 50_000, availability: 50_000, items: 5_000 });
    expect(await n()).toBe(0);
    expect(await timed('son dönüş', () => api(A).get('/pos/menu/branch-resets/last').query(biz()).expect(200).then((r) => r.body), 5_000)).toMatchObject({ batch: { id: done.batchId, cells: 50_000 } });
    expect(await timed('geri alma', () => post(`/pos/menu/branch-resets/${done.batchId}/undo`, {}), 50_000)).toEqual({ prices: 50_000, availability: 50_000, taxes: 0, skipped: [] });
    expect(await n()).toBe(50_000);
  });

  it('on şubede yeni zam görmüş 5.000 ürünün ikinci zam ön izlemesi', async () => {
    const ids = await many('Zam', 5_000);
    const save = (price: number) => api(A).put('/pos/menu/items/bulk').send({ ...biz(), items: ids.map((id) => ({ id, price })) }).expect(200);
    await timed('ilk zam', () => save(1_100), 50_000);
    const seen = await timed('ikinci zam ön izlemesi', () => post('/pos/menu/items/bulk/preview', { items: ids.map((id) => ({ id, price: 1_200 })) }), 15_000);
    expect(seen.updated).toBe(5_000);
    expect(seen.recentIncreases).toHaveLength(5_000);
    expect(new Set(seen.recentIncreases.map((r: any) => r.itemId)).size).toBe(5_000);
  });

  it('yoğun şubede kasa menüsü çok satanlar yüzünden gecikmez', async () => {
    /** Günde `n / 30` satış, satış başına 4 kalem. */
    const sales = async (branch: string, n: number) => {
      const src = (await db.query(`INSERT INTO sales_sources (id, account_id, business_id, branch_id, name, kind, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, 'Yoğun', 'API', now()) RETURNING id`, [A.accountId, A.businessId, branch])).rows[0].id;
      await db.query(
        `INSERT INTO sales (id, account_id, business_id, branch_id, source_id, external_id, sold_at, business_date, type, total, updated_at)
         SELECT gen_random_uuid(), $1, $2, $3, $4, 'y' || n, now() - make_interval(days => 1 + n % 30), (now() AT TIME ZONE 'Europe/Istanbul')::date - (1 + n % 30), 'SALE', 1000, now() FROM generate_series(1, $5::int) n`,
        [A.accountId, A.businessId, branch, src, n],
      );
      await db.query(
        `INSERT INTO sale_items (id, account_id, sale_id, name, product_key, quantity, unit_price, total)
         SELECT gen_random_uuid(), s.account_id, s.id, 'x', 'Satan:' || (1 + (substr(s.external_id, 2)::int * k) % 300), 1, 100, 100 FROM sales s CROSS JOIN generate_series(1, 4) k WHERE s.source_id = $1`,
        [src],
      );
    };
    // Veritabanı istatistiği yeni işletmeyi henüz görmedi: planlayıcı hesabı tek satır sanır.
    await many('Eski', 5_000);
    await sales(A.branchId, 2_000);
    for (const t of ['sales', 'sale_items', 'pos_menu_items']) await db.query(`ANALYZE ${t}`);
    A = await signup(app, 'Yeni Yoğun Market');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    const ids = await many('Satan', 5_000);
    const [branch] = await branches('Yoğun', 1);
    const seller = await invite('Personel', [{ branchId: branch }], 'Yoğun Kasiyer');
    await api(A).put(`/pos/staff/${seller.membershipId}/pin`).send({ pin: '4817' }).expect(200);
    await sales(branch, 45_000);
    const device = (await pairedTerminal(A, branch, 'Yoğun kasa')).deviceToken;
    const T = terminal(device, await login(device, seller.membershipId, '4817'));
    const body = await timed('kasa menüsü', () => T.get('/pos/menu/terminal').expect(200).then((r) => r.body), 12_000);
    expect(body.topSellingItemIds).toHaveLength(12);
    expect(body.topSellingItemIds.every((id: string) => ids.includes(id))).toBe(true);
    await timed('ikinci menü', () => T.get('/pos/menu/terminal').expect(200), 10_000);
  });
});
