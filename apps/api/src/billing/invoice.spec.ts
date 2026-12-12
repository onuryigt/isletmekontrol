import { buildInvoiceDraft, InvoiceDataError, istanbulDateTime, splitPersonName } from './invoice-draft';
import { PaidInvoice } from './invoice-issuer';
import { FakeInvoiceProvider, InvoiceProviderError, invoiceProviderFromEnv, ManualInvoiceProvider, sellerFromEnv } from './invoice-provider';

const seller = sellerFromEnv({});

function paid(over: Partial<PaidInvoice> = {}): PaidInvoice {
  return {
    accountId: 'a',
    paymentId: 'p1',
    kind: 'NEW',
    description: 'Abonelik başlangıç: 2 şube, aylık',
    netKurus: 158_000,
    taxKurus: 31_600,
    totalKurus: 189_600,
    currency: 'TRY',
    periodStart: new Date('2026-12-12T09:00:00Z'),
    periodEnd: new Date('2027-01-12T09:00:00Z'),
    paidAt: new Date('2026-12-12T21:30:00Z'),
    paymentProvider: 'iyzico',
    providerRef: 'x',
    buyer: {
      partyType: 'CORPORATE',
      name: 'Deneme Gıda Ltd. Şti.',
      taxId: '1234567890',
      taxOffice: 'Kadıköy',
      address: 'Örnek Mah. No: 1',
      district: null,
      city: 'İstanbul',
      postalCode: null,
      email: 'fatura@ornek.test',
    },
    ...over,
  };
}

const opts = (eInvoice = false) => ({
  ettn: '11111111-2222-4333-8444-555555555555',
  seller,
  taxpayer: eInvoice ? { eInvoice: true, alias: 'urn:mail:defaultpk@x' } : { eInvoice: false, alias: null },
  vatPercent: 20,
  now: new Date('2026-12-12T21:30:05Z'),
});

describe('fatura taslağı', () => {
  it('e-Fatura kullanıcısı olmayan alıcıya internet satışı bilgileriyle e-Arşiv hazırlar', () => {
    const d = buildInvoiceDraft(paid(), opts());
    expect(d.documentType).toBe('E_ARSIV');
    expect(d.profileId).toBe('EARSIVFATURA');
    // Türkiye saatiyle (UTC+3) ertesi gün.
    expect([d.issueDate, d.issueTime]).toEqual(['2026-12-13', '00:30:05']);
    expect(d.internetSale).toEqual({ website: seller.website, paymentMethod: 'KREDIKARTI/BANKAKARTI', paymentAgent: 'iyzico Ödeme Hizmetleri A.Ş.', paymentDate: '2026-12-13' });
    expect(d.buyer).toMatchObject({ taxId: '1234567890', district: 'Merkez', firstName: null });
    expect(d.lines).toEqual([expect.objectContaining({ quantity: 1, unitPriceKurus: 158_000, vatPercent: 20, vatKurus: 31_600 })]);
    expect(d.totals).toEqual({ netKurus: 158_000, vatKurus: 31_600, payableKurus: 189_600 });
    expect(d.notes[0]).toBe('Hizmet dönemi: 2026-12-12 – 2027-01-12');
  });

  it('e-Fatura kullanıcısına e-Fatura hazırlar, internet satışı bilgisi eklemez', () => {
    const d = buildInvoiceDraft(paid(), opts(true));
    expect(d.documentType).toBe('E_FATURA');
    expect(d.profileId).toBe('TEMELFATURA');
    expect(d.buyerAlias).toBe('urn:mail:defaultpk@x');
    expect(d.internetSale).toBeNull();
  });

  it('bireysel alıcıda adı ve soyadı ayırır', () => {
    const d = buildInvoiceDraft(
      paid({ buyer: { ...paid().buyer!, partyType: 'INDIVIDUAL', name: 'Ayşe Nur Yılmaz', taxId: '10000000146', taxOffice: null } }),
      opts(),
    );
    expect(d.buyer).toMatchObject({ firstName: 'Ayşe Nur', familyName: 'Yılmaz' });
    expect(splitPersonName('Cem')).toEqual(['Cem', 'Cem']);
  });

  it('eksik ya da tutarsız veride kesmez', () => {
    expect(() => buildInvoiceDraft(paid({ buyer: null }), opts())).toThrow(InvoiceDataError);
    expect(() => buildInvoiceDraft(paid({ taxKurus: 31_000, totalKurus: 189_000 }), opts())).toThrow(/KDV/);
    expect(() => buildInvoiceDraft(paid({ totalKurus: 1 }), opts())).toThrow(/tutarsız/);
    expect(() => buildInvoiceDraft(paid({ currency: 'USD' }), opts())).toThrow(/para birimi/);
    expect(() => buildInvoiceDraft(paid({ buyer: { ...paid().buyer!, taxOffice: null } }), opts())).toThrow(/vergi dairesi/);
    expect(() => buildInvoiceDraft(paid({ buyer: { ...paid().buyer!, taxId: '123' } }), opts())).toThrow(/10 haneli/);
  });

  it('Türkiye saatini doğru verir', () => {
    expect(istanbulDateTime(new Date('2026-06-30T22:15:00Z'))).toEqual(['2026-07-01', '01:15:00']);
  });
});

