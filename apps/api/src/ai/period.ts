/**
 * Yazılan sorudaki dönemi okur (saf mantık). Rapor araçlarının hepsi bunu
 * kullanır. Metin `normalizeTr` ile sadeleştirilmiş olmalı. Tanınmayan ya da
 * birden çok dönem içeren soru `null` döner: yanıt sessizce başka dönemin
 * rakamına düşmez. Bugünü çağıran verir, burada saat okunmaz.
 */
import { addDays } from '../common/clock';
import { isoWeekday } from '../workforce/availability';
import { answerLocale, say } from './say';

export type PeriodKind = 'today' | 'yesterday' | 'week' | 'lastWeek' | 'month' | 'lastMonth' | 'year' | 'named' | 'days' | 'months' | 'date' | 'weekday';

export interface PeriodSpec {
  kind: PeriodKind;
  /** Gün ya da ay sayısı ("son 7 gün", "son 6 ay"). */
  n?: number;
  /** Ay adı verilmişse 1-12. */
  month?: number;
  year?: number;
  /** Tek tarihte ayın günü, haftanın gününde 1 (pazartesi) - 7. */
  day?: number;
}

export interface ParsedPeriod {
  /** Metinde dönem yoksa boş; aracın varsayılanı kullanılır. */
  spec?: PeriodSpec;
  /** "geçen haftaya göre", "önceki döneme göre" gibi bir karşılaştırma istendi. */
  compare: boolean;
}

export interface DayRange {
  from: string;
  to: string;
}

export interface Period extends DayRange {
  label: string;
  /** Dönem bugünü içeriyor: henüz bitmedi. */
  running: boolean;
  previous: DayRange;
}

const MONTHS = ['ocak', 'subat', 'mart', 'nisan', 'mayis', 'haziran', 'temmuz', 'agustos', 'eylul', 'ekim', 'kasim', 'aralik'];
const MONTH_LABEL = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const DAYS = ['pazartesi', 'sali', 'carsamba', 'persembe', 'cuma', 'cumartesi', 'pazar'];
const DAY_LABEL = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'];
/** Uzun ad önce: "cumartesi" içinde "cuma" okunmaz. */
const DAY = `(${[...DAYS].sort((a, b) => b.length - a.length).join('|')})`;
const NUMBERS: Record<string, number> = {
  bir: 1, iki: 2, uc: 3, dort: 4, bes: 5, alti: 6, yedi: 7, sekiz: 8, dokuz: 9, on: 10, 'on bir': 11, 'on iki': 12, 'on dort': 14, 'on bes': 15, yirmi: 20, otuz: 30, altmis: 60, doksan: 90,
};
const N = `(\\d{1,3}|${Object.keys(NUMBERS).sort((a, b) => b.length - a.length).join('|')})`;
const CASE = '(?:ta|da|te|de|tan|dan|ten|den|taki|daki|teki|deki|in|un|nin|i|u)';
const NUMBER_WORDS = `(?:${Object.keys(NUMBERS).filter((w) => w !== 'bir').join('|')})`;
const count = (s: string) => NUMBERS[s] ?? Number(s);

/** Metinde ay adı (eksiz). */
export const MONTH_WORD = `(?:${MONTHS.join('|')}|ocag|aralig)`;

/**
 * "geçen haftaya göre", "önceki dönemle kıyasla", "geçen ayla karşılaştır".
 * "Geçen yılın aynı ayına göre" buraya girmez: sorulan dönem yıl değil aydır.
 */
const COMPARE = /\b(?:bir )?(?:gecen|onceki|gectigimiz) (hafta|ay|yil|sene|gun|donem)\w*(?: ayni (?:donem|gunler)\w*)?(?: ile)? (?:gore|nazaran|oranla|kiyasla\w*|karsilastir\w*)|\b(dun)e (?:gore|nazaran|oranla|kiyasla)\b/;

