/**
 * Bu kez geç kalan müşteri (saf mantık): docs/sozlesme/gec-kalan-musteri.md.
 * Vade herkes için aynıdır, ödeme alışkanlığı değildir: her ay 40. günde ödeyen
 * firma vadeyi hep geçer, 10 günde ödeyen firma 25. günde hâlâ ödemediyse bir şey olmuştur.
 */

/** Alışkanlık sayılması için ödenmiş en az fatura ve bakılan en yeni fatura sayısı. */
export const MIN_SETTLED = 4;
const RECENT = 12;
/** Alışılmış günün üstüne tanınan süre: hafta sonu ve banka günü gecikme sayılmasın. */
const GRACE_DAYS = 7;
/** Ödemelerin beşte dördünün bittiği gün: arada bir geç ödeyene de haksızlık edilmez. */
const MOST = 0.8;

export interface SaleInvoice {
  id: string;
  documentNo: string;
  day: string;
  dueDate: string | null;
  /** Cariye borç yazılan tutar, bağlı onaylı iadeler düşülmüş. */
  total: number;
  /** Faturaya eşlenen onaylı tahsilatlar. */
  payments: { day: string; amount: number }[];
  /** Ödeme planında ya da açık itirazda: beklenen bir gecikmedir, sayılmaz. */
  excused: boolean;
}

export interface LatePayer {
  /** Ödenen faturalarda belge gününden son tahsilata kadar geçen günlerin ortancası. */
  usualDays: number;
  settled: number;
  /** Alışkanlığı aşan açık faturalar: en eskisi, sayısı ve kalan toplamı. */
  oldest: { id: string; documentNo: string; day: string; dueDate: string | null; daysOpen: number };
  count: number;
  amount: number;
}

/** Kuruş farkı: bu kadar kalanı olan fatura ödenmiştir, müşteri bunun için aranmaz. */
const ROUNDING = 100;

const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

/** Faturayı kapatan tahsilatın günü; kapanmadıysa boş. Tahsilat görmeden kapanan (tamamı iade) fatura alışkanlık göstermez. */
export function settledOn(i: SaleInvoice): string | null {
  let got = 0;
  for (const p of [...i.payments].sort((a, b) => a.day.localeCompare(b.day))) {
    got += p.amount;
    if (got > 0 && got >= i.total - ROUNDING) return p.day;
  }
  return null;
}

/** `receivable`: carinin güncel alacağı. Faturaya eşlenmeden yazılan tahsilat en eski faturadan düşülür. */
export function latePayer(invoices: SaleInvoice[], receivable: number, today: string): LatePayer | null {
  const sorted = [...invoices].sort((a, b) => a.day.localeCompare(b.day) || a.documentNo.localeCompare(b.documentNo));
  const closed: { day: string; days: number }[] = [];
  const open: { inv: SaleInvoice; left: number }[] = [];
  for (const inv of sorted) {
    if (inv.total <= 0) continue;
    const end = settledOn(inv);
    // Peşin alınan para faturadan önce yazılmış olabilir: sıfır gün.
    if (end) closed.push({ day: inv.day, days: Math.max(0, daysBetween(inv.day, end)) });
    else open.push({ inv, left: inv.total - inv.payments.reduce((a, p) => a + p.amount, 0) });
  }
  if (closed.length < MIN_SETTLED || !open.length) return null;
  const days = closed.slice(-RECENT).map((c) => c.days).sort((a, b) => a - b);
  const mid = days.length >> 1;
  const usualDays = days.length % 2 ? days[mid] : Math.round((days[mid - 1] + days[mid]) / 2);
  const limit = Math.max(usualDays + GRACE_DAYS, days[Math.ceil(days.length * MOST) - 1]);

  let credit = Math.max(0, open.reduce((a, o) => a + o.left, 0) - receivable);
  const late: { inv: SaleInvoice; left: number; daysOpen: number }[] = [];
  for (const o of open) {
    const used = Math.min(credit, o.left);
    credit -= used;
    const left = o.left - used;
    const daysOpen = daysBetween(o.inv.day, today);
    if (left > ROUNDING && !o.inv.excused && daysOpen > limit) late.push({ inv: o.inv, left, daysOpen });
  }
  if (!late.length) return null;
  const { inv, daysOpen } = late[0];
  return {
    usualDays,
    settled: days.length,
    oldest: { id: inv.id, documentNo: inv.documentNo, day: inv.day, dueDate: inv.dueDate, daysOpen },
    count: late.length,
    amount: late.reduce((a, l) => a + l.left, 0),
  };
}
