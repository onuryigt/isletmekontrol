/**
 * Satış ekranı grubundaki küçük yönetim sayfalarının turları: PIN'im,
 * yazdırma kuyruğu, ürün etiketleri, garson zilleri, mutfak raporu, çekmece
 * kaydı; QR menü grubundaki geri bildirim formları ve entegrasyonlardaki
 * muhasebe aktarımı.
 */
import { POS6_PATHS } from '../../pages/pos/pos6Routes';
import { POS_PATHS } from '../posPanel';
import { anchor, PRIMARY, TITLE, type TourDef } from './types';

export const PART_G_TOURS: TourDef[] = [
  {
    key: 'g-pinim', path: POS_PATHS.myPin, title: "PIN'im", section: 'POS ayarları',
    permission: 'POS_SELL',
    summary: "Satış ekranına girerken kullandığınız PIN'i belirleyin ya da değiştirin.",
    steps: [
      { target: TITLE, title: "PIN'im", text: "Satış ekranında adınıza dokunup bu PIN'i girerek satış yaparsınız. PIN'inizi kimseyle paylaşmayın." },
      { target: anchor('g-pinim-durum'), optional: true, title: 'PIN durumu', text: 'PIN belirlenmiş mi, kilitli mi burada yazar; son değişiklik ve son kullanım zamanı da görünür. PIN yoksa satış ekranına giremezsiniz.' },
      { target: PRIMARY, optional: true, title: 'PIN belirleyin', text: "4–6 rakamlı yeni PIN'i girin. Kaydedince açık terminal oturumlarınız kapanır; yeni PIN'le giriş yaparsınız. Hatalı denemelerle kilitlenen PIN de böyle açılır." },
    ],
  },
  {
    key: 'g-yazdirma-kuyrugu', path: POS6_PATHS.printQueue, title: 'Yazdırma kuyruğu', section: 'POS ayarları',
    permission: 'POS_MANAGE',
    summary: 'Yazıcılara giden işleri izleyin; hatalı işi yeniden deneyin, aktarın ya da iptal edin.',
    steps: [
      { target: TITLE, title: 'Yazdırma kuyruğu', text: 'Seçili şubede yazıcılara gönderilen fişler burada listelenir; liste birkaç saniyede bir kendiliğinden yenilenir.' },
      { target: anchor('g-yazdirma-kuyrugu-isler'), optional: true, title: 'Son işler', text: 'Durum ve yazıcıya göre süzün. Her satırda kopya sayısı, yazıcı ve deneme sayısı yazar; "Fişi göster" ile içeriği ve deneme geçmişini açın.' },
      { title: 'Hatalı işler', text: 'Açtığınız hatalı işi yeniden deneyebilir, başka yazıcıya aktarabilir ya da kuyruktan iptal edebilirsiniz. "Teslim belirsiz" işlerde fiş basılmış olabilir; önce çıktıyı kontrol edin, aynı siparişi tekrar göndermeyin.' },
    ],
  },
  {
    key: 'g-urun-etiketleri', path: POS6_PATHS.labels, title: 'Ürün etiketleri', section: 'POS ayarları',
    permission: 'POS_MANAGE',
    summary: 'Barkod ve fiyat etiketlerini PDF olarak indirin ya da etiket yazıcısından basın.',
    steps: [
      { target: TITLE, title: 'Ürün etiketleri', text: 'Satış kataloğundaki ürünler için barkodlu fiyat etiketi hazırlayın.' },
      { target: anchor('g-urun-etiket-bolum'), optional: true, title: 'Ölçü ve alanlar', text: 'A4 (3 × 8) ya da 60 × 40 mm ölçüsünü seçin; etikette ad, KDV dahil fiyat, birim fiyat ve barkodun görünüp görünmeyeceğini işaretleyin.' },
      { target: anchor('g-urun-etiket-degisen'), optional: true, title: 'Ürünleri seçin', text: 'Fiyatı değişenleri tek düğmeyle seçin, ürün arayın ya da barkod listesi yapıştırın. Seçilen ürünlerin adedini satırdan değiştirin.' },
      { target: anchor('g-urun-etiket-pdf'), optional: true, title: 'İndirin ya da yazdırın', text: 'PDF indirin ya da bir etiket yazıcısı seçip etkin şablonla yazdırın. Bir seferde en çok 500 ürün ve 1000 etiket seçilebilir.' },
    ],
  },
  {
    key: 'g-garson-zilleri', path: POS6_PATHS.callButtons, title: 'Garson zilleri', section: 'Salon',
    permission: 'POS_MANAGE',
    summary: 'Kablosuz çağrı düğmelerini masalara bağlayın.',
    steps: [
      { target: TITLE, title: 'Garson zilleri', text: 'Masadaki kablosuz düğmeye basılınca o masa için çağrı oluşur. Düğmeleri burada masalara bağlarsınız.' },
      { target: anchor('g-garson-zil-dugme'), optional: true, title: 'Düğme ekleyin', text: 'Düğmenin kodunu yazın, isterseniz ad verin; masayı ve istek türünü seçip kaydedin. Kayıttan sonra kod değişmez.' },
      { target: anchor('g-garson-zil-masalar'), optional: true, title: 'Masa bağlantıları', text: 'Bağlı düğmeler masa, kod ve son basış zamanıyla listelenir. Düzenleyin ya da arşivleyin; arşivdekileri görmek için kutuyu işaretleyin.' },
    ],
  },
  {
    key: 'g-mutfak-raporu', path: POS6_PATHS.kitchenReport, title: 'Mutfak raporu', section: 'Raporlar',
    permission: 'POS_MANAGE',
    summary: 'Son yedi günde ürün ve istasyon hazırlama süreleri, garson çağrılarına yanıt.',
    steps: [
      { target: TITLE, title: 'Mutfak raporu', text: 'Seçili şubede son yedi günde hazır işaretlenen kalemlerin süreleri ve garson çağrıları.' },
      { target: anchor('g-mutfak-rapor-urunler'), optional: true, title: 'Ürünler', text: 'Her ürünün kalem sayısı, ortalama ve en uzun hazırlama süresi (saniye) ve geciken kalem sayısı.' },
      { target: anchor('g-mutfak-rapor-istasyonlar'), optional: true, title: 'İstasyonlar', text: 'Aynı ölçüler mutfak istasyonu bazında; yavaşlayan istasyonu buradan görürsünüz.' },
      { target: anchor('g-mutfak-rapor-cagrilar'), optional: true, title: 'Garson çağrıları', text: 'Çağrı sayısı, yanıtlanan çağrı ve ortalama yanıt süresi; şube toplamı ve istek türüne göre.' },
    ],
  },
  {
    key: 'g-cekmece-kaydi', path: POS6_PATHS.drawerLog, title: 'Çekmece kaydı', section: 'Raporlar',
    permission: 'POS_MANAGE',
    summary: 'Son 24 saatteki para çekmecesi açma istekleri ve satışsız açılışlar.',
    steps: [
      { target: TITLE, title: 'Çekmece kaydı', text: 'Seçili şubede son 24 saatte para çekmecesini açma istekleri listelenir.' },
      { target: anchor('g-cekmece-kaydi-liste'), optional: true, title: 'Açılışlar', text: 'Başlıkta satışsız açılış sayısı, altında toplam istek, açılış ve hata yazar. Her satırda terminal, personel, neden, not ve sonuç görünür.' },
    ],
  },
  {
    key: 'g-geri-bildirim-formlari', path: '/panel/satis-ekrani/paket/formlar', title: 'Geri bildirim formları', section: 'QR ve müşteri',
    permission: 'POS_MANAGE', needsModule: 'POS',
    summary: 'QR menüde misafire gösterilen geri bildirim formunu hazırlayın ve sonuçlarını izleyin.',
    steps: [
      { target: anchor('c-paket-bolumler'), title: 'Geri bildirim formları', text: 'Paket ve QR yönetiminin bir bölümüdür. Formlar şube şube tutulur; şubeyi üstten seçin.' },
      { target: anchor('g-geri-bildirim-etkin'), optional: true, title: 'Misafire gösterilen form', text: 'Misafir QR menüde şubenin tek etkin formunu görür. Etkin form yoksa standart form (yıldız, ruh hali, tavsiye, yorum) gösterilir.' },
      { target: anchor('g-geri-bildirim-yeni'), optional: true, title: 'Yeni form', text: 'Form adını ve karşılama metnini yazın; yıldız, evet/hayır, çoktan seçmeli ya da kısa metin soruları ekleyip sıralayın. Çeviriler isteğe bağlıdır.' },
      { target: anchor('g-geri-bildirim-liste'), optional: true, title: 'Yayınlayın ve sonuçları görün', text: '"Misafire aç" ile formu yayınlayın. "Sonuçlar" soru bazlı özeti tarih aralığıyla gösterir; özeti ve yanıtları dışa aktarabilirsiniz. Arşivlenen formun yanıtları korunur.' },
    ],
  },
  {
    key: 'g-muhasebe-aktarimi', path: '/panel/satis-ekrani/muhasebe-aktarimi', title: 'Muhasebe aktarımı', section: 'Entegrasyonlar',
    permission: 'POS_MANAGE', needsModule: 'POS',
    summary: 'Kapalı adisyonların tahsilatlarını muhasebe programına kasa ve banka eşlemesiyle aktarın.',
    steps: [
      { target: TITLE, title: 'Muhasebe aktarımı', text: 'Kapalı adisyonların tahsilatları seçili şube için muhasebe programınıza aktarılır. Şimdilik yalnız deneme sağlayıcısıyla aktarım çalışır.' },
      { target: anchor('g-muhasebe-baglanti'), optional: true, title: 'Bağlantı', text: 'Muhasebe programını seçin, API anahtarını ve aktarımın başlayacağı günü girip kaydedin. "Bağlantıyı sına" ile deneyin; saatlik otomatik aktarımı buradan açın.' },
      { target: anchor('g-muhasebe-esleme'), optional: true, title: 'Ödeme yöntemi eşlemesi', text: 'Her ödeme yöntemine aktarım tipi ve kasa ya da banka hesap kodu verin. Eşlenmemiş yöntemle ödenen adisyonlar aktarılmaz.' },
      { target: anchor('g-muhasebe-aktarim'), optional: true, title: 'Aktarım', text: 'Aktarılacakları önizleyin, "Şimdi aktar" ile elle gönderin. Aktarılan ve başarısız sayıları ile aktarım günlüğü burada.' },
    ],
  },
];
