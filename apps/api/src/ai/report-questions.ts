/**
 * Dönem okuyan rapor sorularının eşleşmesi (saf mantık). Metin `normalizeTr`
 * ile sadeleştirilmiş gelir. Kural: başka dönemin ya da başka konunun
 * rakamı verilmez. Konu tanınıp dönem okunamazsa ya da iki konu birden
 * sorulursa sonuç `null` olur ve soru hazır yanıtsız kalır.
 *
 * Yasaklı sözcük listesi hiçbir zaman tamamlanmaz. Bu yüzden tersi yapılır:
 * dönem, şube adı, konunun kendi sözcükleri ve gündelik soru sözcükleri
 * çıkarılınca tanınmayan bir sözcük kalıyorsa ("lahmacun kâr marjı",
 * "Bostancı net kâr") soru başka bir şey soruyordur ve rakam verilmez.
 */
import { MONTH_WORD, parsePeriod, PeriodSpec, readPeriod } from './period';

export interface ReportRule {
  key: string;
  /** Metinde dönem yoksa kullanılan dönem. */
  period: PeriodSpec;
  /** "Son 6 ay" gibi ay ay dökümler. */
  months?: boolean;
  /** Önceki dönemle karşılaştırır. */
  compares?: boolean;
  /** Hepsi geçmeli. */
  all: RegExp[];
  /** Biri geçerse bu konu değildir. */
  not?: RegExp;
  /** Konunun kendi sözcükleri (sözcüğün tamamı); bunların dışında kalan sözcük tanınmaz. */
  words: RegExp;
}

const MONTH: PeriodSpec = { kind: 'month' };
const SOLD = /\b(?:sat(?:is|ti|an|iyor|mis|tik|ilan)\w*|ciro\w*|hasilat\w*)/;
const STAFF = /\b(?:garson|kasiyer|personel|calisan|eleman)\w*|\bkim(?:ler)?\b/;
const PROFIT = '\\bkar(?:i|ini|inin|in|im|imi|imiz|imizi|imizin|da|dan|li|liyiz|lilik\\w*|liligi\\w*)?\\b|\\bmarj(?:i|in|im|imiz|imizi|inin|lar\\w*)?\\b|\\bzarar\\w*|\\bnet kazan\\w*';
/** Şube şube döküm isteyen soru; "bütün şubeler" toplamı ister. */
const PER_BRANCH = '(?<!tum |butun )\\bsubeler\\w*|\\bhangi sube\\w*|\\bsube (?:bazinda|basina)\\b|\\ben az\\b|\\ben (?!yogun)(?:\\w+ ){1,3}sube\\w*|\\b(?:kar|zarar) eden sube';
const EXPENSE = /\bgider(?!ken|me|il|di|se)\w*|\bmasraf\w*|\bharca(?:ma|dik)\w*/;
const CHANGED = /\b(?:degis(?!tir)|art(?:ti|is|mis|an)|dus(?:tu|us|mus|en)|buyu(?:du|me|yen)|gerile|azal)\w*/;

