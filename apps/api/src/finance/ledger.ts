/**
 * Cari ve fatura (48. aşama): saf mantık. Veritabanına dokunmaz.
 *
 * - Belge türleri, durumlar ve hangi türün hangi cari tarafını etkilediği.
 * - Fatura hesabı: satır tutarı, iskonto, ÖTV, orana göre KDV, kargo,
 *   yuvarlama farkı ve genel toplam. Bütün tutarlar kuruştur; ara hesap
 *   tam sayılarla yapılır (kayan nokta hatası birikmez).
 * - Vergi numarası (VKN / TCKN) biçim denetimi.
 * - Cari bakiye ve ekstre.
 */
import { isValidTckn } from '../personnel/validators';
import { tmsg } from '../i18n/msg';

export type InvoiceKind = 'SALES' | 'PURCHASE' | 'PAYMENT' | 'DISPATCH' | 'COLLECTION';
export type InvoiceStatus = 'DRAFT' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
export type PartyType = 'SUPPLIER' | 'CUSTOMER' | 'BRANCH';
export type LedgerSide = 'PAYABLE' | 'RECEIVABLE';
export type TagDirection = 'BOTH' | 'INCOME' | 'EXPENSE';

export const INVOICE_KINDS: InvoiceKind[] = ['PURCHASE', 'SALES', 'PAYMENT', 'COLLECTION', 'DISPATCH'];
export const INVOICE_STATUSES: InvoiceStatus[] = ['DRAFT', 'PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'];

export const INVOICE_KIND_LABEL: Record<InvoiceKind, string> = {
  SALES: 'Gelir faturası',
  PURCHASE: 'Gider faturası',
  PAYMENT: 'Ödeme',
  DISPATCH: 'İrsaliye',
  COLLECTION: 'Tahsilat',
};

export const INVOICE_STATUS_LABEL: Record<InvoiceStatus, string> = {
  DRAFT: 'Taslak',
  PENDING: 'Onay bekliyor',
  APPROVED: 'Onaylandı',
  REJECTED: 'Reddedildi',
  CANCELLED: 'İptal edildi',
};

export const PARTY_TYPE_LABEL: Record<PartyType, string> = {
  SUPPLIER: 'Tedarikçi',
  CUSTOMER: 'Müşteri işletme',
  BRANCH: 'Kendi şubemiz',
};

export const TAG_DIRECTION_LABEL: Record<TagDirection, string> = {
  BOTH: 'Gelir ve gider',
  INCOME: 'Gelir',
  EXPENSE: 'Gider',
};

/** Etiket renkleri: anahtar veritabanında saklanır, rengin kendisi arayüzdedir. */
export const TAG_COLORS = ['green', 'blue', 'purple', 'pink', 'red', 'amber', 'teal', 'gray'] as const;
export type TagColor = (typeof TAG_COLORS)[number];

/** Kalem birimi serbest metindir; bunlar formda öneri olarak çıkar. */
export const UNIT_SUGGESTIONS = ['adet', 'kg', 'g', 'lt', 'ml', 'koli', 'paket', 'kutu', 'şişe', 'porsiyon', 'deste', 'düzine', 'metre', 'saat'];

/** Yeni işletmeye gelen hazır KDV grupları. */
export const DEFAULT_VAT_GROUPS: { key: string; name: string; rate: number }[] = [
  { key: 'VAT20', name: 'Genel oran (%20)', rate: 20 },
  { key: 'VAT10', name: 'İndirimli oran (%10)', rate: 10 },
  { key: 'VAT1', name: 'Temel gıda (%1)', rate: 1 },
  { key: 'VAT0', name: 'KDV yok (%0)', rate: 0 },
];

