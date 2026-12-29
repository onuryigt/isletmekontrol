/** İşletme para biriminden farklı belge uyarısız aktarılmaz; kurla aktarılınca tutarlar çevrilir. */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import { createTestApp, signup, SignedUp } from './helpers';
import { posKit } from './pos-helpers';

jest.setTimeout(180_000);

const day = () => new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
const xml = (o: { no: string; currency: string; rate?: string; price: number }) => {
  const net = o.price * 2;
  const tax = net * 0.2;
  const m = (tag: string, n: number) => `<cbc:${tag} currencyID="${o.currency}">${n.toFixed(2)}</cbc:${tag}>`;
  return Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:ProfileID>TEMELFATURA</cbc:ProfileID><cbc:ID>${o.no}</cbc:ID><cbc:UUID>${randomUUID()}</cbc:UUID><cbc:IssueDate>${day()}</cbc:IssueDate>
  <cbc:InvoiceTypeCode>SATIS</cbc:InvoiceTypeCode><cbc:DocumentCurrencyCode>${o.currency}</cbc:DocumentCurrencyCode>
  <cac:AccountingSupplierParty><cac:Party><cac:PartyIdentification><cbc:ID schemeID="VKN">1234567890</cbc:ID></cac:PartyIdentification><cac:PartyName><cbc:Name>Dış Satıcı</cbc:Name></cac:PartyName></cac:Party></cac:AccountingSupplierParty>
  ${o.rate ? `<cac:PricingExchangeRate><cbc:SourceCurrencyCode>${o.currency}</cbc:SourceCurrencyCode><cbc:TargetCurrencyCode>TRY</cbc:TargetCurrencyCode><cbc:CalculationRate>${o.rate}</cbc:CalculationRate></cac:PricingExchangeRate>` : ''}
  <cac:TaxTotal>${m('TaxAmount', tax)}</cac:TaxTotal>
  <cac:LegalMonetaryTotal>${m('LineExtensionAmount', net)}${m('TaxInclusiveAmount', net + tax)}${m('PayableAmount', net + tax)}</cac:LegalMonetaryTotal>
  <cac:InvoiceLine><cbc:ID>1</cbc:ID><cbc:InvoicedQuantity unitCode="C62">2</cbc:InvoicedQuantity>${m('LineExtensionAmount', net)}
    <cac:TaxTotal>${m('TaxAmount', tax)}<cac:TaxSubtotal>${m('TaxAmount', tax)}<cbc:Percent>20</cbc:Percent></cac:TaxSubtotal></cac:TaxTotal>
    <cac:Item><cbc:Name>Kahve makinesi filtresi</cbc:Name></cac:Item><cac:Price>${m('PriceAmount', o.price)}</cac:Price></cac:InvoiceLine>
</Invoice>`);
};

describe('döviz cinsinden belge', () => {
  let app: INestApplication;
  let A: SignedUp;
  let supplier: string;
  const { api } = posKit(() => app, () => A);
  const read = async (file: Buffer) => {
    const id = (await api(A).post('/finance/invoice-reader/batches').query({ businessId: A.businessId }).attach('files', file, 'f.xml').expect(201)).body.id;
    for (let i = 0; i < 50; i++) {
      const b = (await api(A).get(`/finance/invoice-reader/batches/${id}`).expect(200)).body;
      if (!b.busy) return b;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error('Parti okunmadı.');
  };
  const total = async (id: string) => (await api(A).get(`/finance/invoices/${id}`).expect(200)).body.grandTotal;

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Döviz Belge');
    await api(A).put('/modules/FINANCE').send({ enabled: true }).expect(200);
    supplier = (await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'Dış Satıcı', isSupplier: true }).expect(201)).body.id;
  });
  afterAll(async () => {
    await app?.close();
  });

  it('toplu okuma: karar verilmeden aktarılmaz; kurla çevrilir; toplu onay atlar', async () => {
    const b = await read(xml({ no: 'USD2027000000001', currency: 'USD', rate: '40.5', price: 10 }));
    const item = b.items[0];
    expect(item).toMatchObject({ status: 'READ', currency: 'USD', currencyMismatch: true, suggestedRate: 40.5, uncertainFields: [], draftTotal: 2_400 });
    const url = `/finance/invoice-reader/batches/items/${item.id}/confirm`;
    const all = (await api(A).post(`/finance/invoice-reader/batches/${b.id}/confirm-all`).send({ branchId: A.branchId, createParties: true }).expect(200)).body;
    expect(all.confirmed).toEqual([]);
    expect(all.skipped[0].reason).toContain('USD');
    const refused = await api(A).post(url).send({ branchId: A.branchId, partyId: supplier }).expect(409);
    expect(refused.body).toMatchObject({ code: 'CURRENCY_MISMATCH', documentCurrency: 'USD', businessCurrency: 'TRY', suggestedRate: 40.5 });
    const ok = (await api(A).post(url).send({ branchId: A.branchId, partyId: supplier, exchangeRate: 40.5 }).expect(200)).body;
    expect(await total(ok.invoiceId)).toBe(97_200);
  });

  it('TL belge bugünkü gibi aktarılır; fark kabul edilirse tutar çevrilmez', async () => {
    const tl = (await read(xml({ no: 'TRY2027000000001', currency: 'TRY', price: 10 }))).items[0];
    expect(tl).toMatchObject({ currency: 'TRY', currencyMismatch: false });
    await api(A).post(`/finance/invoice-reader/batches/items/${tl.id}/confirm`).send({ branchId: A.branchId, partyId: supplier }).expect(200);
    const eur = (await read(xml({ no: 'EUR2027000000001', currency: 'EUR', price: 10 }))).items[0];
    const ok = (await api(A).post(`/finance/invoice-reader/batches/items/${eur.id}/confirm`).send({ branchId: A.branchId, partyId: supplier, acknowledgeCurrency: true }).expect(200)).body;
    expect(await total(ok.invoiceId)).toBe(2_400);
  });

  it('gelen e-Fatura: kur istenir, reddedilen istek belgeyi yeni bırakır', async () => {
    await api(A).post('/finance/e-belge/upload').query({ businessId: A.businessId }).attach('file', xml({ no: 'GLN2027000000001', currency: 'USD', rate: '40', price: 10 }), 'g.xml').expect(201);
    const row = (await api(A).get('/finance/e-belge/incoming').query({ businessId: A.businessId }).expect(200)).body.items.find((i: any) => i.documentNo === 'GLN2027000000001');
    const url = `/finance/e-belge/incoming/${row.id}/convert`;
    await api(A).post(url).send({ branchId: A.branchId, partyId: supplier }).expect(409).expect((r) => expect(r.body).toMatchObject({ code: 'CURRENCY_MISMATCH', suggestedRate: 40 }));
    const res = await api(A).post(url).send({ branchId: A.branchId, partyId: supplier, exchangeRate: 40 });
    expect(res.status).toBeLessThan(300);
    expect(res.body.difference).toBe(0);
    expect(await total(res.body.invoiceId)).toBe(96_000);
  });

  it('tek belge: işletmenin para birimi gelir; sunucu kurla çevirir, kaydetmez', async () => {
    const scope = (await api(A).get('/finance/ledger/scope').expect(200)).body;
    expect(scope.businesses).toEqual([expect.objectContaining({ id: A.businessId, currency: 'TRY' })]);
    const one = (await api(A).post('/finance/invoice-reader/read').query({ businessId: A.businessId }).attach('file', xml({ no: 'TEK2027000000001', currency: 'USD', rate: '40.5', price: 10.05 }), 't.xml').expect(201)).body;
    expect(one).toMatchObject({ businessCurrency: 'TRY', currencyMismatch: true, suggestedRate: 40.5, draft: { currency: 'USD' } });

    const { lines, discount, expectedTotal, currency } = one.draft;
    const body = { businessId: A.businessId, currency, discount, expectedTotal, lines: lines.map((l: any) => ({ unitPrice: l.unitPrice, discount: l.discount })) };
    const convert = (extra: object, who: { token: string } = A) => api(who).post('/finance/invoice-reader/convert').send({ ...body, ...extra });
    expect((await convert({}).expect(409)).body).toMatchObject({ code: 'CURRENCY_MISMATCH', documentCurrency: 'USD', businessCurrency: 'TRY' });
    const out = (await convert({ exchangeRate: 40.5 }).expect(200)).body;
    expect(out).toEqual({ businessCurrency: 'TRY', exchangeRate: 40.5, lines: [{ unitPrice: 40_702.5, discount: 0 }], discount: 0, expectedTotal: 97_686 });
    expect((await convert({ acknowledgeCurrency: true }).expect(200)).body).toMatchObject({ exchangeRate: 1, expectedTotal: 2_412, lines: [{ unitPrice: 1_005 }] });
    // Aynı para biriminde yazılan kur yok sayılır.
    expect((await convert({ currency: 'TRY', exchangeRate: 40.5 }).expect(200)).body).toMatchObject({ exchangeRate: 1, expectedTotal: 2_412 });
    await convert({ exchangeRate: 0 }).expect(400);
    await convert({ exchangeRate: 40.5, currency: 'dolar' }).expect(400);
    const B = await signup(app, 'Başka Hesap');
    await api(B, B).put('/modules/FINANCE').send({ enabled: true }).expect(200);
    await api(B, B).post('/finance/invoice-reader/convert').send({ ...body, exchangeRate: 40.5 }).expect(404);
  });
});
