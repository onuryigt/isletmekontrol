/**
 * Rehber turları, C bölümü: Sadakat, Abonelik, Raporlar, QR ve müşteri,
 * Entegrasyonlar, Personel ve Yönetim. Yollar ve izinler menüdekiyle aynıdır
 * (PanelLayout NAV_GROUPS ve pos/posNav). Çapalar sayfalarda `data-tour="c-..."`.
 */
import { AI_PATH } from '../ai';
import { WITH_BRANCHES } from '../businessModel';
import { LOYALTY_PATHS } from '../loyalty';
import { MODULES_PATH } from '../modules';
import { POS_PATHS } from '../posPanel';
import { anchor, PRIMARY, TABLE, TABS, TITLE, type TourDef } from './types';

const SADAKAT: TourDef[] = [
  {
    key: 'k-mobil-uygulama',
    title: 'Müşteri uygulaması',
    path: '/panel/sadakat/mobil-uygulama',
    section: 'Sadakat',
    summary: 'Uygulama bağlantısı, hikâye, slider, duyuru, bildirim kampanyası, otomatik bildirim, hediye kataloğu, değerlendirme, şubeler ve raporlar.',
    permission: 'LOYALTY_MANAGE',
    steps: [
      { target: TITLE, title: 'Müşteri uygulaması', text: 'Müşteriler kartlarını, puanlarını, kampanyaları ve sipariş geçmişlerini telefondaki uygulamada görür; birbirine puan hediye eder.' },
      { target: anchor('k-mobil-baglanti'), optional: true, title: 'Bağlantıyı paylaşın', text: 'Bu bağlantıyı karekod, fiş ya da mesajla paylaşın. Müşteri açıp “Ana ekrana ekle” ile kurar; mağaza hesabı gerekmez.' },
      { target: anchor('k-mobil-ozet'), optional: true, title: 'Kullanım', text: 'Üye sayısı, uygulamayı kullananlar ve bildirime izin verenler.' },
      { target: anchor('k-mobil-sekmeler'), optional: true, title: 'Bölümler', text: 'İçerik sekmesinde hikâye, slider ve açılış duyurusu; Bildirimler sekmesinde kampanya ve gönderim kaydı; Hediyeler ve Ödemeler sekmelerinde kayıtlar.' },
      { target: anchor('k-mobil-icerik'), optional: true, title: 'İçerik', text: 'Her içeriğe yayın başlangıcı ve bitişi verin. Hikâye ve duyurunun kaç kez açıldığı sayılır; aynı anda tek açılış duyurusu yayında olur.' },
      { target: anchor('k-mobil-otomatik'), optional: true, title: 'Otomatik bildirim', text: 'Otomatik sekmesinde doğum günü (karta hediye puanla), uzun süredir gelmeyen ve puanı silinecek üyeye kendiliğinden gidecek bildirimleri açın. Üyeye haftada en çok iki otomatik bildirim gider.' },
      { target: anchor('k-mobil-teslim'), optional: true, title: 'Hediye kataloğu', text: 'Hediye kataloğu sekmesinde puanla alınan hediyeleri tanımlayın; müşterinin gösterdiği 6 haneli kodu yazıp teslim edin. Süresi dolan kodun puanı kendiliğinden iade edilir.' },
      { target: anchor('k-mobil-degerlendirme'), optional: true, title: 'Değerlendirmeler', text: 'Ziyaret ve uygulama siparişi yıldızları burada; yanıtınız üyenin telefonuna bildirim olarak gider.' },
      { target: anchor('k-mobil-subeler'), optional: true, title: 'Şubeler', text: 'Çalışma saatini ve telefonu girin; uygulama şubenin açık olup olmadığını, kapanışa kalan süreyi ve yol tarifini gösterir.' },
      { target: anchor('k-mobil-rapor'), optional: true, title: 'Raporlar', text: 'Etkin üye, kurulum, bildirim açılma oranı, hikâye görüntülenmesi ve uygulama siparişleri; önceki döneme göre değişimle.' },
    ],
  },
  {
    key: 'c-sadakat-uyeler',
    title: 'Sadakat üyeleri',
    path: LOYALTY_PATHS.members,
    section: 'Sadakat',
    summary: 'Üye kaydedin, bulun ve bakiyesini düzeltin.',
    permission: 'LOYALTY_MANAGE',
    steps: [
      { target: TITLE, title: 'Üye listesi', text: 'Üye kartları, bakiyeler ve son ziyaretler burada. Telefon kişisel veridir; yalnız açık rızayla kaydedilir.' },
      { target: PRIMARY, optional: true, title: 'Üye kaydedin', text: 'Üye kaydet ile ad, telefon ve not girin. Satışta müşteri telefonu ya da kart kodu gelirse puan kendiliğinden işlenir.' },
      { target: anchor('c-sadakat-uye-suzgec'), title: 'Üyeyi bulun', text: 'Ad, telefon ya da kart koduyla arayın. Son ziyarete, ada, bakiyeye ya da ziyaret sayısına göre sıralayın; Arşivdekiler anahtarı arşivlenen üyeleri gösterir.' },
      { target: TABLE, optional: true, title: 'Üye ayrıntısı', text: 'Bir üyeyi açınca hareketlerini görürsünüz. Yetkiniz varsa bakiyeyi düzeltir, bilgileri düzenler, üyeyi arşivler ya da silersiniz.' },
    ],
  },
  {
    key: 'c-sadakat-kurallar',
    title: 'Sadakat programının kuralları',
    path: LOYALTY_PATHS.program,
    section: 'Sadakat',
    summary: 'Program türünü, harcama sınırını, süre dolumunu ve kartı ayarlayın.',
    permission: 'LOYALTY_MANAGE',
    steps: [
      { target: anchor('c-sadakat-tur'), title: 'Program türünü seçin', text: 'Damga kartı, para puan ya da yüzde indirim. İşletme başına bir program olur; tür değişince mevcut bakiyeler yeni türe çevrilmez.' },
      { target: anchor('c-sadakat-en-az'), title: 'Sınırları belirleyin', text: 'En az harcamanın altındaki alışveriş sayılmaz. Süre dolumu girerseniz bakiye son hareketten o kadar gün sonra düşer.' },
      { target: anchor('c-sadakat-kart'), title: 'Üye kartı', text: 'Kart kodu karekod ya da barkod olur. Ödül kullanımında doğrulama için de bu kod kullanılır.' },
      { target: anchor('c-sadakat-etkin'), title: 'Etkinleştirip kaydedin', text: 'Program etkinken puan verilir ve ödül kullanılır. Programı kaydet ile değişiklikleri saklayın.' },
    ],
  },
  {
    key: 'c-sadakat-hareketler',
    title: 'Sadakat hareketleri',
    path: LOYALTY_PATHS.transactions,
    section: 'Sadakat',
    summary: 'Kazanım, kullanım, düzeltme ve süre dolumu kayıtlarını süzün.',
    permission: 'LOYALTY_MANAGE',
    steps: [
      { target: TITLE, title: 'Hareket kayıtları', text: 'Kazanım, kullanım, düzeltme ve süre dolumu tek listede. Satış iptal edilince kazanım geri alınır.' },
      { target: anchor('c-sadakat-hareket-suzgec'), title: 'Süzün', text: 'İşlem türünü ve tarih aralığını seçin. Birden çok şube varsa Bütün şubeler ile hepsini birlikte görün.' },
      { target: TABLE, optional: true, title: 'Listeyi okuyun', text: 'Her satırda işlemin türü ve tutarı görünür. Geri alınan kazanımlar ayrı etiketle işaretlenir.' },
    ],
  },
  {
    key: 'c-sadakat-rapor',
    title: 'Sadakat raporu',
    path: LOYALTY_PATHS.report,
    section: 'Sadakat',
    summary: 'Etkin üye, geri gelme oranı ve kullanılan puanı izleyin.',
    permission: 'LOYALTY_MANAGE',
    steps: [
      { target: anchor('c-sadakat-rapor-suzgec'), title: 'Aralığı seçin', text: 'Varsayılan aralık son 30 gündür. Başlangıç ve bitişi değiştirerek dönemi daraltın.' },
      { target: anchor('c-sadakat-rapor-ozet'), optional: true, title: 'Özet kutular', text: 'Etkin ve yeni üye, geri gelme oranı, ziyaret, kazanılan ve kullanılan puan, bekleyen bakiye ve verilen indirim.' },
      { target: anchor('c-sadakat-rapor-sik'), optional: true, title: 'En sık gelenler', text: 'Günlük ziyaret dağılımının yanında en sık gelen üyeleri görürsünüz.' },
    ],
  },
  {
    // Eskiden Kasada sadakat sayfasına gömülü düz metinli turdu; "Nasıl kullanılır?" düğmesi bunu başlatır.
    key: 'c-sadakat-program',
    title: 'Kasada sadakat',
    path: '/panel/sadakat/kasa',
    section: 'Sadakat',
    summary: 'Ürün puanını, kartı ve ödülleri kurun; kasada kullanın.',
    permission: 'LOYALTY_MANAGE',
    needsModule: 'POS',
    steps: [
      { target: anchor('c-sadakat-kasa-mod'), optional: true, title: 'Program türünü seçin', text: 'Para puan, ürün puanı, damga ya da yüzde indirim. Ürün puanında kazanılan ve harcanan puanı ürün ürün belirlersiniz.' },
      { target: anchor('c-sadakat-kasa-adimlar'), optional: true, title: 'Kartı ve ürünleri tanımlayın', text: 'Kart görünümünde başlığı, temayı ve damga simgesini seçin. Kazanım listesine ürün ekleyip adet başına puan girin; ödül listesine ürün ekleyip gereken puanı yazın.' },
      { target: anchor('c-sadakat-kasa-yontem'), optional: true, title: 'Ödeme yöntemlerini işaretleyin', text: 'Sadakatin geçerli olacağı ödeme yöntemlerini işaretleyin.' },
      { target: anchor('c-sadakat-kasa-etkin'), optional: true, title: 'Programı etkinleştirin', text: 'Program etkin anahtarını açıp kaydedin. Kasada Sadakat kullan ile kart kodunu okutun, harcanabilir puanı kontrol edin; ürün puanında bir adet ödül seçin.' },
      { target: anchor('c-sadakat-kasa-bolumler'), title: 'İşlemleri izleyin', text: 'Sadakat adisyonları ve Hareketler sekmelerinden iadeler dahil bütün işlemleri izleyin.' },
    ],
  },
];