export const MAX_LINES = 200;
export const MAX_TAGS = 200;
export const MAX_TAGS_PER_RECORD = 10;
export const MAX_VAT_GROUPS = 30;
export const MAX_ROUNDING = 100;
/** Bir belgenin ve satırının üst sınırı (kuruş): tutar sütunları 32 bit tam sayıdır. */
export const MAX_DOC_AMOUNT = 2_000_000_000;
/** Vadesi yaklaşan: bugünden bu kadar gün sonrasına kadar. */
export const DUE_SOON_DAYS = 7;

/** Türün gerektirdiği karşı taraf tipleri (ilki varsayılan). */
export const PARTY_TYPES_OF: Record<InvoiceKind, PartyType[]> = {
  PURCHASE: ['SUPPLIER', 'BRANCH'],
  PAYMENT: ['SUPPLIER'],
  SALES: ['CUSTOMER', 'BRANCH'],
  COLLECTION: ['CUSTOMER'],
  DISPATCH: ['SUPPLIER', 'CUSTOMER', 'BRANCH'],
};

/** Kalemi olan türler (ödeme ve tahsilat yalnızca tutardır). */
export const hasLines = (kind: InvoiceKind) => kind === 'SALES' || kind === 'PURCHASE' || kind === 'DISPATCH';
export const isMoneyDoc = (kind: InvoiceKind) => kind === 'PAYMENT' || kind === 'COLLECTION';
/** Faturanın hangi tarafı etkilediği: borcumuz (PAYABLE) ya da alacağımız (RECEIVABLE). İrsaliye etkilemez. */
export function sideOf(kind: InvoiceKind): LedgerSide | null {
  if (kind === 'PURCHASE' || kind === 'PAYMENT') return 'PAYABLE';
  if (kind === 'SALES' || kind === 'COLLECTION') return 'RECEIVABLE';
  return null;
}
/** Etiketin yönü bu belge türüne uyar mı? */
export function tagFits(direction: TagDirection, kind: InvoiceKind): boolean {
  if (direction === 'BOTH' || kind === 'DISPATCH') return true;
  return direction === (sideOf(kind) === 'RECEIVABLE' ? 'INCOME' : 'EXPENSE');
}
/** Ödeme türü hangi fatura türünü kapatır? */
export const settles = (kind: InvoiceKind): InvoiceKind | null => (kind === 'PAYMENT' ? 'PURCHASE' : kind === 'COLLECTION' ? 'SALES' : null);

/**
 * Onaylı belgenin bakiyeye etkisi (kuruş, kendi tarafında). Fatura bakiyeyi
 * artırır, iade faturası ve ödeme / tahsilat azaltır. İrsaliye 0.
 */
export function balanceEffect(d: { kind: InvoiceKind; isReturn: boolean; grandTotal: number; settlementDiscount?: number | null }): number {
  if (d.kind === 'DISPATCH') return 0;
  if (isMoneyDoc(d.kind)) return -closingTotal(d);
  return d.isReturn ? -d.grandTotal : d.grandTotal;
}

// ---------------------------------------------------------------------------
// Ödeme / tahsilatta iskonto
// ---------------------------------------------------------------------------

/**
 * Ödeme ya da tahsilatın carinin hesabından kapattığı tutar: kasaya / bankaya
 * giren (ya da çıkan) tutar + iskonto. Diğer belgelerde genel toplamdır.
 * Bakiye, açık tutar ve eşleme sınırı bu tek hesaptan beslenir.
 */
export function closingTotal(d: { kind: InvoiceKind; grandTotal: number; settlementDiscount?: number | null }): number {
  return isMoneyDoc(d.kind) ? d.grandTotal + Math.max(0, d.settlementDiscount ?? 0) : d.grandTotal;
}

/** Yüzde (iki ondalık) → iskonto tutarı (kuruş, yarım yukarı). */
export function discountFromRate(base: number, ratePct: number): number {
  if (base <= 0 || !(ratePct > 0)) return 0;
  return Math.min(base, Math.round((base * Math.round(ratePct * 100)) / 10_000));
}

