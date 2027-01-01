/**
 * Parçalamada olağandan çok fire (saf mantık; docs/sozlesme/parcalama.md): aynı
 * üründen aynı parçalar çıkarken firesi şubenin alıştığından belirgin çok olan
 * kayıtlar ve aynı işi öteki şubelerden sürekli daha çok fireyle yapan şubeler.
 */
/** Alışılmış fire, bakılan aralıktan bu kadar gün öncesine kadarki kayıtlardan bulunur. */
export const HABIT_DAYS = 180;
/** Kıyas için gereken öteki kayıt. */
const MIN_OTHERS = 5;
/** Kayıtta ve şubede bundan küçük fark (girene oranla) söylenmez. */
const MIN_EXCESS = 0.03;
const MIN_BRANCH_EXCESS = 0.02;
/** Ürünün kendi oynaklığının bu katını aşan fire olağan dışıdır (ortanca sapma, normal dağılıma göre ölçekli). */
const SPREAD = 3 * 1.4826;

export interface CutFact {
  id: string;
  branchId: string;
  productId: string;
  day: string;
  /** Giren miktar, birim ailesinin temel ölçüsüyle (gram gibi). */
  input: number;
  /** Girene oranı, 0-1. */
  waste: number;
  /** Parça başına girene oran. */
  pieces: Record<string, number>;
  /** Girenin maliyeti, kuruş; bilinmiyorsa ya da görülemiyorsa null. */
  cost: number | null;
}

export interface Excess { id: string; waste: number; usual: number; extra: number; amount: number | null; piece: { productId: string; missing: number } | null }
export interface BranchExcess { branchId: string; productId: string; waste: number; others: number; cuttings: number; extra: number; amount: number | null }

const sorted = (list: number[]) => [...list].sort((a, b) => a - b);
const middle = (n: number, at: (i: number) => number) => (n % 2 ? at(n >> 1) : (at((n >> 1) - 1) + at(n >> 1)) / 2);
const median = (list: number[]) => {
  const s = sorted(list);
  return middle(s.length, (i) => s[i]);
};
/** Sıralı listede `x`ten küçük (ya da `upTo` ile küçük eşit) kaç değer var. */
const below = (s: number[], x: number, upTo = false) => {
  let [lo, hi] = [0, s.length];
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (s[mid] < x || (upTo && s[mid] === x)) lo = mid + 1;
    else hi = mid;
  }
  return lo;
};
/** Sıralı listenin, içindeki `x` bir kez çıkarılınca ortancası: her kayıt için yeniden sıralamaya gerek kalmaz. */
const medianWithout = (s: number[], x: number) => {
  const gone = below(s, x);
  return middle(s.length - 1, (i) => s[i < gone ? i : i + 1]);
};
/** Kemiği bir gün yazıp bir gün yazmamak fireyi değiştirir: yalnız aynı parçaları çıkaran kayıtlar kıyaslanır. */
const styleOf = (c: CutFact) => `${c.productId}:${Object.keys(c.pieces).sort().join(',')}`;
/** Bakılan bütün şubelerde toplam rastlantı payı. */
const CHANCE = 0.1;

/**
 * `own` kayıtlarının `others`tan büyük çıkması rastlantı mı: sıra toplamı sınaması (Mann-Whitney, normal yaklaşım).
 * Ortalama yerine sıraya bakar; tek bozuk kayıt sonucu değiştirmez.
 */
function byLuck(own: number[], others: number[], tried: number): boolean {
  const list = sorted(others);
  const wins = own.reduce((a, x) => a + (below(list, x) + below(list, x, true)) / 2, 0);
  const size = own.length * others.length;
  const z = (wins - size / 2) / Math.sqrt((size * (own.length + others.length + 1)) / 12);
  if (z <= 0) return true;
  // Normal kuyruğu (Abramowitz ve Stegun 26.2.17).
  const k = 1 / (1 + 0.2316419 * z);
  const tail = (Math.exp((-z * z) / 2) / Math.sqrt(2 * Math.PI)) * k * (0.31938153 + k * (-0.356563782 + k * (1.781477937 + k * (-1.821255978 + k * 1.330274429))));
  return tail > CHANCE / tried;
}

const groupBy = (list: CutFact[], key: (c: CutFact) => string) => {
  const out = new Map<string, CutFact[]>();
  for (const c of list) (out.get(key(c)) ?? out.set(key(c), []).get(key(c))!).push(c);
  return out;
};

/** `from`: bu günden sonraki kayıtlar söylenir; öncekiler yalnız alışkanlıktır. */
export function excessCuts(all: CutFact[], from: string): Excess[] {
  return [...groupBy(all, (c) => `${c.branchId}:${styleOf(c)}`).values()].flatMap((group) => (group.length > MIN_OTHERS ? excessIn(group, from) : []));
}

function excessIn(group: CutFact[], from: string): Excess[] {
  const wastes = sorted(group.map((c) => c.waste));
  // Bir kaydı çıkarınca ortanca en çok birkaç farklı değer alır; sapmalar her değer için bir kez sıralanır.
  const gaps = new Map<number, number[]>();
  const pieces = new Map<string, number[]>();
  return group.flatMap((c) => {
    if (c.day < from) return [];
    const usual = medianWithout(wastes, c.waste);
    const over = c.waste - usual;
    if (over < MIN_EXCESS) return [];
    const gap = gaps.get(usual) ?? gaps.set(usual, sorted(group.map((o) => Math.abs(o.waste - usual)))).get(usual)!;
    if (over < SPREAD * medianWithout(gap, over)) return [];
    const listOf = (id: string) => pieces.get(id) ?? pieces.set(id, sorted(group.map((o) => o.pieces[id]))).get(id)!;
    const [piece] = Object.keys(c.pieces)
      .map((productId) => ({ productId, missing: (medianWithout(listOf(productId), c.pieces[productId]) - c.pieces[productId]) * c.input }))
      .filter((p) => p.missing > 0)
      .sort((x, y) => y.missing - x.missing);
    return [{ id: c.id, waste: c.waste, usual, extra: over * c.input, amount: c.cost === null ? null : Math.round(over * c.cost), piece: piece ?? null }];
  });
}

/** Öteki şubelerin ortancasından sürekli çok fire veren şube; birkaç kayda rastlayan fark söylenmez. */
export function excessBranches(all: CutFact[], from: string): BranchExcess[] {
  const tests = [...groupBy(all, styleOf).values()].flatMap((group) => {
    const branches = groupBy(group, (c) => c.branchId);
    return [...branches].flatMap(([branchId, own]) => {
      const others = group.filter((c) => c.branchId !== branchId);
      return own.length > MIN_OTHERS && others.length > MIN_OTHERS ? [{ branchId, own, others }] : [];
    });
  });
  return tests.flatMap(({ branchId, own, others }) => {
    const [waste, usual] = [median(own.map((c) => c.waste)), median(others.map((c) => c.waste))];
    if (waste - usual < MIN_BRANCH_EXCESS) return [];
    if (byLuck(own.map((c) => c.waste), others.map((c) => c.waste), tests.length)) return [];
    const recent = own.filter((c) => c.day >= from);
    const extra = recent.reduce((a, c) => a + (c.waste - usual) * c.input, 0);
    if (extra <= 0) return [];
    const amount = recent.some((c) => c.cost === null) ? null : Math.round(recent.reduce((a, c) => a + (c.waste - usual) * c.cost!, 0));
    return [{ branchId, productId: own[0].productId, waste, others: usual, cuttings: recent.length, extra, amount }];
  });
}
