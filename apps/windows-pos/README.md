# Windows deneme kasası · Karaali Pilot

Windows x64 için taşınabilir WinForms uygulaması. Pencere içinde Microsoft Edge WebView2
çalışır. Örnek uygulama sürümü ayrı numaralandırılır. Örneğin
`Kasa-Windows-x64-Karaali-Update.zip` dosyası Karaali kurulum provasını ve örnek satış kasasını içerir.

## Çalıştırma

Windows 10/11 x64, .NET Framework 4.8 ve güncel Microsoft Edge WebView2 Evergreen
Runtime gerekir. ZIP dosyasının tamamını çıkarıp `Kasa/Kasa.exe` uygulamasını açın.
Kurulum, yönetici yetkisi, API anahtarı veya dinleyen yerel sunucu gerekmez.
Windows EXE dosyası Authenticode imzası taşımıyor. Güncelleme paketinin ayrı bir RSA imzası var. Güvenlik kontrollerini devre dışı bırakmayın.

Uygulama normal bir pencerede, kurulum asistanıyla başlar. Üstteki 48 birim
yüksekliğindeki dokunmatik çubukta **Tam ekran**, **Küçült** ve **Kapat** bulunur.
**Pencereye dön** önceki boyuta döner. Uygulama başka pencereleri kilitlemez.
GoPOS üzerinde çalışmaya devam etmek için denemeyi küçültün. Kapatınca örnek
oturum biter. Sistem ayarlarını, cihaz eşlemelerini ve GoPOS verilerini değiştirmez.

## Derleme

Linux veya Windows derleme makinesinde Python 3.10+, .NET 8 Runtime, Node ve
deponun web bağımlılıkları gerekir. Depo kökünde `npm ci` sonrası çalıştırın.

```sh
python3 apps/windows-pos/build.py --output /tmp/kasa-win-release
```

Windows PowerShell ile aşağıdaki komut kullanılabilir.

```powershell
python apps/windows-pos/build.py --output "$env:TEMP\Kasa-Windows"
```

Her çağrıda `apps/web/public-rc6/build.mjs` yeni bir geçici klasörde çalışır. Örnek kasa
güncellendiğinde aynı komutla tekrar paketleyin. Derleyici örnek kasa başlığını doğrular.
Aynı adla mevcut bir paket varsa başarılı derlemenin sonunda değiştirilir.
Derleyici, .NET Framework referansları ve WebView2 SDK'sı NuGet'ten indirilir.
`--cache` seçeneği, `build.py` içindeki sürümlere ait küçük harfli özgün
`.nupkg` dosyalarının önceden indirildiği dizini kabul eder. Her paketin SHA-256
özeti doğrulanır. Derleme sonunda dağıtılabilir ZIP'in özeti yazdırılır.

## Sınırlar ve doğrulama

- `https://kasa.invalid/` sadece uygulamadaki sanal kökendir. Yanıtlar EXE içinde
  gömülü veya ayrıca imzası doğrulanmış sabit arayüz dosyalarından gelir. Harici gezinme, alt çerçeveler, yeni pencere,
  dosya indirme, hizmet çalışanları ve yerel nesne erişimi kapalıdır.
- Tarayıcı bileşeni InPrivate modundadır. Örnek adisyonlar oturuma özeldir.
  WebView2 kendi çalışma dosyalarını `%LOCALAPPDATA%\DenemeKasa\WebView2`
  altında oluşturabilir. Gerçek müşteri, ödeme veya cihaz bilgileri kullanılmamalıdır.
- Derleme, `PolicyTests.cs` ile yönlendirme ve erişim kurallarını, gömülü
  kaynakların açılabildiğini, örnek veri uyarısını ve çevrimdışı QR seçeneğinin
  derlemeye girdiğini kontrol eder. ZIP bütünlüğü de sınanır.
- Windows kabul testinde bağlantıyı kesip uygulamayı açın. Kurulumun otomatik başladığını, tam ekran geçişini, pencereye
  dönüşü, küçültüp sürdürmeyi, yüksek DPI ayarında dokunmayı, Yükle düğmesinin gizli
  olduğunu, kasa ve paket servis arasında geçişi, ödeme almayı ve Sıfırla işlemini
  deneyin. Bağlantılar bölümünden örnek paket oluşturun. QR kodu okutulduğunda
  bağlantı yerine sipariş durumu metni görünmeli. Pencereyi tamamen kapatıp
  yeniden açınca önceki adisyonlar görünmemeli.

