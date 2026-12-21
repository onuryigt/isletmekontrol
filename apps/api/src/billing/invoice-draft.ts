/**
 * Başarılı ödemeden entegratöre gidecek faturayı hazırlar (saf mantık).
 *
 * Kurallar:
 *  - Alıcı GİB'de e-Fatura kullanıcısıysa e-Fatura (TEMELFATURA), değilse
 *    e-Arşiv (EARSIVFATURA). İnternetten satış olduğu için e-Arşivde
 *    internet satışı bilgileri (web adresi, ödeme şekli, aracı, tarih) dolar.
 *  - Kurumsal alıcıda 10 haneli VKN ve vergi dairesi, bireyselde 11 haneli
 *    TCKN zorunlu; bireyselde ad ve soyad ayrılır (son kelime soyad).
 *  - İlçe girilmemişse "Merkez" yazılır (UBL'de ilçe zorunlu).
 *  - Tutarlar kuruş; net + KDV = ödenen olmalı, KDV oranı fiyat ayarındaki
 *    orana uymalı (kuruş yuvarlaması kadar fark kabul edilir).
 */
import { InvoiceDraft, InvoiceParty, InvoiceSeller, TaxpayerInfo } from './invoice-provider';
import { PaidInvoice } from './invoice-issuer';

/** Veri eksik ya da hatalı: tekrar denemek işe yaramaz, düzeltilmeli. */
export class InvoiceDataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvoiceDataError';
  }
}

const TZ = 'Europe/Istanbul';

/** Türkiye saatiyle tarih ve saat: ['2026-12-12', '14:05:09']. */
export function istanbulDateTime(d: Date): [string, string] {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
  return [`${get('year')}-${get('month')}-${get('day')}`, `${get('hour')}:${get('minute')}:${get('second')}`];
}

/** "Ayşe Nur Yılmaz" → ["Ayşe Nur", "Yılmaz"]. Tek kelimeyse soyad boş kalamaz: aynı kelime yazılır. */
export function splitPersonName(full: string): [string, string] {
  const words = full.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return ['', ''];
  if (words.length === 1) return [words[0], words[0]];
  return [words.slice(0, -1).join(' '), words[words.length - 1]];
}

/** Ödemeye aracılık eden kuruluşun faturada görünen adı. */
export function paymentAgentName(providerKey: string): string {
  switch (providerKey) {
    case 'iyzico':
      return 'iyzico Ödeme Hizmetleri A.Ş.';
    case 'fake':
      return 'Test ödeme sağlayıcısı';
    default:
      return providerKey;
  }
}

export interface DraftOptions {
  ettn: string;
  seller: InvoiceSeller;
  taxpayer: TaxpayerInfo;
  vatPercent: number;
  /** Faturanın kesildiği an (tarih ve saat). */
  now: Date;
}

export function buildBuyer(b: NonNullable<PaidInvoice['buyer']>): InvoiceParty {
  const taxId = b.taxId.trim();
  if (b.partyType === 'CORPORATE') {
    if (!/^\d{10}$/.test(taxId)) throw new InvoiceDataError('Kurumsal alıcının vergi kimlik numarası 10 haneli olmalı.');
    if (!b.taxOffice?.trim()) throw new InvoiceDataError('Kurumsal alıcının vergi dairesi eksik.');
  } else if (!/^\d{11}$/.test(taxId)) {
    throw new InvoiceDataError('Bireysel alıcının T.C. kimlik numarası 11 haneli olmalı.');
  }
  if (!b.name.trim() || !b.address.trim() || !b.city.trim() || !b.email.trim()) {
    throw new InvoiceDataError('Fatura bilgisinde ad/unvan, adres, il ya da e-posta eksik.');
  }
  const [firstName, familyName] = b.partyType === 'INDIVIDUAL' ? splitPersonName(b.name) : [null, null];
  return {
    partyType: b.partyType,
    name: b.name.trim(),
    firstName,
    familyName,
    taxId,
    taxOffice: b.taxOffice?.trim() || null,
    address: b.address.trim(),
    district: b.district?.trim() || 'Merkez',
    city: b.city.trim(),
    postalCode: b.postalCode?.trim() || null,
    country: 'Türkiye',
    email: b.email.trim(),
  };
}

export function buildInvoiceDraft(paid: PaidInvoice, opts: DraftOptions): InvoiceDraft {
  if (!paid.buyer) throw new InvoiceDataError('Fatura bilgisi yok.');
  if (paid.currency !== 'TRY') throw new InvoiceDataError(`Desteklenmeyen para birimi: ${paid.currency}.`);
  if (paid.netKurus <= 0 || paid.taxKurus < 0 || paid.netKurus + paid.taxKurus !== paid.totalKurus) {
    throw new InvoiceDataError('Tutarlar tutarsız: net + KDV ödenen tutara eşit değil.');
  }
  const expectedVat = Math.round((paid.netKurus * opts.vatPercent) / 100);
  if (Math.abs(expectedVat - paid.taxKurus) > 1) {
    throw new InvoiceDataError(`KDV tutarı %${opts.vatPercent} oranına uymuyor.`);
  }
  const buyer = buildBuyer(paid.buyer);
  const eInvoice = opts.taxpayer.eInvoice;
  const [issueDate, issueTime] = istanbulDateTime(opts.now);
  const [paymentDate] = istanbulDateTime(paid.paidAt);
  const notes = paid.kind === 'AI_CREDITS'
    ? ['Yapay zekâ kredisi paketi (tek seferlik, süresiz).']
    : [`Hizmet dönemi: ${istanbulDateTime(paid.periodStart)[0]} – ${istanbulDateTime(paid.periodEnd)[0]}`];
  if (paid.kind === 'UPGRADE') notes.push('Dönemin kalan günleri için şube artırma farkı.');
  return {
    documentType: eInvoice ? 'E_FATURA' : 'E_ARSIV',
    profileId: eInvoice ? 'TEMELFATURA' : 'EARSIVFATURA',
    invoiceTypeCode: 'SATIS',
    ettn: opts.ettn,
    localReference: paid.paymentId,
    issueDate,
    issueTime,
    currency: 'TRY',
    seller: opts.seller,
    buyer,
    buyerAlias: eInvoice ? opts.taxpayer.alias : null,
    lines: [
      {
        name: paid.description,
        quantity: 1,
        unitCode: 'C62',
        unitPriceKurus: paid.netKurus,
        vatPercent: opts.vatPercent,
        vatKurus: paid.taxKurus,
        netKurus: paid.netKurus,
      },
    ],
    totals: { netKurus: paid.netKurus, vatKurus: paid.taxKurus, payableKurus: paid.totalKurus },
    internetSale: eInvoice
      ? null
      : {
          website: opts.seller.website,
          paymentMethod: 'KREDIKARTI/BANKAKARTI',
          paymentAgent: paymentAgentName(paid.paymentProvider),
          paymentDate,
        },
    notes,
  };
}
