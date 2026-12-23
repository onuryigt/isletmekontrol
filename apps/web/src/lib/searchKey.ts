const PLAIN: Record<string, string> = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u' };

/**
 * Yerel aramanın anahtarı; sunucudaki aramayla (apps/api/src/db/tr-search.ts
 * `foldTr`) aynı kural: büyük-küçük harf ayrılmaz, Türkçe harfin sade yazılışı
 * aynı harf sayılır. "Işık", "IŞIK", "ışIK" ve "isik" aynı kaydı bulur.
 * Arama verinin diline bağlıdır; ekran dili değişince kural değişmez.
 */
export const searchKey = (s: string): string =>
  s.normalize('NFC').toLocaleLowerCase('tr-TR').replace(/[çğıöşü]/g, (c) => PLAIN[c]).replace(/\s+/g, ' ').trim();
