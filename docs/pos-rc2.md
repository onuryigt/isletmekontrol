# POS RC2 • Deneme kasası

**Teslim hedefi** — İşletmeci örnek bir restoranda masa açabilmeli, sipariş alabilmeli, tahsilatı ve iadeyi denemeli, gün sonu sonucunu kontrol edebilmelidir. İsim, logo ve son kullanıcı pilotu bu denemeden sonra ele alınacak.

Bu sürümde banka kartı terminali ve ÖKC simüle edilir. Fiziksel cihaz, gerçek müşteriye ait kayıt veya resmi mali belge kullanılmaz. Gerçek para tahsil etmeyin. Kullanıcıya özel Cloud önizlemesi yalnız deneme verisi içerir.

## İlk tur

1. Deneme Kasa Sorumlusu'nu seçin. Dört haneli PIN'in son rakamında oturum açılır.
2. Salon'da boş bir masa seçip **Masayı aç** düğmesine dokunun. Latte ve San Sebastian ekleyin. Toplam 275 TL, KDV 25 TL olmalı.
3. Nakit ödemede 300 TL seçin. Para üstünü hem onay öncesi hem fiş sonucunda kontrol edin. İki ekranda da 25 TL görünmeli.
4. Yeni satış açın. Boş bir masaya iki çay ekleyin. **Böl / diğer** ekranında **1/2** seçin. **Nakit** ile 35 TL alın. Kalan 35 TL için **Kredi kartı** ve **Terminale gönder** düğmelerine basın.
5. Ödeme sonucundan **İade** düğmesine basın. Alternatif olarak adisyonu Son satışlar listesinden açın. **Kalem seç** ile Çay adedini bire getirin, gerekçeyi seçin ve 35 TL iade edin. Kalan iade hakkı 35 TL olmalı. İade bekliyorsa ikinci istek göndermeyin.
6. Tüm adisyonları kapatın. Üç nokta menüsünden **Gün sonu ve raporlar** ekranına gidin. Kapanıştan önce X raporundaki satış ve iade toplamlarını inceleyin. Sadece bu işlemler yapılmışsa net satış 310 TL olmalı. Nakit teslimini kart toplamından ayrı tutun. Z raporu iş gününü kapatır, yalnız deneme sonunda kullanın. Bu örnekte kartla alınan 35 TL karta döner. **Küpür adediyle say** seçimini kaldırın. Nakit alanına 310 girin, kart ve mobil toplamını sıfır bırakın. **Sayımı kaydet ve Z al** ile kapatın. Sanal ÖKC toplamı 310 TL, kasa ve ÖKC farkları sıfır olmalı.

## Ek kontroller

| Senaryo | Beklenen sonuç |
|---|---|
| Aynı adlı masalara filtre uygulayıp Enter'a basın | Yalnız görünür tek sonuç açılır. |
| Toplu adedi seçip temizleyin | Bir sonraki ürün bir adet eklenir. |
| Bağlantıyı kesip nakit sipariş girin, geri bağlanın | Kuyruk boşalır. Aynı satış ikinci kez oluşmaz. Önbelleği temizlemeyin. |
| Yazıcı istasyonlarından birini durdurun | Yalnız hatalı iş yeniden denenir. Fiziksel yazıcı testi ayrı yapılır. |
| İade yanıtı belirsiz olsun | Kaydı inceleyin. İkinci iade ve gün sonu engellenir. Gerçek sağlayıcı bağlanmadan mutabakat işlemi tamamlanamaz. |

## Geliştirici için yerel kurulum

Node 22 veya 24 ile PostgreSQL 16 kullanın. Boş, ayrı bir yerel veritabanı oluşturun. README ve apps/api/.env.example yönergeleriyle sahip ve kısıtlı uygulama rolünü ayarlayın. APP_DATABASE_URL kısıtlı rolü kullanmalıdır. Geliştirme için JWT_SECRET değerini rastgele üretin. Veritabanı ayarlarını apps/api/.env içinde saklayın. Aşağıdaki geçiş komutunu yalnızca boş deneme veritabanına karşı çalıştırın.

