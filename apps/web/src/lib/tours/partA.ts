/**
 * Rehber turları, A bölümü: "Menü" ve "POS ayarları". Yollar ve yetkiler
 * menü kayıtlarıyla (`pages/panel/pos/posNav.tsx`, `pos6Nav.tsx`) birebir aynıdır.
 */
import { POS6_PATHS } from '../../pages/pos/pos6Routes';
import { POS_PATHS } from '../posPanel';
import { anchor, PRIMARY, TITLE, type TourDef } from './types';

const M = 'POS_MANAGE' as const;
/** SectionCard başlığıyla bölüm seçicisi. */
const section = (title: string) => `main section[aria-label="${title}"]`;

const MENU_TOURS: TourDef[] = [
  {
    key: 'menu-satis-katalogu',
    title: 'Satış kataloğu',
    path: POS_PATHS.catalog,
    section: 'Menü',
    summary: 'Kategoriler, ürünler, KDV dahil fiyatlar ve toplu fiyat.',
    permission: M,
    steps: [
      { target: TITLE, title: 'Satış kataloğu', text: 'Satış ekranında görünen kategori, ürün ve fiyatlar burada. Fiyatlar KDV dahildir; şubeye göre ayrı fiyat verilebilir.' },
      { target: PRIMARY, optional: true, title: 'Ürün ekleyin', text: 'Ad, kategori, KDV dahil fiyat ve KDV grubu yeter. Çok ürününüz varsa "Kasadan gelen ürünleri içe al" ya da "Excel ile fiyat" düğmelerini kullanın.' },
      { target: anchor('menu-katalog-sekmeler'), optional: true, title: 'Üç görünüm', text: 'Ürünler listesi, yüzde ve yuvarlamayla toplu fiyat değişikliği ve kasiyerin göreceği satış ekranı görünümü arasında geçin.' },
      { target: anchor('menu-katalog-kategoriler'), optional: true, title: 'Kategoriler', text: 'Satış ekranında soldaki sırayla görünür. Bir kategoriye tıklayınca liste o kategoriye süzülür; alt kategori ve kopyalama da buradan.' },
      { target: anchor('menu-katalog-ara'), optional: true, title: 'Ürün arayın', text: 'Ad, kısa kod, barkod ya da kategoriyle arayın. Satıştakiler ile arşivdekiler arasında geçebilir, satırları seçip toplu işlem yapabilirsiniz.' },
    ],
  },
  {
    key: 'menu-secenekler',
    title: 'Seçenekler',
    path: POS_PATHS.options,
    section: 'Menü',
    summary: 'Seçim grupları, set menü bölümleri ve hazır notlar.',
    permission: M,
    steps: [
      { target: TITLE, title: 'Seçenekler', text: 'Ürün satılırken sorulan seçimler (boy, süt, pişme, ekstra), set menülerin bölümleri ve adisyona tek dokunuşla eklenen notlar burada.' },
      { target: anchor('menu-secenek-sekmeler'), optional: true, title: 'Üç tür', text: 'Seçim grupları, menü bölümleri ve hazır notlar ayrı sekmelerde. Bir grubu bir kez kurup istediğiniz ürüne bağlarsınız.' },
      { target: PRIMARY, optional: true, title: 'Seçim grubu ekleyin', text: 'Zorunlu grup seçilmeden ürün adisyona eklenmez. Seçenekleri stok kartından da ekleyebilirsiniz.' },
      { target: anchor('menu-secenek-grup-turu'), optional: true, title: 'Türe göre süzün', text: 'Zorunlu, isteğe bağlı ve porsiyon gruplarını ayrı görün. Grubun hangi ürünlerde kullanıldığı satırda yazar.' },
    ],
  },
  {
    key: 'menu-fiyat-versiyonlari',
    title: 'Fiyat versiyonları',
    path: '/panel/satis-ekrani/fiyat-versiyonlari',
    section: 'Menü',
    summary: 'Fiyat değişikliklerini taslakta toplayıp birlikte yayınlama.',
    permission: M,
    steps: [
      { target: TITLE, title: 'Fiyat versiyonları', text: 'Fiyat değişikliklerini bir taslakta toplayın; bütün şubelere birlikte, hemen ya da seçtiğiniz anda yayınlayın.' },
      { target: anchor('menu-fiyat-ayar'), optional: true, title: 'Versiyonla yayınlamayı açın', text: 'Açıkken ürün formunda, toplu fiyatta ve Excel ile girilen fiyat hemen geçmez, açık taslağa eklenir. Yeni ürünün ilk fiyatı ve KDV oranı yine hemen geçer.' },
      { target: PRIMARY, optional: true, title: 'Taslak açın', text: 'Yeni taslak açın ya da açık taslağa dönün. Taslakta etki analizine bakıp yayın zamanını seçersiniz.' },
      { target: anchor('menu-fiyat-durum'), optional: true, title: 'Duruma göre süzün', text: 'Taslak, zamanlanmış ve yayınlanmış versiyonları ayrı görün. Listede kalem sayısı, zaman ve hazırlayan kişi yazar.' },
    ],
  },
  {
    key: 'menu-tukenen-urunler',
    title: 'Tükenen ürünler',
    path: POS_PATHS.stockOuts,
    section: 'Menü',
    summary: 'Ürün ve seçenekleri şubede satışa kapatma ve açma.',
    permission: M,
    steps: [
      { target: TITLE, title: 'Tükenen ürünler', text: 'Biten ürün ya da seçeneği satışa kapatın; bütün terminallere hemen yansır. Kapatırken seçtiğiniz sebep malzeme ve tedarik sorunlarını görünür kılar.' },
      { target: anchor('menu-tukenen-gorunum'), optional: true, title: 'Şube ya da bütün şubeler', text: 'Birden çok şubeniz varsa bir şubeyle çalışın ya da bütün şubelerde kapalı olanları sebebe göre özetleyin.' },
      { target: anchor('menu-tukenen-tur'), optional: true, title: 'Ürünler ve seçenekler', text: 'Ürünleri ve seçenekleri ayrı sekmelerde yönetin; sekme adında kaç tanesinin kapalı olduğu yazar.' },
      { target: anchor('menu-tukenen-ara'), optional: true, title: 'Bulun ve kapatın', text: 'Arayın ya da yalnız satışa kapalıları gösterin. Satırdaki düğmeyle satışa kapatın, sebebi değiştirin ya da yeniden açın.' },
    ],
  },
];