/** Önünde sayı ya da dönemi değiştiren bir sözcük olmayan yer. */
const BARE = `(?<!\\b(?:\\d+|${Object.keys(NUMBERS).join('|')}|kirk|elli|yetmis|seksen|yuz|her|son|kac|ilk|ikinci|gecen|onceki|gectigimiz|gelecek|yarim|bucuk) )\\b`;

type Rule = [RegExp, (m: RegExpMatchArray) => PeriodSpec | null];
const NAMED = new RegExp(
  `\\b(?:(20\\d\\d) )?(${MONTHS.join('|')}|ocag|aralig)(?:${CASE})?(?: ${CASE})?(?: ay(?:i|in|inin|inda|indaki)?)?(?: (20\\d\\d)(?: (?:de|da|te|ta))?)?\\b`,
);
/** Yanındaki söz günü kıyasa, birçok güne ya da şube adına çeviriyorsa gün okunmaz ("12 Kasım'a göre", "cuma günü ciroları", "29 Ekim şubesi"). */
const NOT_DAY = '(?!(?: [ae]| y[ae]| ile| y?l[ae])? (?:gore|nazaran|oranla|kiyas|karsilastir|kadar|dek|oncesi|sube|isletme|cadde|sokak|sokag|mahalle|bulvar|meydan|ortalama|genel|(?:ciro|satis|kar|gider)l[ae]r))';
/** Tek günün yanında başka bir şeyle kıyas isteniyor ("geçen cumanın cirosuyla karşılaştır"): neyle kıyaslanacağı okunamaz. */
const AGAINST = /\b(?:gore|nazaran|oranla|kiyas\w*|karsilastir\w*)\b/;
const singleDay = (s: PeriodSpec) => s.kind === 'date' || s.kind === 'weekday';
const DAY_SUFFIX = '(?: gun(?:u(?:n(?:un|ku|de(?:ki)?)?)?))';
const RULES: Rule[] = [
  [new RegExp(`(?<!\\d |\\bilk |\\ben cok \\w+ )\\b(\\d{1,2}) (${MONTHS.join('|')}|ocag|aralig)(?:${CASE})?(?: (20\\d\\d))?(?: ${CASE})?${DAY_SUFFIX}?\\b${NOT_DAY}`), (m) => {
    const [day, month, year] = [Number(m[1]), monthOf(m[2]), m[3] ? Number(m[3]) : undefined];
    // Yılsız 29 Şubat en yakın artık yıldadır.
    return day >= 1 && day <= Number(monthEnd(2024, month).slice(8)) ? { kind: 'date', day, month, ...(year ? { year } : {}) } : null;
  }],
  // Yalnız geçmişteki tek gün: "cuma günleri", "her cuma", "bu cuma", "hangi cuma günü" okunmaz.
  [new RegExp(`\\b(?:gecen|gectigimiz) ${DAY}(?:n?in|n?un|ki)?${DAY_SUFFIX}?\\b${NOT_DAY}`), (m) => ({ kind: 'weekday', day: DAYS.indexOf(m[1]) + 1 })],
  [new RegExp(`(?<!\\b(?:her|bu|gelecek|onumuzdeki|son|ilk|ikinci|hafta|hangi|kac|kacinci|butun|tum|cogu|bazi|\\d+|${Object.keys(NUMBERS).join('|')}) )\\b${DAY}${DAY_SUFFIX}\\b${NOT_DAY}`), (m) => ({ kind: 'weekday', day: DAYS.indexOf(m[1]) + 1 })],
  [new RegExp(`\\b(?:son )?${N} (gun|hafta)l[iu]k\\b`), (m) => days(count(m[1]) * (m[2] === 'gun' ? 1 : 7))],
  [/\bbugun(?:ku\w*|un)?\b/, () => ({ kind: 'today' })],
  [/\bdun(?:ku\w*|un)?\b/, () => ({ kind: 'yesterday' })],
  [/\bbu hafta(?:nin|ki\w*|da|yi)?\b/, () => ({ kind: 'week' })],
  [/\bgecen hafta(?:nin|ki\w*|da|yi)?\b/, () => ({ kind: 'lastWeek' })],
  [/\bbu ay(?:in|ki\w*|da|i)?\b/, () => ({ kind: 'month' })],
  [/\bgecen ay(?:in|ki\w*|da|i)?\b/, () => ({ kind: 'lastMonth' })],
  [/\bbu (?:yil|sene)(?:in|nin|ki\w*|i|yi)?\b/, () => ({ kind: 'year' })],
  [new RegExp(`\\bson ${N} gun\\w*`), (m) => days(count(m[1]))],
  [new RegExp(`\\bson ${N} hafta\\w*`), (m) => days(count(m[1]) * 7)],
  [new RegExp(`\\b(?:son ${N} ay(?:lik|in|da|i|daki)?|${N} aylik)\\b`), (m) => months(count(m[1] ?? m[2]))],
  // Tek başına "aylık", "haftalık": süren dönem. "6 aylık" yukarıda okundu; sayısı okunamayan dönem eşleşmez.
  [new RegExp(`${BARE}gunluk\\b`), () => ({ kind: 'today' })],
  [new RegExp(`${BARE}haftalik\\b`), () => ({ kind: 'week' })],
  [new RegExp(`${BARE}aylik\\b`), () => ({ kind: 'month' })],
  [new RegExp(`${BARE}(?:yillik|senelik)\\b`), () => ({ kind: 'year' })],
  [NAMED, (m) => (m[1] && m[3] ? null : {
    kind: 'named',
    month: monthOf(m[2]),
    ...(m[1] ?? m[3] ? { year: Number(m[1] ?? m[3]) } : {}),
  })],
];
const monthOf = (name: string) => (name === 'ocag' ? 1 : name === 'aralig' ? 12 : MONTHS.indexOf(name) + 1);
const days = (n: number): PeriodSpec | null => (n >= 1 && n <= 366 ? { kind: 'days', n } : null);
/** "Son bir ay" takvim ayının başı değil son 30 gündür; ayın ilk günü tek güne düşmez. */
const months = (n: number): PeriodSpec | null => (n === 1 ? { kind: 'days', n: 30 } : n > 1 && n <= 12 ? { kind: 'months', n } : null);

