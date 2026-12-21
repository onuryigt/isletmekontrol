/**
 * cari2: ödeme ve tahsilatta iskonto. Tutarlar kuruştur.
 *
 * Carinin hesabından kapanan tutar = kasaya / bankaya giren (çıkan) tutar +
 * iskonto. Formdaki "İskonto oranı (%) ↔ İskonto tutarı ↔ Tahsil edilen
 * tutar" alanları birbirini bu hesaplarla günceller; oran seçilen açık
 * faturaların toplamına (taban) göre hesaplanır.
 */
import type { InvoiceCan } from '../../../lib/ledger';
import { t } from '../../../i18n';

/** Sunucunun belge yanıtına eklediği alanlar (bu ekip). */
export interface Cari2Fields {
  settlementDiscount?: number;
  closingTotal?: number;
  settlementDiscountCategoryName?: string | null;
  can: InvoiceCan & { moveBranch?: boolean };
}

export const discountOf = (i: { settlementDiscount?: number | null }) => Math.max(0, i.settlementDiscount ?? 0);
export const closingOf = (i: { grandTotal: number; settlementDiscount?: number | null }) => i.grandTotal + discountOf(i);

/** Yüzde (iki ondalık) → iskonto (kuruş, yarım yukarı); tabanı aşmaz. */
export function discountFromRate(base: number, ratePct: number): number {
  if (base <= 0 || !(ratePct > 0)) return 0;
  return Math.min(base, Math.round((base * Math.round(ratePct * 100)) / 10_000));
}

/** İskonto → yüzde (iki ondalık); taban yoksa null. */
export function rateFromDiscount(base: number, discount: number): number | null {
  if (base <= 0) return null;
  return Math.round((discount / base) * 10_000) / 100;
}

export interface SplitState {
  /** Kasaya / bankaya giren tutar (kuruş). */
  amount: number | null;
  /** İskonto (kuruş). */
  discount: number;
  /** Oran (%), taban varsa. */
  rate: number | null;
}

/**
 * Bir alan değişince diğer ikisini günceller. `base`: seçilen açık
 * faturaların toplamı (yoksa null; o zaman oran hesaplanmaz, iskonto ve tutar
 * bağımsızdır).
 */
export function updateSplit(field: 'rate' | 'discount' | 'amount', value: number | null, base: number | null, cur: SplitState): SplitState {
  const b = base !== null && base > 0 ? base : null;
  if (field === 'rate') {
    if (b === null) return { ...cur, rate: value };
    const discount = discountFromRate(b, value ?? 0);
    return { rate: value, discount, amount: b - discount };
  }
  if (field === 'discount') {
    const discount = Math.max(0, value ?? 0);
    if (b === null) return { ...cur, discount };
    return { discount, amount: Math.max(0, b - discount), rate: rateFromDiscount(b, discount) };
  }
  const amount = value;
  if (b === null || amount === null) return { ...cur, amount };
  const discount = Math.max(0, b - amount);
  return { amount, discount, rate: rateFromDiscount(b, discount) };
}

/** Form doğrulaması; hata yoksa null. */
export function splitError(s: { amount: number | null; discount: number; selectedOpen: number | null }): string | null {
  if (s.discount < 0) return t('İskonto eksi olamaz.');
  if (!s.discount) return null;
  if (s.amount === null || s.amount <= 0) return t('Tahsil edilen tutarı yazın.');
  if (s.selectedOpen !== null && s.amount + s.discount > s.selectedOpen) return t('Tutar ile iskontonun toplamı seçilen faturaların açık tutarını aşamaz.');
  return null;
}
