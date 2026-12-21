import { t as translate, tx } from '../i18n';
/**
 * Tükendi işaretinin kapatma sebepleri ve ekrandaki adları. Sunucudaki
 * `apps/api/src/pos/stock-out-reasons.ts` ile aynı listeyi tutar.
 * Sebep isteğe bağlıdır; boş değer "sebep belirtilmedi" demektir.
 */
export const STOCK_OUT_REASONS = ['NOT_DELIVERED', 'SOLD_OUT', 'MACHINE_FAULT', 'MERGED_MENU', 'CLOSED_PERMANENTLY'] as const;

export type StockOutReason = (typeof STOCK_OUT_REASONS)[number];

/** Özet kırılımında sebepsiz işaretlerin anahtarı. */
export const NO_REASON = 'NONE';

/** Yalnız sistemin koyduğu sebep (geri çağrılan / karantinadaki parti); seçim listelerinde yer almaz. */
export const LOT_BLOCKED = 'LOT_BLOCKED';

const LABELS: Record<StockOutReason | typeof NO_REASON | typeof LOT_BLOCKED, string> = {
  NOT_DELIVERED: tx('Malzeme gelmedi'),
  SOLD_OUT: tx('Stok bitti'),
  MACHINE_FAULT: tx('Cihaz arızası'),
  MERGED_MENU: tx('Menü kapsamında kapalı'),
  CLOSED_PERMANENTLY: tx('Kalıcı olarak kapalı'),
  LOT_BLOCKED: tx('Parti geri çağrıldı ya da karantinada'),
  NONE: tx('Sebep belirtilmedi'),
};

export const isStockOutReason = (v: unknown): v is StockOutReason => typeof v === 'string' && (STOCK_OUT_REASONS as readonly string[]).includes(v);

/** Sebebin ekrandaki adı; tanınmayan ya da boş değer "Sebep belirtilmedi". */
export const stockOutReasonLabel = (v: string | null | undefined): string => translate(isStockOutReason(v) || v === NO_REASON || v === LOT_BLOCKED ? LABELS[v as StockOutReason] : LABELS.NONE);

/** Seçim listeleri için: önce sebepsiz, sonra tanımlı sebepler. */
export const STOCK_OUT_REASON_CHOICES: { value: StockOutReason | ''; label: string }[] = [{ value: '', label: LABELS.NONE }, ...STOCK_OUT_REASONS.map((value) => ({ value, label: LABELS[value] }))]; // i18n-ignore: modül düzeyi seçenek listesi; değerler tx anahtarı, çizim yerinde t() ile çevrilir
