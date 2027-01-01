import { EInvoiceProviderError, einvoiceProvidersFromEnv, FakeEInvoiceProvider } from './einvoice-provider';
import { isCommercial, remainingMs, RESPONSE_WINDOW_DAYS, respondBlock, responseDeadline, ResponseState, revertBlock } from './einvoice-response';
import { DisabledInvoiceReader, FakeInvoiceReader, invoiceReaderFromEnv } from './invoice-reader';
import { einvoiceSecretHint, openEInvoiceSecret, sealEInvoiceSecret } from './secret';
import { amountToKurus, draftFromEInvoice, paymentMeansLabel, parseUblInvoice, parseXml, UblError, VAT_ROUNDED } from './ubl';

const env = { JWT_SECRET: 'birim-testi-anahtari-birim-testi-anahtari' } as NodeJS.ProcessEnv;

const SAMPLE = `<?xml version="1.0" encoding="UTF-8"?>
<!-- yorum -->
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:cac" xmlns:cbc="urn:cbc">
  <cbc:ID>ABC2027000000123</cbc:ID>
  <cbc:UUID>F47AC10B-58CC-4372-A567-0E02B2C3D479</cbc:UUID>
  <cbc:IssueDate>2027-01-15</cbc:IssueDate>
  <cbc:InvoiceTypeCode>IADE</cbc:InvoiceTypeCode>
  <cbc:Note><![CDATA[Teslim: <arka kapı>]]></cbc:Note>
  <cbc:DocumentCurrencyCode>TRY</cbc:DocumentCurrencyCode>
  <cac:AccountingSupplierParty><cac:Party>
    <cac:PartyIdentification><cbc:ID schemeID="MERSISNO">0123</cbc:ID></cac:PartyIdentification>
    <cac:PartyIdentification><cbc:ID schemeID="TCKN">12345678901</cbc:ID></cac:PartyIdentification>
    <cac:Person><cbc:FirstName>Deniz</cbc:FirstName><cbc:FamilyName>Kaya</cbc:FamilyName></cac:Person>
    <cac:Contact><cbc:ElectronicMail>satis@ornek.test</cbc:ElectronicMail></cac:Contact>
  </cac:Party></cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty><cac:Party><cac:PartyIdentification><cbc:ID schemeID="VKN">1234567890</cbc:ID></cac:PartyIdentification></cac:Party></cac:AccountingCustomerParty>
  <cac:PaymentMeans><cbc:PaymentMeansCode>48</cbc:PaymentMeansCode><cbc:PaymentDueDate>2027-02-15</cbc:PaymentDueDate></cac:PaymentMeans>
  <cac:AllowanceCharge><cbc:ChargeIndicator>false</cbc:ChargeIndicator><cbc:Amount>5.00</cbc:Amount></cac:AllowanceCharge>
  <cac:TaxTotal><cbc:TaxAmount>18.00</cbc:TaxAmount></cac:TaxTotal>
  <cac:LegalMonetaryTotal><cbc:LineExtensionAmount>95.00</cbc:LineExtensionAmount><cbc:PayableAmount>113.00</cbc:PayableAmount></cac:LegalMonetaryTotal>
  <cac:InvoiceLine>
    <cbc:InvoicedQuantity unitCode="KGM">2,5</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount>90.00</cbc:LineExtensionAmount>
    <cac:AllowanceCharge><cbc:ChargeIndicator>false</cbc:ChargeIndicator><cbc:Amount>10.00</cbc:Amount></cac:AllowanceCharge>
    <cac:TaxTotal><cac:TaxSubtotal><cbc:Percent>20</cbc:Percent></cac:TaxSubtotal></cac:TaxTotal>
    <cac:Item><cbc:Name>Kaşar &amp; Peynir</cbc:Name><cac:StandardItemIdentification><cbc:ID>869123</cbc:ID></cac:StandardItemIdentification></cac:Item>
    <cac:Price><cbc:PriceAmount>40.005</cbc:PriceAmount></cac:Price>
  </cac:InvoiceLine>
  <cac:InvoiceLine>
    <cbc:InvoicedQuantity unitCode="XYZ">1</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount>5.00</cbc:LineExtensionAmount>
    <cac:Item><cbc:Description>Poşet</cbc:Description></cac:Item>
  </cac:InvoiceLine>
</Invoice>`;