const ABONELIK: TourDef[] = [
  {
    key: 'c-abonelik',
    title: 'Abonelik',
    path: '/panel/abonelik',
    section: 'Abonelik',
    summary: 'Planı, şube sayısını, fatura bilgilerini ve ödemeleri yönetin.',
    ownerOnly: true,
    steps: [
      { target: anchor('c-abonelik-durum'), title: 'Abonelik durumu', text: 'Planınız ve aboneliğin durumu burada. Bu sayfayı yalnız hesap sahibi görür.' },
      { target: anchor('c-abonelik-plan'), title: 'Başlatın ya da yönetin', text: 'Abone değilseniz aboneliği buradan başlatırsınız. Abonelikte şube sayısını değiştirir, modülleri günceller ya da aboneliği iptal edersiniz.' },
      { target: anchor('c-abonelik-fatura'), title: 'Fatura bilgileri', text: 'Faturanın bireysel mi kurumsal mı kesileceğini seçip ad ya da unvan ve vergi bilgilerini girin.' },
      { target: anchor('c-abonelik-odemeler'), title: 'Ödemeler', text: 'Geçmiş ödemeler sonuçlarıyla listelenir. Ödeme alınamazsa ayrıntısı bu listede görünür.' },
    ],
  },
  {
    key: 'c-market',
    title: 'Market',
    path: '/panel/market',
    section: 'Abonelik',
    summary: 'Modül ve entegrasyonları şube şube kurun ve güncelleyin.',
    permission: 'ACCOUNT_MANAGE',
    steps: [
      { target: TITLE, title: 'Market', text: 'Hesabınıza modül ekler, şubelerinizin entegrasyonlarını yönetirsiniz.' },
      { target: anchor('c-market-sube'), title: 'Şube seçin', text: 'Kurulumlar şube şube tutulur. Şubeyi seçince kurulum ve güncelleme sayısı görünür.' },
      { target: anchor('c-market-bolumler'), title: 'Bölümler', text: 'Tümü, Modüller ve Entegrasyonlar kataloğu gösterir. Kurulanlar ve Güncellemeler sekmeleri şube seçilince açılır.' },
      { target: anchor('c-market-ara'), title: 'Arayın', text: 'Modül ya da entegrasyonu adıyla arayın, kategoriyle daraltın.' },
      { target: anchor('c-market-moduller'), title: 'Modülleri yönetin', text: 'Hesap genelinde modül açıp kapatmak için Modüller sayfasına geçin.' },
    ],
  },
  {
    key: 'c-moduller',
    title: 'Modüller',
    path: MODULES_PATH,
    section: 'Abonelik',
    summary: 'Modülleri açıp kapatın, şubelerde sınırlayın.',
    permission: 'ACCOUNT_MANAGE',
    steps: [
      { target: TITLE, title: 'Modüller', text: 'Hesabınızda kullanacağınız modülleri buradan açıp kapatırsınız.' },
      { target: anchor('c-moduller-kapsam'), optional: true, title: 'Hesap ya da şube', text: 'Şubeli hesaplarda Şube ayarları sekmesiyle bir modülü seçtiğiniz şubelerde sınırlarsınız.' },
      { target: anchor('c-moduller-ara'), optional: true, title: 'Modül arayın', text: 'Modülü adıyla ya da açıklamasıyla arayın.' },
      { target: anchor('c-moduller-kategori'), optional: true, title: 'Kategoriler', text: 'Kategori düğmeleriyle listeyi daraltın.' },
      { title: 'Açın ya da ekleyin', text: 'Abonelikteki modülü anahtarla açıp kapatın; kapatınca ayarlar silinmez. Abonelikte olmayan modülü hesap sahibi Aboneliğe ekle ile ekler.' },
    ],
  },
];

