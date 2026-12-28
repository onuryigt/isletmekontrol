/**
 * Sonraki fatura önizlemesi (saf mantık): yenileme gününde kayıtlı karttan
 * çekilecek tutarın kalem kalem dökümü (temel ücret, ek paketler, KDV),
 * bekleyen değişikliklerin (şube sayısı, ek paketler, dönem) etkisi, bir
 * önceki abonelik ödemesine göre fark ve bu dönemde yapılan tek seferlik
 * ödemeler (yapay zekâ kredisi paketi, dönem farkı). Tek seferlik ödemeler
 * sonraki faturaya eklenmez; karttan ne zaman ne çekileceğini tek kartta
 * görmek için ayrı satırda gösterilir.
 */
import type { ModuleKey } from '../modules/modules';
import type { Quote } from './pricing';

export interface NextInvoiceLine {
  key: 'BASE' | 'FREE' | ModuleKey;
  label: string;
  netKurus: number;
}

export interface NextInvoicePayment {
  kind: string;
  status: string;
  totalKurus: number;
  createdAt: Date;
}

export interface NextInvoiceSubscription {
  branchLimit: number;
  period: string;
  modules: readonly string[];
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
}

export interface NextInvoice {
  dueAt: string;
  lines: NextInvoiceLine[];
  netKurus: number;
  taxKurus: number;
  totalKurus: number;
  vatPercent: number;
  /** Yenilemeyle gelen değişiklikler (insan okur). */
  changes: string[];
  /** En son başarılı abonelik ödemesi (ilk ödeme ya da yenileme); yoksa null. */
  previousTotalKurus: number | null;
  /** Bu dönemde yapılan tek seferlik ödemeler: sonraki faturaya eklenmez. */
  oneOff: { aiCreditsKurus: number; upgradesKurus: number };
}

const PERIOD_TEXT: Record<string, string> = { MONTHLY: 'aylık', YEARLY: 'yıllık' };

export function nextInvoicePreview(
  { discountKurus = 0, ...q }: Quote & { discountKurus?: number },
  sub: NextInvoiceSubscription,
  payments: readonly NextInvoicePayment[],
  labelOf: (key: ModuleKey) => string,
): NextInvoice {
  // Dönemin ücretli ay sayısı (yıllıkta bedava aylar düşülmüş olarak).
  const months = q.monthlyNetKurus > 0 ? Math.round((q.netKurus + discountKurus) / q.monthlyNetKurus) : 1;
  const lines: NextInvoiceLine[] = [
    { key: 'BASE', label: `Temel ücret (${q.branches} şube)`, netKurus: q.baseMonthlyNetKurus * months },
    ...q.moduleLines.map((m) => ({ key: m.key, label: labelOf(m.key), netKurus: m.monthlyNetKurus * months })),
  ];
  // Yuvarlama farkı olursa kalemlerin toplamı yine tutara eşit kalsın.
  const diff = q.netKurus + discountKurus - lines.reduce((s, l) => s + l.netKurus, 0);
  if (diff !== 0) lines[0] = { ...lines[0], netKurus: lines[0].netKurus + diff };
  if (discountKurus > 0) lines.push({ key: 'FREE', label: 'Ücretsiz süre', netKurus: -discountKurus });

  const changes: string[] = [];
  if (q.branches !== sub.branchLimit) changes.push(`Şube sayısı ${sub.branchLimit} → ${q.branches}`);
  if (q.period !== sub.period) changes.push(`Ödeme dönemi ${PERIOD_TEXT[sub.period] ?? sub.period} → ${PERIOD_TEXT[q.period] ?? q.period}`);
  const added = q.modules.filter((m) => !sub.modules.includes(m));
  const removed = sub.modules.filter((m) => !q.modules.includes(m as ModuleKey));
  if (added.length) changes.push(`Eklenecek paket: ${added.map(labelOf).join(', ')}`);
  if (removed.length) changes.push(`Çıkacak paket: ${removed.map((m) => labelOf(m as ModuleKey)).join(', ')}`);

  const ok = payments.filter((p) => p.status === 'SUCCEEDED');
  const previous = ok
    .filter((p) => p.kind === 'NEW' || p.kind === 'RENEWAL')
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
  const inPeriod = ok.filter((p) => p.createdAt >= sub.currentPeriodStart && p.createdAt < sub.currentPeriodEnd);
  const sum = (kind: string) => inPeriod.filter((p) => p.kind === kind).reduce((s, p) => s + p.totalKurus, 0);

  return {
    dueAt: sub.currentPeriodEnd.toISOString(),
    lines,
    netKurus: q.netKurus,
    taxKurus: q.taxKurus,
    totalKurus: q.totalKurus,
    vatPercent: q.vatPercent,
    changes,
    previousTotalKurus: previous?.totalKurus ?? null,
    oneOff: { aiCreditsKurus: sum('AI_CREDITS'), upgradesKurus: sum('UPGRADE') },
  };
}
