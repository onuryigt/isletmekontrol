/**
 * Ürün satış raporunda maliyet, brüt kâr ve marj (`cost=yes`): satış gününün
 * fiyatı, reçete ve seçenekler, iade, ikram, Ödenmez, süzgeçler, yetki, para
 * birimi ve dosyalar. İkram raporunun maliyeti aynı hesaptan gelir.
 */
import { unzipSync } from 'fflate';
import request from 'supertest';

import { as, signup, SignedUp, secretScan } from './helpers';
import { istDay, pos5Setup, Pos5 } from './pos5-kit';
import { ReportFilesService } from '../src/report-delivery/report-files.service';
import * as costData from '../src/sales/product-cost-data';

jest.setTimeout(180_000);

type Q = Record<string, string>;
const D1 = '2024-03-04';
const D2 = '2024-03-05';
const D3 = '2024-03-06';
const RANGE = { from: D1, to: D3 };
const COST_KEYS = ['unitCost', 'cost', 'treatCost', 'costBase', 'grossProfit', 'margin', 'coverage', 'costStatus'];
const NO_PERMISSION = 'Maliyet sütunları gösterilmedi: raporun bütün şubelerinde stok değerini görme yetkisi gerekir.';
/** Hiçbir fiyat ya da adet bu tutarları vermez; yalnız maliyetten çıkarlar. */
const SECRET = /3[.,]?071|3[.,]?191|30[.,]71|31[.,]91|2[.,]?917|29[.,]17/;

