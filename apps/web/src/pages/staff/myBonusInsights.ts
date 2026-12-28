/** Primim: dönemin kalan günü, bu hızla dönem sonu tahmini, önceki dönemlerin toplamı. */
import type { MyBonusPeriod, MyBonusPlan } from '../../api/types';
import { bonusDay } from '../../lib/bonusDay';
import { fmtMetric, fmtNum, fmtTl } from '../../lib/bonus';
import { t } from '../../i18n';

const DAY = 86_400_000;
const utc = (d: string) => Date.parse(`${d}T00:00:00Z`);

/** Dönemin toplam, geçen (bugün dahil) ve kalan gün sayısı. */
export function periodDays(p: Pick<MyBonusPeriod, 'periodStart' | 'periodEnd'>, today?: string) {
  const total = Math.round((utc(p.periodEnd) - utc(p.periodStart)) / DAY) + 1;
  const elapsed = Math.max(0, Math.min(total, Math.round((utc(bonusDay(today)) - utc(p.periodStart)) / DAY) + 1));
  return { total, elapsed, left: total - elapsed };
}

/**
 * Süren dönem için: kalan gün, bu hızla dönem sonunda varılacak değer ve
 * bir sonraki hedefe günde ne gerektiği. Dönem bittiyse ya da veri yoksa null.
 */
export function paceLines(plan: MyBonusPlan, today = plan.businessToday): string[] | null {
  const c = plan.current;
  if (c.ended || c.salesUnavailable || c.value === null) return null;
  const { total, elapsed, left } = periodDays(c, today);
  if (elapsed <= 0 || elapsed > total) return null;
  const lines = [left === 0 ? t('Dönemin son günü.') : t('Dönemin bitmesine {left} gün var.', { left })];
  if (left === 0 || elapsed < 2) return lines;
  const projected = (c.value / elapsed) * total;
  if (plan.kind === 'TARGET') {
    const metric = plan.metric ?? 'REVENUE';
    const reach = plan.tiers.reduce((best, t, i) => (projected >= t.min ? i : best), -1);
    const value = fmtMetric(metric, Math.round(projected));
    lines.push(reach >= 0 ? t('Bu hızla dönem sonunda yaklaşık {deger}, yani {kademe}. kademe.', { deger: value, kademe: reach + 1 }) : t('Bu hızla dönem sonunda yaklaşık {deger}.', { deger: value }));
    if (c.next) lines.push(t('{kademe}. kademe için kalan günlerde günde ortalama {deger} gerekiyor.', { kademe: c.next.index + 1, deger: fmtMetric(metric, Math.ceil(c.next.remaining / left)) }));
  } else {
    const reward = [...plan.rewards].sort((a, b) => b.points - a.points).find((r) => projected >= r.points);
    lines.push(reward ? t('Bu hızla dönem sonunda yaklaşık {n} puan; {odul} ödülüne yetiyor.', { n: fmtNum(Math.round(projected)), odul: reward.label }) : t('Bu hızla dönem sonunda yaklaşık {n} puan.', { n: fmtNum(Math.round(projected)) }));
    if (c.nextReward) lines.push(t('{label} için günde ortalama {n} puan gerekiyor.', { label: c.nextReward.label, n: fmtNum(Math.ceil(c.nextReward.remaining / left)) }));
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
    const parts = [t('Son {n} dönemin {withBonus} tanesinde prim kazandınız', { n: h.length, withBonus })];
    if (paid) parts.push(t('toplam {tutar} ödendi', { tutar: fmtTl(paid) }));
    if (unpaid) parts.push(t('{tutar} ödenmeyi bekliyor', { tutar: fmtTl(unpaid) }));
    return `${parts.join('; ')}.`;
  }
  const rewards = h.flatMap((p) => p.rewardsEarned ?? []);
  const waiting = rewards.filter((r) => !r.given).length;
  return rewards.length
    ? waiting
      ? t('Son {n} dönemde {odul} ödül kazandınız; {bekleyen} tanesi henüz verilmedi.', { n: h.length, odul: rewards.length, bekleyen: waiting })
      : t('Son {n} dönemde {odul} ödül kazandınız.', { n: h.length, odul: rewards.length })
    : t('Son {n} dönemde ödül kazanılmadı.', { n: h.length });
}
