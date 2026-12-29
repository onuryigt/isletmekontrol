/**
 * Kaynaktan bağımsız satış biçimi. Dosya eşlemesi de kasa bağlantısı da
 * satışı bu biçime çevirir; yazma ve raporlama yalnızca bunu bilir.
 */
import type { SalePaymentMethod, SaleStatus, SaleType } from '@prisma/client';

import { normKey } from './parse';

export interface NormalizedItem {
  name: string;
  category: string | null;
  productCode: string | null;
  quantity: number;
  /** Kuruş. */
  unitPrice: number;
  /** Kuruş. */
  total: number;
  /** Kasadaki KDV bilgisi: ad (ör. "KDV1") ve/veya oran (on binde: 1000 = %10). 34. aşama. */
  taxLabel?: string | null;
  taxRateBp?: number | null;
  /** Satırı giren garson, kasa veriyorsa (kimlik ve/veya ad). */
  staffId?: string | null;
  staffName?: string | null;
  // ---- 38. aşama: isteğe bağlı ek alanlar ----
  /** İkram: `total` 0 yazılır, liste değeri `grossTotal`da kalır. */
  treat?: boolean;
  /** Bir kısmı "Ödenmez" ya da personel puanıyla kapanan satırda o kısım: ikramdır, `discountTotal`a girmez. */
  treatPart?: number;
  /** Menü (set) içinde satıldı. */
  inBundle?: boolean;
  /** İndirim ve ikram öncesi satır tutarı (kuruş). */
  grossTotal?: number | null;
  /** Satır indirimi (kuruş), adı ve sebebi. */
  discountTotal?: number;
  discountName?: string | null;
  discountReason?: string | null;
  note?: string | null;
  /** POS-1: satış ekranının sabit ürün anahtarı (ad değişse de aynı kalır). Verilmezse ad ve koddan türetilir. */
  productKey?: string | null;
  /** D1b: ciro dışı satır (satış ekranında ciro dışı kategoriden). Fiş toplamına dahildir, ciroya girmez. */
  nonRevenue?: boolean;
  /** Bir adedin porsiyonu, binde (1500 = 1,5 porsiyon; boşsa 1). Reçete tüketimi ve maliyet adet x porsiyondur. */
  portionMilli?: number | null;
}

/** Fişten silinen kalem (38. aşama): satış sayılmaz, ayrı saklanır. */
export interface NormalizedRemovedItem {
  name: string;
  category: string | null;
  productCode: string | null;
  quantity: number;
  /** Kuruş. */
  unitPrice: number;
  total: number;
  /** Atık (zayi): hazırlandıktan sonra silindi. */
  waste: boolean;
  sentToKitchen?: boolean | null;
  reason?: string | null;
  note?: string | null;
  removedAt?: Date | null;
  removedById?: string | null;
  removedByName?: string | null;
  staffId?: string | null;
  staffName?: string | null;
  /** POS-4: satış ekranının sabit ürün anahtarı (zayinin reçeteyle stoktan düşümü için). */
  productKey?: string | null;
  /** Bir adedin porsiyonu, binde (boşsa 1). */
  portionMilli?: number | null;
  /** Zayinin stoktan düşülecek satırları (menünün bileşenleri, reçeteli ekler); verilmezse satırın kendisi. */
  parts?: RemovedItemPart[];
}

export interface RemovedItemPart {
  name: string;
  productKey: string;
  quantity: number;
  portionMilli?: number;
}

export type PaymentState = 'SUCCESS' | 'PENDING' | 'FAILED';

export interface NormalizedPayment {
  method: SalePaymentMethod;
  label: string | null;
  /** Kuruş. */
  amount: number;
  // ---- 38. aşama: banka künyesi ve ödeme ayrıntısı ----
  bankName?: string | null;
  authCode?: string | null;
  referenceNo?: string | null;
  terminalId?: string | null;
  batchNo?: string | null;
  cardLast4?: string | null;
  origin?: string | null;
  paidAt?: Date | null;
  staffId?: string | null;
  staffName?: string | null;
  /** Verilmezse başarılı. Başarısız ve bekleyen ödemeler toplamlara girmez. */
  state?: PaymentState;
  /** Silinmiş ödeme: toplamlara girmez. */
  removed?: boolean;
  removedByName?: string | null;
}

export type OrderType = 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY';
export const ORDER_TYPES: OrderType[] = ['DINE_IN', 'TAKEAWAY', 'DELIVERY'];
export const ORDER_TYPE_LABEL: Record<OrderType | 'UNKNOWN', string> = {
  DINE_IN: 'Masa (salon)',
  TAKEAWAY: 'Gel-al',
  DELIVERY: 'Paket servis',
  UNKNOWN: 'Belirtilmemiş',
};

