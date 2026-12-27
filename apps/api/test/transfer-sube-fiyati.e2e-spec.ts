/**
 * Transfer satırının fiyat önerisi: depo çiftinin kuralı (maliyet artı oran),
 * kartın şube fiyatı ve indirimi. Yazılan fiyat korunur, eski sevkiyat değişmez. Veritabanı ortaktır: her şey
 * kendi hesabında ölçülür.
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, uniqueEmail } from './helpers';

interface Person {
  token: string;
}

describe('transferde önerilen fiyat', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let merkezM: Person;
  let subeM: Person;
  /** Transfer açar, maliyeti görmez. */
  let depocu: Person;
  let subeId: string;
  let merkezDepo: string;
  let arkaDepo: string;
  let subeDepo: string;
  let unit: Record<string, string>;
  let cat: string;

  const TR = '/stock/transfers';
  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);

  async function invite(roleId: string, units: object[], name: string): Promise<Person> {
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('fiyat'), roleId, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken };
  }
  async function card(name: string, extra: object = {}, price: number | null = 1_000, unitAbbr = 'kg') {
    const id = (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name, unitId: unit[unitAbbr], type: 'RAW', requestable: true, ...extra }).expect(201)).body.id as string;
    if (price !== null) await api(A).post('/stock/entries').send({ warehouseId: merkezDepo, lines: [{ productId: id, quantity: 100, unitId: unit[unitAbbr], unitPrice: price }] }).expect(201);
    return id;
  }
  const kg = (productId: string, quantity: number, extra: object = {}) => ({ productId, quantity, unitId: unit.kg, ...extra });
  const send = async (lines: object[], extra: object = {}, who: { token: string } = merkezM) =>
    (await api(who).post(TR).send({ sourceWarehouseId: merkezDepo, targetWarehouseId: subeDepo, force: true, lines, ...extra }).expect(201)).body;
  const view = async (id: string, who: { token: string } = merkezM) => (await api(who).get(`${TR}/${id}`).expect(200)).body;
  const patch = (id: string, body: object) => api(A).patch(`/stock/products/${id}`).send(body).expect(200);

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Fiyat Kafe');
    B = await signup(app, 'Yabancı Kafe');
    await api(A).put('/modules/STOCK').send({ enabled: true }).expect(200);
    await api(B, B).put('/modules/STOCK').send({ enabled: true }).expect(200);
    subeId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Moda' }).expect(201)).body.id;
    const roles = (await api(A).get('/roles').expect(200)).body;
    const mudur = roles.find((r: any) => r.name === 'Şube Müdürü').id;
    merkezM = await invite(mudur, [{ branchId: A.branchId }], 'Müdür Merkez');
    subeM = await invite(mudur, [{ branchId: subeId }], 'Müdür Moda');
    const sevk = (await api(A).post('/roles').send({ name: 'Depocu', permissions: [{ permission: 'STOCK_TRANSFER', scope: 'BRANCH' }] }).expect(201)).body.id;
    depocu = await invite(sevk, [{ branchId: A.branchId }], 'Depocu');
    unit = Object.fromEntries((await api(A).get('/stock/units').expect(200)).body.items.map((u: any) => [u.abbreviation, u.id]));
    arkaDepo = (await api(A).post('/stock/warehouses').send({ branchId: A.branchId, name: 'Arka depo' }).expect(201)).body.id;
    const whs = (await api(A).get('/stock/warehouses').expect(200)).body.items;
    merkezDepo = whs.find((w: any) => w.branchId === A.branchId && w.isSales).id;
    subeDepo = whs.find((w: any) => w.branchId === subeId && w.isSales).id;
    cat = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Kuru gıda' }).expect(201)).body.id;
  });
  afterAll(() => app.close());

  describe('kartın şube fiyatı ve indirimi', () => {
    it('fiyatı yazılmayan satıra şube fiyatı ve indirimi gelir; satırın birimine çevrilir', async () => {
      const p = await card('Un', { branchPrice: 1_400, branchDiscountBp: 500 });
      const t = await send([kg(p, 10), { productId: p, quantity: 500, unitId: unit.g }]);
      expect(t.lines[0]).toMatchObject({ unitPrice: 1_400, discountBp: 500, lineTotal: 13_300, priceSource: 'CARD', suggestedUnitPrice: null });
      expect(t.lines[1]).toMatchObject({ exactUnitPrice: 1.4, discountBp: 500, lineTotal: 665, priceSource: 'CARD' });
    });

    it('elle yazılan fiyat ve indirim korunur, önerilen saklanır ve işlem geçmişine yazılır', async () => {
      const p = await card('Şeker', { branchPrice: 1_400, branchDiscountBp: 500 });
      const t = await send([kg(p, 10, { unitPrice: 1_200 }), kg(p, 10, { discountBp: 0 }), kg(p, 1, { unitPrice: 1_400, discountBp: 500 })]);
      expect(t.lines[0]).toMatchObject({ unitPrice: 1_200, discountBp: 0, lineTotal: 12_000, priceSource: 'MANUAL', suggestedUnitPrice: 1_400, suggestedDiscountBp: 500 });
      expect(t.lines[1]).toMatchObject({ unitPrice: 1_400, discountBp: 0, priceSource: 'MANUAL' });
      expect(t.lines[2]).toMatchObject({ priceSource: 'CARD', suggestedUnitPrice: null });
      const log = (await api(A).get('/account/audit-logs').query({ action: 'stock.transfer_sent', limit: 100 }).expect(200)).body.items.find((i: any) => i.entityId === t.id);
      expect(log.meta.priceChanges).toEqual([
        { product: 'Şeker', suggested: 1_400, suggestedDiscountBp: 500, price: 1_200, discountBp: 0 },
        { product: 'Şeker', suggested: 1_400, suggestedDiscountBp: 500, price: 1_400, discountBp: 0 },
      ]);
    });

    it('şube fiyatı boş kart ve aynı şubedeki depo bugünkü gibi maliyetle gider', async () => {
      const plain = await card('Tuz');
      expect((await send([kg(plain, 1)])).lines[0]).toMatchObject({ unitPrice: 1_000, discountBp: 0, priceSource: 'COST' });
      expect((await send([kg(plain, 1, { unitPrice: 900 })])).lines[0]).toMatchObject({ unitPrice: 900, priceSource: 'MANUAL', suggestedUnitPrice: null });
      const p = await card('Bulgur', { branchPrice: 5_000 });
      expect((await send([kg(p, 1)], { targetWarehouseId: arkaDepo })).lines[0]).toMatchObject({ unitPrice: 1_000, priceSource: 'COST' });
      const discountOnly = await card('Mısır', { branchDiscountBp: 5_000 });
      expect((await send([kg(discountOnly, 1)])).lines[0]).toMatchObject({ unitPrice: 1_000, discountBp: 0 });
    });

    it('kart sonradan değişince eski, hazırlanan ve düzeltilen sevkiyatın fiyatı değişmez', async () => {
      const p = await card('Nohut', { branchPrice: 1_400, branchDiscountBp: 1_000 });
      const sent = await send([kg(p, 10)]);
      const waiting = await send([kg(p, 10)], { prepare: true });
      await patch(p, { branchPrice: 2_000, branchDiscountBp: null });
      expect((await view(sent.id)).lines[0]).toMatchObject({ unitPrice: 1_400, discountBp: 1_000, lineTotal: 12_600 });
      const edited = (await api(merkezM).put(`${TR}/${sent.id}`).send({ note: 'Kapıya', lines: [kg(p, 12, { id: sent.lines[0].id, unitPrice: 1_400, discountBp: 1_000 })] }).expect(200)).body;
      expect(edited.lines[0]).toMatchObject({ unitPrice: 1_400, lineTotal: 15_120, priceSource: 'CARD', suggestedUnitPrice: null });
      const gone = (await api(merkezM).post(`${TR}/${waiting.id}/dispatch`).send({}).expect(200)).body;
      expect(gone.lines[0]).toMatchObject({ unitPrice: 1_400, discountBp: 1_000, lineTotal: 12_600, priceSource: 'CARD' });
      expect((await send([kg(p, 1)])).lines[0]).toMatchObject({ unitPrice: 2_000, discountBp: 0 });
    });

    it('maliyeti hiç bilinmeyen kart şube fiyatıyla fiyatlanır; fiyat transferden sevk edilen talebe de uygulanır', async () => {
      const p = await card('Sirke', { branchPrice: 700 }, null);
      expect((await send([kg(p, 2)])).lines[0]).toMatchObject({ unitPrice: 700, unpriced: false, lineTotal: 1_400 });
      const r = (await api(subeM).post('/stock/product-requests').send({ warehouseId: subeDepo, supplyWarehouseId: merkezDepo, lines: [kg(p, 3)] }).expect(201)).body;
      await api(merkezM).post(`/stock/product-requests/${r.id}/approve`).send({}).expect(200);
      const out = (await api(merkezM).post('/stock/product-requests/ship').send({ ids: [r.id], force: true }).expect(200)).body;
      expect((await view(out.transfers[0].transferId)).lines[0]).toMatchObject({ unitPrice: 700, priceSource: 'CARD' });
    });

    it('hazırlanırken fiyatı bilinmeyen satır gönderilirken fiyatını ve indirimini alır', async () => {
      const p = await card('Kimyon', {}, null);
      const t = await send([kg(p, 10)], { prepare: true });
      expect(t).toMatchObject({ unpricedCount: 1 });
      await patch(p, { branchPrice: 800, branchDiscountBp: 1_000 });
      const gone = (await api(merkezM).post(`${TR}/${t.id}/dispatch`).send({ force: true }).expect(200)).body;
      expect(gone.lines[0]).toMatchObject({ unitPrice: 800, discountBp: 1_000, lineTotal: 7_200, priceSource: 'CARD' });
    });

    it('kart alanı: küsurat tutulur, birim değişince çevrilir, sınır dışı reddedilir', async () => {
      const p = await card('Safran', { branchPrice: 0.5 }, null, 'g');
      expect((await patch(p, { unitId: unit.kg })).body).toMatchObject({ branchPrice: 500, branchDiscountBp: null });
      expect((await patch(p, { branchDiscountBp: 250 })).body).toMatchObject({ branchPrice: 500, branchDiscountBp: 250 });
      expect((await patch(p, { name: 'Safran tel' })).body).toMatchObject({ branchPrice: 500, branchDiscountBp: 250 });
      expect((await patch(p, { branchPrice: null })).body).toMatchObject({ branchPrice: null });
      for (const body of [{ branchPrice: -1 }, { branchDiscountBp: 10_001 }, { branchDiscountBp: 1.5 }]) await api(A).patch(`/stock/products/${p}`).send(body).expect(400);
    });
  });

  describe('depo çiftinin fiyat kuralı', () => {
    const RULES = '/stock/transfer-price-rules';
    const pair = { sourceWarehouseId: '', targetWarehouseIds: [''] };
    const setRule = async (markupBp: number, extra: object = {}) => (await api(A).put(RULES).send({ ...pair, markupBp, ...extra }).expect(200)).body.items[0];
    beforeAll(() => Object.assign(pair, { sourceWarehouseId: merkezDepo, targetWarehouseIds: [subeDepo] }));
    afterEach(async () => {
      for (const r of (await api(A).get(RULES).expect(200)).body.items) await api(A).delete(`${RULES}/${r.id}`).expect(204);
      await api(A).put('/stock/sale-deduction/settings').send({ businessId: A.businessId, saleDeduction: true, allowNegative: true, restockReturns: true, costMethod: 'LAST' }).expect(200);
    });

    it('fiyat maliyete yüzde eklenerek gelir, karttaki şube fiyatından önce gelir; elle değişiklik kaydedilir', async () => {
      const p = await card('Makarna', { branchPrice: 5_000, branchDiscountBp: 500 });
      await setRule(1_500);
      const t = await send([kg(p, 10), kg(p, 1, { unitPrice: 1_100 }), { productId: p, quantity: 100, unitId: unit.g }]);
      expect(t.lines[0]).toMatchObject({ unitPrice: 1_150, discountBp: 0, lineTotal: 11_500, priceSource: 'RULE' });
      expect(t.lines[1]).toMatchObject({ unitPrice: 1_100, priceSource: 'MANUAL', suggestedUnitPrice: 1_150, suggestedDiscountBp: 0 });
      expect(t.lines[2]).toMatchObject({ exactUnitPrice: 1.15, lineTotal: 115, priceSource: 'RULE' });
      const log = (await api(A).get('/account/audit-logs').query({ action: 'stock.transfer_sent', limit: 100 }).expect(200)).body.items.find((i: any) => i.entityId === t.id);
      expect(log.meta.priceChanges).toEqual([{ product: 'Makarna', suggested: 1_150, suggestedDiscountBp: 0, price: 1_100, discountBp: 0 }]);
      // Kural yalnız bu çiftte geçerlidir.
      expect((await send([kg(p, 1)], { targetWarehouseId: arkaDepo })).lines[0]).toMatchObject({ unitPrice: 1_000, priceSource: 'COST' });
    });

    it('kural ve maliyet sonradan değişince eski, düzeltilen ve hazırlanan sevkiyat değişmez', async () => {
      const p = await card('Salça');
      await setRule(1_500);
      const sent = await send([kg(p, 10)]);
      const waiting = await send([kg(p, 10)], { prepare: true });
      const rule = await setRule(5_000);
      expect((await api(A).get(RULES).expect(200)).body.items).toEqual([expect.objectContaining({ id: rule.id, markupBp: 5_000 })]);
      await api(A).post('/stock/entries').send({ warehouseId: merkezDepo, confirmPriceDeviation: true, lines: [{ productId: p, quantity: 1, unitId: unit.kg, unitPrice: 2_000 }] }).expect(201);
      expect((await view(sent.id)).lines[0]).toMatchObject({ unitPrice: 1_150, lineTotal: 11_500, priceSource: 'RULE' });
      const line = kg(p, 20, { id: sent.lines[0].id, unitPrice: 1_150, discountBp: 0 });
      expect((await api(merkezM).put(`${TR}/${sent.id}`).send({ lines: [line, kg(p, 1)] }).expect(200)).body.lines.map((l: any) => [l.unitPrice, l.priceSource])).toEqual([[1_150, 'RULE'], [3_000, 'RULE']]);
      expect((await api(merkezM).post(`${TR}/${waiting.id}/dispatch`).send({}).expect(200)).body.lines[0]).toMatchObject({ unitPrice: 1_150, priceSource: 'RULE' });
    });

    it('fiyat işletmenin maliyet yöntemiyle tutar: son alış ve ağırlıklı ortalama', async () => {
      const p = await card('Zeytinyağı');
      await api(A).post('/stock/entries').send({ warehouseId: merkezDepo, confirmPriceDeviation: true, lines: [{ productId: p, quantity: 300, unitId: unit.kg, unitPrice: 2_000 }] }).expect(201);
      await setRule(1_000);
      expect((await send([kg(p, 1)])).lines[0]).toMatchObject({ unitPrice: 2_200, priceSource: 'RULE' });
      await api(A).put('/stock/sale-deduction/settings').send({ businessId: A.businessId, saleDeduction: true, allowNegative: true, restockReturns: true, costMethod: 'AVERAGE' }).expect(200);
      // (100 × 1000 + 300 × 2000) ÷ 400 = 1750; yüzde 10 fazlası 1925.
      const form = (await api(merkezM).post(`${TR}/prices`).send({ sourceWarehouseId: merkezDepo, targetWarehouseId: subeDepo, lines: [{ productId: p, unitId: unit.kg }] }).expect(200)).body;
      expect(form).toMatchObject({ markupBp: 1_000, items: [{ source: 'RULE', unitPrice: 1_925, unitCost: 1_750 }] });
      expect((await send([kg(p, 1)])).lines[0]).toMatchObject({ unitPrice: 1_925, priceSource: 'RULE' });
    });

    it('maliyeti bilinmeyen malda kural uygulanmaz: kartın şube fiyatı gelir, o da yoksa fiyat bilinmez', async () => {
      const withPrice = await card('Defne', { branchPrice: 300 }, null);
      const without = await card('Sumak', {}, null);
      await setRule(2_000);
      const t = await send([kg(withPrice, 1), kg(without, 1)]);
      expect(t.lines[0]).toMatchObject({ unitPrice: 300, priceSource: 'CARD' });
      expect(t.lines[1]).toMatchObject({ unpriced: true, priceSource: null });
    });

    it('kuralı kaynak şubede stok yöneten yazar; alan şube oranı görmez, başka hesap erişemez', async () => {
      const rule = await setRule(1_500, { note: 'Bayi' });
      expect(rule).toMatchObject({ markupBp: 1_500, note: 'Bayi', canEdit: true, crossBusiness: false });
      expect((await api(subeM).get(RULES).expect(200)).body.items).toEqual([]);
      expect((await api(depocu).get(RULES).expect(200)).body.items[0]).toMatchObject({ id: rule.id, markupBp: null, canEdit: false });
      await api(subeM).put(RULES).send({ ...pair, markupBp: 0 }).expect(403);
      await api(depocu).put(RULES).send({ ...pair, markupBp: 0 }).expect(403);
      await api(subeM).delete(`${RULES}/${rule.id}`).expect(403);
      await api(B, B).put(RULES).send({ ...pair, markupBp: 0 }).expect(404);
      await api(B, B).delete(`${RULES}/${rule.id}`).expect(404);
      expect((await api(B, B).get(RULES).expect(200)).body.items).toEqual([]);
      await api(A).put(RULES).send({ ...pair, targetWarehouseIds: [merkezDepo], markupBp: 1 }).expect(400);
      for (const markupBp of [-1, 100_001, 1.5]) await api(A).put(RULES).send({ ...pair, markupBp }).expect(400);
      const targets = (await api(merkezM).get(`${TR}/targets`).query({ sourceWarehouseId: merkezDepo }).expect(200)).body;
      expect(targets.acceptsPriceRules).toBe(true);
      expect(targets.items.find((w: any) => w.id === subeDepo).hasPriceRule).toBe(true);
      expect(targets.items.find((w: any) => w.id === arkaDepo).hasPriceRule).toBe(false);
      const p = await card('Biber');
      const t = await send([kg(p, 1)]);
      expect((await view(t.id, subeM)).lines[0]).toMatchObject({ unitPrice: 1_150, priceSource: null });
    });

    it('aynı çifte aynı anda iki kayıt tek kural bırakır', async () => {
      const r = await Promise.all([1_000, 2_000].map((markupBp) => api(A).put(RULES).send({ ...pair, markupBp })));
      expect(r.map((x) => x.status)).toEqual([200, 200]);
      expect((await api(A).get(RULES).expect(200)).body.items).toHaveLength(1);
    });
  });

  describe('öneri ucu ve görünürlük', () => {
    it('forma satır birimiyle fiyat verir, kayıt açmaz', async () => {
      const p = await card('Kakao', { branchPrice: 1_450, branchDiscountBp: 200 });
      const q = await card('Çay');
      const body = { sourceWarehouseId: merkezDepo, targetWarehouseId: subeDepo, lines: [{ productId: p, unitId: unit.g }, { productId: q, unitId: unit.kg }] };
      const r = (await api(merkezM).post(`${TR}/prices`).send(body).expect(200)).body;
      expect(r.priceHidden).toBe(false);
      expect(r.items[0]).toMatchObject({ source: 'CARD', unitPrice: 1, exactUnitPrice: 1.45, discountBp: 200 });
      expect(r.items[1]).toMatchObject({ source: 'COST', unitPrice: 1_000, exactUnitPrice: null, discountBp: 0 });
      await api(subeM).post(`${TR}/prices`).send(body).expect(403);
      await api(B, B).post(`${TR}/prices`).send(body).expect(404);
    });

    it('maliyeti görmeyen fiyatı görmez ama öneri uygulanır; alan şube önerinin kaynağını görmez', async () => {
      const p = await card('Vanilya', { branchPrice: 1_400 });
      const body = { sourceWarehouseId: merkezDepo, targetWarehouseId: subeDepo, lines: [{ productId: p, unitId: unit.kg }] };
      const r = (await api(depocu).post(`${TR}/prices`).send(body).expect(200)).body;
      expect(r).toMatchObject({ priceHidden: true, items: [{ source: null, unitPrice: null, discountBp: null }] });
      const t = await send([kg(p, 2)], {}, depocu);
      expect(t.lines[0]).toMatchObject({ unitPrice: null, priceSource: null });
      expect((await view(t.id)).lines[0]).toMatchObject({ unitPrice: 1_400, priceSource: 'CARD' });
      const manual = await send([kg(p, 2, { unitPrice: 1_300 })]);
      expect((await view(manual.id, subeM)).lines[0]).toMatchObject({ unitPrice: 1_300, priceSource: null, suggestedUnitPrice: null, suggestedDiscountBp: null });
    });
  });

  describe('ürün talebinde birim fiyat ve toplam', () => {
    const PR = '/stock/product-requests';
    const ask = async (lines: object[], who: { token: string } = subeM) => (await api(who).post(PR).send({ warehouseId: subeDepo, supplyWarehouseId: merkezDepo, lines }).expect(201)).body;
    const seen = async (id: string, who: { token: string } = subeM) => (await api(who).get(`${PR}/${id}`).expect(200)).body;

    it('talepte görünen fiyat ve toplam, sevk edilen transferinkiyle aynıdır; onayda miktarla değişir', async () => {
      const p = await card('Bulgur talep', { branchPrice: 1_400, branchDiscountBp: 500 }), q = await card('Pirinç talep');
      const r = await ask([kg(p, 10), { productId: q, quantity: 500, unitId: unit.g }]);
      expect(r.pricing).toEqual({ currency: 'TRY', total: 13_800, unpricedCount: 0 });
      expect(r.lines[0]).toMatchObject({ unitPrice: 1_400, exactUnitPrice: null, discountBp: 500, lineTotal: 13_300 });
      expect(r.lines[1]).toMatchObject({ unitPrice: 1, exactUnitPrice: null, discountBp: 0, lineTotal: 500 });
      const approved = (await api(merkezM).post(`${PR}/${r.id}/approve`).send({ lines: [{ lineId: r.lines[0].id, approvedQuantity: 4 }] }).expect(200)).body;
      expect(approved.pricing).toMatchObject({ total: 5_820 });
      const out = (await api(merkezM).post(`${PR}/ship`).send({ ids: [r.id], force: true }).expect(200)).body;
      expect((await view(out.transfers[0].transferId)).totalAmount).toBe(5_820);
      // Sevk edilen talepte geçerli tutar transferindir; bugünkü kart fiyatıyla yeniden hesaplanmaz.
      const shipped = await seen(r.id);
      expect(shipped.pricing).toBeNull();
      expect(shipped.lines[0]).toMatchObject({ unitPrice: null, lineTotal: null });
    });

    it('maliyeti bilinmeyen ürün toplamı sıfır göstermez, sayısı ayrıca gelir', async () => {
      const p = await card('Tarhun talep', {}, null), q = await card('Nane talep');
      const r = await ask([kg(p, 3), kg(q, 2)]);
      expect(r.pricing).toMatchObject({ total: 2_000, unpricedCount: 1 });
      expect(r.lines[0]).toMatchObject({ unitPrice: null, lineTotal: null });
      expect((await ask([kg(p, 1)])).pricing).toMatchObject({ total: null, unpricedCount: 1 });
    });

    it('stok maliyetini görmeyen kişi talepte, hesapta ve ürün listesinde fiyat görmez', async () => {
      const p = await card('Kekik talep', { branchPrice: 1_400 });
      const talep = (await api(A).post('/roles').send({ name: 'Talep açan', permissions: [{ permission: 'STOCK_REQUEST', scope: 'BRANCH' }] }).expect(201)).body.id;
      const isteyen = await invite(talep, [{ branchId: subeId }], 'Talep Açan');
      const r = await ask([kg(p, 2)], isteyen);
      expect(r.pricing).toBeNull();
      expect(r.lines[0]).toMatchObject({ unitPrice: null, exactUnitPrice: null, discountBp: null, lineTotal: null });
      expect((await seen(r.id)).pricing).toMatchObject({ total: 2_800 });
      const check = async (who: { token: string }) => (await api(who).post(`${PR}/check`).send({ warehouseId: subeDepo, supplyWarehouseId: merkezDepo, lines: [kg(p, 2)] }).expect(200)).body.pricing;
      expect(await check(isteyen)).toBeNull();
      expect(await check(subeM)).toEqual({ currency: 'TRY', total: 2_800, unpricedCount: 0, lines: [{ productId: p, unitPrice: 1_400, exactUnitPrice: null, discountBp: 0, lineTotal: 2_800 }] });
      const listed = async (who: { token: string }, warehouseId?: string) => (await api(who).get(`${PR}/catalog`).query({ supplyWarehouseId: merkezDepo, ...(warehouseId ? { warehouseId } : {}) }).expect(200)).body;
      const own = await listed(subeM, subeDepo);
      expect(own.pricesCurrency).toBe('TRY');
      expect(own.items.find((i: any) => i.id === p)).toMatchObject({ unitPrice: 1_400, discountBp: 0 });
      for (const list of [await listed(isteyen, subeDepo), await listed(subeM)]) {
        expect(list.pricesCurrency).toBeNull();
        expect(list.items.find((i: any) => i.id === p)).toMatchObject({ unitPrice: null, discountBp: null });
      }
    });
  });
});
