/**
 * Satış ekranı grubundaki küçük yönetim sayfalarının turları: PIN'im,
 * yazdırma kuyruğu, ürün etiketleri, garson zilleri, mutfak raporu, çekmece
 * kaydı; QR menü grubundaki geri bildirim formları ve entegrasyonlardaki
 * muhasebe aktarımı.
 */
import { POS6_PATHS } from '../../pages/pos/pos6Routes';
import { POS_PATHS } from '../posPanel';
import { anchor, PRIMARY, TITLE, type TourDef } from './types';
import { tx } from '../../i18n';

export const PART_G_TOURS: TourDef[] = [
  {
    key: 'g-pinim', path: POS_PATHS.myPin, title: "PIN'im", section: tx('POS ayarları'),
    permission: 'POS_SELL',
    summary: tx('Satış ekranına girerken kullandığınız PIN\'i belirleyin ya da değiştirin.'),
    steps: [
      { target: TITLE, title: "PIN'im", text: tx('Satış ekranında adınıza dokunup bu PIN\'i girerek satış yaparsınız. PIN\'inizi kimseyle paylaşmayın.') },
      { target: anchor('g-pinim-durum'), optional: true, title: tx('PIN durumu'), text: tx('PIN belirlenmiş mi, kilitli mi burada yazar; son değişiklik ve son kullanım zamanı da görünür. PIN yoksa satış ekranına giremezsiniz.') },
      { target: PRIMARY, optional: true, title: tx('PIN belirleyin'), text: tx('4–6 rakamlı yeni PIN\'i girin. Kaydedince açık terminal oturumlarınız kapanır; yeni PIN\'le giriş yaparsınız. Hatalı denemelerle kilitlenen PIN de böyle açılır.') },
    ],
  },
  {
    key: 'g-yazdirma-kuyrugu', path: POS6_PATHS.printQueue, title: tx('Yazdırma kuyruğu'), section: tx('POS ayarları'),
    permission: 'POS_MANAGE',
    summary: tx('Yazıcılara giden işleri izleyin; hatalı işi yeniden deneyin, aktarın ya da iptal edin.'),
    steps: [
      { target: TITLE, title: tx('Yazdırma kuyruğu'), text: tx('Seçili şubede yazıcılara gönderilen fişler burada listelenir; liste birkaç saniyede bir kendiliğinden yenilenir.') },
      { target: anchor('g-yazdirma-kuyrugu-isler'), optional: true, title: tx('Son işler'), text: tx('Durum ve yazıcıya göre süzün. Her satırda kopya sayısı, yazıcı ve deneme sayısı yazar; "Fişi göster" ile içeriği ve deneme geçmişini açın.') },
      { title: tx('Hatalı işler'), text: tx('Açtığınız hatalı işi yeniden deneyebilir, başka yazıcıya aktarabilir ya da kuyruktan iptal edebilirsiniz. "Teslim belirsiz" işlerde fiş basılmış olabilir; önce çıktıyı kontrol edin, aynı siparişi tekrar göndermeyin.') },
    ],
  },
  {
    key: 'g-urun-etiketleri', path: POS6_PATHS.labels, title: tx('Barkod etiketleri'), section: tx('POS ayarları'),
    permission: 'POS_MANAGE',
    summary: tx('Barkod ve fiyat etiketlerini PDF olarak indirin ya da etiket yazıcısından basın.'),
    steps: [
      { target: TITLE, title: tx('Barkod etiketleri'), text: tx('Satış kataloğundaki ürünler için barkodlu fiyat etiketi hazırlayın.') },
      { target: anchor('g-urun-etiket-bolum'), optional: true, title: tx('Ölçü ve alanlar'), text: tx('A4 (3 × 8) ya da 60 × 40 mm ölçüsünü seçin; etikette ad, KDV dahil fiyat, birim fiyat ve barkodun görünüp görünmeyeceğini işaretleyin.') },
      { target: anchor('g-urun-etiket-degisen'), optional: true, title: tx('Ürünleri seçin'), text: tx('Fiyatı değişenleri tek düğmeyle seçin, ürün arayın ya da barkod listesi yapıştırın. Seçilen ürünlerin adedini satırdan değiştirin.') },
      { target: anchor('g-urun-etiket-pdf'), optional: true, title: tx('İndirin ya da yazdırın'), text: tx('PDF indirin ya da bir etiket yazıcısı seçip etkin şablonla yazdırın. Bir seferde en çok 500 ürün ve 1000 etiket seçilebilir.') },
    ],
  },
  {
    key: 'g-garson-zilleri', path: POS6_PATHS.callButtons, title: tx('Garson zilleri'), section: tx('Salon'),
    needsTables: true,
    permission: 'POS_MANAGE',
    summary: tx('Kablosuz çağrı düğmelerini masalara bağlayın.'),
    steps: [
      { target: TITLE, title: tx('Garson zilleri'), text: tx('Masadaki kablosuz düğmeye basılınca o masa için çağrı oluşur. Düğmeleri burada masalara bağlarsınız.') },
      { target: anchor('g-garson-zil-dugme'), optional: true, title: tx('Düğme ekleyin'), text: tx('Düğmenin kodunu yazın, isterseniz ad verin; masayı ve istek türünü seçip kaydedin. Kayıttan sonra kod değişmez.') },
      { target: anchor('g-garson-zil-masalar'), optional: true, title: tx('Masa bağlantıları'), text: tx('Bağlı düğmeler masa, kod ve son basış zamanıyla listelenir. Düzenleyin ya da arşivleyin; arşivdekileri görmek için kutuyu işaretleyin.') },
    ],
  },
  {
    key: 'g-mutfak-raporu', path: POS6_PATHS.kitchenReport, title: tx('Mutfak raporu'), section: tx('Raporlar'),
    permission: 'POS_MANAGE',
    summary: tx('Seçtiğiniz günlerde ürün ve istasyon hazırlama süreleri, garson çağrılarına yanıt.'),
    steps: [
      { target: TITLE, title: tx('Mutfak raporu'), text: tx('Seçili şubede hazır işaretlenen kalemlerin süreleri ve garson çağrıları.') },
      { target: anchor('g-mutfak-rapor-donem'), optional: true, title: tx('Dönem ve Excel'), text: tx('Günleri ya da hazır dönemi seçin; en fazla 92 gün. Excel dosyasında ürünler, istasyonlar ve çağrılar ayrı sayfalardadır.') },
      { target: anchor('g-mutfak-rapor-urunler'), optional: true, title: tx('Ürünler'), text: tx('Her ürünün kalem sayısı, ortalama ve en uzun hazırlama süresi (saniye) ve geciken kalem sayısı.') },
      { target: anchor('g-mutfak-rapor-istasyonlar'), optional: true, title: tx('İstasyonlar'), text: tx('Aynı ölçüler mutfak istasyonu bazında; yavaşlayan istasyonu buradan görürsünüz.') },
      { target: anchor('g-mutfak-rapor-cagrilar'), optional: true, title: tx('Garson çağrıları'), text: tx('Çağrı sayısı, yanıtlanan çağrı ve ortalama yanıt süresi; şube toplamı ve istek türüne göre.') },
    ],
  },
  {
    key: 'g-gelir-merkezleri', path: POS_PATHS.revenueCenters, title: tx('Gelir merkezleri'), section: tx('POS ayarları'),
    permission: 'POS_MANAGE',
    summary: tx('Bar, bahçe gibi satış yerlerinin gelirini ayrı izleme.'),
    steps: [
      { target: PRIMARY, optional: true, title: tx('Yeni gelir merkezi'), text: tx('Ad verip bu merkeze yazılacak salon bölümlerini ve cihazları seçin.') },
      { target: anchor('g-gelir-merkezleri'), optional: true, title: tx('Merkezler'), text: tx('Masadaki satış bölümün merkezine, masasız satış cihazın merkezine yazılır. Değişiklik yalnız yeni adisyonları etkiler.') },
    ],
  },
  {
    key: 'g-urun-onerileri', path: POS_PATHS.itemProposals, title: tx('Ürün önerileri'), section: tx('POS ayarları'),
    permission: 'POS_MANAGE',
    summary: tx('Şubenin merkeze ürün önermesi, merkezin onaylaması ya da reddetmesi.'),
    steps: [
      { target: PRIMARY, optional: true, title: tx('Ürün öner'), text: tx('Ürünün adını ve fiyatını yazıp merkeze gönderin. Onaylanana kadar ürün satışta görünmez.') },
      { target: anchor('g-urun-onerileri'), optional: true, title: tx('Öneriler'), text: tx('Merkez öneriyi düzeltip onaylar ya da sebep yazıp reddeder. Karar şubeye bildirilir.') },
    ],
  },
  {
    key: 'g-yemek-platformlari', path: POS_PATHS.deliveryPlatforms, title: tx('Yemek platformları'), section: tx('POS ayarları'),
    permission: 'POS_MANAGE', needsModule: 'CHANNELS',
    summary: tx('Bütün şubelerin platformlarını tek listeden açma, kapama, hazırlama süresini değiştirme ve gelmeyen siparişin nedenini bulma.'),
    steps: [
      { target: anchor('g-platform-ozet'), optional: true, title: tx('Bugünkü durum'), text: tx('Açık platformları, onay bekleyen siparişleri ve bugünkü tutarı burada görürsünüz.') },
      { target: anchor('g-platform-toplu'), optional: true, title: tx('Toplu değişiklik'), text: tx('Satırları seçip platformları açın, kapatın ya da hazırlama süresini değiştirin. Sonuç satır satır yazılır.') },
      { target: anchor('g-platform-bolumler'), optional: true, title: tx('Eşlemeler ve istek kaydı'), text: tx('Eşlemeler bölümünde platformdaki ürün kodlarını kendi ürünlerinize bağlayın. Sipariş gelmediyse istek kaydında platforma giden isteklerin saatine ve sonucuna bakın.') },
    ],
  },
  {
    key: 'g-nakit-siniri', path: POS_PATHS.cashLimits, title: tx('Nakit sınırı'), section: tx('POS ayarları'),
    anyOf: ['POS_MANAGE', 'POS_REPORTS_VIEW'],
    summary: tx('Tek işlemde alınan ve kasada biriken nakde sınır koyma, sınırı aşanları görme.'),
    steps: [
      { target: anchor('g-nakit-isletme'), optional: true, title: tx('İşletme geneli'), text: tx('Buradaki sınır, kendi sınırı olmayan bütün şubelerde geçer. Uyarabilir ya da nakit almayı engelleyebilir.') },
      { target: anchor('g-nakit-subeler'), optional: true, title: tx('Şubeler'), text: tx('Bir şubeye kendi sınırını verebilir ya da o şubede sınırı kapatabilirsiniz.') },
      { target: anchor('g-nakit-asim'), optional: true, title: tx('Sınırı aşan nakit'), text: tx('Uyarıya rağmen ya da bağlantı yokken sınırın üstünde alınan nakit burada listelenir.') },
    ],
  },
  {
    key: 'g-cekmece-kaydi', path: POS6_PATHS.drawerLog, title: tx('Çekmece kaydı'), section: tx('Raporlar'),
    permission: 'POS_MANAGE',
    summary: tx('Kasa çekmecesinin açılma kayıtları'),
    steps: [
      { target: TITLE, title: tx('Çekmece kaydı'), text: tx('Şubeyi, tarih aralığını ve açılış nedenini seçerek çekmece kayıtlarını inceleyin.') },
      { target: anchor('g-cekmece-kaydi-liste'), optional: true, title: tx('Açılışlar'), text: tx('Başlıkta satışsız açılış sayısı, altında toplam istek, açılış ve hata yazar. Her satırda terminal, personel, neden, not ve sonuç görünür.') },
    ],
  },
  {
    key: 'g-geri-bildirim-formlari', path: '/panel/satis-ekrani/paket/formlar', title: tx('Geri bildirim formları'), section: tx('QR ve müşteri'),
    permission: 'POS_MANAGE', needsModule: 'POS',
    summary: tx('QR menüde misafire gösterilen geri bildirim formunu hazırlayın ve sonuçlarını izleyin.'),
    steps: [
      { target: anchor('c-paket-bolumler'), title: tx('Geri bildirim formları'), text: tx('Paket ve QR yönetiminin bir bölümüdür. Formlar şube şube tutulur; şubeyi üstten seçin.') },
      { target: anchor('g-geri-bildirim-etkin'), optional: true, title: tx('Misafire gösterilen form'), text: tx('Misafir QR menüde şubenin tek etkin formunu görür. Etkin form yoksa standart form (yıldız, ruh hali, tavsiye, yorum) gösterilir.') },
      { target: anchor('g-geri-bildirim-yeni'), optional: true, title: tx('Yeni form'), text: tx('Form adını ve karşılama metnini yazın; yıldız, evet/hayır, çoktan seçmeli ya da kısa metin soruları ekleyip sıralayın. Çeviriler isteğe bağlıdır.') },
      { target: anchor('g-geri-bildirim-liste'), optional: true, title: tx('Yayınlayın ve sonuçları görün'), text: tx('"Misafire aç" ile formu yayınlayın. "Sonuçlar" soru bazlı özeti tarih aralığıyla gösterir; özeti ve yanıtları dışa aktarabilirsiniz. Arşivlenen formun yanıtları korunur.') },
    ],
  },
  {
    key: 'g-muhasebe-aktarimi', path: '/panel/satis-ekrani/muhasebe-aktarimi', title: tx('Muhasebe aktarımı'), section: tx('Entegrasyonlar'),
    anyOf: ['POS_MANAGE', 'FINANCE_MANAGE'], needsModule: 'POS',
    summary: tx('Kapalı adisyonların tahsilatlarını muhasebe programına kasa ve banka eşlemesiyle aktarın.'),
    steps: [
      { target: TITLE, title: tx('Muhasebe aktarımı'), text: tx('Kapalı adisyonların tahsilatları seçili şube için muhasebe programınıza aktarılır. Şimdilik yalnız deneme sağlayıcısıyla aktarım çalışır.') },
      { target: anchor('g-muhasebe-baglanti'), optional: true, title: tx('Bağlantı'), text: tx('Muhasebe programını seçin, API anahtarını ve aktarımın başlayacağı günü girip kaydedin. "Bağlantıyı sına" ile deneyin; saatlik otomatik aktarımı buradan açın.') },
      { target: anchor('g-muhasebe-esleme'), optional: true, title: tx('Ödeme yöntemi eşlemesi'), text: tx('Her ödeme yöntemine aktarım tipi ve kasa ya da banka hesap kodu verin. Eşlenmemiş yöntemle ödenen adisyonlar aktarılmaz.') },
      { target: anchor('g-muhasebe-aktarim'), optional: true, title: tx('Aktarım'), text: tx('Aktarılacakları önizleyin, "Şimdi aktar" ile elle gönderin. Aktarılan ve başarısız sayıları ile aktarım günlüğü burada.') },
    ],
  },
];