/** Verilen kalıplardan birine baştan sona uyan sözcük. */
const only = (...parts: (string | RegExp)[]) => new RegExp(`^(?:${parts.map((p) => (typeof p === 'string' ? p : p.source)).join('|')})$`);
/** Hangi raporda geçerse geçsin sorunun konusunu değiştirmeyen sözcükler. */
const PLAIN = only(
  'ne|neler|neydi|nedir|nasil(?:di|dir)?|kac(?:ti|tir|ar|ta)?|kadar(?:di|dir)?|sadece|yalniz(?:ca)?|hangi(?:si|leri)?(?:dir|ydi|nde|nin)?|m[iu](?:yiz|yim|dir|ydi|sin|siniz|sun|sunuz|yuz)?',
  'var(?:di|mis|dir)?|yok(?:tu)?|ol(?:du\\w*|mus|muslar|an|anlar|uyor\\w*|ur|arak)|bu|su|o|bir|her|tum|tumu|butun|hepsi(?:nin)?|genel\\w*|toplam\\w*|en|cok|fazla|yuksek|iyi|buyuk|daha|ile|ve|veya|ya|da|de|ki|gibi|gore|icin|bazinda|bazli|itibariyla',
  'yap(?:ti|tik|tilar|ildi|mis|mislar|an|anlar|iyor\\w*|ilan|ilmis)|et(?:ti|tik|tiler|mis|misiz)|ed(?:iyor\\w*|er|eriz|ildi|ilen|ilenler|ilmis|en|enler)|gel(?:di|iyor\\w*|en|mis)|git(?:ti|mis)|gidiyor\\w*|kal(?:di|dik|mis)|cik(?:ti|iyor|mis)|veri(?:yor\\w*|ldi|len)|verdik',
  'bana|bize|bizim|benim|lutfen|acaba|peki|merhaba|selam|tamam|goster\\w*|listele\\w*|sirala\\w*|soyle\\w*|ver|verir|ozetle\\w*|hesapla(?:r|yin)?|paylas\\w*|gormek|ogrenmek|bilmek|istiyor\\w*|isterim|isteriz',
  'rapor\\w*|ozet\\w*|durum\\w*|tablo\\w*|liste\\w*|dagilim\\w*|dokum\\w*|detay\\w*|ayrinti\\w*|tutar\\w*|miktar\\w*|sayi(?:si|sini|lar\\w*)?|adet\\w*|rakam\\w*|lira|tl|oran\\w*|yuzde\\w*',
  'isletme\\w*|sirket\\w*|dukkan\\w*|restoran\\w*|mekan\\w*|sube\\w*',
);

