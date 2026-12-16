# RC6 · Tarayıcı demosu

Depo kökünde npm ci çalıştırdıktan sonra apps/web/public-rc6 içinde node build.mjs kullanın.
Çıktı dist dizinine yazılır. RC6_OUTPUT ile ayrı bir mutlak hedef dizin seçilebilir.
Testler için apps/web içinde npx vitest run public-rc6/check.test.tsx kullanın.

Gerçek kasa bileşenlerinin izole demosudur. Çalışma sırasında sunucu bağlantısı yoktur.
Örnek masa, ürün, tahsilat ve telefon siparişi verileri yalnız sekmenin sessionStorage
alanındadır. Aynı sekme yenilendiğinde korunur. Sıfırla ile silinir. Gerçek kişisel veri
girmeyin. Cihazlar arası eşitleme, fiziksel cihazlar, platformlar, rapor ve yönetim
işlemleri için tam sunucu sürümü gerekir. Kurulum bilgilerini ve yerel .kasa dizinini
yayın paketine eklemeyin.
