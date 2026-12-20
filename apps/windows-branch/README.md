# Windows şube testi

Kurulum ve kesinti adımları [BASLA.txt](BASLA.txt) içinde. Bu başlatıcı yönetim panelinden ayrı bir satış cihazı olarak çalışır. Dağıtım için tam web uygulaması, aynı HTTPS kaynağında `/api`, geçerli TLS ve izole test veritabanı gerekir. Statik denemeden veri taşımaz. Sunucu kendi yetki ve oturum denetimlerini uygulamalıdır. Harici kaynaklar yerine yerel görseller ve sunucuda kısıtlayıcı CSP kullanın. WebView2 istek filtreleri ağ güvenlik duvarı işlevi görmez.

Yönetici modu 64 bit `HKLM\SOFTWARE\IsletmeKontrol\Kasa` altında `Origin` (REG_SZ) değerini kaydeder. Bu anahtarın ve uygulama dizininin yazma yetkisini yöneticilerle sınırlayın. Standart kullanıcı komut satırından adres belirleyemez. WebView2 verileri ve terminal yetkileri Windows kullanıcı profiline ve sunucuya özeldir. `%LOCALAPPDATA%\IsletmeKontrol\BranchTest\<SHA256>\WebView2` dizinini kopyalamayın. Sunucu değiştirmek eski profili silmez. Kaldırırken önce eşitlemeyi ve panelden terminal iptalini doğrulayın, uygulamayı kapatın, ardından yönetici olarak Origin değerini ve program klasörünü kaldırın.

## Derleme ve kontroller

.NET 8 çalıştırıcısı ile Python 3.9+ gerekir. Derleme betiği komşu Windows örneğindeki SHA-256 sabitlenmiş NuGet paketlerini kullanır. Eksik paketleri NuGet'ten alır. Çıktı dizini depo dışında olmalıdır.

```sh
python3 -B apps/windows-branch/build.py --cache /tmp/winpos-tools --output /workspace
```

Betik x64 EXE üretir, adres, profil, yeniden yükleme ve istek politikalarını sınar, ZIP bütünlüğünü kontrol eder. Windows kabul testi ayrıca yapılmalıdır.

1. Ayarsız standart kullanıcıya kurulum açıklaması gösterildiğini, yönetici modunda HTTP, IP, yol, kullanıcı bilgisi ve yanlış portun reddedildiğini doğrulayın.
2. Bir test terminali eşleyin. PIN ile giriş yapın. Masalar, paket, mutfak ve uygun terminal rolünde müşteri ekranını kontrol edin. Yeniden açılışta eşleşmenin kaldığını, ikinci pencerenin engellendiğini doğrulayın.
3. Bağlantıyı önce ilk yüklemede, sonra işlem sırasında kesin. Geri geldiğinde açık işlem kendiliğinden yeniden başlamamalı. Yenile ve Kapat onaylarını iptal edin. Aynı işlemin yinelenmediğini sunucuda doğrulayın.
4. Geçersiz TLS, dış yönlendirme, yetki iptali ve farklı Windows kullanıcısını sınayın. Yeni sunucuya geçildiğinde eski oturum ve kuyruk görünmemeli.

## Yazdırma

Kasa, fişleri kendisi basar; ayrı bir yazdırma programı yoktur. Kullanıcı kasayı sayfada eşleyince kabuk terminal anahtarını bu sitenin kendi deposundan okur (yalnız bellekte tutar) ve şubenin cihaz köprüsü olarak panele bağlanır (`docs/pos-6.md` §3-§4): yetenek bildirimi, canlı akış, bekleyen işler, her işe "alındı" ve fiziksel gönderimden sonra "basıldı" ya da hata kodu.

