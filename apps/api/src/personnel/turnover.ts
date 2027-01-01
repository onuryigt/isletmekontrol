/**
 * İşten ayrılma oranı ve nedenleri (saf mantık; docs/sozlesme/isten-ayrilma.md).
 * Oran: dönemde ayrılan kişi / dönemin ortalama kişi sayısı. Ortalama, döneme
 * eşit aralıkla yayılmış 13 günde çalışan kişi sayısından bulunur.
 */
import { addDays } from '../common/clock';

/** Bir yıllık dönem, bugün dahil. */
export const WINDOW_DAYS = 365;
/** İlk aylarda ayrılma sınırı (gün). */
export const EARLY_DAYS = 90;
/** Oran ancak bu kadar kişilik ekipte ve bu kadar uzun kayıtta söylenir; altında bir kişi bile oranı çok oynatır. */
export const MIN_AVERAGE = 5;
export const MIN_SPAN_DAYS = 180;
const POINTS = 12;
const DAY_MS = 86_400_000;

export interface TurnoverPerson {
  hiredOn: string | null;
  /** İşe giriş günü boşsa kişinin sisteme eklendiği gün. */
  addedOn: string;
  leftOn: string | null;
  reason: string | null;
  branchIds: string[];
}

const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);
/** Ayrıldığı gün hâlâ çalışıyor sayılır. */
const worksOn = (p: TurnoverPerson, day: string) => (p.hiredOn ?? p.addedOn) <= day && (p.leftOn === null || p.leftOn >= day);

export function turnoverOf(people: TurnoverPerson[], from: string, to: string) {
  const span = daysBetween(from, to);
  const days = Array.from({ length: POINTS + 1 }, (_, i) => addDays(from, Math.round((span * i) / POINTS)));
  const average = days.reduce((sum, d) => sum + people.filter((p) => worksOn(p, d)).length, 0) / days.length;
  const left = people.filter((p) => p.leftOn !== null && p.leftOn >= from && p.leftOn <= to);
  const reasons = new Map<string, number>();
  const stay = { early: 0, firstYear: 0, longer: 0, unknown: 0 };
  for (const p of left) {
    reasons.set(p.reason ?? 'OTHER', (reasons.get(p.reason ?? 'OTHER') ?? 0) + 1);
    const worked = p.hiredOn && p.hiredOn <= p.leftOn! ? daysBetween(p.hiredOn, p.leftOn!) : null;
    if (worked === null) stay.unknown += 1;
    else if (worked < EARLY_DAYS) stay.early += 1;
    else if (worked < 365) stay.firstYear += 1;
    else stay.longer += 1;
  }
  return {
    left: left.length,
    hired: people.filter((p) => p.hiredOn !== null && p.hiredOn >= from && p.hiredOn <= to).length,
    average: Math.round(average * 10) / 10,
    rate: average >= MIN_AVERAGE && span + 1 >= MIN_SPAN_DAYS ? Math.round((left.length / average) * 1000) / 10 : null,
    reasons: [...reasons].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason)),
    stay,
  };
}

/**
 * Son bir yıl ve ondan önceki yıl. Hesap daha yeniyse dönem ilk kişinin
 * eklendiği günden başlar; önceki yıl ancak personel
 * kaydı (`staffSince`) o yılın tamamını kapsıyorsa verilir.
 */
export function turnoverReport(people: TurnoverPerson[], firstDay: string | null, today: string, staffSince = firstDay) {
  const yearAgo = addDays(today, 1 - WINDOW_DAYS);
  const from = firstDay && firstDay > yearAgo ? firstDay : yearAgo;
  const beforeFrom = addDays(yearAgo, -WINDOW_DAYS);
  return {
    from,
    to: today,
    months: Math.max(1, Math.min(12, Math.round((daysBetween(from, today) + 1) / (WINDOW_DAYS / 12)))),
    ...turnoverOf(people, from, today),
    previous: staffSince && staffSince <= beforeFrom ? (({ left, rate }) => ({ left, rate }))(turnoverOf(people, beforeFrom, addDays(yearAgo, -1))) : null,
  };
}
