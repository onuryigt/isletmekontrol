/**
 * e-Arşiv / e-Fatura entegratörü için takılabilir arayüz.
 *
 * Türkiye'de internetten satılan hizmetin faturası elektronik kesilir:
 * alıcı GİB'de kayıtlı e-Fatura kullanıcısıysa **e-Fatura**, değilse
 * **e-Arşiv fatura**. Faturayı biz değil, GİB'e bağlı bir özel entegratör
 * keser ve saklar. Uygulama yalnızca bu arayüzü bilir; entegratör seçilince
 * (bkz. docs/e-arsiv-entegrator.md) onu uygulayan bir sınıf yazılıp
 * `invoiceProviderFromEnv` içine bağlanır.
 *
 * `INVOICE_DRIVER`:
 *  - `log` (varsayılan): entegratör yok. Fatura kaydı "elle kesilmeli"
 *    (MANUAL) olarak açılır ve günlüğe yazılır.
 *  - `fake`: test ve geliştirme. GİB biçiminde sahte numara verir, hiçbir
 *    yere gitmez. Üretimde açılamaz.
 */
export const INVOICE_PROVIDER = Symbol('INVOICE_PROVIDER');
export const INVOICE_SELLER = Symbol('INVOICE_SELLER');

/** Faturayı kesen taraf (bizim şirketimiz). */
export interface InvoiceSeller {
  name: string;
  /** VKN (10 hane) ya da şahıs şirketinde T.C. kimlik numarası (11 hane). */
  taxId: string;
  taxOffice: string;
  address: string;
  district: string;
  city: string;
  postalCode: string | null;
  country: string;
  email: string;
  phone: string | null;
  website: string;
  mersisNo: string | null;
  tradeRegistryNo: string | null;
}

export interface InvoiceParty {
  partyType: 'INDIVIDUAL' | 'CORPORATE';
  /** Kurumsalda unvan, bireyselde ad soyad. */
  name: string;
  /** Bireyselde ad ve soyad ayrı (UBL `Person`). */
  firstName: string | null;
  familyName: string | null;
  /** VKN ya da TCKN. */
  taxId: string;
  taxOffice: string | null;
  address: string;
  district: string;
  city: string;
  postalCode: string | null;
  country: string;
  email: string;
}

export interface InvoiceLine {
  name: string;
  quantity: number;
  /** UN/ECE birim kodu: C62 = adet. */
  unitCode: string;
  unitPriceKurus: number;
  vatPercent: number;
  vatKurus: number;
  netKurus: number;
}

/** Entegratöre gönderilecek fatura (sağlayıcıdan bağımsız biçim). */
export interface InvoiceDraft {
  documentType: 'E_ARSIV' | 'E_FATURA';
  /** UBL senaryosu: e-Arşivde EARSIVFATURA, e-Faturada TEMELFATURA. */
  profileId: 'EARSIVFATURA' | 'TEMELFATURA';
  invoiceTypeCode: 'SATIS';
  /** Evrensel kimlik; tekrar denemede aynısı gider, entegratör ikinci faturayı reddeder. */
  ettn: string;
  /** Bizim kaydımız (ödeme kimliği). */
  localReference: string;
  /** Fatura tarihi (Türkiye saatiyle gün): YYYY-AA-GG. */
  issueDate: string;
  /** Saat: SS:DD:ss (Türkiye saati). */
  issueTime: string;
  currency: 'TRY';
  seller: InvoiceSeller;
  buyer: InvoiceParty;
  /** e-Fatura alıcısının posta kutusu etiketi (GİB sorgusundan). */
  buyerAlias: string | null;
  lines: InvoiceLine[];
  totals: { netKurus: number; vatKurus: number; payableKurus: number };
  /** e-Arşiv internet satışı bilgileri (GİB zorunlu tutar). */
  internetSale: {
    website: string;
    /** GİB ödeme şekli kodu: KREDIKARTI/BANKAKARTI. */
    paymentMethod: 'KREDIKARTI/BANKAKARTI';
    /** Ödemeye aracılık eden kuruluş (ör. iyzico). */
    paymentAgent: string;
    paymentDate: string;
  } | null;
  notes: string[];
}

