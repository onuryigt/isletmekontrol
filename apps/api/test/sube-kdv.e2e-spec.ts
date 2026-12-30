/** Şubenin kendi KDV oranı: satış, ürün değişimi, iade, kasa menüsü ve kopyalarda geçer; öteki şubeler ve merkez oranı değişmez. */
import { type Till, tillKit } from './pos-kasa-gun-kit';
import { setup } from './pos9-kit';

jest.setTimeout(180_000);

describe('Şubeye özel KDV', () => {
  let k: Till;
  beforeAll(async () => { k = await tillKit('Şubeye özel KDV'); });
  afterAll(async () => k?.close());

  const admin = () => k.kit.api(k.A);
  const setBranch = (id: string, body: object, status = 200, branchId = k.A.branchId) => admin().put(`/pos/menu/items/${id}/branches/${branchId}`).send(body).expect(status);
  const adminItem = async (id: string) => (await admin().get('/pos/menu').query({ businessId: k.A.businessId }).expect(200)).body.items.find((i: { id: string }) => i.id === id);
  const branchRow = async (id: string, branchId = k.A.branchId) => (await k.db.query('SELECT price, available, staff_points, tax_rate_bp FROM pos_menu_item_prices WHERE item_id = $1 AND branch_id = $2', [id, branchId])).rows[0];
  const lineRates = async (ticketId: string) => (await k.db.query('SELECT tax_rate_bp FROM pos_ticket_lines WHERE ticket_id = $1 AND removed_at IS NULL ORDER BY sort_order', [ticketId])).rows.map((r) => r.tax_rate_bp);
  const central = async (id: string) => (await k.db.query('SELECT tax_rate_bp FROM pos_menu_items WHERE id = $1', [id])).rows[0].tax_rate_bp;

  it('şubenin oranı satışa, satış kaydına ve kasa menüsüne geçer; merkez oranı kalır, boş bırakınca geri döner', async () => {
    const id = k.items.cay, before = await central(id);
    expect(before).not.toBe(100);
    await setBranch(id, { taxRateBp: 100 });
    expect(await central(id)).toBe(before);
    expect((await adminItem(id)).branchPrices).toEqual([expect.objectContaining({ branchId: k.A.branchId, price: null, available: true, taxRateBp: 100 })]);
    expect((await k.M().get('/pos/menu/terminal').expect(200)).body.items.find((i: { id: string }) => i.id === id).taxRateBp).toBe(100);

    await k.open();
    const paid = await k.sell(id);
    expect(await lineRates(paid.id)).toEqual([100]);
    const sold = (await k.db.query('SELECT i.tax_rate_bp, i.total FROM sale_items i JOIN sales s ON s.id = i.sale_id WHERE s.branch_id = $1', [k.A.branchId])).rows;
    expect(sold.map((r) => r.tax_rate_bp)).toEqual([100]);

    await setBranch(id, { taxRateBp: null });
    expect(await branchRow(id)).toBeUndefined();
    const after = await k.sell(id);
    expect(await lineRates(after.id)).toEqual([before]);
    // Verilmiş fişin oranı sonradan değişmez.
    expect(await lineRates(paid.id)).toEqual([100]);
  });

  it('fiyat ve satış durumu kaydı oranı silmez, oran kaydı da onları değiştirmez', async () => {
    const id = k.items.cay;
    await setBranch(id, { taxRateBp: 100 });
    await setBranch(id, { price: 4_200 });
    expect(await branchRow(id)).toMatchObject({ price: 4_200, available: true, tax_rate_bp: 100 });
    await setBranch(id, { price: null, available: true });
    expect(await branchRow(id)).toMatchObject({ price: null, available: true, tax_rate_bp: 100 });
    await setBranch(id, { price: 4_300, available: false });
    await setBranch(id, { taxRateBp: null });
    expect(await branchRow(id)).toMatchObject({ price: 4_300, available: false, tax_rate_bp: null });
    await setBranch(id, { price: null, available: true });
    expect(await branchRow(id)).toBeUndefined();
  });

  it('işletmede bilinmeyen oran ve menü ürününün oranı reddedilir', async () => {
    expect((await setBranch(k.items.cay, { taxRateBp: 1234 }, 400)).body.code).toBe('POS_TAX_RATE_INVALID');
    expect(await branchRow(k.items.cay)).toBeUndefined();
    const set = (await admin().post('/pos/menu/items').send({ businessId: k.A.businessId, name: 'Kahvaltı menüsü', price: 10_000, taxRateBp: 1000, kind: 'SET', active: false }).expect(201)).body.id;
    expect((await setBranch(set, { taxRateBp: 100 }, 400)).body.code).toBe('POS_SET_TAX');
  });

  it('toplu düzenleme yalnız seçilen şubede oranı değiştirir, ön izleme aynı sayıyı verir', async () => {
    const second = (await admin().post('/branches').send({ businessId: k.A.businessId, name: 'İkinci şube' }).expect(201)).body.id;
    const ids = [k.items.cay, (await admin().post('/pos/menu/items').send({ businessId: k.A.businessId, name: 'Paket çay', price: 5_000, taxRateBp: 1000 }).expect(201)).body.id];
    const body = { businessId: k.A.businessId, ids, branchId: second, set: { branchTaxRateBp: 100 } };
    expect((await admin().post('/pos/menu/items/bulk-edit/preview').send(body).expect(200)).body).toMatchObject({ scope: 'BRANCH', changed: 2, fields: { branchTaxRateBp: 2 } });
    expect(await branchRow(ids[0], second)).toBeUndefined();
    expect((await admin().post('/pos/menu/items/bulk-edit').send({ ...body, expected: 2 }).expect(200)).body.changed).toBe(2);
    expect(await branchRow(ids[0], second)).toMatchObject({ tax_rate_bp: 100 });
    expect(await branchRow(ids[0])).toBeUndefined();
    expect((await admin().post('/pos/menu/items/bulk-edit').send({ ...body, expected: 0 }).expect(200)).body).toMatchObject({ changed: 0, unchanged: 2 });
    // İkisi birlikte: oran merkeze döner, ürün kapanır.
    expect((await admin().post('/pos/menu/items/bulk-edit').send({ ...body, set: { branchTaxRateBp: null, available: false } }).expect(200)).body).toMatchObject({ changed: 2, fields: { branchTaxRateBp: 2, available: 2 } });
    expect(await branchRow(ids[1], second)).toMatchObject({ available: false, tax_rate_bp: null });
    expect((await admin().post('/pos/menu/items/bulk-edit').send({ ...body, branchId: undefined }).expect(400)).body.code).toBe('POS_BULK_SCOPE');
  });

  it('merkeze döndürme oranı yalnız istenince kaldırır; geri alma sonradan seçilen orana dokunmaz', async () => {
    const third = (await admin().post('/branches').send({ businessId: k.A.businessId, name: 'Üçüncü şube' }).expect(201)).body.id;
    const [a, b] = [k.items.cay, (await admin().post('/pos/menu/items').send({ businessId: k.A.businessId, name: 'Demlik çay', price: 7_000, taxRateBp: 1000 }).expect(201)).body.id];
    await setBranch(a, { price: 4_400, taxRateBp: 100 }, 200, third);
    await setBranch(b, { taxRateBp: 100 }, 200, third);
    const reset = (body: object, path = '') => admin().post(`/pos/menu/items/branch-reset${path}`).send({ businessId: k.A.businessId, ids: [a, b], branchIds: [third], ...body }).expect(200).then((r) => r.body);
    // Parça verilmeyince eskisi gibi: fiyat ve satış durumu; oran korunur ve sayılır.
    expect(await reset({}, '/preview')).toMatchObject({ changed: 1, prices: 1, taxes: 0, taxesKept: 2 });
    expect(await reset({ parts: ['PRICE', 'TAX'] }, '/preview')).toMatchObject({ changed: 2, prices: 1, taxes: 2, taxesKept: 0 });
    expect(await branchRow(b, third)).toMatchObject({ tax_rate_bp: 100 });
    const done = await reset({ parts: ['PRICE', 'TAX'], expected: 2 });
    expect(await branchRow(a, third)).toBeUndefined();
    expect(await branchRow(b, third)).toBeUndefined();
    expect((await admin().get('/pos/menu/branch-resets/last').query({ businessId: k.A.businessId }).expect(200)).body.batch).toMatchObject({ id: done.batchId, taxes: 2, prices: 1 });
    await setBranch(b, { taxRateBp: 1000 }, 200, third);
    expect((await admin().post(`/pos/menu/branch-resets/${done.batchId}/undo`).expect(200)).body).toEqual({ prices: 1, availability: 0, taxes: 1, skipped: ['Demlik çay'] });
    expect(await branchRow(a, third)).toMatchObject({ price: 4_400, available: true, tax_rate_bp: 100 });
    expect(await branchRow(b, third)).toMatchObject({ price: null, tax_rate_bp: 1000 });
  });

  it('grup oranı değişirken kendi oranı olan şubeler söylenir ve oranı değişmez', async () => {
    const f = `/pos/fiscal/${k.A.branchId}/group`;
    const group = (await admin().put(f).send({ name: 'Çaylar', rateBp: 1000 }).expect(200)).body.id;
    const id = (await admin().post('/pos/menu/items').send({ businessId: k.A.businessId, name: 'Bitki çayı', price: 8_000, taxRateBp: 1000 }).expect(201)).body.id;
    await admin().put(`/pos/fiscal/${k.A.branchId}/item/${id}`).send({ groupId: group }).expect(200);
    const seen = () => admin().post(`${f}/${group}/preview`).send({ rateBp: 2000 }).expect(201).then((r) => r.body);
    expect(await seen()).toMatchObject({ products: 1, ownRateBranches: [] });
    await setBranch(id, { taxRateBp: 100 });
    expect(await seen()).toMatchObject({ products: 1, ownRateBranches: [{ products: 1 }] });
    expect((await seen()).ownRateBranches[0].name).toEqual(expect.any(String));
    await admin().put(f).send({ id: group, name: 'Çaylar', rateBp: 2000 }).expect(200);
    expect([await central(id), (await branchRow(id)).tax_rate_bp]).toEqual([2000, 100]);
  });

  it('kasada ürün değişince yeni ürünün şubedeki oranı yazılır', async () => {
    const other = (await admin().post('/pos/menu/items').send({ businessId: k.A.businessId, name: 'Poşet çay', price: 6_000, taxRateBp: 1000 }).expect(201)).body.id;
    await setBranch(other, { taxRateBp: 100 });
    const t = await k.ticketWith(k.M(), [[k.items.cay, 1]]);
    const line = (await k.db.query('SELECT id FROM pos_ticket_lines WHERE ticket_id = $1', [t.id])).rows[0].id;
    await admin().post(`/pos-admin/tickets/${t.id}/lines/${line}/change-product`).send({ menuItemId: other, reason: 'Yanlış giriş' }).expect((r) => { if (r.status >= 300) throw new Error(r.status + JSON.stringify(r.body)); });
    expect(await lineRates(t.id)).toEqual([100]);
  });

  it('şube ve ürün kopyası oranı taşır', async () => {
    const id = k.items.cay;
    await setBranch(id, { taxRateBp: 100 });
    const copy = (await admin().post(`/branches/${k.A.branchId}/copy`).send({ name: 'Kopya şube', parts: ['PRICES'] }).expect(201)).body.branch.id;
    expect(await branchRow(id, copy)).toMatchObject({ price: null, available: true, tax_rate_bp: 100 });
    const twin = (await admin().post(`/pos/menu/items/${id}/copy`).send({}).expect((r) => { if (r.status >= 300) throw new Error(r.status + JSON.stringify(r.body)); })).body.id;
    expect(await branchRow(twin)).toMatchObject({ tax_rate_bp: 100 });
    await setBranch(id, { taxRateBp: null });
  });

  it('yazar kasa belgesi şubenin oranını ve o oranın departmanını taşır; departman yoksa gönderilmez', async () => {
    const f = await setup(k.k);
    await setBranch(k.items.cay, { taxRateBp: 100 });
    await f.cfg();
    const t = await f.sale();
    expect((await f.act(t.id, 'SEND', {}, 422)).body.code).toBe('FISCAL_DEPARTMENT');
    await f.api.put(f.url + '/group').send({ name: 'Paketli gıda', rateBp: 100, fiscalDepartment: 9 }).expect(200);
    await f.pay(t);
    const doc = (await k.db.query("SELECT payload FROM pos_fiscal_documents WHERE ticket_id = $1 AND kind = 'RECEIPT'", [t.id])).rows[0].payload;
    expect(doc.lines.map((l: any) => [l.rateBp, l.department])).toEqual([[100, 9]]);
  });
});
