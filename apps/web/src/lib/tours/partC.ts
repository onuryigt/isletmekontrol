/**
 * Rehber turları, C bölümü: Sadakat, Abonelik, Raporlar, QR ve müşteri,
 * Entegrasyonlar, Personel ve Yönetim. Yollar ve izinler menüdekiyle aynıdır
 * (PanelLayout NAV_GROUPS ve pos/posNav). Çapalar sayfalarda `data-tour="c-..."`.
 */
import { AI_PATH } from '../ai';
import { WITH_BRANCHES } from '../businessModel';
import { LOYALTY_PATHS } from '../loyalty';
import { MODULES_PATH } from '../modules';
import { MOBILE_APP_PERMS } from '../permissions';
import { POS_PATHS } from '../posPanel';
import { anchor, PRIMARY, TABLE, TABS, TITLE, type TourDef } from './types';
import { tx } from '../../i18n';

const SADAKAT: TourDef[] = [
  {
    key: 'k-mobil-uygulama',
    title: tx('Müşteri uygulaması'),
    path: '/panel/sadakat/mobil-uygulama',
    section: tx('Sadakat'),
    summary: tx('Uygulama bağlantısı, hikâye, slider, duyuru, bildirim kampanyası, otomatik bildirim, hediye kataloğu, değerlendirme, şubeler ve raporlar.'),
    anyOf: MOBILE_APP_PERMS,
    steps: [
      { target: TITLE, title: tx('Müşteri uygulaması'), text: tx('Müşteriler kartlarını, puanlarını, kampanyaları ve sipariş geçmişlerini telefondaki uygulamada görür; birbirine puan hediye eder.') },
      { target: anchor('k-mobil-baglanti'), optional: true, title: tx('Bağlantıyı paylaşın'), text: tx('Bu bağlantıyı karekod, fiş ya da mesajla paylaşın. Müşteri açıp “Ana ekrana ekle” ile kurar; mağaza hesabı gerekmez.') },
      { target: anchor('k-mobil-ozet'), optional: true, title: tx('Kullanım'), text: tx('Üye sayısı, uygulamayı kullananlar ve bildirime izin verenler.') },
      { target: anchor('k-mobil-sekmeler'), optional: true, title: tx('Bölümler'), text: tx('İçerik sekmesinde tanıtım, hikâye, slider, açılış duyurusu ve yazılar; Bildirimler sekmesinde kampanya ve gönderim kaydı; Hediyeler ve Ödemeler sekmelerinde kayıtlar.') },
      { target: anchor('k-mobil-icerik'), optional: true, title: tx('İçerik'), text: tx('Her içeriğe yayın başlangıcı ve bitişi verin. Hikâye ve duyurunun kaç kez açıldığı sayılır; aynı anda tek açılış duyurusu yayında olur.') },
      { target: anchor('k-mobil-otomatik'), optional: true, title: tx('Otomatik bildirim'), text: tx('Otomatik sekmesinde doğum günü (karta hediye puanla), uzun süredir gelmeyen ve puanı silinecek üyeye kendiliğinden gidecek bildirimleri açın. Üyeye haftada en çok iki otomatik bildirim gider.') },
      { target: anchor('k-mobil-teslim'), optional: true, title: tx('Hediye kataloğu'), text: tx('Hediye kataloğu sekmesinde puanla alınan hediyeleri tanımlayın; müşterinin gösterdiği 6 haneli kodu yazıp teslim edin. Süresi dolan kodun puanı kendiliğinden iade edilir.') },
      { target: anchor('k-mobil-degerlendirme'), optional: true, title: tx('Değerlendirmeler'), text: tx('Ziyaret ve uygulama siparişi yıldızları burada; tarih, şube ve yıldıza göre süzün, siparişin fişini açın. Yanıtınız üyenin telefonuna bildirim olarak gider.') },
      { target: anchor('k-mobil-subeler'), optional: true, title: tx('Şubeler'), text: tx('Çalışma saatini ve telefonu girin; uygulama şubenin açık olup olmadığını, kapanışa kalan süreyi ve yol tarifini gösterir.') },
      { target: anchor('k-mobil-rapor'), optional: true, title: tx('Raporlar'), text: tx('Tarih aralığını seçin; etkin üye, bildirim, uygulama siparişlerinin satışı ve uygulamadan alınan ödemeler gün, hafta ya da ay olarak gelir. Excel ya da CSV indirebilirsiniz.') },
    ],
  },
  {
    key: 'c-sadakat-uyeler',
    title: tx('Sadakat üyeleri'),
    path: LOYALTY_PATHS.members,
    section: tx('Sadakat'),
    summary: tx('Üye kaydedin, bulun ve bakiyesini düzeltin.'),
    permission: 'LOYALTY_MANAGE',
    steps: [
      { target: TITLE, title: tx('Üye listesi'), text: tx('Üye kartları, bakiyeler ve son ziyaretler burada. Telefon kişisel veridir; yalnız açık rızayla kaydedilir.') },
      { target: PRIMARY, optional: true, title: tx('Üye kaydedin'), text: tx('Üye kaydet ile ad, telefon ve not girin. Satışta müşteri telefonu ya da kart kodu gelirse puan kendiliğinden işlenir.') },
      { target: anchor('c-sadakat-uye-suzgec'), title: tx('Üyeyi bulun'), text: tx('Ad, telefon ya da kart koduyla arayın. Son ziyarete, ada, bakiyeye ya da ziyaret sayısına göre sıralayın; Arşivdekiler anahtarı arşivlenen üyeleri gösterir.') },
      { target: TABLE, optional: true, title: tx('Üye ayrıntısı'), text: tx('Bir üyeyi açınca hareketlerini görürsünüz. Yetkiniz varsa bakiyeyi düzeltir, bilgileri düzenler, üyeyi arşivler ya da silersiniz.') },
    ],
  },
  {
    key: 'c-sadakat-kurallar',
    title: tx('Sadakat programının kuralları'),
    path: LOYALTY_PATHS.program,
    section: tx('Sadakat'),
    summary: tx('Program türünü, harcama sınırını, süre dolumunu ve kartı ayarlayın.'),
    permission: 'LOYALTY_MANAGE',
    steps: [
      { target: anchor('c-sadakat-tur'), title: tx('Program türünü seçin'), text: tx('Damga kartı, para puan ya da yüzde indirim. İşletme başına bir program olur; tür değişince mevcut bakiyeler yeni türe çevrilmez.') },
      { target: anchor('c-sadakat-en-az'), title: tx('Sınırları belirleyin'), text: tx('En az harcamanın altındaki alışveriş sayılmaz. Süre dolumu girerseniz bakiye son hareketten o kadar gün sonra düşer.') },
      { target: anchor('c-sadakat-urunler'), optional: true, title: tx('Ürünleri seçin'), text: tx('Bütün ürünler damga ya da puan kazandırır. İsterseniz kazandıran ve ödül olabilen ürünleri ya da kategorileri sınırlayın.') },
      { target: anchor('c-sadakat-kart'), title: tx('Üye kartı'), text: tx('Kart kodu karekod ya da barkod olur. Ödül kullanımında doğrulama için de bu kod kullanılır.') },
      { target: anchor('c-sadakat-etkin'), title: tx('Etkinleştirip kaydedin'), text: tx('Program etkinken puan verilir ve ödül kullanılır. Programı kaydet ile değişiklikleri saklayın.') },
      { target: anchor('c-sadakat-kademe'), optional: true, title: tx('Kademeler'), text: tx('Çok harcayan üyeye daha yüksek oran verin. Adı, harcama sınırını ve oranı siz yazarsınız.') },
      { target: anchor('c-sadakat-sube'), optional: true, title: tx('Şubeye özel program'), text: tx('Bir şubeyi ortak programdan ayırın ya da geri döndürün. Taşınacak kart ve bakiye onaydan önce gösterilir.') },
    ],
  },
  {
    key: 'c-sadakat-hareketler',
    title: tx('Sadakat hareketleri'),
    path: LOYALTY_PATHS.transactions,
    section: tx('Sadakat'),
    summary: tx('Kazanım, kullanım, düzeltme ve süre dolumu kayıtlarını süzün.'),
    permission: 'LOYALTY_MANAGE',
    steps: [
      { target: TITLE, title: tx('Hareket kayıtları'), text: tx('Kazanım, kullanım, düzeltme ve süre dolumu tek listede. Satış iptal edilince kazanım geri alınır.') },
      { target: anchor('c-sadakat-hareket-suzgec'), title: tx('Süzün'), text: tx('İşlem türünü ve tarih aralığını seçin. Birden çok şube varsa Bütün şubeler ile hepsini birlikte görün.') },
      { target: TABLE, optional: true, title: tx('Listeyi okuyun'), text: tx('Her satırda işlemin türü ve tutarı görünür. Geri alınan kazanımlar ayrı etiketle işaretlenir.') },
    ],
  },
  {
    key: 'c-sadakat-rapor',
    title: tx('Sadakat raporu'),
    path: LOYALTY_PATHS.report,
    section: tx('Sadakat'),
    summary: tx('Etkin üye, geri gelme oranı ve kullanılan puanı izleyin.'),
    permission: 'LOYALTY_MANAGE',
    steps: [
      { target: anchor('c-sadakat-rapor-suzgec'), title: tx('Aralığı seçin'), text: tx('Varsayılan aralık son 30 gündür. Başlangıç ve bitişi değiştirerek dönemi daraltın.') },
      { target: anchor('c-sadakat-rapor-bolum'), optional: true, title: tx('Özet ya da üye raporu'), text: tx('Üye raporu bölümünde çok harcayan, çok gelen ve bir kez gelen üyeleri sıralayın, dosyaya aktarın.') },
      { target: anchor('c-sadakat-rapor-ozet'), optional: true, title: tx('Özet kutular'), text: tx('Etkin ve yeni üye, geri gelme oranı, ziyaret, kazanılan ve kullanılan puan, bekleyen bakiye ve verilen indirim.') },
      { target: anchor('c-sadakat-rapor-sik'), optional: true, title: tx('En sık gelenler'), text: tx('Günlük ziyaret dağılımının yanında en sık gelen üyeleri görürsünüz.') },
    ],
  },
  {
    // Eskiden Kasada sadakat sayfasına gömülü düz metinli turdu; "Nasıl kullanılır?" düğmesi bunu başlatır.
    key: 'c-sadakat-program',
    title: tx('Kasada sadakat'),
    path: '/panel/sadakat/kasa',
    section: tx('Sadakat'),
    summary: tx('Ürün puanını, kartı ve ödülleri kurun; kasada kullanın.'),
    permission: 'LOYALTY_MANAGE',
    needsModule: 'POS',
    steps: [
      { target: anchor('c-sadakat-kasa-mod'), optional: true, title: tx('Program türünü seçin'), text: tx('Para puan, ürün puanı, damga ya da yüzde indirim. Ürün puanında kazanılan ve harcanan puanı ürün ürün belirlersiniz.') },
      { target: anchor('c-sadakat-kasa-adimlar'), optional: true, title: tx('Kartı ve ürünleri tanımlayın'), text: tx('Kart görünümünde başlığı, temayı ve damga simgesini seçin. Kazanım listesine ürün ekleyip adet başına puan girin; ödül listesine ürün ekleyip gereken puanı yazın.') },
      { target: anchor('c-sadakat-kasa-yontem'), optional: true, title: tx('Ödeme yöntemlerini işaretleyin'), text: tx('Sadakatin geçerli olacağı ödeme yöntemlerini işaretleyin.') },
      { target: anchor('c-sadakat-kasa-etkin'), optional: true, title: tx('Programı etkinleştirin'), text: tx('Program etkin anahtarını açıp kaydedin. Kasada Sadakat kullan ile kart kodunu okutun, harcanabilir puanı kontrol edin; ürün puanında bir adet ödül seçin.') },
      { target: anchor('c-sadakat-kasa-bolumler'), title: tx('İşlemleri izleyin'), text: tx('Sadakat adisyonları ve Hareketler sekmelerinden iadeler dahil bütün işlemleri izleyin.') },
    ],
  },
];