- Yazıcılar panelde tanımlanır. Ağ yazıcısına 9100 kapısından, USB yazıcıya Windows yazdırma kuyruğundan ham bayt gider (`Printing.cs`). Kasa, bu bilgisayardan ulaşabildiği yazıcıları bildirir.
- ESC/POS üretimi `EscPos.cs` içindedir ve `apps/kasa-ajani/src/yazdirma/escpos.js` ile bayt bayt aynıdır; derleme bunu özet karşılaştırarak sınar.
- Çift baskı koruması (`Bridge.cs`): iş, ilk bayt gitmeden önce diske "başlandı", panele bildirilmeden önce "basıldı" diye yazılır. Yarıda kalan iş yeniden basılmaz, "teslim belirsiz" bildirilir. Yazıcıya hiç ulaşılamadıysa yeni deneme basılır. Geçmiş okunamazsa yazdırma durur.
- "Yazıcılar" penceresi (`Printers.cs`) durumu, deneme fişini, çekmeceyi, ağda yazıcı aramayı ve Windows'taki yazıcı adlarını gösterir.
- Ağ yazıcısına basmadan önce kapak ve kâğıt sorulur (DLE EOT); yanıt vermeyen yazıcıya yine basılır. USB kuyruğunda bu sorgu yoktur.
- Fiş biçimi yazıcı başına seçilir (`Raster.cs`): otomatik (adisyon, rapor ve deneme fişi kasada resim olarak çizilir; mutfak, iptal, taşıma ve mesaj fişleri metin gider), hep resim, hep metin. Resimde Türkçe harfler yazıcının kod sayfasından bağımsız doğru çıkar.
- Yazıcı sağlığı (`Bridge.Health`): ağ yazıcıları dakikada bir yoklanır. Yanıt vermeyen yazıcı için neden yazılır: bilgisayar ağda değil, yazıcı başka ağda, adreste başka cihaz var, kapı kapalı ya da hiç yanıt yok. Başarılı her gönderimde yazıcının donanım adresi kaydedilir; modem yazıcıya yeni IP verirse kasa yazıcıyı bu adresle bulur, fişi yeni adrese basar ve panelde adresin güncellenmesini ister.
- Pencere: tam ekran tercihi hatırlanır (F11 de çalışır), yakınlaştırma kapalıdır, kasa açıkken ekran ve bilgisayar uykuya geçmez, ikinci açılış mevcut pencereyi öne getirir, yalnız sayfa durduysa Tekrar dene ile açılır. İsteğe bağlı olarak Windows açılışında başlar (yalnız o kullanıcının ayarı).
- Destek: "Tanılama dosyası" durumu, yazıcıları, ağları ve son günlük satırlarını masaüstüne tek metin dosyası olarak yazar; anahtar ya da müşteri verisi içermez. Düzgün kapanmayan oturum günlüğe yazılır.
- Sınırlar: kasa kendini güncellemez (imzasız paketin kendiliğinden kurulması güvenli değil); internet yokken yalnız bu kasada yapılan satışın mutfak fişi ve kapanış fişi basılır (ayrıntı `docs/pos-cevrimdisi.md` §22), garson telefonundan gelen sipariş basılmaz; USB kuyruğunda kâğıt ve kapak sorulmaz; terazi, müşteri ekranı ve ÖKC bu köprüde yoktur. Pencere ve dokunmatik kullanım yalnız gerçek Windows'ta görülebilir; CI yalnız kuyruğa ham gönderimi dosya kapılı bir yazıcıyla sınar.

## Yerel merkez (ana kasa)

İnternet kesildiğinde şubenin kasaları birbirine yerel ağdan bağlanır (`docs/pos-cevrimdisi.md` §23). Ağ işini kasa uygulaması yapar (`Hub.cs` taşıyıcı, `HubShell.cs` pencere bağlantısı); satış ekranı yerel ağa hiç istek atmaz. Kasa sayfadan mesaj kabul etmez; mevcut bir saniyelik turda tek betik çağrısıyla sitenin kendi deposunu okur ve yazar.