const RAPORLAR: TourDef[] = [
  {
    key: 'c-rapor-merkezi',
    title: 'Rapor merkezi',
    path: '/panel/raporlar',
    section: 'Raporlar',
    summary: 'Mesai, devam, izin ve görev özetlerini alın.',
    permission: 'REPORT_VIEW',
    steps: [
      { target: anchor('c-rapor-merkezi-suzgec'), title: 'Dönem ve kapsam', text: 'Hazır aralıklardan birini seçin ya da tarih girin. İşletme, şube, gecikme toleransı ve gruplamayı ayarlayın.' },
      { target: anchor('c-rapor-merkezi-tur'), title: 'Rapor türü', text: 'Mesai, geç kalma ve devamsızlık, izin ve görev raporları arasında geçin.' },
      { target: anchor('c-rapor-merkezi-indir'), title: 'Dışa aktarın', text: 'CSV indir seçili raporu indirir. İK raporu (PDF) puantaj özeti, devam, işe giriş ve ayrılışı içerir.' },
      { target: anchor('c-rapor-merkezi-diger'), optional: true, title: 'Diğer raporlar', text: 'Sayfanın altındaki kartlarla öteki rapor sayfalarına geçin.' },
    ],
  },
  {
    key: 'c-satis-raporlari',
    title: 'Satış raporları',
    path: '/panel/satis-raporlari',
    section: 'Raporlar',
    summary: 'Kasadan gelen ayrıntıyla doğru raporu bulun.',
    permission: 'SALES_VIEW',
    steps: [
      { target: TITLE, title: 'Satış raporları', text: 'Adisyon kalemleri, ödemeler, gün defteri, masa ve kişi sayısı, silinen ürünler ve karşılaştırmalar tek listede.' },
      { target: anchor('c-satis-rapor-ara'), title: 'Rapor arayın', text: 'Raporu adıyla, açıklamasıyla ya da grubuyla arayın.' },
      { target: anchor('c-satis-rapor-liste'), title: 'Raporu açın', text: 'Raporlar gruplar halinde listelenir. Bir karta basınca rapor açılır.' },
      { target: anchor('c-satis-rapor-ayarlar'), optional: true, title: 'Rapor ayarları', text: 'Ürün rapor gruplarını kurun; gece yarısından sonraki satışın hangi güne yazılacağını iş günü kuralında görün.' },
    ],
  },
  {
    key: 'c-odeme-raporlari',
    title: 'Ödeme raporları',
    path: POS_PATHS.paymentReports,
    section: 'Raporlar',
    summary: 'Satış ekranı ödemelerini ve adisyon denetimini inceleyin.',
    permission: 'SALES_VIEW',
    needsModule: 'POS',
    steps: [
      { target: anchor('c-odeme-rapor-sekme'), optional: true, title: 'Rapor seçin', text: 'Ödemeler, günlük hesap, satılan ürünler, iadeler, bekleyen kart ödemeleri, personel tüketimi ve cari bakiyeler gibi raporlar sekmelerdedir.' },
      { target: anchor('c-odeme-rapor-suzgec'), optional: true, title: 'Süzgeçler', text: 'Şubeyi ve tarih aralığını seçin. Her rapor kendi süzgeçlerini ekler; sağdaki düğmeyle sonucu dosya olarak indirin.' },
      { target: anchor('c-odeme-rapor-sonuc'), optional: true, title: 'Sonuç', text: 'Toplamlar üstte, satırlar altta. Kayıt yoksa nedenini anlatan bir not görünür.' },
    ],
  },
  {
    key: 'c-calisma-saatleri',
    title: 'Çalışma saatleri',
    path: '/panel/calisma-saatleri',
    section: 'Raporlar',
    summary: 'Planlanan vardiya ile gerçekleşen çalışmayı karşılaştırın.',
    permission: 'REPORT_VIEW',
    steps: [
      { target: anchor('c-calisma-donem'), title: 'Dönem seçin', text: 'Hazır aralıklarla ya da tarih alanlarıyla dönemi belirleyin.' },
      { target: anchor('c-calisma-suzgec'), title: 'Daraltın', text: 'Şube, rol ya da kişi adıyla listeyi daraltın.' },
      { target: TABLE, optional: true, title: 'Plan ve gerçekleşen', text: 'Her kişide tanımlı vardiya ile aktif çalışma karşılaştırılır. Satırdaki okla gün gün dökümü açın.' },
      { target: anchor('c-calisma-indir'), title: 'Dışa aktarın', text: 'Listeyi Excel ya da CSV olarak indirin.' },
    ],
  },
  {
    key: 'c-ik-karnesi',
    title: 'İK karnesi',
    path: '/panel/ik-karnesi',
    section: 'Raporlar',
    summary: 'Kişi başına 0 ile 5 arası karne puanını okuyun.',
    permission: 'REPORT_VIEW',
    steps: [
      { target: anchor('c-ik-karnesi-suzgec'), title: 'Dönem ve şube', text: 'İşletmeyi, şubeyi ve dönemi seçin.' },
      { target: anchor('c-ik-karnesi-eniyi'), optional: true, title: 'Dönemin en iyisi', text: 'Seçili dönemde en yüksek puanı alan çalışan öne çıkar.' },
      { target: TABLE, optional: true, title: 'Puanlar', text: 'Dakiklik, devamsızlık, mola, görev, denetim ve kayıtlar ayrı ayrı puanlanır. Kişinin adına basınca karnesi açılır.' },
      { target: anchor('c-ik-karnesi-agirlik'), optional: true, title: 'Ağırlıklar', text: 'Ölçütlerin ağırlığını, geç kalma toleransını ve çalışanların kendi karnesini görüp görmeyeceğini ayarlayın.' },
    ],
  },
];