const ABONELIK: TourDef[] = [
  {
    key: 'c-abonelik',
    title: tx('Abonelik'),
    path: '/panel/abonelik',
    section: tx('Abonelik'),
    summary: tx('Planı, şube sayısını, fatura bilgilerini ve ödemeleri yönetin.'),
    ownerOnly: true,
    steps: [
      { target: anchor('c-abonelik-durum'), title: tx('Abonelik durumu'), text: tx('Planınız ve aboneliğin durumu burada. Bu sayfayı yalnız hesap sahibi görür.') },
      { target: anchor('c-abonelik-plan'), title: tx('Başlatın ya da yönetin'), text: tx('Abone değilseniz aboneliği buradan başlatırsınız. Abonelikte şube sayısını değiştirir, modülleri günceller ya da aboneliği iptal edersiniz.') },
      { target: anchor('c-abonelik-fatura'), title: tx('Fatura bilgileri'), text: tx('Faturanın bireysel mi kurumsal mı kesileceğini seçip ad ya da unvan ve vergi bilgilerini girin.') },
      { target: anchor('c-abonelik-odemeler'), title: tx('Ödemeler'), text: tx('Geçmiş ödemeler sonuçlarıyla listelenir. Ödeme alınamazsa ayrıntısı bu listede görünür.') },
    ],
  },
  {
    key: 'c-market',
    title: tx('Market'),
    path: '/panel/market',
    section: tx('Abonelik'),
    summary: tx('Modül ve entegrasyonları şube şube kurun ve güncelleyin.'),
    permission: 'ACCOUNT_MANAGE',
    steps: [
      { target: TITLE, title: tx('Market'), text: tx('Hesabınıza modül ekler, şubelerinizin entegrasyonlarını yönetirsiniz.') },
      { target: anchor('c-market-sube'), title: tx('Şube seçin'), text: tx('Kurulumlar şube şube tutulur. Şubeyi seçince kurulum ve güncelleme sayısı görünür.') },
      { target: anchor('c-market-bolumler'), title: tx('Bölümler'), text: tx('Tümü, Modüller ve Entegrasyonlar kataloğu gösterir. Kurulanlar ve Güncellemeler sekmeleri şube seçilince açılır.') },
      { target: anchor('c-market-ara'), title: tx('Arayın'), text: tx('Modül ya da entegrasyonu adıyla arayın, kategoriyle daraltın.') },
      { target: anchor('c-market-moduller'), title: tx('Modülleri yönetin'), text: tx('Hesap genelinde modül açıp kapatmak için Modüller sayfasına geçin.') },
    ],
  },
  {
    key: 'c-moduller',
    title: tx('Modüller'),
    path: MODULES_PATH,
    section: tx('Abonelik'),
    summary: tx('Modülleri açıp kapatın, şubelerde sınırlayın.'),
    permission: 'ACCOUNT_MANAGE',
    steps: [
      { target: TITLE, title: tx('Modüller'), text: tx('Hesabınızda kullanacağınız modülleri buradan açıp kapatırsınız.') },
      { target: anchor('c-moduller-kapsam'), optional: true, title: tx('Hesap ya da şube'), text: tx('Şubeli hesaplarda Şube ayarları sekmesiyle bir modülü seçtiğiniz şubelerde sınırlarsınız.') },
      { target: anchor('c-moduller-ara'), optional: true, title: tx('Modül arayın'), text: tx('Modülü adıyla ya da açıklamasıyla arayın.') },
      { target: anchor('c-moduller-kategori'), optional: true, title: tx('Kategoriler'), text: tx('Kategori düğmeleriyle listeyi daraltın.') },
      { title: tx('Açın ya da ekleyin'), text: tx('Abonelikteki modülü anahtarla açıp kapatın; kapatınca ayarlar silinmez. Abonelikte olmayan modülü hesap sahibi Aboneliğe ekle ile ekler.') },
    ],
  },
];

