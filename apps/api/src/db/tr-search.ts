/**
 * Kullanıcının yazdığı metinle arama. Sunucunun aramaları ile kasa ekranının
 * yerel araması (apps/web/src/lib/searchKey.ts) aynı kuralı izler: büyük-küçük
 * harf ayrılmaz; ı-i, ş-s, ç-c, ğ-g, ö-o, ü-u aynı harf sayılır. "Işık",
 * "IŞIK", "ışIK", "isik" ve "ISIK" aynı kayıtları bulur.
 *
 * Kural veritabanının yerel ayarına bırakılamaz: C.utf8 I'nın küçüğünü i,
 * Türkçe yerel ayar ı sayar; düz C (Mac ve Windows yerel kurulumu) Ş, Ç, Ğ, Ü,
 * Ö harflerini hiç küçültmez.
 */
import { Prisma, PrismaClient } from '@prisma/client';

/** Aynı sayılan harfler: sade yazılışı → Türkçe eşinin küçüğü ve büyüğü. */
const TWIN: Record<string, string[]> = { c: ['ç', 'Ç'], g: ['ğ', 'Ğ'], i: ['ı', 'İ'], o: ['ö', 'Ö'], s: ['ş', 'Ş'], u: ['ü', 'Ü'] };
const PLAIN = Object.fromEntries(Object.entries(TWIN).map(([plain, [tr]]) => [tr, plain]));

/** Arama anahtarı: küçük harf, Türkçe harfler sade, tek boşluk. */
export const foldTr = (s: string): string =>
  s.normalize('NFC').toLocaleLowerCase('tr-TR').replace(/[çğıöşü]/g, (c) => PLAIN[c]).replace(/\s+/g, ' ').trim();

/** LIKE'ın özel karakterleri yazıldığı gibi aransın. */
export const escapeLike = (s: string): string => s.replace(/[\\%_]/g, '\\$&');

type Contains = { contains: string; mode: 'insensitive' };
type Both<W> = { AND: (W | Either<W>)[] };
type Either<W> = { OR: (W | Both<W>)[] };

/** Yazılışı birlikte denenen harf sayısı (dört harfte en çok 30, düz C'de 120 kalıp). */
const GROUP = 4;
/** Sonraki harfler tek tek denetlenir: uzun terimde sorgu planı şişmez, aynı kalıbı iki yerde tutan metin de kalmaz. */
const GROUPED = 8;

/** Düz C yerel ayarı: ILIKE yalnız ASCII harfleri küçültür; Türkçe büyük harf ayrıca denenir. */
let asciiOnly = false;
export const setAsciiOnly = (on: boolean): void => void (asciiOnly = on);

/** Veritabanının harf kuralını okur; açılışta bir kez (`PrismaService`). */
export async function readLetterCase(db: Pick<PrismaClient, '$queryRaw'>): Promise<void> {
  const [{ folds }] = await db.$queryRaw<{ folds: boolean }[]>`SELECT 'Ş' ILIKE 'ş' AS folds`;
  setAsciiOnly(!folds);
}

/** Harfin denenecek yazılışları; tek yazılışlıysa boş. */
const formsOf = (c: string): string[] => {
  if (TWIN[c]) return [c, ...TWIN[c].slice(0, asciiOnly ? 2 : 1)];
  const upper = c.toUpperCase();
  return asciiOnly && c > '\x7f' && upper !== c && [...upper].length === 1 ? [c, upper] : [];
};

/**
 * Prisma süzgeci. Birden çok yazılışı olan harfler önce `_` ile aranır (satırların
 * çoğunu tek karşılaştırma eler). Kalan satırda harfler soldan sağa, birer birer
 * kesinleşir: tutmayan yazılışın devamı denenmez, "sosis" gibi her harfi iki
 * yazılışlı terim de satır başına birkaç karşılaştırmada elenir.
 * Prisma `contains` metnini kaçışsız ILIKE kalıbı yapar; kaçış burada verilir.
 */
