/**
 * Başabaş cironun saf kısmı (docs/sozlesme/basabas-ciro.md): masrafı çıkarmak
 * için ayda ne kadar ciro gerekir, bu gidişle hangi gün çıkar? Tutarlar kuruş.
 */
import { addDays } from '../common/clock';

/** Ciroyla artan gider, her ay aynı kalan gider, hesaba girmeyen (bir kerelik) gider. */
export const COST_BEHAVIORS = ['VARIABLE', 'FIXED', 'IGNORE'] as const;
export type CostBehavior = (typeof COST_BEHAVIORS)[number];

/** Satış durunca da süren hazır türler. Ötekiler ve işletmenin kendi türleri ciroyla artar sayılır. */
const FIXED_KEYS = new Set(['RENT', 'UTILITIES', 'TELECOM', 'STAFF', 'MAINTENANCE', 'MARKETING', 'ACCOUNTING']);

export const costBehaviorOf = (c: { costBehavior: string | null; systemKey: string | null }): CostBehavior =>
  COST_BEHAVIORS.find((b) => b === c.costBehavior) ?? (c.systemKey && FIXED_KEYS.has(c.systemKey) ? 'FIXED' : 'VARIABLE');

/** Satışı ayın ilk günlerinde başlayan ay tam sayılır; daha geç başladıysa örnek olmaz. */
export const opensWithMonth = (opened: string) => Number(opened.slice(8)) <= 5;

interface Spent { month: string; branchId: string; categoryId: string; amount: number }

/**
 * Elle yazılan kira sabit maliyete geçirilince iki kez sayılmasın: bu ay vadesi
 * olan sabit maliyetin ilk ayından önceki aylarda, aynı şube ve türün elle
 * gideri en çok o tutar kadar düşülür. `spent` ay → tür → kalan, `moved` ay → düşülen.
 */
export function movedToFixed(expenses: Spent[], due: { since: string; branchId: string; categoryId: string; amount: number }[]) {
  const spent = new Map<string, Map<string, number>>();
  const moved = new Map<string, number>();
  const rows = new Map<string, Spent>();
  for (const e of expenses) {
    const k = `${e.month}|${e.branchId}|${e.categoryId}`;
    rows.set(k, { ...e, amount: (rows.get(k)?.amount ?? 0) + e.amount });
  }
  for (const e of rows.values()) {
    const now = due.reduce((a, d) => a + (d.branchId === e.branchId && d.categoryId === e.categoryId && e.month < d.since ? d.amount : 0), 0);
    const cut = Math.max(0, Math.min(e.amount, now));
    if (cut) moved.set(e.month, (moved.get(e.month) ?? 0) + cut);
    const row = spent.get(e.month) ?? new Map<string, number>();
    row.set(e.categoryId, (row.get(e.categoryId) ?? 0) + e.amount - cut);
    spent.set(e.month, row);
  }
  return { spent, moved };
}

export interface BreakEvenInput {
  /** Ayın son günü ve bugün. */
  monthEnd: string;
  today: string;
  /** Gün → ciro; ayın başından ve son 28 günden bugüne. */
  revenue: Map<string, number>;
  /** Örnek aylarda ciro ve onunla artan gider. */
  basisRevenue: number;
  basisVariable: number;
  /** Bu ayın sabit yükü. */
  fixed: number;
}

export interface BreakEven {
  /** 100 birim cirodan ciroyla artan gidere giden (bir ondalık). */
  variablePct: number;
  breakEven: number;
  /** Bugün dahil kalan gün ve bu günlerde günde gereken ciro; masraf dünden önce çıktıysa 0. */
  daysLeft: number;
  perDay: number;
  /** Son dört haftada günde ortalama ciro; yeni açılmışsa ilk satıştan beri. */
  pace: number;
  /** Masrafın çıktığı gün; `reached` değilse tahmin. Bu ay çıkmıyorsa boş. */
  day: string | null;
  reached: boolean;
  /** Bu gidişle ay sonu. */
  projected: { revenue: number; profit: number };
}

const PACE_WEEKS = 4;

/** Ciro arttıkça gider de aynı ölçüde ya da daha çok artıyorsa masraf hiçbir ciroda çıkmaz: null. */
export function breakEvenOf(i: BreakEvenInput): BreakEven | null {
  const keep = 1 - i.basisVariable / i.basisRevenue;
  if (!(keep > 0)) return null;
  const breakEven = Math.ceil(i.fixed / keep);
  const at = (day: string) => i.revenue.get(day) ?? 0;
  // Yeni açılan yerin satışsız günleri ortalamayı düşürmesin: sayım ilk ciro gününden başlar.
  const opened = [...i.revenue].filter(([, v]) => v > 0).map(([d]) => d).sort()[0] ?? i.today;
  const past = (days: string[]) => {
    const open = days.filter((d) => d >= opened);
    return open.length ? open.reduce((a, d) => a + at(d), 0) / open.length : null;
  };
  const pace = past(Array.from({ length: 7 * PACE_WEEKS }, (_, n) => addDays(i.today, -n - 1))) ?? 0;
  // Kafenin cumartesisi salısına benzemez: her günün beklentisi son dört haftanın aynı günüdür.
  const usual = (day: string) => {
    let back = day;
    while (back >= i.today) back = addDays(back, -7);
    return past(Array.from({ length: PACE_WEEKS }, (_, w) => addDays(back, -7 * w))) ?? pace;
  };
  let total = 0;
  let before = 0;
  let day: string | null = null;
  let reached = false;
  let daysLeft = 0;
  for (let d = `${i.today.slice(0, 8)}01`; d <= i.monthEnd; d = addDays(d, 1)) {
    if (d < i.today) before += at(d);
    else daysLeft++;
    // Bugün şimdiden masrafı çıkardıysa çıkmıştır; kalan saatlerin tahmini bunu belirlemez.
    if (d === i.today && day === null && total + at(d) >= breakEven) [day, reached] = [d, true];
    total += d < i.today ? at(d) : d === i.today ? Math.max(at(d), usual(d)) : usual(d);
    if (day === null && total >= breakEven) [day, reached] = [d, d < i.today];
  }
  const revenue = Math.round(total);
  return {
    variablePct: Math.round((1 - keep) * 1000) / 10,
    breakEven,
    daysLeft,
    perDay: Math.max(0, Math.ceil((breakEven - before) / daysLeft)),
    pace: Math.round(pace),
    day,
    reached,
    projected: { revenue, profit: Math.round(revenue * keep) - i.fixed },
  };
}
