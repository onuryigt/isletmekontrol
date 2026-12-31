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
import { MONTH_WORD, parsePeriod, PeriodKind, PeriodSpec, readPeriod } from './period';

export interface ReportRule {
  key: string;
  /** Metinde dönem yoksa kullanılan dönem. */
  period: PeriodSpec;
  /** "Son 3 ay" gibi birkaç aylık dönemi kabul eder. */
  months?: boolean;
  /** Yanıt ay ay dökülür: "aylık" dönem değil dökümdür. */
  monthly?: boolean;
  /** Önceki dönemle karşılaştırır. */
  compares?: boolean;
  /** Hepsi geçmeli. */
  all: RegExp[];
  /** Biri geçerse bu konu değildir. */
  not?: RegExp;
  /** Şubeleri ayrı ayrı gösterir; diğerleri tek toplam verir ve "her şube" sorusunu yanıtlamaz. */
  byBranch?: boolean;
  /**
   * Önce denenen dar kural (hazır sorular): sorunun bütün sözcükleri tanınıyorsa eşleşir,
   * tanınmıyorsa soru hiç denenmemiş gibi diğer kurallara kalır.
   */
  first?: boolean;
  /** Tanınmayan sözcükler kişi adı olabilir: "Ali hangi ürünleri sattı". Ad kayıtlarda aranır, bulunamazsa söylenir. */
  person?: boolean;
  /** Yalnız sorusunda bugünden başka bir dönem yazılıysa eşleşir. */
  asksPeriod?: boolean;
  /** Aracın kabul etmediği dönem. */
  refuses?: (spec: PeriodSpec) => boolean;
  /** Konunun kendi sözcükleri (sözcüğün tamamı); bunların dışında kalan sözcük tanınmaz. */
  words: RegExp;
}

const MONTH: PeriodSpec = { kind: 'month' };
const SOLD = /\b(?:sat(?:is|ti|an|iyor|mis|tik|ilan)\w*|ciro\w*|hasilat\w*)/;
/** Gün gün döküm isteyen yazımlar; dönem değil dökümdür. */
const DAILY_ASKED = /\bgun gun\b|\bgunlere gore\b|\bgun (?:bazinda|bazli)\b|\bgunluk (?:\w+ )?(?:trend|seyi?r|dagilim|dokum)/;
const DAILY = /\bgun gun\b|\bgunlere gore\b|\bgun (?:bazinda|bazli)\b|\bgunluk(?= (?:\w+ )?(?:trend|seyi?r|dagilim|dokum))/g;
/** "Ne satılıyor", "satılan": ürün sorularında edilgen yazım da geçer. */
const SELLS = new RegExp(`${SOLD.source}|\\bsatil\\w*`);
const STAFF = /\b(?:garson|kasiyer|personel|calisan|eleman)\w*|\bkim(?:ler)?\b|\bsatis yapan kisi\w*/;
const PROFIT = '\\bkar(?:i|ini|inin|in|im|imi|imiz|imizi|imizin|da|dan|li|liyiz|lilik\\w*|liligi\\w*)?\\b|\\bmarj(?:i|in|im|imiz|imizi|inin|lar\\w*|[iu]?(?:ni|na|nda|mda|mizin|mizda))?\\b|\\bzarar\\w*|\\bnet kazan\\w*';
const UNIT = '(?:sube|isletme|dukkan|restoran|mekan)';
/** Şube şube döküm isteyen ya da şubeleri sıralayan soru; "bütün şubeler" toplamı ister. */
const PER_BRANCH = new RegExp(
  [
    `(?<!tum |butun )\\b${UNIT}l[ae]r\\w*`,
    `\\b(?:her (?:bir )?|hangi |kac |${UNIT} )${UNIT}\\w*`,
    `(?<!; )\\b${UNIT} (?:bazinda|bazli|basina|basi|dagilim\\w*|dokum\\w*|sirala\\w*|liste(?:si|le)\\w*)`,
    `\\b${UNIT}y?[ae] gore\\b`,
    `\\ben (?!yogun)(?:\\w+ ){1,3}${UNIT}\\w*`,
    `\\b(?:kar|zarar)(?:da|li) (?:olan )?${UNIT}\\w*`,
    `\\b(?:olan|olmayan|eden|etmeyen|yapan|yapmayan|veren|vermeyen|goren) ${UNIT}\\w*`,
  ].join('|'),
);
const EXPENSE = /\bgider(?!ken|me|il|di|se)\w*|\bmasraf\w*|\bharca(?:ma|dik|dim|diniz|digim)\w*/;
const CHANGED = /\b(?:degis(?!tir)|art(?:ti|is|iyor|mis|an)|dus(?:tu|us|uyor|mus|en)|buyu(?:du|me|yen|yor)|gerile|azal)\w*/;
/** "Hangi şube büyüdü", "en çok düşen şube": ölçü yazılmasa da ciro sorulur. */
const CHANGED_BRANCH = /^(?!.*\bdegis)(?=.*\b(?:hangi sube|en (?:\w+ ){1,3}sube))/;
/** Ciro farkının nedenini soran araç ve sorusu. */
export const WHY = 'revenue_why';
/** Stok değeri: gün içinde de okunur, dünün gün sonuyla karşılaştırılır. */
export const STOCK_VALUE = 'stock_value';
/** Tahmini kâr farkının nedenini soran araç. */
export const PROFIT_WHY = 'profit_why';
const REASON = /\b(?:neden|niye|nicin|sebeb\w*|sebep\w*)\b|\bneden(?:i|ini|leri|lerini)\b/;
const WHY_CHANGED = 'dusu[ks]\\w*|artis\\w*|degisim\\w*|azal\\w*|gerile\\w*|yuksel\\w*|kotu\\w*|zayif|az|iyi';
/** Karşılaştırma yazılmadan da şubelerin değişimini soran yazımlar. */
const asksChange = (n: string) => (CHANGED.test(n) && (SOLD.test(n) || CHANGED_BRANCH.test(n))) || (SOLD.test(n) && /\bperformans/.test(n));

const APP = /\buygulama(?!l)\w*/;

/** Verilen kalıplardan birine baştan sona uyan sözcük. */
const only = (...parts: (string | RegExp)[]) => new RegExp(`^(?:${parts.map((p) => (typeof p === 'string' ? p : p.source)).join('|')})$`);
/** Hangi raporda geçerse geçsin sorunun konusunu değiştirmeyen sözcükler. */
const PLAIN = only(
  'ne|neler|neydi|nedir|nasil(?:di|dir)?|kac(?:ti|tir|ar|ta)?|kadar(?:di|dir)?|sadece|yalniz(?:ca)?|hangi(?:si|leri)?(?:dir|ydi|nde|nin)?|m[iu](?:yiz|yim|dir|ydi|sin|siniz|sun|sunuz|yuz)?',
  'var(?:di|mis|dir)?|yok(?:tu)?|ol(?:du\\w*|mus|muslar|an|anlar|uyor\\w*|ur|arak)|bu|o|bi|bir|her|tum|tumu|butun|hepsi(?:nin)?|genel\\w*|toplam\\w*|en|cok|fazla|yuksek|dusuk|iyi|buyuk|daha|ile|ve|veya|ya|da|de|ki|gibi|gore|icin|bazinda|bazli|itibariyla|icindeki',
  'yap(?:ti|tim|tik|tilar|tigi\\w*|ildi|mis|mislar|an|anlar|iyor\\w*|ilan|ilmis)|et(?:ti|tim|tik|tiler|tigi\\w*|mis|misiz)|elde|ed(?:iyor\\w*|er|eriz|ildi|ilen|ilenler|ilmis|en|enler)|gel(?:di|iyor\\w*|en|mis)|git(?:ti|mis)|gidiyor\\w*|kal(?:di|dik|mis)|cik(?:ti|iyor|mis)|veri(?:yor\\w*|ldi|len)|ver(?:di\\w*|en)|bakmak',
  'bana|bize|bizim|benim|lutfen|acaba|peki|merhaba|selam|tamam|goster\\w*|listele\\w*|sirala\\w*|soyle\\w*|ver|verir|ozetle\\w*|hesapla(?:r|yin)?|paylas\\w*|gormek|ogrenmek|bilmek|istiyor\\w*|isterim|isteriz',
  'rapor\\w*|ozet\\w*|durum\\w*|tablo\\w*|liste\\w*|dagilim\\w*|dokum\\w*|detay\\w*|ayrinti\\w*|tutar\\w*|miktar\\w*|sayi(?:si|sini|lar\\w*)?|adet\\w*|rakam\\w*|para|lira(?:lik)?|tl|oran\\w*|yuzde\\w*',
  'isletme\\w*|sirket\\w*|dukkan\\w*|restoran\\w*|mekan\\w*|sube\\w*',
);

