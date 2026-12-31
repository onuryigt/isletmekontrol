/**
 * Asistanın hazır soruları ve araçları (saf mantık, 56. aşama).
 *
 * Her araç salt okunurdur ve soranın kendi yetkisiyle çalışır: aynı veriyi
 * panelde göremeyen kişi asistanda da göremez. Araçlar hem asistanın hazır
 * sorularında hem de dış asistan bağlantısında (MCP) aynıdır.
 *
 * Serbest metin, Türkçe karakterleri sadeleştirilmiş anahtar sözcüklerle
 * araca eşlenir (`matchTool`). Eşleşmeyen soru, sağlayıcı varsa ona gider;
 * yoksa asistan hazır soruları önerir.
 */
import { asksOpenDebt, asksTomorrow, HOW_TO, matchReport, NOT_LATE_STAFF, takeNames, unitName } from './report-questions';
import { PANEL_LANGUAGES } from '../accounts/languages';
import { labelText } from '../i18n/label-text';
import { t } from '../i18n/dictionary';

export type ToolCategory = 'SALES' | 'FINANCE' | 'STAFF' | 'OPERATIONS';

export const CATEGORY_LABEL: Record<ToolCategory, string> = {
  SALES: 'Satış ve ürünler',
  FINANCE: 'Gelir ve gider',
  STAFF: 'Personel',
  OPERATIONS: 'Operasyon',
};

/** Birden çok şubesi görünen kişide hazır sorular arasında açılan grup. Bağlantı izni değildir; aracın izin grubu `category` kalır. */
export const BRANCH_GROUP = { key: 'BRANCHES', label: 'Şubeler' } as const;

export interface ToolMeta {
  key: string;
  /** Hazır soru (panelde gösterilir). */
  question: string;
  /** MCP aracının açıklaması. */
  description: string;
  category: ToolCategory;
  /** Eşleşme için anahtar sözcük grupları: bir gruptaki bütün sözcükler geçmeli (sadeleştirilmiş). */
  match: string[][];
  /** Panelde öne çıkarılan dört sorudan biri mi? */
  featured?: boolean;
  /** Birden fazla grubu birleştiren özetler kısıtlı MCP bağlantılarında sunulmaz. */
  combined?: boolean;
  /**
   * k5-kapanis (78): tek kayıt arayan araç bir arama metni ister (`q`).
   * `id`: metinde rakam içeren bir numara geçmeli (fiş, belge numarası);
   * `name`: anahtar sözcükler çıkarıldıktan sonra bir ad kalmalı (cari).
   * Bu araçlar hazır soru olarak gösterilmez; serbest metinden ve MCP'den çağrılır.
   */
  input?: { kind: 'id' | 'name'; description: string };
  /** Dönemi sorudan okuyan rapor aracı; eşleşmesi `report-questions.ts` içindedir (`match` boş). Ciro soruları da orada eşleşir. */
  period?: boolean;
  /** Kişi bazında sonuç: adlar modele ve dış asistana gönderilmez, sonuç yorumlatılmaz. */
  personal?: boolean;
  /** Birden çok şube görünürken "Şubeler" grubunda gösterilir; tek şubede kendi grubunda kalır. */
  branches?: boolean;
  /** Yalnız birden çok şube görünürken hazır soru olur; yazılan soru her zaman yanıtlanır. */
  manyOnly?: boolean;
}

/** Hazır sorunun isteğin dilindeki metni. */
export const questionText = (t: Pick<ToolMeta, 'question'>): string => labelText(t.question);

/** Hazır sorunun başlangıç ekranındaki grubu. */
export const presetGroup = (t: ToolMeta, manyBranches: boolean): { key: string; label: string } =>
  t.branches && manyBranches ? { key: BRANCH_GROUP.key, label: labelText(BRANCH_GROUP.label) } : { key: t.category, label: labelText(CATEGORY_LABEL[t.category]) };

/** Başlangıç ekranındaki gruplar, sırasıyla. */
export const presetGroups = (manyBranches: boolean): { key: string; label: string }[] =>
  Object.entries(CATEGORY_LABEL).map(([key, text]) => [key, labelText(text)]).flatMap(([key, label]) => (key === 'SALES' && manyBranches ? [{ key, label }, { key: BRANCH_GROUP.key, label: labelText(BRANCH_GROUP.label) }] : [{ key, label }]));

