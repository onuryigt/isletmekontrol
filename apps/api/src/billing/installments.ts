/**
 * Abonelik ödemesinde taksit seçenekleri. Taksit yalnız yıllık ödemede ve
 * sağlayıcının barındırılan ödeme sayfasında sunulur; kart sahibi taksidi o
 * sayfada seçer. Vade farkını kart bankası belirler: burada yalnız vade
 * farksız yaklaşık taksit tutarı gösterilir, gerçek tutar ödeme sayfasındadır.
 *
 * Yapılandırma: BILLING_INSTALLMENTS="2,3,6" (boş ya da yoksa taksit kapalı).
 * Tek çekim (1) her zaman ilk seçenektir. İzin verilen değerler sağlayıcının
 * kabul ettikleridir: 2, 3, 6, 9, 12.
 */
import type { BillingPeriodKey } from './pricing';

export const ALLOWED_INSTALLMENTS = [2, 3, 6, 9, 12] as const;
/** Taksit için en düşük toplam (kuruş): küçük tutarlarda taksit sunulmaz. */
export const INSTALLMENT_MIN_TOTAL_KURUS = 100_000;

export function configuredInstallments(raw = process.env.BILLING_INSTALLMENTS): number[] {
  if (!raw) return [];
  const out = new Set<number>();
  for (const part of raw.split(',')) {
    const n = Number(part.trim());
    if ((ALLOWED_INSTALLMENTS as readonly number[]).includes(n)) out.add(n);
  }
  return [...out].sort((a, b) => a - b);
}

/** Ödeme sayfasına gidecek seçenek listesi; 1 her zaman başta. */
export function installmentsFor(period: BillingPeriodKey, totalKurus: number, configured = configuredInstallments()): number[] {
  if (period !== 'YEARLY' || totalKurus < INSTALLMENT_MIN_TOTAL_KURUS || !configured.length) return [1];
  return [1, ...configured];
}

export interface InstallmentPreview {
  count: number;
  /** Vade farksız yaklaşık taksit (kuruş); son taksit kuruş farkını taşır. */
  perInstallmentKurus: number;
}

export function installmentPreview(period: BillingPeriodKey, totalKurus: number, configured = configuredInstallments()): InstallmentPreview[] {
  return installmentsFor(period, totalKurus, configured)
    .filter((n) => n > 1)
    .map((count) => ({ count, perInstallmentKurus: Math.ceil(totalKurus / count) }));
}