export interface IssuedInvoice {
  /** GİB fatura numarası: 3 harf ön ek + yıl + 9 hane sıra (16 karakter). */
  number: string;
  ettn: string;
  documentType: 'E_ARSIV' | 'E_FATURA';
  issuedAt: Date;
}

export interface TaxpayerInfo {
  /** GİB e-Fatura kayıtlı kullanıcı listesinde mi? */
  eInvoice: boolean;
  /** Varsayılan posta kutusu etiketi (ör. urn:mail:defaultpk@firma.com.tr). */
  alias: string | null;
}

/** Entegratör hatası. `retryable` ise bir süre sonra tekrar denenir (ağ, bakım); değilse veri düzeltilmeli. */
export class InvoiceProviderError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = 'InvoiceProviderError';
  }
}

export interface InvoiceProvider {
  readonly key: string;
  /** Fatura kesebilir mi? `false` ise kayıt "elle kesilmeli" olarak açılır. */
  readonly enabled: boolean;
  /** Gerçek fatura kesilmiyorsa true. */
  readonly testMode: boolean;
  /** Alıcı e-Fatura mükellefi mi? (Mükellefse e-Arşiv değil e-Fatura kesilmeli.) */
  checkTaxpayer(taxId: string): Promise<TaxpayerInfo>;
  /**
   * Faturayı keser. Aynı ETTN ile ikinci istekte entegratör yeni fatura
   * kesmemeli; önceki faturayı döndürmeli ya da "zaten var" demelidir.
   */
  issue(draft: InvoiceDraft): Promise<IssuedInvoice>;
}

/** Entegratör yok: hiçbir şey kesilmez, kayıt elle kesilmek üzere bekler. */
export class ManualInvoiceProvider implements InvoiceProvider {
  readonly key = 'log';
  readonly enabled = false;
  readonly testMode = false;

  async checkTaxpayer(): Promise<TaxpayerInfo> {
    return { eInvoice: false, alias: null };
  }

  async issue(): Promise<IssuedInvoice> {
    throw new InvoiceProviderError('Fatura entegratörü bağlı değil.', false);
  }
}

/**
 * Sahte entegratör (test ve geliştirme). GİB biçiminde numara verir
 * (`TST2026000000001`), aynı ETTN'ye aynı faturayı döndürür. Testler
 * `eInvoiceTaxIds` ile e-Fatura mükellefi taklit eder, `nextErrors` ile
 * hata verdirir.
 */
export class FakeInvoiceProvider implements InvoiceProvider {
  readonly key = 'fake';
  readonly enabled = true;
  readonly testMode = true;
  readonly issued: InvoiceDraft[] = [];
  readonly eInvoiceTaxIds = new Set<string>();
  readonly nextErrors: InvoiceProviderError[] = [];
  private readonly byEttn = new Map<string, IssuedInvoice>();
  private readonly seq = new Map<string, number>();

  async checkTaxpayer(taxId: string): Promise<TaxpayerInfo> {
    return this.eInvoiceTaxIds.has(taxId)
      ? { eInvoice: true, alias: `urn:mail:defaultpk@${taxId}.test` }
      : { eInvoice: false, alias: null };
  }

  async issue(draft: InvoiceDraft): Promise<IssuedInvoice> {
    const err = this.nextErrors.shift();
    if (err) throw err;
    const existing = this.byEttn.get(draft.ettn);
    if (existing) return existing;
    const year = draft.issueDate.slice(0, 4);
    const prefix = draft.documentType === 'E_FATURA' ? 'TSF' : 'TST';
    const key = `${prefix}${year}`;
    const n = (this.seq.get(key) ?? 0) + 1;
    this.seq.set(key, n);
    const issued: IssuedInvoice = {
      number: `${key}${String(n).padStart(9, '0')}`,
      ettn: draft.ettn,
      documentType: draft.documentType,
      issuedAt: new Date(),
    };
    this.byEttn.set(draft.ettn, issued);
    this.issued.push(draft);
    if (this.issued.length > 200) this.issued.shift();
    return issued;
  }
}

