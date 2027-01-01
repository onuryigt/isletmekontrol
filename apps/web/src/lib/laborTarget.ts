/**
 * Vardiya haftası personel maliyeti hedefine uyuyor mu
 * (docs/sozlesme/personel-maliyeti-hedefi.md). Yalnız planı yazılmış ve geçmiş
 * satışı olan günler kıyaslanır: boş gün oranı düşük, geçmişsiz gün yüksek gösterir.
 */
import type { ShiftWeekSummary } from '../api/types';

const MIN_BASIS_DAYS = 2;

export interface LaborTargetWeek {
  target: number;
  /** Kıyaslanan gün sayısı. */
  days: number;
  ratio: number;
  cost: number;
  /** Beklenen ciroya göre hedefin izin verdiği en yüksek maliyet. */
  allowed: number;
  over: boolean;
  /** Hedefe inmek için azaltılacak saat, haftanın ortalama saat maliyetiyle; ücreti eksik kişi varsa ya da kalan günlerin saati yetmiyorsa null. */
  overHours: number | null;
  /** Hedefi aşan günler, taşan tutarı çok olandan; hafta sürüyorsa yalnız bugün ve sonrası, çünkü geçen gün değiştirilemez. */
  overDays: { date: string; ratio: number }[];
}

export function laborTargetWeek(s: ShiftWeekSummary, today: string): LaborTargetWeek | null {
  const target = s.laborTargetPct;
  if (!target) return null;
  const days = s.days.filter((d) => d.plannedMinutes > 0 && d.basisDays >= MIN_BASIS_DAYS && (d.expectedNet ?? 0) > 0 && d.plannedCost !== null);
  const sum = (f: (d: (typeof days)[number]) => number) => days.reduce((a, d) => a + f(d), 0);
  const cost = sum((d) => d.plannedCost!);
  const net = sum((d) => d.expectedNet!);
  if (!cost) return null;
  const limit = (n: number) => Math.round((n * target) / 100);
  const allowed = limit(net);
  const over = cost > allowed;
  const left = days.filter((d) => d.date >= today);
  // Gece vardiyasının saati başladığı güne, maliyeti bölünerek iki güne yazılır: saat maliyeti haftanın tamamından bulunur.
  const perHour = s.days.reduce((a, d) => a + (d.plannedCost ?? 0), 0) / (s.days.reduce((a, d) => a + d.plannedMinutes, 0) / 60);
  const hours = over ? Math.ceil((cost - allowed) / perHour) : 0;
  const leftHours = left.reduce((a, d) => a + d.plannedMinutes, 0) / 60;
  return {
    target,
    days: days.length,
    ratio: (cost / net) * 100,
    cost,
    allowed,
    over,
    overHours: over && !s.missingRates.length && hours <= leftHours ? hours : null,
    overDays: (left.length ? left : days)
      .filter((d) => d.plannedCost! > limit(d.expectedNet!))
      .sort((a, b) => b.plannedCost! - limit(b.expectedNet!) - (a.plannedCost! - limit(a.expectedNet!)))
      .map((d) => ({ date: d.date, ratio: (d.plannedCost! / d.expectedNet!) * 100 })),
  };
}