/** Bir dönemin yalnız bir parçasını ya da takvimdeki yerini soran yazımlar; dönem adından önce denetlenir. */
const PART = new RegExp(
  '\\b(?:hafta|ay|yil|sene)(?:nin|in)? ?(?:sonu|ici|basi|ortasi|ilk)\\w*' +
    `|\\b${MONTH_WORD}\\w*(?: ${CASE})?(?: ay\\w*)? (?:basi|baslari|ortasi|ortalari|sonu|sonlari)\\w*` +
    // "ilk altı aylık", "ikinci üç ay": takvimin belli bir bölümü, son aylar değil.
    `|\\b(?:ilk|birinci|ikinci|her|yilin|onceki) ${N} (?:ay|hafta|gun)\\w*` +
    `|\\bbir ${MONTH_WORD}\\b|\\b(?:gun|tarih) arali[gk]\\w*`,
);
/** "Saat aralığı" saat demektir; "saat Aralık ayında" ay adıdır. */
const HOUR_SPAN = new RegExp(`\\b(saat|zaman) (?:aralig\\w*|araliklar\\w*|aralik(?! (?:ay|20\\d\\d|${CASE}\\b)))\\b`, 'g');
/** Dönem adlarının ekleri. Adın yalnız başı benzeyen sözcük dönem değildir: "Nişantaşı", "Yıldız", "Ocakbaşı", "Senem". */
const MONTH_FORMS = `${MONTH_WORD}(?:[aeiu]|[dt][ae](?:n|ki\\w*)?|[iu]n(?:[aiu]|[dt]\\w*|ki\\w*)?|l[ae]r\\w*|l[iu][kg]\\w*|[iu]?m[iu]z\\w*|ki\\w*)?`;
const YEAR_FORMS =
  '(?:yil|sene)(?:[aei]|[dy][aei]n?|[dn][ae](?:n|ki\\w*)?|n?in(?:[aei]|[dk]\\w*)?|si\\w*|ki\\w*|l[ae]r\\w*|li[kg]\\w*|dir|[iu]?mi[iz]\\w*|(?:bas|son|orta)\\w*)?';
