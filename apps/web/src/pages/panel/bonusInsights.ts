/**
 * Prim ekranının saf hesapları: dönem ilerlemesi, bu hızla dönem sonu tahmini,
 * üst kademeye / ödüle yakın olanlar, kademe dağılımı, sıralama. Tutarlar TL.
 * Asıl hesap sunucuda; tahmin yalnızca yol gösterir.
 */
import type { BonusMemberResult, BonusMetric, BonusResults, BonusTier } from '../../api/types';
import { bonusDay } from '../../lib/bonusDay';
import { t as translate, tx } from '../../i18n';

const DAY_MS = 86_400_000;
const dayNum = (d: string) => Math.round(Date.parse(`${d}T00:00:00Z`) / DAY_MS);

/** Dönemin geçen kısmı (0–1). Bugün sayılır; bitmiş dönem 1. */
export function periodElapsed(period: { start: string; end: string; ended: boolean }, today?: string): number {
  if (period.ended) return 1;
  const total = dayNum(period.end) - dayNum(period.start) + 1;
  const passed = dayNum(bonusDay(today)) - dayNum(period.start) + 1;
  if (total <= 0) return 1;
  return Math.max(0, Math.min(1, passed / total));
}

/** Sunucudaki kademe hesabının TL karşılığı (bonus.ts evaluateTiers). */
export function evaluateTiersTl(metric: BonusMetric, tiers: BonusTier[], value: number): { tierIndex: number; amount: number } {
  let idx = -1;
  for (let i = 0; i < tiers.length; i++) if (value >= tiers[i].min) idx = i;
  if (idx < 0 || value <= 0) return { tierIndex: idx, amount: 0 };
  const t = tiers[idx];
  const counted = t.max !== null ? Math.min(value, t.max) : value;
  const variable = metric === 'REVENUE' ? counted * (t.rate / 100) : counted * t.rate;
  return { tierIndex: idx, amount: Math.round((variable + t.fixed) * 100) / 100 };
}

export interface Projection {
  value: number;
  tierIndex: number;
  amount: number;
}

/**
 * Bu hızla dönem sonunda: bugüne kadarki değer, geçen gün oranına bölünür.
 * Dönemin ilk günlerinde (yüzde 15'ten az) tahmin verilmez; çok oynaktır.
 */
export function projectMember(m: Pick<BonusMemberResult, 'value'>, metric: BonusMetric, tiers: BonusTier[], elapsed: number): Projection | null {
  if (m.value === null || elapsed >= 1 || elapsed < 0.15) return null;
  const value = Math.round((m.value / elapsed) * 100) / 100;
  return { value, ...evaluateTiersTl(metric, tiers, value) };
}

/** Bir sonraki kademeye kalanı, eşiğin `pct` kadarından az olanlar; en yakın en üstte. */
export function nearNextTier(members: BonusMemberResult[], pct = 0.15): BonusMemberResult[] {
  return members
    .filter((m) => m.next && m.next.min > 0 && m.next.remaining > 0 && m.next.remaining / m.next.min <= pct)
    .sort((a, b) => a.next!.remaining / a.next!.min - b.next!.remaining / b.next!.min);
}

/** Bir sonraki ödüle kalan puanı, ödül eşiğinin `pct` kadarından az olanlar. */
export function nearReward(members: BonusMemberResult[], pct = 0.2): BonusMemberResult[] {
  return members
    .filter((m) => m.nextReward && m.nextReward.points > 0 && m.nextReward.remaining > 0 && m.nextReward.remaining / m.nextReward.points <= pct)
    .sort((a, b) => a.nextReward!.remaining / a.nextReward!.points - b.nextReward!.remaining / b.nextReward!.points);
}

/** Kademe başına kişi sayısı; "Kademe yok" en başta. */
export function tierDistribution(members: BonusMemberResult[], tiers: BonusTier[]): { label: string; count: number }[] {
  const counts = new Array(tiers.length + 1).fill(0) as number[];
  for (const m of members) counts[(m.tierIndex ?? -1) + 1] += 1;
  return counts.map((count, i) => ({ label: i === 0 ? translate('Kademe yok') : translate('{i}. kademe', { i }), count }));
}

export type BonusSort = 'amount' | 'value' | 'name';
export const BONUS_SORTS: { value: BonusSort; label: string }[] = [
  { value: 'amount', label: tx('En yüksek prim / puan') },
  { value: 'value', label: tx('En yüksek değer') },
  { value: 'name', label: tx('Ada göre') },
];

export function arrangeMembers(members: BonusMemberResult[], q: string, sort: BonusSort, kind: 'TARGET' | 'POINTS'): BonusMemberResult[] {
  const needle = q.trim().toLocaleLowerCase('tr');
  const list = needle ? members.filter((m) => `${m.name} ${m.roleName}`.toLocaleLowerCase('tr').includes(needle)) : [...members];
  const byName = (a: BonusMemberResult, b: BonusMemberResult) => a.name.localeCompare(b.name, 'tr');
  if (sort === 'name') return list.sort(byName);
  const key = (m: BonusMemberResult) => (sort === 'amount' && kind === 'TARGET' ? (m.amount ?? 0) : (m.value ?? 0));
  return list.sort((a, b) => key(b) - key(a) || byName(a, b));
}

/** Kişiye yazılan ciro priminde toplam primin, o ciroya oranı (%); değilse null. */
export function bonusShareOfSales(r: Pick<BonusResults, 'plan' | 'members' | 'totals'>): number | null {
  // Takım hedefinde herkese şubenin toplamı yazılır; toplamak ciroyu katlar.
  if (r.plan.kind !== 'TARGET' || r.plan.metric !== 'REVENUE' || r.plan.attribution !== 'SHIFT') return null;
  const sales = r.members.reduce((a, m) => a + (m.value ?? 0), 0);
  if (sales <= 0) return null;
  return Math.round(((r.totals.amount ?? 0) / sales) * 1000) / 10;
}