const QR: TourDef[] = [
  {
    key: 'c-qr-menu',
    title: 'QR ve mobil menü',
    path: '/panel/satis-ekrani/paket/menu',
    section: 'QR ve müşteri',
    summary: 'QR menüyü yayınlayın, ürünleri düzenleyin, masa kodlarını indirin.',
    permission: 'POS_MANAGE',
    steps: [
      { target: anchor('c-paket-sube'), title: 'Şubeyi seçin', text: 'QR menü ayarları şube şube tutulur.' },
      { target: anchor('c-qr-secenekler'), optional: true, title: 'Menü seçenekleri', text: 'Yayında, masadan sipariş, garson çağırma, fiyatları göster ve kiosk siparişlerini buradan açıp kapatın.' },
      { target: anchor('c-qr-urunler'), optional: true, title: 'Ürünler', text: 'Ürünler satış kataloğundan okunur. Burada sırayı, görünürlüğü, alerjenleri ve kaloriyi düzenleyin.' },
      { target: anchor('c-qr-kaydet'), optional: true, title: 'Kaydedin', text: 'Değişiklikleri Menüyü kaydet ile saklayın.' },
      { target: anchor('c-qr-masa-kodlari'), optional: true, title: 'Masa kodları', text: 'Kalıcı masa kodlarını tek tek ya da toplu PDF olarak indirip masalara koyun.' },
    ],
  },
  {
    key: 'c-sikayetler',
    title: 'Şikâyetler',
    path: '/panel/satis-ekrani/sikayetler',
    section: 'QR ve müşteri',
    summary: 'Şikâyeti sınıflandırın, açıklayın, müşteriye dönüp kapatın.',
    permission: 'POS_MANAGE',
    steps: [
      { target: anchor('c-sikayet-ara'), optional: true, title: 'Arayın', text: 'Şikâyet numarası ya da özetle arayın.' },
      { target: anchor('c-sikayet-kaydet'), optional: true, title: 'Şikâyet kaydedin', text: 'Telefonla ya da yüz yüze gelen şikâyeti elle kaydedin. QR menüdeki yorumlu olumsuz görüşler buraya kendiliğinden düşer.' },
      { target: anchor('c-sikayet-durum'), optional: true, title: 'Durumlar', text: 'Açıklama bekleyen, müşteriye dönüş, kapatma onayında, kritik, süresi geçen ve kapanan şikâyetler ayrı sekmelerde.' },
      { target: anchor('c-sikayet-liste'), optional: true, title: 'Ayrıntıda çalışın', text: 'Bir şikâyeti açın, sınıflandırıp şube açıklamasını yazın, sonra müşteriye dönüp kapatın.' },
    ],
  },
  {
    key: 'c-paket-siparisler',
    title: 'Paket siparişler',
    path: '/panel/satis-ekrani/paket/siparisler',
    section: 'QR ve müşteri',
    summary: 'Açık siparişleri izleyin, kanal raporunu indirin.',
    permission: 'POS_MANAGE',
    steps: [
      { target: anchor('c-paket-bolumler'), title: 'Bölümler', text: 'Paket siparişler, sipariş karşılaştırma, adres defteri, teslimat ayarları, kanal fiyatları, QR menü ve QR raporları arasında geçin.' },
      { target: anchor('c-paket-siparis-liste'), optional: true, title: 'Siparişler', text: 'Bugünkü ve açık siparişler durum düğmeleriyle süzülür. Ayrıntı için bir sipariş seçin.' },
      { target: anchor('c-paket-kanal-rapor'), optional: true, title: 'Kanal raporu', text: 'Tarih aralığı seçip kanal raporunu CSV olarak indirin. Altta teslim edilen siparişler ve kanal performansı görünür.' },
    ],
  },
];