/** Tek bir fişi soran ya da iptalini isteyen yazım: "bu fiş", "siparişi iptal et". */
const ONE_RECORD =
  '\\b(?:bu|o) (?:fis(?:i|in|e|te)?|adisyon(?:u|un|a|da)?|siparis(?:i|in|e|te)?|satis(?:i|in)?)\\b' +
  '|(?<!\\b(?:kac|hangi) )\\b(?:fisi|adisyonu|siparisi|satisi) iptal\\b|\\biptal edilen (?:fisi|adisyonu|siparisi|satisi)\\b';

export const REPORT_RULES: ReportRule[] = [
  {
    key: 'sales_by_category', period: MONTH,
    all: [/\bkategori\w*/, SOLD],
    not: new RegExp(`${PROFIT}|\\b(?:gider|masraf|harcama|fatura|stok|odeme|indirim|iade|iptal|ikram|maliyet|saat|personel|garson|kasiyer|calisan)\\w*`),
    words: only('kategori\\w*|pay\\w*|gelir\\w*|bas(?:i|ina)', SOLD),
  },
  {
    key: 'busiest_hours', period: MONTH,
    all: [/\bsaat\w*/, /\b(?:yogun|kalabalik|hareketli)\w*|^(?=.*\b(?:en|daha) cok\b)(?=.*\b(?:sat|fis|siparis|musteri)(?!in\b)\w*)/],
    not: /\b(?:ciro|hasilat|gelir|kazan|urun|kategori|personel|garson|kadro|vardiya|mola|sakin|iptal|iade|zayi|silin|ikram|kim)\w*|\bne sat|\bsaate kadar\b/,
    words: only('saat\\w*|yogun\\w*|kalabalik\\w*|hareketli\\w*|fis\\w*|siparis\\w*|musteri\\w*|dilim\\w*|kes(?:il\\w*|iyor\\w*|tik)|al(?:digimiz|iyoruz|dik)|geciyor|zaman|bas(?:i|ina)', SOLD),
  },
  {
    key: 'staff_sales', period: MONTH,
    all: [STAFF, SOLD],
    not: new RegExp(`${PROFIT}|(?<!\\bsatis yapan )\\bkisi\\w*|\\b(?:urun|kategori|saat|izin|vardiya|mesai|maas|prim|mola|gider|masraf|maliyet|indirim|iade|iptal|ikram|zayi|silin|misafir|musteri|kuver|odeme|hazir|calisiyor|ekran|onay|yetki)\\w*`),
    words: only('performans\\w*|bas(?:i|ina)|kisi\\w*|kasada|kim(?:ler|in|lerin)?', STAFF, SOLD),
  },
  {
    key: 'cancellations', period: MONTH,
    all: [/\biptal\w*|\bzayi\w*|\bsilin(?:en|di|mis)\w*/],
    not: new RegExp(`${STAFF.source}|${ONE_RECORD}|\\b(?:vardiya|izin|fatura|abonelik|rezervasyon|gorev|uyelik|davet|talep|onay|odeme|cari|gider|masraf|kategori|saat|ekran|hesabim|kayit|recete|menu|bedel)\\w*|\\biptal mi\\b`),
    words: only('iptal\\w*|zayi\\w*|silin(?:en|di|mis)\\w*|iade\\w*|fire\\w*|urun\\w*|fis\\w*|adisyon\\w*|siparis\\w*|satis\\w*|stok\\w*|kalem\\w*'),
  },
  {
    key: 'branch_change', period: MONTH, compares: true, byBranch: true,
    all: [/\bsube\w*/],
    not: new RegExp(`${PROFIT}|\\bsube sayi|\\bkac sube|\\b(?:gider|masraf|harcama|gelir|kategori|saat|mola|iptal|zayi|silin|personel|garson|kasiyer|calisan|vardiya|izin|stok|urun|odeme|misafir|musteri|kuver|fatura|indirim|iade|ikram|fis|adisyon|sepet|gorev)\\w*`),
    words: only('fark\\w*|degisim\\w*|performans\\w*|gidisat\\w*', SOLD, CHANGED),
  },
  {
    key: 'net_profit', period: MONTH, months: true,
    all: [new RegExp(PROFIT)],
    not: new RegExp(`\\bbrut\\b|\\bkar (?:pay|yag|topu|tatil|lasti|var mi)\\w*|\\b(?:urun|menu|recete|kategori|garson|personel|kisi|hangi|saat)\\w*`),
    words: only(PROFIT, 'net|tahmini|gelir\\w*|ciro\\w*|kazan(?:c|di|iyor)\\w*', EXPENSE),
  },
  {
    key: 'income_expense', period: { kind: 'months', n: 6 }, months: true, monthly: true,
    all: [/\bgelir\w*|\bciro\w*/, EXPENSE],
    not: new RegExp(`${PROFIT}|\\b(?:oran|kategori|urun|personel|hangi)\\w*|\\bkisi basi`),
    words: only('gelir\\w*|ciro\\w*|fark\\w*|net', EXPENSE),
  },
  {
    key: 'staff_breaks', period: MONTH,
    all: [/\bmola\w*/, /\b(?:sure(?!dir)\w*|ne kadar|kac (?:dakika|dk|saat|kez|kere|defa)|dakika\w*|uzun\w*|toplam\w*|yapti\w*|yapan\w*|yapmis\w*|kullan\w*|rapor\w*|cok mola\w*|molalar\w*|molaya cik(?:an|ti)\w*|mola\w*(?: sure\w*)? asim\w*)/],
    not: /\b(?:su an|suan|simdi|hakki|kural|vardiya|satis|ciro|maliyet)\w*/,
    words: only('mola\\w*|sure\\w*|dakika\\w*|dk|saat\\w*|kez|kere|defa|uzun\\w*|kullan\\w*|ortalama\\w*|as(?:an|anlar|ti|ildi|ilan|im\\w*)|cikan\\w*|sur(?:du|mus|uyor)|kisi\\w*|kim(?:ler|in|lerin)?|basina', STAFF),
  },
  // ---- Hazır sorular: satış ve ürünler ----
  {
    // Bugün aynı saate kadar karşılaştırılır; ürün, kişi ya da kanal adı yazılırsa tanınmayan sözcük kalır ve eşleşmez.
    key: WHY, period: { kind: 'days', n: 7 }, first: true, months: true, compares: true,
    all: [REASON, SOLD, new RegExp(`${CHANGED.source}|\\b(?:${WHY_CHANGED})\\b`)],
    not: new RegExp(`${PROFIT}|${EXPENSE.source}|\\b(?:iade|iptal|ikram|indirim)\\w*`),
    words: only('neden(?:i|ini|leri|lerini)?|niye|nicin|sebe[bp]\\w*|net|boyle|kadar', WHY_CHANGED, SOLD, CHANGED),
  },
  {
    // Bugün sorulamaz: giderler gün içinde girilir. Kâr marjı ve ürün kârı başka hesaptır.
    key: PROFIT_WHY, period: MONTH, first: true, months: true, compares: true,
    all: [REASON, new RegExp(PROFIT), new RegExp(`${CHANGED.source}|\\b(?:${WHY_CHANGED})\\b`)],
    not: new RegExp(`${EXPENSE.source}|\\b(?:marj|brut|karlilik|karlilig|urun|menu|recete|kategori|garson|personel|kisi|hangi|saat|iade|iptal|ikram|indirim)\\w*|\\bkar (?:pay|yag|topu|tatil|lasti)\\w*`),
    words: only('neden(?:i|ini|leri|lerini)?|niye|nicin|sebe[bp]\\w*|net|tahmini|boyle|kadar|ama|halde|ragmen|kazanc\\w*', PROFIT, WHY_CHANGED, SOLD, CHANGED),
  },
  {
    // Tek kişinin ücreti, maaş ödemesi ve şube sıralaması başka sorudur. Bugün giriş-çıkış bitmeden karşılaştırılmaz.
    key: 'labor_cost', period: MONTH, first: true, compares: true,
    all: [new RegExp(`\\b(?:personel|calisan|isci|eleman)(?:in|ler|lerin|imiz|imizin)? (?:maliyet|gider|masraf)\\w*|\\biscilik\\b`)],
    not: new RegExp(`${PROFIT}|\\b(?:urun|menu|recete|kategori|garson|kisi|hangi|gunler|maas|avans|prim|sube(?=l[ae]r))\\w*`),
    words: only('personel|calisan\\w*|isci\\w*|eleman\\w*|maliyet\\w*|gider\\w*|masraf\\w*|neden(?:i|ini|leri|lerini)?|niye|nicin|sebe[bp]\\w*|boyle|kadar|ciro(?:ya|ma|muza|nun)?', WHY_CHANGED, CHANGED),
  },
  {
    // Ürün, kategori ve şube şube döküm stok ekranındadır; burada toplam ve nedeni söylenir.
    key: STOCK_VALUE, period: MONTH, first: true, compares: true,
    all: [/\b(?:stok|depo)\w* (?:(?:mal|malin|malimiz|malimizin|urunlerin|mallarin) )?(?:toplam )?(?:deger(?!len)|tutar)\w*|\bstog(?:u|un|umuz|umuzun)\w* (?:toplam )?(?:deger(?!len)|tutar)\w*/],
    not: new RegExp(`${PROFIT}|\\b(?:kritik|recete|menu|kategori|grup|hangi|garson|personel|kisi|nerede|sigorta|sube(?=l[ae]r))\\w*`),
    words: only('stok\\w*|stog\\w*|depo(?:daki|muzdaki|nun|lardaki)?|mal(?:in|imiz|imizin|larin)?|urunlerin|elimizdeki|toplam|deger\\w*|tutar\\w*|neden(?:i|ini|leri|lerini)?|niye|nicin|sebe[bp]\\w*|boyle|kadar|su an|suan|simdi\\w*', WHY_CHANGED, CHANGED),
  },
  {
    // Tek ürünün adı yazılırsa tanınmayan sözcük kalır: dökümü satın alma ekranındadır.
    // "En pahalı aldığımız" sıralama, "daha ucuza aldık" fiyatı düşen üründür; bu araç ikisini de bilmez.
    key: 'purchase_savings', period: MONTH, first: true,
    all: [/\b(?:ucuza|pahaliya|pahali) (?:mi )?al(?:d|ab|m|iy|in|s)\w*/],
    not: new RegExp(`${PROFIT}|\\b(?:musteri|misafir|menu|recete|personel|garson|sube(?=l[ae]r))\\w*|\\ben (?:pahali|ucuz)\\w*|\\bucuza (?:mi )?al(?:di|iyor|iriz|irim|mis)\\w*`),
    words: only('hangi(?:si|leri|lerini)?|urun\\w*|mal(?:i|lar|lari|zeme\\w*)?|daha|ucuza|pahali(?:ya)?|al(?:d|ab|m|iy|in|s)\\w*|m[iu]y?\\w*|nere(?:de|den)|kimden|baska|tedarikci\\w*|kadar|kac|para'),
  },
  {
    key: 'branch_profit', period: MONTH, first: true, byBranch: true, months: true, compares: true,
    all: [new RegExp(PROFIT), PER_BRANCH],
    not: new RegExp(`${REASON.source}|${EXPENSE.source}|\\b(?:marj|brut|karlilik|karlilig|urun|menu|recete|kategori|garson|personel|kisi|saat|gunler|masa|isletmel)\\w*|\\bkar (?:pay|yag|topu|tatil|lasti)\\w*`),
    words: only('net|tahmini|sube|fark\\w*', PROFIT, WHY_CHANGED, CHANGED),
  },
  {
    // Başabaş ciro yalnız içinde bulunulan ay için hesaplanır. "Gideri çıkar" bir işlem isteğidir.
    key: 'break_even', period: MONTH, first: true, refuses: (spec) => spec.kind !== 'month',
    all: [new RegExp(`\\bbasa ?bas\\w*|\\b(?:masraf|gider)\\w* (?:\\w+ ){0,2}(?:cikar|kurtar|karsila)\\w*|\\b(?:cikar|kurtar|karsila)\\w* (?:masraf|gider)\\w*|\\bkara gec\\w*|\\bzarar etme(?:mek|den|yelim|meli\\w*|yiz)\\b`)],
    not: new RegExp(`${REASON.source}|\\b(?<!\\b(?:hangi gun|ne zaman)(?: \\w+){0,2} )(?:cikar|cikart|kurtar)$|\\bcikar(?:il|t|ir misin)\\w*|\\bkarsilastir\\w*|\\b(?:nereden|urun|menu|recete|kategori|garson|personel|kisi|masa)\\w*`),
    words: only('basabas\\w*|basa|kara|bas\\w*|nokta\\w*|cikar\\w*|kurtar\\w*|karsila\\w*|gec\\w*|etme\\w*|icin|lazim|gerek\\w*|gunde|zaman|gun|kendi\\w*|yap\\w*|sat\\w*|gunu\\w*|yeter\\w*|artik', PROFIT, SOLD, EXPENSE),
  },
  {
    key: 'daily_sales', period: { kind: 'days', n: 7 }, first: true, months: true,
    all: [DAILY_ASKED, new RegExp(`${SOLD.source}|\\btrend\\w*|\\bseyir\\w*|\\bseyri\\w*`)],
    words: only('trend\\w*|seyi?r\\w*|net|fis\\w*', SOLD),
  },
  {
    // Günün en çok satanı `top_products_today` aracındadır; burada yalnız başka bir dönem yazılınca eşleşir.
    key: 'top_products', period: { kind: 'lastWeek' }, first: true, asksPeriod: true,
    all: [/\ben (?:cok|iyi|fazla)\b|\bcok sat(?:an|ilan)/, SELLS],
    not: new RegExp(`${STAFF.source}|\\b(?:kategori|saat|masa|kanal)\\w*|\\bsat(?:an|ilan) sube|\\bne kadar`),
    words: only('urun\\w*|ilk', SELLS),
  },
  // ---- Hazır sorular: gelir ve gider ----
  {
    // Bugünün indirimi `payments_today` aracındadır.
    key: 'discounts', period: MONTH, first: true, months: true, refuses: (spec) => spec.kind === 'today',
    all: [/\bindirim\w*/],
    words: only('indirim\\w*|iskonto\\w*|kullanil\\w*|uygulan\\w*|neden(?:i|ine|leri|lerine)|ad(?:i|ina|lari|larina)', SOLD),
    not: /\bindirim(?:e|den|in) (?:gir|tanim|kur)/,
  },
  {
    key: 'cash_out', period: MONTH, first: true, months: true,
    all: [/\bkasa(?:dan|lardan|miz(?:dan)?)?\b/, /\b(?:para|nakit) (?:cik\w*|alin\w*|cekil\w*)|\bcik(?:an|is\w*|ti|tilar)\b|\bpara cikis\w*|\bara cekim\w*|\bodenen gider\w*/],
    words: only('kasa(?:dan|lardan|miz|mizdan)?|nakit|cik\\w*|alin(?:di|an|mis)|ceki(?:m|len|ldi)\\w*|ara|odenen|gider\\w*'),
  },
  // ---- Hazır sorular: personel ----
  {
    key: 'staff_products', period: MONTH, first: true, person: true,
    all: [/\bhangi (?:\w+ )?urun\w*|\bne(?:ler)? sat(?:ti|mis|iyor)|\burun\w*/, /\bsat(?:ti|mis|iyor|tigi)\w*/],
    not: new RegExp(`${PROFIT}|\\ben (?:cok|iyi|fazla)\\b|\\b(?:kategori|saat|masa|kanal|stok|maliyet|fiyat|iade|iptal|ikram|indirim|sube(?=l[ae]r))\\w*`),
    words: only('urun\\w*|kim(?:ler|in)?|kisi\\w*|bas(?:i|ina)', STAFF, SOLD),
  },
  {
    key: 'staff_hours', period: { kind: 'week' }, first: true, person: true,
    all: [/\bcalis(?:ti|tik|tilar|mis|tigi|ilan|ma)\w*/, /\bsaat\w*|\bne kadar\b|\bsure(?:si|ler\w*)?\b/],
    not: /\b(?:plan\w*|fazla|mesai\w*|vardiya\w*|su an|suan|mola\w*|maliyet\w*|gec|acik|kapan\w*|sube\w* (?:kac|calis)\w*|haftaya|yarin|satis\w*)\b/,
    words: only('calis(?:ti|tik|tilar|mis|tigi|ilan|ma|an)\\w*|saat\\w*|sure(?:si|ler\\w*)?|kim(?:ler|in|lerin)?|kisi\\w*|bas(?:i|ina)', STAFF),
  },
  // ---- Hazır sorular: operasyon ----
  {
    key: 'weekly_deviations', period: { kind: 'days', n: 7 }, first: true,
    refuses: (spec) => !(spec.kind === 'week' || spec.kind === 'lastWeek' || (spec.kind === 'days' && (spec.n ?? 0) <= 7)),
    all: [/\bsapma\w*|\bolagan ?disi\w*|\bsira ?disi\w*|\banormal\w*/],
    not: new RegExp(`${STAFF.source}|\\b(?:butce|hedef|stok|kasa|vardiya|maliyet|recete)\\w*`),
    words: only('sapma\\w*|dikkat|iste(?:yen|yenler)|ceken|haftalik|olagan\\w*|sira|disi\\w*|anormal\\w*|gunler\\w*|gun', SOLD),
  },
  // ---- Hazır sorular: seçenek, paket servis, masa ve müşteri ----
  {
    key: 'option_sales', period: MONTH, first: true, months: true,
    all: [/\b(?:secenek|opsiyon|porsiyon)\w*/, new RegExp(`${SELLS.source}|\\b(?:tercih|secil|rapor)\\w*`)],
    not: new RegExp(`${PROFIT}|${STAFF.source}|\\b(?:stok|maliyet|fiyat|recete|menu)\\w*`),
    words: only('secenek\\w*|opsiyon\\w*|porsiyon\\w*|tercih|secil\\w*|urun\\w*|ek', SELLS),
  },
  {
    key: 'delivery_sales', period: MONTH, first: true, months: true,
    all: [/\bpaket\w*/, new RegExp(`${SELLS.source}|\\b(?:servis|siparis|platform)\\w*`)],
    not: new RegExp(`${PROFIT}|${STAFF.source}|\\b(?:hazir|bekle|acik|yolda|iptal|stok|ucret|kurye|nakit|kart)\\w*`),
    words: only('paket\\w*|servis\\w*|siparis\\w*|teslimat\\w*|platform\\w*|fis\\w*', SELLS),
  },
  {
    key: 'table_history', period: MONTH, first: true, months: true,
    all: [/\bmasa\w*/, /\bgecmis\w*|\b(?:adisyon|oturma)\w*/],
    not: new RegExp(`${STAFF.source}|\\b(?:acik|bos|dolu|su an|rezervasyon|iptal|birlestir|tasi)\\w*`),
    words: only('masa\\w*|gecmis\\w*|adisyon\\w*|oturma\\w*|sure\\w*|ortalama\\w*|hesap\\w*|kapan\\w*'),
  },
  {
    key: 'customer_transactions', period: MONTH, first: true, months: true,
    all: [/\b(?:musteri|uye|sadakat)\w*/, /\b(?:islem|hareket)\w*|\bpuan (?:kazan|kullan)\w*|\bsadakat puan\w*/],
    not: /\b(?:cari|borc|alaca[kg]|tedarikci|fatura|yeni)\w*/,
    words: only('musteri\\w*|uye(?:ler\\w*)?|sadakat\\w*|islem\\w*|hareket\\w*|puan\\w*|kazan\\w*|kullan\\w*|son'),
  },
  // ---- Hazır sorular: mobil uygulama ----
  {
    key: 'app_usage', period: MONTH, first: true,
    all: [APP, /\bkullan\w*|\bkur(?:du|an|ulum)\w*|\bindir(?:di|en)\w*/],
    words: only('mobil|uygulama\\w*|kullan\\w*|kur(?:du|an|ulum)\\w*|indir(?:di|en)\\w*|kisi|musteri\\w*|uye\\w*|sayisi'),
  },
  {
    key: 'app_payments', period: MONTH, first: true,
    all: [APP, /\bodeme\w*|\btahsilat\w*/],
    words: only('mobil|uygulama\\w*|odeme\\w*|tahsilat\\w*|alin\\w*|yapil\\w*'),
  },
  {
    key: 'app_products', period: MONTH, first: true,
    all: [APP, /\burun\w*|\bne sat\w*/, /\bsat\w*/],
    words: only('mobil|uygulama\\w*|urun\\w*', SELLS),
  },
  // ---- Hazır sorular: kadro ve satın alma ----
  {
    // Rapor bugünkü kadroyu sayar; geçmişin dağılımı bilinmez.
    key: 'staff_demographics', period: { kind: 'today' }, first: true, refuses: (spec) => spec.kind !== 'today',
    all: [STAFF, /\bdemograf\w*|\b(?:yas|cinsiyet|medeni|egitim|kidem)\w*(?: \w+){0,3} dagilim\w*/],
    words: only(STAFF, 'demograf\\w*|yas(?:i|lari)?|cinsiyet\\w*|medeni|egitim\\w*|kidem\\w*|durum\\w*|duzey\\w*|dagilim\\w*'),
  },
  {
    key: 'staff_purchases', period: MONTH, first: true,
    all: [STAFF, /\bsatin al(?:ma|dik|di)\w*|\bmal (?:giris|alim)\w*/],
    words: only(STAFF, 'satin|al(?:ma|di)\\w*|mal|giris\\w*|alim\\w*|yap(?:ti|an|mis)\\w*|tutar\\w*'),
  },
  // ---- Hazır sorular: menü önerisi ----
  {
    key: 'menu_suggestions', period: { kind: 'days', n: 30 }, first: true, months: true,
    all: [/\b(?:menu|urun)\w*/, /\bmenu\w* oner\w*|\b(?:marj|satis)\w* (?:(?:ya da|veya|ve) \w+ )?(?:dusuk|zayif|az)\b|\b(?:dusuk|zayif) (?:marj|satis)\w*|\b(?:en )?az sat(?:an|ilan|iyor)\w*|\bmenuden (?:cikar|kaldir)\w*/],
    not: new RegExp(`${STAFF.source}|\\b(?:stok|subel[ae]r|(?:satan|satilan) sube|kategori|saat|masa|fiyat|mutfak|hazir|qr)\\w*`),
    words: only('menu\\w*|urun\\w*|marj\\w*|oner\\w*|zayif|az|cikar\\w*|kaldir\\w*|gerek\\w*', SELLS),
  },
  // ---- Hazır sorular: şubeler ----
  {
    key: 'branch_top_products', period: MONTH, first: true, byBranch: true,
    all: [new RegExp(`${PER_BRANCH.source}|(?:tum|butun) sube\\w*`), /\bsube\w*/, /\b(?:urun|satan)\w*|\bne(?:ler)? sat/, /\ben (?:cok|iyi|fazla)\b|\bcok sat/, SELLS],
    // "En çok satan şube", "hangi şube daha çok satıyor": şube sıralanıyor, ürün değil.
    not: /\bsat(?:an|ilan) sube|\bhangi sube(?!l[ae]r)/,
    words: only('urun\\w*|ilk', SELLS),
  },
  {
    key: 'branch_basket', period: MONTH, first: true, compares: true, byBranch: true,
    all: [/\bsube\w*/, /\bortalama (?:hesap|hesab|sepet|adisyon|fis)\w*|\bsepet ortalama\w*|\bhesap ortalama\w*/],
    words: only('ortalama\\w*|hesa[pb]\\w*|sepet\\w*|adisyon\\w*|fis\\w*|fark\\w*|degisim\\w*|bas(?:i|ina)', CHANGED),
  },
  {
    key: 'branch_no_sales', period: { kind: 'today' }, first: true, byBranch: true,
    all: [/\bsube\w*/, /\b(?:satis|ciro)\w* (?:hic )?(?:yapma(?:yan|di|mis)|olma(?:yan|di)|gir(?:meyen|medi)|yok)\w*|\bhic sat(?:is yok|mayan|madi)\w*|\bsatmayan/],
    words: only('hic|yapma(?:yan|di|mis)\\w*|olma(?:yan|di)\\w*|gir(?:meyen|medi)\\w*|satma(?:yan|di)\\w*|satis\\w*|ciro\\w*'),
  },
  {
    key: 'branch_list', period: MONTH, first: true, byBranch: true,
    all: [/\bsube\w*/, /\bsube\w* (?:liste\w*|neler)|\bhangi subeler\w* var|\bkac sube\w* var|\bsubelerim(?:iz)?(?:i)? (?:goster|listele|sirala)/],
    not: new RegExp(`${SOLD.source}|${CHANGED.source}`),
    words: only('ciro\\w*|satis\\w*'),
  },
  {
    // Eşleşmesi `revenueKey` içindedir: başka hiçbir rapora uymayan ciro sorusu.
    key: 'revenue_period', period: { kind: 'today' }, months: true, compares: true, byBranch: true,
    all: [/\b(?:sat(?:is|ti|an|iyor|mis|ilan)|ciro|hasilat)\w*|\b(?:kac(?: satis)?|toplam) fis|\bfis (?:sayi|adedi)|\bsube\w*(?: \w+){0,2} karsilastir/],
    // "Ne sattık", "kaç adet": ürün sorulur. "Kasım ne kadar sattı": kişi adı da olur.
    not: new RegExp(
      `\\bneler\\b|\\bne(?! kadar)(?: \\w+)? sat(?:ti|iyor|mis|ilan)\\w*|\\b(?:adet|aded|miktar|tane)\\w*|\\b${MONTH_WORD} ne kadar (?:satis yap|ciro yap|sat)(?:ti|mis|iyor)\\b` +
        '|\\b(?:kasim ?in|eylul ?un) satis',
    ),
    words: only(
      'net|fark\\w*|performans\\w*|gidisat\\w*|fis(?:i|ler\\w*)?|kes(?:il\\w*|iyor\\w*|tik\\w*|tim|mis\\w*)|tek|ayri|karsilastir\\w*|kiyasla\\w*|kadarlik',
      'bak(?:alim|ayim|ar|abilir)|yaz(?:ar|in)?|cikar(?:ir|in)?|yapmis(?:im|iz)|verebilir|bilgi(?:si|sini)?|merak|lazim|gerek(?:li|iyor)?|alalim|alayim|neymis',
      SOLD, CHANGED,
    ),
  },
];
const FIRST = REPORT_RULES.filter((r) => r.first);
const BY_KEY = new Map(REPORT_RULES.map((r) => [r.key, r]));

