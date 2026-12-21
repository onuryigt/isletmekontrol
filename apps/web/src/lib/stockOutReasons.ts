/**
 * Tükendi işaretinin kapatma sebepleri ve ekrandaki adları. Sunucudaki
 * `apps/api/src/pos/stock-out-reasons.ts` ile aynı listeyi tutar.
 * Sebep isteğe bağlıdır; boş değer "sebep belirtilmedi" demektir.
 */
export const STOCK_OUT_REASONS = ['NOT_DELIVERED', 'SOLD_OUT', 'MACHINE_FAULT', 'MERGED_MENU', 'CLOSED_PERMANENTLY'] as const;

export type StockOutReason = (typeof STOCK_OUT_REASONS)[number];

/** Özet kırılımında sebepsiz işaretlerin anahtarı. */
export const NO_REASON = 'NONE';

const LABELS: Record<StockOutReason | typeof NO_REASON, string> = {
  NOT_DELIVERED: 'Malzeme gelmedi',
  SOLD_OUT: 'Stok bitti',
  MACHINE_FAULT: 'Cihaz arızası',
  MERGED_MENU: 'Menü kapsamında kapalı',
  CLOSED_PERMANENTLY: 'Kalıcı olarak kapalı',
  NONE: 'Sebep belirtilmedi',
};

export const isStockOutReason = (v: unknown): v is StockOutReason => typeof v === 'string' && (STOCK_OUT_REASONS as readonly string[]).includes(v);

/** Sebebin ekrandaki adı; tanınmayan ya da boş değer "Sebep belirtilmedi". */
export const stockOutReasonLabel = (v: string | null | undefined): string => (isStockOutReason(v) || v === NO_REASON ? LABELS[v as StockOutReason] : LABELS.NONE);

/** Seçim listeleri için: önce sebepsiz, sonra tanımlı sebepler. */
export const STOCK_OUT_REASON_CHOICES: { value: StockOutReason | ''; label: string }[] = [{ value: '', label: LABELS.NONE }, ...STOCK_OUT_REASONS.map((value) => ({ value, label: LABELS[value] }))];
