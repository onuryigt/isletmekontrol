/**
 * Panel turları: müşteri uygulamasının bölümleri (`?sekme=`) ve her gün bakılan
 * satış raporları. Yol, izin ve modül menüdekiyle aynıdır.
 */
import type { PermissionKey } from '../permissions';
import { tx } from '../../i18n';
import { anchor, type TourDef, type TourStep } from './types';

const APP = '/panel/sadakat/mobil-uygulama';
const BODY = anchor('k-mobil-bolum');
const appTour = (sekme: string, title: string, perm: PermissionKey, summary: string, ...steps: TourStep[]): TourDef => ({
  key: `p-uygulama-${sekme}`, path: `${APP}?sekme=${sekme}`, title, section: tx('Sadakat'), anyOf: ['LOYALTY_MANAGE', perm], needsModule: 'LOYALTY', summary,
  steps: [{ target: anchor('k-mobil-sekmeler'), optional: true, title, text: summary }, ...steps],
});

const APP_TOURS: TourDef[] = [
  appTour('bildirimler', tx('Uygulama bildirimi gönderme'), 'MOBILE_NOTIFY', tx('Kampanyanızı üyelerin telefonuna bildirim olarak yazın, önizleyin ve gönderin.'),
    { target: BODY, optional: true, title: tx('Kime gideceğini seçin'), text: tx('Herkese, seçtiğiniz üyelere, bakiyesi olanlara ya da bir süredir gelmeyenlere gönderin. Kaç üyenin bildirimi açık olduğu yanında yazar.') },
    { title: tx('Önizleyin ve gönderin'), text: tx('Telefonda nasıl görüneceğine bakın, taslak kaydedin, hemen ya da ileri bir saatte gönderin. Gönderilen bildirim geri alınamaz.') },
    { target: anchor('k-mobil-gonderim'), optional: true, title: tx('Sonucu izleyin'), text: tx('Gönderim kaydında kaç telefona ulaştığı, kaçının başarısız olduğu ve kaç kişinin açtığı yazar.') }),
  appTour('otomatik', tx('Otomatik üye bildirimleri'), 'MOBILE_NOTIFY', tx('Hoş geldin, doğum günü, uzun süredir gelmeme ve puan bitişi bildirimleri kendiliğinden gider.'),
    { target: anchor('k-mobil-otomatik'), optional: true, title: tx('Kuralı açın'), text: tx('Her kuralın metnini, gün sayısını ve gönderim saatini yazıp açın. {ad} yazdığınız yere üyenin adı gelir.') },
    { title: tx('Üyeyi yormaz'), text: tx('Bir üyeye haftada gidebilecek otomatik bildirim sayısı sınırlıdır ve saat 21:00’den sonra gönderilmez. Üye bildirimi uygulamadan kapatabilir.') }),
  appTour('katalog', tx('Puanla alınan hediyeler'), 'LOYALTY_MANAGE', tx('Üyelerin puanla alacağı hediyeleri tanımlayın, kodla teslim edin.'),
    { target: anchor('k-mobil-katalog'), optional: true, title: tx('Hediye ekleyin'), text: tx('Hediyenin bedelini, stoğunu ve üye başına sınırını yazın. Satış ekranı ürününe bağlarsanız kasiyer kodu girince ürün ikram olarak eklenir.') },
    { target: anchor('k-mobil-teslim'), optional: true, title: tx('Kodla teslim edin'), text: tx('Müşterinin gösterdiği 6 haneli kodu yazıp teslim edin. Süresi dolan kodun puanı üyeye geri döner.') }),
  appTour('degerlendirmeler', tx('Üye değerlendirmelerini yanıtlama'), 'LOYALTY_MANAGE', tx('Üyelerin ziyaret ve siparişe verdiği yıldızları okuyun, yanıtlayın.'),
    { target: anchor('k-mobil-degerlendirme'), optional: true, title: tx('Önce düşük puanlara bakın'), text: tx('Yalnız 1-2 yıldızı işaretleyin; tarih ve şubeyle daraltın. Siparişe verilen puanda fişi de açabilirsiniz.') },
    { title: tx('Yanıt yazın'), text: tx('Yanıtınız uygulamada görünür; bildirimi açık üyenin telefonuna da gider. Yanıtı sonradan değiştirebilirsiniz.') }),
  appTour('subeler', tx('Uygulamadaki şube bilgileri'), 'MOBILE_CONTENT', tx('Müşterinin uygulamada gördüğü adres, saat, telefon ve notu düzenleyin.'),
    { target: anchor('k-mobil-subeler'), optional: true, title: tx('Saatleri girin'), text: tx('Şubeyi düzenleyip günlerin açılış ve kapanışını yazın. Uygulama buna göre açık mı, ne zaman kapanıyor söyler.') },
    { title: tx('Şubeyi gizleyin'), text: tx('Henüz açılmayan ya da listede istemediğiniz şubede “Uygulamada göster” anahtarını kapatın.') }),
  appTour('siparisler', tx('Uygulamadan gelen siparişler'), 'LOYALTY_MANAGE', tx('Üyelerin uygulamadan verdiği siparişleri adisyonuyla izleyin.'),
    { target: BODY, optional: true, title: tx('Sipariş nereye düşer?'), text: tx('Masa siparişi QR menü siparişleriyle aynı gelen kutusuna ve mutfağa gider. Üyenin kartı adisyona kendiliğinden yazılır.') },
    { title: tx('Puan ne zaman işler?'), text: tx('Puan, sipariş verilince değil hesap kapanınca yazılır.') }),
  appTour('raporlar', tx('Müşteri uygulaması raporu'), 'LOYALTY_MANAGE', tx('Uygulamanın kullanımını seçtiğiniz dönemde gün, hafta ya da ay olarak görün.'),
    { target: anchor('k-mobil-rapor'), optional: true, title: tx('Dönemi ve dağılımı seçin'), text: tx('İki tarih seçin; grafiği günlere, haftalara ya da aylara göre bölün.') },
    { title: tx('Dosya alın'), text: tx('Aynı dönemi Excel ya da CSV olarak indirebilirsiniz.') }),
  appTour('hediyeler', tx('Üyelerin birbirine gönderdiği puan'), 'LOYALTY_MANAGE', tx('Hangi üyenin kime, ne zaman, ne kadar puan gönderdiğini görün.'),
    { target: BODY, optional: true, title: tx('Kaydı okuyun'), text: tx('Gönderen, alan, miktar ve varsa not satırda yazar. Bir üye günde en çok 3 kez puan gönderebilir.') }),
  appTour('odemeler', tx('Uygulama ödemeleri ve iade'), 'MOBILE_PAYMENT', tx('Uygulamadan alınan ödemeleri görün, tamamını ya da bir kısmını iade edin.'),
    { target: BODY, optional: true, title: tx('Durumu okuyun'), text: tx('Ödeme alındı mı, reddedildi mi, sonucu mu bekleniyor satırda yazar. Deneme kipinde gerçek para alınmaz; ekranda belirtilir.') },
    { title: tx('İade edin'), text: tx('İadede bağlantı koparsa aynı bilgilerle yeniden deneyin; para ikinci kez iade edilmez.') }),
  { ...appTour('ayarlar', tx('Müşteri uygulamasının ayarları'), 'LOYALTY_MANAGE', tx('Bahşiş önerisini, hazır yükleme tutarlarını, gel-al ve görsel ayarını tek yerden değiştirin.'),
    { target: anchor('k-mobil-ayarlar'), optional: true, title: tx('Önce işletme, sonra şube'), text: tx('Bahşiş ve yükleme tutarları bütün şubelerde geçer ve Kaydet ile yazılır. Gel-al ve görsel her şubede ayrıdır, dokununca hemen geçer.') }), anyOf: undefined, permission: 'POS_MANAGE' },
];

