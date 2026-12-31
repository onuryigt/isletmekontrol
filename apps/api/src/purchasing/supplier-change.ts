/**
 * Tedarikçi karnesinin nedeni (saf mantık): önceki aynı uzunluktaki döneme göre
 * belirgin değişen ölçütler ve sorunun geldiği ürünler. Az siparişle yorum
 * yapılmaz. Sözleşme: docs/sozlesme/tedarikci-karnesi-nedeni.md
 */
import { dayDiff, scorecard, ScoreOrder } from './purchasing';

/** Bir ölçüt iki dönemde de en az bu kadar siparişe dayanırsa kıyaslanır. */
export const COMPARE_FROM = 3;
/** Ürün en az bu kadar siparişte sorun çıkardıysa listelenir. */
export const PROBLEM_FROM = 2;
/** Sipariş fiyatının bu kadar üstünde yazılan teslim fiyatı sorundur (yuvarlama farkı değil). */
const DEARER = 0.01;
const EPS = 0.0001;

export type Measure = 'ON_TIME' | 'FILL' | 'REJECT' | 'PRICE' | 'LEAD';
export interface MeasureChange { measure: Measure; before: number; now: number; worse: boolean }

const STEP: Record<Measure, number> = { ON_TIME: 0.1, FILL: 0.05, REJECT: 0.03, PRICE: 10, LEAD: 1 };
const LESS_IS_BETTER: Measure[] = ['REJECT', 'PRICE', 'LEAD'];

function measures(orders: ScoreOrder[]): Record<Measure, { value: number | null; orders: number }> {
  const c = scorecard(orders);
  const came = orders.filter((o) => o.firstReceipt);
  return {
    ON_TIME: { value: c.onTimeRate, orders: came.filter((o) => o.expectedDate).length },
    FILL: { value: c.fillRate, orders: orders.filter((o) => o.done).length },
    REJECT: { value: c.rejectRate, orders: orders.filter((o) => o.firstReceipt || o.rejectedLines).length },
    PRICE: { value: c.avgPriceDeviationPermille, orders: orders.filter((o) => o.priceDeviations.length).length },
    LEAD: { value: c.avgLeadDays, orders: came.length },
  };
}

/**
 * Kıyaslanabilen ölçütlerden belirgin değişenler; kötüleşenler önce. `compared`:
 * iki dönemde de yeterli siparişi olan ölçüt sayısı. Günü geçmiş, hâlâ gelmemiş
 * sipariş varsa zamanında teslim ve süre iyileşti denmez: geç gelen daha sayılmadı.
 */
export function changesOf(now: ScoreOrder[], before: ScoreOrder[], overdue: number): { compared: number; items: MeasureChange[] } {
  const [n, b] = [measures(now), measures(before)];
  const keys = (Object.keys(STEP) as Measure[]).filter((k) => n[k].value !== null && b[k].value !== null && Math.min(n[k].orders, b[k].orders) >= COMPARE_FROM);
  const items = keys.flatMap((measure) => {
    const [from, to] = [b[measure].value!, n[measure].value!];
    if (Math.abs(to - from) < STEP[measure] - 1e-9) return [];
    const worse = to > from === LESS_IS_BETTER.includes(measure);
    if (!worse && overdue && (measure === 'ON_TIME' || measure === 'LEAD')) return [];
    return [{ measure, before: from, now: to, worse }];
  });
  return { compared: keys.length, items: items.sort((x, y) => Number(y.worse) - Number(x.worse)) };
}

/** Bir siparişte bir ürünün satırı; miktarlar stok biriminde, fiyatlar stok birimi başına kuruş. */
export interface ProductLine {
  orderId: string;
  no: string;
  orderDate: string;
  expectedDate: string | null;
  /** Sipariş tamamlandı mı (teslim alındı ya da eksikle kapatıldı). */
  done: boolean;
  supplierId: string;
  productId: string;
  ordered: number;
  received: number;
  rejected: number;
  /** Bu ürünün kabul edildiği ilk gün. */
  firstReceipt: string | null;
  orderPrice: number | null;
  receipts: { day: string; quantity: number; price: number | null }[];
}

export type Problem = 'LATE' | 'WAITING' | 'SHORT' | 'REJECTED' | 'DEARER';
export interface OrderCase { orderId: string; no: string; orderDate: string; problems: Problem[]; daysLate: number }

export interface ProductProblems {
  productId: string;
  orders: number;
  /** Sorun çıkan sipariş sayısı; bir sipariş birden çok nedenle de olsa bir kez sayılır. */
  bad: number;
  counts: Record<Problem, number>;
  /** Siparişteki fiyattan pahalı yazılan malın farkı (kuruş). */
  extraPaid: number;
  /** En yeni üstte. */
  cases: OrderCase[];
  /** Aynı ürünü dönemde sorunsuz getirmiş tedarikçi. */
  alternative: { supplierId: string; orders: number; /** Son teslim fiyatlarının farkı (yüzde, eksi: daha ucuz). */ pricePct: number | null } | null;
}