/** Okunan dönem çıkarıldıktan sonra kalırsa soru başka bir dönem de içeriyordur. */
const LEFTOVER = new RegExp(
  '\\b(?:bugune|dune|yarin\\w*|evvels\\w*|evvelki\\w*|hafta\\w*|ay|ayi|ayin|ayda|aya|aydan|ayin\\w*|ayki\\w*|aylik|aylar\\w*|gun|gunu|gunun|gunde|gunden|gune|gunluk|gunler\\w*|gunku' +
    `|${YEAR_FORMS}|${MONTH_FORMS}` +
    // "Marttan bu yana", "kasımdan sonra", "iki aydır": açık uçlu dönemler; dönem olarak okunmamış ay adı ve yazıyla sayı.
    `|yana|sonra\\w*|dunden|bugunden|aydir|gundur|ayni|yari|yarisi\\w*|gunduz\\w*|geceyari\\w*|iftar\\w*|sahur\\w*|gectigimiz|${NUMBER_WORDS}` +
    '|ceyre[kg]\\w*|donem\\w*|sezon\\w*|tarih\\w*|arasi\\w*|beri|itibaren|simdi\\w*|su an\\w*|suan\\w*|once|onceki\\w*|onceden|gecen\\w*|gelecek|onumuzdeki|son|saatten' +
    '|sabah\\w*|oglen?\\w*|ogleden|aksam\\w*|gece(?:leri|leyin|ki)?|ramazan(?!oglu)\\w*|bayram(?!pasa|oglu)\\w*|yazin|kisin|(?:bu|gecen) (?:yaz|kis|bahar)|ilkbahar\\w*|sonbahar\\w*|zamanlar\\w*' +
    '|(?:pazartesi|sali|carsamba|persembe|cuma|cumartesi|pazar)(?:ye|ya|yi|nin|leri|lari|ki|den|dan)?)\\b|\\d',
);
/** Dönem olmayan sayı ve sözcükler: "ilk 5", "en yoğun 3 saat", "3 garson", "geçen süre", "son giderler". */
const COUNT = `(?:\\d{1,2}|${NUMBER_WORDS})`;
const NOT_SPAN = `(?! (?:gun|hafta|ay|yil|sene|${MONTH_WORD})\\w*)`;
const HARMLESS = new RegExp(
  `\\b(?:ilk|en (?:yogun|buyuk|yuksek|fazla|iyi)|en cok \\w+) ${COUNT}\\b${NOT_SPAN}|(?<!\\b${MONTH_WORD}\\w* )\\b${COUNT} (?=(?:garson|kasiyer|personel|kategori|urun|gider|masraf)\\w*)` +
    '|\\b(?:yogun|kalabalik|hareketli) gecen\\b|\\bgecen (?:sure|zaman|vakit)\\w*|\\bson (?=(?:gelir|gider|masraf|harcama)\\w*)',
  'g',
);
/** Aynı dönemin başka yazımları. */
const SAME = (text: string) =>
  text
    .replace(/\bbu gun(ku\w*|un)?\b/g, 'bugun$1')
    .replace(/\b(bu|gecen|gectigimiz) (hafta|ay|yil|sene) icinde(?:ki)?\b/g, '$1 $2');
/** "Geçtiğimiz ay", "önceki ay": geçen ay. Yanında "geçen ay" da varsa ondan öncekidir, okunmaz. */
const LAST = /\b(?:gectigimiz|onceki) (hafta|ay)(?=(?:nin|ki\w*|da|yi|in|i)?\b)/g;

const UNIT: Partial<Record<PeriodKind, string>> = { week: 'hafta', lastWeek: 'hafta', month: 'ay', lastMonth: 'ay', named: 'ay', year: 'yil', yesterday: 'gun', today: 'gun' };

