# Yemek platformlarını deneme

## Entegrasyon test merkezi

Trendyol Yemek ve GetirYemek için 12, diğer iki kanal için 8 yerel kontrol var. [Test mağazası sorgusu ve erişim adımları](tgo-test.md) ayrı test sunucusuna yöneliktir.

**Firma denemesi** açıldıktan sonra aynı tarayıcıdan [Kasa provası](http://127.0.0.1:35190/panel/satis-ekrani/kurulum?adim=prova) sayfasına gidin. Adres yalnız kendi bilgisayarınızdaki Firma uygulaması açıkken çalışır. Panelde **Kurulum ve test → Paket ve kurye** bölümünde de aynı merkez var. Şubeyi kontrol edin.

1. Yemek kanalını seçin. Kapalı kanalda da **Yerel testi çalıştır** kullanılabilir. Kanal kendiliğinden açılmaz. Örnek ürün kodu ve not, eksik eşleme, kabul, ret, iptal, teslim, tekrar ve çakışan bildirim kontrollerini inceleyin. Bu adım gerçek mağazanın ürünlerini veya bağlantısını sınamaz.
2. **Test erişimi ve kontrol adımları** bölümünü açın. Sağlayıcının test mağazası ve gerekli erişimleri olmadan resmî sonucu beklemede bırakın. Temsilciyle yapılan denemeden sonra başarılı veya sorunlu sonucu elle kaydedin. Bu kayıt operatör beyanıdır. Uygulama sağlayıcıdan otomatik sertifika almaz.
3. **Şube saha testlerine git** ile o şubedeki denemeyi kaydedin. Kapalı kanal veya resmî denemesi eksik kanal başarılı işaretlenemez. Kapsam dışında kalan kapalı kanalı kullanılmıyor seçebilirsiniz. Gerçek siparişleri yönlendirmeyin.
4. Firma desteğinde **Hesaplar → ilgili hesap → Kasa raporunu getir → Yemek kanalı testleri** bölümünde her şubenin sonuçlarını karşılaştırın. Yeniden test, bağlantı değişikliği ve sonuç sıfırlama eski onayları kaldırır. Açık saha arızası kaybolmaz.

Yerel sonuçlar aynı kurulumdaki şube veritabanında kalır. Başka bir bilgisayarda boş paketi açmak yeni bir deneme oluşturur. İki ayrı deneme arasında otomatik eşitleme yapılmaz.

## Kasada beş dakikalık prova

Yeni yerel Kasa paketini boş bir klasöre açın. Kasa sorumlusu olarak girin. Bu deneme örnek işletmeye özeldir. Gerçek müşteri bilgisi veya API anahtarı girmeyin.

1. **Paket servis → Platform siparişi dene** ekranında **Kaynak** listesinden bir kanal seçin.
2. **Gel-al** seçin, bir ürün ekleyin. **Dış sipariş no** alanına DENEME-1 yazın. İlk ürünün platform kodunu boş bırakın.
3. **Deneme siparişini al** düğmesine basın. Kabulden önce mutfakta ürün olmamalı. Kabul ettiğinizde tek kayıt oluşmalı.
4. Aynı kanalda aynı numarayı yeniden deneyin. İkinci adisyon açılmamalı. Kabul edilen siparişi geçerli bir gerekçeyle iptal edin. Mutfakta aktif kalmamalı.
5. Yeni numara ile ikinci siparişi reddedin. Mutfak ve tahsilat oluşmamalı. Diğer kanallarda tekrarlayın.

Dört seçenek aynı yerel simülatörü kullanır. Bu prova platformların mesaj biçimini, imza kontrolünü, kuryelerini veya gerçek ödeme mutabakatını doğrulamaz.

## Resmî test erişimi

| Kanal | Doğrulanan bilgi | Sıradaki işlem |
|---|---|---|
| Trendyol Go Yemek | [Test hesabı ve IP yetkisi](https://developers.tgoapps.com/docs/canli-test-ortam-bilgileri/index.html) canlıdan ayrı. [Sipariş oluşturma](https://developers.tgoapps.com/docs/trendyol-go-yemek-entegrasyonu/siparis-entegrasyonu/ymk-test-siparisi-olusturma/index.html) ve [webhook testi](https://developers.tgoapps.com/docs/trendyol-go-yemek-entegrasyonu/webhook-entegrasyonu/servisler/ymk-webhook-test-siparisi-olusturma/index.html) belgelenmiş. | 0850 210 75 55 üzerinden satıcı bildirimi açarak test hesabı ve test sunucusunun çıkış IP'si için yetki isteyin. Yalnız stage kullanın. |
| GetirYemek | [Geliştirici portalı](https://developers.getir.com/) yeni API başvurularını kapatıp Uber Eats Trendyol Go'ya yönlendiriyor. | GetirYemek için Galaxy uygulamasını seçin ve test mağazasını doğrulayın. |
| Yemeksepeti | [Açık mağaza belgeleri](https://developer.yemeksepeti.com/en/documentation/introduction) restoranları ayrı portala yönlendiriyor. [Delivery Hero](https://developers.deliveryhero.com/documentation/pos.html#integration-process) test işletmesi bilgilerini yerel temsilcinin verdiğini açıklıyor. | Türkiye restoran erişimini ve [POS üzerinden kabul ve ret yetkisini](https://developers.deliveryhero.com/documentation/pos.html#direct-flow) temsilciden doğrulayın. |
| Migros Yemek | Herkese açık resmî restoran test ortamı doğrulanamadı. | Entegrasyon ekibinden test restoranı ve sertifikasyon koşullarını isteyin. |

## Sağlayıcıya iletilebilecek talep

Restoran POS entegrasyonumuzu canlı satışlara dokunmadan test etmek istiyoruz. Test restoranı, ayrı API erişimi, IP yetkilendirmesi, HTTPS bildirim adresi ve imza doğrulama koşullarını paylaşabilir misiniz? Menü eşleme, yeni sipariş, tekrar bildirim, POS'tan kabul ve ret, müşteri iptali, hazır, teslim ve çevrim içi ödeme mutabakatı için test senaryolarınızı ve onay sürecinizi öğrenmek istiyoruz. Mevcut POS bağlantısında değişiklik yapılmasını istemiyoruz.

## Saha öncesi

Her kanal için gelen sipariş numarası, POS adisyonu, mutfak kaydı ve platformdaki son durum karşılaştırılmalı. Kesintiden sonra tekrarlanan olaylar çift adisyon veya tahsilat oluşturmamalı. Test hesabı ile canlı hesap ayrı tutulmalı. Erişim bilgileri sohbet veya Git üzerinden paylaşılmamalı.