/** Bir şubeyi ya da kalemi dışarıda bırakan soru; raporlar bunu hesaplamaz. */
export const EXCLUDING = /\b(?:haric\w*|disinda\w*|degil|olmadan)\b/;
/** Nasıl yapılır, neden ve tahmin soruları ile yalnız bir kanalı ya da ödeme türünü soranlar bu raporların konusu değildir. */
const OTHER_QUESTION =
  /\bnasil (?:hesap|yap|ed|gir|ekle|sil|gorur|gorebil|bul|cikar|al|iptal|artir)\w*|\b(?:iptal|kar) et(?:mek|sem|eyim|ebil\w*)\b|\biptal (?:ed(?:er|ilir|ebilir|ebiliyor|ilmis)|olur) m[iu]\w*|\b(?:neden|niye|nicin|yorumla\w*|analiz\w*|oner\w*|degerlendir\w*|iyilestir\w*|hedef\w*|tahmin(?!i\b)\w*|ongoru\w*|butce\w*|beklenen\w*|paket\w*|online|yemeksepeti\w*|trendyol\w*|kanal\w*|masa\w*|nakit\w*|kart\w*|numara\w*|nolu)\b/;
const COMPARING = /\b(?:gore|nazaran|oranla|kiyasla\w*|karsilastir\w*)\b/;
/** Kasım ve Eylül kişi adı da olur: "garson Kasım", "Kasım ne kadar mola yaptı", "Eylül'ün molaları". */
const MONTH_AS_NAME = new RegExp(
  `\\b(?:garson|kasiyer|personel|calisan|eleman) ${MONTH_WORD}\\b(?! (?:ay|20\\d\\d|[td][ae]\\b))|(?<!20\\d\\d )\\b${MONTH_WORD} (?:ne kadar|kac)\\b` +
    // "Eylül'ün mola süresi", "Eylülün satışları".
    `|(?<!20\\d\\d )\\b${MONTH_WORD} ?[iu]n\\b(?! (?:ay|20\\d\\d))`,
);