export const parsePeriod = (normalized: string): ParsedPeriod | null => readPeriod(normalized)?.period ?? null;

/** Dönem ve dönem sözcükleri çıkarıldıktan sonra kalan metin. */
export function readPeriod(normalized: string): { period: ParsedPeriod; rest: string } | null {
  // "Şubeler arası" bir tarih arası değildir.
  let rest = SAME(normalized).replace(HOUR_SPAN, '$1').replace(/\bsubeler arasi\w*/g, 'subeler');
  if (PART.test(rest)) return null;
  rest = rest.replace(HARMLESS, ' ');
  let unit: string | undefined;
  rest = rest.replace(COMPARE, (_all, a?: string, b?: string) => {
    unit = a === 'sene' ? 'yil' : b ? 'gun' : a;
    return ' ; ';
  });
  if (rest.search(LAST) >= 0) {
    if (/\bgecen (?:hafta|ay)/.test(rest)) return null;
    rest = rest.replace(LAST, 'gecen $1');
  }
  const found: PeriodSpec[] = [];
  for (const [re, make] of RULES) {
    for (let m = rest.match(re); m; m = rest.match(re)) {
      const spec = make(m);
      if (!spec) return null;
      found.push(spec);
      rest = rest.replace(re, ' ; ');
    }
  }
  if (LEFTOVER.test(rest) || new Set(found.map((s) => JSON.stringify(s))).size > 1) return null;
  let spec: PeriodSpec | undefined = found[0];
  if (spec && singleDay(spec) && AGAINST.test(rest)) return null;
  if (!unit || unit === 'donem') return { period: { spec, compare: !!unit }, rest };
  // "Geçen haftaya göre": dönem yazılmamışsa bu haftadır; yazılmışsa birimi aynı olmalı.
  spec ??= unit === 'hafta' ? { kind: 'week' } : unit === 'ay' ? { kind: 'month' } : unit === 'yil' ? { kind: 'year' } : { kind: 'today' };
  return UNIT[spec.kind] === unit ? { period: { spec, compare: true }, rest } : null;
}

const pad = (n: number) => String(n).padStart(2, '0');
const monthStart = (year: number, month: number) => new Date(Date.UTC(year, month - 1, 1)).toISOString().slice(0, 10);
const monthEnd = (year: number, month: number) => addDays(monthStart(year, month + 1), -1);
/** Aynı ay günü; ay daha kısaysa ayın son günü. */
const sameDay = (year: number, month: number, day: number) => {
  const end = monthEnd(year, month);
  return Number(end.slice(8)) < day ? end : `${end.slice(0, 8)}${pad(day)}`;
};

/**
 * Dönemin günleri ve karşılaştırılacağı önceki dönem. Süren dönem önceki
 * dönemin aynı uzunluktaki başıyla karşılaştırılır. Henüz başlamamış dönem `null`.
 */