describe('ürün satış raporunda maliyet', () => {
  let k: Pos5;
  let A: SignedUp;
  let secondBranch: string;
  let unit: string;
  const push: Record<string, string> = {};
  const who: Record<'seller' | 'partial' | 'viewer' | 'manager', { token: string }> = {} as never;
  const ist = (day: string, time = '12:00') => `${day}T${time}:00+03:00`;
  const api = (p: { token: string } = A) => k.kit.api(p as SignedUp);
  const get = (slug: string, q: Q = {}, p: { token: string } = A) => api(p).get(`/sales-reports/${slug}`).query({ ...RANGE, ...q });
  const report = async (q: Q = {}, p?: { token: string }) => (await get('sell-counts', { cost: 'yes', ...q }, p).expect(200)).body;
  const row = (r: any, label: string) => r.rows.find((x: any) => x.label === label);
  const keys = (r: any) => r.columns.map((x: any) => x.key);
  const binary = (r: request.Test) => r.buffer(true).parse((res, cb) => {
    const chunks: Buffer[] = [];
    res.on('data', (d: Buffer) => chunks.push(d));
    res.on('end', () => cb(null, Buffer.concat(chunks)));
  });
  const sheet = (body: Buffer) => Object.entries(unzipSync(new Uint8Array(body))).filter(([n]) => /sheet\d+\.xml$|sharedStrings\.xml$/.test(n)).map(([, d]) => Buffer.from(d).toString('utf8')).join('\n');
  const csv = async (q: Q = {}, p?: { token: string }) => (await api(p).get('/sales-reports/sell-counts/export').query({ ...RANGE, cost: 'yes', format: 'csv', ...q }).expect(200)).text.replace(/^\uFEFF/, '').trim().split('\r\n').map((l) => l.split(';'));

  async function sell(branchId: string, sales: object[]) {
    if (!push[branchId]) {
      const src = await api().post('/sales-sources').send({ businessId: A.businessId, name: `Kasa ${branchId.slice(0, 4)}`, kind: 'API' }).expect(201);
      push[branchId] = (await api().post(`/sales-sources/${src.body.id}/keys`).send({ branchId, name: 'Kasa' }).expect(201)).body.key;
    }
    const r = await request(k.app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${push[branchId]}`).send({ sales }).expect(200);
    expect(r.body.rejected ?? r.body.errors ?? []).toHaveLength(0);
  }
  async function ingredient(name: string, prices: [string, number][]) {
    const categoryId = (await k.db.query(`SELECT id FROM stock_categories WHERE business_id = $1 LIMIT 1`, [A.businessId])).rows[0]?.id
      ?? (await api().post('/stock/categories').send({ businessId: A.businessId, name: 'Hammadde' }).expect(201)).body.id;
    const id = (await api().post('/stock/products').send({ businessId: A.businessId, categoryId, name, unitId: unit, type: 'RAW' }).expect(201)).body.id as string;
    for (const [effectiveDate, unitCost] of prices) await api().post(`/stock/products/${id}/costs`).send({ unitId: unit, unitCost, effectiveDate }).expect(201);
    return id;
  }
  const line = (productId: string, quantity = 1) => ({ productId, quantity, unitId: unit });
  const recipe = (productKey: string, name: string, lines: object[], groups: object[] = []) =>
    api().post('/stock/recipes').send({ businessId: A.businessId, kind: 'MENU', productKey, name, lines, groups }).expect(201);
  const item = (name: string, quantity: number, unitPrice: number, extra: object = {}) => ({ name, quantity, unitPrice, taxRate: 10, category: 'Kahve', ...extra });

  beforeAll(async () => {
    k = await pos5Setup('Maliyet Kafe', ['SALES', 'STOCK']);
    A = k.A;
    secondBranch = (await api().post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    const role = (name: string, extra: object[]) => api().post('/roles').send({ name, permissions: [{ permission: 'SALES_VIEW', scope: 'BUSINESS' }, ...extra] }).expect(201);
    await role('Satışçı', []);
    await role('Kısmi', [{ permission: 'STOCK_VIEW', scope: 'BRANCH' }]);
    await role('Gören', [{ permission: 'STOCK_VIEW', scope: 'BUSINESS' }]);
    await role('Yöneten', [{ permission: 'STOCK_MANAGE', scope: 'BUSINESS' }]);
    who.seller = await k.kit.invite('Satışçı', [{ businessId: A.businessId }], 'Sena Satış');
    who.partial = await k.kit.invite('Kısmi', [{ branchId: A.branchId }], 'Kaan Kısmi');
    who.viewer = await k.kit.invite('Gören', [{ businessId: A.businessId }], 'Gül Gören');
    who.manager = await k.kit.invite('Yöneten', [{ businessId: A.businessId }], 'Yusuf Yöneten');

    unit = (await api().get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'adet').id;
    const kahve = await ingredient('Kahve', [['2024-03-01', 2_917], [D2, 3_037]]);
    const inek = await ingredient('İnek sütü', [['2024-03-01', 154]]);
    const yulaf = await ingredient('Yulaf sütü', [['2024-03-01', 200]]);
    const badem = await ingredient('Badem sütü', []);
    const key = async (name: string) => (await k.db.query(`SELECT DISTINCT product_key FROM sale_items WHERE account_id = $1 AND name = $2`, [A.accountId, name])).rows[0].product_key as string;

    await sell(A.branchId, [
      // Salı fiyat değişir: pazartesi 2917 + 154 = 3071, salıdan sonra 3037 + 154 = 3191.
      { externalId: 'a1', soldAt: ist(D1), total: 220, items: [item('Latte', 2, 110)] },
      { externalId: 'a2', soldAt: ist(D2), total: 110, items: [item('Latte', 1, 110), item('Latte', 1, 110, { treat: true })] },
      // Yulaf sütü seçildi: inek sütü sayılmaz, seçenek kendi satırındadır.
      { externalId: 'a3', soldAt: ist(D2, '13:00'), total: 131, items: [item('Latte', 1, 110), item('Yulaf', 1, 11), item('Badem', 1, 10)] },
      { externalId: 'a4', soldAt: ist(D3), type: 'RETURN', total: 110, items: [item('Latte', 1, 110)] },
      { externalId: 'a5', soldAt: ist(D3, '14:00'), total: 180, items: [item('Cheesecake', 1, 165, { category: 'Tatlı' }), { name: 'Kurabiye', quantity: 1, unitPrice: 15, category: 'Tatlı' }] },
      { externalId: 'a6', soldAt: ist(D3, '15:00'), status: 'CANCELLED', total: 1_100, items: [item('Latte', 10, 110)] },
      { externalId: 'a7', soldAt: ist(D3, '16:00'), total: 11, items: [item('Ucuz', 1, 11, { category: 'Tatlı' }), item('Latte', 1, 110, { removed: true }), item('Latte', 1, 110, { waste: true })] },
    ]);
    await sell(secondBranch, [{ externalId: 'b1', soldAt: ist(D1), total: 110, items: [item('Latte', 1, 110)] }]);
    await recipe(await key('Latte'), 'Latte', [line(kahve)], [{ name: 'Süt', required: true, options: [
      { name: 'İnek', isDefault: true, lines: [line(inek)] },
      { name: 'Yulaf', saleKey: await key('Yulaf'), lines: [line(yulaf)] },
      { name: 'Badem', saleKey: await key('Badem'), lines: [line(badem)] },
    ] }]);
    await recipe(await key('Kurabiye'), 'Kurabiye', [line(yulaf)]);
    await recipe(await key('Ucuz'), 'Ucuz', [line(kahve)]);
  });
  afterAll(async () => k?.close());

  it('her satışın maliyeti kendi gününün fiyatıyla; seçenek, ikram, iade, silinen ve iptal kuralları', async () => {
    const r = await report();
    const added = r.columns.slice(keys(r).indexOf('unitCost'), keys(r).indexOf('unitCost') + 8);
    expect(added).toEqual([
      { key: 'unitCost', label: 'Ortalama adet maliyeti', kind: 'money' }, { key: 'cost', label: 'Toplam maliyet', kind: 'money' }, { key: 'treatCost', label: 'Bunun ikramı', kind: 'money' },
      { key: 'costBase', label: 'Maliyeti bilinen satış (KDV hariç)', kind: 'money' }, { key: 'grossProfit', label: 'Brüt kâr', kind: 'money' }, { key: 'margin', label: 'Kâr marjı', kind: 'percent' },
      { key: 'coverage', label: 'Maliyeti bilinen kalem', kind: 'text' }, { key: 'costStatus', label: 'Maliyet durumu', kind: 'text' },
    ]);
    // 3 × 3071 (iki şube) + satış 3191 + ikram 3191 + yulaflı 3037; iade maliyeti düşürmez.
    const cost = 3 * 3_071 + 2 * 3_191 + 3_037;
    expect(row(r, 'Latte')).toMatchObject({ revenue: 44_000, base: 40_000, cost, treatCost: 3_191, unitCost: Math.round(cost / 6), costBase: 40_000, grossProfit: 40_000 - cost, coverage: '6/6', costStatus: 'Tam', _costState: 'FULL' });
    expect(row(r, 'Yulaf')).toMatchObject({ unitCost: 200, cost: 200, grossProfit: 800, margin: 80 });
    expect(row(r, 'Badem')).toMatchObject({ cost: null, grossProfit: null, margin: null, coverage: '0/1', costStatus: 'Fiyatı olmayan malzeme var', _missingIngredients: ['Badem sütü'] });
    expect(row(r, 'Cheesecake')).toMatchObject({ cost: null, costStatus: 'Reçete yok', _recipe: '/panel/stok/receteler?ara=Cheesecake' });
    expect(row(r, 'Kurabiye')).toMatchObject({ unitCost: 200, cost: null, costStatus: 'KDV oranı yok' });
    expect(row(r, 'Ucuz')).toMatchObject({ cost: 3_037, grossProfit: 1_000 - 3_037, margin: -203.7 });
    expect(r.totals).toMatchObject({ unitCost: null, costStatus: null, cost: cost + 200 + 3_037, treatCost: 3_191, costBase: 42_000, coverage: '8/11' });
    expect(r.cards.slice(-4)).toEqual([
      expect.objectContaining({ key: 'cost', label: 'Toplam maliyet', value: r.totals.cost }), expect.objectContaining({ key: 'grossProfit', label: 'Brüt kâr', value: r.totals.grossProfit }),
      expect.objectContaining({ key: 'margin', label: 'Kâr marjı', value: r.totals.margin }), expect.objectContaining({ key: 'costCoverage', label: 'Maliyet kapsaması', value: '8/11 kalem' }),
    ]);
    expect(r.currency).toBe('TRY');
    expect(r.costInfo).toMatchObject({ state: 'OK', method: 'LAST', coveredLines: 8, totalLines: 11, uncoveredRevenue: 16_500 + 1_500 + 1_000, fallbackIngredients: 0, missingCount: 3 });
    expect(r.costInfo.text).toBe('Tahmini maliyet: satış günündeki son alış fiyatı ve bugünkü reçete. Maliyeti bilinen kalem 8/11.');
    expect(r.costInfo.missing.map((m: any) => [m.name, m.reason, m.businessId])).toEqual([['Cheesecake', 'NO_RECIPE', A.businessId], ['Kurabiye', 'NO_TAX_RATE', A.businessId], ['Badem', 'NO_PRICE', A.businessId]]);
  });

  it('toplam, görünen satırların toplamıdır; maliyet süzgece göre değişmez', async () => {
    const sum = (r: any, f: string) => r.rows.reduce((a: number, x: any) => a + (x[f] ?? 0), 0);
    for (const q of [{}, { minQty: '2' }, { deleted: 'yes' }, { category: 'Tatlı' }, { groupBy: 'category' }, { groupBy: 'group' }, { groupBy: 'accounting' }, { branchId: A.branchId }, { minQty: '2', deleted: 'yes' }] as Q[]) {
      const r = await report(q);
      for (const f of ['cost', 'treatCost', 'costBase', 'grossProfit']) expect([q, f, sum(r, f)]).toEqual([q, f, r.totals[f]]);
    }
    const few = await report({ minQty: '2' });
    expect(few.rows.map((x: any) => x.label)).toEqual(['Latte']);
    expect(few.costInfo).toMatchObject({ totalLines: 6, missingCount: 0 });
    // Yalnız latte süzülünce de fişteki yulaf seçimi görülür.
    expect(row(await report({ product: 'Latte' }), 'Latte').cost).toBe(row(await report(), 'Latte').cost);
    expect((await report({ from: '2023-01-02', to: '2023-01-03' })).totals).toMatchObject({ cost: null, grossProfit: null, margin: null, coverage: '0/0' });
  });

  it('ikram raporunun maliyeti aynı süzgeçlerle "Bunun ikramı" toplamıdır', async () => {
    for (const q of [{}, { branchId: A.branchId }, { category: 'Kahve' }] as Q[]) {
      const treats = (await get('treats', q).expect(200)).body;
      expect(treats.totals.cost).toBe(3_191);
      expect((await report(q)).totals.treatCost).toBe(treats.totals.cost);
    }
  });

  it('iade ayarı açıkken iade edilenin maliyeti düşer', async () => {
    const before = row(await report(), 'Latte').cost;
    const set = (restockReturns: boolean) => api().put('/stock/sale-deduction/settings').send({ businessId: A.businessId, saleDeduction: false, allowNegative: true, restockReturns }).expect(200);
    await set(true);
    expect(row(await report(), 'Latte').cost).toBe(before - 3_191);
    await set(false);
    expect(row(await report(), 'Latte').cost).toBe(before);
  });

  it('cost istenmezse yanıt değişmez ve maliyet sorgusu çalışmaz', async () => {
    const spy = jest.spyOn(costData, 'loadCostParts');
    const strip = (b: any) => ({ ...b, generatedAt: null });
    const plain = strip((await get('sell-counts').expect(200)).body);
    expect(strip((await get('sell-counts', { cost: 'no' }).expect(200)).body)).toEqual(plain);
    expect(spy).not.toHaveBeenCalled();
    expect(plain).not.toHaveProperty('costInfo');
    const full = strip(await report());
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
    const drop = (o: any) => Object.fromEntries(Object.entries(o).filter(([f]) => ![...COST_KEYS, '_costState', '_costReasons', '_missingIngredients', '_recipe'].includes(f)));
    const { costInfo: _info, ...rest } = full;
    expect({ ...rest, columns: rest.columns.filter((x: any) => !COST_KEYS.includes(x.key)), rows: rest.rows.map(drop), totals: drop(rest.totals), cards: rest.cards.slice(0, -4) }).toEqual(plain);
    const entry = (await api().get('/sales-reports').expect(200)).body;
    const list = Array.isArray(entry) ? entry : entry.reports ?? entry.items;
    expect(list.find((x: any) => x.slug === 'sell-counts').filters).toContain('cost');
  });

  it('bilinmeyen değer 400', async () => {
    for (const q of [{ cost: 'evet' }, { cost: 'yes', costScope: 'x' }, { cost: 'yes', costMethod: 'x' }] as Q[]) await get('sell-counts', q).expect(400);
    await get('sell-counts', { cost: 'yes', costMethod: 'LAST' }).expect(200);
  });

  it('yetki: bir şubede bile eksikse maliyet hiçbir yanıtta ve dosyada yok, satış raporu açık', async () => {
    const full = await report();
    for (const p of [who.viewer, who.manager]) expect(await report({}, p)).toMatchObject({ rows: full.rows, totals: full.totals, costInfo: full.costInfo });
    const files = k.app.get(ReportFilesService);
    files.autoStart = false;
    const file = async (p: { token: string }) => {
      const id = (await api(p).post('/report-files').send({ slug: 'sell-counts', format: 'csv', params: { ...RANGE, cost: 'yes' } }).expect(201)).body.id;
      expect(await files.process(A.accountId, id)).toBe(true);
      return (await binary(api(p).get(`/report-files/${id}/download`)).expect(200)).body.toString('utf8') as string;
    };
    const xlsx = async (p: { token: string }) => sheet((await binary(api(p).get('/sales-reports/sell-counts/export').query({ ...RANGE, cost: 'yes', format: 'xlsx' })).expect(200)).body as Buffer);
    expect(await file(who.viewer)).toMatch(/Toplam maliyet \(TL\)[\s\S]*30,37/);
    expect(await xlsx(who.viewer)).toMatch(/30\.37/);
    for (const p of [who.seller, who.partial]) {
      const r = await report({}, p);
      expect(r.costInfo).toEqual({ state: 'NO_PERMISSION', method: null, text: NO_PERMISSION, coveredLines: 0, totalLines: 0, uncoveredRevenue: 0, fallbackIngredients: 0, missingCount: 0, missing: [] });
      expect(row(r, 'Latte').revenue).toBe(44_000);
      expect(keys(r).filter((x: string) => COST_KEYS.includes(x))).toEqual([]);
      expect(r.cards.map((x: any) => x.key)).not.toContain('grossProfit');
      expect(r.totals).not.toHaveProperty('cost');
      for (const text of [secretScan(r), await file(p), await xlsx(p), JSON.stringify(await csv({}, p))]) {
        expect(text).toContain('Latte');
        expect(text).toContain(NO_PERMISSION);
        expect(text).not.toMatch(SECRET);
        expect(text).not.toMatch(/Toplam maliyet|Brüt kâr|"grossProfit"|_costState|_recipe/);
      }
    }
    expect((await report({ branchId: A.branchId }, who.partial)).costInfo.state).toBe('OK');
    expect((await report({ branchId: secondBranch }, who.partial)).costInfo.state).toBe('NO_PERMISSION');
  });

  it('dosya: boş hücre, eksi kâr, toplam satırı ve altında açıklama', async () => {
    const lines = await csv();
    const at = (l: string[], name: string) => l[lines[0].indexOf(name)];
    const of = (label: string) => lines.find((l) => l[0] === label)!;
    expect(lines[0].slice(-8)).toEqual(['Ortalama adet maliyeti (TL)', 'Toplam maliyet (TL)', 'Bunun ikramı (TL)', 'Maliyeti bilinen satış (KDV hariç) (TL)', 'Brüt kâr (TL)', 'Kâr marjı (%)', 'Maliyeti bilinen kalem', 'Maliyet durumu']);
    expect(of('Cheesecake').slice(-8)).toEqual(['', '', '', '', '', '', '0/1', 'Reçete yok']);
    expect(at(of('Ucuz'), 'Brüt kâr (TL)')).toMatch(/-20[.,]37/);
    expect(lines.at(-1)![0]).toBe('Tahmini maliyet: satış günündeki son alış fiyatı ve bugünkü reçete. Maliyeti bilinen kalem 8/11.');
    expect(at(lines.at(-3)!, 'Maliyeti bilinen kalem')).toBe('8/11');
    // cost istenmeyen dosyada açıklama satırı da yoktur.
    expect((await csv({ cost: 'no' })).map((l) => l.join(';')).join('\n')).not.toMatch(/maliyet/i);
  });

  it('Ödenmez: tamamı ödenmeyen kalem ikram, bir kısmı ödenmeyen tam maliyetli satış', async () => {
    const productKey = (await api().get('/pos/menu').query({ businessId: A.businessId }).expect(200)).body.items.find((i: any) => i.id === k.items.kebap).productKey;
    await recipe(productKey, 'Kebap', [line(await ingredient('Et', [[istDay(0), 7_000]]))]);
    const cmd = k.kit.cmd;
    const read = async () => row(await report({ from: istDay(1), to: istDay(0) }), 'Kebap');
    let t = await k.ticketWith(k.M(), [[k.items.kebap, 1]]);
    await cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.unpaid.id, reason: 'Personel yemeği' });
    expect(await read()).toMatchObject({ revenue: 0, cost: 7_000, treatCost: 7_000, costBase: 0, grossProfit: -7_000, margin: null });
    t = await k.ticketWith(k.M(), [[k.items.kebap, 1]]);
    t = (await cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id, mode: 'AMOUNT', amount: 11_000 })).ticket;
    await cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.unpaid.id, reason: 'Müşteri şikâyeti' });
    expect(await read()).toMatchObject({ revenue: 11_000, cost: 14_000, treatCost: 7_000, costBase: 10_000, grossProfit: -4_000, margin: -40, coverage: '2/2' });
  });

  it('para birimi: avro işletme kendi biriminde, birimi değişen işletmede maliyet kullanılmaz, karışık satış 409', async () => {
    // Açık kasada panel birimi değiştirmez; eski karışık kayıt veritabanından kurulur.
    const setCurrency = (currency: string) => k.db.query('UPDATE businesses SET currency = $2 WHERE id = $1', [A.businessId, currency]);
    await setCurrency('EUR');
    const other = await report();
    expect(other.currency).toBe('TRY');
    expect(other.costInfo).toMatchObject({ state: 'OK', coveredLines: 0, totalLines: 11 });
    expect(row(other, 'Latte')).toMatchObject({ cost: null, grossProfit: null, costStatus: 'Para birimi farklı', _costReasons: ['OTHER_CURRENCY'] });
    expect(other.totals).toMatchObject({ cost: null, grossProfit: null, margin: null, coverage: '0/11' });
    const E = { from: '2024-03-10', to: '2024-03-10' };
    await sell(A.branchId, [{ externalId: 'e1', soldAt: ist(E.from), total: 110, items: [item('Latte', 1, 110)] }]);
    const euro = await report(E);
    expect(euro.currency).toBe('EUR');
    expect(row(euro, 'Latte')).toMatchObject({ cost: 3_191, grossProfit: 6_809 });
    expect((await csv(E))[0]).toContain('Toplam maliyet (EUR)');
    expect((await get('sell-counts', { cost: 'yes', to: E.to }).expect(409)).body.code).toBe('MIXED_CURRENCY');
    // Satışı olmayan aralıkta iki işletmenin ayarı farklıysa durum bilgisi gelir.
    await api().post('/businesses').send({ name: 'Lira işletmesi', currency: 'TRY' }).then((r) => api().post('/branches').send({ businessId: r.body.id, name: 'Lira Şube' }).expect(201));
    const none = await report({ from: '2023-01-02', to: '2023-01-03' });
    expect(none.costInfo).toMatchObject({ state: 'MIXED_CURRENCY', method: null, text: 'Şubelerin para birimi farklı. Maliyet ve kârı görmek için tek işletme seçin.' });
    await setCurrency('TRY');
  });

  it('stok modülü bir şubede ya da bütün hesapta kapalıysa STOCK_OFF', async () => {
    const off = { state: 'STOCK_OFF', method: null, text: 'Maliyet için stok modülü açık olmalıdır.' };
    await api().put(`/modules/branches/${secondBranch}/policy`).send({ revision: 0, blocked: ['STOCK'] }).expect(200);
    const r = await report({ businessId: A.businessId });
    expect(r.costInfo).toMatchObject(off);
    expect(keys(r)).not.toContain('cost');
    expect((await report({ branchId: A.branchId })).costInfo.state).toBe('OK');
    await api().put('/modules/STOCK').send({ enabled: false }).expect(200);
    for (const p of [A, who.seller]) expect((await report({ branchId: A.branchId }, p)).costInfo).toMatchObject(off);
  });

  it('başka hesap bu satışları ve maliyetleri göremez', async () => {
    const B = await signup(k.app, 'Komşu Kafe');
    const own = as(k.app, B.token, B.accountId);
    for (const m of ['SALES', 'STOCK']) await own.put(`/modules/${m}`).send({ enabled: true }).expect(200);
    const r = (await own.get('/sales-reports/sell-counts').query({ ...RANGE, cost: 'yes' }).expect(200)).body;
    expect(r.rows).toEqual([]);
    expect(r.generatedAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    expect(secretScan(r)).not.toMatch(SECRET);
    // Denetimin kendisi: saat aranmaz, aynı tutar başka alanda yakalanır.
    expect(secretScan({ ...r, generatedAt: '2026-12-22T19:44:29.174Z' })).not.toMatch(SECRET);
    for (const leak of [{ total: 2917 }, { note: '29,17' }, { note: '2026-12-22T19:44:00.000Z 29.17' }]) expect(secretScan({ ...r, ...leak })).toMatch(SECRET);
  });
});