const ENTEGRASYON: TourDef[] = [
  {
    key: 'c-yapay-zeka',
    title: 'Yapay zekâ',
    path: AI_PATH,
    section: 'Entegrasyonlar',
    summary: 'Verilerinizi yetkiniz kapsamında asistana sorun.',
    permission: 'AI_USE',
    steps: [
      { target: TITLE, title: 'Yapay zekâ', text: 'Satış, stok ve ekip raporlarınızı yetkiniz kapsamında sorgularsınız.' },
      { target: anchor('c-yz-bolumler'), title: 'Bölümler', text: 'Ayarlar ve Kredi sekmelerini yapay zekâyı yöneten kişiler görür. Dış asistan bağlantısı ile başka bir asistanı hesabınıza bağlarsınız.' },
      { target: anchor('c-yz-asistan'), optional: true, title: 'Asistana sorun', text: 'Sorunuzu yazın ya da hazır sorulardan birini seçin. Hazır sorular kredi harcamaz.' },
    ],
  },
  {
    key: 'c-api',
    title: 'API ve dış bağlantılar',
    path: '/panel/ayarlar/api',
    section: 'Entegrasyonlar',
    summary: 'Kendi yazılımınız için anahtar oluşturun ve kullanımı izleyin.',
    permission: 'API_MANAGE',
    steps: [
      { target: anchor('c-api-bolumler'), title: 'Bölümler', text: 'Anahtarlar, kullanım, yazma kayıtları ve yenilikler sekmeleri. Her isteğin sonucu ve dış bağlantıların yazdığı her kayıt burada.' },
      { target: anchor('c-api-anahtar-olustur'), optional: true, title: 'Anahtar oluşturun', text: 'Muhasebe aracınıza ya da kendi yazılımınıza verilecek anahtarı oluşturun. Okuma anahtarı veri değiştiremez; şubelerle sınırlayıp son kullanma tarihi koyabilirsiniz.' },
      { target: anchor('c-api-anahtarlar'), optional: true, title: 'Anahtarları izleyin', text: 'Her anahtarın yetkisini, kapsamını ve durumunu görün; gerekirse iptal edin.' },
    ],
  },
  {
    key: 'c-kasa-merkezi',
    title: 'Kasa bağlantı merkezi',
    path: '/panel/kasa-merkezi',
    section: 'Entegrasyonlar',
    summary: 'Kasanızı değiştirmeden satışları alın, eşleyin, karşılaştırın.',
    permission: 'POS_HUB_MANAGE',
    steps: [
      { target: TITLE, title: 'Kasa bağlantı merkezi', text: 'Kasanızı değiştirmeden satışları buraya alırsınız.' },
      { target: anchor('c-kasa-merkezi-bagla'), optional: true, title: 'Kasa bağlayın', text: 'Desteklenen bir kasa yazılımını Kasa bağla ile bağlayın.' },
      { target: anchor('c-kasa-merkezi-bolumler'), title: 'Bölümler', text: 'Kaynaklar, eşlemeler, gün sonu mutabakatı, yerel ajan ve olay günlüğü. Eşlemelerde kasadaki adları bizdeki karşılıklarıyla eşleştirirsiniz.' },
    ],
  },
  {
    key: 'c-satis-kaynaklari',
    title: 'Satış kaynakları',
    path: '/panel/satis-kaynaklari',
    section: 'Entegrasyonlar',
    summary: 'Kasa satışlarını dosyayla ya da otomatik gönderimle alın.',
    permission: 'SALES_MANAGE',
    steps: [
      { target: TITLE, title: 'İki yol', text: 'Kasadan indirdiğiniz CSV ya da Excel dosyasını yüklersiniz ya da kasa yazılımı satışları otomatik gönderir.' },
      { target: PRIMARY, optional: true, title: 'Kaynak ekleyin', text: 'Yeni kaynak ile türünü seçin. Dosyada sütunları bir kez eşlersiniz, sonraki dosyalar aynı eşlemeyle okunur.' },
      { target: anchor('c-satis-kaynak-liste'), optional: true, title: 'Kaynak kartları', text: 'Dosya kaynağında Dosya yükle ve Yükleme geçmişi, otomatik kaynakta Anahtar oluştur bulunur. Son 24 saatin gönderimleri kartta görünür.' },
    ],
  },
];