export const REPORT_RULES: ReportRule[] = [
  {
    key: 'sales_by_category', period: MONTH,
    all: [/\bkategori\w*/, SOLD],
    not: new RegExp(`${PROFIT}|${PER_BRANCH}|\\b(?:gider|masraf|harcama|fatura|stok|odeme|indirim|iade|iptal|ikram|maliyet|saat|personel|garson|kasiyer|calisan)\\w*`),
    words: only('kategori\\w*|pay\\w*|gelir\\w*|basina', SOLD),
  },
  {
    key: 'busiest_hours', period: MONTH,
    all: [/\bsaat\w*/, /\b(?:yogun|kalabalik|hareketli)\w*|\ben cok (?:sat|fis|siparis|musteri)\w*/],
    not: new RegExp(`${PER_BRANCH}|\\b(?:ciro|hasilat|gelir|kazan|urun|kategori|personel|garson|kadro|vardiya|mola|sakin|iptal|iade)\\w*|\\bne sat`),
    words: only('saat\\w*|yogun\\w*|kalabalik\\w*|hareketli\\w*|fis\\w*|siparis\\w*|musteri\\w*|dilim\\w*|kesil\\w*|basina', SOLD),
  },
  {
    key: 'staff_sales', period: MONTH,
    all: [STAFF, SOLD],
    not: new RegExp(`${PROFIT}|${PER_BRANCH}|\\b(?:urun|kategori|saat|izin|vardiya|mesai|maas|prim|mola|gider|masraf|maliyet|indirim|iade|iptal|ikram|zayi|silin|misafir|musteri|kuver|odeme|hazir|calisiyor|kisi|ekran|onay|yetki)\\w*`),
    words: only('performans\\w*|basina|kim(?:ler|in|lerin)?', STAFF, SOLD),
  },
  {
    key: 'cancellations', period: MONTH,
    all: [/\biptal\w*|\bzayi\w*|\bsilin(?:en|di|mis)\w*/],
    not: new RegExp(`${STAFF.source}|${PER_BRANCH}|\\b(?:vardiya|izin|fatura|abonelik|rezervasyon|gorev|uyelik|davet|talep|onay|odeme|cari|gider|masraf|kategori|saat|ekran|hesabim|kayit|recete|menu|bedel)\\w*|\\biptal mi\\b`),
    words: only('iptal\\w*|zayi\\w*|silin(?:en|di|mis)\\w*|iade\\w*|fire\\w*|urun\\w*|fis\\w*|adisyon\\w*|siparis\\w*|satis\\w*|stok\\w*|kalem\\w*'),
  },
  {
    key: 'branch_change', period: MONTH, compares: true,
    all: [/\bsube\w*/],
    not: new RegExp(`${PROFIT}|\\b(?:gider|masraf|harcama|gelir|kategori|saat|mola|iptal|zayi|silin|personel|garson|kasiyer|calisan|vardiya|izin|stok|urun|odeme|misafir|musteri|kuver|fatura|indirim|iade|ikram|fis|adisyon|sepet|gorev)\\w*`),
    words: only('fark\\w*|degisim\\w*|performans\\w*|gidisat\\w*', SOLD, CHANGED),
  },
  {
    key: 'net_profit', period: MONTH,
    all: [new RegExp(PROFIT)],
    not: new RegExp(`${PER_BRANCH}|\\bbrut\\b|\\bkar (?:pay|yag|topu|tatil|lasti|var mi)\\w*|\\b(?:urun|menu|recete|kategori|garson|personel|kisi|hangi|saat)\\w*`),
    words: only(PROFIT, 'net|tahmini|gelir\\w*|ciro\\w*|kazan(?:c|di|iyor)\\w*', EXPENSE),
  },
  {
    key: 'income_expense', period: { kind: 'months', n: 6 }, months: true,
    all: [/\bgelir\w*|\bciro\w*/, EXPENSE],
    not: new RegExp(`${PROFIT}|${PER_BRANCH}|\\b(?:oran|kategori|urun|personel|hangi)\\w*|\\bkisi basi`),
    words: only('gelir\\w*|ciro\\w*|fark\\w*|net', EXPENSE),
  },
  {
    key: 'staff_breaks', period: MONTH,
    all: [/\bmola\w*/, /\b(?:sure(?!dir)\w*|ne kadar|kac (?:dakika|dk|saat|kez|kere|defa)|dakika\w*|uzun\w*|toplam\w*|yapti\w*|yapan\w*|yapmis\w*|kullan\w*|rapor\w*)/],
    not: /\b(?:su an|suan|simdi|hakki|kural|vardiya|satis|ciro|maliyet)\w*|\ben az\b/,
    words: only('mola\\w*|sure\\w*|dakika\\w*|dk|saat\\w*|kez|kere|defa|uzun\\w*|kullan\\w*|ortalama\\w*|as(?:an|anlar|ti|ildi|ilan)|kisi\\w*|kim(?:ler|in|lerin)?|basina', STAFF),
  },
];
const BY_KEY = new Map(REPORT_RULES.map((r) => [r.key, r]));

/** Bir şubeyi ya da kalemi dışarıda bırakan soru; raporlar bunu hesaplamaz. */
export const EXCLUDING = /\b(?:haric\w*|disinda\w*|degil|olmadan)\b/;
/** Nasıl yapılır, neden ve tahmin soruları ile yalnız bir kanalı ya da ödeme türünü soranlar bu raporların konusu değildir. */
const OTHER_QUESTION =
  /\bnasil (?:hesap|yap|ed|gir|ekle|sil|gorur|gorebil|bul|cikar|al|iptal|artir)\w*|\b(?:iptal|kar) et(?:mek|sem|eyim|ebil\w*)\b|\b(?:neden|niye|nicin|yorumla\w*|analiz\w*|oner\w*|degerlendir\w*|iyilestir\w*|hedef\w*|tahmin(?!i\b)\w*|ongoru\w*|butce\w*|beklenen\w*|paket\w*|online|yemeksepeti\w*|trendyol\w*|kanal\w*|masa\w*|nakit\w*|kart\w*|numara\w*|nolu)\b/;
const COMPARING = /\b(?:gore|nazaran|oranla|kiyasla\w*|karsilastir\w*)\b/;
/** Kasım ve Eylül kişi adı da olur: "garson Kasım", "Kasım ne kadar mola yaptı". */
const MONTH_AS_NAME = new RegExp(
  `\\b(?:garson|kasiyer|personel|calisan|eleman) ${MONTH_WORD}\\b(?! (?:ay|20\\d\\d|[td][ae]\\b))|(?<!20\\d\\d )\\b${MONTH_WORD} (?:ne kadar|kac)\\b`,
);