describe('UBL-TR okuyucu', () => {
  it('ad alanlarını atar, varlıkları ve CDATA bölümünü çözer', () => {
    const doc = parseXml('<a:Kok xmlns:a="x"><a:B c="1 &lt; 2">&#x41;&#66;</a:B></a:Kok>');
    expect(doc.name).toBe('Kok');
    expect(doc.children[0]).toMatchObject({ name: 'B', attrs: { c: '1 < 2' }, text: 'AB' });
  });

  it('DOCTYPE ve varlık tanımını reddeder', () => {
    expect(() => parseXml('<!DOCTYPE x [<!ENTITY a "b">]><x>&a;</x>')).toThrow(UblError);
    expect(() => parseXml('<a><b></a>')).toThrow(UblError);
  });

  it('tutarı kuruşa çevirir', () => {
    expect(amountToKurus('12.34')).toBe(1_234);
    expect(amountToKurus('1234,5')).toBe(123_450);
    expect(amountToKurus('1.234,5')).toBeNull(); // binlik ayırıcı UBL'de yok
    expect(amountToKurus('40.005', 2)).toBe(4_000.5);
    expect(amountToKurus('')).toBeNull();
    expect(amountToKurus('abc')).toBeNull();
  });

  it('faturayı okur: ETTN, TCKN, kişi adı, iade, vade, satırlar ve belge iskontosu', () => {
    const p = parseUblInvoice(SAMPLE);
    expect(p).toMatchObject({
      uuid: 'f47ac10b-58cc-4372-a567-0e02b2c3d479',
      documentNo: 'ABC2027000000123',
      issueDate: '2027-01-15',
      dueDate: '2027-02-15',
      isReturn: true,
      senderTaxId: '12345678901',
      senderName: 'Deniz Kaya',
      senderEmail: 'satis@ornek.test',
      receiverTaxId: '1234567890',
      lineTotal: 9_500,
      taxTotal: 1_800,
      payableAmount: 11_300,
      allowanceTotal: 500,
      paymentMeans: 'Kredi kartı (48)',
      note: 'Teslim: <arka kapı>',
    });
    expect(p.lines[0]).toMatchObject({ name: 'Kaşar & Peynir', barcode: '869123', quantity: 2.5, unit: 'Kg', unitPrice: 4_000.5, vatRate: 20, discount: 1_000, lineTotal: 9_000 });
    // Fiyatı olmayan satırda birim fiyat satır tutarından bulunur; bilinmeyen birim kodu olduğu gibi kalır.
    expect(p.lines[1]).toMatchObject({ name: 'Poşet', unit: 'XYZ', unitPrice: 500, vatRate: 0 });
  });

  it('eksik belgeyi anlaşılır hatayla reddeder', () => {
    expect(() => parseUblInvoice('<CreditNote/>')).toThrow('Invoice');
    expect(() => parseUblInvoice('<Invoice><ID>1</ID><IssueDate>2027-01-01</IssueDate></Invoice>')).toThrow('ETTN');
    expect(() => parseUblInvoice('<Invoice><ID>1</ID><UUID>u</UUID><IssueDate>2027-01-01</IssueDate></Invoice>')).toThrow('VKN');
  });

  it('ödeme şekli kodunun adı', () => {
    expect(paymentMeansLabel('10')).toBe('Nakit (10)');
    expect(paymentMeansLabel('ZZZ')).toBe('Diğer (ZZZ)');
    expect(paymentMeansLabel('77')).toBe('77');
    expect(paymentMeansLabel(null)).toBeNull();
  });

  it('taslak: küçük farkı yuvarlama, büyüğü uyarı olarak verir', () => {
    const p = parseUblInvoice(SAMPLE);
    const small = draftFromEInvoice(p, () => 11_250);
    expect(small).toMatchObject({ rounding: 50, discount: 500, isReturn: true, supplierTaxId: '12345678901', expectedTotal: 11_300 });
    expect(small.warnings).toHaveLength(0);
    const french = draftFromEInvoice(parseUblInvoice(SAMPLE.replace('<cbc:Percent>20<', '<cbc:Percent>5.5<')), () => 11_250);
    expect(french).toMatchObject({ uncertainFields: ['lines.0.vatRate'], warnings: [VAT_ROUNDED] });
    expect(french.lines[0].vatRate).toBe(6);
    const big = draftFromEInvoice(p, () => 9_000);
    expect(big.rounding).toBe(0);
    expect(big.warnings[0]).toContain('farklı');
  });
});

