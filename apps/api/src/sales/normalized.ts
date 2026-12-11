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