## İmzalı arayüz güncellemesi

Windows kabuğu yeni sürüm denetimini WebView dışında yapar. Her açılışta ve kullanıcı
yeniden denetlediğinde sabit `https://deneme-kasasi-rc6.carefreeboar13.chatgpt.site/updates/karaali.bin`
adresine bir GET gönderir. İstek kimlik, cihaz, sürüm, çerez veya kasa içeriği taşımaz.
Sunucu bağlantının IP adresini görebilir. Yönlendirme ve otomatik açma kapalıdır.
İndirme 8 MiB ve 25 saniye ile sınırlıdır. İnternet olmadan gömülü kasa kullanılabilir.
Bu pilot dağıtımının sabit adresi gerçek filo politikalarını uygulamaz.

İlk kullanımda düğme yeni sürümü gösterir. Yalnızca açık onayla hemen veya sonraki açılışta
uygulanır. Kabuğun uygulama öncesi denetimi yalnızca `https://kasa.invalid/?kurulum=1`
ekranında ve `window.karaaliCanUpdate() === true` olduğunda geçer. Uygun olmayan açılışta
bekleyen sürüm zorla etkinleştirilmez. Hemen uygulama onayı sırasında ekran değişirse işlem
atlanır. Her açılış gömülü arayüzden başlar. Yerel dosya her defasında yeniden doğrulanır.
Etkinleştirme öncesinde okunan dosya tüketilir. Böylece başarısız açılışta yeni paket
süresiz tekrarlanmaz. Yeni sayfanın açılması, doğru sürüm işareti ve
`window.karaaliHealthy === true` için 15 saniyelik kontrol vardır. Başarısız olursa
gömülü sürüme dönülür. WebView2 sürecinin kapanması halinde uygulamayı tekrar açın.

Dosyalar yalnızca `%LOCALAPPDATA%\DenemeKasa\PilotUI` içindeki `next.bin` ve
`verified.bin` olarak tutulur. Yeni bir paket yalnızca çalışan sürümden yüksekse önerilir.
Uygulamayı kapatıp bu iki dosyayı kaldırmak gömülü arayüzü geri getirir. Denemede
bağımsız bir geri sürüm engelleme sayacı yoktur. Bu çalışma fiziksel Windows testi,
kurumsal anahtar yönetimi veya üretim dağıtımı yerine geçmez.

### İmzalama

`--sign-key` verilmezse yalnızca ZIP derlenir. İmza işlemi OpenSSL ve depo dışında
erişimi sınırlandırılmış ayrı bir RSA-3072 anahtarı gerektirir. Özel anahtarı dağıtmayın.
Bu pilotun geçici anahtarı depoya veya ZIP'e eklenmemiştir. Yeni bir anahtar
kullanmak için `PilotKey.cs` içindeki açık modülü değiştirerek yeni bir EXE dağıtın.
Örnek komut, güvenli derleyicide önceden oluşturulmuş anahtarı kullanır.

```sh
python3 apps/windows-pos/build.py --output /tmp/kasa-win-release --sign-key "$PILOT_SIGN_KEY_FILE" --revision 1
```

`karaali.bin` içeriği sabit başlık, sürüm, dosya sayısı ve uzunluklarıyla yazılmış
statik içerikten oluşur. Son 384 bayt RSA PKCS#1 v1.5 SHA-256 imzasıdır.
Önce sabit açık anahtarla imza, ardından içerik biçimi doğrulanır. Dosya adları
sınırlıdır. Arşiv diske açılmaz, çalıştırılabilir yerel kod veya DLL yüklenmez.
WebView2 yalnızca izin verilen bellek kaynaklarını, aynı CSP ile tüketir.
İmzalı arayüz JavaScript içerir. Anahtarın korunması ve sürümün gözden geçirilmesi gerekir.
`UiTests.cs` imza, içerik bozma, boyut, geçici kayıt ve çevrimdışı yeniden açma kontrollerini kapsar.