describe('entegratör giriş bilgisi', () => {
  it('şifreler, satıra bağlı açar, ipucu son iki karakter', () => {
    const sealed = sealEInvoiceSecret('satir-1', 'gizli-parola', env);
    expect(sealed.startsWith('e1.')).toBe(true);
    expect(sealed).not.toContain('gizli');
    expect(openEInvoiceSecret('satir-1', sealed, env)).toBe('gizli-parola');
    expect(() => openEInvoiceSecret('satir-2', sealed, env)).toThrow();
    expect(einvoiceSecretHint('gizli-parola')).toBe('••••la');
    expect(einvoiceSecretHint('kisa')).toBe('••••');
  });

  it('kısa anahtarı kabul etmez', () => {
    expect(() => sealEInvoiceSecret('s', 'x', { EINVOICE_SECRET_KEY: 'kisa', JWT_SECRET: env.JWT_SECRET } as NodeJS.ProcessEnv)).toThrow('32');
  });
});

describe('sürücüler', () => {
  it('ortam değişkeniyle seçilir; varsayılan kapalı', async () => {
    expect(einvoiceProvidersFromEnv({} as NodeJS.ProcessEnv)).toHaveLength(0);
    expect(einvoiceProvidersFromEnv({ EINVOICE_DRIVER: 'none, fake' } as NodeJS.ProcessEnv).map((p) => p.key)).toEqual(['FAKE']);
    expect(() => einvoiceProvidersFromEnv({ EINVOICE_DRIVER: 'gercek' } as NodeJS.ProcessEnv)).toThrow();
    expect(invoiceReaderFromEnv({} as NodeJS.ProcessEnv)).toBeInstanceOf(DisabledInvoiceReader);
    expect(invoiceReaderFromEnv({ INVOICE_READER_DRIVER: 'fake' } as NodeJS.ProcessEnv)).toBeInstanceOf(FakeInvoiceReader);
    await expect(new DisabledInvoiceReader().read()).rejects.toThrow();
  });

  it('deneme entegratörü parolayı denetler', async () => {
    const f = new FakeEInvoiceProvider();
    expect(await f.testConnection({ username: 'a', secret: 'yanlis', taxId: null })).toMatchObject({ ok: false });
    expect(await f.testConnection({ username: 'a', secret: 'dogru-parola', taxId: null })).toMatchObject({ ok: true });
    await expect(f.listIncoming({ username: 'a', secret: 'yanlis', taxId: null }, null, 10)).rejects.toBeInstanceOf(EInvoiceProviderError);
  });

  it('deneme entegratörü kabul / ret yanıtını kuyruğa alır; GİB\'e ulaşanı geri çekmez', async () => {
    const f = new FakeEInvoiceProvider();
    const ok = { username: 'a', secret: 'dogru-parola', taxId: null };
    const uuid = 'F47AC10B-58CC-4372-A567-0E02B2C3D479';
    f.inbox.push({ uuid, xml: '<Invoice/>' });
    await expect(f.respondIncoming({ ...ok, secret: 'yanlis' }, uuid, 'ACCEPT', null)).rejects.toThrow('kabul etmedi');
    await expect(f.respondIncoming(ok, 'bilinmeyen-ettn', 'ACCEPT', null)).rejects.toThrow('ETTN');
    await expect(f.respondIncoming(ok, uuid, 'REJECT', '  ')).rejects.toThrow('gerekçe');
    const r = await f.respondIncoming(ok, uuid, 'REJECT', 'Fiyat yanlış');
    expect(r.reference).toMatch(/^FAKE-YANIT-/);
    expect(f.responses.get(uuid.toLowerCase())).toMatchObject({ decision: 'REJECT', note: 'Fiyat yanlış', state: 'QUEUED' });
    await expect(f.respondIncoming(ok, uuid, 'ACCEPT', null)).rejects.toThrow('zaten');
    await f.withdrawResponse(ok, uuid);
    expect(f.responses.size).toBe(0);
    await expect(f.withdrawResponse(ok, uuid)).rejects.toThrow('bekleyen');
    await f.respondIncoming(ok, uuid, 'ACCEPT', null);
    f.deliver(uuid);
    await expect(f.withdrawResponse(ok, uuid)).rejects.toThrow('geri alınamaz');
  });
});