/** Gelir-gider raporu zaten ay ay dökülür: "aylık", "ay ay" dönem değil dökümdür. */
const MONTHLY = /(?<!\b(?:\d+|bir|iki|uc|dort|bes|alti|yedi|sekiz|dokuz|on|yirmi|ilk|son|her) )\baylik(?: bazda)?\b|\b(?:aylara gore|ay ay|aydan aya|ay(?:lar)? bazinda)\b/g;
/** "Bugün geçen haftaya göre": tek gün zaten geçen haftanın aynı günüyle karşılaştırılır. */
const SAME_WEEKDAY = /(\b(?:bugun|dun)\w*\b.*?)\bgecen hafta(?:ya|nin ayni gunu\w*) (?:gore|nazaran|oranla)\b/;
/** "Günde ne kadar", "hangi gün çıkar" başabaş sorusunda dönem değil, sorulan şeydir. */
const WHICH_DAY = /\bgunde\b|\bhangi gun\w*/g;
const tidy = (text: string) => text.replace(/\s+/g, ' ').trim();
const forRule = (key: string, normalized: string) => (key === 'break_even' ? tidy(normalized.replace(WHICH_DAY, ' ')) : key === 'daily_sales' ? tidy(normalized.replace(DAILY, ' ')) : key === WHY ? tidy(normalized.replace(SAME_WEEKDAY, '$1')) : key === REVENUE ? revenueText(normalized) : BY_KEY.get(key)!.monthly ? tidy(normalized.replace(MONTHLY, ' ')) : normalized);