const RAPORLAR: TourDef[] = [
  {
    key: 'c-rapor-merkezi',
    title: tx('Rapor merkezi'),
    path: '/panel/raporlar',
    section: tx('Raporlar'),
    summary: tx('Mesai, devam, izin ve görev özetlerini alın.'),
    permission: 'REPORT_VIEW',
    steps: [
      { target: anchor('c-rapor-merkezi-suzgec'), title: tx('Dönem ve kapsam'), text: tx('Hazır aralıklardan birini seçin ya da tarih girin. İşletme, şube, gecikme toleransı ve gruplamayı ayarlayın.') },
      { target: anchor('c-rapor-merkezi-tur'), title: tx('Rapor türü'), text: tx('Mesai, geç kalma ve devamsızlık, izin ve görev raporları arasında geçin.') },
      { target: anchor('c-rapor-merkezi-indir'), title: tx('Dışa aktarın'), text: tx('CSV indir seçili raporu indirir. İK raporu (PDF) puantaj özeti, devam, işe giriş ve ayrılışı içerir.') },
      { target: anchor('c-rapor-merkezi-diger'), optional: true, title: tx('Diğer raporlar'), text: tx('Sayfanın altındaki kartlarla öteki rapor sayfalarına geçin.') },
    ],
  },
  {
    key: 'c-satis-raporlari',
    title: tx('Satış raporları'),
    path: '/panel/satis-raporlari',
    section: tx('Raporlar'),
    summary: tx('Kasadan gelen ayrıntıyla doğru raporu bulun.'),
    permission: 'SALES_VIEW',
    steps: [
      { target: TITLE, title: tx('Satış raporları'), text: tx('Adisyon kalemleri, ödemeler, gün defteri, masa ve kişi sayısı, silinen ürünler ve karşılaştırmalar tek listede.') },
      { target: anchor('c-satis-rapor-ara'), title: tx('Rapor arayın'), text: tx('Raporu adıyla, açıklamasıyla ya da grubuyla arayın.') },
      { target: anchor('c-satis-rapor-liste'), title: tx('Raporu açın'), text: tx('Raporlar gruplar halinde listelenir. Bir karta basınca rapor açılır. Raporun yanındaki yıldızla kaydettiğiniz görünüm en üstte durur.') },
      { target: anchor('c-satis-rapor-ayarlar'), optional: true, title: tx('Rapor ayarları'), text: tx('Ürün rapor gruplarını kurun; gece yarısından sonraki satışın hangi güne yazılacağını iş günü kuralında görün.') },
    ],
  },
  {
    key: 'c-odeme-raporlari',
    title: tx('Ödeme raporları'),
    path: POS_PATHS.paymentReports,
    section: tx('Raporlar'),
    summary: tx('Satış ekranı ödemelerini ve adisyon denetimini inceleyin.'),
    permission: 'SALES_VIEW',
    needsModule: 'POS',
    steps: [
      { target: anchor('c-odeme-rapor-sekme'), optional: true, title: tx('Rapor seçin'), text: tx('Ödemeler, günlük hesap, satılan ürünler, iadeler, bekleyen kart ödemeleri, personel tüketimi ve cari bakiyeler gibi raporlar sekmelerdedir.') },
      { target: anchor('c-odeme-rapor-suzgec'), optional: true, title: tx('Süzgeçler'), text: tx('Şubeyi ve tarih aralığını seçin. Her rapor kendi süzgeçlerini ekler; sağdaki düğmeyle sonucu dosya olarak indirin.') },
      { target: anchor('c-odeme-rapor-sonuc'), optional: true, title: tx('Sonuç'), text: tx('Toplamlar üstte, satırlar altta. Kayıt yoksa nedenini anlatan bir not görünür.') },
    ],
  },
  {
    key: 'c-calisma-saatleri',
    title: tx('Çalışma saatleri'),
    path: '/panel/calisma-saatleri',
    section: tx('Raporlar'),
    summary: tx('Planlanan vardiya ile gerçekleşen çalışmayı karşılaştırın.'),
    permission: 'REPORT_VIEW',
    steps: [
      { target: anchor('c-calisma-donem'), title: tx('Dönem seçin'), text: tx('Hazır aralıklarla ya da tarih alanlarıyla dönemi belirleyin.') },
      { target: anchor('c-calisma-suzgec'), title: tx('Daraltın'), text: tx('Şube, rol ya da kişi adıyla listeyi daraltın.') },
      { target: TABLE, optional: true, title: tx('Plan ve gerçekleşen'), text: tx('Her kişide tanımlı vardiya ile aktif çalışma karşılaştırılır. Satırdaki okla gün gün dökümü açın.') },
      { target: anchor('c-calisma-indir'), title: tx('Dışa aktarın'), text: tx('Listeyi Excel ya da CSV olarak indirin.') },
    ],
  },
  {
    key: 'c-ik-karnesi',
    title: tx('İK karnesi'),
    path: '/panel/ik-karnesi',
    section: tx('Raporlar'),
    summary: tx('Kişi başına 0 ile 5 arası karne puanını okuyun.'),
    permission: 'REPORT_VIEW',
    steps: [
      { target: anchor('c-ik-karnesi-suzgec'), title: tx('Dönem ve şube'), text: tx('İşletmeyi, şubeyi ve dönemi seçin.') },
      { target: anchor('c-ik-karnesi-eniyi'), optional: true, title: tx('Dönemin en iyisi'), text: tx('Seçili dönemde en yüksek puanı alan çalışan öne çıkar.') },
      { target: TABLE, optional: true, title: tx('Puanlar|skor'), text: tx('Dakiklik, devamsızlık, mola, görev, denetim ve kayıtlar ayrı ayrı puanlanır. Kişinin adına basınca karnesi açılır.') },
      { target: anchor('c-ik-karnesi-agirlik'), optional: true, title: tx('Ağırlıklar'), text: tx('Ölçütlerin ağırlığını, geç kalma toleransını ve çalışanların kendi karnesini görüp görmeyeceğini ayarlayın.') },
    ],
  },
];

