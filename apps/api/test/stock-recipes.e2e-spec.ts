/**
 * 50. aşama: stok 2 (reçete, birim maliyet, satıştan düşüm, envanter sayımı,
 * depo transferi, tüketim raporu, alış faturasının stok etkisi).
 *
 * Modül kapalıyken uçlar çalışmaz; reçete maliyeti zorunlu opsiyonla
 * hesaplanır; kasadan gelen fiş bir kez düşülür, değişince farkı, iptal
 * edilince tamamı geri yazılır; dosyadan aktarma geri alınınca düşüm de
 * geri alınır; sayım onaylanana kadar stoğa dokunmaz; transfer iki depoyu,
 * faturalıysa üç belgeyi yazar. Hesaplar arası ayrım ayrıca denenir.
 */
import { INestApplication } from '@nestjs/common';
import { unzipSync } from 'fflate';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const TZ = 'Europe/Istanbul';
const DAY = 86_400_000;
const istDay = (back: number) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - back * DAY));
/** Geçmiş bir günün öğle saati (UTC 09:00 = İstanbul 12:00). */
const noonOf = (back: number) => {
  const d = new Date(istDay(back) + 'T00:00:00Z');
  d.setUTCHours(9, 0, 0, 0);
  return d.toISOString();
};

interface Person {
  token: string;
  membershipId: string;
}

