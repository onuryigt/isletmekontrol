/**
 * Rehber turları, A bölümü: "Menü" ve "POS ayarları". Yollar ve yetkiler
 * menü kayıtlarıyla (`pages/panel/pos/posNav.tsx`, `pos6Nav.tsx`) birebir aynıdır.
 */
import { POS6_PATHS } from '../../pages/pos/pos6Routes';
import { POS_PATHS } from '../posPanel';
import { PRICE_LISTS_PATH } from '../posPriceLists';
import { anchor, PRIMARY, TITLE, type TourDef } from './types';
import { tx } from '../../i18n';

const M = 'POS_MANAGE' as const;
/** SectionCard başlığıyla bölüm seçicisi. */
const section = (title: string) => `main section[aria-label="${title}"]`;

const MENU_TOURS: TourDef[] = [
  {
    key: 'menu-satis-katalogu',
    title: tx('Satış kataloğu'),
    path: POS_PATHS.catalog,
    section: tx('Menü'),
    summary: tx('Kategoriler, ürünler, KDV dahil fiyatlar ve toplu fiyat.'),
    permission: M,
    steps: [
      { target: TITLE, title: tx('Satış kataloğu'), text: tx('Satış ekranında görünen kategori, ürün ve fiyatlar burada. Fiyatlar KDV dahildir; şubeye göre ayrı fiyat verilebilir.') },
      { target: PRIMARY, optional: true, title: tx('Ürün ekleyin'), text: tx('Ad, kategori, KDV dahil fiyat ve KDV grubu yeter. Çok ürününüz varsa "Kasadan gelen ürünleri içe al" ya da "Excel ile fiyat" düğmelerini kullanın.') },
      { target: anchor('menu-katalog-sekmeler'), optional: true, title: tx('Üç görünüm'), text: tx('Ürünler listesi, yüzde ve yuvarlamayla toplu fiyat değişikliği ve kasiyerin göreceği satış ekranı görünümü arasında geçin.') },
      { target: anchor('menu-katalog-kategoriler'), optional: true, title: tx('Kategoriler'), text: tx('Satış ekranında soldaki sırayla görünür. Bir kategoriye tıklayınca liste o kategoriye süzülür; alt kategori ve kopyalama da buradan.') },
      { target: anchor('menu-katalog-ara'), optional: true, title: tx('Ürün arayın'), text: tx('Ad, kısa kod, barkod ya da kategoriyle arayın. Satıştakiler ile arşivdekiler arasında geçebilir, satırları seçip toplu işlem yapabilirsiniz.') },
    ],
  },
  {
    key: 'menu-secenekler',
    title: tx('Seçenekler'),
    path: POS_PATHS.options,
    section: tx('Menü'),
    summary: tx('Seçim grupları, set menü bölümleri ve hazır notlar.'),
    permission: M,
    steps: [
      { target: TITLE, title: tx('Seçenekler'), text: tx('Ürün satılırken sorulan seçimler (boy, süt, pişme, ekstra), set menülerin bölümleri ve adisyona tek dokunuşla eklenen notlar burada.') },
      { target: anchor('menu-secenek-sekmeler'), optional: true, title: tx('Üç tür'), text: tx('Seçim grupları, menü bölümleri ve hazır notlar ayrı sekmelerde. Bir grubu bir kez kurup istediğiniz ürüne bağlarsınız.') },
      { target: PRIMARY, optional: true, title: tx('Seçim grubu ekleyin'), text: tx('Zorunlu grup seçilmeden ürün adisyona eklenmez. Seçenekleri stok kartından da ekleyebilirsiniz.') },
      { target: anchor('menu-secenek-grup-turu'), optional: true, title: tx('Türe göre süzün'), text: tx('Zorunlu, isteğe bağlı ve porsiyon gruplarını ayrı görün. Grubun hangi ürünlerde kullanıldığı satırda yazar.') },
    ],
  },
  {
    key: 'menu-fiyat-versiyonlari',
    title: tx('Fiyat versiyonları'),
    path: '/panel/satis-ekrani/fiyat-versiyonlari',
    section: tx('Menü'),
    summary: tx('Fiyat değişikliklerini taslakta toplayıp birlikte yayınlama.'),
    permission: M,
    steps: [
      { target: TITLE, title: tx('Fiyat versiyonları'), text: tx('Fiyat değişikliklerini bir taslakta toplayın; bütün şubelere birlikte, hemen ya da seçtiğiniz anda yayınlayın.') },
      { target: anchor('menu-fiyat-ayar'), optional: true, title: tx('Versiyonla yayınlamayı açın'), text: tx('Açıkken ürün formunda, toplu fiyatta ve Excel ile girilen fiyat hemen geçmez, açık taslağa eklenir. Yeni ürünün ilk fiyatı ve KDV oranı yine hemen geçer.') },
      { target: PRIMARY, optional: true, title: tx('Taslak açın'), text: tx('Yeni taslak açın ya da açık taslağa dönün. Taslakta etki analizine bakıp yayın zamanını seçersiniz.') },
      { target: anchor('menu-fiyat-durum'), optional: true, title: tx('Duruma göre süzün'), text: tx('Taslak, zamanlanmış ve yayınlanmış versiyonları ayrı görün. Listede kalem sayısı, zaman ve hazırlayan kişi yazar.') },
    ],
  },
  {
    key: 'menu-fiyat-listeleri',
    title: tx('Fiyat listeleri'),
    path: PRICE_LISTS_PATH,
    section: tx('Menü'),
    summary: tx('Şubeye, salon bölümüne ya da sipariş türüne ayrı fiyat.'),
    permission: M,
    steps: [
      { target: TITLE, title: tx('Fiyat listeleri'), text: tx('Listeye yalnız farklı olan fiyatları yazarsınız; kalan ürünler bugünkü fiyatıyla satılır.') },
      { target: PRIMARY, optional: true, title: tx('Liste açın'), text: tx('Listeye ad verin; isterseniz var olan bir listenin fiyatlarını kopyalayın.') },
      { target: anchor('menu-fiyat-listeleri'), optional: true, title: tx('Fiyatları yazın ve bağlayın'), text: tx('Listeyi açıp fiyatları yazın, sonra "Nerede geçerli?" ile şubeye, salon bölümüne ya da sipariş türüne bağlayın. Bağlı listede kaydettiğiniz fiyat hemen geçer.') },
    ],
  },
  {
    key: 'menu-tukenen-urunler',
    title: tx('Tükenen ürünler'),
    path: POS_PATHS.stockOuts,
    section: tx('Menü'),
    summary: tx('Ürün ve seçenekleri şubede satışa kapatma ve açma.'),
    permission: M,
    steps: [
      { target: TITLE, title: tx('Tükenen ürünler'), text: tx('Biten ürün ya da seçeneği satışa kapatın; bütün terminallere hemen yansır. Kapatırken seçtiğiniz sebep malzeme ve tedarik sorunlarını görünür kılar.') },
      { target: anchor('menu-tukenen-gorunum'), optional: true, title: tx('Şube ya da bütün şubeler'), text: tx('Birden çok şubeniz varsa bir şubeyle çalışın ya da bütün şubelerde kapalı olanları sebebe göre özetleyin.') },
      { target: anchor('menu-tukenen-tur'), optional: true, title: tx('Ürünler ve seçenekler'), text: tx('Ürünleri ve seçenekleri ayrı sekmelerde yönetin; sekme adında kaç tanesinin kapalı olduğu yazar.') },
      { target: anchor('menu-tukenen-ara'), optional: true, title: tx('Bulun ve kapatın'), text: tx('Arayın ya da yalnız satışa kapalıları gösterin. Satırdaki düğmeyle satışa kapatın, sebebi değiştirin ya da yeniden açın.') },
    ],
  },
];