const QR: TourDef[] = [
  {
    key: 'c-qr-menu',
    title: tx('QR ve mobil menü'),
    path: '/panel/satis-ekrani/paket/menu',
    section: tx('QR ve müşteri'),
    summary: tx('QR menüyü yayınlayın, ürünleri düzenleyin, masa kodlarını indirin.'),
    permission: 'POS_MANAGE', needsModule: 'QR',
    steps: [
      { target: anchor('c-paket-sube'), title: tx('Şubeyi seçin'), text: tx('QR menü ayarları şube şube tutulur.') },
      { target: anchor('c-qr-secenekler'), optional: true, title: tx('Menü seçenekleri'), text: tx('Yayında, masadan sipariş, garson çağırma, fiyatları göster ve kiosk siparişlerini buradan açıp kapatın.') },
      { target: anchor('c-qr-urunler'), optional: true, title: tx('Ürünler'), text: tx('Ürünler satış kataloğundan okunur. Burada sırayı, görünürlüğü, alerjenleri ve hazırlama süresini düzenleyin.') },
      { target: anchor('c-qr-kaydet'), optional: true, title: tx('Kaydedin'), text: tx('Taslağı kaydedin, ön izleyin. Misafir değişikliği siz Yayımla deyince görür.') },
      { target: anchor('c-qr-kiosk'), optional: true, title: tx('Kiosk ayarları'), text: tx('Kiosku tek düğmeyle hizmet dışına alın; sorulacak numarayı, ana sayfayı ve kategori sırasını belirleyin.') },
      { target: anchor('c-qr-masa-kodlari'), optional: true, title: tx('Masa kodları'), text: tx('Kalıcı masa kodlarını tek tek ya da toplu PDF olarak indirip masalara koyun.') },
    ],
  },
  {
    key: 'c-rezervasyonlar',
    title: tx('Rezervasyonlar'),
    path: '/panel/satis-ekrani/rezervasyonlar',
    section: tx('QR ve müşteri'),
    summary: tx('Rezervasyon alın, bekleyeni sıraya yazın, masa önerisini kullanın.'),
    permission: 'POS_RESERVATION',
    steps: [
      { target: anchor('c-rez-gun'), optional: true, title: tx('Günü seçin'), text: tx('Bugünün listesi açılır; oklarla ya da takvimle başka güne geçin.') },
      { target: anchor('c-rez-al'), optional: true, title: tx('Rezervasyon alın'), text: tx('Telefonu yazınca tanınan misafirin adı ve notu gelir. Kişi sayısı ve saate uyan boş masa kendiliğinden seçilir.') },
      { target: anchor('c-rez-liste'), optional: true, title: tx('Listeyi izleyin'), text: tx('Geciken, masası dolu ya da masası kaldırılan rezervasyon işaretlenir. Misafiri masaya satış ekranındaki terminal oturtur.') },
    ],
  },
  {
    key: 'c-sikayetler',
    title: tx('Şikâyetler'),
    path: '/panel/satis-ekrani/sikayetler',
    section: tx('QR ve müşteri'),
    summary: tx('Şikâyeti sınıflandırın, açıklayın, müşteriye dönüp kapatın.'),
    permission: 'POS_MANAGE',
    steps: [
      { target: anchor('c-sikayet-ara'), optional: true, title: tx('Arayın'), text: tx('Şikâyet numarası ya da özetle arayın.') },
      { target: anchor('c-sikayet-kaydet'), optional: true, title: tx('Şikâyet kaydedin'), text: tx('Telefonla ya da yüz yüze gelen şikâyeti elle kaydedin. QR menüdeki yorumlu olumsuz görüşler buraya kendiliğinden düşer.') },
      { target: anchor('c-sikayet-durum'), optional: true, title: tx('Durumlar'), text: tx('Açıklama bekleyen, müşteriye dönüş, kapatma onayında, kritik, süresi geçen ve kapanan şikâyetler ayrı sekmelerde.') },
      { target: anchor('c-sikayet-liste'), optional: true, title: tx('Ayrıntıda çalışın'), text: tx('Bir şikâyeti açın, sınıflandırıp şube açıklamasını yazın, sonra müşteriye dönüp kapatın.') },
    ],
  },
  {
    key: 'c-paket-siparisler',
    title: tx('Paket siparişler'),
    path: '/panel/satis-ekrani/paket/siparisler',
    section: tx('QR ve müşteri'),
    summary: tx('Açık siparişleri izleyin, kanal raporunu indirin.'),
    permission: 'POS_MANAGE',
    steps: [
      { target: anchor('c-paket-bolumler'), title: tx('Bölümler'), text: tx('Paket siparişler, sipariş karşılaştırma, adres defteri, teslimat ayarları, kanal fiyatları, QR menü ve QR raporları arasında geçin.') },
      { target: anchor('c-paket-siparis-liste'), optional: true, title: tx('Siparişler'), text: tx('Bugünkü ve açık siparişler durum düğmeleriyle süzülür. Ayrıntı için bir sipariş seçin.') },
      { target: anchor('c-paket-kanal-rapor'), optional: true, title: tx('Kanal raporu'), text: tx('Tarih aralığı seçip kanal raporunu CSV olarak indirin. Altta teslim edilen siparişler ve kanal performansı görünür.') },
    ],
  },
];