/** Kasadan gelen ürün fiyatı değişikliği (38. aşama). */
export interface NormalizedPriceChange {
  externalId: string;
  productName: string;
  productCode: string | null;
  category: string | null;
  /** Kuruş. */
  oldPrice: number;
  newPrice: number;
  reason: string | null;
  changedById: string | null;
  changedByName: string | null;
  changedAt: Date;
}

export interface NormalizedSale {
  externalId: string;
  receiptNo: string | null;
  branchId: string;
  soldAt: Date;
  type: SaleType;
  status: SaleStatus;
  /** Kuruş, her zaman pozitif (iade de pozitif tutardır, türü RETURN'dür). */
  total: number;
  discountTotal: number;
  taxTotal: number | null;
  items: NormalizedItem[];
  payments: NormalizedPayment[];
  /** Fişin garsonu/kasiyeri, kasa veriyorsa (34. aşama). */
  staffId?: string | null;
  staffName?: string | null;
  /** Dosyada fişin ilk satırı (hata ve önizleme için). */
  row?: number;
  // ---- 38. aşama: isteğe bağlı ek alanlar (her kaynakta aynı) ----
  tableName?: string | null;
  tableSection?: string | null;
  /** POS-3: masa anahtarı verilirse bölüm + addan türetilen yerine geçer (satış ekranı gerçek masa kimliğini yazar). */
  tableKey?: string | null;
  guestCount?: number | null;
  /** 55. aşama: müşteri (telefon ya da sadakat kart kodu); yazılırken özetlenir. */
  customer?: string | null;
  /** POS-1: önceden özetlenmiş müşteri (ham telefon saklanmaz). Verilirse `customer`ın yerine geçer. */
  customerRef?: string | null;
  /** Satış kanalı: kasadaki adı. */
  channel?: string | null;
  orderType?: OrderType | null;
  /** Kuruş; fiş toplamına dahil değildir. */
  tipTotal?: number;
  /** Kuruş; fiş toplamına dahildir. */
  serviceCharge?: number;
  /** İkramların liste değeri (kuruş). Verilmezse ikram satırlarından toplanır. */
  treatTotal?: number | null;
  discountName?: string | null;
  discountReason?: string | null;
  cancelNote?: string | null;
  cancelledById?: string | null;
  cancelledByName?: string | null;
  deviceName?: string | null;
  openedAt?: Date | null;
  closedAt?: Date | null;
  /** Kasanın kendi iş günü (YYYY-MM-DD); verilirse hesaplananın yerine geçer. */
  businessDate?: string | null;
  removedItems?: NormalizedRemovedItem[];
}

export const PAYMENT_METHODS: SalePaymentMethod[] = ['CASH', 'CARD', 'MEAL_CARD', 'ONLINE', 'OTHER'];
/** POS-5: satış ekranının ek ödeme türleri (dosya ve kasa eşlemesinde kullanılmaz). */
export const POS_PAYMENT_KINDS: SalePaymentMethod[] = [...PAYMENT_METHODS, 'MOBILE', 'ACCOUNT', 'LOYALTY', 'UNPAID', 'STAFF_POINTS'];

export const PAYMENT_LABEL: Record<SalePaymentMethod | 'UNKNOWN', string> = {
  CASH: 'Nakit',
  CARD: 'Kredi/banka kartı',
  MEAL_CARD: 'Yemek kartı',
  ONLINE: 'Online / paket platformu',
  OTHER: 'Diğer',
  // POS-5
  MOBILE: 'Mobil ödeme',
  ACCOUNT: 'Cari hesap',
  LOYALTY: 'Sadakat puanı',
  UNPAID: 'Ödenmez',
  STAFF_POINTS: 'Personel puanı',
  UNKNOWN: 'Belirtilmemiş',
};

const RULES: [RegExp, SalePaymentMethod][] = [
  // Önce paket platformları: "Yemeksepeti" yemek kartı değildir.
  [/yemeksepeti|getir|trendyol|migros ?yemek|online|internet|web|uygulama|paket ?servis/, 'ONLINE'],
  [/yemek|multinet|sodexo|pluxee|ticket|edenred|setcard|metropol|paye?kart|token flex/, 'MEAL_CARD'],
  [/nakit|cash|peşin|pesin/, 'CASH'],
  [/kart|card|pos|visa|master|troy|amex|temassız|kredi|banka|debit|credit/, 'CARD'],
];

/** Kasadaki ödeme adını ödeme türüne çevirir. Tanınmazsa OTHER. */
export function paymentMethodOf(label: string): SalePaymentMethod {
  const upper = label.trim().toUpperCase();
  if ((PAYMENT_METHODS as string[]).includes(upper)) return upper as SalePaymentMethod;
  const k = normKey(label);
  for (const [re, m] of RULES) if (re.test(k)) return m;
  return 'OTHER';
}