/** İskonto tutarı → yüzde (iki ondalık). Taban yoksa null. */
export function rateFromDiscount(base: number, discount: number): number | null {
  if (base <= 0) return null;
  return Math.round((discount / base) * 10_000) / 100;
}

/**
 * İskonto doğrulaması. `selectedOpen`: eşlenen faturaların açık tutarı
 * toplamı (eşleme yoksa null: carinin genel bakiyesine iskonto yapılır).
 */
export function settlementDiscountError(o: { amount: number; discount: number; selectedOpen: number | null }): string | null {
  if (!Number.isInteger(o.discount) || o.discount < 0) return tmsg('İskonto eksi olamaz.');
  if (o.discount === 0) return null;
  if (o.amount + o.discount > MAX_DOC_AMOUNT) return tmsg('Tutar ile iskontonun toplamı belge sınırını aşıyor.');
  if (o.selectedOpen !== null && o.amount + o.discount > o.selectedOpen) return tmsg('Tahsil edilen tutar ile iskontonun toplamı seçilen faturaların açık tutarını aşamaz.');
  return null;
}

// ---------------------------------------------------------------------------
// Vergi numarası
// ---------------------------------------------------------------------------

/** 10 haneli vergi kimlik numarası (son hane denetim hanesi). */
export function isValidVkn(v: string): boolean {
  if (!/^\d{10}$/.test(v)) return false;
  return vknCheckDigit(v.slice(0, 9)) === Number(v[9]);
}

/** İlk 9 haneden denetim hanesi (test verisi üretmek için de kullanılır). */
export function vknCheckDigit(first9: string): number {
  let sum = 0;
  for (let i = 0; i < 9; i++) {
    const t = (Number(first9[i]) + 9 - i) % 10;
    let p = (t * 2 ** (9 - i)) % 9;
    if (t !== 0 && p === 0) p = 9;
    sum += p;
  }
  return (10 - (sum % 10)) % 10;
}

/** Vergi numarasını sadeleştirir (boşluk ve ayraçlar atılır); boşsa null. */
export function normalizeTaxId(value: string | null | undefined): string | null {
  const v = (value ?? '').replace(/[\s.\-/]/g, '');
  return v || null;
}

/** Vergi numarası hatası: 10 hane VKN, 11 hane TCKN; ikisi de denetim haneleriyle. */
export function taxIdError(value: string | null): string | null {
  if (!value) return null;
  if (/^\d{10}$/.test(value)) return isValidVkn(value) ? null : tmsg('Vergi kimlik numarası geçersiz (denetim hanesi tutmuyor).');
  if (/^\d{11}$/.test(value)) return isValidTckn(value) ? null : tmsg('T.C. kimlik numarası geçersiz.');
  return tmsg('Vergi numarası 10 haneli VKN ya da 11 haneli T.C. kimlik numarası olmalı.');
}

// ---------------------------------------------------------------------------
// Fatura hesabı
// ---------------------------------------------------------------------------

export interface LineInput {
  /** En çok 3 ondalık. */
  quantity: number;
  /** Birim fiyat, kuruş (en çok 2 ondalık: TL'nin dört hanesi). */
  unitPrice: number;
  /** Yüzde, 0-100. */
  vatRate: number;
  /** Birim fiyata KDV dahil mi? */
  vatIncluded?: boolean;
  /** Satır iskontosu (kuruş, fiyatla aynı esasta). */
  discount?: number;
  /** Satırın ÖTV'si (kuruş). KDV matrahına girer. */
  otv?: number;
  /** Tevkifat: KDV'nin onda kaçı (1-10) alıcıda kalır. */
  withholdingRate?: number | null;
}

export interface LineCalc {
  gross: number;
  discount: number;
  net: number;
  discountShare: number;
  otv: number;
  base: number;
  vat: number;
  total: number;
  /** Alıcının vergi dairesine yatıracağı KDV. */
  withheld: number;
}