const ENTEGRASYON: TourDef[] = [
  {
    key: 'c-yapay-zeka',
    title: tx('Yapay zekâ'),
    path: AI_PATH,
    section: tx('Entegrasyonlar'),
    summary: tx('Verilerinizi yetkiniz kapsamında asistana sorun.'),
    permission: 'AI_USE',
    steps: [
      { target: TITLE, title: tx('Yapay zekâ'), text: tx('Satış, stok ve ekip raporlarınızı yetkiniz kapsamında sorgularsınız.') },
      { target: anchor('c-yz-bolumler'), title: tx('Bölümler'), text: tx('Ayarlar ve Kredi sekmelerini yapay zekâyı yöneten kişiler görür. Dış asistan bağlantısı ile başka bir asistanı hesabınıza bağlarsınız.') },
      { target: anchor('c-yz-asistan'), optional: true, title: tx('Asistana sorun'), text: tx('Sorunuzu yazın ya da hazır sorulardan birini seçin. Hazır sorular kredi harcamaz.') },
    ],
  },
  {
    key: 'c-api',
    title: tx('API ve dış bağlantılar'),
    path: '/panel/ayarlar/api',
    section: tx('Entegrasyonlar'),
    summary: tx('Kendi yazılımınız için anahtar oluşturun ve kullanımı izleyin.'),
    permission: 'API_MANAGE',
    steps: [
      { target: anchor('c-api-bolumler'), title: tx('Bölümler'), text: tx('Anahtarlar, olay bildirimleri, kullanım, yazma kayıtları ve yenilikler sekmeleri. Her isteğin sonucu ve dış bağlantıların yazdığı her kayıt burada.') },
      { target: anchor('c-api-anahtar-olustur'), optional: true, title: tx('Anahtar oluşturun'), text: tx('Muhasebe aracınıza ya da kendi yazılımınıza verilecek anahtarı oluşturun. Okuma anahtarı veri değiştiremez; şubelerle sınırlayıp son kullanma tarihi koyabilirsiniz.') },
      { target: anchor('c-api-anahtarlar'), optional: true, title: tx('Anahtarları izleyin'), text: tx('Her anahtarın yetkisini, kapsamını ve durumunu görün; gerekirse yenileyin ya da iptal edin.') },
      { target: anchor('c-api-bildirim-ekle'), optional: true, title: tx('Olay bildirimi'), text: tx('Satış, iptal, iade ya da stok değişikliği olduğunda kendi yazılımınıza anında haber gider. Olay bildirimleri sekmesinde alıcının adresini ekleyin, deneme gönderin, gönderimleri izleyin.') },
    ],
  },
  {
    key: 'c-kasa-merkezi',
    title: tx('Kasa bağlantı merkezi'),
    path: '/panel/kasa-merkezi',
    section: tx('Entegrasyonlar'),
    summary: tx('Kasanızı değiştirmeden satışları alın, eşleyin, karşılaştırın.'),
    permission: 'POS_HUB_MANAGE',
    steps: [
      { target: TITLE, title: tx('Kasa bağlantı merkezi'), text: tx('Kasanızı değiştirmeden satışları buraya alırsınız.') },
      { target: anchor('c-kasa-merkezi-bagla'), optional: true, title: tx('Kasa bağlayın'), text: tx('Desteklenen bir kasa yazılımını Kasa bağla ile bağlayın.') },
      { target: anchor('c-kasa-merkezi-bolumler'), title: tx('Bölümler'), text: tx('Kaynaklar, eşlemeler, gün sonu mutabakatı, yerel ajan ve olay günlüğü. Eşlemelerde kasadaki adları bizdeki karşılıklarıyla eşleştirirsiniz.') },
    ],
  },
  {
    key: 'c-satis-kaynaklari',
    title: tx('Satış kaynakları'),
    path: '/panel/satis-kaynaklari',
    section: tx('Entegrasyonlar'),
    summary: tx('Kasa satışlarını dosyayla ya da otomatik gönderimle alın.'),
    permission: 'SALES_MANAGE',
    steps: [
      { target: TITLE, title: tx('İki yol'), text: tx('Kasadan indirdiğiniz CSV ya da Excel dosyasını yüklersiniz ya da kasa yazılımı satışları otomatik gönderir.') },
      { target: PRIMARY, optional: true, title: tx('Kaynak ekleyin'), text: tx('Yeni kaynak ile türünü seçin. Dosyada sütunları bir kez eşlersiniz, sonraki dosyalar aynı eşlemeyle okunur.') },
      { target: anchor('c-satis-kaynak-liste'), optional: true, title: tx('Kaynak kartları'), text: tx('Dosya kaynağında Dosya yükle ve Yükleme geçmişi, otomatik kaynakta Anahtar oluştur bulunur. Son 24 saatin gönderimleri kartta görünür.') },
    ],
  },
];

