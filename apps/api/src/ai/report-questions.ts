/**
 * Dönem okuyan rapor sorularının eşleşmesi (saf mantık). Metin `normalizeTr`
 * ile sadeleştirilmiş gelir. Kural: başka dönemin ya da başka konunun
 * rakamı verilmez. Konu tanınıp dönem okunamazsa ya da iki konu birden
 * sorulursa sonuç `null` olur ve soru hazır yanıtsız kalır.
 */
import { parsePeriod, PeriodSpec } from './period';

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
}

const MONTH: PeriodSpec = { kind: 'month' };
const SOLD = /\b(?:sat(?:is|ti|an|iyor|mis|tik|ilan)\w*|ciro\w*|hasilat\w*)/;
const STAFF = /\b(?:garson|kasiyer|personel|calisan|eleman)\w*|\bkim(?:ler)?\b/;
const PROFIT = '\\bkar(?:i|in|im|imiz|imizi|da|dan|li|liyiz|lilik\\w*|liligi\\w*)?\\b|\\bmarj\\w*|\\bzarar\\w*|\\bnet kazan\\w*';
/** Şube şube döküm isteyen soru; "bütün şubeler" toplamı ister. */
const PER_BRANCH = '(?<!tum |butun )\\bsubeler\\w*|\\bhangi sube\\w*|\\bsube (?:bazinda|basina)\\b|\\ben az\\b';
const EXPENSE = /\bgider(?!ken|me|il|di|se)\w*|\bmasraf\w*|\bharca(?:ma|dik)\w*/;

export const REPORT_RULES: ReportRule[] = [
  {
    key: 'sales_by_category', period: MONTH,
    all: [/\bkategori\w*/, SOLD],
    not: new RegExp(`${PROFIT}|${PER_BRANCH}|\\b(?:gider|masraf|harcama|fatura|stok|odeme|indirim|iade|iptal|ikram|maliyet|saat|personel|garson|kasiyer|calisan)\\w*`),
  },
  {
    key: 'busiest_hours', period: MONTH,
    all: [/\bsaat\w*/, /\b(?:yogun|kalabalik|hareketli)\w*|\ben cok (?:sat|fis|siparis|musteri)\w*/],
    not: new RegExp(`${PER_BRANCH}|\\b(?:ciro|hasilat|gelir|kazan|urun|kategori|personel|garson|kadro|vardiya|mola|sakin|iptal|iade)\\w*`),
  },
  {
    key: 'staff_sales', period: MONTH,
    all: [STAFF, SOLD],
    not: new RegExp(`${PROFIT}|${PER_BRANCH}|\\b(?:urun|kategori|saat|izin|vardiya|mesai|maas|prim|mola|gider|masraf|maliyet|indirim|iade|iptal|ikram|zayi|silin|misafir|musteri|kuver|odeme|hazir|calisiyor|kisi|ekran|onay|yetki)\\w*`),
  },
  {
    key: 'cancellations', period: MONTH,
    all: [/\biptal\w*|\bzayi\w*|\bsilin(?:en|di|mis)\w*/],
    not: new RegExp(`${STAFF.source}|${PER_BRANCH}|\\b(?:vardiya|izin|fatura|abonelik|rezervasyon|gorev|uyelik|davet|talep|onay|odeme|cari|gider|masraf|kategori|saat|ekran|hesabim|kayit|recete|menu|bedel)\\w*`),
  },
  {
    key: 'branch_change', period: MONTH, compares: true,
    all: [/\bsube\w*/],
    not: new RegExp(`${PROFIT}|\\b(?:gider|masraf|harcama|gelir|kategori|saat|mola|iptal|zayi|silin|personel|garson|kasiyer|calisan|vardiya|izin|stok|urun|odeme|misafir|musteri|kuver|fatura|indirim|iade|ikram|fis|adisyon|sepet|gorev)\\w*`),
  },
  {
    key: 'net_profit', period: MONTH,
    all: [new RegExp(PROFIT)],
    not: new RegExp(`${PER_BRANCH}|\\bbrut\\b|\\bkar (?:pay|yag|topu)\\w*|\\b(?:urun|menu|recete|kategori|garson|personel|kisi|hangi|saat)\\w*`),
  },
  {
    key: 'income_expense', period: { kind: 'months', n: 6 }, months: true,
    all: [/\bgelir\w*|\bciro\w*/, EXPENSE],
    not: new RegExp(`${PROFIT}|${PER_BRANCH}|\\b(?:oran|kategori|urun|personel|hangi)\\w*|\\bkisi basi`),
  },
  {
    key: 'staff_breaks', period: MONTH,
    all: [/\bmola\w*/, /\b(?:sure(?!dir)\w*|ne kadar|kac (?:dakika|dk|saat|kez|kere|defa)|dakika\w*|uzun\w*|toplam\w*|yapti\w*|yapan\w*|yapmis\w*|kullan\w*|rapor\w*)/],
    not: /\b(?:su an|suan|simdi|hakki|kural|vardiya|satis|ciro|maliyet)\w*|\ben az\b/,
  },
];
const BY_KEY = new Map(REPORT_RULES.map((r) => [r.key, r]));