export interface VatBucket {
  rate: number;
  base: number;
  vat: number;
}

export interface InvoiceCalc {
  lines: LineCalc[];
  subtotal: number;
  lineDiscountTotal: number;
  discount: number;
  otvTotal: number;
  shipping: number;
  shippingVat: number;
  vatTotal: number;
  rounding: number;
  withheldVat: number;
  /** Karşı tarafa ödenecek tutar: tevkif edilen KDV düşülmüştür. */
  grandTotal: number;
  vatBreakdown: VatBucket[];
}

export interface HeaderInput {
  /** Fatura geneli iskonto (kuruş, KDV hariç). */
  discount?: number;
  /** Kargo / nakliye (kuruş, KDV hariç). */
  shipping?: number;
  shippingVatRate?: number;
  /** Yuvarlama farkı (kuruş): tedarikçinin kestiği faturayla kuruşu kuruşuna tutsun diye. */
  rounding?: number;
}

/** Bölme, yarım yukarı (eksi sayıda sıfırdan uzağa) yuvarlanır. */
export function roundDiv(num: bigint, den: bigint): number {
  const neg = num < 0n;
  const n = neg ? -num : num;
  const q = (n * 2n + den) / (den * 2n);
  return Number(neg ? -q : q);
}

/** miktar x birim fiyat, kuruşa yuvarlanmış. */
export function lineGross(quantity: number, unitPrice: number): number {
  const milli = BigInt(Math.round(quantity * 1000));
  const priceE2 = BigInt(Math.round(unitPrice * 100));
  return roundDiv(milli * priceE2, 100_000n);
}

/**
 * Tutarı ağırlıklara göre böler; kuruşlar en büyük kalana göre dağıtılır,
 * toplam her zaman `amount` eder.
 */
export function allocateProRata(amount: number, weights: number[]): number[] {
  const total = weights.reduce((a, b) => a + b, 0);
  if (amount === 0 || total <= 0) return weights.map(() => 0);
  const A = BigInt(amount);
  const T = BigInt(total);
  const shares = weights.map((w) => Number((A * BigInt(w)) / T));
  const rems = weights.map((w, i) => ({ i, r: (A * BigInt(w)) % T }));
  let left = amount - shares.reduce((a, b) => a + b, 0);
  rems.sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1));
  for (const x of rems) {
    if (left <= 0) break;
    shares[x.i] += 1;
    left -= 1;
  }
  return shares;
}

/**
 * Faturayı hesaplar.
 *
 * Satır: brüt = miktar x birim fiyat; tutar = brüt - satır iskontosu.
 * Fiyata KDV dahilse net = tutar / (1 + oran), değilse net = tutar.
 * Fatura iskontosu satırlara net tutarları oranında dağıtılır.
 * Matrah = net - iskonto payı + ÖTV. KDV = matrah x oran (satır bazında
 * yuvarlanır). KDV dahil, iskonto payı ve ÖTV'si olmayan satırda KDV,
 * girilen tutar ile net arasındaki farktır; böylece yazılan KDV dahil fiyat
 * kuruşu kuruşuna korunur.
 * Genel toplam = matrahlar + kargo + KDV - tevkif edilen KDV + yuvarlama farkı.
 * Tevkifat satır bazında KDV'den hesaplanır; kargo KDV'sinde yoktur.
 */