const POS_TOURS: TourDef[] = [
  {
    key: 'pos-kurulum-ve-test',
    title: 'Kurulum ve test',
    path: POS_PATHS.setup,
    section: 'POS ayarları',
    summary: 'Şube kasasının hazır olup olmadığını adım adım kontrol etme.',
    permission: M,
    steps: [
      { target: TITLE, title: 'Kurulum ve test', text: 'Seçili şubenin kasa kurulumu adım adım burada. Sayfa yalnız kayıtlı ayarları okur; cihaz ya da sağlayıcı testi yapmaz.' },
      { target: anchor('pos-kurulum-durum'), optional: true, title: 'Temel ayarlar', text: 'Zorunlu ayarlardan kaçının tamam olduğu burada. "İlk eksiğe git" sizi eksik adıma götürür; ayar değiştirdikten sonra yeniden kontrol edin.' },
      { target: anchor('pos-kurulum-adimlar'), optional: true, title: 'Adımlar', text: 'İşletme, eski kasadan geçiş, menü, personel ve terminal, ödeme ve cihazlar, paket ve kurye, son olarak kasa provası. Tamamlanan adımda onay işareti görünür.' },
      { target: anchor('pos-kurulum-adim'), optional: true, title: 'Adımın ayrıntısı', text: 'Her kontrolün durumu ve açıklaması yazar. Altındaki düğmeler ayarın yapıldığı sayfayı açar.' },
    ],
  },
  {
    key: 'pos-odeme-yontemleri',
    title: 'Ödeme yöntemleri',
    path: POS_PATHS.paymentMethods,
    section: 'POS ayarları',
    summary: 'Satış ekranındaki ödeme düğmeleri ve kasa kapanış kalemleri.',
    permission: M,
    steps: [
      { target: TITLE, title: 'Ödeme yöntemleri', text: 'Satış ekranındaki ödeme düğmeleri burada. Her yöntem gün sonu kasa kapanışında bir kaleme sayılır.' },
      { target: PRIMARY, optional: true, title: 'Yöntem ekleyin', text: 'Ad, tür ve kasa kapanış kalemini seçin. Fiş çıktısı, çekmece, bahşiş, hızlı ödeme ve klavye kısayolu da yöntemin ayarlarındadır.' },
      { target: anchor('pos-odeme-hazir'), optional: true, title: 'Hazır yöntemler', text: 'Multinet, Sodexo ve Ödenmez yöntemlerini tek dokunuşla kurun.' },
      { target: anchor('pos-odeme-arac'), optional: true, title: 'Sıra ve arşiv', text: 'Düğmeler listedeki sırayla dizilir; tutamaçtan sürükleyerek sıralayın. Kullanmadığınız yöntemi arşive kaldırın.' },
    ],
  },
  {
    key: 'pos-ayarlar-ve-profiller',
    title: 'Ayarlar ve profiller',
    path: POS_PATHS.settings,
    section: 'POS ayarları',
    summary: 'İşletme geneli satış ekranı ayarları ve terminal profilleri.',
    permission: M,
    steps: [
      { target: TITLE, title: 'Ayarlar ve profiller', text: 'Satış ekranının işletme geneli davranışı ve terminal profilleri burada.' },
      { target: section('İşletme geneli'), optional: true, title: 'İşletme geneli', text: 'İşletme tipine göre hazır bir başlangıç uygulayın ya da ayarları tek tek değiştirin. Ayar arayabilir, yalnız bu düzeyde değişenleri görebilirsiniz.' },
      { target: section('Çevrimdışı satış'), optional: true, title: 'Çevrimdışı satış', text: 'İnternet kesildiğinde terminallerin satışa devam edip etmeyeceğini ve en uzun kesinti süresini seçin.' },
      { target: anchor('pos-ayar-hazir-profil'), optional: true, title: 'Terminal profilleri', text: 'Kasa, el terminali, mutfak ekranı gibi profiller terminalin rolünü ve işletmeden farklı ayarlarını taşır. Profili terminale Terminaller sayfasında atarsınız.' },
    ],
  },
  {
    key: 'pos-promosyonlar',
    title: 'Promosyonlar',
    path: POS_PATHS.promotions,
    section: 'POS ayarları',
    summary: 'Saatli, süreli ve ürüne bağlı indirimler.',
    permission: M,
    steps: [
      { target: TITLE, title: 'Promosyonlar', text: 'Saatli, süreli ve ürüne bağlı indirimler; otomatik, kasiyerin seçtiği ya da kupon kodlu. Kalemde hangi promosyonun neden uygulandığı görünür.' },
      { target: PRIMARY, optional: true, title: 'Promosyon ekleyin', text: 'Koşulları, ürünleri ve geçerlilik dönemini seçerek yeni promosyon kurun.' },
      { target: anchor('pos-promo-gorunum'), optional: true, title: 'Türe göre görün', text: 'Kampanyaları, Happy Hour kayıtlarını ve süreli indirimleri ayrı listeleyin.' },
      { target: section('Hazır şablonlar'), optional: true, title: 'Hazır şablonlar', text: 'Bir şablonla başlayın; ürünleri ve değerleri düzenleyip kaydedin. Listede üstteki promosyon önce değerlendirilir.' },
    ],
  },
  {
    key: 'pos-islem-kurallari',
    title: 'İşlem kuralları',
    path: POS_PATHS.opsRules,
    section: 'POS ayarları',
    summary: 'Servis ücreti, indirim türleri, sebepler, onay kuralları ve rol limitleri.',
    permission: M,
    steps: [
      { target: TITLE, title: 'İşlem kuralları', text: 'İkram, iptal, zayi, indirim ve fiyat değişikliğinin sebepleri ve hangi işlemin yönetici onayı istediği burada. Kurallar işletmenin bütün terminallerinde geçer.' },
      { target: anchor('pos-kural-sekmeler'), optional: true, title: 'Bölümler', text: 'Servis ücreti ve indirim, indirim türleri, sebepler, onay kuralları ve rol limitleri, ödeme ayarları ayrı sekmelerde.' },
      { target: section('Servis ücreti'), optional: true, title: 'Servis ücreti', text: 'Adisyona eklenen servis ücretini ayarlayın. Satış ekranında kaldırılması indirim gibi sebep ister ve onay kurallarına tabidir.' },
    ],
  },
  {
    key: 'pos-terminaller-ve-pinler',
    title: "Terminaller ve PIN'ler",
    path: POS_PATHS.terminals,
    section: 'POS ayarları',
    summary: 'Satış cihazlarını eşleme ve personel PIN durumları.',
    permission: M,
    steps: [
      { target: TITLE, title: "Terminaller ve PIN'ler", text: "Satış ekranının açık olduğu tablet ya da bilgisayarlar ve personelin terminalde kullandığı PIN'ler burada." },
      { target: PRIMARY, optional: true, title: 'Terminal ekleyin', text: 'Alacağınız kodu tablette satış ekranı adresini açıp girin; cihaz bu şubeye eşlenir.' },
      { target: anchor('pos-terminal-bu-cihaz'), optional: true, title: 'Bu cihaz', text: 'Bu bilgisayarda satış yapacaksanız kod gerekmez; bu düğmeyle tarayıcıyı terminal yapın.' },
      { target: section('Terminaller'), optional: true, title: 'Terminal listesi', text: 'Şubenin terminalleri burada. Yeni eşleme kodu alabilir, adını değiştirebilir, profil atayabilir ya da terminali kaldırabilirsiniz.' },
      { target: anchor('pos-terminal-pinler'), optional: true, title: "Personel PIN'leri", text: `Satış yetkisi olan kişilerin PIN durumu. Herkes kendi PIN'ini "PIN'im" sayfasından da belirleyebilir.` },
    ],
  },
  {
    key: 'pos-okc-ve-satis-belgeleri',
    title: 'ÖKC ve satış belgeleri',
    path: '/panel/satis-ekrani/mali',
    section: 'POS ayarları',
    summary: 'ÖKC cihazları, TSM, KDV grupları, belgeler ve eşleme.',
    permission: M,
    steps: [
      { target: TITLE, title: 'ÖKC ve satış belgeleri', text: 'Şubenin yazar kasa (ÖKC) cihazları ve satış belgeleri burada. Sayfa deneme ortamında çalışır; resmi belge düzenlenmez.' },
      { target: anchor('pos-mali-durum'), optional: true, title: 'Durum', text: 'Kaç cihazın bağlı olduğu ve kaç fişin henüz eşlenmediği bir bakışta görünür.' },
      { target: anchor('pos-mali-sekmeler'), optional: true, title: 'Bölümler', text: 'Cihazlar, TSM, KDV grupları, belgeler, muhasebe aktarımı ve entegrasyonsuz kapanan adisyonların eşlenmesi ayrı sekmelerde.' },
    ],
  },
  {
    key: 'pos-yazicilar-ve-mutfak-ekranlari',
    title: 'Yazıcılar ve mutfak ekranları',
    path: POS6_PATHS.printers,
    section: 'POS ayarları',
    summary: 'Şubenin yazıcıları, mutfak ekranları ve terminale göre baskı.',
    permission: M,
    steps: [
      { target: TITLE, title: 'Yazıcılar ve mutfak ekranları', text: 'Seçili şubenin yazıcıları ve mutfak ekranları burada.' },
      { target: anchor('pos-yazici-yeni'), optional: true, title: 'Cihaz ekleyin', text: 'Yazıcı ya da mutfak ekranı seçin; yazıcıda tip, bağlantı (ağ, USB), sütun, kopya ve yedek yazıcıyı belirleyin.' },
      { target: anchor('pos-yazici-terminal'), optional: true, title: 'Terminale göre baskı', text: 'Her terminalin fiş yazıcısını ve yazdırma köprüsünü seçin; seçmezseniz şube varsayılanı kullanılır.' },
      { target: anchor('pos-yazici-liste'), optional: true, title: 'Cihazlar', text: 'Son basım ve son hata satırda yazar. Deneme çıktısı alın, varsayılan yapın ya da sürükleyerek sıralayın.' },
    ],
  },
  {
    key: 'pos-mutfak-istasyonlari',
    title: 'Mutfak istasyonları',
    path: POS6_PATHS.stations,
    section: 'POS ayarları',
    summary: 'İstasyonlar ve ürünlerin hangi istasyona gideceği.',
    permission: M,
    steps: [
      { target: TITLE, title: 'Mutfak istasyonları', text: 'Siparişin mutfakta hangi istasyona düşeceği burada belirlenir. Ürünün kendi yönlendirmesi yoksa kategorisininki geçer.' },
      { target: anchor('pos-istasyon-hazir'), optional: true, title: 'Hazır setler', text: 'Kafe, restoran ya da bar setini tek düğmeyle kurun; kurulu istasyonları buradan düzenleyin ya da arşivleyin.' },
      { target: anchor('pos-istasyon-yeni'), optional: true, title: 'İstasyon ekleyin', text: 'Ad, tür, hedef süre ve uyarı süresini girin.' },
      { target: anchor('pos-istasyon-yonlendirme'), optional: true, title: 'Yönlendirme', text: 'Bir ürün ya da kategori seçip istasyonlarını ve doğrudan yazıcılarını belirleyin. Kategoride öneri varsa tek dokunuşla uygulanır.' },
    ],
  },
  {
    key: 'pos-yazdirma-ayarlari',
    title: 'Yazdırma ayarları',
    path: POS6_PATHS.printSettings,
    section: 'POS ayarları',
    summary: 'Hangi olayda neyin nereye basılacağı.',
    permission: M,
    steps: [
      { target: TITLE, title: 'Yazdırma ayarları', text: 'Kurallar işletme genelinde geçer; ön izleme seçili şubenin yazıcılarını kullanır.' },
      { target: anchor('pos-yazdirma-hazir'), optional: true, title: 'Hazır senaryolar', text: 'Bir senaryo seçince mevcut kurallar o setle değişir; önce onay sorulur.' },
      { target: anchor('pos-yazdirma-tercih'), optional: true, title: 'İşletme tercihleri', text: 'Zil numarası, marş adları, deneme sınırı, yedeğe geçiş ve fiş kopyası burada.' },
      { target: anchor('pos-yazdirma-kurallar'), optional: true, title: 'Kurallar', text: 'Her kuralda olay, kanal, hedef ve kopya seçin. "Bu kural ne basar?" ile sonucu kaydetmeden görün.' },
    ],
  },
  {
    key: 'pos-fis-sablonlari',
    title: 'Fiş şablonları',
    path: POS6_PATHS.templates,
    section: 'POS ayarları',
    summary: 'Fiş türlerine göre şablonlar.',
    permission: M,
    steps: [
      { target: TITLE, title: 'Fiş şablonları', text: 'Fiş türlerine göre şablonlar burada. Şubeye özel şablon varsa işletme şablonundan önce kullanılır.' },
      { target: anchor('pos-sablon-tur'), optional: true, title: 'Şablon türü', text: 'Her türde yeni şablon açın, var olanı kopyalayın, düzenleyin ya da etkinleştirin. Etkin şablon silinemez.' },
    ],
  },
  {
    key: 'pos-numarator-ekranlari',
    title: 'Numaratör ekranları',
    path: POS6_PATHS.boards,
    section: 'POS ayarları',
    summary: 'Sipariş numaralarını TV ekranında gösterme.',
    permission: M,
    steps: [
      { target: TITLE, title: 'Numaratör ekranları', text: 'Müşteriler sipariş numarasını TV ekranından takip eder. Numaratör için şubede en az bir mutfak ekranı olmalı.' },
      { target: anchor('pos-numarator-liste'), optional: true, title: 'TV ekranları', text: 'Her ekranın son bağlantısı görünür. "Bağlantıyı göster" ile TV adresini alın; bağlantıyı yenilerseniz eski adres geçersiz olur.' },
      { target: anchor('pos-numarator-form'), optional: true, title: 'Ekran ekleyin', text: 'Ad, hazır kalma süresi, tema, ses, istasyon ve kanal seçin. Alttaki ön izleme ekranın nasıl görüneceğini gösterir.' },
    ],
  },
  {
    key: 'pos-musteri-ekrani-ve-slaytlar',
    title: 'Müşteri ekranı ve slaytlar',
    path: POS6_PATHS.displays,
    section: 'POS ayarları',
    summary: 'Kasadaki müşteri ekranı ve dönen slaytlar.',
    permission: M,
    steps: [
      { target: TITLE, title: 'Müşteri ekranı ve slaytlar', text: 'Kasanın arkasındaki müşteri ekranının tasarımı ve boşta dönen slaytlar burada.' },
      { target: anchor('pos-musteri-bagla'), optional: true, title: 'Kasaya bağlayın', text: 'Müşteri ekranı rolündeki terminali, adisyonunu göstereceği kasaya bağlayın.' },
      { target: anchor('pos-musteri-yeni-slayt'), optional: true, title: 'Slayt ekleyin', text: 'Görsel, video ya da ürün kartı seçin; süreyi ve isterseniz başlangıç ve bitiş zamanını girin.' },
      { target: anchor('pos-musteri-slaytlar'), optional: true, title: 'Slaytlar', text: 'Slaytlar bu sırayla döner; sürükleyerek sıralayın, kullanmadığınızı arşive kaldırın.' },
    ],
  },
];

export const PART_A_TOURS: TourDef[] = [...MENU_TOURS, ...POS_TOURS];
