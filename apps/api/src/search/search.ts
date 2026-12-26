/**
 * Komut paletinin kayıt araması (51. aşama, saf mantık).
 */
import { foldTr } from '../db/tr-search';

export const SEARCH_MIN = 2;
export const SEARCH_MAX = 60;
/** Her türden en çok bu kadar sonuç. */
export const PER_TYPE = 8;

export type SearchType = 'person' | 'business' | 'branch' | 'task' | 'receipt' | 'party' | 'invoice' | 'product';

export const TYPE_LABEL: Record<SearchType, string> = {
  person: 'Kişiler',
  business: 'İşletmeler',
  branch: 'Şubeler',
  task: 'Görevler',
  receipt: 'Fişler',
  party: 'Cariler',
  invoice: 'Faturalar',
  product: 'Stok kartları',
};

export interface SearchHit {
  type: SearchType;
  id: string;
  title: string;
  subtitle: string | null;
  link: string;
}

/** Aranacak metni temizler: boşlukları sadeleştirir. */
export function normalizeQuery(raw: string | undefined): string | null {
  const q = (raw ?? '').replace(/\s+/g, ' ').trim();
  if (q.length < SEARCH_MIN) return null;
  // Harf harf kesilir: emojinin ortasından bölünen metni veritabanı kabul etmez.
  return [...q].slice(0, SEARCH_MAX).join('');
}

/** Telefon araması için yalnız rakamlar (en az 4). */
export function digitsOf(q: string): string | null {
  const d = q.replace(/\D/g, '');
  return d.length >= 4 ? d : null;
}

/** Sonucu sıralar: başlığı sorguyla başlayan önce, sonra içeren; Türkçe abece. */
export function rankHits(hits: SearchHit[], q: string): SearchHit[] {
  const needle = foldTr(q);
  const score = (h: SearchHit) => {
    const t = foldTr(h.title);
    if (t === needle) return 0;
    if (t.startsWith(needle)) return 1;
    if (t.split(/\s+/).some((w) => w.startsWith(needle))) return 2;
    return 3;
  };
  return [...hits].sort((a, b) => score(a) - score(b) || a.title.localeCompare(b.title, 'tr'));
}