/** Aracın kabul ettiği dönem; metinde yoksa varsayılanı. Uymuyorsa `null`. */
export function reportPeriodOf(key: string, normalized: string): PeriodSpec | null {
  const rule = BY_KEY.get(key)!;
  const p = parsePeriod(normalized);
  if (!p || (p.compare && !rule.compares)) return null;
  const spec = p.spec ?? rule.period;
  if (spec.kind === 'months' && !rule.months) return null;
  // Bitmemiş gün, bitmiş günle karşılaştırılmaz.
  if (spec.kind === 'today' && rule.compares) return null;
  if (spec.kind === 'named' && key.startsWith('staff_') && MONTH_AS_NAME.test(normalized)) return null;
  return spec;
}

/** Dönem, konu ve gündelik sözcükler çıkarılınca kalan, tanınmayan sözcükler. Dönem okunamıyorsa boş. */
export function unknownWords(key: string, normalized: string): string[] {
  const { words } = BY_KEY.get(key)!;
  const rest = (readPeriod(normalized)?.rest ?? '').replace(/\burun (?=kategori)/g, '').replace(/ getir(?:ir misin\w*|in)?$/, '').replace(/\b(rapor\w*|tablo\w*) (?:cikar|hazirla)\w*/, '$1');
  return (rest.match(/[a-z0-9]+/g) ?? []).filter((w) => !PLAIN.test(w) && !words.test(w));
}

/** Tanınmayan sözcüklerin hepsi "Bostancı şubesinde" gibi bir ad mı? Araç bu adı arar ve bulamadığını söyler. */
const namesUnit = (normalized: string, unknown: string[]) =>
  new RegExp(`\\b${unknown.join(' ')} (?:sube(?!ler)|isletme(?!ler))\\w*`).test(normalized);

// ---- Şube ve işletme adları ----

const SUFFIX = '(?:[yns]?(?:in|un|i|u|a|e)|n?[dt][ae]n?(?:ki\\w*)?)';
/** Tek başına yazılınca ad sayılmayan sözcükler; "Yeni şubesinde" gibi yazılırsa addır. */
const COMMON_NAME = only('ana|yeni|eski|kucuk|orta|ust|alt|ic|dis|ilk|son|acik|kapali');

export interface NamedUnit {
  name: string;
  /** Adın hemen ardından yazılan sözcük. */
  marker?: 'sube' | 'isletme';
}

/** Şube ya da işletme adının karşılaştırılan hâli. */
export const unitName = (normalized: string) => normalized.replace(/ (?:sube(?:si)?|isletmesi)$/, '');

/** Başka anlamı da olan ad (bir ay, konu ya da gündelik sözcük) yanında "şube" ister. */
function needsMarker(name: string): boolean {
  if (/^sube \d+$/.test(name)) return false;
  // "Kadıköy 2" bir addır; "19 Mayıs" tarih de olabilir.
  const words = name.replace(/\b\d+\b/g, '').replace(/\s+/g, ' ').trim();
  const p = readPeriod(words);
  if (words.length < 3 || !p || p.period.spec) return true;
  return words.split(' ').every((w) => COMMON_NAME.test(w) || PLAIN.test(w) || REPORT_RULES.some((r) => r.words.test(w)));
}

/**
 * Metindeki şube ve işletme adlarını bulur ve çıkarır; uzun ad önce aranır.
 * Yalnız ad ve ad durumu ekleri eşleşir: "Gar" şubesi "garson" sözcüğünde
 * bulunmaz. `names` `unitName(normalizeTr(ad))` biçimindedir.
 */
