/**
 * Bir alış faturasının satırları birden çok siparişin satırına elle bağlanır.
 * Miktar aşılmaz, mal hangi sırayla işlenirse işlensin stoğa bir kez girer.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { posKit } from './pos-helpers';
import { codes, raceKit } from './yaris-kit';

jest.setTimeout(180_000);

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

describe('faturanın sipariş bağları', () => {
  let app: INestApplication;
  let db: Client;
  let holder: Client;
  let A: SignedUp;
  let depo: string;
  let un: string;
  let tuz: string;
  let kg: string;
  let g: string;
  let supplier: string;
  let no = 0;
  const { api, invite } = posKit(() => app, () => A);
  const kitApi = api;
  const { race, row } = raceKit(() => db, () => holder);
  /** Yalnız verilen izinlerle, verilen şubelerde çalışan kişi. */
  const staff = async (name: string, keys: string[], branchId: string) => {
    await api(A).post('/roles').send({ name, permissions: keys.map((permission) => ({ permission, scope: 'BRANCH' })) }).expect(201);
    return invite(name, [{ branchId }], name);
  };
  const level = async (productId = un) => Number((await db.query(`SELECT COALESCE(sum(quantity), 0) AS q FROM stock_levels WHERE warehouse_id = $1 AND product_id = $2`, [depo, productId])).rows[0].q);

  const order = async (quantity: number, line: object = {}, supplierId = supplier) => {
    const o = (await api(A).post('/purchasing/orders').send({ warehouseId: depo, supplierId, lines: [{ productId: un, unitId: kg, quantity, unitPrice: 1_000, ...line }] }).expect(201)).body;
    return (await api(A).post(`/purchasing/orders/${o.id}/approve`).expect(201)).body;
  };
  const receive = (o: any, quantity: number) => api(A).post(`/purchasing/orders/${o.id}/receipts`).send({ lines: [{ orderLineId: o.lines[0].id, quantity }] });
  const line = (quantity: number, extra: object = {}) => ({ productName: 'Un çuval', quantity, unit: 'Kg', unitPrice: 1_000, vatRate: 1, stockProductId: un, stockUnitId: kg, ...extra });
  const invoice = async (...lines: object[]) => {
    no += 1;
    const inv = (await api(A).post('/finance/invoices').send({ branchId: A.branchId, kind: 'PURCHASE', partyType: 'SUPPLIER', partyId: supplier, documentNo: `BAG2027${String(no).padStart(9, '0')}`, documentDate: today(), stockWarehouseId: depo, lines }).expect(201)).body;
    return { id: inv.id as string, lines: inv.lines as { id: string }[], documentNo: inv.documentNo as string };
  };
  const approve = (id: string) => api(A).post(`/finance/invoices/${id}/approve`).send({ acknowledgePriceDeviation: true });
  const unapprove = (id: string) => api(A).post(`/finance/invoices/${id}/unapprove`).send({ reason: 'Yanlış kayıt' });
  const link = (inv: { id: string }, links: object[], extra: object = {}) => api(A).put(`/purchasing/invoices/${inv.id}/links`).send({ links, ...extra });
  const to = (inv: { lines: { id: string }[] }, o: any, quantity: number, i = 0) => ({ invoiceLineId: inv.lines[i].id, orderLineId: o.lines[0].id, quantity });

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    holder = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    await holder.connect();
    A = await signup(app, 'Bağ');
    for (const m of ['STOCK', 'FINANCE']) await api(A).put(`/modules/${m}`).send({ enabled: true }).expect(200);
    const units = (await api(A).get('/stock/units').expect(200)).body.items;
    kg = units.find((u: any) => u.abbreviation === 'kg').id;
    g = units.find((u: any) => u.abbreviation === 'g').id;
    depo = (await api(A).get('/stock/warehouses').expect(200)).body.items[0].id;
    const categoryId = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Kuru gıda' }).expect(201)).body.id;
    const card = async (name: string) => (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId, name, unitId: kg }).expect(201)).body.id as string;
    un = await card('Un');
    tuz = await card('Tuz');
    supplier = (await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'Değirmen', isSupplier: true }).expect(201)).body.id;
  });
  afterEach(async () => {
    const r = await db.query(
      `SELECT l.id FROM stock_levels l WHERE l.account_id = $1 AND l.quantity <>
        COALESCE((SELECT sum(m.quantity) FROM stock_movements m WHERE m.warehouse_id = l.warehouse_id AND m.product_id = l.product_id), 0)`,
      [A.accountId],
    );
    expect(r.rowCount).toBe(0);
  });
  afterAll(async () => {
    await holder?.end();
    await db?.end();
    await app?.close();
  });

  it('bir fatura iki siparişe bölünür; teslim alınan mal onayda ikinci kez girmez, bağsız kalan girer', async () => {
    const before = await level();
    const [a, b] = [await order(6), await order(4)];
    await receive(a, 6).expect(201);
    await receive(b, 4).expect(201);
    const inv = await invoice(line(13));
    const meta = (await api(A).get('/purchasing/meta').expect(200)).body;
    expect(meta.acceptsInvoiceLinks).toBe(true);
    const view = (await api(A).get(`/purchasing/invoices/${inv.id}/links`).expect(200)).body;
    expect(view.lines).toEqual([expect.objectContaining({ quantity: 13, linkedQuantity: 0, remaining: 13, linkable: true, unit: 'kg' })]);
    expect(view.orders.find((o: any) => o.id === a.id).lines[0]).toMatchObject({ ordered: 6, received: 6, available: 6, linkedToOthers: 0 });
    const saved = (await link(inv, [to(inv, a, 6), to(inv, b, 4)], { revision: view.revision }).expect(200)).body;
    expect(saved.lines[0]).toMatchObject({ linkedQuantity: 10, remaining: 3 });
    expect(saved.links.map((l: any) => [l.orderNo, l.quantity])).toEqual(expect.arrayContaining([[a.no, 6], [b.no, 4]]));
    await approve(inv.id).expect(200);
    expect(await level()).toBe(before + 13);
    const o = (await api(A).get(`/purchasing/orders/${a.id}`).expect(200)).body;
    expect(o.invoiceLinks).toEqual([expect.objectContaining({ invoiceId: inv.id, documentNo: inv.documentNo, quantity: 6, unit: 'kg' })]);
    expect(o.can).toMatchObject({ match: false, cancelReceipt: false });
    const unmatched = (await api(A).get('/purchasing/orders').query({ status: 'UNMATCHED' }).expect(200)).body.items.map((x: any) => x.id);
    expect(unmatched).not.toContain(a.id);
    // Onay kalkıp geri verilince de aynı.
    await unapprove(inv.id).expect(200);
    expect(await level()).toBe(before + 10);
    await approve(inv.id).expect(200);
    expect(await level()).toBe(before + 13);
  });

  it('onaylı faturada bağlama fazla girişi geri alır; bağı kaldırmak uyarı ister', async () => {
    const before = await level();
    const o = await order(5);
    await receive(o, 5).expect(201);
    const inv = await invoice(line(5));
    await approve(inv.id).expect(200);
    expect(await level()).toBe(before + 10);
    expect((await link(inv, [to(inv, o, 5)]).expect(200)).body.stockRewritten).toBe(true);
    expect(await level()).toBe(before + 5);
    // Aynı bağ yeniden kaydedilince stok hareketi yazılmaz.
    expect((await link(inv, [to(inv, o, 5)]).expect(200)).body.stockRewritten).toBe(false);
    expect((await link(inv, []).expect(409)).body.code).toBe('UNLINK_STOCK_WARNING');
    expect(await level()).toBe(before + 5);
    await link(inv, [], { confirm: true }).expect(200);
    expect(await level()).toBe(before + 10);
  });

  it('önce fatura onaylanırsa sonraki teslim yalnız bağsız miktarı stoğa yazar', async () => {
    const before = await level();
    const o = await order(10);
    const inv = await invoice(line(6));
    await link(inv, [to(inv, o, 6)]).expect(200);
    await approve(inv.id).expect(200);
    expect(await level()).toBe(before + 6);
    const first = (await receive(o, 4).expect(201)).body;
    expect(first.receipt).toMatchObject({ stockEntryId: null, stockSkipped: true });
    expect(await level()).toBe(before + 6);
    const second = (await receive(o, 6).expect(201)).body;
    expect(second.receipt.stockSkipped).toBe(false);
    expect(await level()).toBe(before + 10);
    // Kalan 4 başka faturayla gelir: mal teslimle girdi, yeniden girmez.
    const rest = await invoice(line(4));
    await link(rest, [to(rest, o, 4)]).expect(200);
    await approve(rest.id).expect(200);
    expect(await level()).toBe(before + 10);
    // İlk faturanın onayı kalkıp geri verilince yalnız teslimin atladığı miktar döner.
    await unapprove(inv.id).expect(200);
    expect(await level()).toBe(before + 4);
    await approve(inv.id).expect(200);
    expect(await level()).toBe(before + 10);
  });

  it('miktar aşımı reddedilir: fatura satırında, sipariş satırında ve başka faturayla birlikte', async () => {
    const o = await order(5);
    const inv = await invoice(line(4), line(8));
    const over = (await link(inv, [to(inv, o, 5)]).expect(400)).body;
    expect(over).toMatchObject({ code: 'LINK_QUANTITY_EXCEEDED', side: 'INVOICE', limit: 4, requested: 5 });
    const byOrder = (await link(inv, [to(inv, o, 4), to(inv, o, 2, 1)]).expect(400)).body;
    expect(byOrder).toMatchObject({ code: 'LINK_QUANTITY_EXCEEDED', side: 'ORDER', limit: 5, requested: 6 });
    await link(inv, [to(inv, o, 4)]).expect(200);
    const second = await invoice(line(9));
    expect((await link(second, [to(second, o, 2)]).expect(400)).body).toMatchObject({ code: 'LINK_QUANTITY_EXCEEDED', limit: 1 });
    // Eksikle kapanan siparişte yalnız teslim alınan kadarı bağlanır.
    const closed = await order(5);
    await receive(closed, 2).expect(201);
    await api(A).post(`/purchasing/orders/${closed.id}/close`).send({ reason: 'Kalanı gelmeyecek' }).expect(201);
    expect((await link(second, [to(second, closed, 3)]).expect(400)).body.limit).toBe(2);
    await link(second, [to(second, closed, 2)]).expect(200);
  });

  it('iki fatura aynı anda aynı sipariş satırına bağlanamaz', async () => {
    const o = await order(5);
    const [x, y] = [await invoice(line(5)), await invoice(line(5))];
    const r = await race(row('purchase_orders', o.id), () => link(x, [to(x, o, 5)]), () => link(y, [to(y, o, 5)]));
    expect(codes(r).sort()).toEqual([200, 400]);
  });

  it('teslim ile fatura onayı aynı anda: mal bir kez girer', async () => {
    const before = await level();
    const o = await order(5);
    const inv = await invoice(line(5));
    await link(inv, [to(inv, o, 5)]).expect(200);
    const r = await race(row('purchase_orders', o.id), () => receive(o, 5), () => approve(inv.id));
    expect(codes(r)).toEqual([201, 200]);
    expect(await level()).toBe(before + 5);
  });

  it('gramla kesilen fatura kilogramla verilen siparişe bağlanır; fiyat farkı not ister', async () => {
    const before = await level();
    const o = await order(2);
    await receive(o, 2).expect(201);
    const inv = await invoice(line(2_000, { stockUnitId: g, unitPrice: 1.5, unit: 'g' }));
    const r = (await link(inv, [to(inv, o, 2_000)]).expect(400)).body;
    expect(r).toMatchObject({ code: 'DIFF_NOTE_REQUIRED', differences: [{ priceDiffPermille: 500 }] });
    await link(inv, [to(inv, o, 2_000)], { note: 'Zam geldi' }).expect(200);
    await approve(inv.id).expect(200);
    expect(await level()).toBe(before + 2);
  });

  it('taslağı düzeltince bağ yeni kaleme taşınır; bağlı kalem silinemez, tedarikçi değişemez', async () => {
    const before = await level();
    const o = await order(5);
    await receive(o, 5).expect(201);
    const inv = await invoice(line(5));
    await link(inv, [to(inv, o, 5)]).expect(200);
    const put = (body: object) => api(A).patch(`/finance/invoices/${inv.id}`).send(body);
    await put({ lines: [line(1, { productName: 'Tuz', stockProductId: tuz }), line(5)] }).expect(200);
    const after = (await api(A).get(`/purchasing/invoices/${inv.id}/links`).expect(200)).body;
    expect(after.lines.map((l: any) => l.linkedQuantity)).toEqual([0, 5]);
    expect((await put({ lines: [line(4)] }).expect(409)).body.code).toBe('INVOICE_LINES_LINKED');
    const other = (await api(A).post('/finance/parties').send({ businessId: A.businessId, name: `Öteki ${no}`, isSupplier: true }).expect(201)).body.id;
    expect((await put({ partyId: other }).expect(409)).body.code).toBe('INVOICE_LINES_LINKED');
    await approve(inv.id).expect(200);
    expect(await level()).toBe(before + 5);
    // İptal edilen fatura siparişte yer tutmaz.
    await api(A).post(`/finance/invoices/${inv.id}/cancel`).send({ reason: 'Yanlış fatura' }).expect(200);
    const next = await invoice(line(5));
    await link(next, [to(next, o, 5)]).expect(200);
  });

  it('bütün eşleme ile satır bağı birlikte kurulmaz; bağlı siparişin teslimi geri alınmaz; eski sürüm 409', async () => {
    const o = await order(5);
    const receiptId = (await receive(o, 5).expect(201)).body.receipt.id;
    const [x, y] = [await invoice(line(5)), await invoice(line(5))];
    const m = (await api(A).post(`/purchasing/orders/${o.id}/matches`).send({ invoiceId: x.id }).expect(201)).body.match.id;
    expect((await link(x, [to(x, o, 5)]).expect(409)).body.code).toBe('WHOLE_MATCH_EXISTS');
    expect((await link(y, [to(y, o, 5)]).expect(409)).body.code).toBe('WHOLE_MATCH_EXISTS');
    await api(A).delete(`/purchasing/matches/${m}`).query({ confirm: true }).expect(200);
    // Stok korumalı faturada bağsız kalan miktar ikinci kez girebilir: sorulur.
    expect((await link(x, [to(x, o, 3)]).expect(409)).body.code).toBe('UNLINK_STOCK_WARNING');
    await link(x, [to(x, o, 5)]).expect(200);
    expect((await api(A).post(`/purchasing/orders/${o.id}/matches`).send({ invoiceId: y.id }).expect(409)).body.code).toBe('LINE_LINKS_EXIST');
    await api(A).post(`/purchasing/receipts/${receiptId}/cancel`).send({ reason: 'Yanlış kayıt' }).expect(409);
    await link(x, [], { revision: 'none' }).expect(409);
  });

  const cancelInvoice = (id: string) => api(A).post(`/finance/invoices/${id}/cancel`).send({ reason: 'Yanlış fatura' });
  const cancelReceipt = (id: string) => api(A).post(`/purchasing/receipts/${id}/cancel`).send({ reason: 'Yanlış teslim' });
  /** Önce fatura onaylanır, sonra mal gelir: teslim stoğa yazmaz. */
  const stockedByInvoice = async (ordered: number, invoiced: number, received: number) => {
    const o = await order(ordered);
    const inv = await invoice(line(invoiced));
    await link(inv, [to(inv, o, invoiced)]).expect(200);
    await approve(inv.id).expect(200);
    const receipt = (await receive(o, received).expect(201)).body.receipt;
    return { o, inv, receiptId: receipt.id as string };
  };

  it('teslimin atladığı mal, bağlı fatura iptal edilince stokta kalır; yeni fatura ikinci kez sokmaz, teslim geri alınınca çıkar', async () => {
    const before = await level();
    const { o, inv, receiptId } = await stockedByInvoice(10, 6, 4);
    expect(await level()).toBe(before + 6);
    await cancelInvoice(inv.id).expect(200);
    // 4 kg depoda duruyor: faturanın 6'sı çıkar, teslimin 4'ü yazılır.
    expect(await level()).toBe(before + 4);
    const entry = (await db.query(`SELECT e.* FROM purchase_receipts r JOIN stock_entries e ON e.id = r.stock_entry_id WHERE r.id = $1`, [receiptId])).rows[0];
    expect(entry).toMatchObject({ status: 'ACTIVE', invoice_id: null, supplier_id: supplier, total_amount: 4_000 });
    const second = await invoice(line(10));
    await link(second, [to(second, o, 10)]).expect(200);
    await approve(second.id).expect(200);
    expect(await level()).toBe(before + 4);
    await receive(o, 6).expect(201);
    expect(await level()).toBe(before + 10);
    await cancelInvoice(second.id).expect(200);
    expect(await level()).toBe(before + 10);
    await cancelReceipt(receiptId).expect(201);
    expect(await level()).toBe(before + 6);
  });

  it('onayı kalkan fatura silinince de teslim alınan mal stoğa yazılır', async () => {
    const before = await level();
    const { inv } = await stockedByInvoice(5, 5, 5);
    await unapprove(inv.id).expect(200);
    await api(A).delete(`/finance/invoices/${inv.id}`).expect((r) => expect(r.status).toBeLessThan(300));
    expect(await level()).toBe(before + 5);
  });

  it('onaylı faturanın bağı kalkınca ya da başka siparişe taşınınca teslim alınan mal ayrıca yazılır', async () => {
    const before = await level();
    const a = await stockedByInvoice(5, 5, 5);
    // Fatura bu siparişin değilmiş: faturanın malı da siparişin malı da depoda.
    await link(a.inv, [], { confirm: true }).expect(200);
    expect(await level()).toBe(before + 10);
    const b = await stockedByInvoice(3, 3, 2);
    const other = await order(3);
    await link(b.inv, [to(b.inv, other, 3)], { confirm: true }).expect(200);
    expect(await level()).toBe(before + 15);
    await receive(other, 3).expect(201);
    expect(await level()).toBe(before + 15);
  });

  it('kısmen yazılmış teslimde eksik kalan miktar tamamlanır; teslim geri alınınca ikisi de çıkar', async () => {
    const before = await level();
    const { o, inv, receiptId } = await stockedByInvoice(10, 6, 10);
    expect(await level()).toBe(before + 10);
    await cancelInvoice(inv.id).expect(200);
    expect(await level()).toBe(before + 10);
    expect((await api(A).get(`/purchasing/orders/${o.id}`).expect(200)).body.lines[0].receivedQuantity).toBe(10);
    await cancelReceipt(receiptId).expect(201);
    expect(await level()).toBe(before);
  });

  it('bütün eşleme: fatura iptal edilince, eşleme korumasız kalkınca ve korumalı fatura sonradan iptal edilince mal stokta kalır', async () => {
    const before = await level();
    const whole = async (ordered: number, received: number) => {
      const o = await order(ordered);
      const inv = await invoice(line(ordered));
      const match = (await api(A).post(`/purchasing/orders/${o.id}/matches`).send({ invoiceId: inv.id }).expect(201)).body.match.id as string;
      await approve(inv.id).expect(200);
      expect((await receive(o, received).expect(201)).body.receipt).toMatchObject({ stockEntryId: null, stockSkipped: true });
      return { o, inv, match };
    };
    const a = await whole(4, 4);
    await cancelInvoice(a.inv.id).expect(200);
    expect(await level()).toBe(before + 4);
    const b = await whole(3, 3);
    await api(A).delete(`/purchasing/matches/${b.match}`).query({ confirm: 1, stock: 'RELEASE' }).expect(200);
    expect(await level()).toBe(before + 4 + 6);
    // Koru: fatura bu siparişin; kalan teslim de stoğa ikinci kez yazılmaz.
    const c = await whole(6, 4);
    const kept = (await api(A).delete(`/purchasing/matches/${c.match}`).query({ confirm: 1, stock: 'KEEP' }).expect(200)).body;
    expect(kept.stockGuard).toBe(true);
    expect(await level()).toBe(before + 10 + 6);
    await receive(c.o, 1).expect(201);
    expect(await level()).toBe(before + 10 + 6);
    await cancelInvoice(c.inv.id).expect(200);
    expect(await level()).toBe(before + 10 + 5);
  });

  it('bütün eşlemede onay kalkıkken gelen teslim, yeniden onayda önceki teslimi eksik bırakmaz', async () => {
    const before = await level();
    const o = await order(10);
    const inv = await invoice(line(10));
    await api(A).post(`/purchasing/orders/${o.id}/matches`).send({ invoiceId: inv.id }).expect(201);
    await approve(inv.id).expect(200);
    await receive(o, 4).expect(201);
    await unapprove(inv.id).expect(200);
    await receive(o, 6).expect(201);
    await approve(inv.id).expect(200);
    expect(await level()).toBe(before + 10);
  });

  it('Stok modülü kapalıyken iptal edilen faturanın da teslim alınmış malı stokta kalır', async () => {
    const before = await level();
    const { inv } = await stockedByInvoice(3, 3, 3);
    await api(A).put('/modules/STOCK').send({ enabled: false }).expect(200);
    try {
      await cancelInvoice(inv.id).expect(200);
    } finally {
      await api(A).put('/modules/STOCK').send({ enabled: true }).expect(200);
    }
    expect(await level()).toBe(before + 3);
  });

  it('stok biriminde sıfıra inen atlanmış miktar fatura iptalini engellemez', async () => {
    const o = await order(1, { unitId: g, unitPrice: 1 });
    const inv = await invoice(line(1));
    await api(A).post(`/purchasing/orders/${o.id}/matches`).send({ invoiceId: inv.id, note: 'Fark' }).expect(201);
    await approve(inv.id).expect(200);
    await receive(o, 0.01).expect(201);
    await cancelInvoice(inv.id).expect(200);
  });

  it('arşivlenen kartın teslimi fatura iptalini engellemez', async () => {
    const o = await order(2, { productId: tuz });
    const inv = await invoice(line(2, { stockProductId: tuz, productName: 'Tuz' }));
    await link(inv, [to(inv, o, 2)]).expect(200);
    await approve(inv.id).expect(200);
    await receive(o, 2).expect(201);
    await db.query(`UPDATE stock_products SET archived_at = now() WHERE id = $1`, [tuz]);
    await cancelInvoice(inv.id).expect(200);
    expect(await level(tuz)).toBe(2);
    await db.query(`UPDATE stock_products SET archived_at = NULL WHERE id = $1`, [tuz]);
  });

  it('yetki: izinsiz rol, başka şubenin yöneticisi ve başka işletme bağ kuramaz', async () => {
    const o = await order(5);
    const inv = await invoice(line(5));
    const body = { links: [to(inv, o, 5)] };
    const waiter = await staff('Bağ Garson', [], A.branchId);
    const second = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'İkinci' }).expect(201)).body.id;
    const other = await staff('Bağ Şube', ['STOCK_VIEW', 'STOCK_ENTRY', 'STOCK_MANAGE'], second);
    const B = await signup(app, 'Bağ Yabancı');
    for (const m of ['STOCK', 'FINANCE']) await api(B, B).put(`/modules/${m}`).send({ enabled: true }).expect(200);
    for (const [who, code] of [[waiter, 403], [other, 403], [B, 404]] as const) {
      const api = (p: { token: string }) => kitApi(p, p === B ? B : A);
      await api(who as SignedUp).get(`/purchasing/invoices/${inv.id}/links`).expect(code);
      await api(who as SignedUp).put(`/purchasing/invoices/${inv.id}/links`).send(body).expect(code);
    }
    // Faturanın şubesinde yetkili ama siparişin şubesinde değil.
    const depo2 = (await api(A).get('/stock/warehouses').expect(200)).body.items.find((w: any) => w.branch?.id === second || w.branchId === second)?.id;
    expect(depo2).toBeTruthy();
    const far = (await api(A).post('/purchasing/orders').send({ warehouseId: depo2, supplierId: supplier, lines: [{ productId: un, unitId: kg, quantity: 5, unitPrice: 1_000 }] }).expect(201)).body;
    await api(A).post(`/purchasing/orders/${far.id}/approve`).expect(201);
    const near = await staff('Bağ Yakın', ['STOCK_VIEW', 'STOCK_ENTRY', 'STOCK_MANAGE'], A.branchId);
    await api(near).put(`/purchasing/invoices/${inv.id}/links`).send({ links: [to(inv, far, 5)] }).expect(404);
    await api(near).put(`/purchasing/invoices/${inv.id}/links`).send(body).expect(200);
    // Kişinin görmediği siparişe bağlı faturanın bağları silinemez.
    await link(inv, [to(inv, far, 5)]).expect(200);
    const seen = (await api(near).get(`/purchasing/invoices/${inv.id}/links`).expect(200)).body;
    expect(seen.hasHiddenLinks).toBe(true);
    await api(near).put(`/purchasing/invoices/${inv.id}/links`).send({ links: [] }).expect(403);
    const rls = await db.query(`SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = 'purchase_invoice_line_links'`);
    expect(rls.rows[0]).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
  });
});
