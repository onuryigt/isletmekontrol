/**
 * Excel ile fiyatın geri alınması şube sütunlarını da kapsar: şube fiyatı ve
 * şubede satış durumu dosyadan önceki hâline döner, sonradan değiştirilen
 * şube satırına dokunulmaz ve hangisi olduğu bildirilir.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { as, createTestApp, signup, SignedUp, testEnv } from './helpers';

jest.setTimeout(120_000);

describe('Excel fiyatını geri alma: şube sütunları', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let n = 0;

  const api = (who: SignedUp = A) => as(app, who.token, who.accountId);
  const item = async (price: number) => (await api().post('/pos/menu/items').send({ businessId: A.businessId, name: `Ürün ${(n += 1)}`, price, taxRateBp: 1000 }).expect(201)).body as { id: string; name: string };
  const setBranch = (id: string, branchId: string, body: object) => api().put(`/pos/menu/items/${id}/branches/${branchId}`).send(body).expect(200);
  const load = async (rows: object[], more: object = {}) =>
    (await api().post('/pos/menu/price-import').send({ businessId: A.businessId, dryRun: false, rows: rows.map((r, i) => ({ row: i + 2, ...r })), ...more }).expect(200)).body;
  const undo = async (batchId: string) => (await api().post(`/pos/menu/price-batches/${batchId}/undo`).expect(200)).body;
  const last = async () => (await api().get('/pos/menu/price-batches/last').query({ businessId: A.businessId }).expect(200)).body.batch;
  /** Şubenin kendi kaydı: [fiyat, satışta]; kayıt yoksa null. */
  const own = async (id: string, branchId: string) => {
    const r = (await db.query('SELECT price, available FROM pos_menu_item_prices WHERE item_id = $1 AND branch_id = $2', [id, branchId])).rows[0];
    return r ? [r.price, r.available] : null;
  };
  const main = async (id: string) => (await db.query('SELECT price FROM pos_menu_items WHERE id = $1', [id])).rows[0].price as number;
  const history = async (id: string, branchId: string) =>
    (await api().get(`/pos/menu/items/${id}/price-history`).expect(200)).body.changes.filter((c: any) => c.branchId === branchId).map((c: any) => [c.oldPrice, c.newPrice, c.reason]);

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Excel Kafe');
    B = await signup(app, 'Komşu Kafe');
    for (const who of [A, B]) await api(who).put('/modules/POS').send({ enabled: true }).expect(200);
    kadikoyId = (await api().post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('ana fiyat, şube fiyatı ve şubede satış durumu birlikte geri döner; geçmişe bir kez yazılır', async () => {
    const x = await item(10_000);
    await setBranch(x.id, A.branchId, { price: 8_000 });
    const r = await load([{ id: x.id, price: '120', branches: [{ branchId: A.branchId, price: '' }, { branchId: kadikoyId, price: '95', available: 'Hayır' }] }]);
    expect([await main(x.id), await own(x.id, A.branchId), await own(x.id, kadikoyId)]).toEqual([12_000, null, [9_500, false]]);
    expect(await last()).toMatchObject({ id: r.batchId, itemCount: 1, priceCount: 1, branchPriceCount: 2, branchAvailabilityCount: 1 });
    // Başka işletme geri alamaz.
    await api(B).post(`/pos/menu/price-batches/${r.batchId}/undo`).expect(404);

    expect(await undo(r.batchId)).toEqual({ prices: 1, taxes: 0, cancelled: 0, skipped: [], branchPrices: 2, branchAvailability: 1, branchSkipped: [] });
    expect([await main(x.id), await own(x.id, A.branchId), await own(x.id, kadikoyId)]).toEqual([10_000, [8_000, true], null]);
    const why = 'Toplu değişiklik geri alındı';
    expect((await history(x.id, A.branchId))[0]).toEqual([12_000, 8_000, why]);
    expect((await history(x.id, kadikoyId))[0]).toEqual([9_500, 10_000, why]);
    for (const b of [A.branchId, kadikoyId]) expect((await history(x.id, b)).filter((h: any[]) => h[2] === why)).toHaveLength(1);
    const log = (await db.query(`SELECT meta FROM audit_logs WHERE action = 'pos.prices_bulk_undone' AND meta->>'batchId' = $1`, [r.batchId])).rows[0].meta;
    expect(log).toMatchObject({ branchPrices: 2, branchAvailability: 1, branchSkipped: 0 });
  });

  it('yalnız şube sütunu değişen dosya da geri alınır', async () => {
    const x = await item(10_000);
    const r = await load([{ id: x.id, branches: [{ branchId: kadikoyId, price: '95' }] }]);
    expect(r).toMatchObject({ applied: 1, branchApplied: 1, batchId: expect.any(String) });
    expect(await last()).toMatchObject({ id: r.batchId, itemCount: 1, priceCount: 0, taxCount: 0, branchPriceCount: 1, branchAvailabilityCount: 0 });
    expect(await undo(r.batchId)).toMatchObject({ prices: 0, branchPrices: 1, skipped: [], branchSkipped: [] });
    expect(await own(x.id, kadikoyId)).toBeNull();
  });

  it('sonradan değiştirilen şube fiyatı ezilmez ve bildirilir; aynı satırın değişmemiş satış durumu ve öteki şube yine döner', async () => {
    const x = await item(10_000);
    const r = await load([{ id: x.id, branches: [{ branchId: A.branchId, price: '90' }, { branchId: kadikoyId, price: '95', available: 'Hayır' }] }]);
    await setBranch(x.id, kadikoyId, { price: 9_900 });
    const u = await undo(r.batchId);
    expect(u).toEqual({
      prices: 0, taxes: 0, cancelled: 0, branchPrices: 1, branchAvailability: 1,
      // Bugünkü ekran atlananları bu listeden yazar.
      skipped: [`${x.name} (Kadıköy)`],
      branchSkipped: [{ itemId: x.id, itemName: x.name, branchId: kadikoyId, branchName: 'Kadıköy', field: 'price', reason: 'CHANGED', previous: null, imported: 9_500, current: 9_900 }],
    });
    expect([await own(x.id, A.branchId), await own(x.id, kadikoyId)]).toEqual([null, [9_900, true]]);
  });

  it('dosyanın kaldırdığı şube fiyatının yerine sonradan yeni fiyat girildiyse o kalır', async () => {
    const x = await item(10_000);
    await setBranch(x.id, kadikoyId, { price: 8_000 });
    const r = await load([{ id: x.id, branches: [{ branchId: kadikoyId, price: '' }] }]);
    await setBranch(x.id, kadikoyId, { price: 8_800 });
    expect(await undo(r.batchId)).toMatchObject({ branchPrices: 0, branchSkipped: [{ previous: 8_000, imported: null, current: 8_800 }] });
    expect(await own(x.id, kadikoyId)).toEqual([8_800, true]);
    // Elle eski hâline döndürülmüşse yapacak iş yoktur; atlandı denmez.
    const y = await item(10_000);
    const s = await load([{ id: y.id, branches: [{ branchId: kadikoyId, price: '95' }] }]);
    await setBranch(y.id, kadikoyId, { price: null });
    expect(await undo(s.batchId)).toMatchObject({ branchPrices: 0, skipped: [], branchSkipped: [] });
  });

  it('ana fiyat sonradan değişse de şube fiyatı döner', async () => {
    const x = await item(10_000);
    const r = await load([{ id: x.id, price: '120', branches: [{ branchId: kadikoyId, price: '95' }] }]);
    await api().patch(`/pos/menu/items/${x.id}`).send({ price: 13_000 }).expect(200);
    expect(await undo(r.batchId)).toMatchObject({ prices: 0, skipped: [x.name], branchPrices: 1, branchSkipped: [] });
    expect([await main(x.id), await own(x.id, kadikoyId)]).toEqual([13_000, null]);
  });

  it('satış ekranı bölümü o şubede kapatıldıysa şube satırına dokunulmaz ve nedeni bildirilir', async () => {
    const x = await item(10_000);
    const r = await load([{ id: x.id, branches: [{ branchId: A.branchId, price: '90' }, { branchId: kadikoyId, price: '95', available: 'Hayır' }] }]);
    const path = `/modules/branches/${kadikoyId}/policy`;
    const policy = async (blocked: string[]) => api().put(path).send({ revision: (await api().get(path).expect(200)).body.revision, blocked }).expect(200);
    await policy(['POS']);
    try {
      const u = await undo(r.batchId);
      expect(u).toMatchObject({ branchPrices: 1, branchAvailability: 0, skipped: [`${x.name} (Kadıköy)`] });
      // Yetkisi olmayan şubenin değerleri yanıtta da yer almaz.
      const hidden = { itemId: x.id, itemName: x.name, branchId: kadikoyId, branchName: 'Kadıköy', reason: 'NO_ACCESS', previous: null, imported: null, current: null };
      expect(u.branchSkipped).toEqual([{ ...hidden, field: 'price' }, { ...hidden, field: 'available' }]);
      expect([await own(x.id, A.branchId), await own(x.id, kadikoyId)]).toEqual([null, [9_500, false]]);
    } finally {
      await policy([]);
    }
  });

  it('fiyat versiyonu açıkken taslağa yazılan şube fiyatı geri alma kaydına girmez, hemen geçen satış durumu girer', async () => {
    const x = await item(10_000);
    await api().put('/pos/price-versions/setting').send({ businessId: A.businessId, enabled: true }).expect(200);
    const r = await load([{ id: x.id, branches: [{ branchId: kadikoyId, price: '95', available: 'Hayır' }] }]);
    expect(await own(x.id, kadikoyId)).toEqual([null, false]);
    expect(await last()).toMatchObject({ id: r.batchId, branchPriceCount: 0, branchAvailabilityCount: 1 });
    expect(await undo(r.batchId)).toMatchObject({ branchPrices: 0, branchAvailability: 1, branchSkipped: [] });
    expect(await own(x.id, kadikoyId)).toBeNull();
  });

  it('şubenin personel puanı içe aktarmada da geri almada da silinmez', async () => {
    const points = async (id: string) => (await db.query('SELECT staff_points FROM pos_menu_item_prices WHERE item_id = $1 AND branch_id = $2', [id, kadikoyId])).rows[0]?.staff_points;
    const give = (id: string, price: number | null) =>
      db.query(
        `INSERT INTO pos_menu_item_prices (id, account_id, item_id, branch_id, price, available, staff_points, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, true, 7, now())`,
        [A.accountId, id, kadikoyId, price],
      );
    await api().put('/pos/price-versions/setting').send({ businessId: A.businessId, enabled: false }).expect(200);
    const x = await item(10_000);
    await give(x.id, null);
    const r = await load([{ id: x.id, branches: [{ branchId: kadikoyId, price: '95' }] }]);
    expect(await undo(r.batchId)).toMatchObject({ branchPrices: 1, branchSkipped: [] });
    expect([await own(x.id, kadikoyId), await points(x.id)]).toEqual([[null, true], 7]);

    const y = await item(10_000);
    await give(y.id, 8_000);
    const s = await load([{ id: y.id, branches: [{ branchId: kadikoyId, price: '' }] }]);
    expect([await own(y.id, kadikoyId), await points(y.id)]).toEqual([[null, true], 7]);
    expect(await undo(s.batchId)).toMatchObject({ branchPrices: 1, branchSkipped: [] });
    expect([await own(y.id, kadikoyId), await points(y.id)]).toEqual([[8_000, true], 7]);
  });

  it.each([
    ['şube satırı', 'şube'],
    ['dosyanın kaldırdığı şube satırı', 'yeni'],
    ['ana fiyat', 'ana'],
  ])('geri alma sürerken elle yazılan fiyat ezilmez: %s', async (_ad, kind) => {
    await api().put('/pos/price-versions/setting').send({ businessId: A.businessId, enabled: false }).expect(200);
    const x = await item(10_000);
    if (kind === 'yeni') await setBranch(x.id, kadikoyId, { price: 8_000 });
    const r = await load([{ id: x.id, ...(kind === 'ana' ? { price: '120' } : { branches: [{ branchId: kadikoyId, price: kind === 'yeni' ? '' : '95' }] }) }]);
    // Başka bir istek fiyatı değiştirmiş, henüz kaydetmemiş.
    let pending: Promise<any>;
    await db.query('BEGIN');
    try {
      if (kind === 'ana') await db.query('UPDATE pos_menu_items SET price = 9900 WHERE id = $1', [x.id]);
      else if (kind === 'şube') await db.query('UPDATE pos_menu_item_prices SET price = 9900 WHERE item_id = $1 AND branch_id = $2', [x.id, kadikoyId]);
      else await db.query(`INSERT INTO pos_menu_item_prices (id, account_id, item_id, branch_id, price, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, 9900, now())`, [A.accountId, x.id, kadikoyId]);
      pending = undo(r.batchId);
      pending.catch(() => undefined);
      await new Promise((done) => setTimeout(done, 1_000));
    } finally {
      await db.query('COMMIT');
    }
    const u = await pending;
    expect(kind === 'ana' ? await main(x.id) : await own(x.id, kadikoyId)).toEqual(kind === 'ana' ? 9_900 : [9_900, true]);
    expect(u).toMatchObject({ prices: 0, branchPrices: 0, skipped: [kind === 'ana' ? x.name : `${x.name} (Kadıköy)`] });
    if (kind !== 'ana') expect(u.branchSkipped).toMatchObject([{ field: 'price', reason: 'CHANGED', current: 9_900 }]);
  });
});
