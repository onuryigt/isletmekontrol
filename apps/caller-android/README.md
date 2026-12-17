# Kasa Telefonu · Android Pilot

İşletmeye ayrılmış Android telefondan şubenin paket servis ekranına gelen çağrıyı bildirir. Sipariş kaydı açma kararı kasiyerdedir. Uygulama Android 10 veya üstü, arayan kimliği rolünü destekleyen telefon ve çağrı API’sinin kurulu olduğu HTTPS test sunucusu gerektirir. Tek başına statik POS demosu bağlantı kabul etmez.

## Kurulum

1. Test panelinde doğru şubeyi seçin ve telefon siparişlerini etkinleştirin. Telefon eşleme bölümünden 8 haneli kod alın. Kod 5 dakika geçerlidir. Yeni kod, bekleyen önceki kodu iptal eder.
2. Test telefonuna imzalı `Kasa-Telefonu-Pilot.apk` dosyasını yükleyin. Sunucu alan adını `https://` ile girin. Sonuna `/api` eklemeyin. Cihaza bir ad verin, eşleme kodunu girin ve **Şubeyle eşle** düğmesine basın.
3. **Bağlantıyı kontrol et** düğmesiyle sunucunun bildirdiği şubeyi ve adresi doğrulayın. Bu adım çağrı oluşturmaz. İşletmenin mevcut arayan kimliği uygulamasını etkilememek için ayrı bir test hattı kullanın. Android’in arayan kimliği uygulaması olarak **Kasa Telefonu** seçildiğinde önceki arayan kimliği uygulamasının yerini alır. Ardından aktarım onayını işaretleyip **Aktarımı başlat** düğmesine basın. Eşleme tek başına aktarımı açmaz.
4. Test için rehberde kayıtlı olmayan bir Türkiye cep hattı kullanın. Telefonda gelen çağrı normal çalmalı, şubede tek bildirim görünmelidir. Çağrıyı kasada karşılayıp numarayla müşteri seçimini kontrol edin. Aktif sepete izinsiz ürün eklenmemelidir.
5. **Aktarımı durdur** bekleyen işleri iptal eder. Daha önce gönderilen istekler geri alınamaz. **Eşlemeyi kaldır** yerel kaydı hemen siler ve sunucudaki oturumu kapatmaya çalışır. İnternet yoksa panelden cihazı ayrıca iptal edin. Android ayarlarından önceki arayan kimliği uygulamanızı tekrar seçebilirsiniz.

[Şube kontrol listesi](../../docs/pos-karaali-android.md)

## Kapsam ve mahremiyet

- Manifestte yalnızca `INTERNET` izni var. Arayan kimliği rolünü kullanıcı ayrıca seçer. Android’in [CallScreeningService](https://developer.android.com/reference/android/telecom/CallScreeningService) hizmeti çağrıyı engellemeyen yanıtı ağ erişiminden önce verir. Mikrofon, rehber, arama geçmişi, SMS, ekran üstü gösterim ve telefon yanıtlama izni istenmez.
- Android, rehberdeki kişilerden gelen aramaları bu hizmete iletmeyebilir. Gizli numaralar, giden çağrılar, yabancı ve sabit numaralar iletilmez. Gerekirse kasada elle sipariş alın. VoIP ve santral desteği ayrıca gerekir.
- Onaylanan şubeye yalnız gelen cep numarası, olayın UUID’si ve UTC zamanı aktarılır. Eşleme aşamasında kod ve cihaz adı gönderilir. HTTPS yönlendirmeleri izlenmez. Kimlik bilgileri ve bekleyen olaylar Android Keystore anahtarıyla AES-GCM kullanılarak şifrelenir. Uygulama çağrı geçmişi tutmaz.
- Arka plan teslimatı Android JobScheduler’a bağlıdır. Bağlantı hatası, 408, 429 veya 5xx durumunda aynı olay kimliğiyle tekrar denenir. 270 saniyeden eski olaylar gönderilmez. Yeniden başlatma ve işletim sistemi kısıtları teslimatı engelleyebilir. 401 yerel bağlantıyı geçersiz kılar. 403 şube ayarlarının kontrolünü gerektirir.
- Doğrudan kuruluma uygun yerel test imzası kullanılır. Mağaza dağıtımı, üretim imzası ve işletmenin kişisel veri değerlendirmesi ayrıca gerekir.

## Derleme ve test

JDK 17 veya üstü, Android SDK Platform 35, Build Tools 35.0.0 ve zip gerekir. `ANDROID_HOME` SDK kökünü göstermelidir. Alternatif olarak `BUILD_TOOLS` ve `ANDROID_JAR` ayrı ayrı verilebilir.

```sh
./build.sh
JSON_JAR=/yerel/json-20250107.jar ./test.sh
```

Test için [org.json 20250107](https://repo.maven.apache.org/maven2/org/json/json/20250107/json-20250107.jar) kullanılır. SHA-256 değeri `85d4c1ab192d3117fd02c7fff1ec0fe63ade45cf56def7fe950ef060cf06e99f`. Bu kütüphane APK’ya eklenmez. Test, tüm HTTPS isteklerini bellekte taklit eder.

Derleme sonucu `build/Kasa-Telefonu-Pilot.apk`. Güncellemelerde aynı test anahtarını koruyun. `build/debug.jks` dosyasını paylaşmayın. Android 10 ve güncel Android sürümünde rol reddi, durdurup yeniden açma, çevrimdışı beklerken eşleme değişimi, ikinci kasadan yanıt, sunucudan cihaz iptali ve ekran kilitliyken çağrı senaryoları fiziksel cihazda ayrıca doğrulanmalıdır.
