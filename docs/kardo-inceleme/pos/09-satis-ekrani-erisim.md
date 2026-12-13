# 09 · Satış ekranının kendisi (POS): erişim durumu ve dolaylı bulgular

## Durum
- Paneldeki **"Satış Ekranına Git"** düğmesine basıldı. Tarayıcı `kardoapp.com/isletme/giris` giriş sayfasına gitti. Satış ekranı eski alan adında (`kardoapp.com/pos_app`) çalışıyor ve bu Chrome'da o alan adının oturumu açık değil; ayrıca Cloudflare doğrulaması var.
- Talimat gereği giriş yapılmadı ve şifre aranmadı. Bu yüzden **satış ekranı düzeni, düğmeleri, kısayolları, boş/yükleniyor/hata durumları ve ödeme, bölme, bahşiş, X/Z akışları canlı incelenemedi.**
- Devam için iki yol var: işletme sahibi ya bu Chrome'da `kardoapp.com/isletme` ile giriş yapar (POS ayrıca personel PIN'i isteyecek; PIN'i de kendisi girmeli), ya da panelin "Satış Ekranına Git" akışı yeni alan adına taşınır.

## Panelden ve APK raporundan dolaylı olarak bilinenler
- POS bir web uygulaması: `kardoapp.com/pos_app`. Android POS uygulaması bunu WebView'de açan ince bir kabuk. **Müşteri ekranı** `/pos_react/customer-display` ayrı bir rota; ikinci ekrana basılıyor ve "arka ekran slider" ile "arka ekranda adisyon göster" ayarlarıyla besleniyor.
- Giriş: personel **PIN**'i. İşlemden sonra şifre ekranına dönülüyor ve süre dolunca otomatik dönüş var.
- Satış modları: masalı ve hızlı satış. Paket servis, telefonla sipariş, kurye atama, zil numarası.
- Masa işlemleri: taşıma, birleştirme, masalar arası ürün taşıma, başka personele atama, **masa kilidi ve devralma**.
- Kalem işlemleri: ikram, iptal, zayi, indirim, fiyat değiştirme (sebep zorunlu olabilir), ön tanımlı not, opsiyon ve menü slotu seçimi, marş (kurs) ayırma, tükendi işaretleme.
- Ödeme: yöntem listesi; nakit için para üstü hesaplayıcı ve çekmece açma; kredi kartı ve yemek kartı terminale gidiyor (Ingenico, Pavo, inPos, Beko, Hugin, PayGo, Beko Cloud, Pay.nl); "entegrasyonsuz kapatma" kaçış yolu; ödenmez (sistem) ödeme; sadakat ödemesi; cari hesaba atma; ödeme silme ve düzenleme yetkileri.
- **Adisyon ÖKC'ye kilitlenme** (APK raporu): adisyon terminale gönderilince sunucuda kilitleniyor ve değişiklik reddediliyor.
- Uzaktan onay: eşik üstü işlemde garsonun işlemi onaya düşüyor; onaycıya Boss ya da POS cihazına push gidiyor, karar gelmezse SMS.
- Canlı güncelleme: WebSocket (`/cable`).
- Çevrimdışı çalışma: panel ve rota tablosunda çevrimdışı kip, yerel kuyruk ya da service worker izi bulunamadı. Yalnız "entegrasyonsuz kapatılabilsin" ödeme seçeneği var. Çevrimdışı desteği **doğrulanamadı**.

## Biz nasıl daha iyi yaparız (satış ekranı için öncelikli)
1. **Çevrimdışı öncelikli POS:** yerel veritabanı, işlem kuyruğu, çakışma çözümü; internet kesilince satış ve fiş devam eder.
2. Tek ekranda hızlı akış: masa → ürün → gönder iki-üç dokunuş; klavye ve barkod kısayolları; son kullanılanlar ve favoriler.
3. Hesap bölmeyi görsel yapmak: kalem sürükle, kişiye eşit böl, tutar gir; her parça ayrı ödeme yöntemiyle.
4. Masa kilidini açık göstermek: kim kilitledi, ne zamandan beri, "devral" isteği karşı tarafa bildirim olarak gider.
5. Onay bekleme deneyimi: garson ekranında bekleyen talep rozeti, karar gelince kalem anında güncellenir, gerekirse yerinde yönetici PIN'i ile geçiş.
