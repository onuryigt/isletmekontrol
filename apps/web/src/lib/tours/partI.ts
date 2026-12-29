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
import { tx } from '../../i18n';

/** Stok ve denetim sayfalarındaki ortak süzgeç satırı. */
const FILTERS = 'main [role="group"][aria-label="Süzgeçler"]'; // i18n-ignore: CSS seçicisi (görünmez)
/** Denetim sayfalarının üstündeki bölüm sekmeleri. */
const INSPECTION_TABS = 'main [role="tablist"][aria-label="Denetim bölümleri"]'; // i18n-ignore: CSS seçicisi (görünmez)

export const PART_I_TOURS: TourDef[] = [
  {
    key: 'i-urun-talepleri', path: REQUEST_PATH, title: tx('Ürün talepleri'), section: tx('Stok'),
    anyOf: REQUEST_READERS, models: WITH_BRANCHES,
    summary: tx('Başka depodan ürün isteyin; gelen talepleri onaylayın, birleştirin ve sevk edin.'),
    steps: [
      { target: TITLE, title: tx('Ürün talepleri'), text: tx('Şubeler birbirinden ya da merkez depodan ürün ister. Tedarik eden taraf talebi onaylar ve transfer olarak sevk eder.') },
      { target: PRIMARY, optional: true, title: tx('Yeni talep|stok'), text: tx('Hangi depodan hangi üründen ne kadar istediğinizi seçip talebi gönderin.') },
      { target: TABS, title: tx('Talepler ve bekleyenler'), text: tx('Talepler sekmesi tek tek kayıtları gösterir. Bekleyen talepler size gelen talepleri ürün bazında toplar; eksik kalan ürünü buradan görürsünüz.') },
      { target: FILTERS, optional: true, title: tx('Süzün'), text: tx('Şubeyi, yönü (benim taleplerim ya da bana gelenler) ve durumu seçerek listeyi daraltın.') },
      { target: 'main [role="toolbar"][aria-label="Seçili talepler"]', optional: true, title: tx('Toplu sevk ve birleştirme'), text: tx('Talepleri soldaki kutularla seçin; onaylıları tek seferde sevk edin ya da aynı depodan aynı tedarik deposuna açılmış, onay bekleyen talepleri birleştirin. Talebe basınca ayrıntısı açılır.') },
    ],
  },
  {
    key: 'i-satin-alma', path: PURCHASING_PATH, title: tx('Satın alma'), section: tx('Stok'),
    anyOf: ['STOCK_VIEW', 'STOCK_ENTRY', 'STOCK_MANAGE'],
    summary: tx('Talep, sipariş, teslim alma, fatura eşleme, sipariş önerisi ve tedarikçi karnesi.'),
    steps: [
      { target: TITLE, title: tx('Satın alma'), text: tx('Tedarikçiden alımın bütün adımları tek sayfada: talep, sipariş, teslim alma ve fatura eşleme.') },
      { target: TABS, title: tx('Bölümler'), text: tx('Özet, Talepler, Siparişler, Sipariş önerisi, Tedarikçiler ve Ayarlar sekmeleri. Fiyat görme yetkiniz yoksa Özet, öneri ve tedarikçi karnesi görünmez; Ayarlar yönetim yetkisi ister.') },
      { target: 'main [role="tabpanel"]', optional: true, title: tx('Siparişi izleyin'), text: tx('Siparişe basınca ayrıntısı açılır; teslim alma ve fatura eşleme orada yapılır. Birden çok işletme ya da şube varsa üstteki seçimlerle kapsamı daraltın.') },
    ],
  },
  {
    key: 'i-uretim', path: PRODUCTION_PATH, title: tx('Üretim'), section: tx('Stok'),
    anyOf: PRODUCTION_READERS,
    summary: tx('Merkez mutfak: iş emri, üretim planı, sürümlü reçete ve onay, üretim hatları.'),
    steps: [
      { target: TITLE, title: tx('Üretim'), text: tx('Merkez mutfağın işleri burada: iş emirleri, üretim planı, reçeteler ve onayları, hatlar ve kategoriler.') },
      { target: FILTERS, optional: true, title: tx('İşletme ve şube'), text: tx('Hangi işletmenin ve şubenin üretimini göreceğinizi seçin.') },
      { target: TABS, title: tx('Sekmeler'), text: tx('İş emirleri, Üretim planı, Parçalama, Reçeteler, Onay bekleyenler, Hatlar ve Kategoriler. Onay bekleyen reçete sürümü varsa sayısı sekmede yazar.') },
    ],
  },
  {
    key: 'i-denetim-plani', path: INSPECTION_PATHS.plan, title: tx('Denetim planı'), section: tx('Yönetim'),
    permission: 'INSPECTION_MANAGE',
    summary: tx('Şubelerde düzenli denetim günleri; plan günü denetim kendiliğinden açılır.'),
    steps: [
      { target: TITLE, title: tx('Denetim planı'), text: tx('Plan günü gelince şubede denetim kendiliğinden açılır; saatinde tamamlanmazsa gecikti sayılır ve yöneticiye bildirilir.') },
      { target: PRIMARY, optional: true, title: tx('Yeni plan'), text: tx('Şube ve formu seçin; haftalık ya da aylık günleri, tamamlanma saatini ve isterseniz denetçiyi belirleyin. Denetçi atanmazsa şubede denetim izni olan herkes yapabilir.') },
      { target: anchor('i-denetim-plan-durum'), title: tx('Etkin ve durdurulan'), text: tx('Durdurulan planlar ayrı sekmededir; oradan yeniden başlatılabilir. Sağdaki seçimle şubeye göre süzün.') },
      { target: TABLE, optional: true, title: tx('Planlar'), text: tx('Her satırda sıklık, sıradaki gün, açılan, tamamlanan ve kaçan denetim sayısı ile son puan yazar. Düzenle ve Durdur satırdadır.') },
    ],
  },
  {
    key: 'i-denetim-formlari', path: INSPECTION_PATHS.forms, title: tx('Denetim formları'), section: tx('Yönetim'),
    permission: 'INSPECTION_MANAGE',
    summary: tx('Soru bankasından seçilen soruların sıralı listesi olan formlar.'),
    steps: [
      { target: TITLE, title: tx('Denetim formları'), text: tx('Form, soru bankasından seçilen soruların sıralı listesidir. Denetim açılırken sorular o anki halleriyle kopyalanır.') },
      { target: PRIMARY, optional: true, title: tx('Yeni form'), text: tx('Formu adlandırın ve soru bankasından soruları seçin.') },
      { target: anchor('i-denetim-form-durum'), title: tx('Etkin ve arşiv'), text: tx('Arşivdeki formlar ayrı sekmededir. Yanındaki kutuyla formu adıyla arayın.') },
      { target: TABLE, optional: true, title: tx('Formlar'), text: tx('Soru sayısı, ağırlık, geçme eşiği, yapılan denetim ve ortalama puan satırda yazar. Düzenle, Kopyala ve Arşivle satırın sonundadır.') },
    ],
  },
  {
    key: 'i-soru-bankasi', path: INSPECTION_PATHS.questions, title: tx('Soru bankası'), section: tx('Yönetim'),
    permission: 'INSPECTION_MANAGE',
    summary: tx('Denetim formlarında kullanılan sorular, bölümleri ve ağırlıkları.'),
    steps: [
      { target: TITLE, title: tx('Soru bankası'), text: tx('Formlarda kullanılan bütün sorular burada. Ağırlık puandaki payıdır; kritik soru tek başına denetimi kaldırır.') },
      { target: PRIMARY, optional: true, title: tx('Yeni soru'), text: tx('Soruları tek tek ekleyin ya da yanındaki Toplu ekle ile bir listeyi tek seferde aktarın.') },
      { target: anchor('i-soru-bolumler'), optional: true, title: tx('Bölümler'), text: tx('Soruları bölümlere ayırın; bir bölüme basınca liste yalnız o bölümün sorularını gösterir.') },
      { target: anchor('i-soru-durum'), optional: true, title: tx('Süzün'), text: tx('Etkin ve arşiv sekmeleri arasında geçin; soruyu arayın, yanıt tipine ya da kritik, fotoğraf isteyen, hiçbir formda olmayan gibi özelliklere göre süzün.') },
    ],
  },
  {
    key: 'i-denetim-raporu', path: INSPECTION_PATHS.report, title: tx('Denetim raporu'), section: tx('Raporlar'),
    anyOf: INSPECTION_REPORT,
    summary: tx('Şubelerin denetim puanları, geçme oranları ve kritik uygunsuzlukları.'),
    steps: [
      { target: TITLE, title: tx('Denetim raporu'), text: tx('Seçtiğiniz dönem, önceki eşit uzunluktaki dönemle karşılaştırılır.') },
      { target: FILTERS, title: tx('Süzgeçler'), text: tx('İşletme, şube, form ve tarih aralığını seçin. Son 90 gün ile varsayılan aralığa dönün.') },
      { target: anchor('i-denetim-rapor-ozet'), optional: true, title: tx('Özet'), text: tx('Ortalama puan, geçme oranı, tamamlanan denetim, kritik uygunsuzluk, plana uyum ve düzeltici görevler. Altında şube karşılaştırması, gidişat, bölüm ve soru tabloları vardır; tabloları dosya olarak indirebilirsiniz.') },
      { target: INSPECTION_TABS, optional: true, title: tx('Diğer denetim sayfaları'), text: tx('Denetimler, plan, formlar ve soru bankası bu sekmelerden açılır.') },
    ],
  },
  {
    key: 'i-destek-talepleri', path: '/panel/destek', title: tx('Destek talepleri'), section: tx('Başlangıç'),
    permission: 'SUPPORT_CREATE',
    summary: tx('Destek ekibine yazın; yanıt bildirim ve e-postayla gelir.'),
    steps: [
      { target: TITLE, title: tx('Destek talepleri'), text: tx('Destek ekibine yazdığınız talepler burada. Yanıt geldiğinde bildirim ve e-postayla haber verilir.') },
      { target: PRIMARY, title: tx('Yeni destek talebi'), text: tx('Talep türünü, konuyu ve açıklamayı yazın; isterseniz ekran görüntüsü ya da PDF ekleyin. Açık olan sayfa ve tarayıcı bilgisi talebe kendiliğinden eklenir.') },
      { target: TABS, title: tx('Süren ve kapanan'), text: tx('Süren, Kapanan ve Hepsi sekmeleri; her birinde talep sayısı yazar.') },
      { target: 'main [aria-label="Destek talepleri"]', optional: true, title: tx('Yazışma'), text: tx('Talebe basınca yazışma açılır; oradan yanıt yazabilirsiniz.') },
    ],
  },
];
