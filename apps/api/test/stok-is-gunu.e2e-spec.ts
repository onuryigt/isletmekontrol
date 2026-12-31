/**
 * Stok belgesinin günü: gece yarısından sonra girilen zayi, sayım, giriş,
 * düzeltme ve transfer, satışla aynı kuralla şubenin süren iş gününe yazılır
 * (docs/sozlesme/stokta-is-gunu.md).
 */
import { merkezKit, type MerkezKit } from './merkez-kit';
import { zoneAt } from './saat-kit';

jest.setTimeout(120_000);

describe('stokta iş günü', () => {
  // Şubelerde yerel saat gece 01'dir; birinin günü 04.00'te, ötekinin gece yarısı döner.
  const zone = zoneAt(1);
  const bugun = zone.day(0), dun = zone.day(1);
  let k: MerkezKit;
  let gece: string, gunduz: string, kg: string, neden: string, un: string;

  beforeAll(async () => {
    k = await merkezKit('Gece Stok');
    const a = k.api(k.A);
    await a.put('/modules/STOCK').send({ enabled: true }).expect(200);
    await k.db.query('UPDATE branches SET timezone = $1, day_cutoff_hour = CASE WHEN id = $2 THEN 4 ELSE 0 END WHERE account_id = $3', [zone.name, k.A.branchId, k.A.accountId]);
    const list = (await a.get('/stock/warehouses').expect(200)).body;
    expect(list.branches.find((b: any) => b.id === k.A.branchId)).toMatchObject({ timezone: zone.name, dayShift: 240 });
    expect(list.branches.find((b: any) => b.id === k.sube2)).toMatchObject({ dayShift: 0 });
    gece = list.items.find((w: any) => w.branchId === k.A.branchId && w.isSales).id;
    gunduz = list.items.find((w: any) => w.branchId === k.sube2 && w.isSales).id;
    kg = (await a.get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'kg').id;
    neden = (await a.get('/stock/waste-reasons').query({ businessId: k.A.businessId }).expect(200)).body.items[0].id;
    const categoryId = (await a.post('/stock/categories').send({ businessId: k.A.businessId, name: 'Kuru gıda' }).expect(201)).body.id;
    un = (await a.post('/stock/products').send({ businessId: k.A.businessId, categoryId, name: 'Un', unitId: kg }).expect(201)).body.id;
  });
  afterAll(() => k?.kapat());

  const gunler = async (type: string, warehouseId: string) =>
    (await k.db.query("SELECT DISTINCT to_char(business_date, 'YYYY-MM-DD') AS d FROM stock_movements WHERE warehouse_id = $1 AND type::text = $2 ORDER BY 1", [warehouseId, type])).rows.map((r) => r.d);

  it('gün yazılmayan giriş, zayi, sayım ve düzeltme şubenin süren iş gününe düşer', async () => {
    const a = k.api(k.A);
    for (const [warehouseId, day] of [[gece, dun], [gunduz, bugun]] as const) {
      const entry = (await a.post('/stock/entries').send({ warehouseId, lines: [{ productId: un, quantity: 20, unitId: kg, unitPrice: 1000 }] }).expect(201)).body;
      expect(entry.entryDate).toBe(day);
      const waste = (await a.post('/stock/wastes').send({ warehouseId, lines: [{ productId: un, quantity: 2, unitId: kg, reasonId: neden }] }).expect(201)).body;
      expect(waste.items[0].wasteDate).toBe(day);
      expect(await gunler('WASTE', warehouseId)).toEqual([day]);
      const count = (await a.post('/stock/counts').send({ warehouseIds: [warehouseId], productIds: [un] }).expect(201)).body;
      expect((await a.get(`/stock/counts/${count.results[0].countId}`).expect(200)).body.countDate).toBe(day);
      await a.post('/stock/adjustments').send({ warehouseId, productId: un, newQuantity: 15, reasonCode: 'COUNT_DIFF', note: 'deneme' }).expect((r) => expect([200, 201]).toContain(r.status));
      expect(await gunler('ADJUSTMENT', warehouseId)).toEqual([day]);
    }
  });

  it('geri çağırmada sayım farkı ve imha, partinin şubesindeki iş gününe düşer', async () => {
    const a = k.api(k.A);
    const m = k.api(await k.davet('İşletme Yöneticisi', 'İkinci Yetkili', [{ businessId: k.A.businessId }]));
    const categoryId = (await a.post('/stock/categories').send({ businessId: k.A.businessId, name: 'Süt ürünü' }).expect(201)).body.id;
    const sut = (await a.post('/stock/products').send({ businessId: k.A.businessId, categoryId, name: 'Süt', unitId: kg, trackLots: true }).expect(201)).body.id;
    for (const warehouseId of [gece, gunduz]) await a.post('/stock/entries').send({ warehouseId, lines: [{ productId: sut, quantity: 10, unitId: kg, unitPrice: 1000, lotNo: 'L1' }] }).expect(201);
    const { id } = (await a.post('/stock/recalls').send({ businessId: k.A.businessId, productId: sut, lotNo: 'L1', source: 'INTERNAL', reason: 'İç kontrol' }).expect(201)).body.recall;
    const lots = (await k.db.query('SELECT id, warehouse_id FROM stock_lots WHERE product_id = $1', [sut])).rows;
    for (const lot of lots) await a.post(`/stock/recalls/${id}/counts`).send({ lotId: lot.id, countedQuantity: 9 }).expect(200);
    for (const { id: c } of (await k.db.query('SELECT id FROM stock_recall_counts WHERE recall_id = $1', [id])).rows) await m.post(`/stock/recalls/${id}/counts/${c}/confirm`).expect(200);
    await m.post(`/stock/recalls/${id}/close`).send({ disposition: 'WASTED' }).expect(201);
    const days = (await k.db.query("SELECT DISTINCT warehouse_id AS w, type::text AS t, to_char(business_date, 'YYYY-MM-DD') AS d FROM stock_movements WHERE product_id = $1 AND type::text IN ('WASTE', 'COUNT_CORRECTION')", [sut])).rows;
    expect(days).toHaveLength(4);
    for (const r of days) expect(r.d).toBe(r.w === gece ? dun : bugun);
  });

  it('elle yazılan gün korunur; takvimde bugün yazılabilir, yarın yazılamaz', async () => {
    const send = (wasteDate: string) => k.api(k.A).post('/stock/wastes').send({ warehouseId: gece, wasteDate, lines: [{ productId: un, quantity: 1, unitId: kg, reasonId: neden }] });
    expect((await send(bugun).expect(201)).body.items[0].wasteDate).toBe(bugun);
    expect((await send(zone.day(-1)).expect(400)).body.message).toBe('Tarih gelecekte olamaz.');
  });

  it('günü sonra dönen şube, önce dönen şubenin malını gönderimden önceki güne almaz', async () => {
    const a = k.api(k.A);
    const t = (await a.post('/stock/transfers').send({ sourceWarehouseId: gunduz, targetWarehouseId: gece, lines: [{ productId: un, quantity: 3, unitId: kg }], receiveNow: false, vatRate: 10 }).expect(201)).body;
    expect(t).toMatchObject({ transferDate: bugun, status: 'IN_TRANSIT' });
    await a.post(`/stock/transfers/${t.id}/receive`).send({}).expect((r) => expect([200, 201]).toContain(r.status));
    expect(await gunler('TRANSFER_IN', gece)).toEqual([bugun]);
  });

  it('satıştan düşüm gece açılınca süren iş gününden başlar', async () => {
    const s = await k.api(k.A).put('/stock/sale-deduction/settings').send({ businessId: k.A.businessId, saleDeduction: true, allowNegative: true, restockReturns: false }).expect(200);
    expect(s.body.deductSince).toBe(dun);
  });

  it('sipariş takvim günüyle verildiyse teslim, sipariş gününden önceye yazılmaz', async () => {
    const a = k.api(k.A);
    await a.put('/modules/FINANCE').send({ enabled: true }).expect(200);
    const p = (await a.post('/finance/parties').send({ businessId: k.A.businessId, name: 'Değirmen', isSupplier: true }).expect(201));
    const make = async (orderDate: string) => {
      const o = (await a.post('/purchasing/orders').send({ warehouseId: gece, supplierId: p.body.id, lines: [{ productId: un, quantity: 5, unitId: kg, unitPrice: 1000 }] }).expect(201)).body;
      await k.db.query("UPDATE purchase_orders SET status = 'APPROVED', approved_at = now(), order_date = $2 WHERE id = $1", [o.id, orderDate]);
      return (await a.get(`/purchasing/orders/${o.id}`).expect(200)).body;
    };
    for (const [orderDate, day] of [[bugun, bugun], [zone.day(3), dun]] as const) {
      const o = await make(orderDate);
      expect(o.receiptDay).toBe(day);
      const r = await a.post(`/purchasing/orders/${o.id}/receipts`).send({ lines: [{ orderLineId: o.lines[0].id, quantity: 5 }] });
      if (r.status >= 300) throw new Error(JSON.stringify(r.body));
      expect((await a.get(`/purchasing/orders/${o.id}`).expect(200)).body.receipts[0].receiptDate).toBe(day);
    }
  });
});