const PERSONEL: TourDef[] = [
  {
    key: 'c-belge-takibi',
    title: tx('Belge takibi'),
    path: '/panel/belgeler',
    section: tx('Personel'),
    summary: tx('Süresi dolan ve eksik belgeleri yakalayın.'),
    permission: 'PERSONNEL_VIEW',
    steps: [
      { target: anchor('c-belge-sekme'), title: tx('Belgeler ve türler'), text: tx('Belge türleri sekmesinde hangi belgelerin takip edileceğini tanımlayın.') },
      { target: anchor('c-belge-ozet'), optional: true, title: tx('Durum özeti'), text: tx('Süresi dolan, yaklaşan, eksik zorunlu ve geçerli belge sayıları. Süresi yaklaşan ve dolan belgeler için bildirim gider.') },
      { target: anchor('c-belge-suzgec'), optional: true, title: tx('Süzün'), text: tx('Durum, belge türü ya da kişi adıyla süzün; listeyi CSV olarak indirin.') },
    ],
  },
  {
    key: 'c-vardiya-sablonlari',
    title: tx('Vardiya şablonları'),
    path: '/panel/vardiya-sablonlari',
    section: tx('Personel'),
    summary: tx('Haftalık düzeni bir kez kurun, her hafta uygulayın.'),
    permission: 'SHIFT_MANAGE',
    steps: [
      { target: TITLE, title: tx('Şablonlar'), text: tx('Haftalık düzeni bir kez kurun, Vardiya planı sayfasından istediğiniz haftaya uygulayın.') },
      { target: PRIMARY, optional: true, title: tx('Şablon ekleyin'), text: tx('Örneğin normal hafta ve yoğun hafta için iki şablon kurun.') },
      { target: anchor('c-sablon-gecmis'), optional: true, title: tx('Geçmişten üretin'), text: tx('Daha önce planlanmış haftalardan şablon üretin.') },
      { target: anchor('c-sablon-liste'), optional: true, title: tx('Şablon özetleri'), text: tx('Her şablonda vardiya sayısı, toplam saat ve açık vardiya sayısı görünür.') },
    ],
  },
  {
    key: 'c-fazla-mesai',
    title: tx('Fazla mesai'),
    path: '/panel/fazla-mesai',
    section: tx('Personel'),
    summary: tx('Fazla mesaileri inceleyin, onaylayın ya da reddedin.'),
    permission: 'ATTENDANCE_MANAGE',
    steps: [
      { target: TITLE, title: tx('Fazla mesai'), text: tx('Geç çıkıştan doğan ve sonradan bildirilen fazla mesailer. Onaylanan süre puantaja ayrı sütunda yansır.') },
      { target: anchor('c-fazla-mesai-donem'), title: tx('Dönem'), text: tx('Hazır aralık seçin; tarih, durum ve kişi adıyla daraltın.') },
      { target: anchor('c-fazla-mesai-ozet'), optional: true, title: tx('Özet ve karar'), text: tx('Onay bekleyen ve onaylanan süreler üstte. Kayıtları seçip toplu onaylayabilir ya da reddedebilirsiniz.') },
      { target: anchor('c-fazla-mesai-ekle'), optional: true, title: tx('Elle ekleyin'), text: tx('Bildirilmemiş fazla mesaiyi Fazla mesai ekle ile girin.') },
    ],
  },
  {
    key: 'c-personel-maliyeti',
    title: tx('Personel maliyeti'),
    path: '/panel/personel-maliyeti',
    section: tx('Personel'),
    summary: tx('Haftalık ya da aylık maliyeti şube ve kişi kırılımıyla görün.'),
    permission: 'PAYROLL_VIEW',
    steps: [
      { target: anchor('c-maliyet-suzgec'), title: tx('Dönem'), text: tx('Haftalık ya da aylık görünümü ve tarih aralığını seçin; işletme ve şubeyle daraltın.') },
      { title: tx('Hesap nasıl yapılır'), text: tx('Maliyet giriş-çıkış kayıtlarından ve girilen ücretlerden hesaplanır. Ücreti girilmemiş kişiler uyarıda listelenir.') },
      { target: TABLE, optional: true, title: tx('Kırılımlar'), text: tx('Dönemlere, şubelere ve kişilere göre tablolar.') },
      { target: anchor('c-maliyet-indir'), title: tx('İndirin'), text: tx('Şubelere ya da kişilere göre CSV indirin.') },
      { target: anchor('c-maliyet-neden'), optional: true, title: tx('Neden değişti?'), text: tx('Son iki tam hafta ya da ay arasındaki farkın süreden mi, ücretten mi, kimden geldiğini görün.') },
    ],
  },
  {
    key: 'c-prim',
    title: tx('Prim ve hedef'),
    path: '/panel/prim',
    section: tx('Personel'),
    summary: tx('Kademeli satış primi ya da puan ve ödül planı kurun.'),
    permission: 'BONUS_MANAGE',
    steps: [
      { target: PRIMARY, optional: true, title: tx('Plan kurun'), text: tx('Yeni plan ile kademeli hedef primi ya da puan ve ödül planı seçin.') },
      { target: TABS, optional: true, title: tx('Plan durumu'), text: tx('Aktif, geçmiş ve silinen planlar arasında geçin.') },
      { target: anchor('c-prim-planlar'), optional: true, title: tx('Planı açın'), text: tx('Plan kartına basınca ayrıntısı açılır. Personel kendi ilerlemesini telefonundan görür.') },
    ],
  },
  {
    key: 'c-duyurular',
    title: tx('Duyurular'),
    path: '/panel/duyurular',
    section: tx('Personel'),
    summary: tx('Ekibe duyuru gönderin, kimin okuduğunu görün.'),
    permission: 'ANNOUNCEMENT_MANAGE',
    steps: [
      { target: PRIMARY, title: tx('Duyuru yazın'), text: tx('Herkese, seçtiğiniz kişilere ya da o gün vardiyası olanlara duyuru gönderin.') },
      { target: anchor('c-duyuru-sekme'), title: tx('Sekmeler'), text: tx('Gönderilenler, zamanlanmış ve taslaklar; şablonlar, otomatik bildirimler ve arşiv.') },
      { target: TABLE, optional: true, title: tx('Okunma'), text: tx('Bir duyuruyu açınca kimin okuduğunu görür, okumayanlara hatırlatırsınız.') },
    ],
  },
];