// ---- Ciro ----

const REVENUE = 'revenue_period';
/** Eski ciro araçları ve metinde dönem yokken gösterdikleri dönem. Soru hangi araca düşerse düşsün dönem metinden okunur. */
export const FIXED_REVENUE: Record<string, PeriodSpec> = { revenue_today: { kind: 'today' }, revenue_yesterday: { kind: 'yesterday' }, revenue_week: { kind: 'week' } };
/** Tek günü geçen haftanın aynı günüyle karşılaştıran araçlar. */
export const isRevenueLike = (key: string) => key === WHY || isRevenue(key);
/** "Neden?", "peki niye düştü": önceki ciro yanıtının nedenini soran kısa soru. */
const SHORT_WHY = /^(?:(?:peki|ama|tamam|ee|bu|o) )*(?:neden|niye|nicin|(?:bunun )?(?:nedeni|sebebi)(?: (?:ne|nedir|neydi))?)(?: (?:boyle|bu kadar|cok|az|dusuk|yuksek|(?:degis|dus|art|azal|gerile|yuksel|kotu|iyi)\w*|ol(?:du|mus)))*$/;
export const asksWhy = (normalized: string) => SHORT_WHY.test(normalized);
export const isRevenue = (key: string) => key === REVENUE || key in FIXED_REVENUE;
const REVENUE_OF: Partial<Record<PeriodKind, string>> = Object.fromEntries(Object.entries(FIXED_REVENUE).map(([key, spec]) => [spec.kind, key]));
/** "Ciroyu yorumla": rakam ücretsiz verilir, yorum ardından istenir. */
const COMMENT = /\b(?:yorumla|analiz|degerlendir)\w*/g;
/** Süren dönemde "şu ana kadar" bir şey değiştirmez; bitmiş dönemde başka bir rakam sorar. */
const UNTIL_NOW = /\b(?:o|su|bu) (?:ana|saate) (?:kadar|dek)(?:ki)?\b|\bsimdiye (?:kadar|dek)(?:ki)?\b|\b(?:o|su) an(?:da|ki|lik)?\b/g;
const RUNNING: PeriodKind[] = ['today', 'week', 'month', 'year', 'days', 'months'];