```sh
npm ci
npm run prisma:generate -w apps/api
npm run db:migrate -w apps/api
npm run build
PORT=3101 APP_URL=http://127.0.0.1:3000 MAIL_DRIVER=log PAYMENT_DRIVER=fake FISCAL_DRIVER=fake CARD_TERMINAL_DRIVER=fake npm run start:prod -w apps/api
```

İkinci terminalde proje kökünden aşağıdaki komutları çalıştırın. Her kurulum yeni bir restoran açar. JSON dosyasını web dizini ve Git dışında tutun. Bu dosyada yalnız yerel test için üretilen panel parolası ve cihaz anahtarı bulunur.

```sh
umask 077
POS_DEMO=local node scripts/pos-demo.mjs > ../pos-deneme.json
node scripts/pos-preview.mjs ../pos-deneme.json
```

Temiz bir tarayıcı profiliyle http://127.0.0.1:3000/ adresini açın. PIN dosyadaki pin alanıdır. Panel girişi /giris adresindedir. Önizleme tarayıcıyı bu test hesabına ait kasayla eşler. Bu yardımcı sunucuyu yalnızca özel deneme ortamında kullanın. Uygulamanın normal derlemesi bu eşlemeyi içermez.

## Tekrarlanabilir uçtan uca test

Node 24, Playwright 1.62.1 ve Chromium ile denendi. Yerel sunucular çalışırken proje kökünde aşağıdaki komutları kullanın. Playwright yalnızca tarayıcı testi için gereklidir. Test mevcut hesabı kapatmaz. Her çalıştırmada ayrı bir deneme işletmesi ve kasa açıp bu kasanın gününü kapatır.

```sh
npm install --no-save --package-lock=false playwright@1.62.1
npx playwright install chromium
POS_DEMO=local node scripts/pos-acceptance.cjs
```

Sistemde kurulu Chromium için CHROMIUM_PATH, ekran görüntülerini özel bir klasöre almak için POS_SCREENSHOTS tanımlanabilir. Test tarayıcı bağlantısını keser, iki ürünü ekler, tekrar çevrimiçi olur ve kuyruk boşalınca satış toplamını doğrular. Nakit ödeme, karma tahsilat, kısmi iade, X ve Z adımlarında beklenen tutarlar yukarıdaki gibidir.

## Sınırlar

- Bu sürüm iç kabul içindir. Çalışan bir banka, gerçek müşteri, kâğıt fiş veya resmi e-belge kullanılmadı.
- IndexedDB kullanılamıyorsa bellek kuyruğu tarayıcı kapandığında kaybolabilir. Bağlantı dönmeden sekmeyi kapatmayın.
- Sanal ÖKC eşlenmemiş eski deneme hesaplarında kasa kapanırken Z bekleyebilir. Yeni deneme kurulumunda cihaz ve ürünlerin vergi grubu otomatik eşlenir.
- Gerçek cihaz bağlantısı, belirsiz terminal sonucu için mutabakat, fiziksel yazıcı testi ve toplu vardiya devri [kıyas dosyasında](pos-rc2-kiyas.md) açıklanmıştır.

## Sürüm doğrulaması

- RC2 web derlemesi ve tip kontrolü geçti. Vite bazı dosyaların 500 kB üzerinde olduğunu bildirdi. Masa ekranı 390, 768, 1024 ve 1366 piksel genişliğinde denendi. Giriş ve ekran kilidi çalıştı. Deneme restoranında örnek bir fatura profili var. Abonelik satın alınmadı.
- Genel web turunda 174 dosyada 1.884 testin 1.883'ü geçti. TerminalE08 eski kapasite etiketinde tire bekliyordu. Yeni kontrolde masa kartının hem kapasitesinin hem boş durumunun doğrulanması sağlandı. TerminalE08, tasarım ve masa arama dosyalarını içeren tekrarda 39/39 geçti. Genel tur baştan tekrarlanmadı.
- Ağ kesintisi dahil Chromium kabul turunda 310 TL net fiş, 310 TL sanal ÖKC, sıfır kasa farkı ve sıfır ÖKC farkı görüldü.
- RC1'den devralınan sunucu ve kasa ajanı değişmedi. Bu kodla API birim testleri 1.294/1.294, seçili PostgreSQL testleri 573/573 ve kasa ajanı 42/42 geçti.
