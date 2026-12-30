/**
 * Tedarikçi fiyatları: geçerli fiyat siparişe yazılır, teklifler ortak birimle
 * kıyaslanır, anlaşmadan pahalı fatura kalemi uyarı verir; yıllık alışın 12 ayı
 * stok girişleri özetiyle kuruşu kuruşuna tutar; hesap ve şube yetkisi.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const istDay = (ahead = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + ahead * 86_400_000));

describe('tedarikçi fiyatları ve yıllık alış', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let branchUser: { token: string };
  let secondBranch: string;
  let depo: string;
  let kg: string;
  let g: string;
  let un: string;
  let seker: string;
  let kuru: string;
  let ucuz: string;
  let pahali: string;
  let anlasma: string;
  let no = 0;

  const api = (p: { token: string } = A, account = A) => as(app, p.token, account.accountId);
  const party = async (name: string, businessId = A.businessId, p = A) => (await api(p, p).post('/finance/parties').send({ businessId, name, isSupplier: true }).expect(201)).body.id as string;
  const addPrice = (supplierId: string, lines: object[], extra: object = {}) => api().post('/purchasing/prices').send({ businessId: A.businessId, supplierId, lines, ...extra });
  const order = (supplierId: string, lines: object[]) => api().post('/purchasing/orders').send({ warehouseId: depo, supplierId, lines });
  const compare = async (q: object = {}) => (await api().get('/purchasing/prices/compare').query({ businessId: A.businessId, ...q }).expect(200)).body;
  const invoice = async (unitPrice: number, more: object = {}, line: object = {}) => {
    no += 1;
    const res = await api()
      .post('/finance/invoices')
      .send({
        branchId: A.branchId, kind: 'PURCHASE', partyType: 'SUPPLIER', partyId: ucuz, documentNo: `ANL2027${String(no).padStart(9, '0')}`, documentDate: istDay(), stockWarehouseId: depo,
        lines: [{ productName: 'Un', quantity: 10, unit: 'Kg', unitPrice, vatRate: 1, stockProductId: un, stockUnitId: kg, ...line }], ...more,
      })
      .expect(201);
    return res.body;
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Fiyat Kafe');
    B = await signup(app, 'Başka Kafe');
    for (const x of [A, B]) for (const m of ['STOCK', 'FINANCE']) await api(x, x).put(`/modules/${m}`).send({ enabled: true }).expect(200);
    const units = (await api().get('/stock/units').expect(200)).body.items;
    kg = units.find((u: any) => u.abbreviation === 'kg').id;
    g = units.find((u: any) => u.abbreviation === 'g').id;
    depo = (await api().get('/stock/warehouses').expect(200)).body.items.find((w: any) => w.isSales).id;
    kuru = (await api().post('/stock/categories').send({ businessId: A.businessId, name: 'Kuru gıda' }).expect(201)).body.id;
    const tatli = (await api().post('/stock/categories').send({ businessId: A.businessId, name: 'Tatlı' }).expect(201)).body.id;
    un = (await api().post('/stock/products').send({ businessId: A.businessId, categoryId: kuru, name: 'Un', unitId: kg, criticalLevel: 5, maxLevel: 20 }).expect(201)).body.id;
    seker = (await api().post('/stock/products').send({ businessId: A.businessId, categoryId: tatli, name: 'Şeker', unitId: kg }).expect(201)).body.id;
    ucuz = await party('Değirmen');
    pahali = await party('Toptancı');
    secondBranch = (await api().post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    const roleId = (await api().post('/roles').send({ name: 'Şube stokçusu', permissions: ['STOCK_VIEW', 'STOCK_MANAGE'].map((permission) => ({ permission, scope: 'BRANCH' })) }).expect(201)).body.id;
    const inv = await api().post('/invitations').send({ email: uniqueEmail('sube'), roleId, units: [{ branchId: secondBranch }] }).expect(201);
    branchUser = { token: (await request(app.getHttpServer()).post('/invitations/accept').send({ token: inv.body.token, fullName: 'Şube Yetkilisi', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200)).body.accessToken };
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('fiyat listesi ya tümüyle yazılır ya hiç; aynı günden ikinci fiyat ve ters tarih reddedilir', async () => {
    expect((await api().get('/purchasing/meta').expect(200)).body).toMatchObject({ acceptsSupplierPrices: true, orderMail: { enabled: false, code: 'MAIL_DISABLED' } });
    const bad = await addPrice(ucuz, [{ productId: un, unitId: kg, unitPrice: 2000 }, { productId: B.businessId, unitId: kg, unitPrice: 5 }]).expect(400);
    expect(bad.body.message).toContain('2. satır');
    expect((await api().get('/purchasing/prices').expect(200)).body.items).toEqual([]);
    const made = await addPrice(ucuz, [{ productId: un, unitId: kg, unitPrice: 2000 }], { validFrom: istDay(-30) }).expect(201);
    anlasma = made.body.items[0].id;
    expect(made.body.items[0]).toMatchObject({ supplier: { id: ucuz, name: 'Değirmen' }, product: { name: 'Un' }, unitPrice: 2000, basePrice: 2000, validTo: null, status: 'ACTIVE', current: true, canManage: true });
    const again = await addPrice(ucuz, [{ productId: un, unitId: kg, unitPrice: 1 }], { validFrom: istDay(-30) }).expect(409);
    expect(again.body).toMatchObject({ code: 'SUPPLIER_PRICE_EXISTS', priceIds: [anlasma] });
    await addPrice(ucuz, [{ productId: un, unitId: kg, unitPrice: 1 }], { validFrom: istDay(), validTo: istDay(-1) }).expect(400);
    await addPrice(ucuz, [{ productId: un, unitId: kg, unitPrice: 0 }]).expect(400);
    await api().put(`/purchasing/prices/${anlasma}`).send({ unitId: g }).expect(400);
  });

  it('fiyatsız sipariş satırına geçerli anlaşma fiyatı birimine çevrilerek yazılır; elle yazılan fiyat kalır', async () => {
    const made = await order(ucuz, [{ productId: un, unitId: kg, quantity: 10 }, { productId: un, unitId: g, quantity: 500 }, { productId: un, unitId: kg, quantity: 1, unitPrice: 2100 }, { productId: seker, unitId: kg, quantity: 1 }]).expect(201);
    expect(made.body.lines.map((l: any) => [l.unitPrice, l.agreedPrice, l.overAgreement])).toEqual([[2000, 2000, false], [2, 2, false], [2100, 2000, true], [null, null, false]]);
    expect(made.body.totalAmount).toBe(20_000 + 1_000 + 2_100);
    // Tedarikçi değişince fiyatsız satır yeni tedarikçiye göre: anlaşması ve alışı yoksa boş.
    const moved = await api().put(`/purchasing/orders/${made.body.id}`).send({ supplierId: pahali, lines: [{ productId: un, unitId: kg, quantity: 10 }] }).expect(200);
    expect(moved.body.lines[0]).toMatchObject({ unitPrice: null, agreedPrice: null });
    await api().post(`/purchasing/orders/${made.body.id}/close`).send({ reason: 'Deneme' }).expect(201);
  });

  it('süreli teklif süresince öne geçer, gelecekteki fiyat bugünkü siparişe girmez, kaldırılınca anlaşma döner', async () => {
    await addPrice(ucuz, [{ productId: un, unitId: kg, unitPrice: 1500 }], { validFrom: istDay(5) }).expect(201);
    const teklif = (await addPrice(ucuz, [{ productId: un, unitId: kg, unitPrice: 1800 }], { validFrom: istDay(-1), validTo: istDay() }).expect(201)).body.items[0].id;
    const priceNow = async () => (await order(ucuz, [{ productId: un, unitId: kg, quantity: 1 }]).expect(201)).body.lines[0].unitPrice;
    expect(await priceNow()).toBe(1800);
    const list = async (status: string) => (await api().get('/purchasing/prices').query({ businessId: A.businessId, status }).expect(200)).body.items.map((x: any) => [x.unitPrice, x.current]);
    expect(await list('ACTIVE')).toEqual([[1800, true], [2000, false]]);
    expect(await list('UPCOMING')).toEqual([[1500, false]]);
    await api().delete(`/purchasing/prices/${teklif}`).expect(200);
    await api().delete(`/purchasing/prices/${teklif}`).expect(404);
    expect(await priceNow()).toBe(2000);
    expect((await api().get('/purchasing/prices').query({ q: 'değirmen' }).expect(200)).body.count).toBe(2);
    expect((await api().get('/purchasing/prices').query({ q: 'yok böyle' }).expect(200)).body.count).toBe(0);
  });

  it('iki tedarikçinin farklı birimdeki fiyatı ortak birime çevrilip kıyaslanır; öneri en uygunu gösterir', async () => {
    expect((await compare()).items[0]).toMatchObject({ comparable: false, bestSupplierId: ucuz });
    const yeni = (await api().post('/stock/products').send({ businessId: A.businessId, categoryId: kuru, name: 'Maya', unitId: kg, criticalLevel: 2, maxLevel: 4 }).expect(201)).body.id;
    await addPrice(pahali, [{ productId: yeni, unitId: kg, unitPrice: 700 }]).expect(201);
    const first = (await api().get('/purchasing/suggestions').query({ warehouseId: depo }).expect(200)).body.items.find((i: any) => i.product.id === yeni);
    expect(first).toMatchObject({ supplier: { id: pahali }, unitCost: 700, priceSource: 'AGREEMENT', bestOffer: { offerCount: 1 } });
    await addPrice(pahali, [{ productId: un, unitId: g, unitPrice: 2.2 }]).expect(201);
    const c = await compare({ productIds: un });
    expect(c.items).toHaveLength(1);
    expect(c.items[0]).toMatchObject({ product: { name: 'Un' }, unit: { abbreviation: 'kg' }, comparable: true, bestSupplierId: ucuz });
    expect(c.items[0].offers.map((o: any) => [o.supplierName, o.unit, o.unitPrice, o.basePrice, o.best, o.diffPct])).toEqual([['Değirmen', 'kg', 2000, 2000, true, 0], ['Toptancı', 'g', 2.2, 2200, false, 10]]);
    expect((await compare({ productIds: un, day: istDay(5) })).items[0].offers[0].basePrice).toBe(1500);
    expect((await compare({ productIds: seker })).items).toEqual([]);
    // Son sipariş Değirmen'den; Toptancı ucuzlayınca öneri tedarikçiyi değiştirmez, ucuzunu gösterir.
    await addPrice(pahali, [{ productId: un, unitId: kg, unitPrice: 1900 }], { validFrom: istDay(-2), validTo: istDay(-1) }).expect(201);
    const p = (await api().get('/purchasing/prices').query({ supplierId: pahali, status: 'ACTIVE' }).expect(200)).body.items[0];
    await api().put(`/purchasing/prices/${p.id}`).send({ unitId: kg, unitPrice: 1900 }).expect(200);
    const s = (await api().get('/purchasing/suggestions').query({ warehouseId: depo }).expect(200)).body.items.find((i: any) => i.product.id === un);
    expect(s).toMatchObject({ supplier: { id: ucuz }, unitCost: 2000, priceSource: 'AGREEMENT', bestOffer: { supplier: { id: pahali, name: 'Toptancı' }, unitPrice: 1900, offerCount: 2 } });
    expect(s.estimatedAmount).toBe(2000 * s.quantity);
  });

  it('fiyat listesi dosyası önizlenir ve yazılır; öğrenilen ad ve koli çarpanı tanınır, hatalı satır ötekileri durdurmaz', async () => {
    const liste = await party('Listeci');
    const adet = (await api().get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'adet').id;
    const ayran = (await api().post('/stock/products').send({ businessId: A.businessId, categoryId: kuru, name: 'Ayran 300 ml', unitId: adet, barcodes: ['8690000000012'] }).expect(201)).body;
    const pecete = (await api().post('/stock/products').send({ businessId: A.businessId, categoryId: kuru, name: 'Peçete', unitId: adet }).expect(201)).body;
    await api().post('/finance/line-matches').send({ businessId: A.businessId, supplierPartyId: liste, lineText: 'AYRAN KOLİ 12Lİ', productId: ayran.id, unitId: adet, multiplier: 12 }).expect(201);
    const send = (rows: object[], extra: object = {}, p: { token: string } = A) => api(p).post('/purchasing/prices/import').send({ businessId: A.businessId, supplierId: liste, dryRun: false, rows, ...extra });
    const rows = [
      { name: 'Ayran koli 12li', unit: 'koli', unitPrice: '96,00' },
      { name: 'un', unit: 'kg', unitPrice: '1.250' },
      { code: pecete.code, name: 'Servis peçetesi', unitPrice: 0.0225 },
      { name: 'Şeker', unit: 'kg', unitPrice: '' },
      { name: 'Şeker', unit: 'adet', unitPrice: 5 },
      { name: 'Bilinmeyen ürün', unitPrice: 5 },
      { barcode: '8690000000012', unitPrice: 9 },
    ];
    const plan = (await send(rows, { dryRun: true }).expect(200)).body;
    expect(plan.summary).toEqual({ total: 7, create: 3, update: 0, skip: 1, error: 3 });
    expect(plan.rows.map((r: any) => r.action)).toEqual(['CREATE', 'CREATE', 'CREATE', 'SKIP', 'ERROR', 'ERROR', 'ERROR']);
    expect(plan.rows[0].messages.join(' ')).toContain('8,00 TL / adet');
    expect(plan.rows[2].messages.join(' ')).toContain('Servis peçetesi');
    expect(plan.rows[6].messages[0]).toContain('2. satırda');
    const mine = async () => (await api().get('/purchasing/prices').query({ supplierId: liste }).expect(200)).body.items.map((x: any) => [x.product.name, x.unit.abbreviation, x.unitPrice]).sort();
    expect(await mine()).toEqual([]);
    await send(rows).expect(200);
    expect(await mine()).toEqual([['Ayran 300 ml', 'adet', 800], ['Peçete', 'adet', 2.25], ['Un', 'kg', 125000]]);
    // Aynı dosya yeniden: hiçbir şey değişmez; fiyatı değişen satır aynı günün kaydını günceller.
    expect((await send(rows).expect(200)).body.summary).toMatchObject({ create: 0, update: 0, skip: 4 });
    expect((await send([{ name: 'Un', unit: 'kg', unitPrice: 30 }]).expect(200)).body).toMatchObject({ summary: { update: 1 }, rows: [{ action: 'UPDATE' }] });
    expect((await mine())[2]).toEqual(['Un', 'kg', 3000]);
    const english = await send([{ name: 'Nope', unitPrice: 5 }], { dryRun: true }).set('accept-language', 'en').expect(200);
    expect(english.body.rows[0].messages[0]).toMatch(/^No stock card found/);

    const file = await api().get('/purchasing/prices/template').query({ businessId: A.businessId, supplierId: liste, format: 'csv' }).expect(200);
    const lines = file.text.trim().split(/\r?\n/);
    expect(lines[0]).toContain('Birim fiyat (TL, KDV hariç)');
    expect(lines).toHaveLength(4);
    expect(file.text).toContain('Un');
    // Teklif isteme: yalnız seçilen ürünler, şimdiki fiyat yazmadan.
    const ask = await api().get('/purchasing/prices/template').query({ businessId: A.businessId, supplierId: liste, format: 'csv', blank: 'true', productIds: [un, seker].join(',') }).expect(200);
    const asked = ask.text.trim().split(/\r?\n/);
    expect(asked).toHaveLength(3);
    expect(ask.text).toContain('Şeker');
    expect(ask.text).not.toMatch(/\b30\b|30,00/);

    // İndirilen şablon aynen yüklenir: gramla tutulan üründe kg, öğrenilen koli çarpanıyla bölünmez.
    const birimler = (await api().get('/stock/units').expect(200)).body.items;
    const [gram, kilo] = ['g', 'kg'].map((k) => birimler.find((u: any) => u.abbreviation === k).id);
    const kakao = (await api().post('/stock/products').send({ businessId: A.businessId, categoryId: kuru, name: 'Kakao', unitId: gram, displayUnitId: kilo }).expect(201)).body;
    await api().post('/finance/line-matches').send({ businessId: A.businessId, supplierPartyId: liste, lineText: 'KAKAO', productId: kakao.id, unitId: gram, multiplier: 10000 }).expect(201);
    await send([{ name: 'Kakao', unit: 'kg', unitPrice: 500 }]).expect(200);
    const again = (await api().get('/purchasing/prices/template').query({ businessId: A.businessId, supplierId: liste, format: 'csv', productIds: kakao.id }).expect(200)).text.replace(/^\uFEFF/, '').trim().split(/\r?\n/);
    const [code, , , name, unit, unitPrice] = again[1].split(';').map((x: string) => x.replace(/^"|"$/g, ''));
    expect([name, unit]).toEqual(['Kakao', 'kg']);
    const round = (await send([{ code, name, unit, unitPrice }], { dryRun: true }).expect(200)).body;
    expect(round.rows[0]).toMatchObject({ action: 'SKIP', messages: ['Geçerli fiyatla aynı: 500,00 TL / kg.'] });
    // Koli birimiyle ve birimsiz gelen satırda çarpan sürer: 5.000 TL / 10 kg.
    for (const row of [{ name: 'Kakao', unit: 'koli', unitPrice: 5000 }, { name: 'Kakao', unitPrice: 5000 }]) {
      expect((await send([row], { dryRun: true }).expect(200)).body.rows[0].messages[0]).toContain('0,50 TL / g');
    }
    // Biçimi bozuk ya da İngilizce yazılmış sayı başka bir fiyat sanılmaz; onaylansa da yazılmaz.
    const before = await mine();
    for (const unitPrice of ['1,250.00', '12.34,50', '1..250,75', '5.0,00', '5 0,00', '1TL2', '1₺2', '1\n250']) {
      for (const dryRun of [true, false]) expect((await send([{ name: 'Kakao', unit: 'kg', unitPrice }], { dryRun }).expect(200)).body).toMatchObject({ summary: { create: 0, update: 0, error: 1 }, rows: [{ action: 'ERROR' }] });
    }
    expect(await mine()).toEqual(before);
    expect((await send([{ name: 'Kakao', unit: 'kg', unitPrice: '1 250,75 TL' }], { dryRun: true }).expect(200)).body.rows[0].messages[0]).toContain('1.250,75 TL / kg');

    await send(rows, {}, branchUser).expect(403);
    await api(B, B).post('/purchasing/prices/import').send({ businessId: A.businessId, supplierId: liste, dryRun: true, rows: [{ name: 'Un', unitPrice: 1 }] }).expect((r) => expect([403, 404]).toContain(r.status));
    await send([{ name: 'Un', unitPrice: 1 }], { validFrom: istDay(), validTo: istDay(-1) }).expect(400);
  });

  it('anlaşmadan pahalı fatura kalemi uyarı verir; istemeyen eski ekran durdurulmaz, isteyene 409 sorulur', async () => {
    expect((await invoice(20)).agreementWarnings ?? []).toEqual([]);
    const fair = await invoice(2000);
    expect(fair.agreementWarnings).toEqual([]);
    // İskonto düşülünce anlaşma fiyatına inen kalem pahalı değildir.
    expect((await invoice(2100, { discount: 1000 })).agreementWarnings).toEqual([]);
    // Gramla yazılan kalem de aynı fiyattan sayılır.
    expect((await invoice(2, {}, { quantity: 5000, unit: 'G', stockUnitId: g })).agreementWarnings).toEqual([]);
    const high = await invoice(2100);
    expect(high.agreementWarnings).toEqual([{ lineId: high.lines[0].id, productName: 'Un', supplierPriceId: anlasma, unitNet: 2100, agreedUnitPrice: 2000, unit: 'kg', overPct: 5, overAmount: 1000, validFrom: istDay(-30), validTo: null }]);
    const ask = await api().post(`/finance/invoices/${high.id}/approve`).send({ acknowledgePriceDeviation: true, confirmAgreementPrice: false }).expect(409);
    expect(ask.body).toMatchObject({ code: 'AGREEMENT_PRICE_EXCEEDED', agreementWarnings: [{ overAmount: 1000 }] });
    expect((await api().get(`/finance/invoices/${high.id}`).expect(200)).body.status).toBe('DRAFT');
    const ok = await api().post(`/finance/invoices/${high.id}/approve`).send({}).expect(200);
    expect(ok.body.agreementWarnings).toHaveLength(1);
    const log = await db.query(`SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'ledger.invoice_agreement_exceeded'`, [A.accountId]);
    expect(log.rows).toHaveLength(1);
    // Fiyatın geçerli olmadığı gün uyarı yoktur.
    expect((await invoice(9000, { documentDate: istDay(-40) })).agreementWarnings).toEqual([]);
  });

  it('faturaya en çok yüzde bir kuruş yazılabilir: bu yuvarlamadan doğan fark pahalı sayılmaz, fazlası sayılır', async () => {
    const tuz = (await api().post('/stock/products').send({ businessId: A.businessId, categoryId: kuru, name: 'Tuz', unitId: kg }).expect(201)).body.id;
    await addPrice(ucuz, [{ productId: tuz, unitId: kg, unitPrice: 1996 }]).expect(201);
    const line = { quantity: 50_000, unit: 'G', stockProductId: tuz, stockUnitId: g };
    // Anlaşma 1,996 kuruş/g; faturaya 2,00 yazılır (50 kg için 2 TL yuvarlama).
    expect((await invoice(2, {}, line)).agreementWarnings).toEqual([]);
    expect((await invoice(2.01, {}, line)).agreementWarnings).toMatchObject([{ overAmount: 700, agreedUnitPrice: 1.996 }]);
  });

  it('aynı anda gelen iki kayıttan biri yazılır, öteki var olan fiyatı gösterir; 300 satır tek istekte yazılır', async () => {
    const from = istDay(40);
    const both = await Promise.all([1, 2, 3, 4].map((n) => addPrice(pahali, [{ productId: seker, unitId: kg, unitPrice: n }], { validFrom: from })));
    expect(both.map((r) => r.status).sort()).toEqual([201, 409, 409, 409]);
    const made = both.find((r) => r.status === 201)!.body.items[0].id;
    for (const r of both.filter((x) => x.status === 409)) expect(r.body).toMatchObject({ code: 'SUPPLIER_PRICE_EXISTS', priceIds: [made] });
    // Günü aynı anda aynı güne çekilen iki kayıt da çakışmayı söyler.
    const [x, y] = await Promise.all([41, 42].map(async (d) => (await addPrice(pahali, [{ productId: seker, unitId: kg, unitPrice: 9 }], { validFrom: istDay(d) }).expect(201)).body.items[0].id));
    const moved = await Promise.all([x, y].map((id) => api().put(`/purchasing/prices/${id}`).send({ validFrom: istDay(43) })));
    expect(moved.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(moved.find((r) => r.status === 409)!.body.code).toBe('SUPPLIER_PRICE_EXISTS');

    const ids = (await db.query(
      `INSERT INTO stock_products (id, account_id, business_id, category_id, name, code, unit_id, created_by_name, updated_at)
       SELECT gen_random_uuid(), account_id, business_id, category_id, 'Toplu ' || n, 'TPL' || n, unit_id, 'x', now() FROM stock_products, generate_series(1, 300) n WHERE id = $1 RETURNING id`, [seker])).rows.map((r) => r.id as string);
    const bulk = (await addPrice(pahali, ids.map((productId, i) => ({ productId, unitId: kg, unitPrice: i + 1 }))).expect(201)).body.items;
    expect(bulk.map((r: any) => [r.product.id, r.unitPrice])).toEqual(ids.map((id, i) => [id, i + 1]));
  });

  it('sipariş açılamayacak tedarikçi önerilmez; son tedarikçi arşivdeyse geçerli fiyatı olana düşülür', async () => {
    const maya = (await api().post('/stock/products').send({ businessId: A.businessId, categoryId: kuru, name: 'Kabartma', unitId: kg, criticalLevel: 2, maxLevel: 4 }).expect(201)).body.id;
    const eski = await party('Eski Toptan');
    const cikan = await party('Artık Müşteri');
    await addPrice(cikan, [{ productId: maya, unitId: kg, unitPrice: 100 }]).expect(201);
    await addPrice(pahali, [{ productId: maya, unitId: kg, unitPrice: 300 }]).expect(201);
    await order(eski, [{ productId: maya, unitId: kg, quantity: 1, unitPrice: 200 }]).expect(201);
    await db.query(`UPDATE ledger_parties SET is_supplier = false, is_customer = true WHERE id = $1`, [cikan]);
    await db.query(`UPDATE ledger_parties SET archived_at = now() WHERE id = $1`, [eski]);
    const s = (await api().get('/purchasing/suggestions').query({ warehouseId: depo }).expect(200)).body.items.find((i: any) => i.product.id === maya);
    expect(s).toMatchObject({ supplier: { id: pahali }, unitCost: 300, bestOffer: { supplier: { id: pahali }, offerCount: 1 } });
    expect((await compare({ productIds: maya })).items[0].bestSupplierId).toBe(pahali);
  });

  it('geçerlilik süzgeci işletmenin kendi gününe göredir', async () => {
    const made = [];
    // Aralarında 26 saat olan iki işletmenin bugünü hiçbir zaman aynı değildir.
    for (const [zone, hours] of [['Etc/GMT+12', -12], ['Pacific/Kiritimati', 14]] as const) {
      const z = { zone, day: new Date(Date.now() + hours * 3_600_000).toISOString().slice(0, 10) };
      const businessId = (await api().post('/businesses').send({ name: `Uzak ${hours}` }).expect(201)).body.id;
      await db.query(`UPDATE businesses SET timezone = $2 WHERE id = $1`, [businessId, z.zone]);
      await api().post('/branches').send({ businessId, name: 'Merkez' }).expect(201);
      const supplierId = await party('Uzak tedarik', businessId);
      const categoryId = (await api().post('/stock/categories').send({ businessId, name: 'Genel' }).expect(201)).body.id;
      const productId = (await api().post('/stock/products').send({ businessId, categoryId, name: 'Uzak ürün', unitId: kg }).expect(201)).body.id;
      made.push((await api().post('/purchasing/prices').send({ businessId, supplierId, validFrom: z.day, validTo: z.day, lines: [{ productId, unitId: kg, unitPrice: 5 }] }).expect(201)).body.items[0].id);
    }
    const active = (await api().get('/purchasing/prices').query({ status: 'ACTIVE', q: 'Uzak' }).expect(200)).body.items;
    expect(active.map((r: any) => r.id).sort()).toEqual([...made].sort());
    for (const status of ['UPCOMING', 'EXPIRED']) expect((await api().get('/purchasing/prices').query({ status, q: 'Uzak' }).expect(200)).body.count).toBe(0);
  });

  it('yıllık alış 12 ayı tedarikçi ve gruba göre verir; toplamı stok girişleri özetiyle aynıdır', async () => {
    const year = istDay(-300).slice(0, 4);
    const enter = async (day: string, productId: string, quantity: number, unitPrice: number | null, supplierName: string | null) =>
      (await api().post('/stock/entries').send({ warehouseId: depo, entryDate: day, supplierName, confirmPriceDeviation: true, lines: [{ productId, unitId: kg, quantity, unitPrice }] }).expect(201)).body.id;
    const d1 = istDay(-300);
    const d2 = istDay(-1).startsWith(year) ? istDay(-1) : `${year}-12-31`;
    await enter(d1, un, 3.333, 1999, 'DEĞİRMEN');
    await enter(d1, seker, 2, 777, 'Pazarcı');
    await enter(d2, seker, 1, 500, null);
    await enter(d2, seker, 1, null, null);
    const cancelled = await enter(d2, seker, 50, 500, 'Pazarcı');
    await api().post(`/stock/entries/${cancelled}/cancel`).send({ reason: 'Yanlış giriş' }).expect(200);
    const r = (await api().get('/purchasing/yearly').query({ year, businessId: A.businessId }).expect(200)).body;
    const period = (await api().get('/stock/entries').query({ from: `${year}-01-01`, to: `${year}-12-31`, businessId: A.businessId }).expect(200)).body.total;
    expect(period.amount).toBeGreaterThan(0);
    expect(r.total).toEqual({ amount: period.amount, unpricedCount: period.unpricedCount });
    expect(r.months).toHaveLength(12);
    const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
    for (const rows of [r.suppliers, r.categories]) {
      expect(sum(rows.map((x: any) => x.total))).toBe(r.total.amount);
      for (let m = 0; m < 12; m++) expect(sum(rows.map((x: any) => x.months[m]))).toBe(r.months[m].amount);
    }
    // Elle yazılan ad, aynı adlı carinin satırında toplanır; tedarikçisi yazılmayan ayrı satırdır.
    const row = (name: string) => r.suppliers.filter((x: any) => x.name === name);
    expect(row('Değirmen')).toHaveLength(1);
    expect(row('Değirmen')[0].id).toBe(ucuz);
    expect(row('Pazarcı')).toMatchObject([{ id: null, total: 1554 }]);
    expect(row('')).toMatchObject([{ id: null, total: 500, unpricedCount: 1 }]);
    expect(r.categories.find((x: any) => x.name === 'Tatlı').total).toBe(2054);
    const only = (await api().get('/purchasing/yearly').query({ year, categoryId: kuru, supplierId: ucuz }).expect(200)).body;
    expect(only.suppliers.map((x: any) => x.name)).toEqual(['Değirmen']);
    expect(only.categories.map((x: any) => x.name)).toEqual(['Kuru gıda']);
    const file = await api().get('/purchasing/yearly/export').query({ year, groupBy: 'CATEGORY' }).expect(200);
    expect(file.text).toContain('Tatlı');
    expect((await api().get('/purchasing/yearly').query({ year: 2001 }).expect(200)).body.total).toEqual({ amount: 0, unpricedCount: 0 });
  });

  it('şube yetkilisi fiyatları görür ama değiştiremez, yıllık alışta yalnız kendi şubesini görür', async () => {
    const mine = (await api(branchUser).get('/purchasing/prices').expect(200)).body.items;
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((x: any) => x.canManage === false)).toBe(true);
    await api(branchUser).get('/purchasing/prices/compare').query({ businessId: A.businessId }).expect(200);
    await api(branchUser).post('/purchasing/prices').send({ businessId: A.businessId, supplierId: ucuz, lines: [{ productId: seker, unitId: kg, unitPrice: 5 }] }).expect(403);
    await api(branchUser).put(`/purchasing/prices/${anlasma}`).send({ unitPrice: 1 }).expect(403);
    await api(branchUser).delete(`/purchasing/prices/${anlasma}`).expect(403);
    const year = istDay(-300).slice(0, 4);
    expect((await api(branchUser).get('/purchasing/yearly').query({ year }).expect(200)).body.total.amount).toBe(0);
    await api(branchUser).get('/purchasing/yearly').query({ year, branchId: A.branchId }).expect(403);
  });

  it('başka hesap fiyatları göremez, değiştiremez, kendi fiyatına karıştıramaz', async () => {
    const b = api(B, B);
    expect((await b.get('/purchasing/prices').expect(200)).body).toMatchObject({ items: [], count: 0 });
    await b.get('/purchasing/prices').query({ businessId: A.businessId }).expect(404);
    await b.get('/purchasing/prices/compare').query({ businessId: A.businessId }).expect(404);
    await b.put(`/purchasing/prices/${anlasma}`).send({ unitPrice: 1 }).expect(404);
    await b.delete(`/purchasing/prices/${anlasma}`).expect(404);
    await b.post('/purchasing/prices').send({ businessId: A.businessId, supplierId: ucuz, lines: [{ productId: un, unitId: kg, unitPrice: 5 }] }).expect(404);
    await b.post('/purchasing/prices').send({ businessId: B.businessId, supplierId: ucuz, lines: [{ productId: un, unitId: kg, unitPrice: 5 }] }).expect(400);
    await b.get('/purchasing/yearly').query({ businessId: A.businessId, branchId: A.branchId }).expect(404);
    expect((await b.get('/purchasing/yearly').query({ year: istDay(-300).slice(0, 4) }).expect(200)).body.total.amount).toBe(0);
  });
});
