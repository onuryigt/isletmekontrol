/** Rafta bekleyen para: çıkmayan ve çok uzun yetecek mal, şube önerisi, yoldaki sipariş, izin (docs/sozlesme/rafta-bekleyen-para.md). */
import { merkezKit, type Kisi, type MerkezKit } from './merkez-kit';
import { istDay } from './pos5-kit';

jest.setTimeout(120_000);

type Row = Record<string, any>;

describe('rafta bekleyen para', () => {
  let k: MerkezKit;
  let kg: string, category: string, depo: string, uzak: string, party: string, reason: string;
  let mudur: Kisi, personel: Kisi;
  const a = () => k.api(k.A);
  const make = async (path: string, body: object) => (await a().post(path).send(body).expect(201)).body.id as string;
  const card = (name: string) => make('/stock/products', { businessId: k.A.businessId, categoryId: category, name, unitId: kg });
  /** Son hareketi istenen güne (ve türe) taşır. */
  const move = (productId: string, back: number, type?: string) =>
    k.db.query(
      `UPDATE stock_movements SET business_date = $2::date, created_at = $2::date + interval '9 hours', type = COALESCE($3, type::text)::"StockMovementType"
       WHERE id = (SELECT id FROM stock_movements WHERE product_id = $1 ORDER BY created_at DESC LIMIT 1)`, [productId, istDay(back), type ?? null]);
  const enter = async (warehouseId: string, productId: string, quantity: number, back: number) => {
    await a().post('/stock/entries').send({ warehouseId, entryDate: istDay(0), confirmPriceDeviation: true, confirmOpenOrder: true, lines: [{ productId, quantity, unitId: kg, unitPrice: 1000 }] }).expect(201);
    await move(productId, back);
  };
  const use = async (warehouseId: string, productId: string, quantity: number, back: number, type = 'SALE') => {
    await a().post('/stock/wastes').send({ warehouseId, force: true, lines: [{ productId, quantity, unitId: kg, reasonId: reason }] }).expect(201);
    await move(productId, back, type);
  };
  const list = async (q: object = {}, who: { token: string } = k.A): Promise<Row> => (await k.api(who).get('/stock/levels/idle').query(q).expect(200)).body;
  const of = async (id: string, branchId = k.A.branchId) => (await list()).items.find((i: Row) => i.product.id === id && i.branch.id === branchId);

  beforeAll(async () => {
    k = await merkezKit('Raf');
    for (const m of ['STOCK', 'FINANCE']) await a().put(`/modules/${m}`).send({ enabled: true }).expect(200);
    kg = (await a().get('/stock/units').expect(200)).body.items.find((u: Row) => u.abbreviation === 'kg').id;
    category = await make('/stock/categories', { businessId: k.A.businessId, name: 'Deneme grubu' });
    const whs = (await a().get('/stock/warehouses').expect(200)).body.items as Row[];
    depo = whs.find((w) => w.branchId === k.A.branchId)!.id;
    uzak = whs.find((w) => w.branchId === k.sube2)!.id;
    party = await make('/finance/parties', { businessId: k.A.businessId, name: 'Toptan', isSupplier: true });
    reason = (await a().get('/stock/waste-reasons').query({ businessId: k.A.businessId }).expect(200)).body.items[0].id;
    mudur = await k.davet('Şube Müdürü', 'Kadıköy Müdürü', [{ branchId: k.sube2 }]);
    personel = await k.davet('Personel', 'Ali', [{ branchId: k.A.branchId }]);
  });
  afterAll(() => k?.kapat());

  let un: string;
  it('hiç çıkmayan, çıkması duran ve çok uzun yetecek mal ayrı söylenir; yeni gelen ve yetecek kadar olan söylenmez', async () => {
    expect(await list()).toEqual({ windowDays: 60, keepDays: 60, count: 0, value: 0, stockValue: 0, unknownBranches: [], items: [] });
    const hic = await card('Kestane püresi');
    await enter(depo, hic, 10, 100);
    const durdu = await card('Nar ekşisi');
    await enter(depo, durdu, 30, 120);
    await use(depo, durdu, 10, 90);
    un = await card('Un');
    await enter(depo, un, 260, 100);
    await use(depo, un, 60, 10);
    const yeni = await card('Yeni mal');
    await enter(depo, yeni, 50, 20);
    const olagan = await card('Şeker');
    await enter(depo, olagan, 130, 100);
    await use(depo, olagan, 60, 10);
    const ucuz = await card('Tuz');
    await enter(depo, ucuz, 4, 100);

    const d = await list();
    expect(d.items.map((i: Row) => [i.product.name, i.kind, i.lasts, i.excess, i.value])).toEqual([
      ['Un', 'SLOW', 200, 140, 140_000],
      ['Nar ekşisi', 'STOPPED', null, 20, 20_000],
      ['Kestane püresi', 'NEVER', null, 10, 10_000],
    ]);
    expect(d).toMatchObject({ count: 3, value: 170_000, stockValue: 354_000 });
    expect(d.items[1]).toMatchObject({ lastOut: istDay(90), lastIn: istDay(120), inRecipe: false, onOrder: null, moveTo: null, warehouse: { id: depo } });
  });

  it('zayi ve sayım eksiği de kullanımdır: fazla denmez', async () => {
    const deterjan = await card('Deterjan');
    await enter(depo, deterjan, 100, 100);
    await use(depo, deterjan, 30, 10, 'COUNT_CORRECTION');
    await use(depo, deterjan, 20, 5, 'WASTE');
    expect(await of(deterjan)).toBeUndefined();
  });

  it('malı kullanan şube ve yoldaki sipariş yazılır; hazırlanan sevkiyat düşülür', async () => {
    await enter(uzak, un, 70, 100);
    await use(uzak, un, 60, 10);
    // Kadıköy günde 1 kg kullanıyor, elinde 10 kg var: 30 günde 20 kg daha bitirir.
    expect((await of(un)).moveTo).toBeNull();
    await use(uzak, un, 5, 9);
    await enter(uzak, un, 55, 1);
    await use(uzak, un, 55, 8);
    expect((await of(un)).moveTo).toEqual({ branch: { id: k.sube2, name: expect.any(String) }, quantity: 55, perDay: 2 });
    const o = (await a().post('/purchasing/orders').send({ warehouseId: depo, supplierId: party, expectedDate: istDay(-2), lines: [{ productId: un, quantity: 25, unitId: kg, unitPrice: 1000 }] }).expect(201)).body;
    expect((await of(un)).onOrder).toBeNull();
    await a().post(`/purchasing/orders/${o.id}/approve`).expect(201);
    expect((await of(un)).onOrder).toEqual({ id: o.id, no: expect.any(String), quantity: 25 });
    const once = await of(un);
    // Tek şubeye bakılırken de öteki şube önerilir.
    expect((await list({ branchId: k.A.branchId })).items.find((i: Row) => i.product.id === un).moveTo).toEqual(once.moveTo);
    await a().post('/stock/transfers').send({ sourceWarehouseId: depo, targetWarehouseId: uzak, prepare: true, lines: [{ productId: un, quantity: 40, unitId: kg }] }).expect(201);
    const sonra = await of(un);
    expect(sonra.excess).toBe(once.excess - 40);
    expect(sonra.moveTo).toBeNull();
  });

  it('eksideki depo düşülür, yeni gelen mal beklemiş sayılmaz, hız malın durduğu günlere bölünür', async () => {
    const mutfak = await make('/stock/warehouses', { branchId: k.A.branchId, name: 'Mutfak' });
    const pirinc = await card('Pirinç');
    await enter(depo, pirinc, 1200, 100);
    expect(await of(pirinc)).toMatchObject({ quantity: 1200 });
    await use(mutfak, pirinc, 1100, 10);
    expect(await of(pirinc)).toBeUndefined();

    // Geçen kıştan kalan yok; dün yeni geldi.
    const salep = await card('Salep');
    await enter(depo, salep, 20, 200);
    await use(depo, salep, 20, 150);
    await enter(depo, salep, 20, 1);
    expect(await of(salep)).toBeUndefined();

    // Dipte az kalmışken yeni geldi ve satılmaya başladı.
    const tarcin = await card('Tarçın');
    await enter(depo, tarcin, 10, 200);
    await use(depo, tarcin, 9, 150);
    await enter(depo, tarcin, 200, 6);
    await use(depo, tarcin, 5, 2);
    expect(await of(tarcin)).toBeUndefined();

    // 20 gün önce yeniden geldi: günde 5 kg, 200 kg 40 gün yeter.
    const bulgur = await card('Bulgur');
    await enter(depo, bulgur, 5, 120);
    await use(depo, bulgur, 5, 100);
    await enter(depo, bulgur, 300, 19);
    await use(depo, bulgur, 100, 5);
    expect(await of(bulgur)).toBeUndefined();
  });

  it('girişi yazılmadığı için eksi görünen şubeye bitirebileceğinden çok önerilmez', async () => {
    const nohut = await card('Nohut');
    await enter(depo, nohut, 260, 100);
    await use(depo, nohut, 60, 10);
    await use(uzak, nohut, 120, 10);
    expect((await of(nohut)).moveTo).toMatchObject({ perDay: 2, quantity: 60 });
  });

  it('tarihi geçmiş partisi olan mal öteki şubeye önerilmez; faturayla stoğa giren sipariş yolda sayılmaz', async () => {
    const sut = await card('Süt tozu');
    await enter(depo, sut, 180, 100);
    await use(depo, sut, 60, 10);
    await enter(uzak, sut, 61, 100);
    await use(uzak, sut, 60, 10);
    expect((await of(sut)).moveTo).toMatchObject({ quantity: 29 });
    const lot = (day: string) => k.db.query(`INSERT INTO stock_lots (id, account_id, business_id, branch_id, warehouse_id, product_id, lot_no, expiry_date, received_quantity, remaining, source_type, updated_at) SELECT gen_random_uuid(), account_id, $3, branch_id, id, $2, 'P-' || $4, $4::date, 50, 50, 'STOCK_ENTRY', now() FROM stock_warehouses WHERE id = $1`, [depo, sut, k.A.businessId, day]);
    await lot(istDay(-20));
    // En yakın parti 20 gün sonra bitiyor: öteki şubenin 20 günde bitireceği kadar.
    expect((await of(sut)).moveTo).toMatchObject({ quantity: 19 });
    await lot(istDay(3));
    expect(await of(sut)).toMatchObject({ moveTo: null, expired: 50 });

    const o = (await a().post('/purchasing/orders').send({ warehouseId: depo, supplierId: party, expectedDate: istDay(-2), lines: [{ productId: sut, quantity: 25, unitId: kg, unitPrice: 1000 }] }).expect(201)).body;
    await a().post(`/purchasing/orders/${o.id}/approve`).expect(201);
    expect((await of(sut)).onOrder).toMatchObject({ quantity: 25 });
    const inv = (await a().post('/finance/invoices').send({ branchId: k.A.branchId, kind: 'PURCHASE', partyType: 'SUPPLIER', partyId: party, documentNo: 'SUT2027000000001', documentDate: istDay(0), stockWarehouseId: depo, lines: [{ productName: 'Süt tozu', quantity: 20, unit: 'Kg', unitPrice: 1000, vatRate: 1, stockProductId: sut, stockUnitId: kg }] }).expect(201)).body;
    await a().put(`/purchasing/invoices/${inv.id}/links`).send({ links: [{ invoiceLineId: inv.lines[0].id, orderLineId: o.lines[0].id, quantity: 20 }] }).expect(200);
    await a().post(`/finance/invoices/${inv.id}/approve`).send({ acknowledgePriceDeviation: true }).expect(200);
    expect((await of(sut)).onOrder).toMatchObject({ quantity: 5 });
  });

  it('satış günlerinin çoğu stoktan düşülmemiş şube listelenmez, adı yazılır', async () => {
    const source = (await k.db.query(`INSERT INTO sales_sources (id, account_id, business_id, kind, name, updated_at) SELECT gen_random_uuid(), account_id, id, 'FILE', 'Deneme', now() FROM businesses WHERE id = $1 RETURNING id, account_id`, [k.A.businessId])).rows[0];
    for (const back of [4, 3, 2]) {
      await k.db.query(`INSERT INTO sales (id, account_id, business_id, branch_id, source_id, external_id, sold_at, business_date, total, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6::date + interval '12 hours', $6::date, 100, now())`, [source.account_id, k.A.businessId, k.A.branchId, source.id, `s-${back}`, istDay(back)]);
    }
    const d = await list({ branchId: k.A.branchId });
    expect(d).toMatchObject({ items: [], count: 0, unknownBranches: [expect.any(String)] });
    await k.db.query(`INSERT INTO stock_sale_syncs (id, account_id, business_id, branch_id, sale_id, business_date, status, content_hash, insufficient_count) SELECT gen_random_uuid(), account_id, business_id, branch_id, id, business_date, 'PARTIAL', 'x', 1 FROM sales WHERE source_id = $1`, [source.id]);
    expect((await list({ branchId: k.A.branchId })).items.length).toBeGreaterThan(0);
  });

  it('şube müdürü yalnız kendi şubesini görür; stok izni olmayan göremez', async () => {
    const m = await list({}, mudur);
    expect(m.items.every((i: Row) => i.branch.id === k.sube2)).toBe(true);
    await k.api(mudur).get('/stock/levels/idle').query({ branchId: k.A.branchId }).expect(403);
    await k.api(personel).get('/stock/levels/idle').expect(403);
  });
});
