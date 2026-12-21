/**
 * Stok günlük işleri (ürün talepleri, satın alma, üretim), denetim yönetimi
 * (plan, formlar, soru bankası, rapor) ve destek talepleri için elle yazılmış
 * turlar.
 */
import { WITH_BRANCHES } from '../businessModel';
import { INSPECTION_PATHS, INSPECTION_REPORT } from '../inspections';
import { PRODUCTION_PATH, PRODUCTION_READERS } from '../production';
import { PURCHASING_PATH } from '../purchasing';
import { REQUEST_PATH, REQUEST_READERS } from '../stockRequests';
import { anchor, PRIMARY, TABLE, TABS, TITLE, type TourDef } from './types';

/** Stok ve denetim sayfalarındaki ortak süzgeç satırı. */
const FILTERS = 'main [role="group"][aria-label="Süzgeçler"]';
/** Denetim sayfalarının üstündeki bölüm sekmeleri. */
const INSPECTION_TABS = 'main [role="tablist"][aria-label="Denetim bölümleri"]';

export const PART_I_TOURS: TourDef[] = [
  {
    key: 'i-urun-talepleri', path: REQUEST_PATH, title: 'Ürün talepleri', section: 'Stok',
    anyOf: REQUEST_READERS, models: WITH_BRANCHES,
    summary: 'Başka depodan ürün isteyin; gelen talepleri onaylayın, birleştirin ve sevk edin.',
    steps: [
      { target: TITLE, title: 'Ürün talepleri', text: 'Şubeler birbirinden ya da merkez depodan ürün ister. Tedarik eden taraf talebi onaylar ve transfer olarak sevk eder.' },
      { target: PRIMARY, optional: true, title: 'Yeni talep', text: 'Hangi depodan hangi üründen ne kadar istediğinizi seçip talebi gönderin.' },
      { target: TABS, title: 'Talepler ve bekleyenler', text: 'Talepler sekmesi tek tek kayıtları gösterir. Bekleyen talepler size gelen talepleri ürün bazında toplar; eksik kalan ürünü buradan görürsünüz.' },
      { target: FILTERS, optional: true, title: 'Süzün', text: 'Şubeyi, yönü (benim taleplerim ya da bana gelenler) ve durumu seçerek listeyi daraltın.' },
      { target: 'main [role="toolbar"][aria-label="Seçili talepler"]', optional: true, title: 'Toplu sevk ve birleştirme', text: 'Talepleri soldaki kutularla seçin; onaylıları tek seferde sevk edin ya da aynı depodan aynı tedarik deposuna açılmış, onay bekleyen talepleri birleştirin. Talebe basınca ayrıntısı açılır.' },
    ],
  },
  {
    key: 'i-satin-alma', path: PURCHASING_PATH, title: 'Satın alma', section: 'Stok',
    anyOf: ['STOCK_VIEW', 'STOCK_ENTRY', 'STOCK_MANAGE'],
    summary: 'Talep, sipariş, teslim alma, fatura eşleme, sipariş önerisi ve tedarikçi karnesi.',
    steps: [
      { target: TITLE, title: 'Satın alma', text: 'Tedarikçiden alımın bütün adımları tek sayfada: talep, sipariş, teslim alma ve fatura eşleme.' },
      { target: TABS, title: 'Bölümler', text: 'Özet, Talepler, Siparişler, Sipariş önerisi, Tedarikçiler ve Ayarlar sekmeleri. Fiyat görme yetkiniz yoksa Özet, öneri ve tedarikçi karnesi görünmez; Ayarlar yönetim yetkisi ister.' },
      { target: 'main [role="tabpanel"]', optional: true, title: 'Siparişi izleyin', text: 'Siparişe basınca ayrıntısı açılır; teslim alma ve fatura eşleme orada yapılır. Birden çok işletme ya da şube varsa üstteki seçimlerle kapsamı daraltın.' },
    ],
  },
  {
    key: 'i-uretim', path: PRODUCTION_PATH, title: 'Üretim', section: 'Stok',
    anyOf: PRODUCTION_READERS,
    summary: 'Merkez mutfak: iş emri, üretim planı, sürümlü reçete ve onay, üretim hatları.',
    steps: [
      { target: TITLE, title: 'Üretim', text: 'Merkez mutfağın işleri burada: iş emirleri, üretim planı, reçeteler ve onayları, hatlar ve kategoriler.' },
      { target: FILTERS, optional: true, title: 'İşletme ve şube', text: 'Hangi işletmenin ve şubenin üretimini göreceğinizi seçin.' },
      { target: TABS, title: 'Sekmeler', text: 'İş emirleri, Üretim planı, Reçeteler, Onay bekleyenler, Hatlar ve Kategoriler. Onay bekleyen reçete sürümü varsa sayısı sekmede yazar.' },
    ],
  },
  {
    key: 'i-denetim-plani', path: INSPECTION_PATHS.plan, title: 'Denetim planı', section: 'Yönetim',
    permission: 'INSPECTION_MANAGE',
    summary: 'Şubelerde düzenli denetim günleri; plan günü denetim kendiliğinden açılır.',
    steps: [
      { target: TITLE, title: 'Denetim planı', text: 'Plan günü gelince şubede denetim kendiliğinden açılır; saatinde tamamlanmazsa gecikti sayılır ve yöneticiye bildirilir.' },
      { target: PRIMARY, optional: true, title: 'Yeni plan', text: 'Şube ve formu seçin; haftalık ya da aylık günleri, tamamlanma saatini ve isterseniz denetçiyi belirleyin. Denetçi atanmazsa şubede denetim izni olan herkes yapabilir.' },
      { target: anchor('i-denetim-plan-durum'), title: 'Etkin ve durdurulan', text: 'Durdurulan planlar ayrı sekmededir; oradan yeniden başlatılabilir. Sağdaki seçimle şubeye göre süzün.' },
      { target: TABLE, optional: true, title: 'Planlar', text: 'Her satırda sıklık, sıradaki gün, açılan, tamamlanan ve kaçan denetim sayısı ile son puan yazar. Düzenle ve Durdur satırdadır.' },
    ],
  },
  {
    key: 'i-denetim-formlari', path: INSPECTION_PATHS.forms, title: 'Denetim formları', section: 'Yönetim',
    permission: 'INSPECTION_MANAGE',
    summary: 'Soru bankasından seçilen soruların sıralı listesi olan formlar.',
    steps: [
      { target: TITLE, title: 'Denetim formları', text: 'Form, soru bankasından seçilen soruların sıralı listesidir. Denetim açılırken sorular o anki halleriyle kopyalanır.' },
      { target: PRIMARY, optional: true, title: 'Yeni form', text: 'Formu adlandırın ve soru bankasından soruları seçin.' },
      { target: anchor('i-denetim-form-durum'), title: 'Etkin ve arşiv', text: 'Arşivdeki formlar ayrı sekmededir. Yanındaki kutuyla formu adıyla arayın.' },
      { target: TABLE, optional: true, title: 'Formlar', text: 'Soru sayısı, ağırlık, geçme eşiği, yapılan denetim ve ortalama puan satırda yazar. Düzenle, Kopyala ve Arşivle satırın sonundadır.' },
    ],
  },
  {
    key: 'i-soru-bankasi', path: INSPECTION_PATHS.questions, title: 'Soru bankası', section: 'Yönetim',
    permission: 'INSPECTION_MANAGE',
    summary: 'Denetim formlarında kullanılan sorular, bölümleri ve ağırlıkları.',
    steps: [
      { target: TITLE, title: 'Soru bankası', text: 'Formlarda kullanılan bütün sorular burada. Ağırlık puandaki payıdır; kritik soru tek başına denetimi kaldırır.' },
      { target: PRIMARY, optional: true, title: 'Yeni soru', text: 'Soruları tek tek ekleyin ya da yanındaki Toplu ekle ile bir listeyi tek seferde aktarın.' },
      { target: anchor('i-soru-bolumler'), optional: true, title: 'Bölümler', text: 'Soruları bölümlere ayırın; bir bölüme basınca liste yalnız o bölümün sorularını gösterir.' },
      { target: anchor('i-soru-durum'), optional: true, title: 'Süzün', text: 'Etkin ve arşiv sekmeleri arasında geçin; soruyu arayın, yanıt tipine ya da kritik, fotoğraf isteyen, hiçbir formda olmayan gibi özelliklere göre süzün.' },
    ],
  },
  {
    key: 'i-denetim-raporu', path: INSPECTION_PATHS.report, title: 'Denetim raporu', section: 'Raporlar',
    anyOf: INSPECTION_REPORT,
    summary: 'Şubelerin denetim puanları, geçme oranları ve kritik uygunsuzlukları.',
    steps: [
      { target: TITLE, title: 'Denetim raporu', text: 'Seçtiğiniz dönem, önceki eşit uzunluktaki dönemle karşılaştırılır.' },
      { target: FILTERS, title: 'Süzgeçler', text: 'İşletme, şube, form ve tarih aralığını seçin. Son 90 gün ile varsayılan aralığa dönün.' },
      { target: anchor('i-denetim-rapor-ozet'), optional: true, title: 'Özet', text: 'Ortalama puan, geçme oranı, tamamlanan denetim, kritik uygunsuzluk, plana uyum ve düzeltici görevler. Altında şube karşılaştırması, gidişat, bölüm ve soru tabloları vardır; tabloları dosya olarak indirebilirsiniz.' },
      { target: INSPECTION_TABS, optional: true, title: 'Diğer denetim sayfaları', text: 'Denetimler, plan, formlar ve soru bankası bu sekmelerden açılır.' },
    ],
  },
  {
    key: 'i-destek-talepleri', path: '/panel/destek', title: 'Destek talepleri', section: 'Başlangıç',
    permission: 'SUPPORT_CREATE',
    summary: 'Destek ekibine yazın; yanıt bildirim ve e-postayla gelir.',
    steps: [
      { target: TITLE, title: 'Destek talepleri', text: 'Destek ekibine yazdığınız talepler burada. Yanıt geldiğinde bildirim ve e-postayla haber verilir.' },
      { target: PRIMARY, title: 'Yeni destek talebi', text: 'Talep türünü, konuyu ve açıklamayı yazın; isterseniz ekran görüntüsü ya da PDF ekleyin. Açık olan sayfa ve tarayıcı bilgisi talebe kendiliğinden eklenir.' },
      { target: TABS, title: 'Süren ve kapanan', text: 'Süren, Kapanan ve Hepsi sekmeleri; her birinde talep sayısı yazar.' },
      { target: 'main [aria-label="Destek talepleri"]', optional: true, title: 'Yazışma', text: 'Talebe basınca yazışma açılır; oradan yanıt yazabilirsiniz.' },
    ],
  },
];
