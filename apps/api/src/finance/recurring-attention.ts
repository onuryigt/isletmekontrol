/**
 * Gözden geçirilecek sabit maliyetler (saf mantık):
 * docs/sozlesme/sabit-maliyet-gozden-gecir.md. Gerçek ödemeler tanımdan
 * ayrıldıysa tahmini kâr yanlış çıkar; son fatura öncekilerden belirgin
 * yüksekse ve sözleşmenin sonu geldiyse ayrıca söylenir. Az ödemeyle yorum yapılmaz.
 */
import { plusDays } from './finance';

/** Bitişine bu kadar gün kalan (ya da bitişinden bu kadar gün geçen) tanım söylenir. */
export const ENDING_DAYS = 60;
/** Değişken tutarda kıyaslanan önceki ödeme sayısı. */
const AVERAGE_OF = 3;
const FIXED_DRIFT = 0.02;
const VARIABLE_DRIFT = 0.1;
const RISE = 0.15;

export interface AttentionInput {
  amount: number;
  amountType: 'FIXED' | 'VARIABLE';
  schedule: string;
  endDate: string | null;
  /** Gerçek ödemeler, eskiden yeniye. */
  paid: { day: string; amount: number; /** O ödeme için beklenen tutar. */ planned: number }[];
}

export interface Attention {
  /** Ödenen tutar tanımdakinden farklı: önerilen yeni tutar. */
  drift: { planned: number; actual: number; payments: number } | null;
  /** Son ödeme, önceki ödemelerin ortalamasından belirgin yüksek. */
  rise: { day: string; amount: number; average: number; pct: number; /** Geçen yıl aynı dönemdeki ödeme: mevsimlik artış ayırt edilsin. */ yearAgo: number | null } | null;
  /** Son günü yaklaşan ya da geçen, arşivlenmemiş tanım; geçmişse gün eksidir. */
  ending: { day: string; daysLeft: number } | null;
}

const average = (rows: { amount: number }[]) => Math.round(rows.reduce((s, r) => s + r.amount, 0) / rows.length);
const dayDiff = (a: string, b: string) => Math.round((Date.parse(a) - Date.parse(b)) / 86_400_000);

export function attentionOf(c: AttentionInput, today: string): Attention | null {
  // Bitmiş gider aylık tahminde yoktur: tutarı ne kâr tahminini bozar ne de düzeltilecek bir şeydir.
  const over = !!c.endDate && c.schedule !== 'NONE' && c.endDate < today;
  const last = over ? undefined : c.paid.at(-1);
  let drift: Attention['drift'] = null;
  // Tutar son ödemeden sonra değiştirildiyse tanım zaten elden geçmiştir; eski ödemeyle kıyaslanmaz.
  const current = last?.planned === c.amount;
  if (last && current && c.amountType === 'FIXED' && Math.abs(last.amount - c.amount) >= c.amount * FIXED_DRIFT) drift = { planned: c.amount, actual: last.amount, payments: 1 };
  // Yalnız bugünkü tutarla beklenen ödemeler: tutar düzeltildiyse öncekiler ortalamayı geriye çeker.
  const since = c.paid.slice(c.paid.map((p) => p.planned === c.amount).lastIndexOf(false) + 1);
  if (last && current && c.amountType === 'VARIABLE' && since.length >= AVERAGE_OF) {
    const actual = average(since.slice(-AVERAGE_OF));
    if (Math.abs(actual - c.amount) >= c.amount * VARIABLE_DRIFT) drift = { planned: c.amount, actual, payments: AVERAGE_OF };
  }
  let rise: Attention['rise'] = null;
  if (last && c.amountType === 'VARIABLE' && c.paid.length > AVERAGE_OF) {
    const before = average(c.paid.slice(-AVERAGE_OF - 1, -1));
    if (before > 0 && last.amount >= before * (1 + RISE)) {
      const target = plusDays(last.day, -365);
      const old = c.paid.filter((p) => Math.abs(dayDiff(p.day, target)) <= 20).sort((a, b) => Math.abs(dayDiff(a.day, target)) - Math.abs(dayDiff(b.day, target)))[0];
      rise = { day: last.day, amount: last.amount, average: before, pct: Math.round((last.amount / before - 1) * 1000) / 10, yearAgo: old?.amount ?? null };
    }
  }
  const left = c.endDate && c.schedule !== 'NONE' ? dayDiff(c.endDate, today) : null;
  const ending = c.endDate && left !== null && Math.abs(left) <= ENDING_DAYS ? { day: c.endDate, daysLeft: left } : null;
  return drift || rise || ending ? { drift, rise, ending } : null;
}
