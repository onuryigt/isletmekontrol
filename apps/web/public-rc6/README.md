# Final Test · Tarayıcı demosu

Depo kökünde npm ci çalıştırdıktan sonra apps/web/public-rc6 içinde node build.mjs kullanın.
Çıktı dist dizinine yazılır. RC6_OUTPUT ile ayrı bir mutlak hedef dizin seçilebilir.
Testler için apps/web içinde npx vitest run public-rc6/check.test.tsx kullanın.

Gerçek kasa bileşenlerinin izole demosudur. Çalışma sırasında sunucu bağlantısı yoktur.
Örnek masa, ürün, tahsilat ve telefon siparişi verileri yalnız sekmenin sessionStorage
alanındadır. Aynı sekme yenilendiğinde korunur. Sıfırla ile silinir. Gerçek kişisel veri
girmeyin. Cihazlar arası eşitleme, fiziksel cihazlar, platformlar, tam rapor ve yönetim
işlemleri için tam sunucu sürümü gerekir. Kurulum bilgilerini ve yerel .kasa dizinini
yayın paketine eklemeyin.

## Ana ekran kurulumu

HTTPS üzerinde ilk açılışta Yükle seçeneğini kullanın. iPhone ve iPad'de Safari
Paylaş menüsünden Ana Ekrana Ekle'yi seçin. İlk kez ana ekran simgesinden
açarken çevrimiçi olun. Uygulama dosyaları tarayıcının izin verdiği süre boyunca
cihazda tutulur. Çevrimdışı başlatma kalıcı kayıt veya sunucuya eşitleme sağlamaz.

Derlemeden sonra aynı RC6_OUTPUT değeriyle node verify-offline.mjs çalıştırın.
Bu kontrol derlenmiş dosyaları ve çevrimdışı istek kurallarını benzetimde sınar.
Fiziksel cihazda ilk açılış, bağlantısız yeniden açılış ve yön değişimini ayrıca deneyin.

## Bağlantılar

Menü → Bağlantılar içinden bir arama bildirimini veya dış kuryeye verilecek iki Latte siparişini canlandırın.
Kurye yanıtını geciktirirseniz aynı isteği sorgulayın. Kabulden sonra kuryeye verip teslim edin.
Örnek QR yalnız o anki aşamayı içerir. Anlık takip ve cihaz eşlemesi sunuculu uygulamada çalışır.
API önizlemesi aynı sekmede kapanan kasa adisyonlarının seçili alanlarını gösterir.

## Final test listesi

Üstte Test düğmesini açın. Altı adım manuel olarak işaretlenir. Örnek kayıt bulunduğu
uyarısı kullanıcı onayı yerine geçmez. Sıfırla seçeneği bu sekmenin test işaretlerini,
örnek siparişlerini, ayarlarını ve cihaz alıştırmasını temizler.

## Karaali kurulum provası

Aynı sitede /?kurulum=1 ile örnek kurulum başlar. Şube, menü, kanallar, cihazlar ve PIN adımlarını takip edin. Son adımda seçili Kıymalı pide fiyatıyla bir örnek nakit fiş üretilir. Aynı menüyle tekrar kontrolde fiş çoğalmaz. Sıfırla bu sekmenin tüm örnek satış ve kurulum verilerini siler. Web uygulaması ve Windows paketi dış hizmetlere bağlanmaz. Kimlik doğrulamalı sunucu panelinin yolu /panel/satis-ekrani/kurulum.
