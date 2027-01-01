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
/** Ayda bundan az güne yazılan kalem birkaç seferde ödenir (kira, faturalar, maaşlar): günü kayabilir, kalan günler değil hangi ödemelerin kaldığı örnek alınır. */
const SPREAD_DAYS = 8;
/** Tutarları arasında en çok bu kat olan iki ödeme aynı faturanın iki ayı sayılır. */
const SAME_PAYMENT = 1.6;

export interface PastMonth {
  /** Kalemin ay toplamı. */
  total: number;
  /** Sabit maliyetten gelmeyen tutar, kaç ayrı güne yazıldığı ve bugünün gününden sonraya düşen tutar. */
  free: number;
  freeDays: number;
  freeAfter: number;
  /** Sabit maliyetten gelmeyen giderler, kayıt başına tutar (sıfırdan büyük). */
  payments: number[];
}

export interface BudgetFacts {
  amount: number | null;
  /** Bu ay harcanan; `free` sabit maliyetten gelmeyen kısmı. */
  spent: number;
  free: number;
  /** Bu ay sabit maliyetten gelmeyen giderler, kayıt başına tutar (sıfırdan büyük). */
  payments: number[];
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

/** Geçmiş ayın ödemelerinden bu ay eşi yazılmamış olanların toplamı; eşi olmayan yeni ödemeler (iki faturanın tek kayda yazılması) düşülür. */
function unpaid(past: number[], now: number[]): number {
  const open = [...past];
  let extra = 0;
  for (const amount of [...now].sort((a, b) => b - a)) {
    let best = -1;
    let by = SAME_PAYMENT;
    open.forEach((other, i) => {
      const times = Math.max(amount / other, other / amount);
      if (times <= by && (best < 0 || times < by)) [best, by] = [i, times];
    });
    if (best >= 0) open.splice(best, 1);
    else extra += amount;
  }
  return Math.max(0, open.reduce((a, b) => a + b, 0) - extra);
}

/** Ayın kalanında alışılan, sabit maliyetten gelmeyen gider. */
function usualRest(f: BudgetFacts): number {
  if (median(f.past.map((m) => m.freeDays)) >= SPREAD_DAYS) return median(f.past.map((m) => m.freeAfter));
  const rest = median(f.past.map((m) => unpaid(m.payments, f.payments)));
  // Geçen aya kadar elle yazılan kira sabit maliyete taşındıysa iki kez beklenmesin.
  const moved = f.spent - f.free + f.planned - median(f.past.map((m) => m.total - m.free));
  return Math.round(Math.max(0, rest - Math.max(0, moved)));
}

export function budgetResult(f: BudgetFacts): BudgetResult {
  const known = f.spent + f.planned;
  const enough = f.past.length >= MIN_MONTHS;
  const rest = enough ? usualRest(f) : 0;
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
