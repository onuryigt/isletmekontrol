// Kaynak apps/api/src/pos/money.ts. Güncellemek için node apps/web/scripts/sync-pricing.mjs
/**
 * Satış ekranının para hesapları (POS-1). Her tutar kuruş, tam sayıdır;
 * fiyatlar KDV dahildir. Yuvarlama yalnız bu dosyadadır: kalem tutarı
 * adet × birim fiyatın en yakın kuruşa yuvarlanmasıdır, KDV kalem başına
 * ayrıştırılır, adisyonun KDV'si kalemlerin KDV'lerinin toplamıdır.
 */

/** Adet en çok üç ondalıklı (gram, litre). Kesir hatası olmasın diye binde birlik tam sayıyla çalışılır. */
export const QTY_SCALE = 1000;
export const MAX_QTY = 9999;
/** Tek seferde eklenebilen miktar. Eski kalemlerin ve biriken adedin sınırı ayrı. */
export const MAX_ENTRY = 2500;

export function matchingWeight(kg: number, quantity: number) {
  const units = Math.round(kg * 100_000);
  return units > 0 && units / 100_000 === kg && Math.round(units / 100) / 1000 === quantity;
}
export const MAX_UNIT_PRICE = 100_000_000; // 1.000.000 TL

export function toMilli(quantity: number): number {
  return Math.round(quantity * QTY_SCALE);
}

/** Adet geçerli mi: pozitif, en çok 3 ondalık, üst sınır altında. */
export function isValidQuantity(quantity: unknown): quantity is number {
  if (typeof quantity !== 'number' || !Number.isFinite(quantity)) return false;
  if (quantity <= 0 || quantity > MAX_QTY) return false;
  return Math.abs(toMilli(quantity) - quantity * QTY_SCALE) < 1e-6;
}

/** Veritabanındaki tutar alanının sınırı. */
export const MAX_AMOUNT = 2_147_483_647;

const SIGN: Record<string, string> = { TRY: '₺', EUR: '€', USD: '$', GBP: '£' };

/** Kasa yazılarındaki tutar: "1.250,00 ₺", "45,00 €"; işareti olmayan birim koduyla yazılır. */
export function moneyText(kurus: number, currency: string | null | undefined): string {
  const code = (currency ?? '').trim().toUpperCase() || 'TRY';
  return `${(kurus / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${SIGN[code] ?? code}`;
}

/** Kalem tutarı: adet × birim fiyat, yarım kuruş yukarı yuvarlanır (pozitif tutarlar). */
export function lineTotal(unitPrice: number, quantity: number): number {
  assertKurus(unitPrice, 'Birim fiyat');
  const milli = toMilli(quantity);
  // Tam sayı aritmetiği: (fiyat × binde adet + 500) / 1000.
  return Math.floor((unitPrice * milli + QTY_SCALE / 2) / QTY_SCALE);
}

/**
 * KDV dahil tutarın içindeki KDV. Oran on binde (1000 = %10).
 * kdv = brüt − brüt / (1 + oran), en yakın kuruşa yuvarlanır.
 */
export function vatOf(gross: number, rateBp: number): number {
  assertKurus(gross, 'Tutar', true);
  if (!Number.isInteger(rateBp) || rateBp < 0 || rateBp > 10_000) throw new Error(`KDV oranı geçersiz: ${rateBp}`);
  if (rateBp === 0 || gross === 0) return 0;
  const sign = gross < 0 ? -1 : 1;
  const g = Math.abs(gross);
  // net = g × 10000 / (10000 + oran); kdv = g − yuvarla(net).
  const net = Math.floor((g * 10_000 * 2 + (10_000 + rateBp)) / ((10_000 + rateBp) * 2));
  return sign * (g - net);
}

export interface MoneyLine {
  unitPrice: number;
  quantity: number;
  taxRateBp: number;
}

export interface Totals {
  total: number;
  taxTotal: number;
  /** Oran → (brüt, KDV): fişin KDV dökümü. */
  byRate: { rateBp: number; gross: number; tax: number }[];
}

export function totalsOf(lines: MoneyLine[]): Totals {
  const byRate = new Map<number, { gross: number; tax: number }>();
  let total = 0;
  let taxTotal = 0;
  for (const l of lines) {
    const gross = lineTotal(l.unitPrice, l.quantity);
    const tax = vatOf(gross, l.taxRateBp);
    total += gross;
    taxTotal += tax;
    const r = byRate.get(l.taxRateBp) ?? { gross: 0, tax: 0 };
    r.gross += gross;
    r.tax += tax;
    byRate.set(l.taxRateBp, r);
  }
  return {
    total,
    taxTotal,
    byRate: [...byRate.entries()].sort((a, b) => a[0] - b[0]).map(([rateBp, v]) => ({ rateBp, ...v })),
  };
}

/** Nakitte para üstü. Verilen tutar yetmiyorsa `null`. */
export function changeFor(due: number, tendered: number): number | null {
  assertKurus(due, 'Tutar', true);
  assertKurus(tendered, 'Verilen tutar', true);
  return tendered >= due ? tendered - due : null;
}

/**
 * Hızlı nakit düğmeleri: tam tutar ve onu karşılayan yuvarlak banknot
 * tutarları (5, 10, 20, 50, 100, 200 TL ve katları), küçükten büyüğe, en çok `max`.
 */
export function cashSuggestions(due: number, max = 4): number[] {
  if (due <= 0) return [];
  const out = new Set<number>([due]);
  for (const step of [500, 1000, 2000, 5000, 10_000, 20_000]) {
    const v = Math.ceil(due / step) * step;
    if (v > due) out.add(v);
    if (out.size >= max) break;
  }
  return [...out].sort((a, b) => a - b).slice(0, max);
}

function assertKurus(v: number, label: string, allowNegative = false) {
  if (!Number.isInteger(v) || (!allowNegative && v < 0) || Math.abs(v) > 100 * MAX_UNIT_PRICE * MAX_QTY) {
    throw new Error(`${label} kuruş cinsinden tam sayı olmalı: ${v}`);
  }
}

/**
 * POS-2: tutarı ağırlıklara oranla tam kuruşlara paylaştırır (set menü
 * fiyatının bileşenlere dağıtımı). Toplam her zaman `total`'a eşittir: önce
 * aşağı yuvarlanır, kalan kuruşlar en büyük kesirden başlayarak (eşitlikte
 * sondan) birer birer dağıtılır. Bütün ağırlıklar sıfırsa eşit paylaştırılır.
 */
export function allocate(total: number, weights: number[]): number[] {
  assertKurus(total, 'Tutar');
  if (!weights.length) return [];
  if (weights.some((w) => !Number.isFinite(w) || w < 0)) throw new Error('Ağırlıklar eksi olamaz.');
  const sum = weights.reduce((a, w) => a + w, 0);
  const ws = sum > 0 ? weights : weights.map(() => 1);
  const all = sum > 0 ? sum : weights.length;
  const raw = ws.map((w) => (total * w) / all);
  const out = raw.map((r) => Math.floor(r));
  let rest = total - out.reduce((a, v) => a + v, 0);
  const order = raw.map((r, i) => ({ i, frac: r - Math.floor(r) })).sort((a, b) => b.frac - a.frac || b.i - a.i);
  for (let k = 0; rest > 0; k = (k + 1) % order.length, rest--) out[order[k].i] += 1;
  return out;
}