describe('stok 2', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let bm: Person; // Merkez şube müdürü
  let kmgr: Person; // Kadıköy şube müdürü
  let sl: Person; // Merkez vardiya sorumlusu (yalnızca sayım ve zayi)
  let staff: Person; // Merkez personeli
  let unit: Record<string, string>;
  let merkezDepo: string;
  let kadikoyDepo: string;
  let sogukOda: string;
  let catKahve: string;
  let catSoguk: string;
  let kahve: string; // kg
  let sut: string; // lt
  let yulaf: string; // lt
  let bardak: string; // adet
  let seker: string; // kg
  let surup: string; // yarı mamul, lt
  let krema: string; // lt (sayım için)
  let apiKey: string;
  let latteKey: string;
  let yulafKey: string;
  let latteRecipe: string;
  let surupRecipe: string;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const D0 = istDay(0);
  const D1 = istDay(1);
  const push = (key: string) => request(app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${key}`);
  const recently = () => new Date(Date.now() - 60_000).toISOString();

  async function invite(roleName: string, units: object[], name: string): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const roleId = roles.body.find((r: any) => r.name === roleName).id;
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('stok2'), roleId, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }

  const level = async (warehouseId: string, productId: string) => {
    const r = await db.query(`SELECT quantity::float8 AS q FROM stock_levels WHERE warehouse_id = $1 AND product_id = $2`, [warehouseId, productId]);
    return r.rows[0]?.q ?? 0;
  };
  const saleMoves = async (saleExternalId: string) => {
    const r = await db.query(
      `SELECT m.product_id, SUM(m.quantity)::float8 AS q FROM stock_movements m JOIN sales s ON s.id = m.source_id
        WHERE m.source_type = 'SALE' AND s.external_id = $1 AND s.account_id = $2 GROUP BY m.product_id`,
      [saleExternalId, A.accountId],
    );
    return Object.fromEntries(r.rows.map((x) => [x.product_id, Math.round(x.q * 10_000) / 10_000]));
  };
  const syncOf = async (saleExternalId: string) => {
    const r = await db.query(`SELECT y.* FROM stock_sale_syncs y JOIN sales s ON s.id = y.sale_id WHERE s.external_id = $1 AND s.account_id = $2`, [saleExternalId, A.accountId]);
    return r.rows[0] ?? null;
  };
  const auditActions = async (action: string) => (await api(A).get('/account/audit-logs').query({ action, limit: 100 }).expect(200)).body.items as any[];

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Reçete Kafe');
    B = await signup(app, 'Başka Kafe');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    bm = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Müdür Merkez');
    kmgr = await invite('Şube Müdürü', [{ branchId: kadikoyId }], 'Müdür Kadıköy');
    sl = await invite('Vardiya Sorumlusu', [{ branchId: A.branchId }], 'Sorumlu Merkez');
    staff = await invite('Personel', [{ branchId: A.branchId }], 'Ali Personel');
    const src = await api(A).post('/sales-sources').send({ businessId: A.businessId, name: 'Kasa', kind: 'API' }).expect(201);
    apiKey = (await api(A).post(`/sales-sources/${src.body.id}/keys`).send({ branchId: A.branchId, name: 'Kasa 1' }).expect(201)).body.key;
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  // -------------------------------------------------------------------------
  describe('modül', () => {
    it('kapalıyken yeni uçlar 403 MODULE_DISABLED döner; kasadan gelen satış stoğa dokunmaz', async () => {
      await push(apiKey)
        .send({ sales: [{ externalId: 'K0', soldAt: recently(), total: 90, items: [{ name: 'Latte', quantity: 1, unitPrice: 90, category: 'Kahve' }] }] })
        .expect(200);
      const id = A.businessId;
      for (const res of [
        await api(A).get('/stock/recipes').query({ businessId: id }),
        await api(A).get('/stock/recipes/sale-products').query({ businessId: id }),
        await api(A).post('/stock/recipes').send({ businessId: id, kind: 'MENU', name: 'Latte', lines: [] }),
        await api(A).get('/stock/costs').query({ businessId: id }),
        await api(A).post('/stock/costs/recalculate').send({ businessId: id }),
        await api(A).get('/stock/sale-deduction/settings').query({ businessId: id }),
        await api(A).put('/stock/sale-deduction/settings').send({ businessId: id, saleDeduction: true, allowNegative: true, restockReturns: false }),
        await api(A).get('/stock/sale-deduction'),
        await api(A).post('/stock/sale-deduction/backfill').send({ businessId: id, from: D1, to: D0 }),
        await api(A).get('/stock/counts'),
        await api(sl).post('/stock/counts').send({ warehouseIds: [id] }),
        await api(A).get('/stock/counts/check').query({ branchId: A.branchId, date: D0 }),
        await api(A).get('/stock/transfers'),
        await api(bm).post('/stock/transfers').send({ sourceWarehouseId: id, targetWarehouseId: id, lines: [{ productId: id, quantity: 1, unitId: id }] }),
        await api(A).get('/stock/consumption'),
        await api(A).get('/stock/usage'),
      ]) {
        expect(res.status).toBe(403);
        expect(res.body).toMatchObject({ code: 'MODULE_DISABLED', module: 'STOCK' });
      }
      const r = await db.query(`SELECT count(*)::int AS n FROM stock_sale_syncs WHERE account_id = $1`, [A.accountId]);
      expect(r.rows[0].n).toBe(0);
    });

    it('açılınca yeni izinler rollere dağılır', async () => {
      await api(A).put('/modules/STOCK').send({ enabled: true }).expect(200);
      await api(B, B).put('/modules/STOCK').send({ enabled: true }).expect(200);
      const perms = await api(A).get('/me/access').expect(200);
      expect(perms.body.modules.STOCK).toBe(true);
      // Personel hiçbir yeni uca giremez.
      await api(staff).get('/stock/counts').expect(403);
      await api(staff).get('/stock/transfers').expect(403);
      await api(staff).get('/stock/recipes').query({ businessId: A.businessId }).expect(403);
      // Vardiya sorumlusu sayım yapar ama reçete, maliyet ve transfer göremez.
      await api(sl).get('/stock/counts').expect(200);
      await api(sl).get('/stock/recipes').query({ businessId: A.businessId }).expect(403);
      await api(sl).get('/stock/costs').query({ businessId: A.businessId }).expect(403);
      await api(sl).get('/stock/transfers').expect(403);
      // Şube müdürü reçeteyi görür, yazamaz.
      await api(bm).get('/stock/recipes').query({ businessId: A.businessId }).expect(200);
      await api(bm).post('/stock/recipes').send({ businessId: A.businessId, kind: 'MENU', name: 'Olmaz', lines: [] }).expect(403);
      await api(bm).put('/stock/sale-deduction/settings').send({ businessId: A.businessId, saleDeduction: true, allowNegative: true, restockReturns: false }).expect(403);
    });

    it('kartlar, depolar ve girişler hazırlanır', async () => {
      const units = await api(A).get('/stock/units').expect(200);
      unit = Object.fromEntries(units.body.items.map((u: any) => [u.abbreviation, u.id]));
      const whs = await api(A).get('/stock/warehouses').expect(200);
      merkezDepo = whs.body.items.find((w: any) => w.branchId === A.branchId && w.isSales).id;
      kadikoyDepo = whs.body.items.find((w: any) => w.branchId === kadikoyId && w.isSales).id;
      sogukOda = (await api(A).post('/stock/warehouses').send({ branchId: A.branchId, name: 'Soğuk Oda' }).expect(201)).body.id;
      catKahve = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Kahve malzemeleri' }).expect(201)).body.id;
      catSoguk = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Soğuk ürünler' }).expect(201)).body.id;
      const product = async (name: string, unitAbbr: string, extra: object = {}) =>
        (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: catKahve, name, unitId: unit[unitAbbr], type: 'RAW', ...extra }).expect(201)).body.id as string;
      kahve = await product('Kahve çekirdeği', 'kg', { code: 'KHV-1' });
      sut = await product('Süt', 'lt', { displayUnitId: unit.ml });
      yulaf = await product('Yulaf sütü', 'lt');
      bardak = await product('Karton bardak', 'adet');
      seker = await product('Şeker', 'kg');
      surup = await product('Karamel şurubu', 'lt', { type: 'SEMI' });
      krema = await product('Krema', 'lt', { categoryId: catSoguk });
      await api(bm)
        .post('/stock/entries')
        .send({
          warehouseId: merkezDepo,
          entryDate: D1,
          lines: [
            { productId: kahve, quantity: 2, unitId: unit.kg, unitPrice: 60_000 },
            { productId: sut, quantity: 10, unitId: unit.lt, unitPrice: 4_000 },
            { productId: yulaf, quantity: 5, unitId: unit.lt, unitPrice: 10_000 },
            { productId: bardak, quantity: 100, unitId: unit.adet, unitPrice: 150 },
            { productId: seker, quantity: 5, unitId: unit.kg, unitPrice: 4_000 },
          ],
        })
        .expect(201);
      await api(bm).post('/stock/entries').send({ warehouseId: sogukOda, entryDate: D1, lines: [{ productId: krema, quantity: 4, unitId: unit.lt, unitPrice: 5_000 }] }).expect(201);
      expect(await level(merkezDepo, kahve)).toBe(2);
      expect(await level(sogukOda, krema)).toBe(4);
    });
  });

  // -------------------------------------------------------------------------
  describe('reçete ve maliyet', () => {
    it('kasadan satılan ürünler reçetesiz olarak listelenir', async () => {
      await push(apiKey)
        .send({
          sales: [
            {
              externalId: 'K1',
              soldAt: recently(),
              total: 210,
              items: [
                { name: 'Latte', quantity: 1, unitPrice: 90, category: 'Kahve' },
                { name: 'Yulaf Sütü', quantity: 1, unitPrice: 20, category: 'Ekstra' },
                { name: 'Su', quantity: 2, unitPrice: 50, category: 'İçecek' },
              ],
            },
          ],
        })
        .expect(200);
      const list = await api(A).get('/stock/recipes').query({ businessId: A.businessId, kind: 'MENU' }).expect(200);
      const latte = list.body.items.find((i: any) => i.name === 'Latte');
      expect(latte).toMatchObject({ status: 'MISSING', recipeId: null, soldQuantity: 2, salePrice: 9_000 });
      latteKey = latte.productKey;
      yulafKey = list.body.items.find((i: any) => i.name === 'Yulaf Sütü').productKey;
      expect(list.body.total.missing).toBe(3);
      const picker = await api(A).get('/stock/recipes/sale-products').query({ businessId: A.businessId, q: 'yulaf' }).expect(200);
      expect(picker.body.items.map((i: any) => i.key)).toEqual([yulafKey]);
    });

    it('yarı mamul reçetesi verimle birim maliyet çıkarır; döngü reddedilir', async () => {
      const res = await api(A)
        .post('/stock/recipes')
        .send({ businessId: A.businessId, kind: 'SEMI', stockProductId: surup, yieldQuantity: 1, explodeOnSale: true, lines: [{ productId: seker, quantity: 500, unitId: unit.g }] })
        .expect(201);
      surupRecipe = res.body.id;
      // 500 g şeker = 0,5 kg × 40,00 TL = 20,00 TL; verim 1 lt.
      expect(res.body).toMatchObject({ kind: 'SEMI', name: 'Karamel şurubu', yieldQuantity: 1, stockProductUnit: 'lt' });
      expect(res.body.cost).toMatchObject({ cost: 2_000, unitCost: 2_000, incomplete: false });
      expect(res.body.lines[0]).toMatchObject({ productName: 'Şeker', quantity: 500, unit: 'g', baseQuantity: 0.5, baseUnit: 'kg' });
      // Şurup kendi reçetesinde kullanılamaz.
      await api(A).put(`/stock/recipes/${surupRecipe}`).send({ lines: [{ productId: surup, quantity: 1, unitId: unit.lt }] }).expect(400);
      // Aynı karta ikinci reçete açılmaz.
      await api(A).post('/stock/recipes').send({ businessId: A.businessId, kind: 'SEMI', stockProductId: surup, lines: [] }).expect(409);
    });

    it('menü reçetesi zorunlu opsiyonun varsayılanıyla maliyetlenir; aralık ve marj verilir', async () => {
      const res = await api(A)
        .post('/stock/recipes')
        .send({
          businessId: A.businessId,
          kind: 'MENU',
          productKey: latteKey,
          name: 'Latte',
          category: 'Kahve',
          lines: [
            { productId: kahve, quantity: 18, unitId: unit.g },
            { productId: bardak, quantity: 1, unitId: unit.adet },
          ],
          groups: [
            {
              name: 'Süt seçimi',
              required: true,
              options: [
                { name: 'Normal süt', isDefault: true, lines: [{ productId: sut, quantity: 200, unitId: unit.ml }] },
                { name: 'Yulaf sütü', saleKey: yulafKey, extraPrice: 2_000, lines: [{ productId: yulaf, quantity: 200, unitId: unit.ml }] },
              ],
            },
            { name: 'Şurup', required: false, options: [{ name: 'Karamel', lines: [{ productId: surup, quantity: 20, unitId: unit.ml }] }] },
          ],
        })
        .expect(201);
      latteRecipe = res.body.id;
      // Ana: 18 g kahve (10,80) + bardak (1,50) = 12,30; varsayılan süt 8,00 → 20,30.
      // En yüksek: yulaf (20,00) ve karamel (0,40) → 32,70. Satış 90,00 TL.
      expect(res.body.cost).toMatchObject({ cost: 2_030, min: 2_030, max: 3_270, incomplete: false, grossProfit: 6_970, margin: 77.4 });
      expect(res.body.effectiveSalePrice).toBe(9_000);
      expect(res.body.groups.map((g: any) => [g.name, g.required, g.options.length])).toEqual([
        ['Süt seçimi', true, 2],
        ['Şurup', false, 1],
      ]);
      const list = await api(A).get('/stock/recipes').query({ businessId: A.businessId, kind: 'MENU' }).expect(200);
      expect(list.body.items.find((i: any) => i.name === 'Latte')).toMatchObject({ status: 'RECIPE', recipeId: latteRecipe, cost: 2_030, margin: 77.4 });
      // Opsiyon satırı ayrı ürün olarak gelir ve reçeteye eşlidir.
      expect(list.body.items.find((i: any) => i.name === 'Yulaf Sütü')).toMatchObject({ status: 'OPTION' });
      const costs = await api(bm).get('/stock/costs').query({ businessId: A.businessId }).expect(200);
      expect(costs.body.items.find((i: any) => i.id === latteRecipe)).toMatchObject({ cost: 2_030, costMin: 2_030, costMax: 3_270, salePrice: 9_000, salePriceSource: 'POS', margin: 77.4 });
      expect(costs.body.canManage).toBe(false);
      // Birim yanlışsa (kahveye adet) reçete reddedilir.
      await api(A).post('/stock/recipes').send({ businessId: A.businessId, kind: 'MENU', name: 'Bozuk', lines: [{ productId: kahve, quantity: 1, unitId: unit.adet }] }).expect(400);
    });

    it('ürün yok sayılır ve geri alınır', async () => {
      const suKey = (await api(A).get('/stock/recipes').query({ businessId: A.businessId, kind: 'MENU', q: 'su' }).expect(200)).body.items.find((i: any) => i.name === 'Su').productKey;
      await api(bm).post('/stock/recipes/ignore').send({ businessId: A.businessId, productKey: suKey, name: 'Su', ignored: true }).expect(403);
      await api(A).post('/stock/recipes/ignore').send({ businessId: A.businessId, productKey: suKey, name: 'Su', ignored: true }).expect(200);
      const ignored = await api(A).get('/stock/recipes').query({ businessId: A.businessId, kind: 'MENU', status: 'ignored' }).expect(200);
      expect(ignored.body.items.map((i: any) => i.name)).toEqual(['Su']);
      await api(A).post('/stock/recipes/ignore').send({ businessId: A.businessId, productKey: suKey, name: 'Su', ignored: false }).expect(200);
      const missing = await api(A).get('/stock/recipes').query({ businessId: A.businessId, kind: 'MENU', status: 'missing' }).expect(200);
      expect(missing.body.items.map((i: any) => i.name)).toEqual(['Su']);
      await api(A).post('/stock/recipes/ignore').send({ businessId: A.businessId, productKey: suKey, name: 'Su', ignored: true }).expect(200);
      expect((await auditActions('stock.recipe_ignored')).length).toBe(3);
    });

    it('elle maliyet kaydı ve yeniden hesaplama maliyet geçmişine yazılır', async () => {
      await api(bm).post(`/stock/products/${sut}/costs`).send({ unitId: unit.lt, unitCost: 5_000 }).expect(403);
      const res = await api(A).post(`/stock/products/${sut}/costs`).send({ unitId: unit.lt, unitCost: 5_000, note: 'Yeni fiyat listesi' }).expect(201);
      expect(res.body).toBeDefined();
      const card = await api(A).get(`/stock/products/${sut}`).expect(200);
      expect(card.body.product.lastCost).toBe(5_000);
      const history = await api(A).get(`/stock/products/${sut}/costs`).expect(200);
      expect(history.body.items.map((i: any) => [i.source, i.unitCost])).toEqual(expect.arrayContaining([['MANUAL', 5_000], ['ENTRY', 4_000]]));
      // Latte maliyeti 8,00 → 10,00 süt farkıyla 22,30 olur; geçmişte neden yazılır.
      const detail = await api(A).get(`/stock/costs/${latteRecipe}`).expect(200);
      expect(detail.body).toMatchObject({ cost: 2_230 });
      expect(detail.body.history[0]).toMatchObject({ cost: 2_230, reason: expect.stringContaining('Süt') });
      const recalc = await api(A).post('/stock/costs/recalculate').send({ businessId: A.businessId }).expect(200);
      expect(recalc.body).toEqual({ changed: expect.any(Number) });
      const insights = await api(A).get(`/stock/products/${sut}/insights`).expect(200);
      expect(insights.body.usedIn.map((u: any) => [u.recipeName, u.option])).toEqual([['Latte', 'Süt seçimi: Normal süt']]);
      // Maliyet listesi dışa aktarılır.
      const csv = await api(A).get('/stock/costs/export').query({ businessId: A.businessId, format: 'csv' }).expect(200);
      expect(csv.text).toContain('Latte');
    });

    it('arşivlenen reçete listeden çıkar, geri alınır', async () => {
      const res = await api(A).post(`/stock/recipes/${surupRecipe}/archive`).expect(200);
      expect(res.body.archived).toBe(true);
      const semi = await api(A).get('/stock/recipes').query({ businessId: A.businessId, kind: 'SEMI' }).expect(200);
      expect(semi.body.items.find((i: any) => i.stockProductId === surup)).toMatchObject({ status: 'MISSING', recipeId: null });
      await api(A).post(`/stock/recipes/${surupRecipe}/restore`).expect(200);
      const again = await api(A).get('/stock/recipes').query({ businessId: A.businessId, kind: 'SEMI' }).expect(200);
      expect(again.body.items.find((i: any) => i.stockProductId === surup)).toMatchObject({ status: 'RECIPE', recipeId: surupRecipe });
    });
  });

  // -------------------------------------------------------------------------
  describe('satıştan düşüm', () => {
    it('ayar açılınca başlangıç bugündür; önceki fişler düşülmez', async () => {
      const off = await api(bm).get('/stock/sale-deduction/settings').query({ businessId: A.businessId }).expect(200);
      expect(off.body).toMatchObject({ saleDeduction: false, allowNegative: true, restockReturns: false, deductSince: null, canManage: false });
      const on = await api(A).put('/stock/sale-deduction/settings').send({ businessId: A.businessId, saleDeduction: true, allowNegative: true, restockReturns: false }).expect(200);
      expect(on.body).toMatchObject({ saleDeduction: true, deductSince: D0 });
      await api(A).put('/stock/sale-deduction/settings').send({ businessId: A.businessId, saleDeduction: true, allowNegative: true, restockReturns: false, deductSince: istDay(-2) }).expect(400);
      // K1 ayardan önce geldi: yeniden gelmedikçe düşülmez.
      expect(await syncOf('K1')).toBeNull();
    });

    it('kasadan gelen fiş reçeteyle düşülür; aynı fiş yeniden gelince ikinci kez düşülmez', async () => {
      const sale = {
        externalId: 'K2',
        soldAt: recently(),
        total: 300,
        items: [
          { name: 'Latte', quantity: 2, unitPrice: 90, category: 'Kahve' },
          { name: 'Yulaf Sütü', quantity: 1, unitPrice: 20, category: 'Ekstra' },
          { name: 'Su', quantity: 1, unitPrice: 50, category: 'İçecek' },
          { name: 'Kurabiye', quantity: 1, unitPrice: 60, category: 'Tatlı' },
        ],
      };
      const before = { kahve: await level(merkezDepo, kahve), sut: await level(merkezDepo, sut), yulaf: await level(merkezDepo, yulaf), bardak: await level(merkezDepo, bardak) };
      await push(apiKey).send({ sales: [sale] }).expect(200);
      // 2 latte: 36 g kahve, 2 bardak; bir latte yulaf (opsiyon satırı), diğeri varsayılan süt.
      // Fişte yulaf seçildiği için zorunlu süt grubu varsayılanı düşülmez.
      expect(await saleMoves('K2')).toEqual({ [kahve]: -0.036, [bardak]: -2, [yulaf]: -0.2 });
      const sync = await syncOf('K2');
      expect(sync).toMatchObject({ status: 'PARTIAL', missing_count: 1, insufficient_count: 0 });
      expect(sync.lines.map((l: any) => [l.name, l.status])).toEqual([
        ['Latte', 'DEDUCTED'],
        ['Yulaf Sütü', 'OPTION'],
        ['Su', 'IGNORED'],
        ['Kurabiye', 'NO_RECIPE'],
      ]);
      await push(apiKey).send({ sales: [sale] }).expect(200);
      expect(await saleMoves('K2')).toEqual({ [kahve]: -0.036, [bardak]: -2, [yulaf]: -0.2 });
      expect(await level(merkezDepo, kahve)).toBeCloseTo(before.kahve - 0.036, 4);
      expect(await level(merkezDepo, sut)).toBe(before.sut);
      // Hareket defterinde satış olarak görünür.
      const moves = await api(A).get('/stock/movements').query({ productId: bardak, types: 'SALE' }).expect(200);
      expect(moves.body.items[0]).toMatchObject({ type: 'SALE', createdByName: 'Satıştan düşüm' });
    });

    it('fiş değişince yalnızca farkı, iptal edilince tamamı geri yazılır', async () => {
      await push(apiKey)
        .send({ sales: [{ externalId: 'K3', soldAt: recently(), total: 90, items: [{ name: 'Latte', quantity: 1, unitPrice: 90, category: 'Kahve' }] }] })
        .expect(200);
      expect(await saleMoves('K3')).toEqual({ [kahve]: -0.018, [bardak]: -1, [sut]: -0.2 });
      await push(apiKey)
        .send({ sales: [{ externalId: 'K3', soldAt: recently(), total: 270, items: [{ name: 'Latte', quantity: 3, unitPrice: 90, category: 'Kahve' }] }] })
        .expect(200);
      expect(await saleMoves('K3')).toEqual({ [kahve]: -0.054, [bardak]: -3, [sut]: -0.6 });
      const moves = await db.query(`SELECT count(*)::int AS n FROM stock_movements m JOIN sales s ON s.id = m.source_id WHERE s.external_id = 'K3' AND s.account_id = $1`, [A.accountId]);
      expect(moves.rows[0].n).toBe(6);
      await push(apiKey)
        .send({ sales: [{ externalId: 'K3', soldAt: recently(), total: 270, status: 'CANCELLED', items: [{ name: 'Latte', quantity: 3, unitPrice: 90, category: 'Kahve' }] }] })
        .expect(200);
      expect(await saleMoves('K3')).toEqual({ [kahve]: 0, [bardak]: 0, [sut]: 0 });
      expect(await syncOf('K3')).toMatchObject({ status: 'REVERSED' });
    });

    it('düşüm listesi reçetesiz satılan ürünleri toplar; personel göremez', async () => {
      const res = await api(bm).get('/stock/sale-deduction').query({ from: D1, to: D0 }).expect(200);
      expect(res.body.total.byStatus).toMatchObject({ PARTIAL: 1, REVERSED: 1 });
      expect(res.body.missing).toEqual([expect.objectContaining({ name: 'Kurabiye', quantity: 1, receipts: 1 })]);
      expect(res.body.canBackfill).toBe(false);
      await api(staff).get('/stock/sale-deduction').expect(403);
      await api(sl).get('/stock/sale-deduction').expect(403);
    });

    it('geriye dönük düşüm önce önizlenir, sonra yazılır; yetkisi olmayan çalıştıramaz', async () => {
      await push(apiKey)
        .send({ sales: [{ externalId: 'K4', soldAt: noonOf(3), total: 90, items: [{ name: 'Latte', quantity: 1, unitPrice: 90, category: 'Kahve' }] }] })
        .expect(200);
      expect(await syncOf('K4')).toBeNull();
      await api(bm).post('/stock/sale-deduction/backfill').send({ businessId: A.businessId, from: istDay(3), to: istDay(3) }).expect(403);
      const dry = await api(A).post('/stock/sale-deduction/backfill').send({ businessId: A.businessId, from: istDay(3), to: istDay(3), dryRun: true }).expect(200);
      expect(dry.body).toMatchObject({ dryRun: true, saleCount: 1, syncedCount: 0, pendingCount: 1, result: null });
      expect(await syncOf('K4')).toBeNull();
      const run = await api(A).post('/stock/sale-deduction/backfill').send({ businessId: A.businessId, from: istDay(3), to: istDay(3) }).expect(200);
      expect(run.body.result).toMatchObject({ processed: 1, changed: 1, deducted: 1 });
      expect(await saleMoves('K4')).toEqual({ [kahve]: -0.018, [bardak]: -1, [sut]: -0.2 });
      // Ayarı açıldıktan sonra fiş yeniden gelirse (zaten uzlaştırıldı) yine aynı kalır.
      await push(apiKey)
        .send({ sales: [{ externalId: 'K4', soldAt: noonOf(3), total: 90, items: [{ name: 'Latte', quantity: 1, unitPrice: 90, category: 'Kahve' }] }] })
        .expect(200);
      expect(await saleMoves('K4')).toEqual({ [kahve]: -0.018, [bardak]: -1, [sut]: -0.2 });
      expect((await auditActions('stock.sale_backfill')).length).toBe(1);
    });

    it('gün kesimi değişip fişin günü kayınca eski günün geriye dönük düşümü stoğu geri almaz; gerçekten silinen fiş geri alınır', async () => {
      const sale = (externalId: string) => ({ externalId, soldAt: noonOf(5), total: 90, items: [{ name: 'Latte', quantity: 1, unitPrice: 90, category: 'Kahve' }] });
      const backfill = async (day: string, extra: object = {}) =>
        (await api(A).post('/stock/sale-deduction/backfill').send({ businessId: A.businessId, from: day, to: day, ...extra }).expect(200)).body;
      await push(apiKey).send({ sales: [sale('K-KAYAN'), sale('K-SILINEN')] }).expect(200);
      await backfill(istDay(5));
      const dusum = { [kahve]: -0.018, [bardak]: -1, [sut]: -0.2 };
      expect(await saleMoves('K-KAYAN')).toEqual(dusum);
      const stok = await level(merkezDepo, bardak);

      await db.query(`UPDATE sales SET business_date = $1::date WHERE external_id = 'K-KAYAN' AND account_id = $2`, [istDay(6), A.accountId]);
      await db.query(`DELETE FROM sales WHERE external_id = 'K-SILINEN' AND account_id = $1`, [A.accountId]);

      expect(await backfill(istDay(5), { dryRun: true })).toMatchObject({ saleCount: 0, syncedCount: 0, pendingCount: 0, orphanCount: 1 });
      // Kayan fiş yeni gününde zaten düşülmüş görünür, bekliyor sayılmaz.
      expect(await backfill(istDay(6), { dryRun: true })).toMatchObject({ saleCount: 1, syncedCount: 1, pendingCount: 0, orphanCount: 0 });

      expect(await backfill(istDay(5))).toMatchObject({ orphanCount: 1 });
      expect(await saleMoves('K-KAYAN')).toEqual(dusum);
      expect(await syncOf('K-KAYAN')).toMatchObject({ status: 'DEDUCTED' });
      expect(await level(merkezDepo, bardak)).toBe(stok + 1); // yalnız silinen fişin bardağı döner
      // Yeni günün düşümü ikinci kez yazmaz.
      await backfill(istDay(6));
      expect(await saleMoves('K-KAYAN')).toEqual(dusum);
      expect(await level(merkezDepo, bardak)).toBe(stok + 1);
    });

    it('stok eksiye düşmesin seçiliyse yetmeyen kart düşülmez ve fiş işaretlenir', async () => {
      await api(A).put('/stock/sale-deduction/settings').send({ businessId: A.businessId, saleDeduction: true, allowNegative: false, restockReturns: false }).expect(200);
      const have = await level(merkezDepo, bardak);
      await push(apiKey)
        .send({ sales: [{ externalId: 'K5', soldAt: recently(), total: 9000, items: [{ name: 'Latte', quantity: have + 5, unitPrice: 90, category: 'Kahve' }] }] })
        .expect(200);
      const moves = await saleMoves('K5');
      expect(moves[bardak]).toBeUndefined();
      expect(await level(merkezDepo, bardak)).toBe(have);
      const sync = await syncOf('K5');
      expect(sync).toMatchObject({ status: 'PARTIAL' });
      expect(sync.insufficient_count).toBeGreaterThan(0);
      expect(sync.lines[0].status).toBe('INSUFFICIENT');
      // Fişi geri çevirip ayarı eski haline getir.
      await push(apiKey)
        .send({ sales: [{ externalId: 'K5', soldAt: recently(), total: 9000, status: 'CANCELLED', items: [{ name: 'Latte', quantity: have + 5, unitPrice: 90, category: 'Kahve' }] }] })
        .expect(200);
      expect(Object.values(await saleMoves('K5')).every((q) => q === 0)).toBe(true);
      await api(A).put('/stock/sale-deduction/settings').send({ businessId: A.businessId, saleDeduction: true, allowNegative: true, restockReturns: false }).expect(200);
    });

    it('dosyadan aktarılan satış düşülür; aktarma geri alınınca düşüm de geri alınır', async () => {
      const src = await api(A).post('/sales-sources').send({ businessId: A.businessId, name: 'Kasa dosyası', kind: 'FILE', branchId: A.branchId }).expect(201);
      const rows = [
        ['Fiş', 'Tarih', 'Ürün', 'Adet', 'Tutar'],
        ['D1', `${D0} 00:01`, 'Latte', '2', '180,00'],
      ];
      const mapping = { rowMode: 'ITEM', dateOrder: 'YMD', decimalSeparator: ',', columns: { externalId: 'Fiş', date: 'Tarih', itemName: 'Ürün', quantity: 'Adet', lineTotal: 'Tutar' } };
      const imp = await api(A).post(`/sales-sources/${src.body.id}/imports`).send({ fileName: 'satis.csv', rows, mapping }).expect(201);
      expect(await saleMoves('D1')).toEqual({ [kahve]: -0.036, [bardak]: -2, [sut]: -0.4 });
      const bardakBefore = await level(merkezDepo, bardak);
      await api(A).post(`/sales-sources/imports/${imp.body.importId}/undo`).expect(200);
      expect(await level(merkezDepo, bardak)).toBe(bardakBefore + 2);
      const left = await db.query(`SELECT count(*)::int AS n FROM stock_sale_syncs y WHERE y.account_id = $1 AND NOT EXISTS (SELECT 1 FROM sales s WHERE s.id = y.sale_id)`, [A.accountId]);
      expect(left.rows[0].n).toBe(0);
      const rev = await db.query(`SELECT type, quantity::float8 AS q FROM stock_movements WHERE account_id = $1 AND product_id = $2 AND type = 'SALE_REVERSAL' ORDER BY created_at DESC LIMIT 1`, [A.accountId, bardak]);
      expect(rev.rows[0]).toEqual({ type: 'SALE_REVERSAL', q: 2 });
    });
  });

  // -------------------------------------------------------------------------
  describe('alış faturasının stok etkisi', () => {
    let supplierId: string;
    let invoiceId: string;

    it('taslak fatura stoğa dokunmaz; onaylanınca giriş yazılır ve son alış fiyatı güncellenir', async () => {
      await api(A).put('/modules/FINANCE').send({ enabled: true }).expect(200);
      supplierId = (await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'Kahve Toptan', isSupplier: true }).expect(201)).body.id;
      const before = await level(merkezDepo, kahve);
      const inv = await api(A)
        .post('/finance/invoices')
        .send({
          branchId: A.branchId,
          kind: 'PURCHASE',
          partyType: 'SUPPLIER',
          partyId: supplierId,
          documentNo: 'KT-1',
          documentDate: D0,
          stockWarehouseId: merkezDepo,
          lines: [
            { productName: 'Kahve çekirdeği', quantity: 2, unit: 'kg', unitPrice: 70_000, vatRate: 1, stockProductId: kahve, stockUnitId: unit.kg },
            { productName: 'Servis bedeli', quantity: 1, unit: 'adet', unitPrice: 1_000, vatRate: 20 },
          ],
        })
        .expect(201);
      invoiceId = inv.body.id;
      expect(await level(merkezDepo, kahve)).toBe(before);
      const detail = await api(A).get(`/finance/invoices/${invoiceId}`).expect(200);
      expect(detail.body).toMatchObject({ stockWarehouseId: merkezDepo, stockEntryId: null });
      expect(detail.body.lines[0]).toMatchObject({ stockProductId: kahve, stockUnitId: unit.kg });
      const ok = await api(A).post(`/finance/invoices/${invoiceId}/approve`).expect(200);
      expect(ok.body.applied.map((e: any) => e.key)).toContain('STOCK');
      expect(await level(merkezDepo, kahve)).toBeCloseTo(before + 2, 4);
      const card = await api(A).get(`/stock/products/${kahve}`).expect(200);
      expect(card.body.product.lastCost).toBe(70_000);
      const after = await api(A).get(`/finance/invoices/${invoiceId}`).expect(200);
      expect(after.body.stockEntryId).toEqual(expect.any(String));
      // Faturadan gelen giriş stok ekranından iptal edilemez.
      await api(A).post(`/stock/entries/${after.body.stockEntryId}/cancel`).send({ reason: 'Yanlış giriş yapıldı' }).expect(409);
      // Kahve maliyeti değişti: latte maliyet geçmişine yazıldı (18 g × 700 TL/kg = 12,60).
      const costs = await api(A).get(`/stock/costs/${latteRecipe}`).expect(200);
      expect(costs.body.cost).toBe(1_260 + 150 + 1_000);
    });

    it('onay kaldırılınca giriş iptal edilir', async () => {
      const before = await level(merkezDepo, kahve);
      await api(A).post(`/finance/invoices/${invoiceId}/unapprove`).send({ reason: 'Fiyat yanlış girildi' }).expect(200);
      expect(await level(merkezDepo, kahve)).toBeCloseTo(before - 2, 4);
      const card = await api(A).get(`/stock/products/${kahve}`).expect(200);
      expect(card.body.product.lastCost).toBe(60_000);
    });

    it('başka şubenin deposu kalmış eski belge onaylanmaz, stok hiçbir şubeye yazılmaz', async () => {
      const other = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Depo şubesi' }).expect(201)).body.id as string;
      const wrong = (await db.query(`INSERT INTO stock_warehouses (id, account_id, business_id, branch_id, name, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, 'Uzak depo', now()) RETURNING id`, [A.accountId, A.businessId, other])).rows[0].id as string;
      const inv = (await api(A).post('/finance/invoices').send({
        branchId: A.branchId, kind: 'PURCHASE', partyType: 'SUPPLIER', partyId: supplierId, documentNo: 'KT-ESKI', documentDate: D0, stockWarehouseId: merkezDepo,
        lines: [{ productName: 'Kahve çekirdeği', quantity: 1, unit: 'kg', unitPrice: 70_000, vatRate: 1, stockProductId: kahve, stockUnitId: unit.kg }],
      }).expect(201)).body.id as string;
      await db.query('UPDATE ledger_invoices SET stock_warehouse_id = $1 WHERE id = $2', [wrong, inv]);
      const before = await level(merkezDepo, kahve);
      const res = await api(A).post(`/finance/invoices/${inv}/approve`).expect(409);
      expect(res.body.message).toContain('başka şubeye ait');
      expect((await api(A).get(`/finance/invoices/${inv}`).expect(200)).body).toMatchObject({ stockEntryId: null });
      expect((await db.query('SELECT 1 FROM stock_levels WHERE warehouse_id = $1', [wrong])).rowCount).toBe(0);
      expect(await level(merkezDepo, kahve)).toBe(before);
    });

    it('başka hesabın deposu ya da kartı faturaya bağlanamaz', async () => {
      await api(B, B).put('/modules/FINANCE').send({ enabled: true }).expect(200);
      const party = (await api(B, B).post('/finance/parties').send({ businessId: B.businessId, name: 'Tedarikçi', isSupplier: true }).expect(201)).body.id;
      const body = {
        branchId: B.branchId,
        kind: 'PURCHASE',
        partyType: 'SUPPLIER',
        partyId: party,
        documentNo: 'X-1',
        documentDate: D0,
        lines: [{ productName: 'Kahve', quantity: 1, unit: 'kg', unitPrice: 100, vatRate: 1, stockProductId: kahve }],
      };
      await api(B, B).post('/finance/invoices').send(body).expect(400);
      await api(B, B).post('/finance/invoices').send({ ...body, lines: [{ ...body.lines[0], stockProductId: undefined }], stockWarehouseId: merkezDepo }).expect(400);
    });
  });

  // -------------------------------------------------------------------------
  describe('envanter sayımı', () => {
    let countId: string;

    it('sayım kartı açılır; aynı depo ve güne ikincisi açılmaz', async () => {
      const dry = await api(sl).post('/stock/counts').send({ warehouseIds: [sogukOda], categoryIds: [catSoguk], dryRun: true }).expect(201);
      expect(dry.body).toMatchObject({ dryRun: true, created: [], preview: [expect.objectContaining({ warehouseName: 'Soğuk Oda', lineCount: 1 })] });
      const res = await api(sl).post('/stock/counts').send({ warehouseIds: [sogukOda], categoryIds: [catSoguk], note: 'Ay sonu' }).expect(201);
      countId = res.body.created[0];
      const again = await api(sl).post('/stock/counts').send({ warehouseIds: [sogukOda] }).expect(201);
      expect(again.body).toMatchObject({ created: [], skipped: [expect.objectContaining({ countId })] });
      await api(kmgr).post('/stock/counts').send({ warehouseIds: [sogukOda] }).expect(403);
    });

    it('sayım yapan kör sayar; sayılan miktar stoğa dokunmaz', async () => {
      const blind = await api(sl).get(`/stock/counts/${countId}`).expect(200);
      expect(blind.body).toMatchObject({ blind: true, status: 'OPEN', can: { count: true, submit: true, approve: false } });
      expect(blind.body.lines[0]).toMatchObject({ productName: 'Krema', expectedQuantity: null, unitCost: null });
      const scan = await api(sl).get(`/stock/counts/${countId}/scan`).query({ code: (await api(A).get(`/stock/products/${krema}`).expect(200)).body.product.code }).expect(200);
      expect(scan.body).toMatchObject({ productId: krema, onList: true });
      await api(sl).post(`/stock/counts/${countId}/entries`).send({ entries: [{ productId: krema, quantity: 2_000, unitId: unit.ml }] }).expect(200);
      await api(sl).post(`/stock/counts/${countId}/entries`).send({ entries: [{ productId: krema, quantity: 1_500, unitId: unit.ml, add: true }] }).expect(200);
      const open = await api(bm).get(`/stock/counts/${countId}`).expect(200);
      expect(open.body.blind).toBe(false);
      expect(open.body.lines[0]).toMatchObject({ countedQuantity: 3.5, expectedQuantity: 4, diff: -0.5, diffAmount: -2_500 });
      expect(await level(sogukOda, krema)).toBe(4);
    });

    it('onaya gönderilir; yalnızca düzeltme yetkisi olan onaylar ve fark düzeltme hareketi olarak yazılır', async () => {
      const sent = await api(sl).post(`/stock/counts/${countId}/submit`).expect(200);
      expect(sent.body.status).toBe('SUBMITTED');
      await api(sl).post(`/stock/counts/${countId}/entries`).send({ entries: [{ productId: krema, quantity: 1, unitId: unit.lt }] }).expect(409);
      await api(sl).post(`/stock/counts/${countId}/approve`).send({ approveAll: true }).expect(403);
      await api(bm).post(`/stock/counts/${countId}/approve`).send({ approveAll: true }).expect(403);
      await api(A).post(`/stock/counts/${countId}/approve`).send({}).expect(400);
      expect(await level(sogukOda, krema)).toBe(4);
      const ok = await api(A).post(`/stock/counts/${countId}/approve`).send({ approveAll: true }).expect(200);
      expect(ok.body).toMatchObject({ status: 'APPROVED', total: { diffAmount: -2_500, minus: 1 } });
      expect(await level(sogukOda, krema)).toBe(3.5);
      const mv = await db.query(`SELECT type, quantity::float8 AS q FROM stock_movements WHERE source_type = 'STOCK_COUNT' AND source_id = $1`, [countId]);
      expect(mv.rows).toEqual([{ type: 'COUNT_CORRECTION', q: -0.5 }]);
      await api(A).post(`/stock/counts/${countId}/archive`).expect(409);
    });

    it('onay kaldırılınca düzeltme geri yazılır ve sayım yeniden açılır', async () => {
      await api(A).post(`/stock/counts/${countId}/reopen`).send({ reason: 'kısa' }).expect(400);
      const res = await api(A).post(`/stock/counts/${countId}/reopen`).send({ reason: 'Raf arkası sayılmamış' }).expect(200);
      expect(res.body).toMatchObject({ status: 'OPEN', reopenReason: 'Raf arkası sayılmamış' });
      expect(await level(sogukOda, krema)).toBe(4);
      const list = await api(A).get('/stock/counts').expect(200);
      expect(list.body.items.find((i: any) => i.id === countId)).toMatchObject({ status: 'OPEN' });
      const check = await api(A).get('/stock/counts/check').query({ branchId: A.branchId, date: D0 }).expect(200);
      expect(check.body.total).toMatchObject({ diffAmount: check.body.items.reduce((s: number, i: any) => s + (i.diffAmount ?? 0), 0), unpriced: 0 });
      // Depo ve ürün süzgeci: satır, toplam ve dosya aynı kapsamı izler.
      const filtered = async (q: object, who = api(A)) => (await who.get('/stock/counts/check').query({ branchId: A.branchId, date: D0, ...q }).expect(200)).body;
      const one = await filtered({ warehouseId: sogukOda, q: 'KREMA' });
      expect(one.items.map((i: any) => i.productName)).toEqual(['Krema']);
      expect(one.warehouses.map((w: any) => w.id)).toEqual([sogukOda]);
      expect(one.total).toMatchObject({ diffAmount: -2_500, unpriced: 0, products: 1, counted: 1 });
      expect((await filtered({ q: one.items[0].productCode.toLowerCase() })).items.map((i: any) => i.productId)).toContain(krema);
      expect(await filtered({ q: 'olmayan ürün' })).toMatchObject({ items: [], total: { diffAmount: 0, products: 0 } });
      expect(await filtered({ warehouseId: kadikoyDepo })).toMatchObject({ warehouses: [], items: [] });
      expect((await filtered({ q: 'krema' }, api(sl))).total).toMatchObject({ diffAmount: null, unpriced: null });
      const file = async (q: string) => (await api(A).get('/stock/counts/check/export').query({ branchId: A.branchId, date: D0, format: 'csv', q }).expect(200)).text;
      expect(await file('krem')).toContain('Krema');
      expect(await file('olmayan ürün')).not.toContain('Krema');
      const csv = await api(A).get(`/stock/counts/${countId}/export`).query({ format: 'csv' }).expect(200);
      expect(csv.text).toContain('Krema');
      expect((await auditActions('stock.count_reopened')).length).toBe(1);
    });

    it('başka şubenin ve başka hesabın sayımı görülmez', async () => {
      const k = await api(kmgr).get(`/stock/counts/${countId}`);
      expect([403, 404]).toContain(k.status);
      await api(B, B).get(`/stock/counts/${countId}`).expect(404);
      await api(B, B).post(`/stock/counts/${countId}/entries`).send({ entries: [{ productId: krema, quantity: 1 }] }).expect(404);
    });
  });

  // -------------------------------------------------------------------------
  describe('depo transferi', () => {
    let transitId: string;
    let invoicedId: string;

    it('aynı şube içinde transfer hemen teslim alınır', async () => {
      const before = { src: await level(merkezDepo, sut), dst: await level(sogukOda, sut) };
      const res = await api(bm).post('/stock/transfers').send({ sourceWarehouseId: merkezDepo, targetWarehouseId: sogukOda, lines: [{ productId: sut, quantity: 2_000, unitId: unit.ml }] }).expect(201);
      expect(res.body).toMatchObject({ status: 'RECEIVED', documentNo: expect.stringMatching(/^TRF-\d{8}-\d{3}$/) });
      expect(await level(merkezDepo, sut)).toBeCloseTo(before.src - 2, 4);
      expect(await level(sogukOda, sut)).toBeCloseTo(before.dst + 2, 4);
    });

    it('şubeler arası transfer yolda kalır; hedef şube teslim alır', async () => {
      const before = await level(merkezDepo, bardak);
      const res = await api(bm)
        .post('/stock/transfers')
        .send({ sourceWarehouseId: merkezDepo, targetWarehouseId: kadikoyDepo, note: 'Hafta sonu takviyesi', lines: [{ productId: bardak, quantity: 10, unitId: unit.adet, unitPrice: 200, discountBp: 1_000 }] })
        .expect(201);
      transitId = res.body.id;
      expect(res.body).toMatchObject({ status: 'IN_TRANSIT', totalAmount: 1_800, can: { edit: true, receive: false } });
      expect(await level(merkezDepo, bardak)).toBe(before - 10);
      expect(await level(kadikoyDepo, bardak)).toBe(0);
      // Gönderen düzeltebilir (yolda iken).
      const upd = await api(bm).put(`/stock/transfers/${transitId}`).send({ lines: [{ productId: bardak, quantity: 12, unitId: unit.adet, unitPrice: 200 }] }).expect(200);
      expect(upd.body).toMatchObject({ totalAmount: 2_400 });
      expect(await level(merkezDepo, bardak)).toBe(before - 12);
      await api(bm).post(`/stock/transfers/${transitId}/receive`).expect(403);
      const inbox = await api(kmgr).get('/stock/transfers').query({ direction: 'IN', from: D1, to: D0 }).expect(200);
      expect(inbox.body.items.map((i: any) => i.id)).toContain(transitId);
      const got = await api(kmgr).post(`/stock/transfers/${transitId}/receive`).expect(200);
      expect(got.body).toMatchObject({ status: 'RECEIVED', receivedByName: 'Müdür Kadıköy' });
      expect(await level(kadikoyDepo, bardak)).toBe(12);
      await api(bm).put(`/stock/transfers/${transitId}`).send({ lines: [{ productId: bardak, quantity: 1, unitId: unit.adet }] }).expect(409);
    });

    it('teslim alınan transfer iptal edilince iki taraf geri yazılır', async () => {
      const before = await level(merkezDepo, bardak);
      // Merkez müdürü Kadıköy'ü kapsamadığı için teslim alınmış transferi iptal edemez.
      await api(bm).post(`/stock/transfers/${transitId}/cancel`).send({ reason: 'Yanlış depoya gönderildi' }).expect(403);
      const res = await api(A).post(`/stock/transfers/${transitId}/cancel`).send({ reason: 'Yanlış depoya gönderildi' }).expect(200);
      expect(res.body.status).toBe('CANCELLED');
      expect(await level(merkezDepo, bardak)).toBe(before + 12);
      expect(await level(kadikoyDepo, bardak)).toBe(0);
      const types = await db.query(`SELECT DISTINCT type FROM stock_movements WHERE source_type = 'STOCK_TRANSFER' AND source_id = $1 `, [transitId]);
      expect(types.rows.map((r) => r.type).sort()).toEqual(['TRANSFER_IN', 'TRANSFER_OUT', 'TRANSFER_REVERSAL']);
    });

    it('stok yetmezse transfer reddedilir; onaylanınca eksiye gönderilir', async () => {
      const have = await level(merkezDepo, yulaf);
      const res = await api(bm).post('/stock/transfers').send({ sourceWarehouseId: merkezDepo, targetWarehouseId: sogukOda, lines: [{ productId: yulaf, quantity: have + 1, unitId: unit.lt }] }).expect(409);
      expect(res.body.code).toBe('INSUFFICIENT_STOCK');
      expect(await level(merkezDepo, yulaf)).toBe(have);
    });

    it('faturalı transfer kaynakta satış faturası ve irsaliye, hedefte alış faturası yazar', async () => {
      const before = await level(merkezDepo, kahve);
      const res = await api(A)
        .post('/stock/transfers')
        .send({ sourceWarehouseId: merkezDepo, targetWarehouseId: kadikoyDepo, receiveNow: true, invoiced: true, vatRate: 10, lines: [{ productId: kahve, quantity: 500, unitId: unit.g, unitPrice: 30 }] })
        .expect(201);
      invoicedId = res.body.id;
      expect(res.body).toMatchObject({ status: 'RECEIVED', invoiced: true, totalAmount: 15_000 });
      // Faturaların tutarı: 150,00 TL + %10 KDV.
      expect(res.body.invoices.map((i: any) => i.grandTotal)).toEqual([16_500, 16_500, 16_500]);
      expect(res.body.invoices.map((i: any) => [i.kind, i.status, i.documentNo]).sort()).toEqual(
        [
          ['DISPATCH', 'APPROVED', res.body.documentNo],
          ['PURCHASE', 'APPROVED', res.body.documentNo],
          ['SALES', 'APPROVED', res.body.documentNo],
        ].sort(),
      );
      expect(await level(merkezDepo, kahve)).toBeCloseTo(before - 0.5, 4);
      // Alış faturası stoğu ikinci kez artırmaz: miktarı transfer yazdı.
      expect(await level(kadikoyDepo, kahve)).toBe(0.5);
      const purchase = res.body.invoices.find((i: any) => i.kind === 'PURCHASE');
      await api(A).patch(`/finance/invoices/${purchase.id}`).send({ description: 'değişiklik' }).expect(409);
      await api(A).post(`/finance/invoices/${purchase.id}/unapprove`).send({ reason: 'Deneme amaçlı kaldırma' }).expect(409);
      // Aynı şube içinde faturalı transfer yapılmaz.
      await api(A).post('/stock/transfers').send({ sourceWarehouseId: merkezDepo, targetWarehouseId: sogukOda, invoiced: true, lines: [{ productId: sut, quantity: 1, unitId: unit.lt }] }).expect(400);
      // İptal edilince faturalar da iptal edilir.
      const cancelled = await api(A).post(`/stock/transfers/${invoicedId}/cancel`).send({ reason: 'Sipariş vazgeçildi' }).expect(200);
      expect(cancelled.body.invoices.every((i: any) => i.status === 'CANCELLED')).toBe(true);
      expect(await level(kadikoyDepo, kahve)).toBe(0);
    });

    it('aynı hesaptaki başka işletmeye transfer stok koduyla eşleşen karta yazılır', async () => {
      const biz2 = (await api(A).post('/businesses').send({ name: 'İkinci İşletme' }).expect(201)).body.id;
      const branch2 = (await api(A).post('/branches').send({ businessId: biz2, name: 'Moda' }).expect(201)).body.id;
      const whs = await api(A).get('/stock/warehouses').expect(200);
      const depo2 = whs.body.items.find((w: any) => w.branchId === branch2 && w.isSales).id;
      const cat2 = (await api(A).post('/stock/categories').send({ businessId: biz2, name: 'Kahve' }).expect(201)).body.id;
      const kahve2 = (await api(A).post('/stock/products').send({ businessId: biz2, categoryId: cat2, name: 'Çekirdek kahve', unitId: unit.g, code: 'khv-1', type: 'RAW' }).expect(201)).body.id;
      const targets = await api(A).get('/stock/transfers/targets').query({ sourceWarehouseId: merkezDepo }).expect(200);
      expect(targets.body.items.find((t: any) => t.id === depo2)).toMatchObject({ crossBusiness: true, canReceive: true });
      // Şube müdürü öbür işletmeyi kapsamaz: hedef listesinde görünmez, transfer reddedilir.
      const bmTargets = await api(bm).get('/stock/transfers/targets').query({ sourceWarehouseId: merkezDepo }).expect(200);
      expect(bmTargets.body.items.map((t: any) => t.id)).not.toContain(depo2);
      await api(bm).post('/stock/transfers').send({ sourceWarehouseId: merkezDepo, targetWarehouseId: depo2, lines: [{ productId: kahve, quantity: 0.1, unitId: unit.kg }] }).expect(403);
      const res = await api(A).post('/stock/transfers').send({ sourceWarehouseId: merkezDepo, targetWarehouseId: depo2, receiveNow: true, lines: [{ productId: kahve, quantity: 0.2, unitId: unit.kg, unitPrice: 60_000 }] }).expect(201);
      expect(res.body.lines[0]).toMatchObject({ targetProductId: kahve2, targetQuantity: 200, targetUnit: 'g' });
      expect(await level(depo2, kahve2)).toBe(200);
      const card = await api(A).get(`/stock/products/${kahve2}`).expect(200);
      expect(card.body.product.lastCost).toBe(60);
    });

    it('transfer listesi ürüne göre gruplanır ve dışa aktarılır', async () => {
      const grouped = await api(A).get('/stock/transfers').query({ from: D1, to: D0, groupByProduct: true }).expect(200);
      expect(grouped.body.groups ?? grouped.body.items).toBeDefined();
      const csv = await api(A).get('/stock/transfers/export').query({ from: D1, to: D0, format: 'csv' }).expect(200);
      expect(csv.text).toContain('TRF-');
    });

    it('başka hesap transferi göremez ve kendi deposundan bu hesabın deposuna gönderemez', async () => {
      await api(B, B).get(`/stock/transfers/${transitId}`).expect(404);
      await api(B, B).post(`/stock/transfers/${transitId}/cancel`).send({ reason: 'Başka hesaptan deneme' }).expect(404);
      const whs = await api(B, B).get('/stock/warehouses').expect(200);
      const bDepo = whs.body.items[0].id;
      const bUnits = Object.fromEntries((await api(B, B).get('/stock/units').expect(200)).body.items.map((u: any) => [u.abbreviation, u.id]));
      const bCat = (await api(B, B).post('/stock/categories').send({ businessId: B.businessId, name: 'Kahve' }).expect(201)).body.id;
      const bKahve = (await api(B, B).post('/stock/products').send({ businessId: B.businessId, categoryId: bCat, name: 'Kahve', unitId: bUnits.kg, code: 'KHV-1', type: 'RAW' }).expect(201)).body.id;
      await api(B, B).post('/stock/entries').send({ warehouseId: bDepo, lines: [{ productId: bKahve, quantity: 1, unitId: bUnits.kg }] }).expect(201);
      await api(B, B).post('/stock/transfers').send({ sourceWarehouseId: bDepo, targetWarehouseId: merkezDepo, lines: [{ productId: bKahve, quantity: 0.1, unitId: bUnits.kg }] }).expect(404);
      const targets = await api(B, B).get('/stock/transfers/targets').query({ sourceWarehouseId: bDepo }).expect(200);
      expect(targets.body.items.map((t: any) => t.id)).not.toContain(merkezDepo);
      await api(B, B).get(`/stock/recipes/${latteRecipe}`).expect(404);
      await api(B, B).put(`/stock/recipes/${latteRecipe}`).send({ lines: [] }).expect(404);
      const recipes = await api(B, B).get('/stock/recipes').query({ businessId: B.businessId, kind: 'MENU' }).expect(200);
      expect(recipes.body.items).toEqual([]);
      await api(B, B).get('/stock/recipes').query({ businessId: A.businessId }).expect(404);
    });
  });

  // -------------------------------------------------------------------------
  describe('tüketim raporu ve dışa aktarma', () => {
    it('hareket türüne göre giriş, çıkış ve tutar verilir; depo süzgeci çalışır', async () => {
      const res = await api(A).get('/stock/consumption').query({ warehouseId: merkezDepo, from: istDay(4), to: D0 }).expect(200);
      const keys = res.body.types.map((t: any) => t.key);
      expect(keys).toEqual(expect.arrayContaining(['PURCHASE', 'SALE', 'SALE_REVERSAL', 'TRANSFER_OUT']));
      const row = res.body.items.find((i: any) => i.productId === bardak);
      expect(row.byType.PURCHASE).toMatchObject({ in: 100, out: 0, value: 15_000 });
      expect(row.closing).toBe(await level(merkezDepo, bardak));
      expect(row.consumption).toBeGreaterThan(0);
      const soguk = await api(A).get('/stock/consumption').query({ warehouseId: sogukOda, from: istDay(4), to: D0 }).expect(200);
      expect(soguk.body.items.map((i: any) => i.productId).sort()).toEqual([krema, sut].sort());
      const usage = await api(A).get('/stock/usage').query({ warehouseId: merkezDepo, from: istDay(4), to: D0, period: 'day' }).expect(200);
      expect(usage.body).toBeDefined();
      const csv = await api(A).get('/stock/consumption/export').query({ warehouseId: merkezDepo, from: istDay(4), to: D0, format: 'csv' }).expect(200);
      expect(csv.text).toContain('Karton bardak');
      // Vardiya sorumlusu tüketim raporunu göremez.
      await api(sl).get('/stock/consumption').expect(403);
    });

    it('kişisel veri dışa aktarımı yeni tabloları içerir; başka hesabınki boştur', async () => {
      const exp = await api(A).get('/account/export').expect(200);
      const s = exp.body.stock;
      expect(s.recipes.length).toBeGreaterThanOrEqual(3);
      expect(s.recipeCosts.length).toBeGreaterThan(0);
      expect(s.saleDeductions.length).toBeGreaterThan(0);
      expect(s.counts.length).toBe(1);
      expect(s.transfers.length).toBe(4);
      const other = await api(B, B).get('/account/export').expect(200);
      expect(other.body.stock.recipes).toEqual([]);
      expect(other.body.stock.counts).toEqual([]);
      expect(other.body.stock.transfers).toEqual([]);
    });
  });

  // -------------------------------------------------------------------------
  // Kendi hesabında, elle hesaplanmış küçük bir dönem: üç gün önce 10 kg kahve
  // ve 10 lt süt alınıp sayılır; dün 2 kg kahve daha alınır, satış, zayi ve
  // ikinci sayım yapılır.
  describe('tüketim hesabı: reçete, zayi ve sayım farkı', () => {
    const D2 = istDay(2);
    const D3 = istDay(3);
    let C: SignedUp;
    let c: ReturnType<typeof as>;
    let depo: string;
    let depo2: string;
    let branch2: string;
    let u: Record<string, string>;
    let kat: string;
    let katSut: string;
    let cekirdek: string;
    let sutC: string;
    let reason: string;
    const xlsxText = (body: Buffer) => Buffer.from(Object.entries(unzipSync(new Uint8Array(body))).find(([n]) => /sheet1\.xml$/.test(n))![1]).toString('utf8');
    const binary = (r: request.Test) =>
      r.buffer(true).parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (x: Buffer) => chunks.push(x));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    const card = async (name: string, unitAbbr: string, categoryId: string) =>
      (await c.post('/stock/products').send({ businessId: C.businessId, categoryId, name, unitId: u[unitAbbr], type: 'RAW' }).expect(201)).body.id as string;
    const entry = (warehouseId: string, entryDate: string, lines: object[]) => c.post('/stock/entries').send({ warehouseId, entryDate, lines }).expect(201);
    const waste = (warehouseId: string, wasteDate: string, productId: string, quantity: number, unitId: string) =>
      c.post('/stock/wastes').send({ warehouseId, wasteDate, lines: [{ productId, quantity, unitId, reasonId: reason }] }).expect(201);
    const count = async (countDate: string, quantities: [string, number][]) => {
      const id = (await c.post('/stock/counts').send({ warehouseIds: [depo], countDate }).expect(201)).body.created[0];
      await c.post(`/stock/counts/${id}/entries`).send({ entries: quantities.map(([productId, quantity]) => ({ productId, quantity })) }).expect(200);
      await c.post(`/stock/counts/${id}/submit`).expect(200);
      await c.post(`/stock/counts/${id}/approve`).send({ approveAll: true }).expect(200);
    };

    beforeAll(async () => {
      C = await signup(app, 'Tüketim Kafe');
      c = api(C, C);
      await c.put('/modules/STOCK').send({ enabled: true }).expect(200);
      branch2 = (await c.post('/branches').send({ businessId: C.businessId, name: 'Moda' }).expect(201)).body.id;
      u = Object.fromEntries((await c.get('/stock/units').expect(200)).body.items.map((x: any) => [x.abbreviation, x.id]));
      const whs = (await c.get('/stock/warehouses').expect(200)).body.items;
      depo = whs.find((w: any) => w.branchId === C.branchId && w.isSales).id;
      depo2 = whs.find((w: any) => w.branchId === branch2 && w.isSales).id;
      kat = (await c.post('/stock/categories').send({ businessId: C.businessId, name: 'Kahve' }).expect(201)).body.id;
      katSut = (await c.post('/stock/categories').send({ businessId: C.businessId, name: 'Süt ürünleri' }).expect(201)).body.id;
      cekirdek = await card('Çekirdek', 'kg', kat);
      sutC = await card('Günlük süt', 'lt', katSut);
      reason = (await c.get('/stock/waste-reasons').query({ businessId: C.businessId }).expect(200)).body.items[0].id;
      await c.put('/stock/sale-deduction/settings').send({ businessId: C.businessId, saleDeduction: true, allowNegative: true, restockReturns: false, deductSince: D3 }).expect(200);
      const src = (await c.post('/sales-sources').send({ businessId: C.businessId, name: 'Kasa', kind: 'API' }).expect(201)).body.id;
      const key = (await c.post(`/sales-sources/${src}/keys`).send({ branchId: C.branchId, name: 'Kasa 1' }).expect(201)).body.key;
      await entry(depo, D3, [
        { productId: cekirdek, quantity: 11, unitId: u.kg, unitPrice: 60_000 },
        { productId: sutC, quantity: 10, unitId: u.lt, unitPrice: 4_000 },
      ]);
      await waste(depo, D3, cekirdek, 1, u.kg);
      await count(D3, [[cekirdek, 10], [sutC, 10]]);
      await entry(depo, D1, [{ productId: cekirdek, quantity: 2, unitId: u.kg, unitPrice: 70_000 }]);
      const sale = (externalId: string) => ({ externalId, soldAt: noonOf(1), total: 1_800, items: [{ name: 'Filtre', quantity: 20, unitPrice: 90, category: 'Kahve' }] });
      // İlk fiş ürünü tanıtır (reçetesiz, düşülmez); reçeteden sonra gelen fiş düşülür.
      await push(key).send({ sales: [{ ...sale('T0'), soldAt: noonOf(4) }] }).expect(200);
      const productKey = (await c.get('/stock/recipes').query({ businessId: C.businessId, kind: 'MENU' }).expect(200)).body.items.find((i: any) => i.name === 'Filtre').productKey;
      await c
        .post('/stock/recipes')
        .send({ businessId: C.businessId, kind: 'MENU', productKey, name: 'Filtre', category: 'Kahve', lines: [{ productId: cekirdek, quantity: 100, unitId: u.g }, { productId: sutC, quantity: 100, unitId: u.ml }] })
        .expect(201);
      await push(key).send({ sales: [sale('T1')] }).expect(200);
      await waste(depo, D1, cekirdek, 0.5, u.kg);
      // Beklenen 9,5 kg ve 8 lt; sayılan 9,2 kg (0,3 eksik) ve 8,1 lt (0,1 fazla).
      await count(D1, [[cekirdek, 9.2], [sutC, 8.1]]);
    });

    it('tüketim satış, zayi ve sayım farkına ayrılır; sapma oranı eşiğe göre işaretlenir', async () => {
      const usage = async () => (await c.get('/stock/usage').query({ branchId: C.branchId, from: D2, to: D0, period: 'day' }).expect(200)).body;
      const r = await usage();
      const row = (x: any, id: string) => x.items.find((i: any) => i.productId === id);
      expect(r.threshold).toBe(10);
      // Kahve son alışla (700 TL): 2 kg reçete, 0,5 kg zayi, 0,3 kg sayım eksiği; sapma 0,3 / 2 = %15.
      expect(row(r, cekirdek)).toMatchObject({ recipe: 2, waste: 0.5, count: 0.3, actual: 2.8, recipeValue: 140_000, wasteValue: 35_000, countValue: 21_000, actualValue: 196_000, deviation: 15, overThreshold: true });
      // Süt fazla çıktı: tüketim azalır, sapma eksi ve eşiğin altında.
      expect(row(r, sutC)).toMatchObject({ recipe: 2, waste: 0, count: -0.1, actual: 1.9, recipeValue: 8_000, countValue: -400, deviation: -5, overThreshold: false });
      expect(r.total).toEqual({ recipeValue: 148_000, wasteValue: 35_000, countValue: 20_600, actualValue: 203_600, deviation: 13.9 });
      expect(r.periods).toEqual([expect.objectContaining({ period: D1, recipeValue: 148_000, wasteValue: 35_000, countValue: 20_600, actualValue: 203_600, deviation: 13.9 })]);
      const setLimit = (usageDeviationAlert: number) => c.put('/stock/sale-deduction/settings').send({ businessId: C.businessId, saleDeduction: true, allowNegative: true, restockReturns: false, deductSince: D3, usageDeviationAlert }).expect(200);
      // Eşiğe eşit sapma da, eksi yönde sapma da işaretlenir.
      await setLimit(5);
      expect(row(await usage(), sutC)).toMatchObject({ deviation: -5, overThreshold: true });
      await setLimit(16);
      const loose = await usage();
      expect(loose.threshold).toBe(16);
      expect(row(loose, cekirdek)).toMatchObject({ deviation: 15, overThreshold: false });
    });

    it('stok hareketleri: açılış, kapanış, tüketim, alış ve kapanış değeri doğru tutarla döner', async () => {
      const r = (await c.get('/stock/consumption').query({ branchId: C.branchId, from: D2, to: D0 }).expect(200)).body;
      const row = (id: string) => r.items.find((i: any) => i.productId === id);
      expect(row(cekirdek)).toMatchObject({
        opening: 10, closing: 9.2, totalIn: 2, totalOut: 2.8, consumption: 2.8, consumptionValue: 196_000, purchaseValue: 140_000,
        // Kapanış değeri son alış fiyatıyla: 9,2 kg × 700 TL.
        closingValue: 644_000,
        byType: { PURCHASE: { in: 2, out: 0, value: 140_000 }, SALE: { in: 0, out: 2, value: -140_000 }, WASTE: { in: 0, out: 0.5, value: -35_000 }, COUNT_CORRECTION: { in: 0, out: 0.3, value: -21_000 } },
      });
      expect(row(sutC)).toMatchObject({ opening: 10, closing: 8.1, consumption: 1.9, consumptionValue: 7_600, purchaseValue: 0, closingValue: 32_400 });
      expect(r.total).toMatchObject({ products: 2, consumptionValue: 203_600, purchaseValue: 140_000, closingValue: 676_400 });
    });

    it('sayım kontrolü önceki onaylı sayımdan bu yana tüketimi verir', async () => {
      const r = (await c.get('/stock/counts/check').query({ branchId: C.branchId, date: D1 }).expect(200)).body;
      const cell = (id: string) => r.items.find((i: any) => i.productId === id).cells[0];
      // Önceki sayım gününün 1 kg zayisi, alış ve sayım düzeltmesi tüketime girmez.
      expect(cell(cekirdek)).toMatchObject({ previousCounted: 10, counted: 9.2, consumed: 2.5 });
      expect(cell(sutC)).toMatchObject({ previousCounted: 10, counted: 8.1, consumed: 2 });
      // Öncesinde sayım yoksa aradaki tüketim boştur.
      const first = (await c.get('/stock/counts/check').query({ branchId: C.branchId, date: D3 }).expect(200)).body;
      expect(first.items.find((i: any) => i.productId === cekirdek).cells[0]).toMatchObject({ previousCounted: null, consumed: null });
    });

    it('hareket defteri tarih ve arama süzgecine uyar', async () => {
      const list = async (query: object) => (await c.get('/stock/movements').query({ branchId: C.branchId, ...query }).expect(200)).body;
      const old = await list({ from: D3, to: D3 });
      expect(old.items.map((m: any) => [m.productName, m.type, m.businessDate]).sort()).toEqual([
        ['Çekirdek', 'PURCHASE', D3],
        ['Çekirdek', 'WASTE', D3],
        ['Günlük süt', 'PURCHASE', D3],
      ].sort());
      expect((await list({ from: D2, to: D2 })).count).toBe(0);
      const milk = await list({ from: D3, to: D1, q: 'günlük SÜT' });
      expect(milk.items.map((m: any) => m.type).sort()).toEqual(['COUNT_CORRECTION', 'PURCHASE', 'SALE']);
      expect(new Set(milk.items.map((m: any) => m.productId))).toEqual(new Set([sutC]));
      // Arama hareketin notunda da çalışır (sayım düzeltmesi).
      expect((await list({ from: D3, to: D1, q: `Sayım ${D1}` })).items.map((m: any) => m.type)).toEqual(['COUNT_CORRECTION', 'COUNT_CORRECTION']);
      await c.get('/stock/movements').query({ from: D1, to: D3 }).expect(400);
    });

    it('hafta, ay ve yıl kırılımı ile kategori süzgeci doğru döneme toplar', async () => {
      const weekly = await card('Haftalık un', 'kg', kat);
      const monthly = await card('Aylık un', 'kg', kat);
      const yearly = await card('Yıllık un', 'kg', kat);
      const shift = (day: string, n: number) => new Date(Date.parse(day + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);
      const monday = shift(istDay(28), -((new Date(istDay(28) + 'T00:00:00Z').getUTCDay() + 6) % 7));
      const thisMonth = D0.slice(0, 7) + '-01';
      const prevEnd = shift(thisMonth, -1);
      const prevMonth = prevEnd.slice(0, 7) + '-01';
      const lastYear = istDay(366);
      await entry(depo, lastYear, [weekly, monthly, yearly].map((productId) => ({ productId, quantity: 100, unitId: u.kg, unitPrice: 1_000 })));
      const days: [string, string, number][] = [
        [weekly, monday, 1], [weekly, shift(monday, 6), 2], [weekly, shift(monday, 7), 4],
        [monthly, prevMonth, 1], [monthly, prevEnd, 2], [monthly, thisMonth, 4],
        [yearly, lastYear, 1], [yearly, D0, 2],
      ];
      for (const [productId, day, quantity] of days) await waste(depo, day, productId, quantity, u.kg);
      const periods = async (productId: string, period: string) =>
        (await c.get('/stock/usage').query({ productId, period, from: lastYear, to: D0 }).expect(200)).body.periods.map((p: any) => [p.period, p.waste, p.wasteValue]);
      expect(await periods(weekly, 'week')).toEqual([[monday, 3, 3_000], [shift(monday, 7), 4, 4_000]]);
      expect(await periods(monthly, 'month')).toEqual([[prevMonth, 3, 3_000], [thisMonth, 4, 4_000]]);
      expect(await periods(yearly, 'year')).toEqual([[lastYear.slice(0, 4) + '-01-01', 1, 1_000], [D0.slice(0, 4) + '-01-01', 2, 2_000]]);
      for (const path of ['/stock/usage', '/stock/consumption']) {
        const only = (await c.get(path).query({ categoryId: katSut, from: lastYear, to: D0 }).expect(200)).body;
        expect(only.items.map((i: any) => i.productId)).toEqual([sutC]);
      }
    });

    it('731 güne kadar açılır; daha uzun aralık 400 döner', async () => {
      for (const path of ['/stock/consumption', '/stock/usage', '/stock/consumption/export']) {
        await c.get(path).query({ from: istDay(731), to: D0 }).expect(200);
        expect((await c.get(path).query({ from: istDay(732), to: D0 }).expect(400)).body.message).toContain('731 gün');
      }
    });

    it('tüketim Excel dosyası bütün şubeleri satır sınırı olmadan tek dosyada verir', async () => {
      await entry(depo2, D1, [{ productId: cekirdek, quantity: 3, unitId: u.kg, unitPrice: 70_000 }]);
      const extra = 5_200;
      await db.query(
        `WITH p AS (
           INSERT INTO stock_products (id, account_id, business_id, category_id, name, code, unit_id, created_by_name, updated_at)
           SELECT gen_random_uuid(), $1, $2, $3, 'Toplu ' || g, 'TPL' || g, $4, 'Deneme', now() FROM generate_series(1, $5::int) g RETURNING id)
         INSERT INTO stock_movements (id, account_id, business_id, branch_id, warehouse_id, product_id, type, quantity, balance_after, entered_quantity, entered_unit_id, business_date, source_type, created_by_name)
         SELECT gen_random_uuid(), $1, $2, $6, $7, p.id, 'PURCHASE', 1, 1, 1, $4, $8::date, 'STOCK_ENTRY', 'Deneme' FROM p`,
        [C.accountId, C.businessId, kat, u.kg, extra, branch2, depo2, D1],
      );
      const file = await binary(c.get('/stock/consumption/export').query({ from: D2, to: D0, format: 'xlsx' })).expect(200);
      expect(file.headers['content-type']).toContain('spreadsheetml');
      const rows = [...xlsxText(file.body as Buffer).matchAll(/<row [^>]*>(.*?)<\/row>/gs)].map((r) => [...r[1].matchAll(/<c [^>]*?(?:\/>|>(.*?)<\/c>)/gs)].map((x) => (x[1] ?? '').replace(/<[^>]+>/g, '')));
      const row = (name: string) => Object.fromEntries(rows[0].map((h, i) => [h, rows.find((r) => r[2] === name)![i]]));
      expect(rows.filter((r) => r[2].startsWith('Toplu '))).toHaveLength(extra);
      // Merkez'in 9,2 kg'ı ve Moda'nın 3 kg'ı aynı satırda; tutarlar TL ve sayı olarak yazılır.
      expect(row('Çekirdek')).toMatchObject({ Kategori: 'Kahve', Birim: 'kg', 'Dönem başı': '10', 'Dönem sonu': '12.2', Tüketim: '2.8', 'Tüketim maliyeti (TL)': '1960', 'Alış tutarı (TL)': '3500', 'Dönem sonu değeri (TL)': '8540' });
      expect(row('Günlük süt')).toMatchObject({ 'Dönem sonu': '8.1', 'Tüketim maliyeti (TL)': '76' });
    });
  });

  it('veri API anahtarıyla denenen satış stoğa dokunmaz; yazılan satış reçeteyle bir kez düşülür', async () => {
    await api(A).put('/modules/API_ACCESS').send({ enabled: true }).expect(200);
    const { key } = (await api(A).post('/api-access/keys').send({ name: 'Eski kasa', scope: 'READ_WRITE', branchIds: [A.branchId] }).expect(201)).body;
    const body = { sales: [{ externalId: 'V1', soldAt: recently(), total: 180, items: [{ name: 'Latte', quantity: 2, unitPrice: 90, category: 'Kahve' }] }] };
    const send = async (dryRun?: string) => (await request(app.getHttpServer()).post('/v1/sales').set('Authorization', `Bearer ${key}`)
      .query({ branchId: A.branchId, ...(dryRun ? { dryRun } : {}) }).send(body).expect(200)).body;
    const before = await level(merkezDepo, bardak);

    expect(await send('1')).toEqual({ received: 1, dryRun: true, created: 1, updated: 0 });
    expect(await syncOf('V1')).toBeNull();
    expect(await level(merkezDepo, bardak)).toBe(before);

    expect(await send()).toMatchObject({ received: 1, created: 1, updated: 0 });
    expect(await saleMoves('V1')).toEqual({ [kahve]: -0.036, [bardak]: -2, [sut]: -0.4 });
    // Deneme artık kaydı bulur; aynı fiş yeniden yazılınca ikinci kez düşülmez.
    expect(await send('1')).toMatchObject({ created: 0, updated: 1 });
    await send();
    expect(await level(merkezDepo, bardak)).toBe(before - 2);
  });
});
