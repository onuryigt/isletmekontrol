/**
 * Faturada KDV tevkifatı ve istisna kodu (simpra-musteri-baglanti-48):
 * tevkif edilen KDV karşı tarafa ödenmez, vergi dairesine yatırılır. Cari borcu,
 * açık tutar, gider, iade, KDV toplamı, muhasebe fişi ve gelen e-Fatura bunu izler.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { vknCheckDigit } from '../src/finance/ledger';
import { as, createTestApp, signup, SignedUp, testEnv } from './helpers';

jest.setTimeout(180_000);

const day = (back = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - back * 86_400_000));
const vkn = () => {
  const first = String(100_000_000 + Math.floor(Math.random() * 899_999_999));
  return `${first}${vknCheckDigit(first)}`;
};

describe('faturada tevkifat ve KDV istisnası', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let supplier: string;
  let customer: string;
  let category: string;
  let no = 0;
  const api = () => as(app, A.token, A.accountId);
  const line = (over: object = {}) => ({ productName: 'Toplu yemek', quantity: 1, unit: 'adet', unitPrice: 1_000_000, vatRate: 10, ...over });
  const catering = { withholdingCode: '604', withholdingRate: 5 };
  const send = (body: object) => api().post('/finance/invoices').send({ branchId: A.branchId, kind: 'SALES', partyType: 'CUSTOMER', partyId: customer, documentNo: `TVK${(no += 1)}`, documentDate: day(), lines: [line(catering)], ...body });
  const create = async (body: object = {}) => (await send(body).expect(201)).body;
  const approve = async (id: string) => (await api().post(`/finance/invoices/${id}/approve`).send({}).expect(200)).body;
  const summary = async () => (await api().get('/finance/invoices/summary').expect(200)).body;
  const cleaning = { kind: 'PURCHASE', partyType: 'SUPPLIER', lines: [line({ productName: 'Temizlik hizmeti', vatRate: 20, withholdingCode: '612', withholdingRate: 9 })] };

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Tevkifat Lokantası');
    await api().put('/modules/FINANCE').send({ enabled: true }).expect(200);
    supplier = (await api().post('/finance/parties').send({ businessId: A.businessId, name: 'Pırıl Temizlik', isSupplier: true }).expect(201)).body.id;
    customer = (await api().post('/finance/parties').send({ businessId: A.businessId, name: 'Banka Genel Müdürlüğü', isCustomer: true }).expect(201)).body.id;
    category = (await api().get('/finance/categories').query({ businessId: A.businessId }).expect(200)).body.items[0].id;
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('satış faturasında alıcıda kalan KDV düşülür; cari borcu ve açık tutar ödenecek tutardır', async () => {
    const before = (await summary()).receivable;
    const inv = await create();
    // Matrah 10.000, KDV 1.000, yarısı alıcıda: ödenecek 10.500.
    expect(inv).toMatchObject({ subtotal: 1_000_000, vatTotal: 100_000, withheldVat: 50_000, grandTotal: 1_050_000 });
    expect(inv.lines[0]).toMatchObject({ withholdingCode: '604', withholdingRate: 5, withheld: 50_000, exemptionCode: null, vat: 100_000, total: 1_100_000 });
    const done = await approve(inv.id);
    expect(done.open).toBe(1_050_000);
    expect((await summary()).receivable - before).toBe(1_050_000);
    const csv = (await api().get('/finance/invoices/export').query({ format: 'csv', q: inv.documentNo }).buffer(true).expect(200)).text;
    const [head, row] = csv.split(/\r?\n/).filter((l: string) => l.includes('KDV hariç') || l.includes(inv.documentNo)).map((l: string) => l.replace(/^\uFEFF/, '').split(';'));
    const cell = (name: string) => Number(row[head.findIndex((h: string) => h.replace(/"/g, '') === name)].replace(/"/g, '').replace(/\./g, '').replace(',', '.'));
    expect([cell('KDV hariç (TL)'), cell('KDV (TL)'), cell('Tevkifat (TL)'), cell('Toplam (TL)')]).toEqual([10_000, 1_000, 500, 10_500]);
    await api().get(`/finance/invoices/${inv.id}/pdf`).expect(200);
  });

  it('kurallar: kod ve oran birlikte yazılır, tam tevkifat 10/10, KDV\'siz kalemde tevkifat olmaz, istisna yalnız %0 KDV ister, irsaliyede yazılmaz', async () => {
    for (const bad of [
      { withholdingCode: '604' },
      { withholdingRate: 5 },
      { withholdingCode: '604', withholdingRate: 10 },
      { withholdingCode: '801', withholdingRate: 5 },
      { withholdingCode: '604', withholdingRate: 5, vatRate: 0 },
      { withholdingCode: '99', withholdingRate: 5 },
      { withholdingCode: '604', withholdingRate: 11 },
      { exemptionCode: '301' },
      { exemptionCode: '604', vatRate: 0 },
    ]) await send({ lines: [line(bad)] }).expect(400);
    await send({ kind: 'DISPATCH', partyType: 'CUSTOMER', lines: [line(catering)] }).expect(400);
    const full = await create({ lines: [line({ withholdingCode: '801', withholdingRate: 10 }), line({ productName: 'Elçilik yemeği', vatRate: 0, exemptionCode: '308' })] });
    expect(full).toMatchObject({ vatTotal: 100_000, withheldVat: 100_000, grandTotal: 2_000_000 });
    expect(full.lines[1]).toMatchObject({ exemptionCode: '308', withholdingCode: null, withheld: 0 });
  });

  it('eski ekran kalemleri bu alanlar olmadan gönderirse tevkifat silinmez; boş gönderilirse kalkar', async () => {
    const inv = await create({ lines: [line(catering), line({ productName: 'Su', unitPrice: 5_000 })] });
    const patch = async (body: object) => (await api().patch(`/finance/invoices/${inv.id}`).send(body).expect(200)).body;
    const old = await patch({ lines: [line({ productName: 'Su', unitPrice: 5_000 }), line({ quantity: 2 })] });
    expect(old).toMatchObject({ withheldVat: 100_000, grandTotal: 5_500 + 2_100_000 });
    expect(old.lines.map((l: any) => l.withholdingCode)).toEqual([null, '604']);
    // Kalem gönderilmeyen düzeltme de korur.
    expect(await patch({ discount: 200_500 })).toMatchObject({ withheldVat: 90_000 });
    expect(await patch({ discount: 0, lines: [line({ withholdingCode: null, withholdingRate: null })] })).toMatchObject({ withheldVat: 0, grandTotal: 1_100_000 });
  });

  it('alışta tedarikçiye KDV\'nin kalanı ödenir; gider KDV\'nin tamamını taşır', async () => {
    const before = (await summary()).payable;
    const inv = await create({ ...cleaning, partyId: supplier, expenseCategoryId: category });
    expect(inv).toMatchObject({ vatTotal: 200_000, withheldVat: 180_000, grandTotal: 1_020_000 });
    await approve(inv.id);
    expect((await summary()).payable - before).toBe(1_020_000);
    expect((await db.query('SELECT amount FROM expenses WHERE invoice_id = $1 AND deleted_at IS NULL', [inv.id])).rows).toEqual([{ amount: 1_200_000 }]);
  });

  it('iade tevkifatı da payı kadar geri alır; parça parça iadelerin toplamı faturayı kuruşu kuruşuna tutar', async () => {
    const inv = await create({ lines: [line({ quantity: 3, unitPrice: 333_335, ...catering })] });
    await approve(inv.id);
    const left = (await api().get(`/finance/invoices/${inv.id}/returnable`).expect(200)).body;
    expect(left.remainingTotal).toBe(inv.grandTotal);
    expect(left.lines[0]).toMatchObject({ remainingTotal: inv.grandTotal, remainingWithheld: inv.withheldVat });
    const giveBack = async (quantity: number) => (await api().post(`/finance/invoices/${inv.id}/returns`).send({ documentNo: `IAD${(no += 1)}`, documentDate: day(), lines: [{ lineId: inv.lines[0].id, quantity }] }).expect(201)).body;
    const a = await giveBack(1);
    expect(a.lines[0]).toMatchObject({ withholdingCode: '604', withholdingRate: 5 });
    expect(a.withheldVat).toBeGreaterThan(0);
    const b = await giveBack(2);
    expect(a.grandTotal + b.grandTotal).toBe(inv.grandTotal);
    expect(a.withheldVat + b.withheldVat).toBe(inv.withheldVat);
    await approve(a.id);
    expect((await approve(b.id)).status).toBe('APPROVED');
    expect((await api().get(`/finance/invoices/${inv.id}`).expect(200)).body).toMatchObject({ open: 0, returnState: 'FULL' });
  });

  it('KDV raporu ve dönem özeti: satışta alıcıda kalan KDV borçtan düşer, alışta yatırılacak tevkifat ayrı görünür', async () => {
    const back = new Date(`${day().slice(0, 7)}-15T12:00:00Z`);
    back.setUTCMonth(back.getUTCMonth() - 1);
    const month = back.toISOString().slice(0, 7);
    await approve((await create({ documentDate: `${month}-10` })).id);
    await approve((await create({ ...cleaning, partyId: supplier, documentDate: `${month}-10` })).id);
    const { preview } = (await api().get('/finance/vat-locks').query({ businessId: A.businessId, period: month }).expect(200)).body;
    expect(preview.totals).toMatchObject({ output: 50_000, input: 200_000, withheldSales: 50_000, withheldPurchases: 180_000 });
    const report = (await api().get('/finance/vat-report').query({ businessId: A.businessId, side: 'CUSTOMER', from: `${month}-01`, to: `${month}-28` }).expect(200)).body;
    expect(report.totals).toMatchObject({ base: 1_000_000, vat: 100_000, withheld: 50_000 });
    expect(report.rows[0]).toMatchObject({ vat: 100_000, withheld: 50_000 });
  });

  it('muhasebe fişi dengeli: satışta yalnız beyan edilen KDV, alışta sorumlu sıfatıyla KDV ayrı hesapta', async () => {
    const date = day(3);
    const sale = await create({ documentDate: date });
    const buy = await create({ ...cleaning, partyId: supplier, documentDate: date });
    await approve(sale.id);
    await approve(buy.id);
    const entries = (await api().get('/accounting/journal').query({ businessId: A.businessId, from: date, to: date }).expect(200)).body.entries;
    const rows = (id: string) => entries.find((e: any) => e.documentId === id).lines.map((l: any) => [l.account.code.slice(0, 3), l.debit, l.credit]).sort();
    expect(rows(sale.id)).toEqual([['120', 1_050_000, 0], ['391', 0, 50_000], ['600', 0, 1_000_000]]);
    expect(rows(buy.id)).toEqual([['191', 200_000, 0], ['320', 0, 1_020_000], ['360', 0, 180_000], ['770', 1_000_000, 0]]);
  });

  it('gelen tevkifatlı e-Fatura: kod ve oran okunur, taslak ödenecek tutarla açılır', async () => {
    const sender = vkn();
    const uuid = randomUUID();
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:ProfileID>TICARIFATURA</cbc:ProfileID><cbc:ID>TEM2026000000001</cbc:ID><cbc:UUID>${uuid}</cbc:UUID><cbc:IssueDate>${day()}</cbc:IssueDate>
  <cbc:InvoiceTypeCode>TEVKIFAT</cbc:InvoiceTypeCode><cbc:DocumentCurrencyCode>TRY</cbc:DocumentCurrencyCode>
  <cac:AccountingSupplierParty><cac:Party><cac:PartyIdentification><cbc:ID schemeID="VKN">${sender}</cbc:ID></cac:PartyIdentification><cac:PartyName><cbc:Name>Tertemiz A.Ş.</cbc:Name></cac:PartyName></cac:Party></cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty><cac:Party><cac:PartyName><cbc:Name>Alıcı</cbc:Name></cac:PartyName></cac:Party></cac:AccountingCustomerParty>
  <cac:TaxTotal><cbc:TaxAmount currencyID="TRY">2000.00</cbc:TaxAmount></cac:TaxTotal>
  <cac:WithholdingTaxTotal><cbc:TaxAmount currencyID="TRY">1800.00</cbc:TaxAmount><cac:TaxSubtotal><cbc:TaxableAmount currencyID="TRY">2000.00</cbc:TaxableAmount><cbc:TaxAmount currencyID="TRY">1800.00</cbc:TaxAmount><cbc:Percent>90</cbc:Percent><cac:TaxCategory><cac:TaxScheme><cbc:Name>TEMİZLİK HİZMETİ</cbc:Name><cbc:TaxTypeCode>612</cbc:TaxTypeCode></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal></cac:WithholdingTaxTotal>
  <cac:LegalMonetaryTotal><cbc:LineExtensionAmount currencyID="TRY">10500.00</cbc:LineExtensionAmount><cbc:TaxInclusiveAmount currencyID="TRY">12500.00</cbc:TaxInclusiveAmount><cbc:PayableAmount currencyID="TRY">10700.00</cbc:PayableAmount></cac:LegalMonetaryTotal>
  <cac:InvoiceLine><cbc:ID>1</cbc:ID><cbc:InvoicedQuantity unitCode="C62">1</cbc:InvoicedQuantity><cbc:LineExtensionAmount currencyID="TRY">10000.00</cbc:LineExtensionAmount><cac:TaxTotal><cbc:TaxAmount currencyID="TRY">2000.00</cbc:TaxAmount><cac:TaxSubtotal><cbc:TaxAmount currencyID="TRY">2000.00</cbc:TaxAmount><cbc:Percent>20</cbc:Percent></cac:TaxSubtotal></cac:TaxTotal><cac:Item><cbc:Name>Aylık temizlik</cbc:Name></cac:Item><cac:Price><cbc:PriceAmount currencyID="TRY">10000.00</cbc:PriceAmount></cac:Price></cac:InvoiceLine>
  <cac:InvoiceLine><cbc:ID>2</cbc:ID><cbc:InvoicedQuantity unitCode="C62">1</cbc:InvoicedQuantity><cbc:LineExtensionAmount currencyID="TRY">500.00</cbc:LineExtensionAmount><cac:TaxTotal><cbc:TaxAmount currencyID="TRY">0.00</cbc:TaxAmount><cac:TaxSubtotal><cbc:TaxAmount currencyID="TRY">0.00</cbc:TaxAmount><cbc:Percent>0</cbc:Percent><cac:TaxCategory><cbc:TaxExemptionReasonCode>350</cbc:TaxExemptionReasonCode></cac:TaxCategory></cac:TaxSubtotal></cac:TaxTotal><cac:Item><cbc:Name>İstisnalı hizmet</cbc:Name></cac:Item><cac:Price><cbc:PriceAmount currencyID="TRY">500.00</cbc:PriceAmount></cac:Price></cac:InvoiceLine>
</Invoice>`;
    const up = (await api().post('/finance/e-belge/upload').query({ businessId: A.businessId }).attach('file', Buffer.from(xml), 'fatura.xml').expect(201)).body;
    expect(up.draft).toMatchObject({ rounding: 0, expectedTotal: 1_070_000, warnings: [] });
    expect(up.draft.lines).toMatchObject([{ withholdingCode: '612', withholdingRate: 9 }, { exemptionCode: '350' }]);
    const done = (await api().post(`/finance/e-belge/incoming/${up.incoming.id}/convert`).send({ branchId: A.branchId, createParty: true }).expect(201)).body;
    expect(done.difference).toBe(0);
    const inv = (await api().get(`/finance/invoices/${done.invoiceId}`).expect(200)).body;
    expect(inv).toMatchObject({ vatTotal: 200_000, withheldVat: 180_000, grandTotal: 1_070_000 });
    expect(inv.lines).toMatchObject([{ withholdingCode: '612', withholdingRate: 9, withheld: 180_000 }, { exemptionCode: '350', withheld: 0 }]);
  });
});
