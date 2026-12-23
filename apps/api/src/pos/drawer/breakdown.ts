import { currencyCode } from '../../sales/currency';

/** Türe göre alınan para: brüt ve başarılı iade ayrı. Satırların `gross - refunded` toplamı net tahsilattır. */
export interface PaymentBreakdown {
  currency: string;
  rows: { kind: string; name: string; gross: number; refunded: number }[];
}
interface Paid { kind: string; name: string; amount: number; currency: string | null }
interface Refunded { kind: string; name?: string; amount: number; status: string; currency: string | null }

/** Para alınmayan türler: ikram ya da indirimdir, fiş toplamına girmez. */
const UNCOLLECTED = ['UNPAID', 'STAFF_POINTS', 'LOYALTY'];

/**
 * Aynı dönem ve kapsamın ödemeleri ile iadeleri; bahşiş girmez. Birimler
 * karışıksa ya da bir iadenin birimi bilinmiyorsa boştur: farklı birimler toplanmaz.
 * Satışa dönüşmemiş adisyonun ödemesi işletmenin bugünkü birimindedir (`openCurrency`).
 */
export function paymentBreakdown(payments: Paid[], refunds: Refunded[], openCurrency: string, mixed = false): PaymentBreakdown | null {
  const paid = payments.filter(p => p.amount && !UNCOLLECTED.includes(p.kind));
  const back = refunds.filter(r => r.amount && r.status === 'SUCCESS' && !UNCOLLECTED.includes(r.kind));
  if (mixed || back.some(r => !r.currency)) return null;
  const units = new Set([...paid.map(p => p.currency || openCurrency), ...back.map(r => r.currency!)].map(currencyCode));
  if (units.size > 1) return null;
  const rows = new Map<string, PaymentBreakdown['rows'][number]>();
  const row = (kind: string, name: string) => {
    const key = JSON.stringify([kind, name]);
    if (!rows.has(key)) rows.set(key, { kind, name, gross: 0, refunded: 0 });
    return rows.get(key)!;
  };
  for (const p of paid) row(p.kind, p.name).gross += p.amount;
  // Adı yazılmamış eski iade, aynı türdeki ödemenin satırına düşer.
  for (const r of back) row(r.kind, r.name ?? paid.find(p => p.kind === r.kind)?.name ?? r.kind).refunded += r.amount;
  return { currency: [...units][0] ?? currencyCode(openCurrency), rows: [...rows.values()] };
}
