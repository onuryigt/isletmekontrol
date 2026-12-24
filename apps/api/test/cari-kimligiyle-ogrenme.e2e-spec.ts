/** Vergi numarası olmayan tedarikçinin onaylı faturası öğretir; öğrenilen kural başka cariye uygulanmaz. */
import { INestApplication } from '@nestjs/common';

import { createTestApp, signup, SignedUp } from './helpers';
import { posKit } from './pos-helpers';

jest.setTimeout(180_000);

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

describe('cari kimliğiyle satır öğrenme', () => {
  let app: INestApplication;
  let A: SignedUp;
  let kg: string;
  let categoryId: string;
  let salca: string;
  let domates: string;
  let no = 0;
  const env = process.env.INVOICE_READER_DRIVER;
  const { api } = posKit(() => app, () => A);
  const party = async (name: string, extra: object = {}) => (await api(A).post('/finance/parties').send({ businessId: A.businessId, name, isSupplier: true, ...extra }).expect(201)).body.id as string;
  const product = async (name: string) => (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId, name, unitId: kg }).expect(201)).body.id as string;
  const buy = async (partyId: string, productName: string, stockProductId: string) => {
    no += 1;
    const inv = (await api(A).post('/finance/invoices').send({ branchId: A.branchId, kind: 'PURCHASE', partyType: 'SUPPLIER', partyId, documentNo: `OGR${no}`, documentDate: today(), lines: [{ productName, quantity: 1, unit: 'Kg', unitPrice: 1_000, vatRate: 1, stockProductId, stockUnitId: kg }] }).expect(201)).body;
    await api(A).post(`/finance/invoices/${inv.id}/approve`).send({ acknowledgePriceDeviation: true }).expect(200);
  };
  const resolve = async (partyId: string | null, name: string) =>
    (await api(A).post('/finance/line-matches/resolve').send({ businessId: A.businessId, partyId, lines: [{ name }] }).expect((r) => expect(r.status).toBeLessThan(300))).body.lines[0].match?.productId ?? null;
  const rules = async () => (await api(A).get('/finance/line-matches').query({ businessId: A.businessId }).expect(200)).body.items;

  beforeAll(async () => {
    process.env.INVOICE_READER_DRIVER = 'fake';
    app = await createTestApp();
    A = await signup(app, 'Cari Öğrenme');
    for (const m of ['FINANCE', 'STOCK']) await api(A).put(`/modules/${m}`).send({ enabled: true }).expect(200);
    const units = (await api(A).get('/stock/units').expect(200)).body;
    kg = (units.items ?? units).find((u: any) => /^(kg|kilogram|kilo)/i.test(u.name)).id;
    categoryId = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Kiler' }).expect(201)).body.id;
    salca = await product('Ev salçası');
    domates = await product('Kasa ürünü 7');
  });
  afterAll(async () => {
    await app?.close();
    if (env === undefined) delete process.env.INVOICE_READER_DRIVER;
    else process.env.INVOICE_READER_DRIVER = env;
  });

  it('numarasız cari öğrenir, başka cari etkilenmez; aynı ad iki caride iki karta gider', async () => {
    const [koylu, komsu, third] = [await party('Köylü Ayşe'), await party('Komşu Bahçe'), await party('Üçüncü')];
    await buy(koylu, 'Kavanoz büyük', salca);
    expect(await resolve(koylu, 'KAVANOZ BÜYÜK')).toBe(salca);
    expect(await resolve(komsu, 'Kavanoz büyük')).toBeNull();
    expect(await resolve(null, 'Kavanoz büyük')).toBeNull();
    await buy(komsu, 'Kavanoz büyük', domates);
    expect(await resolve(koylu, 'Kavanoz büyük')).toBe(salca);
    expect(await resolve(komsu, 'Kavanoz büyük')).toBe(domates);
    expect(await resolve(third, 'Kavanoz büyük')).toBeNull();
    const mine = (await rules()).find((r: any) => r.supplierPartyId === koylu);
    expect(mine).toMatchObject({ supplierTaxId: null, supplierName: 'Köylü Ayşe', source: 'LEARNED' });
    // Eski ekran cariyi göndermeden kaydeder: kural genele dönüşmez.
    await api(A).put(`/finance/line-matches/${mine.id}`).send({ businessId: A.businessId, supplierTaxId: null, lineText: 'Kavanoz büyük', productId: salca, unitId: kg }).expect((r) => expect(r.status).toBe(200));
    expect(await resolve(third, 'Kavanoz büyük')).toBeNull();
    // Kart sonradan vergi numarası alırsa öğrendikleri kaybolmaz.
    await api(A).patch(`/finance/parties/${koylu}`).send({ taxId: '1234567890' }).expect(200);
    expect(await resolve(koylu, 'Kavanoz büyük')).toBe(salca);
  });

  it('numarasız belge: adı tutan cari önerilir, eşleşme görünür ve seçilen cariyle aktarılır', async () => {
    const seller = await party('Okunan Tedarikçi');
    const other = await party('Öteki Pazar');
    await buy(seller, 'Domates', domates);
    const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 9]);
    const id = (await api(A).post('/finance/invoice-reader/batches').query({ businessId: A.businessId }).attach('files', PNG, 'f.png').expect(201)).body.id;
    let b: any;
    for (let i = 0; i < 50; i++) {
      b = (await api(A).get(`/finance/invoice-reader/batches/${id}`).expect(200)).body;
      if (!b.busy) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    const url = `/finance/invoice-reader/batches/items/${b.items[0].id}`;
    const item = (await api(A).get(url).expect(200)).body;
    expect(item).toMatchObject({ supplier: null, suggestedSupplier: { id: seller } });
    expect(item.lines[0].match?.productId).toBe(domates);
    expect((await api(A).get(url).query({ partyId: other }).expect(200)).body.lines[0].match).toBeNull();
    const done = (await api(A).post(`${url}/confirm`).send({ branchId: A.branchId, partyId: seller, documentDate: today() }).expect(200)).body;
    expect((await api(A).get(`/finance/invoices/${done.invoiceId}`).expect(200)).body.lines[0].stockProductId).toBe(domates);
  });

  it('başka işletmenin carisi verilemez', async () => {
    const B = await signup(app, 'Öğrenme Yabancı');
    for (const m of ['FINANCE', 'STOCK']) await api(B, B).put(`/modules/${m}`).send({ enabled: true }).expect(200);
    const foreign = (await api(B, B).post('/finance/parties').send({ businessId: B.businessId, name: 'Yabancı', isSupplier: true }).expect(201)).body.id;
    await api(A).post('/finance/line-matches').send({ businessId: A.businessId, supplierPartyId: foreign, lineText: 'Biber', productId: salca, unitId: kg }).expect(400);
  });
});