const YONETIM: TourDef[] = [
  {
    key: 'c-ayarlar',
    title: tx('Ayarlar'),
    path: '/panel/ayarlar',
    section: tx('Yönetim'),
    summary: tx('Bütün ayarları tek yerden bulun.'),
    steps: [
      { target: anchor('c-ayarlar-ara'), title: tx('Ayar arayın'), text: tx('Bir ayarı adıyla ya da ne işe yaradığıyla arayın; ör. mola, logo, kesim saati.') },
      { target: TABS, optional: true, title: tx('Gruplar'), text: tx('Arama yapmadan sekmelerle ayar gruplarında gezinin.') },
      { target: anchor('c-ayarlar-kartlar'), title: tx('Ayar kartları'), text: tx('Her kart ayarın hangi düzeyde geçerli olduğunu gösterir. Aç ile ayarın sayfasına geçin.') },
      { target: anchor('c-ayarlar-son'), optional: true, title: tx('Son değişiklikler'), text: tx('En son değişen ayarlar ve kimin değiştirdiği. Tamamı İşlem geçmişinde.') },
    ],
  },
  {
    key: 'c-isletmeler',
    title: tx('İşletme bilgileri'),
    path: '/panel/isletmeler',
    section: tx('Yönetim'),
    summary: tx('İşletmenin adını, vergi ve iletişim bilgilerini tamamlayın.'),
    permission: 'BUSINESS_VIEW',
    steps: [
      { target: TITLE, title: tx('İşletme bilgileri'), text: tx('İşletmenin adı, vergi ve iletişim bilgileri burada. Birden çok işletmeniz varsa her birinin kendi şubeleri ve ekibi olur.') },
      { target: anchor('c-isletme-ozet'), optional: true, title: tx('Fatura bilgisi'), text: tx('Fatura bilgisi kutusu e-Arşiv faturası için unvanı, vergi dairesi ya da numarası eksik olan işletmeleri gösterir.') },
      { target: anchor('c-isletme-kartlar'), optional: true, title: tx('İşletme kartı'), text: tx('Kartın simgeleriyle logoyu, mola türlerini ve işletme bilgilerini düzenleyin.') },
    ],
  },
  {
    key: 'c-subeler',
    title: tx('Şubeler'),
    path: '/panel/subeler',
    section: tx('Yönetim'),
    summary: tx('Şube ekleyin; adres, konum ve saatleri girin.'),
    permission: 'BRANCH_VIEW',
    models: WITH_BRANCHES,
    steps: [
      { target: TITLE, title: tx('Şubeler'), text: tx('Şubenin adresi ve konumu personelin giriş-çıkışında kullanılır.') },
      { target: PRIMARY, optional: true, title: tx('Şube ekleyin'), text: tx('Şube ekle ile yeni şubenin adını, adresini ve konumunu girin.') },
      { target: anchor('c-sube-ara'), optional: true, title: tx('Arayın'), text: tx('Şube çoksa adıyla arayın ve sıralayın.') },
      { target: anchor('c-sube-kartlar'), optional: true, title: tx('Şube kartı'), text: tx('Kart simgeleriyle şubeyi düzenleyin, çalışma ve sessiz saatleri girin ya da arşivleyin.') },
    ],
  },
  {
    key: 'c-islem-gecmisi',
    title: tx('İşlem geçmişi'),
    path: '/panel/islem-gecmisi',
    section: tx('Yönetim'),
    summary: tx('Kimin neyi ne zaman değiştirdiğini bulun.'),
    permission: 'AUDIT_VIEW',
    steps: [
      { target: anchor('c-islem-gecmisi-suzgec'), title: tx('Süzün'), text: tx('Kişi, eylem, kayıt türü, şube, tarih ya da adla süzün. Süzgeçler adreste kalır; bağlantıyı paylaşabilirsiniz.') },
      { target: TABLE, optional: true, title: tx('Kayıtlar'), text: tx('Her satır zamanı, kişiyi, eylemi, kaydı ve şubeyi gösterir; değişen alanların eski ve yeni değeri de yazar. Sonucu üstteki düğmelerle Excel ya da CSV olarak indirin.') },
    ],
  },
];

export const PART_C_TOURS: TourDef[] = [...SADAKAT, ...ABONELIK, ...RAPORLAR, ...QR, ...ENTEGRASYON, ...PERSONEL, ...YONETIM];