const PERSONEL: TourDef[] = [
  {
    key: 'c-belge-takibi',
    title: 'Belge takibi',
    path: '/panel/belgeler',
    section: 'Personel',
    summary: 'Süresi dolan ve eksik belgeleri yakalayın.',
    permission: 'PERSONNEL_VIEW',
    steps: [
      { target: anchor('c-belge-sekme'), title: 'Belgeler ve türler', text: 'Belge türleri sekmesinde hangi belgelerin takip edileceğini tanımlayın.' },
      { target: anchor('c-belge-ozet'), optional: true, title: 'Durum özeti', text: 'Süresi dolan, yaklaşan, eksik zorunlu ve geçerli belge sayıları. Süresi yaklaşan ve dolan belgeler için bildirim gider.' },
      { target: anchor('c-belge-suzgec'), optional: true, title: 'Süzün', text: 'Durum, belge türü ya da kişi adıyla süzün; listeyi CSV olarak indirin.' },
    ],
  },
  {
    key: 'c-vardiya-sablonlari',
    title: 'Vardiya şablonları',
    path: '/panel/vardiya-sablonlari',
    section: 'Personel',
    summary: 'Haftalık düzeni bir kez kurun, her hafta uygulayın.',
    permission: 'SHIFT_MANAGE',
    steps: [
      { target: TITLE, title: 'Şablonlar', text: 'Haftalık düzeni bir kez kurun, Vardiya planı sayfasından istediğiniz haftaya uygulayın.' },
      { target: PRIMARY, optional: true, title: 'Şablon ekleyin', text: 'Örneğin normal hafta ve yoğun hafta için iki şablon kurun.' },
      { target: anchor('c-sablon-gecmis'), optional: true, title: 'Geçmişten üretin', text: 'Daha önce planlanmış haftalardan şablon üretin.' },
      { target: anchor('c-sablon-liste'), optional: true, title: 'Şablon özetleri', text: 'Her şablonda vardiya sayısı, toplam saat ve açık vardiya sayısı görünür.' },
    ],
  },
  {
    key: 'c-fazla-mesai',
    title: 'Fazla mesai',
    path: '/panel/fazla-mesai',
    section: 'Personel',
    summary: 'Fazla mesaileri inceleyin, onaylayın ya da reddedin.',
    permission: 'ATTENDANCE_MANAGE',
    steps: [
      { target: TITLE, title: 'Fazla mesai', text: 'Geç çıkıştan doğan ve sonradan bildirilen fazla mesailer. Onaylanan süre puantaja ayrı sütunda yansır.' },
      { target: anchor('c-fazla-mesai-donem'), title: 'Dönem', text: 'Hazır aralık seçin; tarih, durum ve kişi adıyla daraltın.' },
      { target: anchor('c-fazla-mesai-ozet'), optional: true, title: 'Özet ve karar', text: 'Onay bekleyen ve onaylanan süreler üstte. Kayıtları seçip toplu onaylayabilir ya da reddedebilirsiniz.' },
      { target: anchor('c-fazla-mesai-ekle'), optional: true, title: 'Elle ekleyin', text: 'Bildirilmemiş fazla mesaiyi Fazla mesai ekle ile girin.' },
    ],
  },
  {
    key: 'c-personel-maliyeti',
    title: 'Personel maliyeti',
    path: '/panel/personel-maliyeti',
    section: 'Personel',
    summary: 'Haftalık ya da aylık maliyeti şube ve kişi kırılımıyla görün.',
    permission: 'PAYROLL_VIEW',
    steps: [
      { target: anchor('c-maliyet-suzgec'), title: 'Dönem', text: 'Haftalık ya da aylık görünümü ve tarih aralığını seçin; işletme ve şubeyle daraltın.' },
      { title: 'Hesap nasıl yapılır', text: 'Maliyet giriş-çıkış kayıtlarından ve girilen ücretlerden hesaplanır. Ücreti girilmemiş kişiler uyarıda listelenir.' },
      { target: TABLE, optional: true, title: 'Kırılımlar', text: 'Dönemlere, şubelere ve kişilere göre tablolar.' },
      { target: anchor('c-maliyet-indir'), title: 'İndirin', text: 'Şubelere ya da kişilere göre CSV indirin.' },
    ],
  },
  {
    key: 'c-prim',
    title: 'Prim ve hedef',
    path: '/panel/prim',
    section: 'Personel',
    summary: 'Kademeli satış primi ya da puan ve ödül planı kurun.',
    permission: 'BONUS_MANAGE',
    steps: [
      { target: PRIMARY, optional: true, title: 'Plan kurun', text: 'Yeni plan ile kademeli hedef primi ya da puan ve ödül planı seçin.' },
      { target: TABS, optional: true, title: 'Plan durumu', text: 'Aktif, geçmiş ve silinen planlar arasında geçin.' },
      { target: anchor('c-prim-planlar'), optional: true, title: 'Planı açın', text: 'Plan kartına basınca ayrıntısı açılır. Personel kendi ilerlemesini telefonundan görür.' },
    ],
  },
  {
    key: 'c-duyurular',
    title: 'Duyurular',
    path: '/panel/duyurular',
    section: 'Personel',
    summary: 'Ekibe duyuru gönderin, kimin okuduğunu görün.',
    permission: 'ANNOUNCEMENT_MANAGE',
    steps: [
      { target: PRIMARY, title: 'Duyuru yazın', text: 'Herkese, seçtiğiniz kişilere ya da o gün vardiyası olanlara duyuru gönderin.' },
      { target: anchor('c-duyuru-sekme'), title: 'Sekmeler', text: 'Gönderilenler, zamanlanmış ve taslaklar; şablonlar, otomatik bildirimler ve arşiv.' },
      { target: TABLE, optional: true, title: 'Okunma', text: 'Bir duyuruyu açınca kimin okuduğunu görür, okumayanlara hatırlatırsınız.' },
    ],
  },
];