function revenueText(normalized: string): string {
  let n = tidy(normalized.replace(COMMENT, ' ').replace(/\b(temmuz|agustos|eylul) ?un\b/g, '$1').replace(/\b(bugun|dun)ki\b/g, '$1').replace(/^gunun (?=cir|hasil)/, 'bugun '));
  // "Bu haftayla geçen haftanın cirosunu karşılaştır": sorulan dönem bu haftadır, karşılaştırma yanıtta vardır.
  if (COMPARING.test(n) || /\bfark/.test(n)) {
    n = n.replace(/\bbu (hafta|ay|yil|sene)\w*(?: ile| ve)? gecen \1\w*|\bgecen (hafta|ay|yil|sene)\w*(?: ile| ve)? bu \2\w*/, (_all, a?: string, b?: string) => `bu ${a ?? b}`);
  }
  const rest = tidy(n.replace(UNTIL_NOW, ' '));
  if (rest === n) return n;
  const spec = parsePeriod(rest)?.spec;
  return spec ? (RUNNING.includes(spec.kind) ? rest : n) : /\bsimdiye\b/.test(n) ? n : rest;
}

/** "En çok satan", "hangisi": yalnız şubeler dönemiyle sıralanır; yoksa ürün, gün ya da kişi soruluyor olabilir. */
const RANKED = /\b(?:en|satan\w*|satilan\w*|hangisi)\b/;

/** Rica: "söylesen olur mu", "gösterirseniz iyi olur". Rapor isteği: "raporu lazım", "yaptığımız lazım". */
const ASKING = /(?<=\w[rle]s[ae]n(?:iz)?)(?: iyi)? olur(?: mu)?\b|(?<=\b(?:rapor|tablo|liste|dokum|ozet|bilgi|rakam|tutar)\w*|\w[dt][iu]g\w*) (?:lazim|gerek(?:li|iyor)?)\b(?! (?:yok|m[iu])\b)/g;
/** "Ne kadar olur", "ne kadar kaldı", "ne kadar ciro çıkar": gerçekleşen ciro sorulmuyor. */
const NOT_YET = /\b(?:olur|eder|ederiz|kal(?:di|dik|mis))\b|\b(?:ne kadar|kac)(?: (?:lira|para|tl))?(?: (?:ciro|satis|hasilat)\w*)? cikar\b/;
const NEED = /\b(?:lazim|gerek(?:li|iyor)?)\b/;
/** "Ciro lazım" raporu ister; yanında miktar, soru ya da artış varsa gereken ciro soruluyordur. */
const NEED_AMOUNT = /\b(?:ne|kac|kadar|nasil|hangi\w*|daha|icin|artis\w*)\b|(?<!\ben )\b(?:cok|fazla|yuksek|iyi|buyuk)\b|\bgerek yok\b|\b(?:lazim|gerek(?:li|iyor)?) m[iu]\b/;
/** Gereken, kalan ya da ileride olacak ciroyu soruyor; bugüne kadarki ciro yanıt değildir. */
export function asksFutureRevenue(normalized: string): boolean {
  const n = revenueText(normalized).replace(ASKING, '');
  return NOT_YET.test(n) || (NEED.test(n) && NEED_AMOUNT.test(n));
}

/** Metin yalnız bir dönemin (ve şubenin) cirosunu soruyorsa aracı; başka bir şey de soruyorsa `null`. */
function revenueKey(normalized: string): string | null {
  const { all, not } = BY_KEY.get(REVENUE)!;
  const n = revenueText(normalized);
  if (!all[0].test(n) || not!.test(normalized) || EXCLUDING.test(n) || asksFutureRevenue(normalized)) return null;
  const spec = reportPeriodOf(REVENUE, normalized);
  if (!spec) return null;
  if (RANKED.test(n) && !(new RegExp(`(?<!; )\\b${UNIT}`).test(n) && parsePeriod(n)?.spec)) return null;
  const unknown = unknownWords(REVENUE, normalized);
  return !unknown.length || namesUnit(n, unknown) ? (REVENUE_OF[spec.kind] ?? REVENUE) : null;
}
/** Konusu ciro olmayan metin (eski istemcinin başlığı gibi) ciro aracının dönemini değiştirmez. */
export const asksRevenue = (normalized: string) => BY_KEY.get(REVENUE)!.all[0].test(normalized);

