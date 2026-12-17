# Windows şube testi

Kurulum ve kesinti adımları [BASLA.txt](BASLA.txt) içinde. Bu başlatıcı yönetim panelinden ayrı bir satış cihazı olarak çalışır. Dağıtım için tam web uygulaması, aynı HTTPS kaynağında `/api`, geçerli TLS ve izole test veritabanı gerekir. Statik denemeden veri taşımaz. Sunucu kendi yetki ve oturum denetimlerini uygulamalıdır. Harici kaynaklar yerine yerel görseller ve sunucuda kısıtlayıcı CSP kullanın. WebView2 istek filtreleri ağ güvenlik duvarı işlevi görmez.

Yönetici modu 64 bit `HKLM\SOFTWARE\IsletmeKontrol\KaraaliTest` altında `Origin` (REG_SZ) değerini kaydeder. Bu anahtarın ve uygulama dizininin yazma yetkisini yöneticilerle sınırlayın. Standart kullanıcı komut satırından adres belirleyemez. WebView2 verileri ve terminal yetkileri Windows kullanıcı profiline ve sunucuya özeldir. `%LOCALAPPDATA%\IsletmeKontrol\BranchTest\<SHA256>\WebView2` dizinini kopyalamayın. Sunucu değiştirmek eski profili silmez. Kaldırırken önce eşitlemeyi ve panelden terminal iptalini doğrulayın, uygulamayı kapatın, ardından yönetici olarak Origin değerini ve program klasörünü kaldırın.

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