const POS_TOURS: TourDef[] = [
  {
    key: 'pos-kurulum-ve-test',
    title: tx('Kurulum ve test'),
    path: POS_PATHS.setup,
    section: tx('POS ayarları'),
    summary: tx('Şube kasasının hazır olup olmadığını adım adım kontrol etme.'),
    permission: M,
    steps: [
      { target: TITLE, title: tx('Kurulum ve test'), text: tx('Seçili şubenin kasa kurulumu adım adım burada. Sayfa yalnız kayıtlı ayarları okur; cihaz ya da sağlayıcı testi yapmaz.') },
      { target: anchor('pos-kurulum-durum'), optional: true, title: tx('Temel ayarlar'), text: tx('Zorunlu ayarlardan kaçının tamam olduğu burada. "İlk eksiğe git" sizi eksik adıma götürür; ayar değiştirdikten sonra yeniden kontrol edin.') },
      { target: anchor('pos-kurulum-adimlar'), optional: true, title: tx('Adımlar'), text: tx('İşletme, eski kasadan geçiş, menü, personel ve terminal, ödeme ve cihazlar, paket ve kurye, son olarak kasa provası. Tamamlanan adımda onay işareti görünür.') },
      { target: anchor('pos-kurulum-adim'), optional: true, title: tx('Adımın ayrıntısı'), text: tx('Her kontrolün durumu ve açıklaması yazar. Altındaki düğmeler ayarın yapıldığı sayfayı açar.') },
    ],
  },
  {
    key: 'pos-odeme-yontemleri',
    title: tx('Ödeme yöntemleri'),
    path: POS_PATHS.paymentMethods,
    section: tx('POS ayarları'),
    summary: tx('Satış ekranındaki ödeme düğmeleri ve kasa kapanış kalemleri.'),
    permission: M,
    steps: [
      { target: TITLE, title: tx('Ödeme yöntemleri'), text: tx('Satış ekranındaki ödeme düğmeleri burada. Her yöntem gün sonu kasa kapanışında bir kaleme sayılır.') },
      { target: PRIMARY, optional: true, title: tx('Yöntem ekleyin'), text: tx('Ad, tür ve kasa kapanış kalemini seçin. Fiş çıktısı, çekmece, bahşiş, hızlı ödeme ve klavye kısayolu da yöntemin ayarlarındadır.') },
      { target: anchor('pos-odeme-hazir'), optional: true, title: tx('Hazır yöntemler'), text: tx('Multinet, Sodexo ve Ödenmez yöntemlerini tek dokunuşla kurun.') },
      { target: anchor('pos-odeme-arac'), optional: true, title: tx('Sıra ve arşiv'), text: tx('Düğmeler listedeki sırayla dizilir; tutamaçtan sürükleyerek sıralayın. Kullanmadığınız yöntemi arşive kaldırın.') },
    ],
  },
  {
    key: 'pos-ayarlar-ve-profiller',
    title: tx('Ayarlar ve profiller'),
    path: POS_PATHS.settings,
    section: tx('POS ayarları'),
    summary: tx('İşletme geneli satış ekranı ayarları ve terminal profilleri.'),
    permission: M,
    steps: [
      { target: TITLE, title: tx('Ayarlar ve profiller'), text: tx('Satış ekranının işletme geneli davranışı ve terminal profilleri burada.') },
      { target: section(tx('İşletme geneli')), optional: true, title: tx('İşletme geneli'), text: tx('İşletme tipine göre hazır bir başlangıç uygulayın ya da ayarları tek tek değiştirin. Ayar arayabilir, yalnız bu düzeyde değişenleri görebilirsiniz.') },
      { target: section(tx('Çevrimdışı satış')), optional: true, title: tx('Çevrimdışı satış'), text: tx('İnternet kesildiğinde terminallerin satışa devam edip etmeyeceğini ve en uzun kesinti süresini seçin.') },
      { target: anchor('pos-ayar-hazir-profil'), optional: true, title: tx('Terminal profilleri'), text: tx('Kasa, el terminali, mutfak ekranı gibi profiller terminalin rolünü ve işletmeden farklı ayarlarını taşır. Profili terminale Terminaller sayfasında atarsınız.') },
    ],
  },
  {
    key: 'pos-promosyonlar',
    title: tx('Promosyonlar'),
    path: POS_PATHS.promotions,
    section: tx('POS ayarları'),
    summary: tx('Saatli, süreli ve ürüne bağlı indirimler.'),
    permission: M,
    steps: [
      { target: TITLE, title: tx('Promosyonlar'), text: tx('Saatli, süreli ve ürüne bağlı indirimler; otomatik, kasiyerin seçtiği ya da kupon kodlu. Kalemde hangi promosyonun neden uygulandığı görünür.') },
      { target: PRIMARY, optional: true, title: tx('Promosyon ekleyin'), text: tx('Koşulları, ürünleri ve geçerlilik dönemini seçerek yeni promosyon kurun.') },
      { target: anchor('pos-promo-gorunum'), optional: true, title: tx('Türe göre görün'), text: tx('Kampanyaları, Happy Hour kayıtlarını ve süreli indirimleri ayrı listeleyin.') },
      { target: section(tx('Hazır şablonlar')), optional: true, title: tx('Hazır şablonlar'), text: tx('Bir şablonla başlayın; ürünleri ve değerleri düzenleyip kaydedin. Listede üstteki promosyon önce değerlendirilir.') },
    ],
  },
  {
    key: 'pos-urun-paketleri',
    title: tx('Ürün paketleri'),
    path: POS_PATHS.itemPackages,
    section: tx('POS ayarları'),
    summary: tx('Baştan ödenen paketler ve müşterilerin kalan hakları.'),
    permission: M,
    steps: [
      { target: TITLE, title: tx('Ürün paketleri'), text: tx('Müşteri paketi kasada bir kez öder, haklar üyeliğine yazılır. Sonraki gelişlerinde ürün paketinden düşer.') },
      { target: PRIMARY, optional: true, title: tx('Paket ekleyin'), text: tx('Satılan ürünü, paketle alınanları ve hak sayısını seçin; isterseniz süre ve günlük sınır koyun.') },
      { target: anchor('pos-urun-paketi-sekmeler'), optional: true, title: tx('Kalan haklar'), text: tx('Satılan paketler sekmesinde kimin kaç hakkı kaldığını görün, süreyi uzatın ya da paketi sonlandırın. Rapor sekmesi müşterilerde kalan hakkın parasını yazar.') },
    ],
  },
  {
    key: 'pos-islem-kurallari',
    title: tx('İşlem kuralları'),
    path: POS_PATHS.opsRules,
    section: tx('POS ayarları'),
    summary: tx('Servis ücreti, indirim türleri, sebepler, onay kuralları ve rol limitleri.'),
    permission: M,
    steps: [
      { target: TITLE, title: tx('İşlem kuralları'), text: tx('İkram, iptal, zayi, indirim ve fiyat değişikliğinin sebepleri ve hangi işlemin yönetici onayı istediği burada. Kurallar işletmenin bütün terminallerinde geçer.') },
      { target: anchor('pos-kural-sekmeler'), optional: true, title: tx('Bölümler'), text: tx('Servis ücreti ve indirim, indirim türleri, sebepler, onay kuralları ve rol limitleri, ödeme ayarları ayrı sekmelerde.') },
      { target: section(tx('Servis ücreti')), optional: true, title: tx('Servis ücreti'), text: tx('Adisyona eklenen servis ücretini ayarlayın. Satış ekranında kaldırılması indirim gibi sebep ister ve onay kurallarına tabidir.') },
    ],
  },
  {
    key: 'pos-terminaller-ve-pinler',
    title: tx('Terminaller ve PIN\'ler'),
    path: POS_PATHS.terminals,
    section: tx('POS ayarları'),
    summary: tx('Satış cihazlarını eşleme ve personel PIN durumları.'),
    permission: M,
    steps: [
      { target: TITLE, title: tx('Terminaller ve PIN\'ler'), text: tx('Satış ekranının açık olduğu tablet ya da bilgisayarlar ve personelin terminalde kullandığı PIN\'ler burada.') },
      { target: PRIMARY, optional: true, title: tx('Terminal ekleyin'), text: tx('Alacağınız kodu tablette satış ekranı adresini açıp girin; cihaz bu şubeye eşlenir.') },
      { target: anchor('pos-terminal-bu-cihaz'), optional: true, title: tx('Bu cihaz'), text: tx('Bu bilgisayarda satış yapacaksanız kod gerekmez; bu düğmeyle tarayıcıyı terminal yapın.') },
      { target: section('Terminaller'), optional: true, title: tx('Terminal listesi'), text: tx('Şubenin terminalleri burada. Yeni eşleme kodu alabilir, adını değiştirebilir, profil atayabilir ya da terminali kaldırabilirsiniz.') },
      { target: anchor('pos-terminal-pinler'), optional: true, title: tx('Personel PIN\'leri'), text: tx('Satış yetkisi olan kişilerin PIN durumu. Herkes kendi PIN\'ini "PIN\'im" sayfasından da belirleyebilir.') },
    ],
  },
  {
    key: 'pos-okc-ve-satis-belgeleri',
    title: tx('ÖKC ve satış belgeleri'),
    path: '/panel/satis-ekrani/mali',
    section: tx('POS ayarları'),
    summary: tx('ÖKC cihazları, TSM, KDV grupları, belgeler ve eşleme.'),
    permission: M,
    steps: [
      { target: TITLE, title: tx('ÖKC ve satış belgeleri'), text: tx('Şubenin yazar kasa (ÖKC) cihazları ve satış belgeleri burada. Sayfa deneme ortamında çalışır; resmi belge düzenlenmez.') },
      { target: anchor('pos-mali-durum'), optional: true, title: tx('Durum'), text: tx('Kaç cihazın bağlı olduğu ve kaç fişin henüz eşlenmediği bir bakışta görünür.') },
      { target: anchor('pos-mali-sekmeler'), optional: true, title: tx('Bölümler'), text: tx('Cihazlar, TSM, KDV grupları, belgeler, muhasebe aktarımı ve entegrasyonsuz kapanan adisyonların eşlenmesi ayrı sekmelerde.') },
    ],
  },
  {
    key: 'pos-yazicilar-ve-mutfak-ekranlari',
    title: tx('Yazıcılar ve mutfak ekranları'),
    path: POS6_PATHS.printers,
    section: tx('POS ayarları'),
    summary: tx('Şubenin yazıcıları, mutfak ekranları ve terminale göre baskı.'),
    permission: M,
    steps: [
      { target: TITLE, title: tx('Yazıcılar ve mutfak ekranları'), text: tx('Seçili şubenin yazıcıları ve mutfak ekranları burada.') },
      { target: anchor('pos-yazici-yeni'), optional: true, title: tx('Cihaz ekleyin'), text: tx('Yazıcı ya da mutfak ekranı seçin; yazıcıda tip, bağlantı (ağ, USB), sütun, kopya ve yedek yazıcıyı belirleyin.') },
      { target: anchor('pos-yazici-terminal'), optional: true, title: tx('Terminale göre baskı'), text: tx('Her terminalin fiş yazıcısını ve yazdırma köprüsünü seçin; seçmezseniz şube varsayılanı kullanılır.') },
      { target: anchor('pos-yazici-liste'), optional: true, title: tx('Cihazlar'), text: tx('Son basım ve son hata satırda yazar. Deneme çıktısı alın, varsayılan yapın ya da sürükleyerek sıralayın.') },
    ],
  },
  {
    key: 'pos-mutfak-istasyonlari',
    title: tx('Mutfak istasyonları'),
    path: POS6_PATHS.stations,
    section: tx('POS ayarları'),
    summary: tx('İstasyonlar ve ürünlerin hangi istasyona gideceği.'),
    permission: M,
    steps: [
      { target: TITLE, title: tx('Mutfak istasyonları'), text: tx('Siparişin mutfakta hangi istasyona düşeceği burada belirlenir. Ürünün kendi yönlendirmesi yoksa kategorisininki geçer.') },
      { target: anchor('pos-istasyon-hazir'), optional: true, title: tx('Hazır setler'), text: tx('Kafe, restoran ya da bar setini tek düğmeyle kurun; kurulu istasyonları buradan düzenleyin ya da arşivleyin.') },
      { target: anchor('pos-istasyon-yeni'), optional: true, title: tx('İstasyon ekleyin'), text: tx('Ad, tür, hedef süre ve uyarı süresini girin.') },
      { target: anchor('pos-istasyon-yonlendirme'), optional: true, title: tx('Yönlendirme'), text: tx('Bir ürün ya da kategori seçip istasyonlarını ve doğrudan yazıcılarını belirleyin. Kategoride öneri varsa tek dokunuşla uygulanır.') },
    ],
  },
  {
    key: 'pos-yazdirma-ayarlari',
    title: tx('Yazdırma ayarları'),
    path: POS6_PATHS.printSettings,
    section: tx('POS ayarları'),
    summary: tx('Hangi olayda neyin nereye basılacağı.'),
    permission: M,
    steps: [
      { target: TITLE, title: tx('Yazdırma ayarları'), text: tx('Kurallar işletme genelinde geçer; ön izleme seçili şubenin yazıcılarını kullanır.') },
      { target: anchor('pos-yazdirma-hazir'), optional: true, title: tx('Hazır senaryolar'), text: tx('Bir senaryo seçince mevcut kurallar o setle değişir; önce onay sorulur.') },
      { target: anchor('pos-yazdirma-tercih'), optional: true, title: tx('İşletme tercihleri'), text: tx('Zil numarası, marş adları, deneme sınırı, yedeğe geçiş ve fiş kopyası burada.') },
      { target: anchor('pos-yazdirma-kurallar'), optional: true, title: tx('Kurallar'), text: tx('Her kuralda olay, kanal, hedef ve kopya seçin. "Bu kural ne basar?" ile sonucu kaydetmeden görün.') },
    ],
  },
  {
    key: 'pos-wifi',
    title: tx('Wi-Fi bilgileri'),
    path: POS6_PATHS.wifi,
    section: tx('POS ayarları'),
    summary: tx('Misafire gösterilen ağ adları ve şifreler.'),
    permission: 'POS_WIFI',
    steps: [
      { target: TITLE, title: tx('Wi-Fi bilgileri'), text: tx('Buraya yazdığınız ağlar fişte ve müşteri ekranında görünür. QR menüde görünmesi için menü ayarında Wi-Fi karekodunu açın.') },
      { target: anchor('pos-wifi-liste'), optional: true, title: tx('Ağlar'), text: tx('Şifreyi gösterin, kopyalayın ya da misafirin telefonuyla okutacağı karekodu açın. Ağı düzenlemek ve silmek de buradan.') },
    ],
  },
  {
    key: 'pos-fis-sablonlari',
    title: tx('Fiş şablonları'),
    path: POS6_PATHS.templates,
    section: tx('POS ayarları'),
    summary: tx('Fiş türlerine göre şablonlar.'),
    permission: M,
    steps: [
      { target: TITLE, title: tx('Fiş şablonları'), text: tx('Fiş türlerine göre şablonlar burada. Şubeye özel şablon varsa işletme şablonundan önce kullanılır.') },
      { target: anchor('pos-sablon-tur'), optional: true, title: tx('Şablon türü'), text: tx('Her türde yeni şablon açın, var olanı kopyalayın, düzenleyin ya da etkinleştirin. Etkin şablon silinemez.') },
    ],
  },
  {
    key: 'pos-numarator-ekranlari',
    title: tx('Numaratör ekranları'),
    path: POS6_PATHS.boards,
    section: tx('POS ayarları'),
    summary: tx('Sipariş numaralarını TV ekranında gösterme.'),
    permission: M,
    steps: [
      { target: TITLE, title: tx('Numaratör ekranları'), text: tx('Müşteriler sipariş numarasını TV ekranından takip eder. Numaratör için şubede en az bir mutfak ekranı olmalı.') },
      { target: anchor('pos-numarator-liste'), optional: true, title: tx('TV ekranları'), text: tx('Her ekranın son bağlantısı görünür. "Bağlantıyı göster" ile TV adresini alın; bağlantıyı yenilerseniz eski adres geçersiz olur.') },
      { target: anchor('pos-numarator-form'), optional: true, title: tx('Ekran ekleyin'), text: tx('Ad, hazır kalma süresi, tema, ses, istasyon ve kanal seçin. Alttaki ön izleme ekranın nasıl görüneceğini gösterir.') },
    ],
  },
  {
    key: 'pos-musteri-ekrani-ve-slaytlar',
    title: tx('Müşteri ekranı ve slaytlar'),
    path: POS6_PATHS.displays,
    section: tx('POS ayarları'),
    summary: tx('Kasadaki müşteri ekranı ve dönen slaytlar.'),
    permission: M,
    steps: [
      { target: TITLE, title: tx('Müşteri ekranı ve slaytlar'), text: tx('Kasanın arkasındaki müşteri ekranının tasarımı ve boşta dönen slaytlar burada.') },
      { target: anchor('pos-musteri-bagla'), optional: true, title: tx('Kasaya bağlayın'), text: tx('Müşteri ekranı rolündeki terminali, adisyonunu göstereceği kasaya bağlayın.') },
      { target: anchor('pos-musteri-yeni-slayt'), optional: true, title: tx('Slayt ekleyin'), text: tx('Görsel, video ya da ürün kartı seçin; süreyi ve isterseniz başlangıç ve bitiş zamanını girin.') },
      { target: anchor('pos-musteri-slaytlar'), optional: true, title: tx('Slaytlar'), text: tx('Slaytlar bu sırayla döner; sürükleyerek sıralayın, kullanmadığınızı arşive kaldırın.') },
    ],
  },
];

export const PART_A_TOURS: TourDef[] = [...MENU_TOURS, ...POS_TOURS];