/** Aracın kabul ettiği dönem; metinde yoksa varsayılanı. Uymuyorsa `null`. */
export function reportPeriodOf(key: string, normalized: string): PeriodSpec | null {
  const rule = BY_KEY.get(key)!;
  const p = parsePeriod(forRule(key, normalized));
  if (!p || (p.compare && !rule.compares)) return null;
  // Haftalık sapma pazartesi de yedi günü toplar; yanıt dönemi "son 7 gün" diye yazar.
  const spec = !p.spec || (key === 'weekly_deviations' && p.spec.kind === 'week') ? rule.period : p.spec;
  if (spec.kind === 'months' && !rule.months) return null;
  if (rule.refuses?.(spec)) return null;
  // Bitmemiş gün, bitmiş günle karşılaştırılmaz. Ciro yanıtı bugünü yalnız geçen haftanın aynı saatiyle karşılaştırır.
  if (spec.kind === 'today' && rule.compares && (![REVENUE, WHY, STOCK_VALUE].includes(key) || p.compare)) return null;
  if (spec.kind === 'named' && key.startsWith('staff_') && MONTH_AS_NAME.test(normalized)) return null;
  return spec;
}

/** Rica kalıpları: "çıkarır mısın", "görebilir miyim", "raporu lazım". Sözcükler tek başına başka anlama gelir ("kim görebilir"). */
const POLITE = new RegExp(
  [
    ' getir(?:ir misin\\w*|in)?$',
    '(?<=\\b(?:rapor|tablo|liste|dokum)\\w*|l[ae]ri(?:ni)?) (?:cikar|hazirla)(?:r mi\\w*|ir mi\\w*|in|yin)?$',
    '(?<=\\b(?:rapor|tablo|liste|dokum|ozet|bilgi|rakam)\\w*|l[ae]ri) (?:lazim|gerek\\w*)',
    ' (?:gorebilir|ogrenebilir|bakabilir|alabilir) mi(?:yim|yiz)\\b',
    ' bakar mi(?:sin|siniz)\\b',
  ].join('|'),
  'g',
);
/** "Genel şubesinde": şube adı olamayacak sözcükler dışında, hemen önündeki sözcük addır. */
const UNIT_OF = /^(?:sube|isletme)(?:si(?:n\w*)?|miz\w*)$/;
const NOT_NAME = only('hangi|bu|o|bir|bi|her|tum|butun|bizim|benim|en|cok|kac|tek');

/** Dönem, konu ve gündelik sözcükler çıkarılınca kalan, tanınmayan sözcükler. Dönem okunamıyorsa boş. */
export function unknownWords(key: string, normalized: string): string[] {
  const { words } = BY_KEY.get(key)!;
  const rest = (readPeriod(forRule(key, normalized))?.rest ?? '').trim().replace(/\burun (?=kategori)/g, '').replace(POLITE, '');
  const all = rest.match(/[a-z0-9]+|;/g) ?? [];
  const one = (w = '') => /^(?:sube|isletme)(?!l[ae]r)/.test(w);
  const isName = (w: string, next = '', after = '') =>
    (UNIT_OF.test(next) && !NOT_NAME.test(w)) ||
    (w === 'buyuk' && one(next)) ||
    // Görülen şube "Merkez" iken "Genel Merkez şubesi" sorulmuş.
    ((w === 'buyuk' || w === 'genel') && next === ';' && one(after));
  return all.filter((w, i) => w !== ';' && ((!PLAIN.test(w) && !words.test(w)) || isName(w, all[i + 1], all[i + 2])));
}

/** Tanınmayan sözcüklerin hepsi "Bostancı şubesinde" gibi bir ad mı? Araç bu adı arar ve bulamadığını söyler. */
const namesUnit = (normalized: string, unknown: string[]) =>
  new RegExp(`\\b${unknown.join(' ')} (?:sube(?!ler)|isletme(?!ler))\\w*`).test(normalized);

// ---- Şube ve işletme adları ----

const SUFFIX = '(?:[yns]?(?:in|un|i|u|a|e)|n?[dt][ae]n?(?:ki\\w*)?)';
/** Kesme işaretinden sonra ayrı kalan ek; "ne", "su", "ya", "ye" gibi sözcükler ek sayılmaz. */
const APART = '(?:n?[dt][ae]n?|n?[dt][ae]ki\\w*|n?[iu]n|[aeiu]|[yn][iu])';
/** Bu kadar kısa ada bitişik ek kabul edilmez: "Ada" şubesi "adana" sözcüğünde bulunmaz. */
const SHORT = 4;
/** Tek başına yazılınca ad sayılmayan sözcükler; "Yeni şubesinde" gibi yazılırsa addır. */
const COMMON_NAME = only('ana|yeni|eski|kucuk|orta|ust|alt|ic|dis|ilk|son|acik|kapali');

export interface NamedUnit {
  name: string;
  /** Adın hemen ardından yazılan sözcük. */
  marker?: 'sube' | 'isletme';
}

/** Şube ya da işletme adının karşılaştırılan hâli. */
export const unitName = (normalized: string) => normalized.replace(/ (?:sube(?:si)?|isletmesi)$/, '');

/** Bütün sözcükleri dönem, konu ya da gündelik sözcük olan ad ("Mart", "Yeni") yanında "şube" ister. */
function needsMarker(name: string): boolean {
  if (/^sube \d+$/.test(name)) return false;
  // "Kadıköy 2" bir addır; "19 Mayıs" tarih de olabilir.
  const words = name.replace(/\b\d+\b/g, '').replace(/\s+/g, ' ').trim();
  if (words.length < 3) return true;
  const isPeriod = (w: string) => {
    const p = readPeriod(w);
    return !p || !!p.period.spec;
  };
  return words.split(' ').every((w) => COMMON_NAME.test(w) || PLAIN.test(w) || isPeriod(w) || REPORT_RULES.some((r) => r.words.test(w)));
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
    const attached = name.length > SHORT ? `(?:${SUFFIX})?` : `(?:${SUFFIX}(?= (?:sube|isletme)(?!ler)))?`;
    const re = new RegExp(`\\b${name}${attached}(?: ${APART})?${marker}${needsMarker(name) ? '' : '?'}(?![a-z0-9])`);
    for (let m = rest.match(re); m; m = rest.match(re)) {
      found.push({ name, ...(m[1] ? { marker: m[1].startsWith('sube') ? ('sube' as const) : ('isletme' as const) } : {}) });
      rest = rest.replace(re, ` ; ${m[1] ?? 'subesi'} `).replace(/\s+/g, ' ').trim();
    }
    // "19 Mayıs" adlı şube varken "19 Mayıs cirosu" gün mü şube mi belli değildir: gün olarak okunmaz.
    if (/^\d+ /.test(name) && parsePeriod(name)?.spec?.kind === 'date') rest = rest.replace(new RegExp(`\\b${name}`, 'g'), name.replace(' ', ' ; '));
  }
  return { rest, found };
}

/** Eşleşme sonucu: araç anahtarı ya da `null` (rakam verilmez). Boşsa diğer araçlara bakılır. */
export interface ReportMatch {
  key?: string | null;
  /** Konu bir satış raporuna benziyor ama başka bir şey soruyor: hazır satış araçları da yanıtlamamalı. */
  foreign?: boolean;
}

/** Bir kişi adında en çok bu kadar sözcük aranır. */
const NAME_WORDS = 3;
/** "Lahmacun ürünü ne kadar sattı": tanınmayan sözcük kişinin değil ürünün adıdır. */
const asksPerson = (n: string, unknown: string[]) =>
  unknown.length ? namesUnit(n, unknown) || (unknown.length <= NAME_WORDS && new RegExp(`\\b${unknown.join(' ')}\\b`).test(n) && !unknown.some((w) => /\d/.test(w) || w.length < 2) && !new RegExp(`\\b${unknown.at(-1)} urun`).test(n)) : STAFF.test(n);

