/** Primim: dönemin kalan günü, bu hızla dönem sonu tahmini, önceki dönemlerin toplamı. */
import type { MyBonusPeriod, MyBonusPlan } from '../../api/types';
import { dayKey } from '../../lib/format';
import { fmtMetric, fmtNum, fmtTl } from '../../lib/bonus';

const DAY = 86_400_000;
const utc = (d: string) => Date.parse(`${d}T00:00:00Z`);

/** Dönemin toplam, geçen (bugün dahil) ve kalan gün sayısı. */
export function periodDays(p: Pick<MyBonusPeriod, 'periodStart' | 'periodEnd'>, today = dayKey(new Date())) {
  const total = Math.round((utc(p.periodEnd) - utc(p.periodStart)) / DAY) + 1;
  const elapsed = Math.max(0, Math.min(total, Math.round((utc(today) - utc(p.periodStart)) / DAY) + 1));
  return { total, elapsed, left: total - elapsed };
}

/**
 * Süren dönem için: kalan gün, bu hızla dönem sonunda varılacak değer ve
 * bir sonraki hedefe günde ne gerektiği. Dönem bittiyse ya da veri yoksa null.
 */
export function paceLines(plan: MyBonusPlan, today = dayKey(new Date())): string[] | null {
  const c = plan.current;
  if (c.ended || c.salesUnavailable || c.value === null) return null;
  const { total, elapsed, left } = periodDays(c, today);
  if (elapsed <= 0 || elapsed > total) return null;
  const lines = [left === 0 ? 'Dönemin son günü.' : `Dönemin bitmesine ${left} gün var.`];
  if (left === 0 || elapsed < 2) return lines;
  const projected = (c.value / elapsed) * total;
  if (plan.kind === 'TARGET') {
    const metric = plan.metric ?? 'REVENUE';
    const reach = plan.tiers.reduce((best, t, i) => (projected >= t.min ? i : best), -1);
    const tierText = reach >= 0 ? `, yani ${reach + 1}. kademe` : '';
    lines.push(`Bu hızla dönem sonunda yaklaşık ${fmtMetric(metric, Math.round(projected))}${tierText}.`);
    if (c.next) lines.push(`${c.next.index + 1}. kademe için kalan günlerde günde ortalama ${fmtMetric(metric, Math.ceil(c.next.remaining / left))} gerekiyor.`);
  } else {
    const reward = [...plan.rewards].sort((a, b) => b.points - a.points).find((r) => projected >= r.points);
    lines.push(`Bu hızla dönem sonunda yaklaşık ${fmtNum(Math.round(projected))} puan${reward ? `; ${reward.label} ödülüne yetiyor` : ''}.`);
    if (c.nextReward) lines.push(`${c.nextReward.label} için günde ortalama ${fmtNum(Math.ceil(c.nextReward.remaining / left))} puan gerekiyor.`);
  }
  return lines;
}

/** Önceki dönemlerin tek cümlelik toplamı. */
export function historySummary(plan: MyBonusPlan): string | null {
  const h = plan.history;
  if (h.length === 0) return null;
  if (plan.kind === 'TARGET') {
    const paid = h.reduce((a, p) => a + (p.status === 'PAID' ? (p.paidAmount ?? 0) : 0), 0);
    const unpaid = h.reduce((a, p) => a + (p.status === 'UNPAID' ? (p.amount ?? 0) : 0), 0);
    const withBonus = h.filter((p) => p.status === 'PAID' || p.status === 'UNPAID').length;
    const parts = [`Son ${h.length} dönemin ${withBonus} tanesinde prim kazandınız`];
    if (paid) parts.push(`toplam ${fmtTl(paid)} ödendi`);
    if (unpaid) parts.push(`${fmtTl(unpaid)} ödenmeyi bekliyor`);
    return `${parts.join('; ')}.`;
  }
  const rewards = h.flatMap((p) => p.rewardsEarned ?? []);
  const waiting = rewards.filter((r) => !r.given).length;
  return rewards.length
    ? `Son ${h.length} dönemde ${rewards.length} ödül kazandınız${waiting ? `; ${waiting} tanesi henüz verilmedi` : ''}.`
    : `Son ${h.length} dönemde ödül kazanılmadı.`;
}