export const TOOL_CATALOG: ToolMeta[] = [
  {
    key: 'daily_priorities',
    question: 'Bugün neye öncelik vermeliyim?',
    description: 'Yetkili olduğunuz alanlarda iş günü cirosu, kritik stok, eksik personel, gecikmiş faturalar ve bekleyen kararlar.',
    category: 'OPERATIONS',
    match: [['gunluk ozet'], ['gunun ozet'], ['bugun', 'ozet'], ['bugun', 'oncelik'], ['bugun', 'yapmali'], ['bugun', 'dikkat'], ['oncelikler'], ['neye odaklan'], ['isletme', 'ne durumda'], ['gunluk durum']],
    featured: true,
    combined: true,
  },
  {
    key: 'setup_status',
    question: 'İşletme kurulumunda neler eksik?',
    description: 'Hesap sihirbazı ve yönetebildiğiniz şubelerde deneme satışı için zorunlu kurulum adımları.',
    category: 'OPERATIONS',
    match: [['kurulum', 'eksik'], ['kurulum', 'kontrol'], ['kurulum', 'durum'], ['kurulum', 'kaldi'], ['kurulum', 'tamam'], ['satis', 'hazir'], ['kasa', 'hazir'], ['isletme', 'eksik'], ['deneme', 'hazir'], ['nasil kurarim'], ['nereden basla']],
    featured: true,
    combined: true,
  },
  {
    key: 'revenue_today',
    question: 'Bugünkü ciro ne kadar?',
    description: 'Şube iş günü bazında net ciro, iadeler, fiş sayısı ve geçen haftanın aynı saatine göre fark.',
    category: 'SALES',
    match: [],
    featured: true,
  },
  {
    key: 'top_products_today',
    question: 'Bugün en çok hangi ürünler satıldı?',
    description: 'Bugün iade ve ikramlar düşüldükten sonra net satış miktarı en yüksek ürünler ve ciroları.',
    category: 'SALES',
    match: [['en cok', 'sat'], ['en iyi', 'sat'], ['cok satan'], ['populer urun'], ['bugun', 'hangi urun'], ['urun', 'siralama']],
    featured: true,
  },
  {
    key: 'payments_today',
    question: 'Bugünkü ödemeler ve indirimler nasıl dağılıyor?',
    description: 'Bugünün tamamlanmış fişlerinde ödeme yöntemlerine göre iade sonrası tutarlar ve satış indirimleri.',
    category: 'SALES',
    match: [['bugun', 'odeme'], ['bugun', 'indirim'], ['bugun', 'nakit'], ['bugun', 'kartla'], ['nakit', 'kart'], ['odeme dagilim'], ['odeme yontem', 'dagil']],
  },
  {
    key: 'covers_today',
    question: 'Bugün kaç misafir ağırladık?',
    description: 'Bugün kişi sayısı girilmiş satışlarda toplam kuver ve kişi başına satış tutarı, şubelere göre dağılım.',
    category: 'SALES',
    match: [['bugun', 'misafir'], ['bugun', 'kuver'], ['bugun', 'musteri geldi'], ['kac kisi agirla'], ['kisi basi', 'harca'], ['kisi basi', 'ciro']],
  },
  {
    key: 'late_today',
    question: 'Bugün kim geç kaldı?',
    description: 'Bugünün vardiyalarında geç kalan, henüz gelmeyen ve gelmeyen kişiler (şube, gecikme dakikası).',
    category: 'STAFF',
    match: [['gec', 'kal'], ['gecik'], ['gelmeyen'], ['gelmedi']],
  },
  {
    key: 'working_now',
    question: 'Şu an kim çalışıyor?',
    description: 'Şu an içeride olan, molada olan ve vardiyası olduğu halde gelmeyen kişiler.',
    category: 'STAFF',
    match: [['su an', 'calis'], ['iceride'], ['kim', 'calisiyor'], ['molada'], ['bugun', 'kim', 'iste'], ['su an', 'ekip'], ['su an', 'personel'], ['bugun', 'kim', 'calis']],
  },
  {
    key: 'revenue_yesterday',
    question: 'Dünkü ciro ne kadar?',
    description: 'Dünün net cirosu, fiş sayısı ve ortalama sepet; önceki gün ve geçen haftanın aynı günüyle karşılaştırma, şube kırılımı.',
    category: 'SALES',
    match: [],
  },
  {
    key: 'revenue_week',
    question: 'Bu haftanın cirosu geçen haftaya göre nasıl?',
    description: 'Bu haftanın bugüne kadarki net cirosu ile geçen haftanın aynı dönemi, şube kırılımı ve değişim yüzdesi.',
    category: 'SALES',
    match: [],
  },
  {
    key: 'revenue_period',
    question: 'Bu ay ciro ne kadar?',
    description: 'Seçilen dönemde net ciro ve fiş sayısı: şube şube tablo ve önceki eşit dönemle karşılaştırma. Dönem verilmezse bugün.',
    category: 'SALES',
    match: [],
    period: true,
  },
  {
    key: 'revenue_why',
    question: 'Son 7 günde ciro neden değişti?',
    description: 'Net cironun önceki döneme göre neden arttığı ya da düştüğü: fiş sayısı, fiş ortalaması ve iadenin etkisi; en çok değişen şube, ürün, saat ve satış kanalı. Dönem verilmezse son 7 gün.',
    category: 'SALES',
    match: [],
    period: true,
  },
  {
    key: 'pending_approvals',
    question: 'Onay bekleyen neler var?',
    description: 'Karar verebileceğiniz bekleyen onaylar: izin, vardiya talebi, açık vardiya başvurusu, fazla mesai, mesai düzeltmesi, gün içi talepler.',
    category: 'OPERATIONS',
    match: [['onay'], ['bekleyen']],
  },
  {
    key: 'critical_stock',
    question: 'Kritik seviyedeki stoklar hangileri?',
    description: 'Kritik seviyenin altına düşen stok ürünleri (şube, kalan miktar, kritik seviye).',
    category: 'OPERATIONS',
    match: [['kritik'], ['stok'], ['azalan'], ['biten'], ['tukenmek'], ['biten urun'], ['bitmek uzere']],
  },
  {
    key: 'stock_value',
    question: 'Stok değeri ne kadar, bu ay neden değişti?',
    description: 'Eldeki malın son alış fiyatıyla değeri ve dönem başına göre farkın nedeni: alış, satış, zayi, sayım, transfer, üretim, elle düzeltme ve alış fiyatının değişmesi. Dönem verilmezse bu ay.',
    category: 'OPERATIONS',
    match: [],
    period: true,
  },
  {
    key: 'purchase_savings',
    question: 'Bu ay hangi ürünü daha ucuza alabilirdim?',
    description: 'Dönemin mal alışları, o gün başka tedarikçinin geçerli teklifiyle ya da ona son 30 günde ödenen fiyatla kıyaslanır; ürün ürün fark. Dönem verilmezse bu ay.',
    category: 'OPERATIONS',
    match: [],
    period: true,
  },
  {
    key: 'staff_products',
    question: 'Bu ay hangi personel hangi ürünleri sattı?',
    description: 'Kişilerin sattığı ürünler, adedi ve tutarı (satış sayıları raporu). Kişinin adı yazılırsa yalnız onun ürünleri: "Ali hangi ürünleri sattı".',
    category: 'STAFF',
    match: [],
    period: true,
    personal: true,
  },
  {
    key: 'staff_hours',
    question: 'Bu hafta kim kaç saat çalıştı?',
    description: 'Seçilen dönemde kişi başına çalışılan gün ve saat, mola, planlanan saat ve fark (çalışma saatleri raporu). Dönem verilmezse bu hafta.',
    category: 'STAFF',
    match: [],
    period: true,
    personal: true,
  },
  {
    key: 'labor_cost',
    question: 'Bu ay personel maliyeti ne kadar, neden değişti?',
    description: 'Giriş-çıkış ve ücretlerden personel maliyeti, ciroya oranı ve önceki döneme göre farkın nedeni: çalışma süresi, saat ücreti, başlayan ve çalışmayan kişiler. Kişi adı ve ücreti yazılmaz. Dönem verilmezse bu ay.',
    category: 'STAFF',
    match: [],
    period: true,
  },
  {
    key: 'staff_demographics',
    question: 'Personelin yaş, cinsiyet ve kıdem dağılımı nasıl?',
    description: 'Bugünkü kadronun yaş bandı, cinsiyet, medeni durum, eğitim, kıdem ve rol dağılımı; yalnız toplu sayılar, küçük gruplar gizlenir.',
    category: 'STAFF',
    match: [],
    period: true,
    personal: true,
  },
  {
    key: 'week_hours',
    question: 'Bu hafta haftalık sınırı aşan kim var?',
    description: 'Bu haftanın planlı vardiyalarına göre haftalık sınırını (kişi, rol ya da işletme) aşan kişiler ve fazla mesai süresi.',
    category: 'STAFF',
    match: [['fazla mesai'], ['sinir', 'as'], ['haftalik', 'saat'], ['mesai', 'hafta']],
  },
  {
    key: 'overtime_pending',
    question: 'Onay bekleyen fazla mesailer hangileri?',
    description: 'Son 30 günde girilmiş, onay bekleyen fazla mesai kayıtları (kişi, gün, süre).',
    category: 'STAFF',
    match: [['fazla mesai', 'onay'], ['fazla mesai', 'bekle']],
  },
  {
    key: 'leaves_week',
    question: 'Bu hafta kimler izinli?',
    description: 'Bu hafta onaylı izni olan kişiler (izin türü, tarihleri) ve bugün izinde olanlar.',
    category: 'STAFF',
    match: [['izin'], ['izinli']],
  },
  {
    key: 'tomorrow_shifts',
    question: 'Yarın kimler çalışıyor?',
    description: 'Yarının vardiyaları (kişi, saat, şube) ve şube başına kişi sayısı.',
    category: 'STAFF',
    match: [['yarin'], ['yarin', 'kim', 'calis'], ['vardiya', 'kim']],
  },
  {
    key: 'open_shifts',
    question: 'Boşta kalan açık vardiyalar hangileri?',
    description: 'Önümüzdeki 7 günde henüz kimsenin alınmadığı açık vardiyalar ve başvuru sayıları.',
    category: 'OPERATIONS',
    match: [['acik vardiya'], ['bosta'], ['bos vardiya']],
  },
  {
    key: 'staffing_gaps',
    question: 'Bu hafta kadro açığı olan saatler hangileri?',
    description: 'Bu haftanın planında kadro kurallarındaki en az kişi sayısının karşılanmadığı gün ve saatler.',
    category: 'OPERATIONS',
    match: [['kadro'], ['personel acig'], ['eksik', 'kisi']],
  },
  {
    key: 'overdue_tasks',
    question: 'Geciken görevler hangileri?',
    description: 'Son 7 günde son zamanı geçmiş ve hâlâ açık olan görevler (şube, sorumlu).',
    category: 'OPERATIONS',
    match: [['gorev'], ['gecik', 'gorev'], ['geciken isler'], ['gecikmis isler'], ['geciken is var']],
  },
  {
    key: 'expenses_month',
    question: 'Bu ayın giderleri ne kadar?',
    description: 'Bu ayın giderleri: toplam, kategori ve ödeme türü dağılımı, ciroya oranı.',
    category: 'FINANCE',
    match: [['gider'], ['masraf'], ['harcama']],
  },
  {
    key: 'overdue_invoices',
    question: 'Vadesi geçen faturalar ne kadar?',
    description: 'Vadesi geçen ve yaklaşan tedarikçi borçları ile müşteri alacakları, onay bekleyen belge sayısı.',
    category: 'FINANCE',
    match: [['vade'], ['fatura'], ['borc'], ['alacak'], ['alacag'], ['gecik', 'tahsilat'], ['gecik', 'odeme']],
  },
  {
    key: 'sales_by_category',
    question: 'Bu ay hangi kategori ne kadar ciro yaptı?',
    description: 'Seçilen dönemde kategorilere göre ürün satış tutarı, adet ve pay (satış sayıları raporu).',
    category: 'SALES',
    match: [],
    period: true,
  },
  {
    key: 'busiest_hours',
    question: 'Bu ay en yoğun saatler hangileri?',
    description: 'Seçilen dönemde saatlere göre kapanan satış fişi sayısı ve payı.',
    category: 'SALES',
    match: [],
    period: true,
  },
  {
    key: 'weekly_deviations',
    question: 'Bu haftanın dikkat isteyen sapmaları neler?',
    description: 'Son 7 günün net cirosu gün gün, önceki haftanın aynı günüyle; iptal, indirim ve silinen ürün tutarlarının önceki haftaya göre değişimi (gün defteri).',
    category: 'OPERATIONS',
    match: [],
    period: true,
  },
  {
    key: 'staff_purchases',
    question: 'Bu ay kim ne kadar satın alma yaptı?',
    description: 'Mal girişi kaydeden ve satın alma siparişi açan kişiler, sayısı ve tutarı.',
    category: 'OPERATIONS',
    match: [],
    period: true,
    personal: true,
  },
  {
    key: 'table_history',
    question: 'Bu ay masaların adisyon geçmişi nasıl?',
    description: 'Masalı adisyonların sayısı, cirosu, ortalama oturma süresi ve en son kapananlar (masa geçmişi raporu).',
    category: 'OPERATIONS',
    match: [],
    period: true,
  },
  {
    key: 'customer_transactions',
    question: 'Bu ay müşterilerin sadakat işlemleri neler?',
    description: 'Sadakat hareketleri: kazanım, kullanım, düzeltme ve süresi dolan sayısı; en son işlemler (sadakat hareketleri).',
    category: 'OPERATIONS',
    match: [],
    period: true,
    personal: true,
  },
  {
    key: 'app_usage',
    question: 'Bu ay mobil uygulamayı kaç kişi kullandı?',
    description: 'Müşteri uygulamasını kullanan üye, yeni kullanıcı, kurulum, uygulama siparişi ve satışı (mobil uygulama raporu). İşletme geneldir, şubelere ayrılmaz.',
    category: 'SALES',
    match: [],
    period: true,
  },
  {
    key: 'app_payments',
    question: 'Bu ay mobil uygulamadan ne kadar ödeme alındı?',
    description: 'Müşteri uygulamasından alınan ödemelerin sayısı, tutarı, iadesi ve kalanı (mobil uygulama raporu). İşletme geneldir.',
    category: 'SALES',
    match: [],
    period: true,
  },
  {
    key: 'app_products',
    question: 'Bu ay mobil uygulamada en çok hangi ürünler satıldı?',
    description: 'Müşteri uygulamasından verilen siparişlerde satılan ürünler, iadesi düşülmüş adedi ve tutarı. İşletme geneldir.',
    category: 'SALES',
    match: [],
    period: true,
  },
  {
    key: 'cancellations',
    question: 'Bu ay iptaller, silinen ürünler ve zayi ne kadar?',
    description: 'Seçilen dönemde iptal edilen fişler, fişten silinen ürünler, bunların zayi olanı ve stokta girilen zayi.',
    category: 'SALES',
    match: [],
    period: true,
  },
  {
    key: 'daily_sales',
    question: 'Son 7 günün gün gün satışı nasıl?',
    description: 'Seçilen dönemde gün gün net ciro, fiş, iade ve indirim (gün defteri). En çok 92 gün; dönem verilmezse son 7 gün.',
    category: 'SALES',
    match: [],
    period: true,
  },
  {
    key: 'top_products',
    question: 'Geçen hafta en çok hangi ürünler satıldı?',
    description: 'Seçilen dönemde net satış adedi en yüksek ürünler, tutarı ve payı (satış sayıları raporu). Dönem verilmezse geçen hafta; bugün için top_products_today.',
    category: 'SALES',
    match: [],
    period: true,
  },
  {
    key: 'branch_change',
    question: 'Şube ciroları önceki döneme göre nasıl değişti?',
    description: 'Şubelerin net cirosu ve önceki dönemin aynı uzunluktaki bölümüne göre değişimi.',
    category: 'SALES',
    match: [],
    period: true,
    branches: true,
  },
  {
    key: 'option_sales',
    question: 'Bu ay en çok hangi ürün seçenekleri tercih edildi?',
    description: 'Satış ekranında seçilen ürün seçenekleri ve porsiyonlar: adet, grup içi pay ve ek ciro (seçenek satışları raporu).',
    category: 'SALES',
    match: [],
    period: true,
  },
  {
    key: 'delivery_sales',
    question: 'Bu ay paket servis satışları nasıl?',
    description: 'Paket servis cirosu ve fişi; pazaryeri ve komisyonsuz ayrımı, platforma göre tahmini komisyon (satış kanalları raporu).',
    category: 'SALES',
    match: [],
    period: true,
  },
  {
    key: 'menu_suggestions',
    question: 'Menüde satışı ya da marjı düşük ürünler hangileri?',
    description: 'Menü önerileri: seçilen dönemde az satan ve kâr marjı düşük ürünler, gerekçesi ve sayılarıyla. Maliyeti tam bilinmeyen ürün marj önerisine girmez. Dönem verilmezse son 30 gün.',
    category: 'SALES',
    match: [],
    period: true,
  },
  {
    key: 'branch_top_products',
    question: 'Bu ay şubelerin en çok satan ürünleri hangileri?',
    description: 'Seçilen dönemde her şubede net satış adedi en yüksek üç ürün, adedi ve satış tutarı (satış sayıları raporu).',
    category: 'SALES',
    match: [],
    period: true,
    branches: true,
    manyOnly: true,
  },
  {
    key: 'branch_basket',
    question: 'Şubelerin ortalama hesabı önceki döneme göre nasıl değişti?',
    description: 'Şubelerin fiş başına ortalama hesabı ve önceki dönemin aynı uzunluktaki bölümüne göre değişimi (şube gelir raporu).',
    category: 'SALES',
    match: [],
    period: true,
    branches: true,
    manyOnly: true,
  },
  {
    key: 'branch_no_sales',
    question: 'Bugün satış yapmayan şubeler hangileri?',
    description: 'Seçilen dönemde kapanan satış fişi olmayan etkin şubeler. Dönem verilmezse bugün.',
    category: 'SALES',
    match: [],
    period: true,
    branches: true,
    manyOnly: true,
  },
  {
    key: 'branch_list',
    question: 'Şubelerimin listesi ve bu ayki ciroları nedir?',
    description: 'Görülebilen şubeler; seçilen dönemdeki net ciro, fiş sayısı ve cirodaki pay (şube gelir raporu).',
    category: 'SALES',
    match: [],
    period: true,
    branches: true,
    manyOnly: true,
  },
  {
    key: 'staff_sales',
    question: 'Bu ay personelin satışları ne kadar?',
    description: 'Seçilen dönemde kişi başına satış tutarı ve pay (garson satışları raporu).',
    category: 'STAFF',
    match: [],
    period: true,
    personal: true,
  },
  {
    key: 'discounts',
    question: 'Bu ay ne kadar indirim yapıldı, hangi indirimler kullanıldı?',
    description: 'Seçilen dönemdeki indirim toplamı, indirimli fiş sayısı, oranı; indirim adına ve nedenine göre dağılımı (İndirimler raporu). Bugünün indirimi için payments_today.',
    category: 'FINANCE',
    match: [],
    period: true,
  },
  {
    key: 'cash_out',
    question: 'Bu ay kasadan ne kadar para çıktı?',
    description: 'Satış ekranı kasasından çıkan para: para çıkışı, ara çekim ve kasadan ödenen giderler; şubeye göre adet ve tutar (kasa hareketleri).',
    category: 'FINANCE',
    match: [],
    period: true,
  },
  {
    key: 'staff_breaks',
    question: 'Bu ay kim ne kadar mola yaptı?',
    description: 'Seçilen dönemde kişi başına mola sayısı, toplam ve ortalama süre, süresi aşılan molalar.',
    category: 'STAFF',
    match: [],
    period: true,
    personal: true,
  },
  {
    key: 'income_expense',
    question: 'Son 6 ayın gelir ve gideri nasıl?',
    description: 'Ay ay ciro, gider ve aradaki fark (gider grafiği raporu). Dönem verilmezse son 6 ay.',
    category: 'FINANCE',
    match: [],
    period: true,
  },
  {
    key: 'net_profit',
    question: 'Bu ay net kâr ve kâr marjı ne kadar?',
    description: 'Tahmini kâr: ciro, giderler, sabit maliyetler, personel maliyeti ve kâr oranı; eksik veriler belirtilir.',
    category: 'FINANCE',
    match: [],
    period: true,
  },
  {
    key: 'branch_profit',
    question: 'Bu ay hangi şube ne kadar kâr etti?',
    description: 'Şube şube tahmini kâr: ciro, gider ve maliyet, kâr, marj ve önceki döneme göre fark; zarar eden şubeler ve eksik veriler belirtilir. Dönem verilmezse bu ay.',
    category: 'FINANCE',
    match: [],
    period: true,
  },
  {
    key: 'break_even',
    question: 'Bu ay masrafı çıkarmak için ne kadar ciro gerekiyor?',
    description: 'Başabaş ciro: bu ayın sabit yükünü karşılamak için gereken ciro, bugüne kadar yapılan, kalan günlerde günde gereken ve masrafın çıkacağı gün. Yalnız içinde bulunulan ay.',
    category: 'FINANCE',
    match: [],
    period: true,
  },
  {
    key: 'profit_why',
    question: 'Bu ay kâr neden değişti?',
    description: 'Tahmini kârın önceki döneme göre neden arttığı ya da düştüğü: ciro, gider, sabit maliyet ve personel maliyetinin etkisi; en çok değişen gider türleri. Dönem verilmezse bu ay.',
    category: 'FINANCE',
    match: [],
    period: true,
  },
  {
    key: 'find_sale',
    question: 'Numarası verilen fiş ya da adisyon',
    description: 'Fiş/adisyon numarasıyla tek satış kaydını bulur (şube, tarih, tutar, durum); yalnız satışını görebildiğiniz şubelerde arar.',
    category: 'SALES',
    match: [['fis'], ['adisyon']],
    input: { kind: 'id', description: 'Fiş ya da adisyon numarası (ör. 1234).' },
  },
  {
    key: 'find_invoice',
    question: 'Numarası verilen fatura',
    description: 'Belge numarasıyla tek faturayı bulur (cari, tarih, tutar, durum, açık tutar); yalnız görebildiğiniz şubelerin belgelerinde arar.',
    category: 'FINANCE',
    match: [['fatura'], ['belge', 'no'], ['belge', 'numara']],
    input: { kind: 'id', description: 'Fatura belge numarası (ör. ABC2026000000123).' },
  },
  {
    key: 'find_party',
    question: 'Adı verilen cari kart',
    description: 'Ad, vergi numarası ya da telefonla cari kartı bulur (borç ve alacak bakiyesi); yalnız görebildiğiniz işletmelerin carilerinde arar.',
    category: 'FINANCE',
    match: [['cari'], ['tedarikci'], ['musteri', 'kart']],
    input: { kind: 'name', description: 'Cari adı, vergi numarası ya da telefon.' },
  },
];