export function computeInvoice(lines: LineInput[], header: HeaderInput = {}): InvoiceCalc {
  const pre = lines.map((l) => {
    const gross = lineGross(l.quantity, l.unitPrice);
    const discount = Math.min(Math.max(l.discount ?? 0, 0), Math.max(gross, 0));
    const amount = gross - discount;
    const net = l.vatIncluded ? roundDiv(BigInt(amount) * 100n, BigInt(100 + l.vatRate)) : amount;
    return { gross, discount, amount, net, otv: Math.max(l.otv ?? 0, 0), rate: l.vatRate, included: !!l.vatIncluded, tenths: l.withholdingRate ?? 0 };
  });
  const subtotal = pre.reduce((a, l) => a + l.net, 0);
  const discount = Math.min(Math.max(header.discount ?? 0, 0), Math.max(subtotal, 0));
  const shares = allocateProRata(
    discount,
    pre.map((l) => Math.max(l.net, 0)),
  );
  const buckets = new Map<number, VatBucket>();
  const bucket = (rate: number) => {
    let b = buckets.get(rate);
    if (!b) buckets.set(rate, (b = { rate, base: 0, vat: 0 }));
    return b;
  };
  const out: LineCalc[] = pre.map((l, i) => {
    const discountShare = shares[i];
    const base = l.net - discountShare + l.otv;
    const vat = l.included && discountShare === 0 && l.otv === 0 ? l.amount - l.net : roundDiv(BigInt(base) * BigInt(l.rate), 100n);
    const b = bucket(l.rate);
    b.base += base;
    b.vat += vat;
    return { gross: l.gross, discount: l.discount, net: l.net, discountShare, otv: l.otv, base, vat, total: base + vat, withheld: roundDiv(BigInt(vat) * BigInt(l.tenths), 10n) };
  });
  const shipping = Math.max(header.shipping ?? 0, 0);
  const shippingVatRate = header.shippingVatRate ?? 20;
  const shippingVat = roundDiv(BigInt(shipping) * BigInt(shippingVatRate), 100n);
  if (shipping > 0) {
    const b = bucket(shippingVatRate);
    b.base += shipping;
    b.vat += shippingVat;
  }
  const rounding = header.rounding ?? 0;
  const vatTotal = out.reduce((a, l) => a + l.vat, 0) + shippingVat;
  const baseTotal = out.reduce((a, l) => a + l.base, 0);
  const withheldVat = out.reduce((a, l) => a + l.withheld, 0);
  return {
    lines: out,
    subtotal,
    lineDiscountTotal: out.reduce((a, l) => a + l.discount, 0),
    discount,
    otvTotal: out.reduce((a, l) => a + l.otv, 0),
    shipping,
    shippingVat,
    vatTotal,
    rounding,
    withheldVat,
    grandTotal: baseTotal + shipping + vatTotal - withheldVat + rounding,
    vatBreakdown: [...buckets.values()].sort((a, b) => b.rate - a.rate),
  };
}

export interface VatCodes {
  withholdingCode?: string | null;
  withholdingRate?: number | null;
  exemptionCode?: string | null;
}

/** Kalemin tevkifat ve istisna kodu tutarlı mı? Kodların listesi ve oranı değişebildiği için yalnız GİB'in kod düzeni denetlenir. */
export function vatCodesError(l: VatCodes & { vatRate: number }): string | null {
  if (!l.withholdingCode !== !l.withholdingRate) return 'Tevkifat kodunu ve oranını birlikte yazın.';
  if (l.withholdingCode && !l.vatRate) return 'KDV oranı %0 olan kalemde tevkifat olmaz.';
  if (l.withholdingCode?.startsWith('8') && l.withholdingRate !== 10) return '8 ile başlayan kod tam tevkifattır; oranı 10/10 olmalı.';
  if (l.withholdingCode?.startsWith('6') && l.withholdingRate === 10) return '6 ile başlayan kod kısmi tevkifattır; oranı 10/10 olamaz.';
  if (l.exemptionCode && l.vatRate) return 'KDV istisna kodu yalnız KDV oranı %0 olan kalemde yazılır.';
  return null;
}

/** Kayıtlı KDV dökümünü okur (bozuk veri boş döner). */
export function readBreakdown(json: unknown): VatBucket[] {
  if (!Array.isArray(json)) return [];
  return json
    .filter((b): b is VatBucket => !!b && typeof b === 'object' && Number.isFinite((b as VatBucket).rate))
    .map((b) => ({ rate: Number(b.rate), base: Number(b.base) || 0, vat: Number(b.vat) || 0 }));
}

