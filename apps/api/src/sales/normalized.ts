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
}

export interface NormalizedPayment {
  method: SalePaymentMethod;
  label: string | null;
  /** Kuruş. */
  amount: number;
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
}

export const PAYMENT_METHODS: SalePaymentMethod[] = ['CASH', 'CARD', 'MEAL_CARD', 'ONLINE', 'OTHER'];

export const PAYMENT_LABEL: Record<SalePaymentMethod | 'UNKNOWN', string> = {
  CASH: 'Nakit',
  CARD: 'Kredi/banka kartı',
  MEAL_CARD: 'Yemek kartı',
  ONLINE: 'Online / paket platformu',
  OTHER: 'Diğer',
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
