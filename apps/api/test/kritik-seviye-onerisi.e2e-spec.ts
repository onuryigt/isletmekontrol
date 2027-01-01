/** Kullanıma göre kritik seviye: öneri, yazma, tek şubede ürün kartı, yetki. */
import { addDays } from '../src/workforce/availability';
import { Kisi, merkezKit, MerkezKit } from './merkez-kit';
import { istanbulDay } from './saat-kit';

const today = istanbulDay();
const ago = (n: number) => addDays(today, -n);

describe('kullanıma göre kritik seviye', () => {
  let k: MerkezKit;
  let depo: string;
  let kg: string;
  let cat: string;
  let skt: string;
  let hal: string;
  const p: Record<string, string> = {};
  let calisan: Kisi;
  let mudur: Kisi;
  const advice = async (who: { token: string } = k.A, q = '') => (await k.api(who).get(`/stock/levels/advice?businessId=${k.A.businessId}${q}`).expect(200)).body;
  const put = (who: { token: string }, items: unknown[], account = k.A) => k.api(who, account).put('/stock/levels/advice').send({ items });
  const product = async (name: string, body: object = {}) => (p[name] = (await k.api(k.A).post('/stock/products').send({ businessId: k.A.businessId, categoryId: cat, name, type: 'RAW', unitId: kg, ...body }).expect(201)).body.id);
  const waste = (n: number, lines: [string, number][]) => k.api(k.A).post('/stock/wastes').send({ warehouseId: depo, wasteDate: ago(n), force: true, lines: lines.map(([name, quantity]) => ({ productId: p[name], quantity, unitId: kg, reasonId: skt })) }).expect(201);
  /** Her gün stoktan düşülmüş bir satış. */
  const sales = (branchId: string, from: number, to: number) => k.db.query(
    `WITH src AS (INSERT INTO sales_sources (id, account_id, business_id, name, kind, updated_at) VALUES (gen_random_uuid(), $1, $2, 'Kasa ' || $3, 'POS', now()) RETURNING id),
       s AS (INSERT INTO sales (id, account_id, business_id, branch_id, source_id, external_id, sold_at, business_date, total, updated_at)
         SELECT gen_random_uuid(), $1, $2, $3::uuid, src.id, 'g' || n, $4::date - n, $4::date - n, 1000, now() FROM src, generate_series($5::int, $6::int) n RETURNING id, business_date)
     INSERT INTO stock_sale_syncs (id, account_id, business_id, branch_id, sale_id, business_date, status, content_hash) SELECT gen_random_uuid(), $1, $2, $3::uuid, id, business_date, 'DEDUCTED', 'x' FROM s`,
    [k.A.accountId, k.A.businessId, branchId, today, from, to]);
  const names = (d: any) => d.items.map((i: any) => [i.kind, i.name]);

  beforeAll(async () => {
    k = await merkezKit('Kritik Öneri');
    for (const m of ['STOCK', 'FINANCE']) await k.api(k.A).put(`/modules/${m}`).send({ enabled: true }).expect(200);
    await k.api(k.B, k.B).put('/modules/STOCK').send({ enabled: true }).expect(200);
    depo = (await k.api(k.A).get('/stock/warehouses').expect(200)).body.items.find((w: any) => w.branchId === k.A.branchId).id;
    kg = (await k.api(k.A).get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'kg').id;
    cat = (await k.api(k.A).post('/stock/categories').send({ businessId: k.A.businessId, name: 'Gıda' }).expect(201)).body.id;
    skt = (await k.api(k.A).get(`/stock/waste-reasons?businessId=${k.A.businessId}`).expect(200)).body.items[0].id;
    hal = (await k.api(k.A).post('/finance/parties').send({ businessId: k.A.businessId, name: 'Hal', isSupplier: true }).expect(201)).body.id;
    await k.api(k.A).put(`/purchasing/schedules/${hal}`).send({ businessId: k.A.businessId, weekdays: [1, 2, 3, 4, 5, 6, 7], leadDays: 3 }).expect(200);
    await product('Az', { criticalLevel: 3, maxLevel: 7 });
    await product('Yok');
    await product('Çok', { criticalLevel: 100 });
    await product('Yerinde', { criticalLevel: 8 });
    await product('Seyrek', { criticalLevel: 1 });
    await product('Yeni');
    await product('Domates', { criticalLevel: 10 });
    await product('Peynir', { criticalLevel: 1, maxLevel: 6 });
    await k.api(k.A).post('/stock/entries').send({ warehouseId: depo, entryDate: ago(40), lines: ['Az', 'Yok', 'Çok', 'Yerinde', 'Seyrek', 'Domates', 'Peynir'].map((n) => ({ productId: p[n], quantity: 500, unitId: kg, unitPrice: 1000 })) }).expect(201);
    await k.db.query('UPDATE stock_entries SET supplier_id = $1 WHERE business_id = $2', [hal, k.A.businessId]);
    await k.api(k.A).post('/stock/entries').send({ warehouseId: depo, entryDate: ago(6), lines: [{ productId: p.Yeni, quantity: 500, unitId: kg, unitPrice: 1000 }] }).expect(201);
    for (let n = 1; n <= 28; n += 1) await waste(n, [['Az', 2], ['Yok', 2], ['Çok', 2], ['Yerinde', 2], ...(n <= 3 ? [['Seyrek', 50] as [string, number]] : []), ...(n <= 6 ? [['Yeni', 9] as [string, number]] : [])]);
    await waste(0, [['Az', 99]]); // bugün sayılmaz
    // Zayi olarak yazılanlar satıştan düşülmüş gibi işaretlenir; Domates'in yalnız zayisi vardır.
    await k.db.query(`UPDATE stock_movements SET type = 'SALE' WHERE business_id = $1 AND type = 'WASTE'`, [k.A.businessId]);
    for (const n of [2, 5, 9, 12, 16]) await waste(n, [['Domates', 1], ...(n === 5 ? [['Az', 90] as [string, number]] : [])]); // tek büyük fire Az'ı şişirmez
    await sales(k.A.branchId, 1, 28);
    // Geri alınan üretim kullanım sayılmaz, alınmayan sayılır: Az'ın bir günü üretimde harcanmış, ayrıca 50 kg geri alınmış.
    await k.db.query(`UPDATE stock_movements SET type = 'PRODUCTION_CONSUME', source_type = 'PRODUCTION', source_id = gen_random_uuid() WHERE product_id = $1 AND type = 'SALE' AND business_date = $2::date`, [p.Az, ago(3)]);
    await k.db.query(
      `WITH s AS (SELECT gen_random_uuid() AS id)
       INSERT INTO stock_movements (id, account_id, business_id, branch_id, warehouse_id, product_id, type, quantity, balance_after, entered_quantity, entered_unit_id, business_date, source_type, source_id, created_by_name)
       SELECT gen_random_uuid(), m.account_id, m.business_id, m.branch_id, m.warehouse_id, m.product_id, x.type::"StockMovementType", x.q, m.balance_after, 50, m.entered_unit_id, x.day::date, 'PRODUCTION', s.id, 'Deneme'
       FROM s, (VALUES ('PRODUCTION_CONSUME', -50, $2), ('PRODUCTION_REVERSAL', 50, $3)) x(type, q, day), (SELECT * FROM stock_movements WHERE product_id = $1 AND type = 'SALE' LIMIT 1) m`, [p.Az, ago(6), ago(1)]);
    mudur = await k.davet('Şube Müdürü', 'Müdür Merkez', [{ branchId: k.A.branchId }]);
    calisan = await k.davet('Personel', 'Çalışan Bir', [{ branchId: k.A.branchId }]);
  }, 120_000);
  afterAll(() => k.kapat());

  it('az, yazılmamış ve çok olanı söyler; seyrek ve yeni ürüne karışmaz', async () => {
    const d = await advice();
    expect(names(d)).toEqual([['LOW', 'Az'], ['MISSING', 'Yok'], ['HIGH', 'Çok']]);
    expect(d).toMatchObject({ windowDays: 28, counts: { LOW: 1, MISSING: 1, HIGH: 1 }, unknownBranches: [] });
    expect(d.items[0]).toMatchObject({ branchId: k.A.branchId, perDay: 2, waitDays: 3, waitKnown: true, supplierName: 'Hal', need: 6, suggested: 8, suggestedMax: 10, source: 'SUPPLIER', canEdit: true });
    expect((await advice(k.A, `&branchId=${k.sube2}`)).items).toEqual([]);
  });

  it('seçilenleri şubeye yazar; azami verilmezse korunur, kritikten küçük kalırsa hiçbiri yazılmaz', async () => {
    const line = (name: string, criticalLevel: number, rest: object = {}) => ({ productId: p[name], branchId: k.A.branchId, criticalLevel, ...rest });
    await put(k.A, [line('Yok', 8), line('Az', 8)]).expect(400);
    expect((await advice()).counts.MISSING).toBe(1);
    await put(k.A, [line('Yok', 0)]).expect(400);
    await put(calisan, [line('Yok', 8)]).expect(403);
    await put(mudur, [line('Yok', 8)]).expect(403);
    expect((await advice(mudur)).items.map((i: any) => i.canEdit)).toEqual([false, false, false]);
    await put(k.B, [line('Yok', 8)], k.B).expect(404);
    expect((await put(k.A, [line('Yok', 8), line('Az', 8, { maxLevel: 22 })]).expect(200)).body).toEqual({ changed: 2 });
    expect(names(await advice())).toEqual([['HIGH', 'Çok']]);
    // Başkası bu sırada değiştirdiyse ezilmez.
    await put(k.A, [line('Az', 9, { seenCritical: 3 })]).expect(409);
    await put(k.A, [line('Az', 8, { seenCritical: 8 })]).expect(200);
    const levels = async () => (await k.api(k.A).get(`/stock/products/${p.Az}/branch-levels`).expect(200)).body.branches.find((b: any) => b.branchId === k.A.branchId);
    expect(await levels()).toMatchObject({ criticalLevel: 8, maxLevel: 22 });
    await put(k.A, [line('Az', 9)]).expect(200);
    expect(await levels()).toMatchObject({ criticalLevel: 9, maxLevel: 22 });
    expect(await k.izler('stock.branch_levels_set')).toHaveLength(3);
  });

  it('merkezden gelen mal tedarikçinin süresiyle ölçülmez: talepten teslime geçen gün, talep yoksa şubeye gelen sevklerin aralığı', async () => {
    const depo2 = (await k.api(k.A).get('/stock/warehouses').expect(200)).body.items.find((w: any) => w.branchId === k.sube2).id;
    const peynir = async () => { const d = await advice(k.A, `&branchId=${k.sube2}`); return d.items.find((i: any) => i.name === 'Peynir'); };
    const send = async (n: number, name = 'Peynir') => (await k.api(k.A).post('/stock/transfers').send({ sourceWarehouseId: depo, targetWarehouseId: depo2, transferDate: ago(n), receiveNow: true, lines: [{ productId: p[name], unitId: kg, quantity: name === 'Peynir' ? 20 : 1 }] }).expect(201)).body.id as string;
    const sent = [await send(28), await send(21)];
    for (let n = 1; n <= 27; n += 1) await k.api(k.A).post('/stock/wastes').send({ warehouseId: depo2, wasteDate: ago(n), force: true, lines: [{ productId: p.Peynir, quantity: 2, unitId: kg, reasonId: skt }] }).expect(201);
    await k.db.query(`UPDATE stock_movements SET type = 'SALE' WHERE branch_id = $1 AND type = 'WASTE'`, [k.sube2]);
    expect((await advice(k.A, `&branchId=${k.sube2}`)).unknownBranches).toHaveLength(1); // satışı hiç gelmemiş
    await sales(k.sube2, 1, 28);
    expect(await peynir()).toBeUndefined(); // iki sevkten süre çıkmaz
    sent.push(await send(14), await send(7));
    expect(await peynir()).toMatchObject({ kind: 'LOW', source: 'TRANSFER', supplierName: null, waitKnown: true, waitDays: 7, waitBasis: 'ROUND', suggested: 16, suggestedMax: 30 });
    const ask = (ids: string[]) => k.db.query(
      `INSERT INTO stock_product_requests (id, account_id, document_no, business_id, branch_id, warehouse_id, supply_business_id, supply_branch_id, supply_warehouse_id, status, requested_by_name, transfer_id, created_at, updated_at)
       SELECT gen_random_uuid(), account_id, 'T-' || document_no, target_business_id, target_branch_id, target_warehouse_id, source_business_id, source_branch_id, source_warehouse_id, 'SHIPPED', 'Deneme', id, transfer_date - interval '14 hours', now() FROM stock_transfers WHERE id = ANY($1::uuid[])`, [ids]);
    // Her gün araç gelen şubede peynir haftada bir gönderilse de ertesi gün gelebilir.
    for (const n of [10, 9, 8, 6, 5]) await send(n, 'Yeni');
    expect(await peynir()).toMatchObject({ waitDays: 1, waitBasis: 'ROUND', suggested: 4 });
    await k.db.query(`UPDATE stock_transfers SET status = 'CANCELLED' WHERE target_branch_id = $1 AND NOT (id = ANY($2::uuid[]))`, [k.sube2, sent]);
    await k.db.query('UPDATE stock_transfers SET received_at = transfer_date + interval \'10 hours\' WHERE id = ANY($1::uuid[])', [sent]);
    // Talep var ama araç hep aynı gün geliyor: bir sonraki araç beklenir.
    await ask(sent);
    expect(await peynir()).toMatchObject({ kind: 'LOW', waitDays: 7, waitBasis: 'ASKED' });
    await k.db.query(`UPDATE stock_transfers SET status = 'RECEIVED' WHERE target_branch_id = $1`, [k.sube2]);
    expect(await peynir()).toMatchObject({ kind: 'LOW', waitDays: 1, waitBasis: 'ASKED', need: 2, suggested: 4, suggestedMax: null });
    await k.db.query('UPDATE stock_products SET archived_at = now() WHERE id = $1', [p.Peynir]);
  });

  it('satışları stoktan düşmeyen şubeye karışmaz; tek şubeli işletmede ürün kartına yazar', async () => {
    await k.db.query(`UPDATE branches SET archived_at = now() WHERE business_id = $1 AND id <> $2`, [k.A.businessId, k.A.branchId]);
    await put(k.A, [{ productId: p['Çok'], branchId: k.A.branchId, criticalLevel: 8 }]).expect(200);
    const card = (await k.api(k.A).get(`/stock/products/${p['Çok']}/branch-levels`).expect(200)).body;
    expect(card.product.criticalLevel).toBe(8);
    expect(card.branches[0].criticalLevel).toBeNull();
    expect((await advice()).items).toEqual([]);
    await put(k.A, [{ productId: p['Çok'], branchId: k.A.branchId, criticalLevel: 100 }]).expect(200);
    expect((await advice()).items).toHaveLength(1);
    // Satışı var, stoktan düşülmemiş: kullanım eksik görünür.
    await k.db.query('DELETE FROM stock_sale_syncs WHERE branch_id = $1 AND business_date > $2::date', [k.A.branchId, ago(6)]);
    expect(await advice()).toMatchObject({ items: [], unknownBranches: [expect.any(String)] });
    // Satışı hiç gelmeyen şube de bilinmiyordur.
    await k.db.query('DELETE FROM sales WHERE branch_id = $1', [k.A.branchId]);
    await k.db.query(`UPDATE stock_transfers SET status = 'CANCELLED' WHERE source_branch_id = $1`, [k.A.branchId]);
    expect(await advice()).toMatchObject({ items: [], unknownBranches: [expect.any(String)] });
  });
});