const NONE: Record<Problem, number> = { LATE: 0, WAITING: 0, SHORT: 0, REJECTED: 0, DEARER: 0 };

function lineProblems(l: ProductLine, today: string): { problems: Problem[]; daysLate: number; extra: number } {
  const problems: Problem[] = [];
  let daysLate = 0;
  if (l.expectedDate && l.firstReceipt && l.firstReceipt > l.expectedDate) { problems.push('LATE'); daysLate = dayDiff(l.expectedDate, l.firstReceipt); }
  // Bir kısmı gelen sipariş de bekleniyor: kalan mal gününü geçti.
  if (l.expectedDate && !l.done && l.expectedDate < today && l.received + EPS < l.ordered) { problems.push('WAITING'); daysLate = dayDiff(l.expectedDate, today); }
  if (l.done && l.received + EPS < l.ordered) problems.push('SHORT');
  if (l.rejected > EPS) problems.push('REJECTED');
  let extra = 0;
  if (l.orderPrice) for (const r of l.receipts) if (r.price !== null && r.quantity > EPS && r.price >= l.orderPrice * (1 + DEARER)) extra += (r.price - l.orderPrice) * r.quantity;
  if (extra >= 0.5) problems.push('DEARER');
  return { problems, daysLate, extra };
}

/** Aynı ürün bir siparişte birden çok satırda olabilir: sipariş başına bir kayıt. */
function casesOf(lines: ProductLine[], today: string) {
  const byOrder = new Map<string, OrderCase & { extra: number }>();
  for (const l of lines) {
    const p = lineProblems(l, today);
    const cur = byOrder.get(l.orderId) ?? { orderId: l.orderId, no: l.no, orderDate: l.orderDate, problems: [], daysLate: 0, extra: 0 };
    // Kalanı beklenen siparişte "geç geldi" ayrıca yazılmaz: gecikme sürüyor.
    const all = new Set([...cur.problems, ...p.problems]);
    if (all.has('WAITING')) all.delete('LATE');
    cur.problems = [...all];
    cur.daysLate = Math.max(cur.daysLate, p.daysLate);
    cur.extra += p.extra;
    byOrder.set(l.orderId, cur);
  }
  return [...byOrder.values()];
}

const lastPrice = (lines: ProductLine[]) =>
  lines.flatMap((l) => l.receipts).filter((r) => r.price && r.quantity > EPS).sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0))[0]?.price ?? null;

/**
 * Tedarikçinin sorun çıkaran ürünleri, en çok siparişte sorun çıkaran önce.
 * `others`: aynı ürünlerin dönemde başka tedarikçilere verilen siparişleri.
 */
export function productProblems(own: ProductLine[], others: ProductLine[], today: string): ProductProblems[] {
  const group = (rows: ProductLine[], key: (l: ProductLine) => string) => {
    const m = new Map<string, ProductLine[]>();
    for (const r of rows) m.set(key(r), [...(m.get(key(r)) ?? []), r]);
    return m;
  };
  const otherOf = group(others, (l) => l.productId);
  const out: ProductProblems[] = [];
  for (const [productId, lines] of group(own, (l) => l.productId)) {
    const cases = casesOf(lines, today);
    const bad = cases.filter((c) => c.problems.length);
    if (bad.length < PROBLEM_FROM) continue;
    const counts = { ...NONE };
    for (const c of bad) for (const p of c.problems) counts[p] += 1;
    const mine = lastPrice(lines);
    const clean = [...group(otherOf.get(productId) ?? [], (l) => l.supplierId)].flatMap(([supplierId, rows]) => {
      const theirs = casesOf(rows, today);
      const came = new Set(rows.filter((r) => r.firstReceipt).map((r) => r.orderId)).size;
      if (came < PROBLEM_FROM || theirs.some((c) => c.problems.length)) return [];
      const price = lastPrice(rows);
      return [{ supplierId, orders: came, pricePct: mine && price ? Math.round((price / mine - 1) * 1000) / 10 : null }];
    });
    clean.sort((a, b) => b.orders - a.orders || (a.pricePct ?? 0) - (b.pricePct ?? 0) || (a.supplierId < b.supplierId ? -1 : 1));
    out.push({
      productId,
      orders: cases.length,
      bad: bad.length,
      counts,
      extraPaid: Math.round(bad.reduce((s, c) => s + c.extra, 0)),
      cases: bad.sort((a, b) => (a.orderDate < b.orderDate ? 1 : a.orderDate > b.orderDate ? -1 : a.no < b.no ? 1 : -1)).map(({ extra: _extra, ...c }) => c),
      alternative: clean[0] ?? null,
    });
  }
  return out.sort((a, b) => b.bad - a.bad || b.bad / b.orders - a.bad / a.orders || b.extraPaid - a.extraPaid || (a.productId < b.productId ? -1 : 1));
}