describe('fatura sağlayıcısı', () => {
  it('sahte sağlayıcı aynı ETTN ile ikinci kez fatura kesmez ve numara verir', async () => {
    const f = new FakeInvoiceProvider();
    const d = buildInvoiceDraft(paid(), opts());
    const a = await f.issue(d);
    const b = await f.issue(d);
    expect(a.number).toMatch(/^TST2026\d{9}$/);
    expect(b).toBe(a);
    expect(f.issued).toHaveLength(1);
    const e = await f.issue(buildInvoiceDraft(paid(), { ...opts(true), ettn: '21111111-2222-4333-8444-555555555555' }));
    expect(e.number).toBe('TSF2026000000001');
    f.nextErrors.push(new InvoiceProviderError('bakım', true));
    await expect(f.issue(d)).rejects.toThrow('bakım');
  });

  it('ortamdan sürücü seçer', () => {
    expect(invoiceProviderFromEnv({})).toBeInstanceOf(ManualInvoiceProvider);
    expect(invoiceProviderFromEnv({ INVOICE_DRIVER: 'fake' })).toBeInstanceOf(FakeInvoiceProvider);
    expect(() => invoiceProviderFromEnv({ INVOICE_DRIVER: 'fake', NODE_ENV: 'production' })).toThrow(/üretimde/);
    expect(() => invoiceProviderFromEnv({ INVOICE_DRIVER: 'parasut' })).toThrow(/Bilinmeyen/);
  });

  it('gerçek sağlayıcıda satıcı bilgisi zorunlu, eksikse açılmaz', () => {
    expect(() => sellerFromEnv({}, { required: true })).toThrow(/INVOICE_SELLER_NAME/);
    const env = {
      INVOICE_SELLER_NAME: 'Örnek Yazılım Ltd. Şti.',
      INVOICE_SELLER_TAX_ID: '9876543210',
      INVOICE_SELLER_TAX_OFFICE: 'Manisa',
      INVOICE_SELLER_ADDRESS: 'Örnek Cad. No: 2',
      INVOICE_SELLER_DISTRICT: 'Yunusemre',
      INVOICE_SELLER_CITY: 'Manisa',
      INVOICE_SELLER_EMAIL: 'fatura@ornek.test',
      INVOICE_SELLER_WEBSITE: 'https://ornek.test',
    };
    expect(sellerFromEnv(env, { required: true })).toMatchObject({ taxId: '9876543210', website: 'https://ornek.test', postalCode: null });
    expect(() => sellerFromEnv({ ...env, INVOICE_SELLER_TAX_ID: '12' }, { required: true })).toThrow(/haneli/);
    expect(() => sellerFromEnv({ ...env, INVOICE_SELLER_WEBSITE: 'ornek.test' }, { required: true })).toThrow(/http/);
  });
});