export function takeNames(normalized: string, names: string[]): { rest: string; found: NamedUnit[] } {
  let rest = normalized;
  const found: NamedUnit[] = [];
  for (const name of [...new Set(names)].sort((a, b) => b.length - a.length)) {
    if (!name || !rest.includes(name)) continue;
    const marker = '(?: ((?:sube|isletme)(?!ler)\\w*))';
    const re = new RegExp(`\\b${name}(?:${SUFFIX})?(?: ${SUFFIX})?${marker}${needsMarker(name) ? '' : '?'}(?![a-z0-9])`);
    for (let m = rest.match(re); m; m = rest.match(re)) {
      found.push({ name, ...(m[1] ? { marker: m[1].startsWith('sube') ? ('sube' as const) : ('isletme' as const) } : {}) });
      rest = rest.replace(re, ` ; ${m[1] ?? 'subesi'} `).replace(/\s+/g, ' ').trim();
    }
  }
  return { rest, found };
}

/** Eşleşme sonucu: araç anahtarı ya da `null` (rakam verilmez). Boşsa diğer araçlara bakılır. */
export interface ReportMatch {
  key?: string | null;
  /** Konu bir satış raporuna benziyor ama başka bir şey soruyor: hazır satış araçları da yanıtlamamalı. */
  foreign?: boolean;
}

/** Rapor sorusu eşleşmesi. `names`: soranın bildiği şube ve işletme adları (`unitName` biçiminde). */
export function matchReport(normalized: string, names: string[] = []): ReportMatch {
  const n = takeNames(normalized, names).rest;
  if (OTHER_QUESTION.test(n) || /\bgetir (?:de|den|in|yemek\w*)\b/.test(n) || (/\bortalama/.test(n) && !/\bmola/.test(n))) return {};
  const p = parsePeriod(n);
  const hits = REPORT_RULES.filter((r) => r.all.every((re) => re.test(n)) && !r.not?.test(n) && (r.key !== 'branch_change' || (p ? p.compare : COMPARING.test(n)) || (CHANGED.test(n) && SOLD.test(n))))
    // "Molada ne kadar kaldı" geçmiş bir dönem için sorulmadıysa şu anı sorar.
    .filter((r) => r.key !== 'staff_breaks' || !/\bmolada\b/.test(n) || (!!p?.spec && p.spec.kind !== 'today'));
  if (hits.length > 1) return { key: null };
  // Gider özeti yalnız bu ayı gösterir; başka dönemin gideri gelir-gider raporundan okunur.
  const otherExpense = EXPENSE.test(n) && !/\bkisi basi\b/.test(n) && p?.spec?.kind !== 'month' && (!p || !!p.spec || p.compare);
  if (hits.length) {
    const { key, compares } = hits[0];
    if (EXCLUDING.test(n)) return { key: null };
    // "Kategori cirosu nasıl değişti": karşılaştırmayan rapor değişimi söyleyemez.
    if (!compares && CHANGED.test(n)) return { key: null };
    if (reportPeriodOf(key, n)) {
      const unknown = unknownWords(key, n);
      if (!unknown.length || namesUnit(n, unknown)) return { key };
      return otherExpense ? { key: null } : { foreign: true };
    }
    // Fiş ya da belge numarası dönem sayılmaz: tek kayıt aracı arar.
    if (!p && /\d/.test(n) && /\b(?:fis|adisyon|fatura|belge)/.test(n)) return {};
    // "Bugün şubelerde ciro düştü mü": günlük şube cirosu aynı saatle karşılaştırır.
    return key === 'branch_change' && p?.spec?.kind === 'today' && !p.compare ? {} : { key: null };
  }
  if (otherExpense) {
    if (EXCLUDING.test(n) || BY_KEY.get('income_expense')!.not!.test(n) || !reportPeriodOf('income_expense', n)) return { key: null };
    const unknown = unknownWords('income_expense', n);
    return { key: !unknown.length || namesUnit(n, unknown) ? 'income_expense' : null };
  }
  // "Geçen dönem şube ciroları": hangi dönem olduğu belli değil, bugünün cirosu yanıt değildir.
  if (!p && SOLD.test(n) && /\b(?:gecen|onceki|son) donem/.test(n)) return { key: null };
  return {};
}
