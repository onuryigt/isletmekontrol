/**
 * Zayi sınırı (saf mantık; docs/sozlesme/zayi-siniri.md): bir şubenin son 30
 * tam gününde zayi maliyeti, aynı günlerin cirosunun yüzde kaçı ve sınırı aşıyor mu.
 */
export const LIMIT_WINDOW_DAYS = 30;
/** Bundan az cirolu günde oran söylenmez: açılış haftası ya da yarım aktarım yanıltır. */
export const MIN_REVENUE_DAYS = 14;
const TOP = 3;

export interface WasteLimitRow {
  day: string;
  productId: string;
  /** Alış fiyatı bilinmiyorsa null. */
  cost: number | null;
}

export function wasteLimitOf(rows: WasteLimitRow[], revenue: ReadonlyMap<string, number>, limitPermille: number | null) {
  // Cirosu olmayan günün zayisi de sayılmaz: karşılığı bilinmiyor.
  const counted = rows.filter((r) => revenue.has(r.day));
  const total = [...revenue.values()].reduce((a, n) => a + n, 0);
  const cost = counted.reduce((a, r) => a + (r.cost ?? 0), 0);
  const enough = revenue.size >= MIN_REVENUE_DAYS && total > 0;
  const allowed = enough && limitPermille !== null ? Math.round((total * limitPermille) / 1000) : null;
  const over = allowed !== null && cost > allowed;
  const products = new Map<string, number>();
  if (over) for (const r of counted) if (r.cost) products.set(r.productId, (products.get(r.productId) ?? 0) + r.cost);
  return {
    days: revenue.size,
    cost,
    unpriced: counted.filter((r) => r.cost === null).length,
    /** Cirosu olmayan güne yazılmış, sayılmayan kayıt. */
    noRevenue: rows.length - counted.length,
    revenue: total,
    ratio: enough ? Math.round((cost / total) * 10_000) / 100 : null,
    allowed,
    over,
    products: [...products].map(([productId, c]) => ({ productId, cost: c })).sort((a, b) => b.cost - a.cost || a.productId.localeCompare(b.productId)).slice(0, TOP),
  };
}
