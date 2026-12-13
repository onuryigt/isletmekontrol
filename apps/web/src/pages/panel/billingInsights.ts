/** Abonelik ekranı için saf hesaplar (derinlik turu): dönem ilerlemesi, şube kullanımı, ödeme özeti. */
import type { BillingOverview, Payment } from '../../api/types';

const DAY = 86_400_000;
const money = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY' });

export interface PeriodProgress {
  total: number;
  elapsed: number;
  left: number;
}

/** Ücretli dönemin kaçıncı günündeyiz; dönem henüz başlamadıysa (deneme sürerken) null. */
export function periodProgress(s: { currentPeriodStart: string; currentPeriodEnd: string }, now: Date): PeriodProgress | null {
  const start = new Date(s.currentPeriodStart).getTime();
  const end = new Date(s.currentPeriodEnd).getTime();
  if (now.getTime() < start || end <= start) return null;
  const total = Math.max(1, Math.round((end - start) / DAY));
  const left = Math.max(0, Math.ceil((end - now.getTime()) / DAY));
  return { total, elapsed: Math.min(total, total - left), left };
}

/** "Dönemin 18. günü · yenilemeye 12 gün"; iptal edilmişse "bitişe". */
export function periodText(p: PeriodProgress, cancelling: boolean): string {
  const day = Math.max(1, p.elapsed);
  const tail = p.left === 0 ? (cancelling ? 'bugün sona eriyor' : 'yenileme bugün') : `${cancelling ? 'bitişe' : 'yenilemeye'} ${p.left} gün`;
  return `Dönemin ${day}. günü · ${tail}`;
}

/** Şube hakkının ne kadarının kullanıldığı; sınırsızsa null. */
export function branchUsageText(b: BillingOverview['branches']): string | null {
  if (b.limit === null) return null;
  const free = b.limit - b.active;
  if (free > 0) return `${free} şube hakkınız boşta.`;
  if (free === 0) return 'Şube hakkınızın hepsi kullanılıyor; yeni şube eklemek için şube sayısını artırmanız gerekir.';
  return `Etkin şube sayısı hakkınızı ${-free} şube aşıyor.`;
}

const paid = (p: Payment) => p.kind !== 'CARD_UPDATE';

/** "2026 yılında 3 ödeme, toplam 4.752,00 ₺ (KDV dahil)." + son 90 günde alınamayan ödemeler + bekleyen faturalar. */
export function paymentsSummary(payments: Payment[], now: Date): string[] {
  const year = now.getFullYear();
  const thisYear = payments.filter((p) => paid(p) && p.status === 'SUCCEEDED' && new Date(p.createdAt).getFullYear() === year);
  const out: string[] = [];
  if (thisYear.length) {
    const sum = thisYear.reduce((a, p) => a + p.totalKurus, 0);
    out.push(`${year} yılında ${thisYear.length} ödeme, toplam ${money.format(sum / 100)} (KDV dahil).`);
  }
  const failed = payments.filter((p) => paid(p) && p.status === 'FAILED' && now.getTime() - new Date(p.createdAt).getTime() <= 90 * DAY).length;
  if (failed) out.push(`Son 90 günde ${failed} ödeme alınamadı.`);
  const waiting = payments.filter((p) => paid(p) && p.status === 'SUCCEEDED' && p.invoice && p.invoice.status !== 'ISSUED').length;
  if (waiting) out.push(`${waiting} ödemenin faturası henüz kesilmedi.`);
  return out;
}
