/**
 * Stokta para ve tekrar: birim çevrilince fiyat kuruşa yuvarlanıp kaybolmaz;
 * iptal, kartın maliyetini kalan en yeni kayda döndürür; fiyat uyarısı gizli
 * maliyeti ele vermez; yanıtı kaybolan isteğin tekrarı stoğu ikinci kez oynatmaz.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';
import { codes, raceKit } from './yaris-kit';

jest.setTimeout(180_000);

const day = (back = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - back * 86_400_000));

describe('stokta maliyet ve tek kayıt', () => {
  let app: INestApplication;
  let db: Client;
  let holder: Client;
  let A: SignedUp;
  let B: SignedUp;
  /** İki işletmede de giriş, zayi ve transfer yapar; maliyeti görmez. */
  let gizli: Person;
  /** Yalnız ikinci şubede çalışır. */
  let uzak: Person;
  let depo1: string;
  let depo2: string;
  /** İkinci işletmenin deposu. */
  let depo3: string;
  let business2: string;
  let cat1: string;
  let cat2: string;
  let reasonId: string;
  const unit: Record<string, string> = {};
  const kit = posKit(() => app, () => A);
  const { invite } = kit;
  const api = (who: { token: string }) => kit.api(who, who === B ? B : A);
  const { race, row } = raceKit(() => db, () => holder);
  const ok = (r: { status: number; body: unknown }) => { if (r.status >= 300) throw new Error(`${r.status} ${JSON.stringify(r.body)}`); };
  const get = async (who: { token: string }, url: string, q: object = {}) => (await api(who).get(url).query(q).expect(200)).body;
  const post = async (url: string, body: object = {}, who: { token: string } = A) => (await api(who).post(url).send(body).expect(ok)).body;

  const cost = async (id: string) => {
    const r = (await db.query(`SELECT last_cost, last_cost_at::text AS at FROM stock_products WHERE id = $1`, [id])).rows[0];
    return { cost: r.last_cost === null ? null : Number(r.last_cost), at: r.at };
  };
  const setCost = (id: string, value: number) => db.query(`UPDATE stock_products SET last_cost = $2, last_cost_at = $3 WHERE id = $1`, [id, value, day(9)]);
  const level = async (warehouseId: string, productId: string) =>
    Number((await db.query(`SELECT COALESCE(sum(quantity), 0) AS q FROM stock_levels WHERE warehouse_id = $1 AND product_id = $2`, [warehouseId, productId])).rows[0].q);
  const card = (name: string, businessId = A.businessId, categoryId = cat1, unitId = unit.kg) =>
    post('/stock/products', { businessId, categoryId, name, unitId, type: 'RAW' }).then((r) => r.id as string);
  /** Aynı adlı kart iki işletmede; kaynakta maliyeti ve stoğu var. */
  const pair = async (name: string, value: number, targetUnit = unit.kg) => {
    const from = await card(name);
    const to = await card(name, business2, cat2, targetUnit);
    await post('/stock/entries', { warehouseId: depo1, lines: [{ productId: from, quantity: 5_000, unitId: unit.kg }] });
    await setCost(from, value);
    return { from, to };
  };
  const cross = (productId: string, quantity: number, u: string, extra: object = {}, who: { token: string } = A) =>
    post('/stock/transfers', { sourceWarehouseId: depo1, targetWarehouseId: depo3, receiveNow: true, lines: [{ productId, quantity, unitId: unit[u], ...extra }] }, who);
  const entry = (warehouseId: string, productId: string, unitPrice: number, back = 0, quantity = 1) =>
    post('/stock/entries', { warehouseId, entryDate: day(back), confirmPriceDeviation: true, lines: [{ productId, quantity, unitId: unit.kg, unitPrice }] });

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    holder = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    await holder.connect();
    A = await signup(app, 'Maliyet Tek Kayıt');
    B = await signup(app, 'Başka Hesap');
    for (const who of [A, B]) for (const m of ['STOCK', 'FINANCE']) await api(who).put(`/modules/${m}`).send({ enabled: true }).expect(200);
    const branch2 = (await post('/branches', { businessId: A.businessId, name: 'Kadıköy' })).id;
    business2 = (await post('/businesses', { name: 'İkinci işletme' })).id;
    const branch3 = (await post('/branches', { businessId: business2, name: 'Moda' })).id;
    const biz = ['STOCK_TRANSFER', 'STOCK_ENTRY', 'STOCK_WASTE'].map((permission) => ({ permission, scope: 'BUSINESS' }));
    await post('/roles', { name: 'Gizli', permissions: biz });
    await post('/roles', { name: 'Uzak', permissions: biz.map((p) => ({ ...p, scope: 'BRANCH' })) });
    gizli = await invite('Gizli', [{ businessId: A.businessId }, { businessId: business2 }], 'Gizem Gizli');
    uzak = await invite('Uzak', [{ branchId: branch2 }], 'Uğur Uzak');
    for (const u of (await get(A, '/stock/units')).items) unit[u.abbreviation] = u.id;
    const list = (await get(A, '/stock/warehouses')).items;
    const of = (branchId: string) => list.find((w: any) => w.branchId === branchId).id;
    [depo1, depo2, depo3] = [of(A.branchId), of(branch2), of(branch3)];
    cat1 = (await post('/stock/categories', { businessId: A.businessId, name: 'Kuru gıda' })).id;
    cat2 = (await post('/stock/categories', { businessId: business2, name: 'Kuru gıda' })).id;
    reasonId = (await get(A, '/stock/waste-reasons', { businessId: A.businessId })).items[0].id;
  });
  afterAll(async () => {
    await holder?.end();
    await db?.end();
    await app?.close();
  });

  describe('varsayılan fiyat başka birimle', () => {
    it.each([['Tuz', 300, 3_000], ['Un', 1_200, 12_000], ['Patates', 1_500, 15_000], ['Şeker', 4_550, 45_500], ['Karabiber', 1_234.567891, 12_346]])(
      'transfer: 10.000 g %s, 10 kg ile aynı tutardır ve hedef kart kaynağın maliyetini alır',
      async (name, value, total) => {
        const p = await pair(name, value);
        const kg = await cross(p.from, 10, 'kg');
        expect((await cost(p.to)).cost).toBe(value);
        for (const who of [A, gizli]) {
          await setCost(p.to, 77);
          const t = await get(A, `/stock/transfers/${(await cross(p.from, 10_000, 'g', {}, who)).id}`);
          expect(t).toMatchObject({ totalAmount: total, unpricedCount: 0, lines: [{ lineTotal: total, baseCost: value }] });
          expect(t.totalAmount).toBe(kg.totalAmount);
          expect((await cost(p.to)).cost).toBe(value);
        }
      },
    );

    it('transfer: tutarı kuruşa yuvarlanınca 0 kalan küçük miktar da hedef maliyeti bozmaz; hedef kart gramla tutulabilir', async () => {
      const p = await pair('Safran', 300, unit.g);
      expect((await cross(p.from, 1, 'g')).lines[0]).toMatchObject({ unpriced: false, exactUnitPrice: 0.3, lineTotal: 0, baseCost: 300 });
      expect((await cost(p.to)).cost).toBe(0.3);
      // İndirim hedefin maliyetine yansır.
      await cross(p.from, 10_000, 'g', { discountBp: 1_000 });
      expect((await cost(p.to)).cost).toBe(0.27);
    });

    it('transfer: sonradan teslim alınan ve maliyeti görmeyenin düzelttiği satır da kaynağın maliyetini taşır', async () => {
      const p = await pair('Kimyon', 1_234.567891);
      const t = await post('/stock/transfers', { sourceWarehouseId: depo1, targetWarehouseId: depo3, lines: [{ productId: p.from, quantity: 10_000, unitId: unit.g }] });
      await api(gizli).put(`/stock/transfers/${t.id}`).send({ lines: [{ id: t.lines[0].id, productId: p.from, quantity: 20_000, unitId: unit.g }] }).expect(200);
      await post(`/stock/transfers/${t.id}/receive`);
      expect(await get(A, `/stock/transfers/${t.id}`)).toMatchObject({ totalAmount: 24_691 });
      expect((await cost(p.to)).cost).toBe(1_234.567891);
    });

    it('sipariş: tutar, teslim, stok girişi ve kart maliyeti kuruşun altını kaybetmez', async () => {
      const supplierId = (await post('/finance/parties', { businessId: A.businessId, name: 'Değirmen', isSupplier: true })).id;
      for (const [name, value, total] of [['Kepek', 300, 3_000], ['İrmik', 1_200, 12_000], ['Bulgur', 1_234.567891, 12_346]] as const) {
        const p = await card(name);
        await setCost(p, value);
        const line = { productId: p, unitId: unit.g, quantity: 10_000 };
        const o = await post('/purchasing/orders', { warehouseId: depo1, supplierId, lines: [line] });
        expect(o).toMatchObject({ totalAmount: total, unpricedCount: 0, lines: [{ lineTotal: total }] });
        // Ekran fiyatı tam kuruş gösterir ve öyle geri gönderir: değişmemiş fiyat yuvarlanmaz.
        const same = (await api(A).put(`/purchasing/orders/${o.id}`).send({ lines: [{ ...line, unitPrice: Math.round(o.lines[0].unitPrice) }] }).expect(200)).body;
        expect(same).toMatchObject({ totalAmount: total });
        await post(`/purchasing/orders/${o.id}/approve`);
        // Fiyat son alış fiyatıyla aynı: sapma uyarısı çıkmaz.
        const got = await post(`/purchasing/orders/${o.id}/receipts`, { lines: [{ orderLineId: same.lines[0].id, quantity: 10_000 }] });
        expect(got).toMatchObject({ status: 'RECEIVED', receivedAmount: total, receivedUnpricedCount: 0 });
        expect(await get(A, `/stock/entries/${got.receipt.stockEntryId}`)).toMatchObject({ totalAmount: total, lines: [{ lineTotal: total, baseCost: value }] });
        expect((await cost(p)).cost).toBe(value);
        const score = (await get(A, '/purchasing/scorecard', { from: day(), to: day() })).rows[0];
        expect(score.receivedAmount).toBe(score.orderedAmount);
        const text = (await get(A, `/purchasing/orders/${o.id}/message`)).body as string;
        expect(text).not.toMatch(/× ₺0,00$/m);
      }
    });

    it('alış faturası: gramla yazılan kalem stoğa ve karta kuruşun altını kaybetmeden girer', async () => {
      const supplierId = (await post('/finance/parties', { businessId: A.businessId, name: 'Tuzcu', isSupplier: true })).id;
      // 10.000 g × 0,3 kuruş = 30 TL.
      for (const [name, quantity, unitPrice, total, value] of [['Kaya tuzu', 10_000, 0.3, 3_000, 300], ['Çörek otu', 7_000, 1.43, 10_010, 1_430]] as const) {
        const p = await card(name);
        const f = await post('/finance/invoices', { branchId: A.branchId, kind: 'PURCHASE', partyType: 'SUPPLIER', partyId: supplierId, documentNo: `TUZ-${name}`, documentDate: day(), lines: [{ productName: name, quantity, unit: 'g', unitPrice, vatRate: 1, stockProductId: p, stockUnitId: unit.g }] });
        await post(`/finance/invoices/${f.id}/approve`, { acknowledgePriceDeviation: true });
        expect((await cost(p)).cost).toBe(value);
        const id = (await db.query(`SELECT id FROM stock_entries WHERE invoice_id = $1`, [f.id])).rows[0].id;
        expect(await get(A, `/stock/entries/${id}`)).toMatchObject({ totalAmount: total });
      }
    });

    it('siparişte yazılan 0 fiyatı gerçek sıfırdır; değiştirilen fiyat yazıldığı gibi kalır', async () => {
      const supplierId = (await post('/finance/parties', { businessId: A.businessId, name: 'Hediye Veren', isSupplier: true })).id;
      const p = await card('Yulaf');
      await setCost(p, 300);
      const line = { productId: p, unitId: unit.g, quantity: 10_000 };
      const o = await post('/purchasing/orders', { warehouseId: depo1, supplierId, lines: [{ ...line, unitPrice: 0 }] });
      expect(o).toMatchObject({ totalAmount: 0, unpricedCount: 0, lines: [{ unitPrice: 0, lineTotal: 0 }] });
      const edited = (await api(A).put(`/purchasing/orders/${o.id}`).send({ lines: [{ ...line, unitPrice: 2 }] }).expect(200)).body;
      expect(edited).toMatchObject({ totalAmount: 20_000, lines: [{ unitPrice: 2 }] });
    });
  });

  describe('iptalden sonra kartın maliyeti', () => {
    const manual = (id: string, unitCost: number, back: number) => post(`/stock/products/${id}/costs`, { unitId: unit.kg, unitCost, effectiveDate: day(back) });
    const cancelTransfer = (id: string) => post(`/stock/transfers/${id}/cancel`, { reason: 'Yanlış fiyat' });
    const cancelEntry = (id: string) => post(`/stock/entries/${id}/cancel`, { reason: 'Yanlış giriş' });

    it('teslim alınmış işletmeler arası transfer iptal edilince önceki alış fiyatı ve reçete maliyeti geri gelir', async () => {
      const p = await pair('Çay', 9_000);
      await entry(depo3, p.to, 1_000, 5, 100);
      const recipe = (await post('/stock/recipes', { businessId: business2, kind: 'MENU', name: 'Demli çay', lines: [{ productId: p.to, quantity: 1, unitId: unit.kg }] })).id;
      const recipeCost = async () => (await db.query(`SELECT cost FROM stock_recipe_costs WHERE recipe_id = $1 ORDER BY created_at DESC LIMIT 1`, [recipe])).rows[0].cost;
      const t = await cross(p.from, 1, 'kg');
      expect([(await cost(p.to)).cost, await recipeCost()]).toEqual([9_000, 9_000]);
      await cancelTransfer(t.id);
      expect(await cost(p.to)).toEqual({ cost: 1_000, at: day(5) });
      expect(await recipeCost()).toBe(1_000);
    });

    it('gece 00.00–03.00 arasında elle yazılan maliyet işletmenin gününe yazılır; yarın kabul edilmez', async () => {
      const p = await pair('Gece baharatı', 9_000);
      // İstanbul'da 00.30: UTC'de hâlâ dün.
      const [local, tomorrow] = [day(), day(-1)];
      const night = Date.parse(`${local}T00:30:00+03:00`);
      jest.useFakeTimers({ now: night, doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
      try {
        await post(`/stock/products/${p.to}/costs`, { unitId: unit.kg, unitCost: 750, effectiveDate: local });
        expect(await cost(p.to)).toEqual({ cost: 750, at: local });
        const other = await pair('Gece tuzu', 9_000);
        await post(`/stock/products/${other.to}/costs`, { unitId: unit.kg, unitCost: 760 });
        expect(await cost(other.to)).toEqual({ cost: 760, at: local });
        await api(A).post(`/stock/products/${p.to}/costs`).send({ unitId: unit.kg, unitCost: 770, effectiveDate: tomorrow }).expect(400);
      } finally {
        jest.useRealTimers();
      }
    });

    it('transferden sonra elle yazılan maliyet kalır; kayıt yoksa transferden önceki maliyete dönülür', async () => {
      const p = await pair('Pul biber', 9_000);
      await setCost(p.to, 700);
      const t = await cross(p.from, 1, 'kg');
      await cancelTransfer(t.id);
      expect((await cost(p.to)).cost).toBe(700);
      const t2 = await cross(p.from, 1, 'kg');
      await manual(p.to, 800, 0);
      await cancelTransfer(t2.id);
      expect(await cost(p.to)).toEqual({ cost: 800, at: day() });
    });

    it('aynı ürünün iki satırı: sonraki transfer iptal edilince ilkinin kullanılan fiyatı geri gelir', async () => {
      const p = await pair('Nohut', 9_000);
      const line = (unitPrice: number) => ({ productId: p.from, quantity: 1, unitId: unit.kg, unitPrice });
      await post('/stock/transfers', { sourceWarehouseId: depo1, targetWarehouseId: depo3, receiveNow: true, lines: [line(500), line(600)] });
      expect((await cost(p.to)).cost).toBe(600);
      const t = await cross(p.from, 1, 'kg', { unitPrice: 950 });
      await cancelTransfer(t.id);
      expect((await cost(p.to)).cost).toBe(600);
    });

    it('stok girişi iptali daha yeni elle maliyeti ve transfer maliyetini ezmez', async () => {
      const p = await card('Mercimek');
      await entry(depo1, p, 100, 8);
      const e = await entry(depo1, p, 200, 5);
      await manual(p, 300, 1);
      await cancelEntry(e.id);
      expect(await cost(p)).toEqual({ cost: 300, at: day(1) });

      const q = await pair('Fasulye', 450);
      await entry(depo3, q.to, 100, 8);
      const e2 = await entry(depo3, q.to, 200, 5);
      await cross(q.from, 1, 'kg');
      await cancelEntry(e2.id);
      expect(await cost(q.to)).toEqual({ cost: 450, at: day() });
    });

    it('geçerli fiyatı veren giriş iptal edilince kalan en yeni kayda (elle maliyet) dönülür', async () => {
      const p = await card('Pirinç');
      await entry(depo1, p, 100, 8);
      await manual(p, 300, 4);
      const e = await entry(depo1, p, 900, 2);
      await cancelEntry(e.id);
      expect(await cost(p)).toEqual({ cost: 300, at: day(4) });
    });

    it('maliyet geçmişinden önce yazılmış (kaydı olmayan) giriş iptal edilince önceki maliyete dönülür', async () => {
      const p = await card('Eski kakule');
      await entry(depo1, p, 100, 8);
      const e = await entry(depo1, p, 900, 2);
      await db.query(`DELETE FROM stock_cost_records WHERE product_id = $1`, [p]);
      await cancelEntry(e.id);
      expect((await cost(p)).cost).toBe(100);
    });

    it('alış faturasının onayı kalkınca kalan en yeni kayda (elle maliyet) dönülür', async () => {
      const supplierId = (await post('/finance/parties', { businessId: A.businessId, name: 'Baharatçı', isSupplier: true })).id;
      const p = await card('Zencefil');
      await entry(depo1, p, 400, 6);
      await manual(p, 420, 3);
      const f = await post('/finance/invoices', { branchId: A.branchId, kind: 'PURCHASE', partyType: 'SUPPLIER', partyId: supplierId, documentNo: 'BHR-1', documentDate: day(), lines: [{ productName: 'Zencefil', quantity: 10, unit: 'kg', unitPrice: 900, vatRate: 1, stockProductId: p, stockUnitId: unit.kg }] });
      await post(`/finance/invoices/${f.id}/approve`, { acknowledgePriceDeviation: true });
      expect((await cost(p)).cost).toBe(900);
      await post(`/finance/invoices/${f.id}/cancel`, { reason: 'Yanlış fatura' });
      expect(await cost(p)).toEqual({ cost: 420, at: day(3) });
    });

    it('kaydı tutulmayan daha yeni maliyet (açılış, üretim) eski girişin iptalinden etkilenmez', async () => {
      const p = await card('Maya');
      const e = await entry(depo1, p, 200, 5);
      await db.query(`UPDATE stock_products SET last_cost = 640, last_cost_at = $2 WHERE id = $1`, [p, day(1)]);
      await cancelEntry(e.id);
      expect(await cost(p)).toEqual({ cost: 640, at: day(1) });
    });
  });

  it('fiyat uyarısı maliyeti görmeyene satır, sayı ve eşik söylemez; bir istekte çok fiyat denemek daha fazlasını açmaz', async () => {
    const p = await card('Vanilya');
    const other = await card('Kakao');
    await entry(depo1, p, 3_917, 3);
    await entry(depo1, other, 5_000, 3);
    const line = (unitPrice: number, productId = p) => ({ productId, quantity: 1, unitId: unit.kg, unitPrice });
    const ask = async (who: { token: string }, lines: object[]) => (await api(who).post('/stock/entries').send({ warehouseId: depo1, lines }).expect(409)).body;
    const open = await ask(A, [line(4_000), line(9_000)]);
    expect(open).toMatchObject({ code: 'PRICE_DEVIATION', threshold: 20, deviations: [{ line: 2, lastCost: 3_917 }] });

    // Sınır 4.698 ile 4.699 arasında: denenen fiyatların kaçı geçerse geçsin yanıt aynıdır.
    const few = await ask(gizli, [line(4_600), line(4_650), line(4_698), line(90_000)]);
    const many = await ask(gizli, [line(4_699), line(4_800), line(5_000), line(90_000)]);
    expect(many).toEqual(few);
    expect(few).toMatchObject({ code: 'PRICE_DEVIATION', deviations: [{ productId: p, name: 'Vanilya', lastCost: null, newCost: null, pct: null }] });
    expect(few.deviations).toHaveLength(1);
    expect(few).not.toHaveProperty('threshold');
    expect(few.deviations[0]).not.toHaveProperty('line');
    expect(few.message).not.toMatch(/\d/);
    // Tek satırda kişinin kendi yazdığı fiyat döner; hangi ürüne bakacağını görür.
    const one = await ask(gizli, [line(9_000), line(5_100, other)]);
    expect(one.deviations).toEqual([{ productId: p, name: 'Vanilya', unit: 'kg', lastCost: null, newCost: 9_000, pct: null }]);
    const en = (await api(gizli).post('/stock/entries').set('Accept-Language', 'en').send({ warehouseId: depo1, lines: [line(9_000)] }).expect(409)).body;
    expect(en.message).toBe('Some prices differ noticeably from the last purchase price; check and confirm.');
  });

  describe('aynı isteğin tekrarı', () => {
    let un: string;
    let un2: string;
    const kinds = ['wastes', 'entries', 'transfers'] as const;
    type Kind = (typeof kinds)[number];
    const body = (kind: Kind, extra: object = {}, l: object = {}) => {
      const line = { productId: un, quantity: 2, unitId: unit.kg, ...l };
      if (kind === 'wastes') return { warehouseId: depo1, lines: [{ ...line, reasonId, note: 'Döküldü' }, { ...line, quantity: 1, reasonId }], ...extra };
      if (kind === 'entries') return { warehouseId: depo1, supplierName: 'Değirmen', lines: [{ ...line, unitPrice: 1_000 }], ...extra };
      return { sourceWarehouseId: depo1, targetWarehouseId: depo2, note: 'Akşam', lines: [line], ...extra };
    };
    const send = (kind: Kind, b: object, who: { token: string } = A) => api(who).post(`/stock/${kind}`).send(b);
    const idsOf = (r: any): string[] => (r.items ? r.items.map((i: any) => i.id) : [r.id]);
    const moves = async () => Number((await db.query(`SELECT count(*) AS n FROM stock_movements WHERE product_id = ANY($1::uuid[])`, [[un, un2]])).rows[0].n);

    beforeAll(async () => {
      un = await card('Buğday');
      un2 = await card('Çavdar');
      await entry(depo1, un, 1_000, 3, 500);
      await entry(depo2, un, 1_000, 3, 500);
    });

    it.each(kinds)('%s: tekrar ilk kaydı döndürür, stok bir kez oynar', async (kind) => {
      const clientRequestId = randomUUID();
      const first = (await send(kind, body(kind, { clientRequestId })).expect(201)).body;
      expect(first).not.toHaveProperty('duplicate');
      const [q, n] = [await level(depo1, un), await moves()];
      const again = (await send(kind, body(kind, { clientRequestId: clientRequestId.toUpperCase() })).expect(201)).body;
      expect(again).toEqual({ ...first, duplicate: true });
      expect([await level(depo1, un), await moves()]).toEqual([q, n]);
      expect((await db.query(`SELECT count(*)::int AS n FROM audit_logs WHERE entity_id = ANY($1::text[])`, [idsOf(first)])).rows[0].n).toBe(idsOf(first).length);
      // Kimliksiz istek eskisi gibi her seferinde ayrı kayıttır.
      const free = [(await send(kind, body(kind)).expect(201)).body, (await send(kind, body(kind)).expect(201)).body];
      expect(new Set(free.flatMap(idsOf)).size).toBe(idsOf(first).length * 2);
    });

    it.each(kinds)('%s: aynı anda gelen iki istek tek kayıt açar', async (kind) => {
      const b = body(kind, { clientRequestId: randomUUID() });
      const q = await level(depo1, un);
      const r = await race(row('stock_products', un), () => send(kind, b), () => send(kind, b));
      expect(codes(r)).toEqual([201, 201]);
      expect(idsOf(r[0].body)).toEqual(idsOf(r[1].body));
      expect(r.map((x) => x.body.duplicate ?? false).sort()).toEqual([false, true]);
      expect(await level(depo1, un)).toBe(q + (kind === 'entries' ? 2 : kind === 'wastes' ? -3 : -2));
    });

    it.each(kinds)('%s: aynı kimlik başka içerikle 409 REQUEST_ID_REUSED alır ve eski kaydı anlatmaz', async (kind) => {
      const clientRequestId = randomUUID();
      const first = (await send(kind, body(kind, { clientRequestId })).expect(201)).body;
      const n = await moves();
      const others = [
        send(kind, body(kind, { clientRequestId }, { quantity: 3 })),
        send(kind, body(kind, { clientRequestId }, { productId: un2 })),
        send(kinds.find((k) => k !== kind)!, body(kinds.find((k) => k !== kind)!, { clientRequestId })),
      ];
      for (const o of others) {
        const r = (await o.expect(409)).body;
        expect(r).toEqual({ statusCode: 409, code: 'REQUEST_ID_REUSED', message: 'Bu istek kimliği daha önce başka bir kayıtta kullanılmış. Kayıtları kontrol edin; işlem yoksa yeniden girin.' });
        expect(JSON.stringify(r)).not.toContain(idsOf(first)[0]);
      }
      expect(await moves()).toBe(n);
    });

    it('reddedilen istek kimliği tüketmez; onaylanıp aynı kimlikle gönderilir', async () => {
      const clientRequestId = randomUUID();
      const p = await card('Arpa');
      await entry(depo1, p, 1_000, 3);
      const pricey = { ...body('entries', { clientRequestId }), lines: [{ productId: p, quantity: 1, unitId: unit.kg, unitPrice: 9_000 }] };
      expect((await send('entries', pricey).expect(409)).body.code).toBe('PRICE_DEVIATION');
      const first = (await send('entries', { ...pricey, confirmPriceDeviation: true }).expect(201)).body;
      expect((await send('entries', { ...pricey, confirmPriceDeviation: true }).expect(201)).body).toEqual({ ...first, duplicate: true });

      const w = body('wastes', { clientRequestId: randomUUID() }, { productId: un2 });
      expect((await send('wastes', w).expect(409)).body.code).toBe('INSUFFICIENT_STOCK');
      const forced = (await send('wastes', { ...w, force: true }).expect(201)).body;
      expect(idsOf((await send('wastes', { ...w, force: true }).expect(201)).body)).toEqual(idsOf(forced));
    });

    it('kayıt bu arada iptal edildiyse tekrar onu geri getirmez; güncel durumu döner', async () => {
      const b = body('transfers', { clientRequestId: randomUUID() });
      const t = (await send('transfers', b).expect(201)).body;
      await post(`/stock/transfers/${t.id}/cancel`, { reason: 'Vazgeçildi' });
      const q = await level(depo1, un);
      expect((await send('transfers', b).expect(201)).body).toMatchObject({ id: t.id, status: 'CANCELLED', duplicate: true });
      expect(await level(depo1, un)).toBe(q);
    });

    it.each(kinds)('%s: maliyeti görmeyen, tekrar yanıtından da tutar öğrenmez', async (kind) => {
      const b = body(kind, { clientRequestId: randomUUID() });
      const first = (await send(kind, b).expect(201)).body;
      expect(JSON.stringify(first)).toMatch(/"(costAmount|totalAmount)":\d/);
      const seen = (await send(kind, b, gizli).expect(201)).body;
      expect(idsOf(seen)).toEqual(idsOf(first));
      expect(seen.duplicate).toBe(true);
      expect(JSON.stringify(seen)).not.toMatch(/"(costAmount|totalAmount|unitPrice|exactUnitPrice|lineTotal|baseCost|previousCost|unpricedCount)":[^n]/);
    });

    it.each(kinds)('%s: yanıt şubenin ve hesabın dışına çıkmaz', async (kind) => {
      const b = body(kind, { clientRequestId: randomUUID() });
      const first = (await send(kind, b).expect(201)).body;
      const plain = (await send(kind, body(kind), uzak)).body;
      const denied = await send(kind, b, uzak);
      // Yetkisi olmayan, kimliğin kullanıldığını öğrenmez: olağan reddi alır.
      expect(denied.status).toBeGreaterThanOrEqual(403);
      expect(denied.body).toEqual(plain);
      const foreign = await send(kind, b, B);
      expect(foreign.status).toBe(404);
      expect(JSON.stringify([denied.body, foreign.body])).not.toContain(idsOf(first)[0]);
    });

    it('başka hesap aynı kimlikle kayıt açamaz; hiçbir şey yazılmaz ve kayıt görünmez', async () => {
      const clientRequestId = randomUUID();
      const first = (await send('entries', body('entries', { clientRequestId })).expect(201)).body;
      const w = (await get(B, '/stock/warehouses')).items[0];
      const cat = (await api(B).post('/stock/categories').send({ businessId: B.businessId, name: 'Kuru' }).expect(201)).body.id;
      const kg = (await get(B, '/stock/units')).items.find((u: any) => u.abbreviation === 'kg').id;
      const p = (await api(B).post('/stock/products').send({ businessId: B.businessId, categoryId: cat, name: 'Un', unitId: kg, type: 'RAW' }).expect(201)).body.id;
      const r = (await api(B).post('/stock/entries').send({ clientRequestId, warehouseId: w.id, lines: [{ productId: p, quantity: 1, unitId: kg }] }).expect(409)).body;
      expect(r.code).toBe('REQUEST_ID_REUSED');
      expect(JSON.stringify(r)).not.toContain(first.id);
      expect(await level(w.id, p)).toBe(0);
    });

    it('kimlik UUID olmalıdır', async () => {
      for (const kind of kinds) await send(kind, body(kind, { clientRequestId: 'abc' })).expect(400);
    });
  });
});
