/**
 * Kullanıcının yazdığı metinle arama. Sunucunun aramaları ile kasa ekranının
 * yerel araması (apps/web/src/lib/searchKey.ts) aynı kuralı izler: büyük-küçük
 * harf ayrılmaz; ı-i, ş-s, ç-c, ğ-g, ö-o, ü-u aynı harf sayılır. "Işık",
 * "IŞIK", "ışIK", "isik" ve "ISIK" aynı kayıtları bulur.
 *
 * Kural veritabanının yerel ayarına bırakılamaz: C.utf8 I'nın küçüğünü i,
 * Türkçe yerel ayar ı sayar.
 */
import { Prisma } from '@prisma/client';

/** Aynı sayılan harfler: sade yazılışı → Türkçe eşi. */
const TWIN: Record<string, string> = { c: 'ç', g: 'ğ', i: 'ı', o: 'ö', s: 'ş', u: 'ü' };
const PLAIN = Object.fromEntries(Object.entries(TWIN).map(([plain, tr]) => [tr, plain]));

/** Arama anahtarı: küçük harf, Türkçe harfler sade, tek boşluk. */
export const foldTr = (s: string): string =>
  s.normalize('NFC').toLocaleLowerCase('tr-TR').replace(/[çğıöşü]/g, (c) => PLAIN[c]).replace(/\s+/g, ' ').trim();

/** LIKE'ın özel karakterleri yazıldığı gibi aransın. */
export const escapeLike = (s: string): string => s.replace(/[\\%_]/g, '\\$&');

type Contains = { contains: string; mode: 'insensitive' };
type Both<W> = { AND: (W | { OR: W[] })[] };

/** Bir kalıpta yazılışı birlikte denenen harf sayısı (en çok 2^4 kalıp). */
const GROUP = 4;

/**
 * Prisma süzgeci. İki yazılışı olan harfler önce `_` ile aranır (satırların
 * çoğunu tek karşılaştırma eler), kalan satırda harflerin kendisi denetlenir.
 * Prisma `contains` metnini kaçışsız ILIKE kalıbı yapar; kaçış burada verilir.
 */
export function trWhere<W>(term: string, where: (text: Contains) => W): Both<W> {
  const chars = [...foldTr(term)];
  const twins = chars.flatMap((c, i) => (TWIN[c] ? [i] : []));
  const pattern = (letters: Map<number, string>): W =>
    where({ contains: chars.map((c, i) => (TWIN[c] ? (letters.get(i) ?? '_') : escapeLike(c))).join(''), mode: 'insensitive' });
  const groups: { OR: W[] }[] = [];
  for (let at = 0; at < twins.length; at += GROUP) {
    let forms = [new Map<number, string>()];
    for (const i of twins.slice(at, at + GROUP)) {
      forms = forms.flatMap((f) => [chars[i], TWIN[chars[i]]].map((letter) => new Map(f).set(i, letter)));
    }
    groups.push({ OR: forms.map(pattern) });
  }
  return { AND: [pattern(new Map()), ...groups] };
}

/** `trWhere`in tek alanlı hâli: `trContains('name', 'ışık')`. */
export function trContains<F extends string>(field: F, term: string): Both<{ [K in F]: Contains }> {
  return trWhere(term, (text) => ({ [field]: text }) as { [K in F]: Contains });
}

/** Ham SQL'de aynı arama. */
export const trMatch = (text: Prisma.Sql, term: string): Prisma.Sql =>
  Prisma.sql`translate(${text}, 'çÇğĞıIİöÖşŞüÜ', 'ccggiiioossuu') ILIKE ${`%${escapeLike(foldTr(term))}%`}`;

/** Türkçe ad anahtarı (`nameKey`) ham SQL'de; aynı ad karşılaştırması içindir, ş ile s ayrı kalır. */
export const trNameKey = (text: Prisma.Sql): Prisma.Sql =>
  Prisma.sql`lower(translate(regexp_replace(btrim(${text}), '\\s+', ' ', 'g'), 'Iİ', 'ıi'))`;
