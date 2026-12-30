/**
 * Menü sayfalarının tek satırlık açıklamaları. Komut paletinde sayfa adının
 * altında, menü içi süzgeçte ve simge şeridinde ipucu olarak görünür.
 *
 * Neden ayrı dosya: menü satırları (`NAV_GROUPS`) birçok ekip tarafından
 * düzenleniyor; açıklamayı her satıra yazmak aynı satırlarda çakışma
 * çıkarırdı. Yeni sayfa ekleyen ekip ister menü satırına `desc` yazar, ister
 * buraya tek satır ekler. Menü satırındaki `desc` buradakini geçersiz kılar.
 */
import { t, tx } from '../i18n';
import { AI_PATH } from './ai';
import { EBELGE_PATHS } from './ebelge';
import { INSPECTION_PATHS } from './inspections';
import { LOYALTY_PATHS } from './loyalty';
import { MODULES_PATH } from './modules';
import { POS_PATHS } from './posPanel';
import { STOCK_PATHS } from './stock';
import { STOCK2_PATHS } from './stock2';
import { POS6_PATHS } from '../pages/pos/pos6Routes';

export const NAV_DESCRIPTIONS: Record<string, string> = {
  // Genel
  '/panel': 'Bugünün özeti: ciro, ekip, bekleyen işler ve uyarılar',
  '/panel/onaylar': 'İzin, vardiya ve mesai onaylarını tek yerden verin',
  '/panel/akis': 'Hesapta kimin ne zaman ne yaptığının akışı',
  '/panel/bildirimler': 'Bütün bildirimler; toplu okundu ve toplu silme',

  // Satış ve kasa
  '/panel/satislar': 'Günlük satış toplamları, şube ve kanal kırılımıyla',
  '/panel/fisler': 'Adisyon ve fişleri bulun, ayrıntısını ve ödemesini görün',
  '/panel/satis-raporlari': 'Ürün, kategori, saat, personel ve kanal bazında satış raporları',
  '/panel/satis-kaynaklari': 'Satış verisinin geldiği kasa ve platform bağlantıları',
  '/panel/kasa-merkezi': 'Kasa yazılımı ve cihaz bağlantılarının durumu',
  '/panel/sayim': 'Gün sonu kasa sayımı ve farkların kaydı',

  // Satış ekranı
  [POS_PATHS.screen]: 'Satış ekranını yeni sekmede açın',
  [POS_PATHS.setup]: 'Satış ekranı kurulum adımları ve bağlantı testleri',
  [POS_PATHS.catalog]: 'Satılan ürünler, fiyatlar, kategoriler ve KDV',
  [POS_PATHS.itemProposals]: 'Şubelerin merkeze önerdiği ürünler ve kararlar',
  [POS_PATHS.options]: 'Porsiyon, ekstra ve set menü seçim grupları',
  [POS_PATHS.paymentMethods]: 'Nakit, kart, yemek kartı ve hızlı ödeme tuşları',
  [POS_PATHS.revenueCenters]: 'Bar, bahçe gibi geliri ayrı izlenen satış yerleri',
  [POS_PATHS.floor]: 'Salon bölümleri, masalar ve yerleşim planı',
  [POS_PATHS.stockOuts]: 'Tükenen ürünleri satışa kapatın ya da yeniden açın',
  '/panel/satis-ekrani/fiyat-listeleri': 'Şubeye, salon bölümüne ya da sipariş türüne ayrı fiyat',
  '/panel/satis-ekrani/fiyat-versiyonlari': 'Fiyat değişikliklerini taslakla hazırlayıp zamanlayın',
  [POS_PATHS.settings]: 'Terminal profilleri, ekran ve klavye ayarları',
  [POS_PATHS.promotions]: 'Saatli indirimler ve "x al y öde" kampanyaları',
  [POS_PATHS.itemPackages]: 'Baştan ödenen "10 kahve" gibi paketler ve kalan haklar',
  [POS_PATHS.opsRules]: 'İkram, iptal, zayi ve indirim için sebep ve onay kuralları',
  '/panel/satis-ekrani/onaylar': 'Satış ekranından gelen onay isteklerini yanıtlayın',
  '/panel/satis-ekrani/kasa': 'Kasa vardiyaları, X/Z raporu ve gün sonu',
  [POS_PATHS.opsLog]: 'İkram, iptal, indirim ve fiyat değişikliği kayıtları',
  [POS_PATHS.approvals]: 'Verilmiş yönetici onaylarının geçmişi',
  '/panel/satis-ekrani/paket/siparisler': 'Gel al ve paket servis siparişleri',
  '/panel/satis-ekrani/paket/mutabakat': 'Platform siparişleriyle kasa kayıtlarını karşılaştırın',
  [POS_PATHS.deliveryPlatforms]: 'Bütün şubelerin platformlarını tek yerden açıp kapatın',
  '/panel/satis-ekrani/paket/ayarlar': 'Teslimat platformu ve kurye bağlantıları',
  '/panel/satis-ekrani/paket/bolgeler': 'Mahalleye göre teslimat ücreti ve en az sepet',
  '/panel/satis-ekrani/paket/kuryeler': 'Kurye başına teslimat, nakit, kart ve süre',
  '/panel/satis-ekrani/paket/fiyatlar': 'Kanal başına ürün fiyatları',
  '/panel/satis-ekrani/paket/menu': 'Masa QR kodları ve mobil menü',
  '/panel/satis-ekrani/rezervasyonlar': 'Günün rezervasyonları, bekleme listesi ve misafir kartları',
  '/panel/satis-ekrani/sikayetler': 'Müşteri şikâyetleri ve geri bildirimler',
  [POS_PATHS.cashLimits]: 'Tek işlemde alınan ve kasada biriken nakde sınır',
  [POS_PATHS.paymentReports]: 'Ödemeler, günlük hesap, iade, bahşiş ve kasa farkı',
  '/panel/sadakat/kasa': 'Kasada sadakat kartı, ödül ve puan kullanımı',
  [POS_PATHS.staffPoints]: 'Personelin puanla alabileceği ürünler',
  [POS_PATHS.staffWallets]: 'Personel puan cüzdanları ve günlük yüklemeler',
  [POS_PATHS.terminals]: 'Tablet ve kasa eşlemeleri, kasiyer PIN kodları',
  [POS_PATHS.myPin]: 'Satış ekranına giriş PIN kodunuz',
  '/panel/satis-ekrani/mali': 'ÖKC, e-Arşiv ve e-Adisyon belgeleri',
  [POS6_PATHS.printers]: 'Yazıcılar ve mutfak ekranlarının bağlantısı',
  [POS6_PATHS.stations]: 'Hangi ürünün hangi mutfak istasyonuna gideceği',
  [POS6_PATHS.printSettings]: 'Fiş, adisyon ve mutfak çıktısı ayarları',
  [POS6_PATHS.templates]: 'Fiş ve adisyon şablonlarını düzenleyin',
  [POS6_PATHS.printQueue]: 'Gönderilen ve bekleyen yazdırma işleri',
  [POS6_PATHS.wifi]: 'Misafire gösterilen ağ adları, şifreler ve karekod',
  [POS6_PATHS.boards]: 'Sipariş numarası ekranları',
  [POS6_PATHS.displays]: 'Müşteriye dönük ekran ve slaytlar',
  [POS6_PATHS.labels]: 'Ürün etiketi tasarımı ve basımı',
  [POS6_PATHS.callButtons]: 'Masadaki garson çağırma zilleri',
  [POS6_PATHS.kitchenReport]: 'Mutfakta hazırlama süreleri ve gecikmeler',
  [POS6_PATHS.drawerLog]: 'Kasa çekmecesinin açılma kayıtları',

  // Personel
  '/panel/kisiler': 'Personel kartları, roller ve davetler',
  '/panel/belgeler': 'Personel belgeleri ve süresi dolanlar',
  '/panel/egitim': 'Kurs, sınav, sertifika ve tamamlama raporu',
  '/panel/egitim?sekme=oturumlar': 'Yüz yüze oturum: davet, yoklama, sertifika',
  '/panel/egitim?sekme=ihtiyaclar': 'Eğitim ihtiyaçları ve şube özeti',
  '/panel/vardiya': 'Haftalık vardiya planı',
  '/panel/vardiya-sablonlari': 'Tekrar kullanılan vardiya kalıpları',
  '/panel/vardiya-talepleri': 'Değişim ve izin talepleri',
  '/panel/acik-vardiyalar': 'Personelin alabileceği boş vardiyalar',
  '/panel/planlama-ayarlari': 'Vardiya planlama kuralları',
  '/panel/giris-cikis': 'Giriş-çıkış kayıtları ve düzeltmeler',
  '/panel/fazla-mesai': 'Fazla mesai hesapları ve onayı',
  '/panel/mesai-kurallari': 'Mola, geç kalma ve mesai kuralları',
  '/panel/gec-kalanlar': 'Bugün geç kalan ya da gelmeyenler',
  '/panel/izinler': 'İzin talepleri, bakiyeler ve takvim',
  '/panel/gorevler': 'Personele atanan görevler ve kontrol listeleri',
  '/panel/vardiya-devri': 'Vardiyalar arasında bırakılan notlar ve bitmeyen işler',
  '/panel/personel-maliyeti': 'Dönem bazında personel maliyeti',
  '/panel/personel-odemeleri': 'Maaş, avans ve diğer personel ödemeleri',
  '/panel/tahmini-maas': 'Çalışılan saate göre tahmini maaş',
  '/panel/prim': 'Satış hedefleri ve prim hesapları',
  '/panel/prim-paylasimi': 'Prim havuzunu ekibe saate ya da role göre dağıtın',
  '/panel/belge-onaylari': 'Personelin okuyup onaylaması gereken belgeler',
  '/panel/duyurular': 'Ekibe duyuru gönderin',
  '/panel/hatirlatmalar': 'Zamanlanmış otomatik hatırlatmalar',

  // Muhasebe: gider ve kasa
  '/panel/finans/kasa-kapanisi': 'Günlük kasa kapanışı ve onayı',
  '/panel/finans/giderler': 'Gider kayıtları ve belgeleri',
  '/panel/finans/sabit-maliyetler': tx('Kira, abonelik gibi tekrarlayan giderler'),
  '/panel/finans/diger-odemeler': 'Fatura dışı ödemeler',
  '/panel/finans/elle-ciro': 'Kasa bağlantısı olmayan günler için ciro girişi',
  '/panel/finans/raporlar': 'Gider, kasa ve kârlılık raporları',
  '/panel/finans/ayarlar': 'Gider kategorileri ve kasa ayarları',

  // Muhasebe: cari ve fatura
  '/panel/finans/faturalar': 'Satış, alış, ödeme ve tahsilat belgeleri',
  '/panel/finans/faturalar?tur=satis': 'Kesilen gelir faturaları',
  '/panel/finans/faturalar?tur=alis': 'Tedarikçilerden gelen alış faturaları',
  '/panel/finans/tedarikciler': 'Tedarikçi cari hesapları ve bakiyeleri',
  '/panel/finans/musteri-isletmeler': 'Müşteri işletme cari hesapları',
  '/panel/finans/fatura-kalemleri': 'Fatura satırlarında ürün ve fiyat araması',
  [EBELGE_PATHS.incoming]: 'Gelen ve giden e-Fatura, e-Arşiv belgeleri',
  [EBELGE_PATHS.matches]: 'Fatura kalemlerini stok ürünleriyle eşleyin',
  [EBELGE_PATHS.batch]: 'Birden çok fatura belgesini birlikte okutun, onaylayın',
  '/panel/finans/kdv-raporlari': 'Dönemsel KDV özetleri',
  '/panel/finans/etiketler': tx('Gelir ve gider etiketleri'),

  // Muhasebe: satış kayıtları
  [`${POS_PATHS.paymentReports}?sekme=gunluk-hesap`]: 'Gün gün ödeme yöntemi toplamları',
  [`${POS_PATHS.paymentReports}?sekme=satilan-urunler`]: 'Adisyonlarda satılan ürün satırları',
  [`${POS_PATHS.paymentReports}?sekme=odemeler`]: 'Alınan bütün ödemeler ve eşleşme durumu',
  [`${POS_PATHS.paymentReports}?sekme=tutar-hatali`]: 'Ödemesi toplamla tutmayan adisyonlar',
  [`${POS_PATHS.paymentReports}?sekme=cari`]: 'Müşteri cari (veresiye) bakiyeleri',

  // Stok
  [STOCK_PATHS.overview]: 'Stok değeri, kritik ürünler ve son hareketler',
  [STOCK_PATHS.levels]: 'Ürün ve depo bazında güncel miktarlar',
  [STOCK_PATHS.entries]: 'Mal kabul ve stok girişleri',
  [STOCK_PATHS.wastes]: 'Zayi ve fire kayıtları',
  [STOCK_PATHS.products]: 'Stok ürün kartları, birimler ve seviyeler',
  [STOCK2_PATHS.counts]: 'Envanter sayımı ve sayım farkları',
  [STOCK2_PATHS.transfers]: 'Depolar ve şubeler arası transfer',
  [STOCK2_PATHS.recipes]: 'Ürün reçeteleri ve yarı mamuller',
  [STOCK2_PATHS.costs]: 'Reçeteden hesaplanan birim maliyetler',
  [STOCK2_PATHS.saleDeduction]: 'Satışta stoktan otomatik düşüm kuralları',
  [STOCK_PATHS.movements]: 'Bütün giriş, çıkış ve düzeltmeler',
  [STOCK2_PATHS.consumption]: 'Dönem tüketimi ve beklenen-gerçek farkı',
  [STOCK_PATHS.lots]: 'Parti, son kullanma tarihi ve geri çağırma',
  [STOCK_PATHS.settings]: tx('Depolar, birimler ve stok kategorileri'),

  // Sadakat
  [LOYALTY_PATHS.members]: 'Sadakat kartı sahipleri ve bakiyeleri',
  [LOYALTY_PATHS.program]: 'Puan, ödül ve seviye kuralları',
  [LOYALTY_PATHS.transactions]: tx('Puan kazanma ve harcama hareketleri'),
  [LOYALTY_PATHS.report]: 'Üye sayısı, geri dönüş ve harcama raporu',

  // Operasyon denetimi
  [INSPECTION_PATHS.list]: 'Yapılan ve planlanan şube denetimleri',
  [INSPECTION_PATHS.report]: 'Denetim puanları ve tekrar eden bulgular',
  [INSPECTION_PATHS.plan]: tx('Denetim takvimi ve atamalar'),
  [INSPECTION_PATHS.forms]: 'Denetim formları',
  [INSPECTION_PATHS.questions]: 'Formlarda kullanılan soru bankası',

  // Raporlar
  '/panel/raporlar': 'Bütün raporlar tek sayfada; dönem karşılaştırması',
  '/panel/raporlar/gelen': 'Size e-postayla gönderilen rapor dosyalarını indirin',
  '/panel/calisma-saatleri': 'Personel çalışma saatleri raporu',
  '/panel/puantaj': 'Aylık puantaj cetveli',
  '/panel/ik-karnesi': 'Devamsızlık, gecikme ve fazla mesai karnesi',

  // Yapay zekâ ve entegrasyonlar
  [AI_PATH]: 'İşletme verinize soru sorun, belge okutun',
  '/panel/ayarlar/api': 'API anahtarları ve dış uygulama bağlantıları',
  '/panel/market': 'Modül ve entegrasyon mağazası',
  '/panel/market/talepler': 'Şubelerden gelen modül talepleri',

  // Yönetim
  '/panel/ayarlar': 'Bütün ayarlar tek merkezde',
  '/panel/isletmeler': 'İşletme adı, adresi ve vergi bilgileri',
  '/panel/subeler': 'Şubeler ve şube ayarları',
  '/panel/sube-agi': 'Bölgeler, şube durumu, açılışlar, belgeler, lansman, toplu görev',
  '/panel/roller': 'Roller ve hangi rolün neyi yapabileceği',
  [MODULES_PATH]: 'Açık ve kapalı modüller',
  '/panel/abonelik': 'Paketiniz, faturalarınız ve ödeme bilgisi',
  '/panel/gizlilik': 'Verilerinizi indirin, gizlilik tercihleri',
  '/panel/islem-gecmisi': 'Hesaptaki değişikliklerin denetim kaydı',

  // Yardım ve destek
  '/panel/rehberler': 'Sayfa turları ve kurulum adımları',
  '/panel/yenilikler': 'Yeni özellikler ve değişiklikler',
  '/panel/yardim': 'Sık sorulan sorular ve yardım makaleleri',
  '/panel/destek': 'Destek ekibine talep açın, yanıtları izleyin',
  '/panel/oneriler': 'Ürün ekibine öneri yazın, durumunu izleyin',
  '/panel/sube-yazismalari': 'Genel merkez ile şube arasında okundu bilgili yazışma',
  '/panel/indirme': 'Kasa, personel ve telefon uygulamalarını indirin',
};

/**
 * Menü öğesinin açıklaması: satırdaki `desc`, yoksa bu dosyadaki. Seçili
 * panel diline çevrilir; açıklamalar Türkçe yazılır, sözlükte anahtardır.
 */
export function navDescription(item: { to: string; desc?: string }): string | undefined {
  const d = item.desc ?? NAV_DESCRIPTIONS[item.to];
  return d && t(d);
}
