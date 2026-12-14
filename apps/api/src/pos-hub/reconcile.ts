/**
 * Mutabakat kuralları (34. aşama, saf mantık).
 *
 * - Fiş: ödemelerin toplamı fiş toplamını, ya da kalemlerin toplamı (indirim
 *   düşülmüş ya da düşülmemiş) fiş toplamını kabul edilen farktan fazla
 *   tutmuyorsa fiş "tutarı hatalı" sayılır (Kardo'daki "tutar hatalı
 *   adisyonlar"ın karşılığı). Ödeme ya da kalem gönderilmemişse o kontrol
 *   yapılmaz: eksik bilgi hata sayılmaz.
 * - Gün: kasanın gün sonu (Z) toplamı ile bizim o iş günü için topladığımız
 *   net satış (satış − iade, iptaller hariç) arasındaki fark kabul edilen
 *   farkı aşıyorsa gün "Z tutmuyor" olur.
 */

export type ReceiptIssue = 'PAYMENTS' | 'ITEMS';

export interface ReceiptForCheck {
  status: string;
  total: number;
  discountTotal: number;
  /** POS-5: servis ücreti fiş toplamına dahildir, kalemlerde yoktur (satır toplamına eklenir). */
  serviceCharge?: number;
  items: { total: number }[];
  payments: { amount: number }[];
}

export function receiptIssues(r: ReceiptForCheck, tolerance: number): ReceiptIssue[] {
  if (r.status !== 'COMPLETED') return [];
  const out: ReceiptIssue[] = [];
  if (r.payments.length) {
    const paid = r.payments.reduce((a, p) => a + p.amount, 0);
    if (Math.abs(paid - r.total) > tolerance) out.push('PAYMENTS');
  }
  if (r.items.length) {
    const lines = r.items.reduce((a, i) => a + i.total, 0) + (r.serviceCharge ?? 0);
    if (Math.abs(lines - r.total) > tolerance && Math.abs(lines - r.discountTotal - r.total) > tolerance) out.push('ITEMS');
  }
  return out;
}

export const ISSUE_LABEL: Record<ReceiptIssue, string> = {
  PAYMENTS: 'Ödemeler fiş toplamını tutmuyor',
  ITEMS: 'Kalemler fiş toplamını tutmuyor',
};

export type DayCloseStatus = 'OK' | 'MISMATCH';

export function dayCloseStatus(zTotal: number, ours: number, tolerance: number): { status: DayCloseStatus; diff: number } {
  const diff = ours - zTotal;
  return { status: Math.abs(diff) > tolerance ? 'MISMATCH' : 'OK', diff };
}

/** TL metni (bildirim ve işlem kaydı için). */
export function tl(kurus: number): string {
  const sign = kurus < 0 ? '-' : '';
  const v = Math.abs(kurus) / 100;
  return `${sign}${v.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} TL`;
}