const PERIOD: TourStep = { target: anchor('rapor-donem'), optional: true, title: tx('Dönemi seçin'), text: tx('Şubeyi ve tarih aralığını seçin. Süzgeçler hem tabloyu hem indirdiğiniz dosyayı daraltır.') };
const FILE: TourStep = { title: tx('Dosya alın'), text: tx('Üstteki düğmelerle Excel ya da CSV indirin. Büyük dönemi arka planda hazırlatabilir, raporu düzenli e-posta olarak alabilirsiniz.') };
const report = (slug: string, title: string, summary: string, how: string, text: string, first: TourStep = PERIOD): TourDef => ({
  key: `p-rapor-${slug}`, path: `/panel/satis-raporlari/${slug}`, title, section: tx('Raporlar'), permission: 'SALES_VIEW', summary,
  steps: [first, { target: anchor('rapor-sonuc'), optional: true, title: how, text }, FILE],
});

const REPORT_TOURS: TourDef[] = [
  report('sell-counts', tx('Satış sayıları'), tx('Hangi ürün kaç adet sattı, ciroda payı ne kadar.'), tx('En çok satanı bulun'), tx('Sütun başlığına basarak adede ya da tutara göre sıralayın. İkram ve menü içinde satılan adetler ayrı sütundadır; kategoriye göre de toplayabilirsiniz.')),
  report('register', tx('Kasa özeti'), tx('Dönemin kasası: KDV dökümü, iptal, iade ve ödeme türleri.'), tx('Kırılımı değiştirin'), tx('Aynı dönemi ödeme türüne, kanala, cihaza ya da kasiyere göre bölün. İptal ve iadeler sebebine göre ayrı yazar.')),
  report('ledger-receipts', tx('Fiş dökümü'), tx('Muhasebeciye gidecek döküm: her fiş bir satırda, KDV ve ödeme ayrı sütunlarda.'), tx('Toplamı karşılaştırın'), tx('Her KDV oranının matrahı ve vergisi, her ödeme tipinin tutarı ayrı sütundadır. Alttaki toplam aynı dönemin gün defteriyle aynıdır.')),
  report('payments', tx('Ödemeler'), tx('Alınan her ödemeyi tek tek arayın.'), tx('Ödemeyi bulun'), tx('Ödeme yöntemine ve duruma göre süzün ya da arayın. Başarısız ve silinen ödemeler de listede kalır.')),
  report('open-checks', tx('Açık adisyonlar'), tx('Henüz kapanmamış adisyonları ve ne kadar süredir açık olduklarını görün.'), tx('Unutulan hesabı yakalayın'), tx('Uzun süredir açık adisyonu masa, garson ve tutarıyla bulun. Kapatma satış ekranından yapılır.')),
  report('channels', tx('Kanal payları'), tx('Salon, gel-al ve paketin cirodaki payı.'), tx('Kanalları karşılaştırın'), tx('Paket siparişlerde pazaryeri ile kendi kanalınız ayrı yazar. Komisyon tahminidir, kesin tutar platformun ekstresindedir.')),
  report('menu-engineering', tx('Menü kârlılığı'), tx('Çok satan ve çok kazandıran ürünleri ayırın.'), tx('Ne yapacağınıza karar verin'), tx('Her ürün kendi kategorisindeki satışına ve adet kazancına göre gruplanır: öne çıkarın, fiyatını gözden geçirin ya da menüden çıkarın. Kazanç için reçete maliyeti gerekir.')),
  report('category-compare', tx('Kategori karşılaştırma'), tx('İki tarih aralığını kategori ya da ürün bazında yan yana koyun.'), tx('Farkı okuyun'), tx('Adet ve tutar iki dönem için ayrı yazar, fark yanındadır. Eşit uzunlukta aralık seçerseniz karşılaştırma yanıltmaz.')),
  report('day-compare', tx('Gün karşılaştırma'), tx('Bugünü başka bir günle aynı saate kadar karşılaştırın.'), tx('Aynı saate kadar bakın'), tx('Gün bitmeden de doğru sonuç verir: iki günün toplamı, ödeme türleri ve kanalları seçtiğiniz saatte kesilir.'),
    { target: anchor('rapor-donem'), optional: true, title: tx('İki günü seçin'), text: tx('Şubeyi, karşılaştıracağınız iki günü ve hangi saate kadar bakılacağını seçin.') }),
  report('tables', tx('Masa raporu'), tx('Hangi masa ne kadar kazandırıyor, ne kadar oturuluyor.'), tx('Masanın geçmişine gidin'), tx('Ciro, kişi, oturma süresi ve devir masa masa yazar. Masaya basınca o masanın adisyonları açılır.')),
  report('covers', tx('Kişi sayısı raporu'), tx('Kaç kişi ağırladınız, kişi başı ciro ne kadar.'), tx('Kişi başı ciroyu izleyin'), tx('Sonucu gün, hafta, ay ya da yıl olarak bölün. Kişi sayısı girilmeyen adisyonlar ortalamayı etkiler; kişi sayısını kasada girin.')),
  report('removed', tx('Silinen ürünler'), tx('Adisyondan kim, neyi, neden sildi.'), tx('Mutfağa gidenlere bakın'), tx('Mutfağa gitmiş ürünün silinmesi gerçek kayıptır; atık olup olmadığı satırda yazar. Personel ve gün tablosundan bir hücreye basıp ayrıntıya inin.')),
  report('discounts', tx('İndirimler'), tx('Hangi indirim kaç fişte, ne kadar verildi.'), tx('Kimin verdiğini görün'), tx('İndirimleri adına, sebebine ya da garsona göre toplayın. Elle girilen indirim ayrı satırdadır.')),
  report('treats', tx('İkramlar'), tx('İkram edilen ürünlerin adedi, liste değeri ve maliyeti.'), tx('İkramın bedelini görün'), tx('Ürüne, garsona ya da güne göre toplayın. Maliyet, reçetesi olan ürünlerde hesaplanır.')),
];

const STOCK_REPORTS_TOUR: TourDef = {
  key: 'p-stok-raporlari', path: '/panel/stok/raporlar', title: tx('Stok raporları'), section: tx('Raporlar'), permission: 'STOCK_VIEW',
  summary: tx('Aradığınız stok raporunu tek listeden açın.'),
  steps: [
    { target: anchor('stok-rapor-ara'), title: tx('Raporu arayın'), text: tx('Adından ya da ne işe yaradığından bir sözcük yazın; örneğin zayi ya da tedarikçi.') },
    { target: anchor('stok-rapor-liste'), title: tx('Karta basın'), text: tx('Kart, raporu kendi sayfasında doğru görünümle açar. Süzgeçler ve dosya indirme o sayfadadır.') },
  ],
};

export const PART_PANEL_TOURS: TourDef[] = [...APP_TOURS, ...REPORT_TOURS, STOCK_REPORTS_TOUR];