export function resolvePeriod(spec: PeriodSpec, today: string): Period | null {
  const [y, m, d] = today.split('-').map(Number);
  const make = (label: string, from: string, to: string, prevFrom: string, prevTo: string): Period => ({ label, from, to, running: to === today, previous: { from: prevFrom, to: prevTo } });
  const shifted = (label: string, from: string, to: string, by: number) => make(label, from, to, addDays(from, -by), addDays(to, -by));
  const monday = addDays(today, 1 - isoWeekday(today));
  const runningMonth = (label: string) => make(label, monthStart(y, m), today, monthStart(y, m - 1), sameDay(y, m - 1, d));
  const fullMonth = (label: string, year: number, month: number) => make(label, monthStart(year, month), monthEnd(year, month), monthStart(year, month - 1), monthEnd(year, month - 1));
  /** Tek gün bir hafta önceki aynı günle karşılaştırılır. */
  const single = (day: string) => (day === today ? shifted('Bugün', day, day, 1) : shifted(DAY_LABEL[isoWeekday(day) - 1], day, day, 7));
  switch (spec.kind) {
    case 'today':
      return shifted('Bugün', today, today, 1);
    case 'yesterday':
      return shifted('Dün', addDays(today, -1), addDays(today, -1), 1);
    case 'week':
      return shifted('Bu hafta', monday, today, 7);
    case 'lastWeek':
      return shifted('Geçen hafta', addDays(monday, -7), addDays(monday, -1), 7);
    case 'month':
      return runningMonth('Bu ay');
    case 'lastMonth':
      return fullMonth('Geçen ay', y, m - 1);
    case 'year':
      return make('Bu yıl', `${y}-01-01`, today, `${y - 1}-01-01`, sameDay(y - 1, m, d));
    case 'days':
      return shifted(`Son ${spec.n} gün`, addDays(today, 1 - spec.n!), today, spec.n!);
    case 'months': {
      const from = monthStart(y, m - spec.n! + 1);
      return make(`Son ${spec.n} ay`, from, today, monthStart(y, m - 2 * spec.n! + 1), sameDay(y, m - spec.n!, d));
    }
    case 'named': {
      const month = spec.month!;
      const year = spec.year ?? (month <= m ? y : y - 1);
      if (year > y || (year === y && month > m)) return null;
      const label = `${MONTH_LABEL[month - 1]} ${year}`;
      return year === y && month === m ? runningMonth(label) : fullMonth(label, year, month);
    }
    case 'date': {
      let year = spec.year ?? y;
      const day = () => `${year}-${pad(spec.month!)}-${pad(spec.day!)}`;
      const real = () => Number(monthEnd(year, spec.month!).slice(8)) >= spec.day!;
      if (!spec.year) while (day() > today || !real()) year--;
      return day() > today || !real() ? null : single(day());
    }
    case 'weekday': {
      const back = (isoWeekday(today) - spec.day! + 7) % 7 || 7;
      return single(addDays(today, -back));
    }
  }
}

export const spanDays = (r: DayRange) => Math.round((Date.parse(r.to) - Date.parse(r.from)) / 86_400_000) + 1;

const dayText = (day: string) => {
  const locale = answerLocale();
  if (locale === 'tr-TR') return `${Number(day.slice(8))} ${MONTH_LABEL[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}`;
  return new Intl.DateTimeFormat(locale, { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(`${day}T00:00:00Z`));
};
/** "1 Aralık 2026 – 21 Aralık 2026"; tek günse tek tarih. */
export const rangeText = (r: DayRange) => (r.from === r.to ? dayText(r.from) : `${dayText(r.from)} – ${dayText(r.to)}`);

/** Dönemin adı soranın dilinde. `label` Türkçe kalır: dönem onunla karşılaştırılır ve iletiyle saklanır. */
export function periodLabel(p: Period): string {
  const last = /^Son (\d+) (gün|ay)$/.exec(p.label);
  if (last) return last[2] === 'gün' ? say('Son {n} gün', { n: last[1] }) : say('Son {n} ay', { n: last[1] });
  const locale = answerLocale();
  if (locale !== 'tr-TR' && / 20\d\d$/.test(p.label)) {
    return new Intl.DateTimeFormat(locale, { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(new Date(`${p.from}T00:00:00Z`));
  }
  if (locale !== 'tr-TR' && DAY_LABEL.includes(p.label)) return new Intl.DateTimeFormat(locale, { timeZone: 'UTC', weekday: 'long' }).format(new Date(`${p.from}T00:00:00Z`));
  return say(p.label);
}

/** Sunucunun Türkçe ay adı ("Temmuz 2026") soranın dilinde; ay adı değilse aynen kalır. */
export function monthText(label: string): string {
  const [name, year] = label.split(' ');
  const month = MONTH_LABEL.indexOf(name ?? '');
  const locale = answerLocale();
  if (locale === 'tr-TR' || month < 0 || !/^\d{4}$/.test(year ?? '')) return label;
  return new Intl.DateTimeFormat(locale, { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(new Date(Date.UTC(Number(year), month, 1)));
}
