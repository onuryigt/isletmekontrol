/**
 * Adisyonun sıra dışılık puanı (0-100): her fiş, belirli işaretlerin puanlarının toplamını alır.
 * Tahmin yoktur; her puanın nedeni sayısıyla yazılır. İki tür işaret vardır: fişin kendi
 * hareketleri (sonradan iptal, yeniden açma, silinen kalem) ve şubenin geçmişine göre
 * alışılmadık olanlar (indirim, tutar, saat). Geçmişi az olan şubede ikinci tür çalışmaz.
 * Puan suçlama değildir, bakılacak fişi öne alır.
 */
import { Prisma } from '@prisma/client';
import { t } from '../i18n/dictionary';
import type { Lang } from '../i18n/language';

export const ODDITY_SIGNALS = Object.freeze({
  LATE_CANCEL: 50, CANCEL: 35, RETURN: 35, REOPEN: 25, DISCOUNT: 25, PAYMENT_VOID: 20, TREAT: 20, VOIDS: 15, HOUR: 15, TOTAL: 10, LONG_OPEN: 10,
});
export type OdditySignal = keyof typeof ODDITY_SIGNALS;
export const ODDITY_CODES = Object.keys(ODDITY_SIGNALS) as OdditySignal[];
/** Bu puandan başlayan fiş sıra dışı sayılır. */
export const ODDITY_MIN = 35;
export const ODDITY_HISTORY_DAYS = 90;
/** Şube geçmişiyle karşılaştırmak için gereken fiş sayısı. */
export const ODDITY_MIN_HISTORY = 100;
const LIMITS = { voids: 3, discountPct: 10, factor: 2, treatPct: 50, openHours: 6, totalFactor: 1.5, hourReceipts: 500, hourShare: 0.002 } as const;

export interface OddityFacts {
  discountPct: number;
  usualDiscountPct: number;
  treatPct: number;
  voids: number;
  reopens: number;
  paymentVoids: number;
  total: number;
  usualTotal: number;
  hour: number;
  openHours: number;
}

export const oddityScore = (codes: OdditySignal[]) => Math.min(100, codes.reduce((n, c) => n + ODDITY_SIGNALS[c], 0));

/** `r`: puanlanan fiş satırı (sale-alerts.service.ts `ODDITY_FACTS`). `r.compared` şube geçmişi yeterliyse doğrudur. */
const WHEN: Record<OdditySignal, Prisma.Sql> = {
  LATE_CANCEL: Prisma.sql`r.status = 'CANCELLED' AND r.cancelled_after_close`,
  CANCEL: Prisma.sql`r.status = 'CANCELLED' AND NOT r.cancelled_after_close`,
  RETURN: Prisma.sql`r.type = 'RETURN'`,
  REOPEN: Prisma.sql`r.reopens > 0`,
  DISCOUNT: Prisma.sql`r.compared AND r.discount_pct >= ${LIMITS.discountPct} AND r.discount_pct >= r.usual_discount_pct * ${LIMITS.factor}`,
  PAYMENT_VOID: Prisma.sql`r.payment_voids > 0`,
  TREAT: Prisma.sql`r.treat_pct >= ${LIMITS.treatPct}`,
  VOIDS: Prisma.sql`r.voids >= ${LIMITS.voids}`,
  HOUR: Prisma.sql`r.history >= ${LIMITS.hourReceipts} AND r.hour_receipts < r.history * ${LIMITS.hourShare}::float8`,
  TOTAL: Prisma.sql`r.compared AND r.single_currency AND r.total > r.usual_total * ${LIMITS.totalFactor}::float8`,
  LONG_OPEN: Prisma.sql`r.open_hours >= ${LIMITS.openHours}`,
};
/** Fişin işaretleri, metin dizisi olarak. */
export const ODDITY_CODES_SQL = Prisma.sql`array_remove(ARRAY[${Prisma.join(ODDITY_CODES.map((c) => Prisma.sql`CASE WHEN ${WHEN[c]} THEN ${c}::text END`))}], NULL)`;
export const ODDITY_SCORE_SQL = Prisma.sql`least(100, ${Prisma.join(ODDITY_CODES.map((c) => Prisma.sql`CASE WHEN ${WHEN[c]} THEN ${ODDITY_SIGNALS[c]}::int ELSE 0 END`), ' + ')})`;

export function oddityReasons(codes: OdditySignal[], f: OddityFacts, lang: Lang = 'tr') {
  const pct = (n: number) => n.toLocaleString('tr-TR', { maximumFractionDigits: 1 });
  const text: Record<OdditySignal, () => string> = {
    LATE_CANCEL: () => t(lang, 'Kapandıktan sonra iptal edilmiş.'),
    CANCEL: () => t(lang, 'İptal edilmiş.'),
    RETURN: () => t(lang, 'İade fişi.'),
    REOPEN: () => t(lang, 'Ödendikten sonra {n} kez yeniden açılmış.', { n: f.reopens }),
    DISCOUNT: () => t(lang, 'İndirim %{oran}; şubede fişlerin %95\'inde en çok %{olagan}.', { oran: pct(f.discountPct), olagan: pct(f.usualDiscountPct) }),
    PAYMENT_VOID: () => t(lang, 'Alınan ödeme {n} kez silinmiş.', { n: f.paymentVoids }),
    TREAT: () => t(lang, 'Fişin %{oran} kadarı ikram.', { oran: pct(f.treatPct) }),
    VOIDS: () => t(lang, 'Adisyondan {n} kalem silinmiş.', { n: f.voids }),
    HOUR: () => t(lang, 'Saat {saat}: şubede bu saatte neredeyse hiç satış olmaz.', { saat: `${String(f.hour).padStart(2, '0')}:00` }),
    TOTAL: () => t(lang, 'Tutar, şubede fişlerin %99\'unun {kat} katı.', { kat: pct(f.usualTotal > 0 ? f.total / f.usualTotal : 0) }),
    LONG_OPEN: () => t(lang, '{n} saat açık kalmış.', { n: Math.floor(f.openHours) }),
  };
  return [...codes].sort((a, b) => ODDITY_SIGNALS[b] - ODDITY_SIGNALS[a]).map((code) => ({ code, points: ODDITY_SIGNALS[code], text: text[code]() }));
}