/** Rapor kişi adı kabul ediyorsa sorudaki kişi; şube adı gibi yazılmışsa kişi değildir. */
export const personAsked = (key: string, n: string): string[] => {
  const unknown = BY_KEY.get(key)?.person ? unknownWords(key, n) : [];
  return unknown.length && unknown.length <= NAME_WORDS && !namesUnit(n, unknown) ? unknown : [];
};

/** Hazır soruların dar kuralları. Yalnız bütünüyle tanınan soru eşleşir; gerisi eskisi gibi değerlendirilir. */
function firstMatch(n: string): string | null {
  if (EXCLUDING.test(n)) return null;
  for (const r of FIRST) {
    if (!r.all.every((re) => re.test(n)) || r.not?.test(n) || (!r.byBranch && PER_BRANCH.test(n)) || !reportPeriodOf(r.key, n)) continue;
    const asked = parsePeriod(forRule(r.key, n))?.spec;
    if (r.asksPeriod && (!asked || asked.kind === 'today')) continue;
    const unknown = unknownWords(r.key, n);
    // Kişi raporu ya bir ad ya da "kim", "personel" sözcüğü ister; ikisi de yoksa ürün sorusudur.
    if (r.person ? asksPerson(n, unknown) : !unknown.length || namesUnit(n, unknown)) return r.key;
  }
  return null;
}

/** Rapor sorusu eşleşmesi. `names`: soranın bildiği şube ve işletme adları (`unitName` biçiminde). */
export function matchReport(normalized: string, names: string[] = []): ReportMatch {
  const n = takeNames(normalized, names).rest;
  const first = firstMatch(n);
  if (first) return { key: first };
  const elsewhere = (text: string) => OTHER_QUESTION.test(text) || /\bgetir (?:de|den|in|yemek\w*)\b/.test(text) || (/\bortalama/.test(text) && !/\bmola/.test(text));
  const revenue = (): ReportMatch => {
    const key = revenueKey(n);
    return key ? { key } : {};
  };
  if (elsewhere(n)) return elsewhere(n.replace(COMMENT, ' ')) ? {} : revenue();
  const p = parsePeriod(n);
  const hits = REPORT_RULES.filter((r) => r.key !== REVENUE && !r.first && r.all.every((re) => re.test(n)) && !r.not?.test(n) && (r.key !== 'branch_change' || (p ? p.compare : COMPARING.test(n)) || asksChange(n)))
    // "Molada ne kadar kaldı", "molaya çıkan var mı" geçmiş bir dönem için sorulmadıysa şu anı sorar.
    .filter((r) => r.key !== 'staff_breaks' || !/\bmolada\b|(?<!\bcok )\bmolaya cik/.test(n) || (!!p?.spec && p.spec.kind !== 'today'));
  if (hits.length > 1) return { key: null };
  // Tek toplam veren rapor "her şube", "hangi şube" sorusunu yanıtlamaz; genel gider özeti de onun yerine geçmez.
  const money = !hits.length || ['net_profit', 'income_expense'].includes(hits[0].key);
  if (PER_BRANCH.test(n) && (hits.length ? !hits[0].byBranch : EXPENSE.test(n))) return money ? { key: null } : { foreign: true };
  if (hits.length && !hits[0].byBranch && /\ben az\b/.test(n)) return { foreign: true };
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
    return key === 'branch_change' && p?.spec?.kind === 'today' && !p.compare ? revenue() : { key: null };
  }
  // "Bu ay ne kadar harcadık": gider özetinin konusu; "elektriğe ne kadar harcadık" değildir.
  if (!otherExpense && p && /\bharcad/.test(n) && !/\bkisi basi\b/.test(n)) return { key: unknownWords('income_expense', n).length ? null : 'expenses_month' };
  if (otherExpense) {
    if (EXCLUDING.test(n) || BY_KEY.get('income_expense')!.not!.test(n) || !reportPeriodOf('income_expense', n)) return { key: null };
    const unknown = unknownWords('income_expense', n);
    return { key: !unknown.length || namesUnit(n, unknown) ? 'income_expense' : null };
  }
  return revenue();
}

// ---- Sabit sorular ----

/** Nasıl yapılır sorusu ve kayıt isteği: "gider nasıl eklerim", "fatura kesmek istiyorum". Hazır rakam yanıt değildir. */
const TO_DO = '(?:ekle|gir|yap|kes|sil|duzelt|degistir|duzenle|olustur|ac|kapat|iptal|al|gonder|cikar|bul|tanimla|yazdir|ayarla|kaydet|isle|hesapla|gor|indir|artir|azalt|ode|onayla|ver|iste|kullan|planla|ata)';
export const HOW_TO = new RegExp(
  `\\bnasil (?:\\w+ ){0,2}${TO_DO}\\w*(?:r(?:[iu]m|[iu]z|sin\\w*)?|[iu]yor\\w*|m[ae]l[iy]\\w*|[ae]ca[gk]\\w*|[ae]ce[gk]\\w*)\\b` +
    `|\\bner(?:e|e?den|ede|eye) (?:\\w+ )?${TO_DO}\\w*` +
    '|\\b(?:ekle|gir|kes|sil|olustur|duzenle|kaydet)(?:y?in|(?:[iae]?r|y?[ae]bilir) mi\\w*|m[ae]k (?:isti|icin)\\w*)?$',
);

/** Geciken ya da gelmeyen şey kişi değil: görev, sipariş, ödeme. */
export const NOT_LATE_STAFF =
  /\b(?:gorev|siparis|teslim|sevkiyat|kargo|kurye|paket|urun|odeme|tahsilat|fatura|borc|alacak|maas|taksit|senet|vergi|tedarikci|musteri|belge|rezervasyon|randevu)\w*|\b(?:is(?:ler\w*|im|i)?|mal(?:lar\w*|im\w*|i)?|cek(?:ler\w*)?|kira\w*)\b|\bgeciken (?!(?:var|olan|kim|kac|personel|calisan|garson|kasiyer|eleman|kisi|ekip|vardiya|sube|bugun|mi)\w*)\w/;

const DEBT_WORDS = only('(?:fatura|vade|borc|alaca[kg]|tedarikci|cari|musteri|gecik|odeme|odenme|odene|tahsil|firma|belge|hesap|yaklas|bekleyen)\\w*|acik|kalan|gecmis|gelen|kim(?:e|den|in|ler\\w*)?|satis|alis');
/** Vadesi geçen borç ve alacak özeti yalnız şimdiki toplamı gösterir: geçmiş dönem, tek kalem ve tek kişi onun konusu değildir. */
export function asksOpenDebt(normalized: string): boolean {
  const p = readPeriod(normalized.replace(/\bvadesi (?:gec(?:en|mis)|dolan|gel(?:en|mis)|yaklasan)(?:ler\w*)?\b/g, 'vade'));
  if (!p || (p.period.spec && !['today', 'week', 'month'].includes(p.period.spec.kind))) return false;
  return (p.rest.match(/[a-z0-9]+/g) ?? []).every((w) => PLAIN.test(w) || DEBT_WORDS.test(w));
}

const TOMORROW_WORDS = only('yarin\\w*|kim(?:ler\\w*|in|e)?|calis\\w*|vardiya\\w*|ekip\\w*|kisi\\w*|is(?:te|e|i)|gelecek|gelen|plan\\w*|program\\w*|mesai\\w*|saat\\w*|sabah\\w*|aksam\\w*|gun\\w*', STAFF);
/** "Yarın hava nasıl", "yarınki ciro" vardiya sorusu değildir. Metin şube adları çıkarılmış gelir; yerlerinde ";" kalır. */
export const asksTomorrow = (normalized: string) => (normalized.match(/[a-z0-9]+/g) ?? []).every((w) => PLAIN.test(w) || TOMORROW_WORDS.test(w));