export function trWhere<W>(term: string, where: (text: Contains) => W): Both<W> {
  const chars = [...foldTr(term)];
  const variants = chars.map(formsOf);
  const open = chars.flatMap((_, i) => (variants[i].length ? [i] : []));
  const pattern = (letters: Map<number, string>): W =>
    where({ contains: chars.map((c, i) => (variants[i].length ? (letters.get(i) ?? '_') : escapeLike(c))).join(''), mode: 'insensitive' });
  const settle = (known: Map<number, string>, [at, ...rest]: number[]): Either<W> => ({
    OR: variants[at].map((letter) => {
      const letters = new Map(known).set(at, letter);
      return rest.length ? { AND: [pattern(letters), settle(letters, rest)] } : pattern(letters);
    }),
  });
  const groups: Either<W>[] = [];
  for (let at = 0; at < open.length; ) {
    const size = at < GROUPED ? GROUP : 1;
    groups.push(settle(new Map(), open.slice(at, at + size)));
    at += size;
  }
  return { AND: [pattern(new Map()), ...groups] };
}

/** `trWhere`in tek alanlı hâli: `trContains('name', 'ışık')`. */
export function trContains<F extends string>(field: F, term: string): Both<{ [K in F]: Contains }> {
  return trWhere(term, (text) => ({ [field]: text }) as { [K in F]: Contains });
}

/** Ham SQL'de aynı arama. */
export const trMatch = (text: Prisma.Sql, term: string): Prisma.Sql =>
  Prisma.sql`translate(${text}, 'çÇğĞıIİöÖşŞüÜÂÎÛÉ', 'ccggiiioossuuâîûé') ILIKE ${`%${escapeLike(foldTr(term))}%`}`;

/** Türkçe ad anahtarı (`nameKey`) ham SQL'de; aynı ad karşılaştırması içindir, ş ile s ayrı kalır. */
export const trNameKey = (text: Prisma.Sql): Prisma.Sql =>
  Prisma.sql`lower(translate(regexp_replace(btrim(${text}), '\\s+', ' ', 'g'), 'IİÇĞÖŞÜÂÎÛÉ', 'ıiçğöşüâîûé'))`;

/** Yakın arama bu uzunluktan başlar; daha kısa sözcükte tek harf fark çok sayıda ilgisiz ad getirir. */
export const NEAR_MIN = 4;
/** Bundan kısa yazım sözcüğün tamamını tutmalı: "ığdır" yazınca "indirim" gelmesin. */
const NEAR_PREFIX = 8;

/**
 * Bir harfi yanlış, eksik, fazla ya da yan yana iki harfi yer değiştirmiş yazım: ham SQL koşulu.
 * `key`, `trNearKey` çıktısıdır. Yazılan bir sözcük başından tutmalı. İlk koşul adayları
 * ucuza daraltır: tek yanlışta terimin iki yarısından biri bozulmadan kalır (ortadaki yer değiştirme ayrıca aranır).
 */
export function trNear(key: Prisma.Sql, term: string): Prisma.Sql {
  const c = [...foldTr(term.replace(/[()/.,&+-]/g, ' '))].map(escapeLike);
  const at = (from: number, to?: number) => c.slice(from, to).join('');
  const swap = (i: number) => at(0, i) + (c[i + 1] ?? '') + c[i] + at(i + 2);
  const mid = c.length >> 1;
  const forms = new Set(c.flatMap((_, i) => [`${at(0, i)}_${at(i + 1)}`, at(0, i) + at(i + 1), `${at(0, i)}_${at(i)}`, ...(i + 1 < c.length ? [swap(i)] : [])]));
  const some = [at(0, mid), at(mid), swap(mid - 1)].map((p) => `%${p}%`);
  return Prisma.sql`(${key} LIKE ANY(${some}::text[]) AND ${key} LIKE ANY(${[...forms].map((p) => `% ${p}${c.length < NEAR_PREFIX ? ' ' : ''}%`)}::text[]))`;
}

/** `trNear` için ad anahtarı: sade harfler, başında, sonunda ve noktalama yerinde boşluk (sözcük sınırı aranır). */
export const trNearKey = (text: Prisma.Sql): Prisma.Sql => Prisma.sql`(' ' || lower(translate(${text}, 'çÇğĞıIİöÖşŞüÜÂÎÛÉ()/.,&+-', 'ccggiiioossuuâîûé        ')) || ' ')`;
