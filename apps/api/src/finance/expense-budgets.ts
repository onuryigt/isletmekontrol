/**
 * Gider kaleminin aylık bütçesi (docs/sozlesme/gider-butcesi.md). Saf mantık: bu ay harcanan, günü gelecek sabit
 * ödemeler ve geçen ayların alışkanlığıyla ay sonu beklenen tutar; bütçe aşıldı mı, aşılacak mı.
 */

/** Geçmiş bu kadar tam aydan okunur; en az `MIN_MONTHS` ayda gideri olmayan şubede tahmin yapılmaz. */
export const PAST_MONTHS = 3;
export const MIN_MONTHS = 2;
/** Tahmin bütçeyi bu orandan az geçiyorsa söylenmez. */
const GUESS_MARGIN = 1.05;
/** Tahmine dayanan bildirim için bütçenin en az bu kadarı harcanmış olmalı: bütçesini bilerek düşürene ay başında yazılmaz. */
const GUESS_NOTICE_SHARE = 0.5;
/** Ayda bundan az güne yazılan kalem birkaç seferde ödenir (kira, faturalar, maaşlar): günü kayabilir, kalan günler değil ay toplamı örnek alınır. */
const SPREAD_DAYS = 8;

export interface PastMonth {
  /** Kalemin ay toplamı. */
  total: number;
  /** Sabit maliyetten gelmeyen tutar, kaç ayrı güne yazıldığı ve bugünün gününden sonraya düşen tutar. */
  free: number;
  freeDays: number;
  freeAfter: number;
}

export interface BudgetFacts {
  amount: number | null;
  /** Bu ay harcanan; `free` sabit maliyetten gelmeyen kısmı. */
  spent: number;
  free: number;
  /** Bu ay günü gelen, ödenmemiş sabit ödemeler. */
  planned: number;
  /** Bunların tutarı değişmeyen kısmı; faturası değişen (elektrik) sabit ödemenin tutarı tahmindir. */
  plannedFixed: number;
  /** Şubede gideri olan geçmiş aylar; kalemde gider yoksa sıfırlarla gelir. */
  past: PastMonth[];
}

export type BudgetState = 'OVER' | 'WILL' | 'OK';

export interface BudgetResult {
  /** Son aylarda çoğunlukla harcanan; geçmiş yetmiyorsa null. */
  usual: number | null;
  /** Ay sonunda beklenen tutar (bilinenler ve alışılan); geçmiş yetmiyorsa yalnız bilinenler. */
  expected: number;
  left: number | null;
  state: BudgetState | null;
  /** `WILL` için: yalnız günü ve tutarı belli ödemelerle aşılıyor, tahmin değil. */
  sure: boolean;
}

export function median(list: number[]): number {
  const s = [...list].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
}

export function budgetResult(f: BudgetFacts): BudgetResult {
  const known = f.spent + f.planned;
  const enough = f.past.length >= MIN_MONTHS;
  const rest = !enough
    ? 0
    : median(f.past.map((m) => m.freeDays)) < SPREAD_DAYS
      ? // Geçen aya kadar elle yazılan kira sabit maliyete taşındıysa iki kez beklenmesin: ay toplamı da sınırdır.
        Math.max(0, Math.min(median(f.past.map((m) => m.free)) - f.free, median(f.past.map((m) => m.total)) - known))
      : median(f.past.map((m) => m.freeAfter));
  const expected = known + rest;
  const out = { usual: enough ? median(f.past.map((m) => m.total)) : null, expected };
  if (f.amount === null) return { ...out, left: null, state: null, sure: false };
  const left = f.amount - f.spent;
  if (left < 0) return { ...out, left, state: 'OVER', sure: true };
  if (f.spent + f.plannedFixed > f.amount) return { ...out, left, state: 'WILL', sure: true };
  return { ...out, left, state: expected > f.amount * GUESS_MARGIN ? 'WILL' : 'OK', sure: false };
}

/** Bildirim basamağı: 2 aşıldı, 1 aşılacak, 0 yazılacak bir şey yok. */
export function noticeLevel(f: BudgetFacts, r: BudgetResult): 0 | 1 | 2 {
  if (f.amount === null) return 0;
  if (r.state === 'OVER') return 2;
  if (r.state !== 'WILL') return 0;
  return r.sure || f.spent >= f.amount * GUESS_NOTICE_SHARE ? 1 : 0;
}

/** "2027-01-15" gününün ayı ve ondan önceki ayların ilk günleri (en yeni önce). */
export function monthStart(day: string, back = 0): string {
  const d = new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1 - back, 1));
  return d.toISOString().slice(0, 10);
}
