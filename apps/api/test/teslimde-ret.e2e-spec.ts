/**
 * Teslimde geri çevrilen mal: stoğa girmez, sipariş açık kalır, yinelenen istek
 * ikinci kayıt açmaz; tamamı geri çevrilen malın faturası stoğa sokmaz ve
 * tedarikçi karnesi oranı, tutarı, nedenleri ve son teslimatları gösterir.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { as, createTestApp, signup, SignedUp, testEnv } from './helpers';

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

describe('teslimde geri çevrilen mal', () => {
  let app: INestApplication, db: Client, A: SignedUp, B: SignedUp, depo: string, arka: string, kg: string, cat: string, supplier: string, no = 0;
  const api = (p = A) => as(app, p.token, p.accountId);
  const level = async (productId: string, warehouse = depo) => (await db.query('SELECT COALESCE(sum(quantity),0)::float8 AS q FROM stock_levels WHERE warehouse_id = $1 AND product_id = $2', [warehouse, productId])).rows[0].q as number;
  const product = async (name: string) => (await api().post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name, unitId: kg }).expect(201)).body.id as string;
  const order = async (productId: string, quantity = 10, supplierId = supplier) => {
    const o = (await api().post('/purchasing/orders').send({ warehouseId: depo, supplierId, lines: [{ productId, unitId: kg, quantity, unitPrice: 1_000 }] }).expect(201)).body;
    await api().post(`/purchasing/orders/${o.id}/approve`).expect(201);
    return { id: o.id as string, line: o.lines[0].id as string };
  };
  const receive = (id: string, line: object, receiptCount?: number) => api().post(`/purchasing/orders/${id}/receipts`).send({ ...(receiptCount !== undefined && { receiptCount }), lines: [line] });
  const invoice = async (productId: string, quantity: number, unitPrice = 1_000, documentDate = today(), { second, warehouse = depo }: { second?: number; warehouse?: string } = {}) =>
    (await api().post('/finance/invoices').send({ branchId: A.branchId, kind: 'PURCHASE', partyType: 'SUPPLIER', partyId: supplier, documentNo: `RET2027${String(++no).padStart(9, '0')}`, documentDate, stockWarehouseId: warehouse,
      lines: [quantity, ...(second ? [second] : [])].map((n) => ({ productName: 'Kalem', quantity: n, unit: 'Kg', unitPrice, vatRate: 1, stockProductId: productId, stockUnitId: kg })) }).expect(201)).body.id as string;
  const newSupplier = async (name: string) => (await api().post('/finance/parties').send({ businessId: A.businessId, name, isSupplier: true }).expect(201)).body.id as string;
  const card = async (id = supplier) => (await api().get(`/purchasing/scorecard/${id}`).expect(200)).body;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Ret Kafe'); B = await signup(app, 'Komşu Ret');
    await api(B).put('/modules/STOCK').send({ enabled: true }).expect(200);
    for (const m of ['STOCK', 'FINANCE']) await api().put('/modules/' + m).send({ enabled: true }).expect(200);
    kg = (await api().get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'kg').id;
    depo = (await api().get('/stock/warehouses').expect(200)).body.items.find((w: any) => w.isSales).id;
    arka = (await api().post('/stock/warehouses').send({ branchId: A.branchId, name: 'Arka depo' }).expect(201)).body.id;
    cat = (await api().post('/stock/categories').send({ businessId: A.businessId, name: 'Sebze' }).expect(201)).body.id;
    supplier = await newSupplier('Hal Toptan');
  });
  afterAll(async () => { await db.end(); await app.close(); });

  it('bozuk miktar stoğa girmez, sipariş eksik kalır; neden ve teslim sayısı zorunlu', async () => {
    const p = await product('Domates'), o = await order(p);
    await receive(o.id, { orderLineId: o.line, quantity: 8, rejectedQuantity: 2 }, 0).expect(400);
    await receive(o.id, { orderLineId: o.line, quantity: 8, rejectReason: 'DAMAGED' }, 0).expect(400);
    await receive(o.id, { orderLineId: o.line, quantity: 8, rejectedQuantity: 2, rejectReason: 'DAMAGED' }).expect(400);
    await receive(o.id, { orderLineId: o.line, quantity: 8, rejectedQuantity: 2, rejectReason: 'BASKA' }, 0).expect(400);
    const r = (await receive(o.id, { orderLineId: o.line, quantity: 8, rejectedQuantity: 2, rejectReason: 'DAMAGED' }, 0).expect(201)).body;
    expect(r).toMatchObject({ status: 'PARTIAL', receivedAmount: 8_000, lines: [{ receivedQuantity: 8, remaining: 2 }], receipts: [{ lines: [{ quantity: 8, rejectedQuantity: 2, rejectReason: 'DAMAGED' }] }], receipt: { stockSkipped: false, rejectedRemoved: [] } });
    expect(await level(p)).toBe(8);
    await receive(o.id, { orderLineId: o.line, quantity: 0, rejectedQuantity: 2, rejectReason: 'DAMAGED' }, 0).expect(409);
    expect((await api().get('/purchasing/meta').expect(200)).body.acceptsRejected).toBe(true);
  });

  it('tamamı geri çevrilen mal: çift istek tek kayıt; faturası onaylanınca stoğa girmez; yenisi teslim alınınca girer', async () => {
    const p = await product('Biber'), o = await order(p);
    const all = { orderLineId: o.line, quantity: 0, rejectedQuantity: 10, rejectReason: 'EXPIRED' };
    const both = await Promise.all([receive(o.id, all, 0), receive(o.id, all, 0)]);
    expect(both.map((x) => x.status).sort()).toEqual([201, 409]);
    const ok = both.find((x) => x.status === 201)!.body;
    expect(ok).toMatchObject({ status: 'APPROVED', receipt: { stockEntryId: null, stockSkipped: false, rejectedRemoved: [] } });
    const inv = await invoice(p, 10);
    await api().post(`/purchasing/orders/${o.id}/matches`).send({ invoiceId: inv, note: 'Mal geri çevrildi' }).expect(201);
    await api().post(`/finance/invoices/${inv}/approve`).expect(200);
    expect(await level(p)).toBe(0);
    const again = (await receive(o.id, { orderLineId: o.line, quantity: 10 }, 1).expect(201)).body;
    expect(again).toMatchObject({ status: 'RECEIVED', receipt: { stockSkipped: false } });
    expect(await level(p)).toBe(10);
  });

  it('satıra bağlı fatura da geri çevrilen malı stoğa sokmaz', async () => {
    const p = await product('Patlıcan'), o = await order(p);
    await receive(o.id, { orderLineId: o.line, quantity: 0, rejectedQuantity: 10, rejectReason: 'QUALITY' }, 0).expect(201);
    const inv = await invoice(p, 10);
    const line = (await db.query('SELECT id FROM ledger_invoice_lines WHERE invoice_id = $1', [inv])).rows[0].id;
    await api().put(`/purchasing/invoices/${inv}/links`).send({ links: [{ invoiceLineId: line, orderLineId: o.line, quantity: 10 }], note: 'Mal geri çevrildi' }).expect(200);
    await api().post(`/finance/invoices/${inv}/approve`).expect(200);
    expect(await level(p)).toBe(0);
  });

  /** Faturayı siparişe satır satır bağlar. */
  const link = async (inv: string, line: string, quantity: number, body: object = {}) => {
    const l = (await db.query('SELECT id FROM ledger_invoice_lines WHERE invoice_id = $1', [inv])).rows[0].id;
    return api().put(`/purchasing/invoices/${inv}/links`).send({ links: quantity ? [{ invoiceLineId: l, orderLineId: line, quantity }] : [], note: 'Fark biliniyor', ...body });
  };
  const approve = (inv: string) => api().post(`/finance/invoices/${inv}/approve`).send({ acknowledgePriceDeviation: true }).expect(200);
  const unapprove = (inv: string) => api().post(`/finance/invoices/${inv}/unapprove`).send({ reason: 'Yanlış onay' }).expect(200);
  const match = (id: string, inv: string) => api().post(`/purchasing/orders/${id}/matches`).send({ invoiceId: inv, note: 'Fark biliniyor' }).expect(201);
  const reject = (line: string, quantity: number, rejectedQuantity: number) => ({ orderLineId: line, quantity, rejectedQuantity, rejectReason: 'DAMAGED' });

  it.each(['bütün', 'satır'])('mal faturayla girmişse geri çevrilen stoktan düşer, yerine gelen girer, onay kalkıp dönse de stok doğru kalır (%s)', async (how) => {
    const p = await product(`Kabak ${how}`), o = await order(p), inv = await invoice(p, 10);
    if (how === 'satır') expect((await link(inv, o.line, 10)).status).toBe(200);
    await approve(inv);
    if (how === 'bütün') await match(o.id, inv);
    expect(await level(p)).toBe(10);
    const r = (await receive(o.id, reject(o.line, 7, 3), 0).expect(201)).body;
    expect(r.receipt).toMatchObject({ stockEntryId: null, stockSkipped: true, rejectedRemoved: [{ orderLineId: o.line, quantity: 3 }] });
    expect(await level(p)).toBe(7);
    // Taslağa dönen faturanın malı yeniden onaya kadar stokta görünmez; geri çevrilen eksiye düşürmez.
    await unapprove(inv);
    expect(await level(p)).toBe(0);
    await approve(inv);
    expect(await level(p)).toBe(7);
    expect((await receive(o.id, { orderLineId: o.line, quantity: 3 }, 1).expect(201)).body.receipt).toMatchObject({ stockSkipped: false });
    expect(await level(p)).toBe(10);
  });

  it('tamamı geri çevrilen mal düşer; teslim geri alınınca mal geri konur', async () => {
    const p = await product('Marul'), o = await order(p), inv = await invoice(p, 10);
    await approve(inv); const m = await match(o.id, inv);
    const r = (await receive(o.id, reject(o.line, 0, 10), 0).expect(201)).body;
    expect(await level(p)).toBe(0);
    await api().delete(`/purchasing/matches/${m.body.matches[0].id}`).query({ confirm: 1, stock: 'KEEP' }).expect(200);
    expect(await level(p)).toBe(0);
    await api().post(`/purchasing/receipts/${r.receipt.id}/cancel`).send({ reason: 'Yanlış giriş' }).expect(201);
    expect(await level(p)).toBe(10);

    const q = await product('Tere'), x = await order(q), all = await invoice(q, 10);
    await approve(all); await match(x.id, all);
    await receive(x.id, reject(x.line, 0, 10), 0).expect(201);
    await unapprove(all); expect(await level(q)).toBe(0);
    await approve(all); expect(await level(q)).toBe(0);
  });

  const refund = async (inv: string, quantity: number) => {
    const [line] = (await db.query('SELECT id FROM ledger_invoice_lines WHERE invoice_id = $1', [inv])).rows;
    const r = (await api().post(`/finance/invoices/${inv}/returns`).send({ documentNo: `IADE${++no}`, documentDate: today(), lines: [{ lineId: line.id, quantity }] }).expect(201)).body.id as string;
    await approve(r);
    return r;
  };

  it.each(['bütün', 'satır'])('geri çevrilen malın iade faturası stoktan ikinci kez düşmez, fazlası düşer (%s)', async (how) => {
    // Mal faturayla girdi, 3 kilosu geri çevrildi.
    const p = await product(`Kiraz ${how}`), o = await order(p), inv = await invoice(p, 10);
    if (how === 'satır') expect((await link(inv, o.line, 10)).status).toBe(200);
    await approve(inv);
    if (how === 'bütün') await match(o.id, inv);
    await receive(o.id, reject(o.line, 7, 3), 0).expect(201);
    expect(await level(p)).toBe(7);
    await refund(inv, 2);
    expect(await level(p)).toBe(7);
    const more = await refund(inv, 3);
    expect(await level(p)).toBe(5);
    await unapprove(more);
    expect(await level(p)).toBe(7);
    await approve(more);
    expect(await level(p)).toBe(5);
    await refund(inv, 5);
    expect(await level(p)).toBe(0);

    // Mal teslimle girdi, fatura sonra geldi.
    const q = await product(`Vişne ${how}`), x = await order(q), late = await invoice(q, 10);
    await receive(x.id, reject(x.line, 7, 3), 0).expect(201);
    if (how === 'satır') expect((await link(late, x.line, 10)).status).toBe(200);
    else await match(x.id, late);
    await approve(late);
    const before = await level(q);
    await refund(late, 3);
    expect(await level(q)).toBe(before);
    await refund(late, 1);
    expect(await level(q)).toBe(before - 1);
  });

  it('geri çevrilenin yerine yenisi geldiyse iade faturası stoktan düşer', async () => {
    const p = await product('Dut'), o = await order(p), inv = await invoice(p, 10);
    await approve(inv); await match(o.id, inv);
    await receive(o.id, reject(o.line, 7, 3), 0).expect(201);
    await receive(o.id, { orderLineId: o.line, quantity: 3 }, 1).expect(201);
    expect(await level(p)).toBe(10);
    await refund(inv, 2);
    expect(await level(p)).toBe(8);
  });

  it('ikinci fatura geri çevrilen malı stoğa sokmaz', async () => {
    const p = await product('Havuç'), o = await order(p), first = await invoice(p, 7), second = await invoice(p, 3);
    expect((await link(first, o.line, 7)).status).toBe(200);
    await approve(first);
    expect((await receive(o.id, reject(o.line, 7, 3), 0).expect(201)).body.receipt).toMatchObject({ rejectedRemoved: [] });
    expect((await link(second, o.line, 3)).status).toBe(200);
    await approve(second);
    expect(await level(p)).toBe(7);
  });

  it.each(['bütün', 'satır'])('siparişin bir ürünü faturayla girip öteki geri çevrildiyse ötekinin faturası stoğa girmez (%s)', async (how) => {
    const a = await product(`Nane ${how}`), b = await product(`Roka ${how}`);
    const o = (await api().post('/purchasing/orders').send({ warehouseId: depo, supplierId: supplier, lines: [{ productId: a, unitId: kg, quantity: 10, unitPrice: 1_000 }, { productId: b, unitId: kg, quantity: 5, unitPrice: 1_000 }] }).expect(201)).body;
    await api().post(`/purchasing/orders/${o.id}/approve`).expect(201);
    const lineOf = (id: string) => o.lines.find((l: any) => l.product.id === id).id as string;
    const bind = async (inv: string, line: string, quantity: number) => (how === 'bütün' ? match(o.id, inv) : expect((await link(inv, line, quantity)).status).toBe(200));
    const invB = await invoice(b, 5), invA = await invoice(a, 10);
    await bind(invB, lineOf(b), 5); await approve(invB);
    await api().post(`/purchasing/orders/${o.id}/receipts`).send({ receiptCount: 0, lines: [reject(lineOf(a), 0, 10), { orderLineId: lineOf(b), quantity: 5 }] }).expect(201);
    await bind(invA, lineOf(a), 10); await approve(invA);
    expect([await level(a), await level(b)]).toEqual([0, 5]);
  });

  it('kapanan siparişe geri çevrilen mal da bağlanır; bağ çözülürken uyarılır', async () => {
    const p = await product('Pırasa'), o = await order(p), inv = await invoice(p, 10);
    await receive(o.id, reject(o.line, 8, 2), 0).expect(201);
    await api().post(`/purchasing/orders/${o.id}/close`).send({ reason: 'Kalan istenmedi' }).expect(201);
    expect((await link(inv, o.line, 10)).status).toBe(200);
    await approve(inv);
    expect(await level(p)).toBe(8);

    const q = await product('Kereviz'), x = await order(q), all = await invoice(q, 10);
    await receive(x.id, reject(x.line, 0, 10), 0).expect(201);
    expect((await link(all, x.line, 10)).status).toBe(200);
    const warn = await link(all, x.line, 0);
    expect(warn.body).toMatchObject({ statusCode: 409, code: 'UNLINK_STOCK_WARNING' });
    expect(warn.body.message).toContain('geri çevrildi');
    expect((await link(all, x.line, 0, { confirm: true })).status).toBe(200);
  });

  it('stoğa girmiş fatura geri çevrilen siparişe sonradan eşlenince mal düşer; eşleme uyarıyla kaldırılır', async () => {
    const p = await product('Lahana'), o = await order(p), inv = await invoice(p, 10);
    await approve(inv);
    await receive(o.id, reject(o.line, 0, 10), 0).expect(201);
    expect(await level(p)).toBe(10);
    const m = await match(o.id, inv);
    expect(m.body.match).toMatchObject({ refusedRemoved: 1 });
    expect(await level(p)).toBe(0);
    const warn = await api().delete(`/purchasing/matches/${m.body.matches[0].id}`).expect(409);
    expect(warn.body).toMatchObject({ code: 'UNMATCH_STOCK_WARNING' });
    expect(warn.body.message).toContain('geri çevrildi');
  });

  it('faturada olmayan ürün teslimle girer, yalnız faturadaki kadarı atlanır', async () => {
    const p = await product('Enginar'), o = await order(p), inv = await invoice(p, 7);
    await approve(inv); await match(o.id, inv);
    const r = (await receive(o.id, reject(o.line, 7, 3), 0).expect(201)).body;
    expect(r.receipt).toMatchObject({ rejectedRemoved: [] });
    expect(await level(p)).toBe(7);
    const q = await product('Bamya'), y = await order(q);
    await match(y.id, await invoice(p, 1));
    await receive(y.id, { orderLineId: y.line, quantity: 10 }, 0).expect(201);
    expect(await level(q)).toBe(10);
  });

  const unmatch = (matchId: string) => api().delete(`/purchasing/matches/${matchId}`).query({ confirm: 1, stock: 'KEEP' }).expect(200);
  const stockIn = (productId: string, quantity: number, unitPrice: number, extra: object = {}) =>
    api().post('/stock/entries').send({ warehouseId: depo, lines: [{ productId, quantity, unitId: kg, unitPrice, ...extra }] }).expect(201);
  const average = async (id: string) => (await api().get(`/stock/products/${id}/insights`).expect(200)).body.movingAverageCost as number;

  it('eşleme korumayla kaldırılıp aynı siparişe yeniden kurulunca teslim alınan mal stokta kalır', async () => {
    const p = await product('Turp'), o = await order(p), inv = await invoice(p, 10);
    await approve(inv);
    const m = await match(o.id, inv);
    await receive(o.id, reject(o.line, 7, 3), 0).expect(201);
    await receive(o.id, { orderLineId: o.line, quantity: 3 }, 1).expect(201);
    await unmatch(m.body.matches[0].id); await match(o.id, inv);
    expect(await level(p)).toBe(10);
    await unapprove(inv); await approve(inv);
    expect(await level(p)).toBe(10);

    const q = await product('Şalgam'), x = await order(q), some = await invoice(q, 7);
    await approve(some);
    const n = await match(x.id, some);
    await receive(x.id, { orderLineId: x.line, quantity: 10 }, 0).expect(201);
    await unmatch(n.body.matches[0].id); await match(x.id, some);
    expect(await level(q)).toBe(10);
  });

  it('onay kaldırılıp yeniden verilince ortalama maliyet bozulmaz', async () => {
    const p = await product('Ceviz'), o = await order(p), inv = await invoice(p, 10);
    await stockIn(p, 10, 500);
    await approve(inv); await match(o.id, inv);
    await receive(o.id, reject(o.line, 7, 3), 0).expect(201);
    const before = await average(p);
    expect(before).toBeCloseTo((10 * 500 + 7 * 1_000) / 17, 1);
    await unapprove(inv); expect(await average(p)).toBe(500);
    await approve(inv); expect(await average(p)).toBe(before);
    expect(await level(p)).toBe(17);
    expect((await api().get(`/stock/products/${p}/insights`).expect(200)).body).toMatchObject({ purchaseQuantity90: 17, averageCost90: before });
  });

  it('iki faturadan düşülen ret, giden faturanın fiyatıyla geri döner', async () => {
    const p = await product('Kaju'), o = await order(p), a = await invoice(p, 4, 1_000), b = await invoice(p, 6, 2_000);
    await stockIn(p, 10, 500);
    for (const inv of [a, b]) { await approve(inv); await match(o.id, inv); }
    await receive(o.id, reject(o.line, 0, 10), 0).expect(201);
    expect(await average(p)).toBe(500);
    await unapprove(b); expect(await average(p)).toBe(500);
    await unapprove(a); expect(await average(p)).toBe(500);
    await approve(a); await approve(b); expect(await average(p)).toBe(500);
    await unapprove(a); expect(await average(p)).toBe(500);
    expect(await level(p)).toBe(10);
  });

  it('parti takipli üründe onay kaldırma ve iptal başka partiye dokunmaz', async () => {
    const lots = async (id: string) => (await db.query('SELECT remaining::float8 AS r FROM stock_lots WHERE product_id = $1 AND remaining <> 0 ORDER BY created_at', [id])).rows.map((x) => x.r);
    const p = (await api().post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name: 'Peynir', unitId: kg, trackLots: true }).expect(201)).body.id as string;
    const o = await order(p), inv = await invoice(p, 10);
    await stockIn(p, 5, 1_000, { lotNo: 'ESKI', expiryDate: '2099-01-05' });
    await approve(inv); await match(o.id, inv);
    await receive(o.id, reject(o.line, 7, 3), 0).expect(201);
    expect(await lots(p)).toEqual([5, 7]);
    await unapprove(inv); expect(await lots(p)).toEqual([5]);
    await approve(inv); expect(await lots(p)).toEqual([5, 7]);
    await api().post(`/finance/invoices/${inv}/cancel`).send({ reason: 'Yanlış fatura' }).expect(200);
    expect((await lots(p))[0]).toBe(5);
    expect(await level(p)).toBe(12);
  });

  it('iki faturadan düşülen ret kendi partisine ve gününe döner', async () => {
    const lots = async (id: string) => Object.fromEntries((await db.query('SELECT lot_no AS n, remaining::float8 AS r FROM stock_lots WHERE product_id = $1 AND remaining <> 0', [id])).rows.map((x) => [x.n, x.r]));
    const d = new Date(`${today()}T00:00:00Z`); d.setUTCDate(0);
    const last = d.toISOString().slice(0, 10);
    for (const [name, prices] of [['Kaşar', [1_000, 2_000]], ['Lor', [1_000, 1_000]]] as const) {
      const p = (await api().post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name, unitId: kg, trackLots: true }).expect(201)).body.id as string;
      await stockIn(p, 5, 500, { lotNo: 'ESKI', expiryDate: '2099-01-05' });
      const o = await order(p), a = await invoice(p, 4, prices[0]), b = await invoice(p, 6, prices[1], last);
      for (const inv of [a, b]) { await approve(inv); await match(o.id, inv); }
      await receive(o.id, reject(o.line, 0, 10), 0).expect(201);
      expect(await lots(p)).toEqual({ ESKI: 5 });
      for (const [x, y] of [[a, b], [b, a]]) {
        await unapprove(x); expect([name, await lots(p)]).toEqual([name, { ESKI: 5 }]);
        // Ortalama gün gün hesaplanır; iki günün yalnız biri geri alınmışken bakılmaz.
        await unapprove(y); expect([name, await lots(p), await average(p)]).toEqual([name, { ESKI: 5 }, 500]);
        await approve(y); expect([name, await lots(p)]).toEqual([name, { ESKI: 5 }]);
        await approve(x); expect([name, await lots(p), await average(p)]).toEqual([name, { ESKI: 5 }, 500]);
      }
    }
  });

  it('iki ayrı teslimin reddi aynı fatura girişinden iki kez düşülmez', async () => {
    for (const [first, second] of [[6, 4], [3, 7]]) {
      const p = await product(`Ceviz ${first}`), o = await order(p), a = await invoice(p, 4, 1_000), b = await invoice(p, 6, 2_000, today(), { warehouse: arka });
      await stockIn(p, 5, 500);
      for (const inv of [a, b]) { await approve(inv); await match(o.id, inv); }
      const state = async () => [await level(p), await level(p, arka), await average(p)];
      await receive(o.id, reject(o.line, 0, first), 0).expect(201);
      await receive(o.id, reject(o.line, 0, second), 1).expect(201);
      expect([first, await state()]).toEqual([first, [5, 0, 500]]);
      for (const step of [() => unapprove(b), () => unapprove(a), () => approve(b), () => approve(a)]) { await step(); expect([first, await state()]).toEqual([first, [5, 0, 500]]); }
    }
  });

  it('düşülen mal, çıktığı fatura ayrılınca oradan döner; öteki faturanın payına dokunulmaz', async () => {
    for (const first of [true, false]) {
      const p = await product(`Kaju ${first}`), o = await order(p), a = await invoice(p, 5), b = await invoice(p, 5, 2_000, today(), { warehouse: arka });
      for (const inv of [a, b]) { await approve(inv); expect((await link(inv, o.line, 5)).status).toBe(200); }
      const state = async () => [await level(p), await level(p, arka)];
      for (const n of [0, 1]) await receive(o.id, reject(o.line, 0, 5), n).expect(201);
      expect(await state()).toEqual([0, 0]);
      const x = first ? a : b;
      await unapprove(x); expect(await state()).toEqual([0, 0]);
      await approve(x); expect(await state()).toEqual([0, 0]);
    }
  });

  it('giden faturadan düşülen ret, siparişin başka faturasında yer varsa oradan düşülür', async () => {
    const p = await product('Çiğ badem'), o = await order(p), a = await invoice(p, 10), b = await invoice(p, 10, 2_000, today(), { warehouse: arka });
    for (const inv of [a, b]) { await approve(inv); await match(o.id, inv); }
    await receive(o.id, reject(o.line, 0, 10), 0).expect(201);
    // Yalnız bir faturanın malı düştü; onun onayı kalkınca ret ötekinden düşer.
    await unapprove((await level(p)) === 0 ? a : b);
    expect([await level(p), await level(p, arka)]).toEqual([0, 0]);
  });

  it('iki siparişe bağlı ortak faturadan her sipariş kendi payı kadar düşer', async () => {
    const p = await product('Ortak fındık'), x = await order(p), y = await order(p), a = await invoice(p, 10), b = await invoice(p, 10, 2_000, today(), { warehouse: arka });
    for (const inv of [a, b]) {
      await approve(inv);
      const l = (await db.query('SELECT id FROM ledger_invoice_lines WHERE invoice_id = $1', [inv])).rows[0].id;
      await api().put(`/purchasing/invoices/${inv}/links`).send({ note: 'Fark biliniyor', links: [x, y].map((o) => ({ invoiceLineId: l, orderLineId: o.line, quantity: 5 })) }).expect(200);
    }
    const state = async () => [await level(p), await level(p, arka)];
    const both = await Promise.all([x, y].map((o) => receive(o.id, reject(o.line, 0, 10), 0)));
    expect(both.map((r) => r.status)).toEqual([201, 201]);
    expect(await state()).toEqual([0, 0]);
    for (const step of [() => unapprove(a), () => approve(a), () => unapprove(b), () => approve(b)]) { await step(); expect(await state()).toEqual([0, 0]); }
  });

  it('girişi yazılmamış eski ret de çıktığı depoya döner', async () => {
    for (const first of [0, 1]) {
      const p = await product(`Eski ret ${first}`), o = await order(p), a = await invoice(p, 5), b = await invoice(p, 5, 2_000, today(), { warehouse: arka });
      await stockIn(p, 5, 500);
      for (const inv of [a, b]) { await approve(inv); await match(o.id, inv); }
      await receive(o.id, reject(o.line, 0, 10), 0).expect(201);
      await db.query("UPDATE stock_movements SET origin_id = NULL WHERE product_id = $1 AND source_type = 'PURCHASE_REJECT'", [p]);
      const state = async () => [await level(p), await level(p, arka)];
      expect(await state()).toEqual([5, 0]);
      for (const inv of first ? [b, a] : [a, b]) for (const step of [unapprove, approve]) { await step(inv); expect(await state()).toEqual([5, 0]); }
    }
  });

  it('aynı iki ürünü tersine alan ve geri çeviren teslimler birbirini kilitlemez', async () => {
    const p = await product('Çapraz bir'), q = await product('Çapraz iki');
    for (let n = 0; n < 6; n++) {
      const o = await Promise.all([[p, q], [q, p]].map(async (ids) => {
        const b = (await api().post('/purchasing/orders').send({ warehouseId: depo, supplierId: supplier, lines: ids.map((productId) => ({ productId, unitId: kg, quantity: 5, unitPrice: 1_000 })) }).expect(201)).body;
        await api().post(`/purchasing/orders/${b.id}/approve`).expect(201);
        return { id: b.id as string, lines: b.lines.map((l: any) => l.id) as string[] };
      }));
      // Faturada yalnız geri çevrilecek mal var: birinci siparişin q'su, ikincinin p'si.
      const inv = await invoice(q, 5), other = await invoice(p, 5);
      for (const [i, order] of [[inv, o[0]], [other, o[1]]] as const) {
        await approve(i);
        const l = (await db.query('SELECT id FROM ledger_invoice_lines WHERE invoice_id = $1', [i])).rows[0].id;
        await api().put(`/purchasing/invoices/${i}/links`).send({ note: 'x', links: [{ invoiceLineId: l, orderLineId: order.lines[1], quantity: 5 }] }).expect(200);
      }
      const both = await Promise.all(o.map((x) => api().post(`/purchasing/orders/${x.id}/receipts`).send({ receiptCount: 0, lines: [{ orderLineId: x.lines[0], quantity: 5 }, reject(x.lines[1], 0, 5)] })));
      expect(both.map((r) => r.status)).toEqual([201, 201]);
      expect([await level(p), await level(q)]).toEqual([5 * (n + 1), 5 * (n + 1)]);
    }
  });

  it('teslimi ya da faturayı geri alma, aynı ürünlerin fatura onayıyla birbirini kilitlemez', async () => {
    const [lo, hi] = [await product('Geri alma bir'), await product('Geri alma iki')].sort();
    for (const id of [lo, hi]) await stockIn(id, 100, 1_000);
    const both = async (a: number, b: number) => {
      const i = await invoice(lo, a), j = await invoice(hi, b);
      // İkinci faturanın satırı birinciye taşınır: tek faturada iki ürün.
      await db.query('UPDATE ledger_invoice_lines SET sort_order = 1 WHERE invoice_id = $1', [j]);
      await db.query('UPDATE ledger_invoice_lines SET invoice_id = $1 WHERE invoice_id = $2', [i, j]);
      return i;
    };
    const two = async () => {
      const b = (await api().post('/purchasing/orders').send({ warehouseId: depo, supplierId: supplier, lines: [hi, lo].map((productId) => ({ productId, unitId: kg, quantity: 5, unitPrice: 1_000 })) }).expect(201)).body;
      await api().post(`/purchasing/orders/${b.id}/approve`).expect(201);
      return { id: b.id as string, lines: b.lines.map((l: any) => l.id) as string[] };
    };
    const approval = (i: string) => api().post(`/finance/invoices/${i}/approve`).send({ acknowledgePriceDeviation: true });
    const statuses: number[] = [];
    for (let n = 0; n < 6; n++) {
      // Teslim: yüksek ürün teslimle girer, düşük ürün faturadan gelip geri çevrilir.
      const o = await two(), i = await invoice(lo, 5), rival = await both(1, 1);
      await approve(i);
      const m = (await match(o.id, i)).body.match.id;
      const r = (await api().post(`/purchasing/orders/${o.id}/receipts`).send({ receiptCount: 0, lines: [{ orderLineId: o.lines[0], quantity: 5 }, reject(o.lines[1], 0, 5)] }).expect(201)).body.receipt.id;
      await unmatch(m);
      statuses.push(...(await Promise.all([api().post(`/purchasing/receipts/${r}/cancel`).send({ reason: 'yanlış' }), approval(rival)])).map((x) => Math.floor(x.status / 100)));

      // Fatura: iki ürün de faturadan gelir, yüksek ürün geri çevrilir.
      const o2 = await two(), i2 = await both(5, 5), rival2 = await both(1, 1);
      await approve(i2); await match(o2.id, i2);
      await api().post(`/purchasing/orders/${o2.id}/receipts`).send({ receiptCount: 0, lines: [reject(o2.lines[0], 0, 5), { orderLineId: o2.lines[1], quantity: 5 }] }).expect(201);
      statuses.push(...(await Promise.all([api().post(`/finance/invoices/${i2}/unapprove`).send({ reason: 'yanlış' }), approval(rival2)])).map((x) => Math.floor(x.status / 100)));
    }
    expect(statuses).toEqual(Array(24).fill(2));
    // Her turda: rakip iki fatura 1'er; ilk faturanın 5'i kalır. Onayı geri alınan ama siparişe eşli duran faturanın malı yeniden onaya kadar stokta sayılmaz.
    expect([await level(lo), await level(hi)]).toEqual([100 + 6 * (2 + 5), 100 + 6 * 2]);
  });

  it('satır bağını kaldırma, siparişin öteki ürününe de yazan fatura onayıyla birbirini kilitlemez', async () => {
    const [lo, hi] = [await product('Bağ bir'), await product('Bağ iki')].sort();
    const statuses: number[] = [];
    for (let n = 0; n < 10; n++) {
      const b = (await api().post('/purchasing/orders').send({ warehouseId: depo, supplierId: supplier, lines: [hi, lo].map((productId) => ({ productId, unitId: kg, quantity: 5, unitPrice: 1_000 })) }).expect(201)).body;
      await api().post(`/purchasing/orders/${b.id}/approve`).expect(201);
      await api().post(`/purchasing/orders/${b.id}/receipts`).send({ receiptCount: 0, lines: b.lines.map((l: any) => ({ orderLineId: l.id, quantity: 5 })) }).expect(201);
      const i = await invoice(hi, 5), rival = await invoice(lo, 1), second = await invoice(hi, 1);
      await db.query('UPDATE ledger_invoice_lines SET sort_order = 1, invoice_id = $1 WHERE invoice_id = $2', [rival, second]);
      await approve(i);
      await link(i, b.lines[0].id, 5, { confirm: true });
      statuses.push(...(await Promise.all([
        api().put(`/purchasing/invoices/${i}/links`).send({ note: 'x', links: [], confirm: true }),
        api().post(`/finance/invoices/${rival}/approve`).send({ acknowledgePriceDeviation: true }),
      ])).map((x) => Math.floor(x.status / 100)));
    }
    expect(statuses).toEqual(Array(20).fill(2));
  });

  it('faturada iki satır olan ürünün reddi iki partiden de düşer', async () => {
    const p = (await api().post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name: 'Tulum', unitId: kg, trackLots: true }).expect(201)).body.id as string;
    const o = await order(p, 12), inv = await invoice(p, 7, 1_000, today(), { second: 5 });
    await stockIn(p, 5, 1_000, { lotNo: 'ESKI', expiryDate: '2099-01-05' });
    await approve(inv); await match(o.id, inv);
    await receive(o.id, reject(o.line, 0, 12), 0).expect(201);
    const lots = async () => (await db.query('SELECT lot_no AS n, remaining::float8 AS r FROM stock_lots WHERE product_id = $1 AND remaining <> 0', [p])).rows;
    expect(await lots()).toEqual([{ n: 'ESKI', r: 5 }]);
    await unapprove(inv); expect(await lots()).toEqual([{ n: 'ESKI', r: 5 }]);
    await approve(inv); expect(await lots()).toEqual([{ n: 'ESKI', r: 5 }]);
  });

  it('teslimin ayı kapandıysa bu ayın faturası yine geri alınır, eşlenir ve onaylanır', async () => {
    const d = new Date(`${today()}T00:00:00Z`); d.setUTCDate(0);
    const last = d.toISOString().slice(0, 10);
    const old = async (productId: string, line: (id: string) => object) => {
      const o = await order(productId);
      await db.query('UPDATE purchase_orders SET order_date = $1 WHERE id = $2', [last, o.id]);
      return { ...o, take: () => api().post(`/purchasing/orders/${o.id}/receipts`).send({ receiptDate: last, receiptCount: 0, lines: [line(o.line)] }).expect(201) };
    };
    const p = await product('Fındık'), o = await old(p, (id) => reject(id, 7, 3)), inv = await invoice(p, 10);
    await approve(inv); await match(o.id, inv); await o.take();
    const q = await product('Badem'), x = await old(q, (id) => reject(id, 0, 10)), late = await invoice(q, 10);
    await approve(late); await x.take();
    // Aynı fiyatlı iki fatura, girişleri farklı ayda: açık aydaki geri alınırken kapalı güne yazılmaz.
    const pairs: { product: string; open: string }[] = [];
    for (const [name, openFirst] of [['Antep', true], ['Siirt', false]] as const) {
      const r = await product(name), y = await old(r, (id) => reject(id, 0, 10)), dates = openFirst ? [today(), last] : [last, today()];
      const made = [await invoice(r, 5, 1_000, dates[0]), await invoice(r, 5, 1_000, dates[1])];
      for (const i of made) { await approve(i); await match(y.id, i); }
      await y.take();
      pairs.push({ product: r, open: made[openFirst ? 0 : 1] });
    }
    await api().post('/accounting/periods/close').send({ businessId: A.businessId, period: last.slice(0, 7), acceptPending: true, note: 'Ay sonu' }).expect(201);
    for (const x of pairs) { await unapprove(x.open); expect(await level(x.product)).toBe(0); await approve(x.open); expect(await level(x.product)).toBe(0); }
    await unapprove(inv); expect(await level(p)).toBe(0);
    await approve(inv); expect(await level(p)).toBe(7);
    await match(x.id, late); expect(await level(q)).toBe(0);
  });

  it('karne: oran, tutar, nedenler ve son teslimatlar; geri alınan teslim sayılmaz; başkası göremez', async () => {
    const s = await newSupplier('Karne Toptan'), p = await product('Soğan'), o = await order(p, 10, s);
    await receive(o.id, { orderLineId: o.line, quantity: 6, rejectedQuantity: 4, rejectReason: 'DAMAGED' }, 0).expect(201);
    const x = await order(p, 5, s);
    const wrong = (await receive(x.id, { orderLineId: x.line, quantity: 0, rejectedQuantity: 5, rejectReason: 'OTHER' }, 0).expect(201)).body;
    await api().post(`/purchasing/receipts/${wrong.receipt.id}/cancel`).send({ reason: 'Yanlış giriş' }).expect(201);
    const c = await card(s);
    expect(c).toMatchObject({
      supplier: { id: s, name: 'Karne Toptan' },
      card: { orders: 2, receivedOrders: 1, rejectRate: 0.4, rejectedLines: 1, rejectedAmount: 4_000, receivedAmount: 6_000 },
      rejectReasons: [{ reason: 'DAMAGED', lines: 1, amount: 4_000 }],
      deliveries: [{ order: { id: o.id }, late: null, acceptedLines: 1, acceptedAmount: 6_000, rejectedAmount: 4_000, rejected: [{ product: { id: p, name: 'Soğan' }, quantity: 4, unit: 'kg', reason: 'DAMAGED' }] }],
    });
    expect(c.deliveries).toHaveLength(1);
    // Hiç teslim kabul edilmeden kapanan sipariş karnede kalır, faturası beklenmez.
    await receive(x.id, { orderLineId: x.line, quantity: 0, rejectedQuantity: 5, rejectReason: 'OTHER' }, 1).expect(201);
    expect((await api().post(`/purchasing/orders/${x.id}/close`).send({ reason: 'Mal kötüydü' }).expect(201)).body.status).toBe('CLOSED');
    expect((await card(s)).card).toMatchObject({ orders: 2, receivedOrders: 1, shortOrders: 1, unmatchedOrders: 1, rejectRate: 0.6 });
    expect((await api().get('/purchasing/orders').query({ status: 'UNMATCHED', supplierId: s }).expect(200)).body.items.map((i: any) => i.id)).toEqual([o.id]);
    const csv = await api().get('/purchasing/scorecard/export').query({ format: 'csv' }).buffer(true).parse((res, cb) => { let d = ''; res.on('data', (z) => (d += z)); res.on('end', () => cb(null, d)); });
    expect(String(csv.body)).toContain('Geri çevrilen (%)');
    await as(app, B.token, B.accountId).get(`/purchasing/scorecard/${s}`).expect(404);
    expect((await card(await newSupplier('Siparişsiz'))).card).toBeNull();
    const customer = (await api().post('/finance/parties').send({ businessId: A.businessId, name: 'Yalnız müşteri', isCustomer: true, isSupplier: false }).expect(201)).body.id;
    await api().get(`/purchasing/scorecard/${customer}`).expect(404);
  });
});
