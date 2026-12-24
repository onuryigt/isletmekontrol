/** Kapanmış satışı bulma süzgeçleri: kasadaki önceki adisyonlar ve panelin gün defteri aynı adları kullanır. */
import { tx } from '../i18n';
import { parseTl } from './posHub';

/** `en` satış ekranının dili içindir. */
export const SALE_MARKS = [
  { key: 'split', label: tx('Bölünmüş'), en: 'Split' },
  { key: 'merged', label: tx('Birleştirilmiş'), en: 'Merged' },
  { key: 'service', label: tx('Servis ücretli'), en: 'With service charge' },
  { key: 'discount', label: tx('İndirimli'), en: 'Discounted' },
  { key: 'refunded', label: tx('İadeli'), en: 'Refunded' },
] as const;
export type SaleMark = (typeof SALE_MARKS)[number]['key'];
/** Sunucuya giden adlar. */
export const SALE_SEARCH_PARAMS = ['amountMin', 'amountMax', 'split', 'merged', 'service', 'discount', 'refunded'] as const;

const MAX = 2_000_000_000;

/** "250,00" → 25000 kuruş; boş, eksi ya da geçersiz metin null. */
export function searchAmount(text: string): number | null {
  const n = parseTl(text);
  const kurus = n === null ? -1 : Math.round(n * 100);
  return kurus >= 0 && kurus <= MAX ? kurus : null;
}

/** Tek tutar tam eşleşir; iki tutar aralıktır (ters yazılırsa düzeltilir). */
export function amountRange(amount: string, amountTo: string): { amountMin?: string; amountMax?: string } {
  const low = searchAmount(amount), high = searchAmount(amountTo);
  if (low === null) return high === null ? {} : { amountMax: String(high) };
  const to = high ?? low;
  return { amountMin: String(Math.min(low, to)), amountMax: String(Math.max(low, to)) };
}
