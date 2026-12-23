/**
 * Maliyeti görmeyen kişi, transferi düzeltirken kayıtlı maliyeti değiştiremez
 * (birim değişse, satır silinse ya da sıra değişse de). Gizli tutar toplamda
 * 0 diye görünmez; fiyatı bilinmeyen satır da 0 TL sayılmaz.
 */
import { INestApplication } from '@nestjs/common';

import { PdfReport } from '../src/pdf/pdf';
import { createTestApp, signup, SignedUp, secretScan } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(180_000);

const day = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

describe('gizli ve bilinmeyen maliyet', () => {
  let app: INestApplication;
  let A: SignedUp;
  /** Transfer, sayım ve giriş yapar; maliyeti görmez. */
  let gizli: Person;
  /** Stoku yönetir (maliyeti görür) ama stok görme yetkisi yoktur. */
  let yonetici: Person;
  /** Bütün şubelerde sayar, yalnız ilk şubede maliyeti görür. */
  let kismi: Person;
  let depo1: string;
  let depo2: string;
  let un: string;
  let tuz: string;
  let su: string;
  const unit: Record<string, string> = {};
  const { api, invite } = posKit(() => app, () => A);
  const get = async (who: { token: string }, url: string, q: object = {}) => (await api(who).get(url).query(q).expect(200)).body;
  const ok = (r: { status: number; body: unknown }) => { if (r.status >= 300) throw new Error(`${r.status} ${JSON.stringify(r.body)}`); };

  const gonder = async (lines: object[], extra: object = {}) =>
    (await api(A).post('/stock/transfers').send({ sourceWarehouseId: depo1, targetWarehouseId: depo2, lines, ...extra }).expect(201)).body;
  const duzelt = (who: { token: string }, id: string, lines: object[]) => api(who).put(`/stock/transfers/${id}`).send({ lines });
  const kayit = (id: string) => get(A, `/stock/transfers/${id}`);

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Gizli Maliyet');
    for (const m of ['STOCK', 'FINANCE']) await api(A).put(`/modules/${m}`).send({ enabled: true }).expect(200);
    const branch2 = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    const role = (name: string, permissions: object[]) => api(A).post('/roles').send({ name, permissions }).expect(201);
    const biz = (...ps: string[]) => ps.map((permission) => ({ permission, scope: 'BUSINESS' }));
    await role('Gizli', biz('STOCK_TRANSFER', 'STOCK_COUNT', 'STOCK_ENTRY', 'STOCK_WASTE'));
    await role('Yönetici', biz('STOCK_MANAGE', 'STOCK_TRANSFER', 'STOCK_COUNT', 'STOCK_ENTRY', 'STOCK_WASTE'));
    await role('Kısmi', [{ permission: 'STOCK_COUNT', scope: 'ACCOUNT' }, { permission: 'STOCK_VIEW', scope: 'BRANCH' }]);
    gizli = await invite('Gizli', [{ businessId: A.businessId }], 'Gizem Gizli');
    yonetici = await invite('Yönetici', [{ businessId: A.businessId }], 'Yasin Yönetir');
    kismi = await invite('Kısmi', [{ branchId: A.branchId }], 'Kaan Kısmi');

    for (const u of (await get(A, '/stock/units')).items) unit[u.abbreviation] = u.id;
    const warehouses = (await get(A, '/stock/warehouses')).items;
    depo1 = warehouses.find((w: any) => w.branchId === A.branchId).id;
    depo2 = warehouses.find((w: any) => w.branchId === branch2).id;
    const categoryId = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Kuru gıda' }).expect(201)).body.id;
    const card = async (name: string) => (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId, name, unitId: unit.kg, type: 'RAW' }).expect(201)).body.id as string;
    un = await card('Un');
    tuz = await card('Tuz');
    su = await card('Su');
    await api(A).post('/stock/entries').send({ warehouseId: depo1, lines: [{ productId: un, quantity: 500, unitId: unit.kg, unitPrice: 20_000 }, { productId: tuz, quantity: 50, unitId: unit.kg }] }).expect(201);
  });
  afterAll(async () => {
    await app?.close();
  });

  describe('transfer düzeltmesi', () => {
    it('birim değişince kayıtlı fiyat yeni birime çevrilir; kuruş küsuratı da kaybolmaz', async () => {
      const t = await gonder([{ productId: un, quantity: 2, unitId: unit.kg, unitPrice: 11_100 }]);
      const r = (await duzelt(gizli, t.id, [{ productId: un, quantity: 2_000, unitId: unit.g, unitPrice: null }]).expect(200)).body;
      expect(r).toMatchObject({ totalAmount: null, lines: [{ quantity: 2_000, unitPrice: null, lineTotal: null }] });
      expect(secretScan(r)).not.toMatch(/11[.,]1|11100|22200/);
      expect(await kayit(t.id)).toMatchObject({ totalAmount: 22_200, lines: [{ lineTotal: 22_200, baseCost: 11_100, exactUnitPrice: 11.1 }] });
      // Küçük miktardan geçip geri dönmek de fiyatı yuvarlamaz.
      await duzelt(gizli, t.id, [{ productId: un, quantity: 1, unitId: unit.g, unitPrice: null }]).expect(200);
      await duzelt(gizli, t.id, [{ productId: un, quantity: 3, unitId: unit.kg, unitPrice: null }]).expect(200);
      expect(await kayit(t.id)).toMatchObject({ totalAmount: 33_300, lines: [{ unitPrice: 11_100, exactUnitPrice: null, lineTotal: 33_300 }] });
    });

    it('indirim, birim değişince korunur', async () => {
      const t = await gonder([{ productId: un, quantity: 3, unitId: unit.kg, unitPrice: 11_100, discountBp: 500 }]);
      await duzelt(gizli, t.id, [{ productId: un, quantity: 3_000, unitId: unit.g, unitPrice: null, discountBp: 500 }]).expect(200);
      expect(await kayit(t.id)).toMatchObject({ totalAmount: 31_635 });
      await duzelt(gizli, t.id, [{ productId: un, quantity: 3_000, unitId: unit.g }]).expect(200);
      expect(await kayit(t.id)).toMatchObject({ totalAmount: 31_635, lines: [{ discountBp: 500 }] });
    });

    it('küsuratlı fiyatı gören kişi yalnız notu değiştirip kaydedince tutar oynamaz; fatura aynı tutarı taşır', async () => {
      const t = await gonder([{ productId: un, quantity: 2, unitId: unit.kg, unitPrice: 11_100 }]);
      await duzelt(gizli, t.id, [{ productId: un, quantity: 2_000, unitId: unit.g, unitPrice: null }]).expect(200);
      const { unitPrice } = (await kayit(t.id)).lines[0];
      expect((await duzelt(A, t.id, [{ productId: un, quantity: 2_000, unitId: unit.g, unitPrice }]).expect(200)).body.totalAmount).toBe(22_200);
      const inv = (await api(A).post(`/stock/transfers/${t.id}/invoice`).expect(ok)).body;
      expect(inv.invoices.map((i: any) => i.grandTotal)).toEqual([22_200, 22_200, 22_200]);
      // Teslimde yarısı eksik: fark faturası da asıl fiyattan.
      await api(A).post(`/stock/transfers/${t.id}/receive`).send({ shortageAction: 'WRITE_OFF', lines: [{ lineId: inv.lines[0].id, receivedQuantity: 1_000, reason: 'SHORT' }] }).expect(ok);
      expect((await api(A).post(`/stock/transfers/${t.id}/difference-invoice`).expect(201)).body.invoices.map((i: any) => i.grandTotal)).toEqual([11_100, 11_100]);
    });

    it('ekranda aynı görünen iki küsuratlı fiyat, gören kişi kimliksiz ve değiştirmeden kaydedince birbirine karışmaz', async () => {
      const t = await gonder([{ productId: un, quantity: 1, unitId: unit.kg, unitPrice: 11_100 }, { productId: un, quantity: 2, unitId: unit.kg, unitPrice: 11_400 }]);
      await duzelt(gizli, t.id, t.lines.map((l: any) => ({ id: l.id, productId: un, quantity: l.quantity * 1_000, unitId: unit.g }))).expect(200);
      const k = await kayit(t.id);
      expect(k).toMatchObject({ totalAmount: 33_900, lines: [{ unitPrice: 11, exactUnitPrice: 11.1 }, { unitPrice: 11, exactUnitPrice: 11.4 }] });
      await duzelt(A, t.id, k.lines.map((l: any) => ({ productId: un, quantity: l.quantity, unitId: l.unitId, unitPrice: l.unitPrice, discountBp: l.discountBp }))).expect(200);
      expect(await kayit(t.id)).toMatchObject({ totalAmount: 33_900, lines: [{ lineTotal: 11_100 }, { lineTotal: 22_800 }] });
    });

    it('büyük miktarın hatası gizli fiyatı ele vermez', async () => {
      // Tutar 32 bitlik sütunu 107.374 kg'da aşar; stok hatası iki yanda da aynı olmalı.
      const line = (quantity: number, x: object = {}) => ({ productId: un, quantity, unitId: unit.kg, ...x });
      const yeni = (who: { token: string }, quantity: number) => api(who).post('/stock/transfers').send({ sourceWarehouseId: depo1, targetWarehouseId: depo2, lines: [line(quantity)] });
      const t = await gonder([line(1)]);
      const answers = [];
      for (const q of [107_300, 107_500]) {
        const r = [await yeni(gizli, q), await duzelt(gizli, t.id, [line(q, { id: t.lines[0].id })])];
        answers.push(r.map((x) => [x.status, x.body.code]));
      }
      expect(answers[0].map((x) => x[0])).toEqual([409, 409]);
      expect(answers[1]).toEqual(answers[0]);
      expect((await yeni(A, 107_500).expect(400)).body.message).toBe('Tutar çok büyük.');
      expect(await kayit(t.id)).toMatchObject({ totalAmount: 20_000 });
    });

    it('satır kimliğiyle: silinen, yeri değişen ve miktarı değişen satırlar kendi fiyatında kalır', async () => {
      const t = await gonder([{ productId: un, quantity: 1, unitId: unit.kg, unitPrice: 5_000 }, { productId: un, quantity: 2, unitId: unit.kg, unitPrice: 8_000 }]);
      const [a, b] = t.lines;
      const r = (await duzelt(gizli, t.id, [{ id: b.id, productId: un, quantity: 3, unitId: unit.kg }, { id: a.id, productId: un, quantity: 1, unitId: unit.kg }]).expect(200)).body;
      // Kimlik düzeltmeden sonra da aynıdır.
      expect(r.lines.map((l: any) => l.id)).toEqual([b.id, a.id]);
      expect(await kayit(t.id)).toMatchObject({ totalAmount: 29_000, lines: [{ quantity: 3, unitPrice: 8_000 }, { quantity: 1, unitPrice: 5_000 }] });
      await duzelt(gizli, t.id, [{ id: b.id, productId: un, quantity: 2, unitId: unit.kg }]).expect(200);
      expect(await kayit(t.id)).toMatchObject({ totalAmount: 16_000, lines: [{ quantity: 2, unitPrice: 8_000 }] });
      // Silinmiş satırın kimliği: arada değişmiş transfer.
      expect((await duzelt(gizli, t.id, [{ id: a.id, productId: un, quantity: 1, unitId: unit.kg }]).expect(409)).body.code).toBe('TRANSFER_LINES_CHANGED');
      await duzelt(gizli, t.id, [{ id: b.id, productId: un, quantity: 1, unitId: unit.kg }, { id: b.id, productId: un, quantity: 1, unitId: unit.kg }]).expect(400);
    });

    it('kimliksiz istekte aynı ürün iki fiyatlıysa: aynı satırlar her sırada kaydedilir, belirsiz değişiklik 409 döner', async () => {
      const t = await gonder([{ productId: un, quantity: 1, unitId: unit.kg, unitPrice: 5_000 }, { productId: un, quantity: 2, unitId: unit.kg, unitPrice: 8_000 }]);
      const line = (quantity: number, u = 'kg') => ({ productId: un, quantity, unitId: unit[u], unitPrice: null, discountBp: 0 });
      await duzelt(gizli, t.id, [line(1), line(2)]).expect(200);
      expect((await kayit(t.id)).totalAmount).toBe(21_000);
      await duzelt(gizli, t.id, [line(2), line(1)]).expect(200);
      expect(await kayit(t.id)).toMatchObject({ totalAmount: 21_000, lines: [{ quantity: 2, unitPrice: 8_000 }, { quantity: 1, unitPrice: 5_000 }] });
      await duzelt(gizli, t.id, [line(2_000, 'g'), line(1), { ...line(4), productId: su }]).send({ force: true }).expect(200);
      expect((await kayit(t.id)).totalAmount).toBe(21_000);
      for (const lines of [[line(2)], [line(1), line(5)]]) {
        const no = (await duzelt(gizli, t.id, lines).expect(409)).body;
        expect(no).toMatchObject({ code: 'TRANSFER_PRICE_AMBIGUOUS', message: expect.stringContaining('Un') });
        expect(secretScan(no)).not.toMatch(/5000|8000|50[.,]00|80[.,]00/);
      }
      // Reddedilen istek hiçbir şeyi değiştirmez; fiyatı gören eskisi gibi kaydeder.
      expect((await kayit(t.id)).totalAmount).toBe(21_000);
      await duzelt(A, t.id, [{ ...line(2), unitPrice: 8_000 }]).expect(200);
      expect((await kayit(t.id)).totalAmount).toBe(16_000);
    });

    it('fiyatı bilinmeyen satır 0 TL değil, fiyatsız kaydolur ve öyle kalır; yazılan 0 gerçek sıfırdır', async () => {
      const t = await gonder([{ productId: un, quantity: 2, unitId: unit.kg }, { productId: tuz, quantity: 2, unitId: unit.kg }, { productId: tuz, quantity: 1, unitId: unit.kg, unitPrice: 0 }]);
      expect(t).toMatchObject({ totalAmount: 40_000, unpricedCount: 1, lines: [{ unpriced: false, lineTotal: 40_000 }, { unpriced: true, unitPrice: null, lineTotal: null }, { unpriced: false, unitPrice: 0, lineTotal: 0 }] });
      const list = await get(A, '/stock/transfers', { groupByProduct: true });
      expect(list.items.find((x: any) => x.id === t.id)).toMatchObject({ unpricedCount: 1, totalAmount: 40_000 });
      expect(list.groups.find((g: any) => g.productId === tuz)).toMatchObject({ unpricedCount: 1 });
      expect(list.total.unpricedCount).toBe(1);
      const seen = await get(gizli, `/stock/transfers/${t.id}`);
      expect(seen).toMatchObject({ totalAmount: null, unpricedCount: null });
      expect(seen.lines.map((l: any) => l.unpriced)).toEqual([null, null, null]);

      const only = await gonder([{ productId: tuz, quantity: 2, unitId: unit.kg }]);
      await api(A).post(`/stock/products/${tuz}/costs`).send({ unitId: unit.kg, unitCost: 700 }).expect(201);
      // Kart sonradan fiyatlansa da görmeyen kişinin düzeltmesi satıra fiyat yazmaz.
      await duzelt(gizli, only.id, [{ productId: tuz, quantity: 3_000, unitId: unit.g, unitPrice: null }]).expect(200);
      expect(await kayit(only.id)).toMatchObject({ totalAmount: 0, unpricedCount: 1, lines: [{ unpriced: true, unitPrice: null }] });
    });
  });

  it('teslimde kaybolan fiyatsız ürünün kaybı 0 TL değil, bilinmiyor', async () => {
    const t = await gonder([{ productId: su, quantity: 2, unitId: unit.kg }], { force: true });
    await api(A).post(`/stock/transfers/${t.id}/receive`).send({ shortageAction: 'WRITE_OFF', lines: [{ lineId: t.lines[0].id, receivedQuantity: 1, reason: 'SHORT' }] }).expect(ok);
    expect((await kayit(t.id)).lines[0].lossAmount).toBeNull();
    const diff = await get(A, '/stock/transfer-differences');
    expect(diff.items.find((i: any) => i.transferId === t.id).lossAmount).toBeNull();
    expect(diff.total).toMatchObject({ lossAmount: 11_100, unpricedCount: 1 });
    expect((await get(gizli, '/stock/transfer-differences')).total).toMatchObject({ lossAmount: null, unpricedCount: null });
  });

  it('sayım listesi: gizlenen onaylı fark toplamda 0 görünmez; yalnız görülen şubede toplam gelir', async () => {
    const say = async (warehouseId: string, quantity: number) => {
      const id = (await api(A).post('/stock/counts').send({ warehouseIds: [warehouseId], productIds: [un] }).expect(201)).body.created[0];
      await api(A).post(`/stock/counts/${id}/entries`).send({ entries: [{ productId: un, quantity, unitId: unit.kg }] }).expect(200);
      await api(A).post(`/stock/counts/${id}/submit`).expect(200);
      await api(A).post(`/stock/counts/${id}/approve`).send({ approveAll: true }).expect(200);
      return id as string;
    };
    expect((await get(gizli, '/stock/counts')).total.diffAmount).toBeNull();
    await say(depo1, 400);
    const total = (await get(A, '/stock/counts')).total.diffAmount;
    expect(total).not.toBe(0);
    // İkinci şubede onaylı kart yokken kısmi yetkili gördüğünün toplamını alır.
    expect((await get(kismi, '/stock/counts')).total.diffAmount).toBe(total);
    await say(depo2, 7);
    expect((await get(kismi, '/stock/counts')).total.diffAmount).toBeNull();
    expect((await get(kismi, '/stock/counts', { branchId: A.branchId })).total.diffAmount).toBe(total);
    expect((await get(gizli, '/stock/counts')).total.diffAmount).toBeNull();
  });

  it('stoku yöneten zayi tutarını görür; sayımda kör kalır ama birim maliyeti görür', async () => {
    const reasonId = (await get(A, '/stock/waste-reasons', { businessId: A.businessId })).items[0].id;
    const made = (await api(yonetici).post('/stock/wastes').send({ warehouseId: depo1, lines: [{ productId: un, quantity: 1, unitId: unit.kg, reasonId }] }).expect(201)).body;
    expect(made.items[0].costAmount).toBe(20_000);
    expect(await get(yonetici, '/stock/wastes')).toMatchObject({ seesCost: true, items: [{ costAmount: 20_000 }], total: { cost: 20_000, unpricedCount: 0 }, groups: [{ cost: 20_000, unpricedCount: 0 }] });
    expect((await api(yonetici).get('/stock/wastes/export').query({ format: 'csv' }).expect(200)).text).toMatch(/200/);
    expect(await get(gizli, '/stock/wastes')).toMatchObject({ seesCost: false, items: [{ costAmount: null }], total: { cost: null }, groups: [{ cost: null, unpricedCount: null }] });
    expect((await api(yonetici).post(`/stock/wastes/${made.items[0].id}/cancel`).send({ reason: 'Yanlış kayıt' }).expect(ok)).body.costAmount).toBe(20_000);

    const id = (await get(A, '/stock/counts')).items[0].id;
    expect(await get(yonetici, `/stock/counts/${id}`)).toMatchObject({ blind: true, lines: [{ unitCost: 20_000, expectedQuantity: null, diff: null, diffAmount: null }], total: { diffAmount: null } });
    expect((await get(gizli, `/stock/counts/${id}`)).lines[0].unitCost).toBeNull();
  });

  it('ürün kartı: maliyeti bilinmeyen zayi 0 TL yazılmaz', async () => {
    const reasonId = (await get(A, '/stock/waste-reasons', { businessId: A.businessId })).items[0].id;
    expect((await get(A, `/stock/products/${su}`)).summary.waste30).toEqual({ count: 0, quantity: 0, cost: 0, unpricedCount: 0 });
    await api(A).post('/stock/wastes').send({ warehouseId: depo1, force: true, lines: [{ productId: su, quantity: 1, unitId: unit.kg, reasonId }] }).expect(201);
    expect((await get(A, `/stock/products/${su}`)).summary.waste30).toEqual({ count: 1, quantity: 1, cost: null, unpricedCount: 1 });
    // Grup toplamı fiyatsız kaydı atlar; kaç kayıt atladığı yanında yazar.
    await api(A).post('/stock/wastes').send({ warehouseId: depo1, lines: [{ productId: un, quantity: 1, unitId: unit.kg, reasonId }] }).expect(201);
    for (const groupBy of ['reason', 'day']) {
      expect((await get(A, '/stock/wastes', { groupBy })).groups).toEqual([expect.objectContaining({ count: 2, cost: 20_000, unpricedCount: 1 })]);
      expect((await get(gizli, '/stock/wastes', { groupBy })).groups).toEqual([expect.objectContaining({ count: 2, cost: null, unpricedCount: null })]);
    }
    const byProduct = (await get(A, '/stock/wastes', { groupBy: 'product' })).groups;
    expect(byProduct.find((g: any) => g.key === un)).toMatchObject({ cost: 20_000, unpricedCount: 0 });
    expect(byProduct.find((g: any) => g.key === su)).toMatchObject({ count: 1, unpricedCount: 1 });
  });

  it('girişte fiyatsız satır sayısı toplamın yanında gelir', async () => {
    const list = await get(A, '/stock/entries');
    expect(list.total).toMatchObject({ lineCount: 2, amount: 10_000_000, unpricedCount: 1 });
    expect(await get(A, `/stock/entries/${list.items[0].entryId}`)).toMatchObject({ totalAmount: 10_000_000, unpricedCount: 1 });
    expect((await get(gizli, '/stock/entries')).total).toMatchObject({ amount: null, unpricedCount: null });
    expect((await get(gizli, `/stock/entries/${list.items[0].entryId}`)).unpricedCount).toBeNull();
  });

  it('siparişte fiyatsız satırın tutarı boştur; sayı siparişte, özette, dosyada, PDF’te ve mesajda yazar', async () => {
    const supplierId = (await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'Değirmen', isSupplier: true }).expect(201)).body.id;
    const o = (await api(A).post('/purchasing/orders').send({ warehouseId: depo1, supplierId, lines: [
      { productId: un, unitId: unit.kg, quantity: 4, unitPrice: 20_000 },
      { productId: tuz, unitId: unit.kg, quantity: 1, unitPrice: 0 },
      { productId: su, unitId: unit.kg, quantity: 3 },
    ] }).expect(201)).body;
    expect(o).toMatchObject({ totalAmount: 80_000, unpricedCount: 1, receivedAmount: 0, receivedUnpricedCount: 0 });
    expect(o.lines.map((l: any) => [l.unitPrice, l.lineTotal])).toEqual([[20_000, 80_000], [0, 0], [null, null]]);
    await api(A).post(`/purchasing/orders/${o.id}/approve`).expect(201);
    await api(A).post(`/purchasing/orders/${o.id}/receipts`).send({ lines: [{ orderLineId: o.lines[2].id, quantity: 1 }] }).expect(201);
    expect(await get(A, `/purchasing/orders/${o.id}`)).toMatchObject({ receivedAmount: 0, receivedUnpricedCount: 1 });
    expect(await get(gizli, `/purchasing/orders/${o.id}`)).toMatchObject({ totalAmount: null, unpricedCount: null, receivedUnpricedCount: null });
    const q = { from: day(), to: day() };
    expect(await get(A, '/purchasing/summary', q)).toMatchObject({ orderedAmount: 80_000, orderedUnpricedCount: 1, receivedUnpricedCount: 1, topSuppliers: [{ orderedAmount: 80_000, orderedUnpricedCount: 1 }] });
    expect((await get(A, '/purchasing/scorecard', q)).rows[0]).toMatchObject({ orderedUnpricedCount: 1, receivedUnpricedCount: 1 });
    expect((await api(A).get('/purchasing/orders/export').query({ format: 'csv' }).expect(200)).text).toContain('Fiyatsız satır');

    const paragraph = jest.spyOn(PdfReport.prototype, 'paragraph');
    const table = jest.spyOn(PdfReport.prototype, 'table');
    try {
      await api(A).get(`/purchasing/orders/${o.id}/pdf`).expect(200);
      expect(paragraph.mock.calls.map((c) => c[0])).toContain('Fiyatı belli olmayan satır: 1. Toplam bu satırları içermez.');
      const [columns, rows] = table.mock.calls[0] as unknown as [{ value(l: unknown): string }[], unknown[]];
      expect(rows.map((l) => columns[4].value(l))).toEqual(['₺800,00', '₺0,00', '']);
      paragraph.mockClear();
      await api(A).get(`/purchasing/orders/${o.id}/pdf`).set('Accept-Language', 'en').expect(200);
      expect(paragraph.mock.calls.map((c) => c[0])).toContain('Lines without a price: 1. The total does not include them.');
      // Fiyatı görmeyenin belgesinde bu not da yok.
      paragraph.mockClear();
      await api(gizli).get(`/purchasing/orders/${o.id}/pdf`).expect(200);
      expect(paragraph.mock.calls.map((c) => String(c[0])).join()).not.toContain('Fiyatı belli olmayan');
    } finally {
      paragraph.mockRestore();
      table.mockRestore();
    }
    expect((await get(A, `/purchasing/orders/${o.id}/message`)).body).toContain('Fiyatı belli olmayan satır: 1. Toplam bu satırları içermez.');
  });

  it('teslimde fiyat sapması uyarısı, siparişin gizli fiyatını teslim alana göstermez', async () => {
    const supplierId = (await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'Sapan Toptan', isSupplier: true }).expect(201)).body.id;
    const o = (await api(A).post('/purchasing/orders').send({ warehouseId: depo1, supplierId, lines: [{ productId: un, unitId: unit.kg, quantity: 4, unitPrice: 4_321 }] }).expect(201)).body;
    await api(A).post(`/purchasing/orders/${o.id}/approve`).expect(201);
    expect((await get(gizli, `/purchasing/orders/${o.id}`)).lines[0].unitPrice).toBeNull();
    const al = (who: { token: string }, x: object = {}) => api(who).post(`/purchasing/orders/${o.id}/receipts`).send({ lines: [{ orderLineId: o.lines[0].id, quantity: 1, ...x }] }).expect(409);
    expect((await al(gizli)).body).toMatchObject({ code: 'PRICE_DEVIATION', deviations: [{ name: 'Un', lastCost: null, newCost: null, pct: null }] });
    // Kendi yazdığı fiyatı görür; maliyeti gören hepsini görür.
    expect((await al(gizli, { unitPrice: 5_000 })).body.deviations[0]).toMatchObject({ lastCost: null, newCost: 5_000, pct: null });
    expect((await al(A)).body.deviations[0]).toMatchObject({ lastCost: 20_000, newCost: 4_321, pct: -78.4 });
  });
});
