# Windows x64 kurulum ve yayın

Tek dosyalık kurulum Windows 10/11, .NET Framework 4.8 ve Microsoft WebView2 gerektirir. Normal kullanıcı hesabıyla çalışır. Başlat ve masaüstü kısayollarını, kaldırma kaydını ve yazdırma köprüsünü kurar. Yerel ağ kuralı veya destek aracı kurmaz. Canlı ortamda denemeler için ayrı bir demo şubesi ayırın. Önceki sunucusu ayarlı cihazda adres korunur. Kaldırma işlemi terminal profilini ve çevrimdışı kayıtları silmez.

## Derleme

Linux üzerinde Python 3.10+, NSIS 3 Unicode, .NET 8 ve imzalama için Python cryptography gerekir. Yayıma özel RSA-3072 anahtarının açık kısmı UpdateKey.cs içinde bulunur. Özel anahtarı depo ve çıktı dizininden ayrı, yetkileri kısıtlı bir imzalama ortamında tutun. Yedek olmadan kaybedilirse yeni anahtar için elle kurulum gerekir. Özel anahtarı pakete, günlüğe veya web sunucusuna koymayın.

```sh
python3 -B apps/windows-kurulum/installer.py --cache /tmp/winpos-tools --output /tmp/kasa-release-new --sign-key "$HOME/.local/share/kasa-release-keys/justgida-win-v1.pem"
```

İmzasız deneme derlemesinde --sign-key verilmez. build.py yalnızca taşınabilir ZIP hazırlar. Güncelleme imzası Windows Authenticode yayıncı sertifikasından ayrıdır. Ticari dağıtım için kurulum ve kasa EXE dosyaları Authenticode ile imzalanmalı ve sürüm özeti en son oluşturulmalıdır.

## Yayın sözleşmesi

1. Release.Current ve app.manifest sürümünü birlikte artırın. Dört sayılı sürüm bir kez kullanılır. Temiz kurulum, eski eşleşme, güncelleme, kesinti ve yazıcı kontrollerini bir Windows pilotunda yapın.
2. SHA256SUMS ile doğrulanan Kasa-<sürüm>.exe dosyasını https://kasa.justgida.com/windows/kasa/ altında aynı adla yayınlayın. Dosyayı HTTPS üzerinden indirip doğrulayın. Yalnız bundan sonra aynı klasöre imzalı latest.txt koyun. İmzalı dizini yayınlamak tüm uygun kurulumları güncelleme kapsamına alır. Özel GitHub sürümü bu kanalı otomatik olarak değiştirmez.
3. İstemci yalnız canlı adreste, kurulu dizinden ve standart kullanıcıyla çalışırken açılışta ve dört saatte bir denetler. Eşleme anahtarı gönderilmez. Geçersiz imza, HTML yanıtı, yönlendirme, eski sürüm ve özet uyuşmazlığında kurulum yapılmaz. Doğrulanmış paket yalnızca kullanıcı normal kapatmayı onaylarsa yüklenir. Uygulama kapanışa zorlanmaz. Paket denetimi ve hatalar kasanın tanılama günlüğüne yazılır.
4. Sorunda kanaldaki dizini geri çekin. Daha önce indirilen sürümler için düzeltmeyi daha yüksek sürümle yayınlayın. Program dizini değişiminde bir önceki dosyalar previous altında kalır. Web arayüzü /satis üzerinden ayrı güncellenir.