describe('kabul / ret kuralları', () => {
  const received = new Date('2027-01-10T09:00:00Z');
  const base: ResponseState = { profile: 'TICARIFATURA', receivedAt: received, status: 'NEW', invoiceStatus: null, responseStatus: 'NONE', responseSent: false };
  const at = (days: number) => new Date(received.getTime() + days * 86_400_000);

  it('yalnız ticari faturada; temel faturada ve profilsizde açık neden verir', () => {
    expect(isCommercial('ticarifatura')).toBe(true);
    expect(isCommercial('TEMELFATURA')).toBe(false);
    expect(respondBlock(base, at(1), 'ACCEPT')).toBeNull();
    expect(respondBlock({ ...base, profile: 'TEMELFATURA' }, at(1), 'ACCEPT')).toContain('Temel faturada');
    expect(respondBlock({ ...base, profile: null }, at(1), 'REJECT')).toContain('senaryosu');
    expect(respondBlock({ ...base, profile: 'IHRACAT' }, at(1), 'REJECT')).toContain('IHRACAT');
    expect(responseDeadline('TEMELFATURA', received)).toBeNull();
  });

  it('süre alıştan itibaren 8 gün; geçince kabul edilmiş sayılır', () => {
    expect(responseDeadline('TICARIFATURA', received)?.toISOString()).toBe('2027-01-18T09:00:00.000Z');
    expect(respondBlock(base, at(7.99), 'REJECT')).toBeNull();
    const late = respondBlock(base, at(8.01), 'REJECT');
    expect(late).toContain('doldu');
    expect(late).toContain('kabul edilmiş sayılır');
    expect(remainingMs('TICARIFATURA', received, 'NONE', at(6))).toBe(2 * 86_400_000);
    expect(remainingMs('TICARIFATURA', received, 'ACCEPTED', at(6))).toBeNull();
    expect(RESPONSE_WINDOW_DAYS).toBe(8);
  });

  it('verilen yanıt değiştirilmez; iletilmemişse aynı kararla yeniden denenir', () => {
    expect(respondBlock({ ...base, responseStatus: 'ACCEPTED', responseSent: true }, at(1), 'ACCEPT')).toContain('iletildi');
    expect(respondBlock({ ...base, responseStatus: 'ACCEPTED' }, at(1), 'REJECT')).toContain('geri alın');
    expect(respondBlock({ ...base, responseStatus: 'ACCEPTED' }, at(1), 'ACCEPT')).toBeNull();
    expect(respondBlock({ ...base, responseStatus: 'ACCEPTED' }, at(9), 'ACCEPT')).toContain('doldu');
  });

  it('aktarılan faturayı reddetmek için önce taslak iptal edilir', () => {
    expect(respondBlock({ ...base, status: 'CONVERTED', invoiceStatus: 'DRAFT' }, at(1), 'REJECT')).toContain('iptal edin');
    expect(respondBlock({ ...base, status: 'CONVERTED', invoiceStatus: 'DRAFT' }, at(1), 'ACCEPT')).toBeNull();
    expect(respondBlock({ ...base, status: 'CONVERTED', invoiceStatus: 'CANCELLED' }, at(1), 'REJECT')).toBeNull();
  });

  it('geri alma: yerel yanıt ya da kuyruktaki yanıt geri alınır, GİB\'e iletilen alınmaz', () => {
    expect(revertBlock({ responseStatus: 'NONE', responseSent: false }, false)).toContain('yok');
    expect(revertBlock({ responseStatus: 'REJECTED', responseSent: false }, false)).toBeNull();
    expect(revertBlock({ responseStatus: 'REJECTED', responseSent: true }, true)).toBeNull();
    expect(revertBlock({ responseStatus: 'REJECTED', responseSent: true }, false)).toContain('geri alınamaz');
  });

  it('tevkifat yalnız belge toplamında yazıyorsa tek kümeyle tutan kalemlere yazılır, tutmuyorsa tahmin edilmez', () => {
    const line = (id: number, total: string, vat: number) => `<cac:InvoiceLine><cbc:ID>${id}</cbc:ID><cbc:InvoicedQuantity unitCode="C62">1</cbc:InvoicedQuantity><cbc:LineExtensionAmount>${total}</cbc:LineExtensionAmount><cac:TaxTotal><cac:TaxSubtotal><cbc:Percent>${vat}</cbc:Percent></cac:TaxSubtotal></cac:TaxTotal><cac:Item><cbc:Name>K${id}</cbc:Name></cac:Item><cac:Price><cbc:PriceAmount>${total}</cbc:PriceAmount></cac:Price></cac:InvoiceLine>`;
    const read = (withheld: string, percent = '50', code = '604') => parseUblInvoice(`<Invoice><cbc:ID>T1</cbc:ID><cbc:UUID>0f8fad5b-d9cb-469f-a165-70867728950e</cbc:UUID><cbc:IssueDate>2026-12-01</cbc:IssueDate>
      <cac:AccountingSupplierParty><cac:Party><cac:PartyIdentification><cbc:ID schemeID="VKN">1234567890</cbc:ID></cac:PartyIdentification></cac:Party></cac:AccountingSupplierParty>
      <cac:WithholdingTaxTotal><cbc:TaxAmount>${withheld}</cbc:TaxAmount><cac:TaxSubtotal><cbc:TaxAmount>${withheld}</cbc:TaxAmount><cbc:Percent>${percent}</cbc:Percent><cac:TaxCategory><cac:TaxScheme><cbc:TaxTypeCode>${code}</cbc:TaxTypeCode></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal></cac:WithholdingTaxTotal>
      <cac:LegalMonetaryTotal><cbc:PayableAmount>1.00</cbc:PayableAmount></cac:LegalMonetaryTotal>${line(1, '1000.00', 10)}${line(2, '300.00', 20)}${line(3, '200.00', 10)}</Invoice>`).lines.map((l) => l.withholdingCode ?? null);
    expect(read('90.00')).toEqual(['604', '604', '604']);
    expect(read('60.00')).toEqual(['604', null, '604']);
    expect(read('50.00')).toEqual(['604', null, null]);
    expect(read('77.00')).toEqual([null, null, null]);
    // Kod ile oran çelişiyorsa ya da kod tanınmıyorsa yazılmaz.
    expect(read('180.00', '100')).toEqual([null, null, null]);
    expect(read('90.00', '50', '0015')).toEqual([null, null, null]);
  });
});
