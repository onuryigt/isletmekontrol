/**
 * İşlem kayıtları: fiyat, indirim, rol, ödeme yöntemi ve fatura değişikliğinde
 * eski ve yeni değer; alış fiyatı maliyeti göremeyenden gizlenir.
 */
import { istDay, Pos5, pos5Setup } from './pos5-kit';

jest.setTimeout(120_000);

describe('işlem kaydında eski ve yeni değer', () => {
  let k: Pos5;
  let viewer: ReturnType<Pos5['kit']['api']>;
  let accountant: ReturnType<Pos5['kit']['api']>;
  const api = () => k.kit.api(k.A);
  const items = async (action: string, who = api(), lang = 'tr') => (await who.get('/audit-trail').query({ action, limit: 5 }).set('Accept-Language', lang).expect(200)).body.items;
  /** Son kaydın değişiklikleri: [satır, alan, eski, yeni]. */
  const last = async (action: string, who = api()) => (await items(action, who))[0].changes.map((c: any) => [c.item, c.field, c.from, c.to]);

  beforeAll(async () => {
    k = await pos5Setup('Kayıt Kafe', ['STOCK', 'FINANCE']);
    const role = async (name: string, permissions: string[]) => {
      await api().post('/roles').send({ name, permissions: permissions.map((permission) => ({ permission, scope: 'ACCOUNT' })) }).expect(201);
      return k.kit.api(await k.kit.invite(name, [{ businessId: k.A.businessId }], name));
    };
    viewer = await role('Kayıt gören', ['AUDIT_VIEW']);
    accountant = await role('Kayıt ve finans gören', ['AUDIT_VIEW', 'FINANCE_VIEW']);
  });
  afterAll(() => k.close());

  it('fiyat: ürün kartı, paket fiyatı, toplu değişiklik, ileri tarih ve geri alma', async () => {
    const id = k.items.cay;
    await api().patch(`/pos/menu/items/${id}`).send({ price: 2_500, name: 'Demli çay', taxRateBp: 2000 }).expect(200);
    expect(await last('pos.item_updated')).toEqual(expect.arrayContaining([[null, 'price', 2_000, 2_500], [null, 'name', 'Çay', 'Demli çay'], [null, 'taxRateBp', 1000, 2000]]));
    await api().patch(`/pos/menu/items/${id}`).send({ deliveryPrices: [{ branchId: k.A.branchId, price: 3_000 }] }).expect(200);
    await api().patch(`/pos/menu/items/${id}`).send({ deliveryPrices: [{ branchId: k.A.branchId, price: 3_500 }] }).expect(200);
    const [delivery] = await items('pos.item_updated');
    expect(delivery.changes).toEqual([expect.objectContaining({ field: 'price', label: 'Fiyat', kind: 'money', channel: 'DELIVERY', branchId: k.A.branchId, branchName: expect.any(String), from: 3_000, to: 3_500 })]);

    const bulk = (await api().put('/pos/menu/items/bulk').send({ businessId: k.A.businessId, items: [{ id, price: 2_600 }, { id: k.items.tatli, price: 11_000, taxRateBp: 2000 }] }).expect(200)).body;
    const rows = [['Demli çay', 'price', 2_500, 2_600], ['Tatlı', 'price', 10_000, 11_000], ['Tatlı', 'taxRateBp', 1000, 2000]];
    expect(await last('pos.prices_bulk_updated')).toEqual(rows);
    await api().post(`/pos/menu/price-batches/${bulk.batchId}/undo`).expect(200);
    expect(await last('pos.prices_bulk_undone')).toEqual(rows.map(([a, b, c, d]) => [a, b, d, c]));
    await api().post(`/pos/menu/items/${id}/scheduled-prices`).send({ price: 9_000, effectiveFrom: new Date(Date.now() + 86_400_000).toISOString() }).expect(201);
    expect(await last('pos.price_scheduled')).toEqual([[null, 'price', 2_500, 9_000]]);
  });

  it('indirim: tür, rol sınırı, genel kural, onay kuralı ve promosyon', async () => {
    const { businessId } = k.A;
    const d = (await api().post('/pos/ops/discounts').send({ businessId, name: 'Öğrenci', type: 'PERCENT', value: 1000 }).expect(201)).body.id;
    await api().patch(`/pos/ops/discounts/${d}`).send({ type: 'AMOUNT', value: 5_000 }).expect(200);
    expect(await last('pos.discount_saved')).toEqual([[null, 'type', 'PERCENT', 'AMOUNT'], [null, 'discountRateBp', 1000, null], [null, 'discountAmount', null, 5_000]]);
    const [en] = await items('pos.discount_saved', api(), 'en');
    expect(en.changes[0]).toMatchObject({ label: 'Type', fromText: 'Percent', toText: 'Amount' });

    const role = (await api().get('/roles').expect(200)).body.find((r: any) => r.name === 'Personel');
    const limits = (maxDiscountPercent: number) => api().put('/pos/ops/limits').send({ businessId, limits: [{ roleId: role.id, maxDiscountPercent }] }).expect(200);
    await limits(10);
    await limits(15);
    expect(await last('pos.role_limits_updated')).toEqual([['Personel', 'maxDiscountPercent', 10, 15]]);

    const policy = (serviceChargeValue: number) => api().put('/pos/ops/policy').send({ businessId, serviceChargeType: 'PERCENT', serviceChargeValue, serviceChargeAuto: false, serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false }).expect(200);
    await policy(1000);
    await policy(1200);
    expect(await last('pos.ops_policy_updated')).toEqual([[null, 'serviceChargeRateBp', 1000, 1200]]);

    const rule = (threshold: number) => api().put('/pos/ops/rules').send({ businessId, rules: [{ action: 'DISCOUNT', enabled: false, threshold }] }).expect(200);
    await rule(5);
    await rule(8);
    expect((await last('pos.approval_rules_updated')).map((r: unknown[]) => r.slice(1))).toEqual([['threshold', 5, 8]]);

    const promo = { name: 'Akşam', effectType: 'PERCENT', effectValue: 1000, itemIds: [k.items.kebap] };
    const p = (await api().post('/pos/ops/promotions').send({ businessId, ...promo }).expect(201)).body.id;
    await api().put(`/pos/ops/promotions/${p}`).send({ ...promo, effectValue: 2000, itemIds: [k.items.tatli] }).expect(200);
    expect(await last('pos.promotion_saved')).toEqual([[null, 'discountRateBp', 1000, 2000], [null, 'items', ['Kebap'], ['Tatlı']]]);
  });

  it('rol: izin izin kapsam; kişinin rolü ve birimi', async () => {
    const r = (await api().post('/roles').send({ name: 'Kasa', permissions: [{ permission: 'SALES_VIEW', scope: 'BRANCH' }, { permission: 'STOCK_VIEW', scope: 'BRANCH' }] }).expect(201)).body;
    await api().patch(`/roles/${r.id}`).send({ name: 'Kasa şefi', permissions: [{ permission: 'SALES_VIEW', scope: 'BUSINESS' }, { permission: 'FINANCE_VIEW', scope: 'BRANCH' }] }).expect(200);
    const [row] = await items('role.updated');
    expect(row.changes.map((c: any) => [c.field, c.from, c.to, c.toText])).toEqual([
      ['permission', null, 'BRANCH', 'Şube'], ['permission', 'BRANCH', 'BUSINESS', 'İşletme'], ['permission', 'BRANCH', null, null], ['name', 'Kasa', 'Kasa şefi', null],
    ]);
    const branch2 = (await api().post('/branches').send({ businessId: k.A.businessId, name: 'Moda' }).expect(201)).body.id;
    await api().patch(`/members/${k.cashier.membershipId}`).send({ roleId: r.id, units: [{ branchId: branch2 }] }).expect(200);
    expect(await last('member.updated')).toEqual([[null, 'units', [expect.any(String)], ['Moda']], [null, 'role', 'Personel', 'Kasa şefi']]);
  });

  it('ödeme yöntemi: tanımı ve alınmış ödemenin yöntemi', async () => {
    await api().patch(`/pos/payment-methods/${k.methods.meal.id}`).send({ name: 'Multinet kart', allowTip: true }).expect(200);
    expect(await last('pos.payment_method_updated')).toEqual([[null, 'name', 'Multinet', 'Multinet kart'], [null, 'allowTip', false, true]]);
    const other = (await api().post('/pos/payment-methods').send({ businessId: k.A.businessId, kind: 'OTHER', name: 'Çek' }).expect(201)).body.id;
    let t = await k.ticketWith(k.M(), [[k.items.kebap, 1]]);
    t = (await k.kit.cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id, mode: 'AMOUNT', amount: 10_000 })).ticket;
    await k.kit.cmd(k.M(), t, { type: 'PAYMENT_EDIT', paymentId: t.payments[0].id, paymentMethodId: other });
    const [row] = await items('pos.payment_corrected');
    expect(row).toMatchObject({ entityId: t.id, label: 'Adisyondaki ödemenin yöntemi değişti', actor: { fullName: 'Mine Müdür' }, branch: { id: k.A.branchId }, meta: { amount: 10_000, number: t.number } });
    expect(row.changes).toMatchObject([{ field: 'method', from: 'Nakit', to: 'Çek' }]);
  });

  it('fatura: başlık ve kalem kalem; alış fiyatı maliyet ya da finans yetkisi olmayana gitmez', async () => {
    const partyId = (await api().post('/finance/parties').send({ businessId: k.A.businessId, name: 'Süt AŞ', isSupplier: true, isCustomer: true }).expect(201)).body.id;
    const line = (productName: string, quantity: number, unitPrice: number) => ({ productName, quantity, unit: 'Adet', unitPrice, vatRate: 10 });
    const make = async (kind: string, partyType: string, no: string) =>
      (await api().post('/finance/invoices').send({ branchId: k.A.branchId, kind, partyType, partyId, documentNo: no, documentDate: istDay(1), lines: [line('Süt', 2, 77_700), line('Peynir', 1, 5_000)] }).expect(201)).body.id;
    const id = await make('PURCHASE', 'SUPPLIER', 'EY-1');
    await api().patch(`/finance/invoices/${id}`).send({ documentNo: 'EY-2', lines: [line('Süt', 3, 88_800), line('Yoğurt', 1, 1_000)] }).expect(200);

    const full = await last('ledger.invoice_updated');
    expect(full).toEqual(expect.arrayContaining([
      ['Süt', 'quantity', 2, 3], ['Süt', 'unitPrice', 77_700, 88_800], ['Yoğurt', 'quantity', null, 1], ['Peynir', 'quantity', 1, null], [null, 'documentNo', 'EY-1', 'EY-2'],
    ]));
    expect(full.some((r: unknown[]) => r[1] === 'grandTotal')).toBe(true);
    expect(await last('ledger.invoice_updated', accountant)).toEqual(full);

    const hidden = await last('ledger.invoice_updated', viewer);
    expect(hidden).toEqual(expect.arrayContaining([['Süt', 'quantity', 2, 3], [null, 'documentNo', 'EY-1', 'EY-2']]));
    const fields = new Set(hidden.map((r: unknown[]) => r[1]));
    for (const f of ['unitPrice', 'lineTotal', 'grandTotal']) expect(fields.has(f)).toBe(false);
    const file = (await viewer.get('/audit-trail/export').query({ action: 'ledger.invoice_updated' }).expect(200)).text;
    expect(file).toContain('EY-2');
    for (const secret of ['77700', '88800']) {
      expect(JSON.stringify(await items('ledger.invoice_updated', viewer))).not.toContain(secret);
      expect(file).not.toContain(secret);
    }
    // Satış faturasının fiyatı maliyet değildir.
    const sale = await make('SALES', 'CUSTOMER', 'EY-3');
    await api().patch(`/finance/invoices/${sale}`).send({ lines: [line('Süt', 2, 99_900), line('Peynir', 1, 5_000)] }).expect(200);
    expect(await last('ledger.invoice_updated', viewer)).toEqual(expect.arrayContaining([['Süt', 'unitPrice', 77_700, 99_900]]));
  });

  it('sadakat kuralı ve kademesi, şubenin kritik seviyesi, transfer fiyat kuralı', async () => {
    const { businessId, branchId } = k.A;
    await api().put('/modules/LOYALTY').send({ enabled: true }).expect(200);
    const sahil = (await api().post('/branches').send({ businessId, name: 'Sahil' }).expect(201)).body.id;
    const program = (body: object) => api().put('/loyalty/program').send({ businessId, type: 'POINTS', active: true, name: 'Kart', earnRateBp: 500, ...body }).expect(200);
    await program({});
    await program({ earnRateBp: 700, minSpend: 5_000 });
    expect(await last('loyalty.program_saved')).toEqual([[null, 'earnRateBp', 500, 700], [null, 'minSpend', 0, 5_000]]);
    const tiers = (rateBp: number, resetMonths: number | null) => api().put('/loyalty/tiers').send({ businessId, enabled: true, resetMonths, items: [{ name: 'Gümüş', threshold: 0, rateBp }, { name: 'Altın', threshold: 100_000, rateBp: 1_000 }] }).expect(200);
    await tiers(500, null);
    await tiers(600, 12);
    expect(await last('loyalty.tiers_saved')).toEqual(expect.arrayContaining([['Gümüş', 'tierRateBp', 500, 600], [null, 'resetMonths', null, 12]]));
    expect(await last('loyalty.tiers_saved')).toHaveLength(2);

    const own = (body: object) => api().put(`/loyalty/branch-programs/${sahil}`).send({ name: 'Kart', active: true, ...body }).expect(200);
    await api().post(`/loyalty/branch-programs/${sahil}/split`).send({ confirm: { cards: 0, balance: 0 } }).expect(200);
    await own({ earnRateBp: 900 });
    const [branch] = await items('loyalty.branch_program_saved');
    expect(branch.changes).toEqual([expect.objectContaining({ field: 'earnRateBp', label: 'Kazanım oranı', from: 700, to: 900 })]);

    const [unit] = (await api().get('/stock/units').expect(200)).body.items;
    const categoryId = (await api().post('/stock/categories').send({ businessId, name: 'Kuru' }).expect(201)).body.id;
    const un = (await api().post('/stock/products').send({ businessId, categoryId, name: 'Un', unitId: unit.id }).expect(201)).body.id;
    await api().put(`/stock/products/${un}/branch-levels`).send({ levels: [{ branchId, criticalLevel: 10 }] }).expect(200);
    const [level] = await items('stock.branch_levels_set', viewer);
    expect(level.changes).toEqual([expect.objectContaining({ field: 'critical', label: 'Kritik seviye', kind: 'number', branchId, branchName: expect.any(String), from: null, to: 10 })]);

    const depots = (await api().get('/stock/warehouses').expect(200)).body.items;
    const depot = (id: string) => depots.find((w: any) => w.branchId === id).id;
    const rule = (markupBp: number) => api().put('/stock/transfer-price-rules').send({ sourceWarehouseId: depot(branchId), targetWarehouseIds: [depot(sahil)], markupBp }).expect(200);
    await rule(1_000);
    await rule(1_500);
    expect(await last('stock.transfer_price_rule_saved')).toEqual([[null, 'markupBp', 1_000, 1_500]]);
    expect(await last('stock.transfer_price_rule_saved', viewer)).toEqual([]);
  });
});
