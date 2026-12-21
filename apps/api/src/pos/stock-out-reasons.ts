/**
 * Tükendi işaretinin kapatma sebepleri. Veritabanındaki CHECK kısıtı
 * (`pos_stock_outs_reason_check`) ve web'deki `lib/stockOutReasons.ts` ile
 * aynı listeyi tutar. Sebep isteğe bağlıdır; boş değer "sebepsiz" demektir.
 */
export const STOCK_OUT_REASONS = ['NOT_DELIVERED', 'SOLD_OUT', 'MACHINE_FAULT', 'MERGED_MENU', 'CLOSED_PERMANENTLY'] as const;

export type StockOutReason = (typeof STOCK_OUT_REASONS)[number];

export const isStockOutReason = (v: unknown): v is StockOutReason => typeof v === 'string' && (STOCK_OUT_REASONS as readonly string[]).includes(v);

/** Kayıttaki değeri okur; tanınmayan değer sebepsiz sayılır. */
export const readReason = (v: string | null | undefined): StockOutReason | null => (isStockOutReason(v) ? v : null);

/**
 * Yeniden işaretlemede yazılacak sebep: `undefined` eskisini korur, `null`
 * siler, değer verilmişse onu yazar.
 */
export const nextReason = (current: string | null | undefined, incoming: StockOutReason | null | undefined): StockOutReason | null =>
  incoming === undefined ? readReason(current) : incoming;

type SummaryRow = { branchId: string; reason: string | null };

/**
 * Merkez özeti: sebebe göre sayım (sebepsiz `NONE` altında) ve şube başına
 * toplam. Sıra sabittir: önce tanımlı sebepler listedeki sırayla, en sonda sebepsiz.
 */
export function summarizeReasons(rows: SummaryRow[]) {
  const byReason = new Map<StockOutReason | 'NONE', number>();
  const byBranch = new Map<string, number>();
  for (const r of rows) {
    const key = readReason(r.reason) ?? 'NONE';
    byReason.set(key, (byReason.get(key) ?? 0) + 1);
    byBranch.set(r.branchId, (byBranch.get(r.branchId) ?? 0) + 1);
  }
  const order: (StockOutReason | 'NONE')[] = [...STOCK_OUT_REASONS, 'NONE'];
  return {
    total: rows.length,
    reasons: order.filter((k) => byReason.has(k)).map((reason) => ({ reason, count: byReason.get(reason)! })),
    branches: [...byBranch].map(([branchId, count]) => ({ branchId, count })),
  };
}