const SELLER_FIELDS = {
  name: 'INVOICE_SELLER_NAME',
  taxId: 'INVOICE_SELLER_TAX_ID',
  taxOffice: 'INVOICE_SELLER_TAX_OFFICE',
  address: 'INVOICE_SELLER_ADDRESS',
  district: 'INVOICE_SELLER_DISTRICT',
  city: 'INVOICE_SELLER_CITY',
  email: 'INVOICE_SELLER_EMAIL',
  website: 'INVOICE_SELLER_WEBSITE',
} as const;

const TEST_SELLER: InvoiceSeller = {
  name: 'TEST SATICI A.Ş.',
  taxId: '1111111111',
  taxOffice: 'Test',
  address: 'Test Mah. Test Sok. No: 1',
  district: 'Merkez',
  city: 'Manisa',
  postalCode: null,
  country: 'Türkiye',
  email: 'fatura@ornek.test',
  phone: null,
  website: 'https://ornek.test',
  mersisNo: null,
  tradeRegistryNo: null,
};

/**
 * Satıcı (bizim şirket) bilgileri. Gerçek entegratörde hepsi zorunlu;
 * sahte ve elle kesimde eksikse test bilgileri kullanılır.
 */
export function sellerFromEnv(env: NodeJS.ProcessEnv = process.env, opts: { required: boolean } = { required: false }): InvoiceSeller {
  const get = (name: string) => env[name]?.trim() || '';
  const missing = Object.values(SELLER_FIELDS).filter((n) => !get(n));
  if (missing.length) {
    if (opts.required) throw new Error(`Fatura için satıcı bilgisi eksik: ${missing.join(', ')}.`);
    return TEST_SELLER;
  }
  const taxId = get(SELLER_FIELDS.taxId);
  if (!/^\d{10,11}$/.test(taxId)) throw new Error('INVOICE_SELLER_TAX_ID 10 (VKN) ya da 11 (TCKN) haneli olmalı.');
  const website = get(SELLER_FIELDS.website);
  if (!/^https?:\/\//.test(website)) throw new Error('INVOICE_SELLER_WEBSITE http(s):// ile başlamalı.');
  return {
    name: get(SELLER_FIELDS.name),
    taxId,
    taxOffice: get(SELLER_FIELDS.taxOffice),
    address: get(SELLER_FIELDS.address),
    district: get(SELLER_FIELDS.district),
    city: get(SELLER_FIELDS.city),
    postalCode: get('INVOICE_SELLER_POSTAL_CODE') || null,
    country: 'Türkiye',
    email: get(SELLER_FIELDS.email),
    phone: get('INVOICE_SELLER_PHONE') || null,
    website,
    mersisNo: get('INVOICE_SELLER_MERSIS') || null,
    tradeRegistryNo: get('INVOICE_SELLER_TRADE_REGISTRY') || null,
  };
}

export function invoiceProviderFromEnv(env: NodeJS.ProcessEnv = process.env): InvoiceProvider {
  const driver = env.INVOICE_DRIVER?.trim() || 'log';
  switch (driver) {
    case 'log':
      return new ManualInvoiceProvider();
    case 'fake':
      if (env.NODE_ENV === 'production') {
        throw new Error('INVOICE_DRIVER=fake üretimde kullanılamaz (müşteriye geçersiz fatura numarası gösterilirdi).');
      }
      return new FakeInvoiceProvider();
    default:
      throw new Error(`Bilinmeyen INVOICE_DRIVER: ${driver} (şimdilik log ya da fake).`);
  }
}