const YONETIM: TourDef[] = [
  {
    key: 'c-ayarlar',
    title: 'Ayarlar',
    path: '/panel/ayarlar',
    section: 'Yönetim',
    summary: 'Bütün ayarları tek yerden bulun.',
    steps: [
      { target: anchor('c-ayarlar-ara'), title: 'Ayar arayın', text: 'Bir ayarı adıyla ya da ne işe yaradığıyla arayın; ör. mola, logo, kesim saati.' },
      { target: TABS, optional: true, title: 'Gruplar', text: 'Arama yapmadan sekmelerle ayar gruplarında gezinin.' },
      { target: anchor('c-ayarlar-kartlar'), title: 'Ayar kartları', text: 'Her kart ayarın hangi düzeyde geçerli olduğunu gösterir. Aç ile ayarın sayfasına geçin.' },
      { target: anchor('c-ayarlar-son'), optional: true, title: 'Son değişiklikler', text: 'En son değişen ayarlar ve kimin değiştirdiği. Tamamı İşlem geçmişinde.' },
    ],
  },
  {
    key: 'c-isletmeler',
    title: 'İşletme bilgileri',
    path: '/panel/isletmeler',
    section: 'Yönetim',
    summary: 'İşletmenin adını, vergi ve iletişim bilgilerini tamamlayın.',
    permission: 'BUSINESS_VIEW',
    steps: [
      { target: TITLE, title: 'İşletme bilgileri', text: 'İşletmenin adı, vergi ve iletişim bilgileri burada. Birden çok işletmeniz varsa her birinin kendi şubeleri ve ekibi olur.' },
      { target: anchor('c-isletme-ozet'), optional: true, title: 'Fatura bilgisi', text: 'Fatura bilgisi kutusu e-Arşiv faturası için unvanı, vergi dairesi ya da numarası eksik olan işletmeleri gösterir.' },
      { target: anchor('c-isletme-kartlar'), optional: true, title: 'İşletme kartı', text: 'Kartın simgeleriyle logoyu, mola türlerini ve işletme bilgilerini düzenleyin.' },
    ],
  },
  {
    key: 'c-subeler',
    title: 'Şubeler',
    path: '/panel/subeler',
    section: 'Yönetim',
    summary: 'Şube ekleyin; adres, konum ve saatleri girin.',
    permission: 'BRANCH_VIEW',
    models: WITH_BRANCHES,
    steps: [
      { target: TITLE, title: 'Şubeler', text: 'Şubenin adresi ve konumu personelin giriş-çıkışında kullanılır.' },
      { target: PRIMARY, optional: true, title: 'Şube ekleyin', text: 'Şube ekle ile yeni şubenin adını, adresini ve konumunu girin.' },
      { target: anchor('c-sube-ara'), optional: true, title: 'Arayın', text: 'Şube çoksa adıyla arayın ve sıralayın.' },
      { target: anchor('c-sube-kartlar'), optional: true, title: 'Şube kartı', text: 'Kart simgeleriyle şubeyi düzenleyin, çalışma ve sessiz saatleri girin ya da arşivleyin.' },
    ],
  },
  {
    key: 'c-islem-gecmisi',
    title: 'İşlem geçmişi',
    path: '/panel/islem-gecmisi',
    section: 'Yönetim',
    summary: 'Kimin neyi ne zaman değiştirdiğini bulun.',
    permission: 'AUDIT_VIEW',
    steps: [
      { target: anchor('c-islem-gecmisi-suzgec'), title: 'Süzün', text: 'Kişi, eylem, kayıt türü, şube, tarih ya da adla süzün. Süzgeçler adreste kalır; bağlantıyı paylaşabilirsiniz.' },
      { target: TABLE, optional: true, title: 'Kayıtlar', text: 'Her satır zamanı, kişiyi, eylemi, kaydı ve şubeyi gösterir. Sonucu üstteki düğmelerle Excel ya da CSV olarak indirin.' },
    ],
  },
];

export const PART_C_TOURS: TourDef[] = [...SADAKAT, ...ABONELIK, ...RAPORLAR, ...QR, ...ENTEGRASYON, ...PERSONEL, ...YONETIM];