/** Nasıl yapılır, neden ve tahmin soruları ile yalnız bir kanalı ya da ödeme türünü soranlar bu raporların konusu değildir. */
const OTHER_QUESTION =
  /\bnasil (?:hesap|yap|ed|gir|ekle|sil|gorur|gorebil|bul|cikar|al|iptal|artir)\w*|\b(?:iptal|kar) et(?:mek|sem|eyim|ebil\w*)\b|\b(?:neden|niye|nicin|yorumla\w*|analiz\w*|oner\w*|degerlendir\w*|iyilestir\w*|hedef\w*|tahmin\w*|ongoru\w*|butce\w*|beklenen\w*|paket\w*|online|yemeksepeti|trendyol\w*|kanal\w*|masa\w*|nakit\w*|kart\w*|numara\w*|nolu)\b/;
const CHANGED = /\b(?:degis|art(?:ti|is|mis|an)|dus(?:tu|us|mus|en)|buyu(?:du|me|yen)|gerile|azal)\w*/;
const COMPARING = /\b(?:gore|nazaran|oranla|kiyasla\w*|karsilastir\w*)\b/;

/** Aracın kabul ettiği dönem; metinde yoksa varsayılanı. Uymuyorsa `null`. */
export function reportPeriodOf(key: string, normalized: string): PeriodSpec | null {
  const rule = BY_KEY.get(key)!;
  const p = parsePeriod(normalized);
  if (!p || (p.compare && !rule.compares)) return null;
  const spec = p.spec ?? rule.period;
  if (spec.kind === 'months' && !rule.months) return null;
  // Bitmemiş gün, bitmiş günle karşılaştırılmaz.
  if (spec.kind === 'today' && rule.compares) return null;
  return spec;
}

/**
 * Rapor sorusu eşleşmesi: araç anahtarı; `null` konu tanındı ama yanıtlanamaz;
 * `undefined` bu raporların sorusu değil (diğer araçlara bakılır).
 */
export function matchReport(n: string): string | null | undefined {
  if (OTHER_QUESTION.test(n) || (/\bortalama/.test(n) && !/\bmola/.test(n))) return undefined;
  const p = parsePeriod(n);
  const hits = REPORT_RULES.filter((r) => r.all.every((re) => re.test(n)) && !r.not?.test(n) && (r.key !== 'branch_change' || (p ? p.compare : COMPARING.test(n)) || (CHANGED.test(n) && SOLD.test(n))));
  if (hits.length > 1) return null;
  if (hits.length) {
    const { key } = hits[0];
    // "Kategori cirosu nasıl değişti": karşılaştırmayan rapor değişimi söyleyemez.
    if (!hits[0].compares && CHANGED.test(n)) return null;
    if (reportPeriodOf(key, n)) return key;
    // Fiş ya da belge numarası dönem sayılmaz: tek kayıt aracı arar.
    if (!p && /\d/.test(n) && /\b(?:fis|adisyon|fatura|belge)/.test(n)) return undefined;
    // "Bugün şubelerde ciro düştü mü": günlük şube cirosu aynı saatle karşılaştırır.
    return key === 'branch_change' && p?.spec?.kind === 'today' && !p.compare ? undefined : null;
  }
  // Gider özeti yalnız bu ayı gösterir; başka dönemin gideri gelir-gider raporundan okunur.
  if (EXPENSE.test(n) && !/\bkisi basi/.test(n) && p?.spec?.kind !== 'month' && (!p || p.spec || p.compare)) {
    return !BY_KEY.get('income_expense')!.not!.test(n) && reportPeriodOf('income_expense', n) ? 'income_expense' : null;
  }
  return undefined;
}
