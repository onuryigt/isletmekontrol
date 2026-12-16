# POS RC1 • Deneme kasası

**Teslim hedefi** — İşletmeci örnek bir restoranda masa açabilmeli, sipariş alabilmeli, tahsilatı ve iadeyi denemeli, gün sonu sonucunu kontrol edebilmelidir. İsim, logo ve son kullanıcı pilotu bu denemeden sonra ele alınacak.

Bu sürümde banka kartı terminali simüle edilir. Fiziksel cihaz, gerçek müşteriye ait kayıt veya resmi mali belge kullanılmaz. Gerçek para tahsil etmeyin. Kullanıcıya özel Cloud önizlemesi yalnız deneme verisi içerir.

## İlk tur

1. Deneme Kasa Sorumlusu'nu seçin. Dört haneli PIN'in son rakamında oturum açılır.
2. Salon'da boş bir masa seçip **Masayı aç** düğmesine dokunun. Latte ve San Sebastian ekleyin. Toplam 275 TL, KDV 25 TL olmalı.
3. Nakit ödemede 300 TL seçin. Para üstünü hem onay öncesi hem fiş sonucunda kontrol edin. İki ekranda da 25 TL görünmeli.
4. Yeni satış açın. İki çay ekleyin. **Böl / diğer** ekranında 35 TL nakit alın. Kalan 35 TL'yi deneme kartıyla kapatın.
5. Kapanan adisyonu son satışlardan açın. Bir çayı gerekçe girerek iade edin. Kalan iade hakkı 35 TL olmalı. İade bekliyorsa ikinci istek göndermeyin.
6. Tüm adisyonları kapatın. Üç nokta menüsünden **Gün sonu ve raporlar** ekranına gidin. Kapanıştan önce X raporundaki satış ve iade toplamlarını inceleyin. Sadece bu işlemler yapılmışsa net satış 310 TL olmalı. Nakit teslimini kart toplamından ayrı tutun. Z raporu iş gününü kapatır, yalnız deneme sonunda kullanın.

## Ek kontroller

| Senaryo | Beklenen sonuç |
|---|---|
| Aynı adlı masalara filtre uygulayıp Enter'a basın | Yalnız görünür tek sonuç açılır. |
| Toplu adedi seçip temizleyin | Bir sonraki ürün bir adet eklenir. |
| Bağlantıyı kesip nakit sipariş girin, geri bağlanın | Kuyruk boşalır. Aynı satış ikinci kez oluşmaz. Önbelleği temizlemeyin. |
| Yazıcı istasyonlarından birini durdurun | Yalnız hatalı iş yeniden denenir. Fiziksel yazıcı testi ayrı yapılır. |
| İade yanıtı belirsiz olsun | Kaydı inceleyin. İkinci iade ve gün sonu engellenir. Gerçek sağlayıcı bağlanmadan mutabakat işlemi tamamlanamaz. |

## Geliştirici için yerel kurulum

Node 22 veya 24 ile PostgreSQL 16 kullanın. Boş, ayrı bir yerel veritabanı oluşturun. README ve apps/api/.env.example yönergeleriyle sahip ve kısıtlı uygulama rolünü ayarlayın. APP_DATABASE_URL kısıtlı rolü kullanmalıdır. Migration ve rol yetkilerini uygulayın.

```sh
npm ci
npm run prisma:generate -w apps/api
npm run build
PORT=3101 APP_URL=http://127.0.0.1:3000 MAIL_DRIVER=log PAYMENT_DRIVER=fake CARD_TERMINAL_DRIVER=fake npm run start:prod -w apps/api
```

İkinci terminalde proje kökünden aşağıdaki komutları çalıştırın. Her kurulum yeni bir restoran açar. JSON dosyasını web dizini ve Git dışında tutun. Bu dosyada yalnız yerel test için üretilen panel parolası ve cihaz anahtarı bulunur.

```sh
umask 077
POS_DEMO=local node scripts/pos-demo.mjs > ../pos-deneme.json
node scripts/pos-preview.mjs ../pos-deneme.json
```

Temiz bir tarayıcı profiliyle http://127.0.0.1:3000/ adresini açın. PIN dosyadaki pin alanıdır. Panel girişi /giris adresindedir. Önizleme tarayıcıyı bu test hesabına ait kasayla eşler. Bu yardımcı sunucuyu yalnızca özel deneme ortamında kullanın. Uygulamanın normal derlemesi bu eşlemeyi içermez.

## RC1 doğrulama kaydı

- API ve web derlemeleri ile TypeScript kontrolleri geçti. Web derlemesi bazı dosyaların 500 kB üzerinde olduğunu bildirdi.
- API birim testleri 1.294/1.294, kasa ajanı 42/42. Geç gelen QR sonucu, iade durumları ve çevrimdışı kuyruk için regresyon testleri eklendi.
- PostgreSQL üzerinde 73 POS paketi ve 3 ek pakette 573/573 test geçti. Bazı yazdırma görevlerinde test ortamı kapanırken Prisma boş yanıt kaydetti. Fiziksel yazıcı testi açık.
- Web genel koşusunda 1.879/1.882 test geçti. Süre aşımına uğrayan senaryoları da kapsayan son seçili koşuda 14 dosyada 206/206 geçti. Tüm web paketi değişikliklerden sonra baştan çalıştırılmadı.
- Chromium üzerinde gerçek arayüzden PIN, bölüm seçimi, hızlı satış ekranı, masa açma, ürün ekleme ve nakitle kapama denendi. Bölünmüş ödeme, iade ve gün sonu için otomatik testlere ek olarak yukarıdaki işletmeci kabul turu bekleniyor.
- Bu kayıt iç test içindir. Canlıya geçiş öncesi açık konular [modül karşılaştırmasında](pos-rc1-kiyas.md) yer alıyor.