/** Tek kayıt aracının arama metninden atılan sözcükler (sadeleştirilmiş). */
const QUERY_STOP = new Set(
  (
    'cari carisi carinin cariyi cariye carisinin kart karti kartini tedarikci tedarikcisi tedarikciyi tedarikcinin musteri musterisi musteriyi musterinin ' +
    'fis fisi fisin fisini adisyon adisyonu adisyonun fatura faturasi faturayi faturanin belge belgesi belgeyi no nolu numara numarali numarasi numarali ' +
    'bul bulur getir goster ac acar mi misin musun nedir ne nasil kadar kac hangi bilgi bilgisi bilgileri durum durumu bakiye bakiyesi borc borcu borclari borcumuz ' +
    'alacak alacagi alacaklari hesap hesabi ekstre ekstresi detay detayi ayrinti ayrintisi ile ve icin bana lutfen var mi da de ' +
    'bu su o ay hafta bugun dun yarin gecen toplam tum butun en cok az olan gecmis vadesi vade odenmemis acik liste listesi listele kim kimler hepsi sayisi ' +
    'cariler carilerin carilere tedarikciler tedarikcilerin musteriler musterilerin borclar alacaklar faturalar fisler adisyonlar'
  ).split(' '),
);

/** Aynı sözcüklerin çekimli hâlleri: "tedarikçilere borcum", "müşterilerden alacağımız", "ödedim". */
const QUERY_STOP_FORMS =
  /^(?:(?:cari|tedarikci|musteri|borc|alaca[kg]|bakiye|fatura|fis|adisyon|belge|hesa[pb]|ekstre)(?:l[ae]r)?(?:[iu]?m(?:[iu]z)?|[iu]n[iu]z|s?[iu]n?)?(?:n?[dt][ae]n?|[yn]?[aeiu]|n?[iu]n|y?l[ae])?|ode\w*|al(?:iyor|di|mis)\w*|kim(?:e|lere|den)|bizim|benim|daha|fazla|yok)$/;