// ---------------------------------------------------------------------------
// Vade ve açık tutar
// ---------------------------------------------------------------------------

export type DueState = 'NONE' | 'PAID' | 'OPEN' | 'DUE_SOON' | 'OVERDUE';

export const DUE_STATE_LABEL: Record<DueState, string> = {
  NONE: '',
  PAID: 'Kapandı',
  OPEN: 'Açık',
  DUE_SOON: 'Vadesi yaklaşıyor',
  OVERDUE: 'Vadesi geçti',
};

const DAY_MS = 86_400_000;
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

/**
 * Onaylı faturanın vade durumu. Açık tutar 0 ise kapanmıştır; vade bugünden
 * önceyse geçmiş, `DUE_SOON_DAYS` gün içindeyse yaklaşıyordur.
 */
export function dueState(i: { kind: InvoiceKind; status: InvoiceStatus; isReturn: boolean; open: number; dueDate: string | null }, today: string): DueState {
  if (i.status !== 'APPROVED' || isMoneyDoc(i.kind) || i.kind === 'DISPATCH' || i.isReturn) return 'NONE';
  if (i.open <= 0) return 'PAID';
  if (!i.dueDate) return 'OPEN';
  const left = daysBetween(today, i.dueDate);
  if (left < 0) return 'OVERDUE';
  return left <= DUE_SOON_DAYS ? 'DUE_SOON' : 'OPEN';
}

// ---------------------------------------------------------------------------
// Ekstre
// ---------------------------------------------------------------------------

export interface StatementDoc {
  id: string;
  date: string;
  createdAt: Date;
  kind: InvoiceKind;
  isReturn: boolean;
  status: InvoiceStatus;
  grandTotal: number;
  /** Ödeme / tahsilatta iskonto (alacak sütununa tutarla birlikte girer). */
  settlementDiscount?: number | null;
}

export interface StatementRow<T extends StatementDoc> {
  doc: T;
  /** Bakiyeyi artıran tutar (fatura). */
  debit: number;
  /** Bakiyeyi azaltan tutar (ödeme, tahsilat, iade). */
  credit: number;
  /** Bu satırdan sonraki bakiye; etkisiz (onaysız) satırda değişmez. */
  balance: number;
  /** Onaylı mı (bakiyeye girdi mi)? */
  counted: boolean;
}

/**
 * Bir tarafın (borç ya da alacak) ekstresi. `opening`: aralıktan önceki
 * onaylı belgelerin bakiyesi. Onaysız belgeler listede görünür ama bakiyeyi
 * değiştirmez. İrsaliye ve diğer tarafın belgeleri dışarıda bırakılır.
 */
export function buildStatement<T extends StatementDoc>(docs: T[], side: LedgerSide, opening: number): { rows: StatementRow<T>[]; debit: number; credit: number; closing: number } {
  const sorted = docs
    .filter((d) => sideOf(d.kind) === side && d.status !== 'CANCELLED')
    .sort((a, b) => (a.date === b.date ? a.createdAt.getTime() - b.createdAt.getTime() : a.date < b.date ? -1 : 1));
  let balance = opening;
  let debit = 0;
  let credit = 0;
  const rows = sorted.map((doc) => {
    const effect = balanceEffect(doc);
    const counted = doc.status === 'APPROVED';
    if (counted) {
      balance += effect;
      if (effect >= 0) debit += effect;
      else credit += -effect;
    }
    return { doc, debit: effect >= 0 ? effect : 0, credit: effect < 0 ? -effect : 0, balance, counted };
  });
  return { rows, debit, credit, closing: balance };
}

/** Yüzde değişim (son fiyat ile önceki arasında); önceki yoksa null. */
export function changePct(current: number, previous: number | null | undefined): number | null {
  if (previous === null || previous === undefined || previous === 0) return null;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}