/** Kasadaki satış türü yazısını türe çevirir ("Paket", "Gel al", "Masa"). Tanınmazsa null. */
export function orderTypeOf(v: string | null | undefined): OrderType | null {
  if (!v) return null;
  const upper = v.trim().toUpperCase().replace(/[\s-]+/g, '_');
  if ((ORDER_TYPES as string[]).includes(upper)) return upper as OrderType;
  const k = normKey(v);
  if (/paket|delivery|kurye|eve ?teslim|adrese|online/.test(k)) return 'DELIVERY';
  if (/gel ?al|take ?away|takeaway|al ?g[oö]t[uü]r|to ?go|tezgah|pickup/.test(k)) return 'TAKEAWAY';
  if (/masa|salon|dine ?in|restoran|servis|bah[cç]e|teras/.test(k)) return 'DINE_IN';
  return null;
}

/** "Evet", "1", "true", "x", "ikram" gibi değerler evet sayılır. */
export function isYesText(v: string): boolean {
  return /^(1|e|evet|true|yes|y|x|var|ikram|silindi|at[iı]k|zayi)$/.test(normKey(v));
}

/** "Açık", "open" gibi değerler açık adisyon sayılır. */
export function isOpenText(v: string): boolean {
  return /^(a[cç][iı]k|open|bekliyor|devam)/.test(normKey(v));
}

/** Kanal ve cihaz gibi serbest adların karşılaştırma anahtarı. */
export function labelKeyOf(v: string | null | undefined): string | null {
  return v && v.trim() ? clip(normKey(v)) : null;
}

/** Masa anahtarı: bölüm + ad. */
export function tableKeyOf(section: string | null | undefined, name: string | null | undefined): string | null {
  if (!name || !name.trim()) return null;
  return clip(`${section && section.trim() ? normKey(section) : ''}|${normKey(name)}`);
}

/** "İptal", "cancelled", "void" gibi değerler iptal sayılır. */
export function isCancelledText(v: string): boolean {
  return /iptal|cancel|void|silin|geçersiz|gecersiz/.test(normKey(v));
}

/** "İade", "return", "refund" gibi değerler iade sayılır. */
export function isReturnText(v: string): boolean {
  return /iade|return|refund|geri/.test(normKey(v));
}

// ---------------------------------------------------------------------------
// Eşleme anahtarları (34. aşama). Kasadaki değerin karşılaştırma biçimi;
// satır yazılırken hesaplanır, eşleme tablosu bu anahtarla bağlanır.
// ---------------------------------------------------------------------------

const clip = (s: string, n = 200) => s.slice(0, n);

/** Ürün: kodu varsa kod, yoksa ad. */
export function productKeyOf(name: string, code: string | null | undefined): string {
  return clip(code && code.trim() ? `c:${normKey(code)}` : `n:${normKey(name)}`);
}

export function categoryKeyOf(category: string | null | undefined): string | null {
  return category && category.trim() ? clip(normKey(category)) : null;
}

/** On binde oranı "%10" / "%8,5" biçiminde yazar. */
export function rateText(bp: number): string {
  const pct = bp / 100;
  return `%${Number.isInteger(pct) ? pct : pct.toFixed(2).replace(/0+$/, '').replace('.', ',')}`;
}

/** KDV: kasadaki ad; ad yoksa oranın metni. */
export function taxKeyOf(label: string | null | undefined, rateBp: number | null | undefined): string | null {
  if (label && label.trim()) return clip(normKey(label));
  if (rateBp !== null && rateBp !== undefined) return rateText(rateBp);
  return null;
}

export function paymentKeyOf(label: string | null | undefined, method: SalePaymentMethod): string {
  return clip(label && label.trim() ? normKey(label) : method.toLowerCase());
}

/** Garson: kasadaki kimliği varsa kimlik, yoksa ad. */
export function staffKeyOf(id: string | null | undefined, name: string | null | undefined): string | null {
  if (id && String(id).trim()) return clip(`i:${String(id).trim()}`);
  if (name && name.trim()) return clip(`n:${normKey(name)}`);
  return null;
}

/**
 * KDV adından oranı tanır: "%10", "10", "KDV %8", "0.20", "%1". Tanınmazsa
 * `null` (ör. "KDV1" gibi kasaya özel adlar elle eşlenir).
 */
export function taxRateFromLabel(label: string): number | null {
  const k = normKey(label).replace(/\s/g, '');
  const m = /^(?:kdv|vat)?%?(\d{1,2}(?:[.,]\d{1,2})?)%?$/.exec(k);
  if (!m) return null;
  // "KDV1", "VAT2" gibi adlar oran değil, kasanın KDV grubu numarasıdır.
  if (/^(kdv|vat)/.test(k) && !k.includes('%')) return null;
  let v = Number(m[1].replace(',', '.'));
  if (!Number.isFinite(v)) return null;
  if (v > 0 && v < 1 && /[.,]/.test(m[1]) && !k.includes('%')) v = v * 100; // 0.20 → %20
  if (v < 0 || v > 100) return null;
  return Math.round(v * 100);
}