/**
 * k5-kapanis (78): tek kayıt aracının arama metni. `id` türünde metindeki
 * rakam içeren ilk sözcük; `name` türünde anahtar sözcükler atıldıktan sonra
 * kalan sözcükler (özgün yazımıyla). Bulunamazsa boş metin.
 */
export function toolQuery(key: string, text: string): string {
  const meta = BY_KEY.get(key);
  if (!meta?.input) return '';
  const words = text.split(/\s+/).map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')).filter(Boolean);
  if (meta.input.kind === 'id') {
    const id = words.find((w) => /\d/.test(w) && !/^\d{1,2}[./:]\d{1,2}([./]\d{2,4})?$/.test(w));
    // "1234'lu", "1234 nolu": ek kesilir.
    return (id ?? '').split(/['’]/)[0].slice(0, 60);
  }
  const kept = words.filter((w) => {
    const n = normalizeTr(w.split(/['’]/)[0]);
    return n.length > 1 && !QUERY_STOP.has(n) && !QUERY_STOP_FORMS.test(n);
  });
  return kept
    .map((w) => w.split(/['’]/)[0])
    .join(' ')
    .slice(0, 80);
}

const FOLLOW_UPS: Record<string, string[]> = {
  setup_status: ['daily_priorities', 'working_now', 'critical_stock'],
  revenue_today: ['top_products_today', 'payments_today', 'covers_today'],
  payments_today: ['revenue_today', 'covers_today', 'top_products_today'],
  covers_today: ['top_products_today', 'revenue_today'],
  top_products_today: ['critical_stock', 'revenue_today', 'payments_today'],
  critical_stock: ['top_products_today', 'overdue_tasks'],
  stock_value: ['critical_stock', 'purchase_savings', 'profit_why'],
  purchase_savings: ['stock_value', 'critical_stock', 'profit_why'],
  working_now: ['late_today', 'tomorrow_shifts', 'staffing_gaps'],
  overdue_invoices: ['expenses_month', 'revenue_today'],
  expenses_month: ['overdue_invoices', 'revenue_week'],
  revenue_yesterday: ['revenue_today', 'revenue_week', 'revenue_why'],
  revenue_week: ['revenue_why', 'revenue_today', 'revenue_yesterday'],
  revenue_why: ['discounts', 'cancellations', 'busiest_hours'],
  revenue_period: ['revenue_why', 'branch_change', 'sales_by_category', 'busiest_hours'],
  sales_by_category: ['busiest_hours', 'staff_sales', 'branch_change'],
  busiest_hours: ['sales_by_category', 'staff_sales'],
  cancellations: ['sales_by_category', 'critical_stock'],
  branch_change: ['branch_basket', 'branch_top_products', 'sales_by_category', 'net_profit'],
  branch_top_products: ['sales_by_category', 'branch_change', 'branch_basket'],
  branch_basket: ['branch_change', 'branch_top_products', 'branch_list'],
  branch_no_sales: ['branch_list', 'branch_change', 'revenue_today'],
  branch_list: ['branch_change', 'branch_no_sales', 'branch_top_products'],
  menu_suggestions: ['top_products', 'sales_by_category', 'net_profit'],
  option_sales: ['top_products', 'sales_by_category'],
  delivery_sales: ['daily_sales', 'sales_by_category', 'busiest_hours'],
  table_history: ['covers_today', 'busiest_hours', 'cancellations'],
  customer_transactions: ['covers_today', 'delivery_sales', 'discounts'],
  weekly_deviations: ['cancellations', 'daily_sales', 'discounts'],
  staff_products: ['staff_sales', 'staff_hours', 'staff_breaks'],
  staff_hours: ['staff_breaks', 'staff_products', 'week_hours'],
  discounts: ['cash_out', 'cancellations', 'payments_today'],
  cash_out: ['income_expense', 'discounts', 'payments_today'],
  daily_sales: ['top_products', 'busiest_hours', 'revenue_week'],
  top_products: ['sales_by_category', 'daily_sales', 'top_products_today'],
  staff_sales: ['sales_by_category', 'busiest_hours'],
  app_usage: ['app_products', 'app_payments', 'customer_transactions'],
  app_payments: ['app_usage', 'app_products', 'payments_today'],
  app_products: ['app_usage', 'app_payments', 'top_products'],
  staff_demographics: ['staff_hours', 'working_now', 'staff_sales'],
  staff_purchases: ['critical_stock', 'menu_suggestions'],
  staff_breaks: ['late_today', 'working_now'],
  labor_cost: ['staff_hours', 'net_profit', 'profit_why'],
  income_expense: ['net_profit', 'expenses_month'],
  net_profit: ['profit_why', 'branch_profit', 'break_even'],
  break_even: ['net_profit', 'expenses_month', 'income_expense'],
  branch_profit: ['profit_why', 'branch_change', 'income_expense'],
  profit_why: ['revenue_why', 'income_expense', 'expenses_month'],
};

/** Preserve priority order without suggesting a disabled module or a tool
 * requiring user-provided record identifiers. */
export function suggestedQuestions(key: string, presets: ToolMeta[], ranked?: string[]) {
  const visible = new Map(presets.filter(t => !t.input).map(t => [t.key, questionText(t)]));
  return (ranked ?? FOLLOW_UPS[key] ?? []).filter(k => visible.has(k) && k !== key)
    .slice(0, 3).map(k => ({ key: k, question: visible.get(k)! }));
}

export const TOOL_KEYS = TOOL_CATALOG.map((t) => t.key);
const BY_KEY = new Map(TOOL_CATALOG.map((t) => [t.key, t]));

export function toolMeta(key: string): ToolMeta | undefined {
  return BY_KEY.get(key);
}

/** Hazır sorunun öteki dillerdeki yazılışı: elle yazılan soru da krediye gitmeden aynı rapora varır. */
const plain = (text: string) => text.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
let translated: Map<string, string> | null = null;
function translatedQuestions(): Map<string, string> {
  if (!translated) {
    translated = new Map();
    for (const lang of PANEL_LANGUAGES) if (lang !== 'tr') for (const q of TOOL_CATALOG) if (!q.input) translated.set(plain(t(lang, q.question)), q.key);
  }
  return translated;
}

/**
 * Rapor araçları dönemi ve şubeyi Türkçe metinden okur. Hazır sorunun başka dildeki yazılışı
 * sorunun Türkçesine çevrilir; elle yazılmış başka bir metin olduğu gibi kalır.
 */
export function turkishQuestion(tool: ToolMeta, text: string): string {
  const asked = plain(text);
  return PANEL_LANGUAGES.some((lang) => lang !== 'tr' && plain(t(lang, tool.question)) === asked) ? tool.question : text;
}

/** Türkçe metni eşleşme için sadeleştirir: küçük harf, aksansız, tek boşluk. */
export function normalizeTr(text: string): string {
  return text
    .toLocaleLowerCase('tr-TR')
    .replace(/ı/g, 'i')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .replace(/[âà]/g, 'a')
    .replace(/[îì]/g, 'i')
    .replace(/[ûù]/g, 'u')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Rapor sorusunun sadeleştirilmiş hâli. "Şu" ile "su" sadeleşince aynı yazılır:
 * işaret sözcüğü "o" olur, "su" bir ürün ya da gider olarak kalır.
 */
export const reportText = (text: string) =>
  normalizeTr(text.replace(/(?<!\p{L})[şŞ][uU](?!\p{L})(?!\s+an(?!\p{L}))/gu, 'o')).replace(/^su (?=(?:garson|kasiyer|personel)\w* satis)/, '');

const MONTHS = 'ocak|subat|mart|nisan|mayis|haziran|temmuz|agustos|eylul|ekim|kasim|aralik';
const WEEKDAYS = 'pazartesi|sali|carsamba|persembe|cuma|cumartesi|pazar';
/** Bugünden başka bir dönemi soran sözcükler (normalizeTr sonrası). */
const OTHER_PERIOD = new RegExp(
  `\\b(dun\\w*|yarin\\w*|hafta\\w*|aylik|aylar\\w*|yillik|sene\\w*|yil|yilin|yilki|gecen (ay|yil|gun)\\w*|(bu|onceki) (ay|yil)\\w*|onceki gun\\w*|evvelsi|evvelki` +
  `|(${MONTHS})(ta|da|tan|dan|in|un|taki|daki)?|(${WEEKDAYS})(ye|ya|yi|nin|leri|lari|ki| gunu)?|ramazan\\w*|bayram\\w*|son \\d+|\\d{1,2} \\d{1,2} \\d{2,4})\\b`,
);
/** "En çok satan garson / şube / gün" ürün sorusu değildir; "ürün" geçiyorsa öyledir. */
const NOT_PRODUCT =
  /\b(?:garson|kasiyer|personel|calisan|sube|masa)\w*|\b(?:kisi\w*|kim(?:ler)?|ne zaman)\b|\bhangi (?:gun|hafta|ay|saat|mevsim)\w*|\b(?:satan|satis yap(?:an|ilan)) (?:gun|hafta|ay|saat)(?:ler\w*|lar\w*|imiz|umuz)?\b/;

/** Bütün şubelerin tek toplamını veren araçlar: adı yazılan şubeyi süzemez. */
const NO_UNIT = ['expenses_month', 'overdue_invoices', 'top_products_today', 'payments_today'];
/** Yalnız bugünü gösteren personel araçları. */
const STAFF_TODAY = ['late_today', 'working_now'];

/** Anahtar sözcükleri tutan ama soruyu yanıtlamayan araç; yerine daha zayıf bir eşleşme de verilmez. `unnamed`: şube adları çıkarılmış metin. */
function wrongNeighbour(key: string, n: string, unnamed: string, namesUnit: boolean): boolean {
  if (key !== 'setup_status' && HOW_TO.test(n)) return true;
  if (namesUnit && NO_UNIT.includes(key)) return true;
  if (key === 'late_today' && NOT_LATE_STAFF.test(n)) return true;
  if (STAFF_TODAY.includes(key) && OTHER_PERIOD.test(n.replace(/\bgecen \w+ gore\b/g, ''))) return true;
  if (key === 'tomorrow_shifts' && !asksTomorrow(unnamed)) return true;
  return key === 'overdue_invoices' && !asksOpenDebt(unnamed);
}

/**
 * Serbest metni bir araca eşler. Hazır sorunun kendisi her zaman eşleşir;
 * değilse en çok sözcüğü tutan anahtar grubu kazanır. Eşleşme yoksa null.
 * `names`: soranın panelde gördüğü şube ve işletme adları (rapor soruları için).
 */
export function matchTool(text: string, names: string[] = []): string | null {
  const asked = translatedQuestions().get(plain(text));
  if (asked) return asked;
  const n = normalizeTr(text);
  if (!n) return null;
  for (const t of TOOL_CATALOG) if (normalizeTr(t.question) === n) return t.key;
  const units = names.map((x) => unitName(normalizeTr(x)));
  const report = matchReport(reportText(text), units);
  // Tek şubeli hesapta (bir şube, bir işletme adı) bütün toplam zaten o şubenindir.
  const { rest, found } = takeNames(reportText(text), units);
  const namesUnit = units.length > 2 && found.length > 0;
  const right = (key: string | null) => (key && wrongNeighbour(key, n, rest, namesUnit) ? null : key);
  if (report.key !== undefined) return right(report.key);
  // Sabit bir iş gününe bakan araç, farklı dönem için yanlış rakam vermesin.
  const otherPeriod = OTHER_PERIOD.test(n);
  // "Bostancı" semt adı "boşta" sözcüğü sayılmaz.
  const words = n.replace(/\bbostanci\w*/g, '');
  let best: { key: string; score: number } | null = null;
  for (const t of TOOL_CATALOG) {
    if (otherPeriod && (t.key === 'daily_priorities' || (t.category === 'SALES' && t.key.endsWith('_today')))) continue;
    if (report.foreign && t.category === 'SALES') continue;
    if (t.key === 'top_products_today' && NOT_PRODUCT.test(n) && !n.includes('urun')) continue;
    // k5-kapanis (78): tek kayıt aracı ancak metinde numara/ad varsa eşleşir; varsa daha özgüldür.
    if (t.input && !toolQuery(t.key, text)) continue;
    for (const group of t.match) {
      if (!group.every((w) => words.includes(w))) continue;
      const score = group.reduce((a, w) => a + w.length, 0) + (t.input ? 2 : 0);
      if (!best || score > best.score) best = { key: t.key, score };
    }
  }
  return right(best?.key ?? null);
}

/** Günün saatine göre selamlama (Türkiye saati). */
export function greetingFor(at: Date, timeZone = 'Europe/Istanbul'): string {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hour12: false }).format(at)) % 24;
  if (hour >= 5 && hour < 12) return labelText('Günaydın');
  if (hour >= 12 && hour < 18) return labelText('İyi günler');
  if (hour >= 18 && hour < 23) return labelText('İyi akşamlar');
  return labelText('İyi geceler');
}
