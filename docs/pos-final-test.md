# Final test sürümü

Bu sürüm, örnek verilerle kullanıcı kabulü içindir. Gerçek tahsilat, mali belge, müşteri, kurye çağrısı ve canlı işletme bağlantısı kullanmayın.

## Deneme ortamları

| Ortam | Ne denenebilir | Sınır |
| --- | --- | --- |
| Web ve Windows | Test listesi, masa, ödeme, mutfak, paket, rapor, örnek QR, cihaz alıştırması | Veriler aynı oturumda kalır. Harici hizmet veya donanım bağlantısı yoktur. |
| Mac | Yerel PostgreSQL ve API, PIN, satış, kesinti, iade, kasa kapanışı | Oturumla gelen gerçek sunucu kodu yerelde çalışır. Ödeme ve ÖKC sürücüleri benzetimdir. |
| Kasa Telefonu | Android 10+ arayan kimliği rolü ve şubeye eşleme | Ayrı bir HTTPS test API’si ve çalışma hattı gerekir. Türkiye cep telefonu numaraları desteklenir. Android rehberdeki kişilerin çağrılarını iletmeyebilir. |

## Web ve Windows ile kısa tur

Üst çubukta **Test** düğmesini açın. Ürün notu, mutfak, iki tahsilat, kurye, yazıcı ve raporlama adımlarını sırayla izleyin. Kontrolleri kendiniz işaretleyin. Örnek siparişler ve test durumu Sıfırla ile temizlenir. Veri başka cihaza aktarılmaz. QR, kod oluşturulduğu andaki örnek durumu içerir. Windows'ta kod doğrudan durum metnini taşır.

## Mac'te satış kontrolü

Yükleme ve oturum talimatları [deneme paketi rehberinde](pos-final-mac.txt). Adisyonları gönderirken internet erişimini kesip geri açın. Aynı ürün ikinci kez oluşmamalı. X raporunda 345 TL tahsilat ve 35 TL iade, 310 TL net olmalı. Z alındığında oturum kilitlenmeli, sonuç ekranında 0 TL fark görünmeli. Test sonunda Terminal'de Control + C ile kapatın.

## Sunuculu test kurulumu için teknik notlar

- Veritabanı geçişleri ve uygulama rolü izinleri birlikte uygulanır. POS_READ ve telefon cihazları için iki yeni geçiş var. Şubeye bağlı okuma yetkileri [veri API'sinde](pos-read-api.md) anlatılıyor.
- [Android eşleme rehberi](../apps/caller-android/README.md) tek kullanımlık kod ve iptal adımlarını içerir. Deneme APK'sı test anahtarıyla imzalıdır. Sadece deneme cihazında değerlendirin.
- Müşteri sipariş takibi için hesap fişi şablonunda QR Kod bloğunun sipariş takibi seçeneğini açın. APP_URL misafirin erişebildiği test sunucusu olmalı. Sunucu anahtarı gereklidir. Takip bağlantısı 6 saat geçerli, yalnız durum gösterir. Süresi dolan ve değiştirilen bağlantılar reddedilir.
- Dış kurye arayüzünde ret, gecikme ve iptal için ayrı sonuçlar vardır. Bağlı gerçek firma sürücüsü yoktur. Tekrar denemede amacı belirsiz çağrı yerine önce mevcut çağrı sorgulanır.
- Yazıcı, kart ve ÖKC için [simülasyon ve saha kontrolü](pos-rc10-cihaz.md) uygulanır. Gerçek cihaz ve sağlayıcı sonuçları simülasyondan ayrı kaydedilmelidir.

## Pilot öncesi açık kontroller

1. Şube dışında deneme cihazlarıyla Windows, macOS ve Android'de uygulamayı açın. Android eşlemeyi kaldırdıktan sonra yeni bildirim gelmemeli.
2. Fiziksel yazıcıda Türkçe karakter, QR okunması, kâğıt ve kapak hatası ile tek nüsha baskıyı doğrulayın.
3. Üreticinin onaylı test terminalinde satış, kısmi ödeme, bağlantı kesintisi, iptal, iade ve Z raporunu mutabık hale getirin. Gerçek ödeme sürücüsü veya üretici test hesabı olmadan bu kontrole geçti denemez.
4. Seçilen dış kurye firmasının test bağlantısında tekrar bildirimin ikinci kurye ve tahsilat oluşturmadığını doğrulayın.
5. Pilot için işletme onayı ve ayrı dağıtım kararı gerekir. Bu aşamada ana dala birleştirme veya canlıya geçiş yapılmaz.