- Ayar: sayfa `GET /pos/hub` yanıtını `{v:1, terminalId, branchId?, hub}` biçiminde `ik.pos.hub` anahtarına yazar. Kasa okur, belleğe alır, anahtarı hemen siler. `role:'hub'` ise bu kasa dinler (TCP 47820, keşif UDP 47821), `role:'client'` ise elle girilen adres, buluttaki adresler ve keşif sırasıyla ana kasayı arar. Rol ya da dönem değişince eski görev kapanıp yenisi başlar; aynı rolde sır yenilenirse dinleyici kapanmadan yeni anahtara geçilir.
- Kanal anahtarları `apps/web/src/pages/pos/offline/hub/channel.ts` ile aynıdır: `ik.pos.hub.in` (gelen istekler, `ik-hub` olayı), `ik.pos.hub.out` (sayfanın yanıtları), `ik.pos.hub.state` (ana kasanın durumu; yeni sayfa kendi `boot` değerini yazana kadar 503), `ik.pos.relay.q/.r/.state/.link` (bağlı kasa). Kasa kendi durumunu `ik.pos.hub.shell` kaydına yazar (rol, kapı, dinleme, hata kodu, sayfa saati).
- İmza: kasa işlemi `apps/api/src/pos/hub.sign.ts` ile aynı biçimde imzalar (`HubCrypto.OriginSig`); `HubTests.cs` sunucunun ortak vektörünü ve Node ile üretilmiş ek vektörleri sabit değer olarak denetler. Sayılar `JSON.stringify` gibi yazılır (`Json.Number`); .NET Framework'ün "R" biçimi kullanılmaz.
- Kapı: `HKLM\SOFTWARE\IsletmeKontrol\Kasa\HubPort` (REG_DWORD, 1024–65535) varsayılan 47820'yi değiştirir. Kapı doluysa kasa düşmez; durum sayfaya ve "Ana kasa" düğmesine yansır, kapı 30 saniyede bir yeniden denenir.
- Güvenlik duvarı: yönetici modu kaydettikten sonra bu programa gelen TCP (kapı) ve UDP 47821 kurallarını yalnız özel ve etki alanı ağ profilinde ekler (`netsh advfirewall`). Eklenemezse kurulum sürer, sonuç `HubFirewall` değerine yazılır, tanılama dosyasında ve "Ana kasa" penceresinde görünür. Kaldırırken yönetici olarak `KasaSube.exe --kaldir` çalıştırın; kurallar silinir.
- "Ana kasa" düğmesi rolü, durumu, yerel adresleri ve güvenlik duvarı sonucunu gösterir; keşif çalışmayan ağlarda ana kasanın yerel adresi elle girilir (yalnız 10/8, 172.16/12, 192.168/16; `pencere.txt` içinde saklanır). Sayfanın adres kümesi genişlemez: `Policy.Request` yerel ağ adreslerini yine reddeder.
- Bilinen sınırlar: şube sırrı (ana kasada) ve cihaz anahtarı (bağlı kasada) sayfa yazdıktan sonra kasa okuyana kadar en çok bir tur (≈1 sn) sitenin deposunda durur; aynı sitedeki betik bunu okuyabilir. Kasa sırrı diske ve günlüğe yazmaz, yalnız bellekte tutar; uygulama yeniden açılınca sayfanın yeniden yazması gerekir. Yeni açılan sayfa durumunu yazana kadar ana kasa 503 döner. Keşif ve güvenlik duvarı yalnız gerçek Windows'ta, gerçek iki bilgisayarla doğrulanabilir; denetimler Mac'te bellek içi sahte sayfa ve geri döngü adresiyle koşar. Sayı biçimlendirme .NET 8 üzerinde sınanır; .NET Framework 4.8'de de aynı sonucu verdiği Windows'ta doğrulanmalıdır (biçimlendirici `R` kullanmaz; `E` kalıbı ve geri okuma ile en kısa yazımı seçer).
