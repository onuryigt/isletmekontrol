# Windows deneme kasası · Karaali Pilot

Windows x64 için taşınabilir WinForms uygulaması. Pencere içinde Microsoft Edge WebView2
çalışır. Örnek uygulama sürümü ayrı numaralandırılır. Örneğin
`Kasa-Windows-x64-Karaali-Pilot.zip` dosyası Karaali kurulum provasını ve örnek satış kasasını içerir.

## Çalıştırma

Windows 10/11 x64, .NET Framework 4.8 ve güncel Microsoft Edge WebView2 Evergreen
Runtime gerekir. ZIP dosyasının tamamını çıkarıp `Kasa/Kasa.exe` uygulamasını açın.
Kurulum, yönetici yetkisi, API anahtarı veya dinleyen yerel sunucu gerekmez.
Bu deneme paketi imzasızdır. Güvenlik kontrollerini devre dışı bırakmayın.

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
güncellendiğinde aynı komutla tekrar paketleyin. Çıktı sürümü HTML başlığından okunur.
Aynı adla mevcut bir paket varsa başarılı derlemenin sonunda değiştirilir.
Derleyici, .NET Framework referansları ve WebView2 SDK'sı NuGet'ten indirilir.
`--cache` seçeneği, `build.py` içindeki sürümlere ait küçük harfli özgün
`.nupkg` dosyalarının önceden indirildiği dizini kabul eder. Her paketin SHA-256
özeti doğrulanır. Derleme sonunda dağıtılabilir ZIP'in özeti yazdırılır.

## Sınırlar ve doğrulama

- `https://kasa.invalid/` sadece uygulamadaki sanal kökendir. Yanıtlar EXE içinde
  gömülü sabit dosyalardan gelir. Harici gezinme, alt çerçeveler, yeni pencere,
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
