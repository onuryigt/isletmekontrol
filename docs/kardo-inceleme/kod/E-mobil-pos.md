# E — Kardo Android POS uygulaması (KardoPOS 2.2.0) davranış raporu


> Not: PII denetimi için kod adlarındaki erişim anahtarı kelimesi `<jeton>`, çerez başlığı adı "Çerez" olarak yazıldı; değer yok.
Kaynak: `pos.js` (Hermes bayt kodundan hermes-dec ile çözülmüş, ~431 bin satır), jadx Java kabuğu (`com/kardoapp/KardoPOS/*`) ve AndroidManifest (`jadx-res/resources/AndroidManifest.xml`). Satır numaraları `pos.js` içindir. Uygulamaya özgü kod yaklaşık 390 860 ile 392 270 arasında, `Index` bileşeninde. Geri kalanı kütüphane: react-native-webview, notifee, Firebase Messaging, expo-camera, react-native-external-display, react-native-sound, react-native-device-info, react-native-orientation-locker ve AsyncStorage.

**Ana sonuç:** Uygulama ince bir WebView kabuğu. Yazıcı, ÖKC/ödeme cihazı, tartı, kiosk ve çevrimdışı kuyruk için **yerel kod yok**. Web'in gönderdiği `print_job`, `pos_device_command`, `toggle_top_most` ve `new_order` mesajlarını yerel taraf hiç işlemiyor; bunlar sessizce düşüyor. Bu sürümde yalnızca iki mesaj işleniyor: `ring_bell` ve `scan_barcode`.

Kodda bana (ajana) yönelik talimat içeren bir metin görmedim.

---

## 1. WebView köprüsü

### Yüklenen sayfa ve WebView ayarları
- Ana WebView şu adresi açıyor: `https://kardoapp.com` + `/pos_app`. Satış ekranı (`/pos_react`) doğrudan açılmıyor; sunucu `/pos_app` üzerinden yönlendiriyor. — `Index` 390872, dize `'/pos_app'` (392114)
- İstekle birlikte sabit bir çerez başlığı gidiyor: `Çerez: IPOS_IDENTIFIER_DEVELOPMENT=""` (değeri boş). Kalıntı gibi görünüyor; cihaz kimliği çerezle değil User-Agent ile taşınıyor (bkz. §6). — 392118, 391996
- WebView özellikleri:
  - açık olanlar: `javaScriptEnabled`, `domStorageEnabled`, `cacheEnabled`, `thirdPartyÇerezsEnabled`, `javaScriptCanOpenWindowsAutomatically`, `pullToRefreshEnabled: true`
  - `mixedContentMode: 'compatibility'`, `mediaPlaybackRequiresUserAction: false`, `androidLayerType: 'none'`
  - **`webviewDebuggingEnabled: true` sürüm (release) derlemesinde bile açık.**
  - Kaynak: `Index` içindeki WebView prop nesnesi (dize `'androidLayerType': 'none'`)
- Sayfa yüklenmeden önce yetenek bayrağı enjekte ediliyor: `window.KardoNative = Object.assign(window.KardoNative || {}, { barcodeScanner: true })`. Web'e bildirilen **tek** yerel yetenek bu (yazıcı veya ÖKC bayrağı yok). — 390870, `injectedJavaScriptBeforeContentLoaded`
- `userAgent`, cihaz kimliğini taşıyan özel bir dizeyle değiştiriliyor (§6). — `BuildAgent` 391296
- `onError` yalnızca `console.error({agent, ...})` yazıyor. Kullanıcıya hata ekranı ya da yeniden deneme gösterilmiyor. — `onError` 391999 / 392121

### Web → uygulama (`onMessage` → `MessageReceived`, 391896)
- `event.nativeEvent.data === 'ring_bell'`: **düz dize**, JSON değil. `RingBell()` çağrılıyor ve `bell.wav` çalıyor (§5). — 391896, dize `'ring_bell'`
- Diğer tüm mesajlar `JSON.parse` ediliyor (try/catch içinde; hata olursa sessizce dönüyor).
  - `action === 'scan_barcode'` ise tarayıcı dili `payload.language || 'tr'` alınıyor ve barkod modalı açılıyor. — dize `'scan_barcode'`
  - **Başka hiçbir `action` ya da `type` değeri işlenmiyor.** `print_job`, `pos_device_command`, `toggle_top_most`, `new_order`, tartı ve diğer adlar bütün pakette **hiç geçmiyor** (tarama sonucu: 0 eşleşme). Bu mesajlar hata veya geri bildirim olmadan atılıyor.
  - Sonuç: Web tarafı `print_job`'u yerel tarafa verince hemen "başarılı" sayıyor. Bu Android kabuğunda fiş **basılmadan kaybolur** ve kimse fark etmez.
- Müşteri ekranı WebView'ının `onMessage` işleyicisi yok; o ekran tek yönlü. — `Index`, ikinci WebView prop'ları

### Uygulama → web
- Barkod sonucu: `injectJavaScript("window.dispatchEvent(new CustomEvent('kardo:barcode', { detail: " + JSON.stringify({code, type}) + " })); true;")`. Önce modal kapanıyor (`setVisible(false)`), sonra olay ana WebView'a enjekte ediliyor. — `BarcodeScanned` 392199
- Uygulamadan web'e giden başka bir mesaj yok (tartı yok, durum ya da onay yok, `postMessage` cevabı yok).
- Uygulama arka plandan öne dönünce (`AppState` `inactive|background` → `active`) `StartupOperations` çalışıyor: agent doluysa **WebView `reload()` ediliyor**, ardından `BuildAgent` yeniden çalışıyor. Yani her ön plana dönüşte sayfa baştan yükleniyor; web tarafındaki bellek içi durum (açık sepet vb.) kaybolabilir. — `StartupOperations` 391104, AppState dinleyicisi (`/inactive|background/`)

### Gezinme olayları (`onNavigationStateChange`, 392144)
- URL `arka-ekran` ya da `customer-display` içeriyorsa durum çubuğu gizleniyor (tam ekran kip).
- URL `/pos_app` ile **bitmiyorsa**, yani eşleştirme bitip asıl POS sayfasına geçildiyse, `setupNotifications(agent, 'https://kardoapp.com')` ve `handleActivation(agent, host)` çağrılıyor ve FCM jetonu sunucuya kaydediliyor (§6).

## 2. Yazdırma
- **Yerel yazdırma katmanı yok.** Pakette ESC/POS üretimi, yazıcı sürücüsü, Sunmi/USB/Bluetooth yazıcı API'si, kağıt genişliği sabiti, kuyruk ya da yeniden deneme yok. `printer`/`Printer` 0 eşleşme; `Bluetooth` geçen yerlerin hepsi device-info kütüphanesinin kulaklık API'si.
- Java tarafında da yazıcı SDK'sı yok. Paket listesi şunlardan ibaret: externaldisplay, johnsonsu (rnsoundplayer), learnium (DeviceInfo), zmxv (RNSound), reactnativecommunity (webview, asyncstorage), swmansion, th3rdwave, google (firebase, mlkit), invertase, notifee ve expo modülleri. `sunmi|pavo|ingenico|hugin|escpos|BluetoothSocket` taraması: 0.
- Manifest'te USB ya da Bluetooth izni yok.
- Çıkarım: Bu uygulamada fiş ve mutfak yazdırma ya **sunucu tarafında** (bulut veya ağ yazıcısı ajanı) yapılıyor ya da başka bir ajan (masaüstü veya yerel servis) üstleniyor. Web'in `print_job` gönderdiği hedef bu APK olamaz; olası alıcı farklı bir kabuk (ör. Windows/Electron ajanı ya da başka bir Android sürümü). Bu sürümde mesaj düşüyor (§1).

## 3. `pos_device_command`
- Pakette **tanımlı değil** (0 eşleşme). Komut türü listesi bu APK'dan çıkarılamaz; yönlendirildiği uygulama başka bir kabuk olmalı.

## 4. ÖKC / yazar kasa / ödeme cihazı
- Pavo, Beko, Ingenico, Hugin, Halkbank ve Sunmi için ne JS'de ne Java'da kod, intent ya da kütüphane var.
- Manifest'te ödeme uygulamasına intent sorgusu ya da `<queries>` girdisi yok. Yalnız `org.chromium.intent.action.PAY` / `IS_READY_TO_PAY` var; bunlar WebView'ın Payment Request altyapısından geliyor, Kardo'ya özgü değil.
- Satış, iptal ve Z raporu akışı bu APK'da yok.

## 5. Tartı, barkod, müşteri ekranı, zil, uyku engelleme, kiosk

### Barkod (kamera ile)
- `BarcodeScannerModal` (427990) expo-camera `CameraView` kullanıyor: arka kamera, el feneri aç/kapa, tam ekran `Modal`, dikey ve yatay yönler.
- Desteklenen türler: `qr, ean13, ean8, upc_a, upc_e, code128, code39, code93, itf14, codabar, datamatrix, pdf417`. — 427945
- Modal 8 dilde: `tr, en, ru, uz, pl, ro, sr, nl`. İzin metni, "Ayarları Aç", "Barkodu… çerçeveye hizalayın", fener aç/kapa ve kapat düğmeleri var. — 427947–427962
- İzin reddedilmişse ve tekrar sorulamıyorsa `Linking.openSettings()` çağrılıyor. Uygulama `active` duruma dönünce izin yeniden kontrol ediliyor. — 428277, 428199
- `HandleScanned` (428335) şöyle çalışıyor:
  - kilit ref'i açıksa ya da `data` boşsa okumayı yok sayıyor (**çift okuma koruması**);
  - değilse kilidi kapatıyor, `Vibration.vibrate(80)` ile 80 ms titreşim veriyor ve `onScanned(data, type)` çağırıyor.
- Harici HID / USB barkod okuyucu için yerel destek yok; onlar klavye gibi doğrudan WebView'a yazıyor.

### Tartı
- Yok (`scale` geçen yerlerin hepsi stil ve animasyon kodu). Seri port ya da USB tartı kodu yok. Web'e tartı verisi gönderilmiyor.

### Müşteri ekranı (ikinci ekran)
- `react-native-external-display` kullanılıyor. `useExternalDisplay` (427642) `getScreens` ve `onScreenConnect/Change/Disconnect` olaylarını dinliyor.
- Harici ekran sayısı 0'dan büyükse ilk ekrana `ExternalDisplay` (`fallbackInMainScreen: true`) içinde ikinci bir WebView basılıyor. Bu WebView'ın adresi `https://kardoapp.com/pos_react/customer-display?v=<unix saniye>` (önbellek kırıcı). — 391992
- Bu WebView'da `pointerEvents: 'none'` ve `scrollEnabled: false` var; görüntü alanı (viewport) meta etiketi enjekte edilerek yakınlaştırma kapatılıyor.
- Ana ekranla bağı yalnız sunucu üzerinden: iki WebView arasında yerel köprü yok. Müşteri ekranı muhtemelen kendi kanalıyla (polling ya da soket) sepeti izliyor.

### Zil
- `RingBell` (391829): `bell.wav` (MAIN_BUNDLE) her seferinde `new Sound` ile yükleniyor. Ses `setCurrentTime(0)`, `setVolume(1)` ve `setPan(0)` ile ayarlanıp `play()` ediliyor; hata yalnız log'a yazılıyor.
- Push bildirimleri de aynı sesle geliyor: notifee kanalı `KardoPos` (`sound: 'bell'`), iOS tarafında `bell.wav`. — 406382

### Push / yeni sipariş bildirimi
- Firebase Messaging ve notifee kullanılıyor.
- Önde (foreground) ve arkada (background) gelen mesajlar `displayNotification` ile gösteriliyor. Başlık `notification.title` (yoksa `data.title`), metin `notification.body` (yoksa `data.body`). Varsayılan başlık "KardoPOS", varsayılan metin "Mesaj içeriği".
- Aynı `messageId` ikinci kez gösterilmiyor (son id ref'te tutuluyor). — `messageHandler` 406187
- "Yeni sipariş" uyarısı bu kanalla geliyor: `new_order` köprü mesajı değil, FCM push.

### Uyku engelleme ve yön
- `MainActivity.onCreate`: `getWindow().addFlags(128)` (= `FLAG_KEEP_SCREEN_ON`) ve ActionBar gizli. — MainActivity.java
- Yön kilidi:
  - Manifest'te `screenOrientation="fullUser"`.
  - Cihaz tablet ise `Orientation.unlockAllOrientations()` çağrılıyor. Telefonda `deviceType: 'Handset'` "phone" olarak işaretleniyor; `portrait_only` kaynağı okunuyor ama sonucu kullanılmıyor. — `Index` ilk etki, 391758
- Android ≤ 11'de geri tuşu uygulamayı kapatmıyor, `moveTaskToBack(false)` ile arka plana atıyor. — `invokeDefaultOnBackPressed`

### Kiosk
- Yok. `startLockTask` ya da cihaz sahibi (device-owner) kodu yok. `kiosk` geçen tek yer bir ikon adı.
- `SYSTEM_ALERT_WINDOW` izni manifest'te var ama JS'de kullanılmıyor. Web'in `toggle_top_most` mesajı da burada işlenmiyor.

## 6. Uygulama yapılandırması ve kimlik
- Paket kimliği `com.kardoapp.KardoPOS`, sürüm 2.2.0 (kod 19), Expo + React Native (yeni mimari), Hermes. — BuildConfig.java
- Sunucu adresi kodun içine gömülü: `https://kardoapp.com`. Ortam seçimi ya da ayar ekranı yok.
- **Cihaz kimliği (`syncUniqueId` / `BuildAgent`):**
  - AsyncStorage'da `kardo-device-uuid` anahtarına bakılıyor. Yoksa kimlik `getUniqueId()` + `-` + `getFirstInstallTime()` olarak üretilip kaydediliyor. Uygulama silinip yeniden kurulunca kimlik değişiyor, yani yeniden eşleştirme gerekiyor. — 391574, 391678
  - Kimlik User-Agent içinde gönderiliyor. Biçim: `Android->com.kardoapp.KardoPOS/(#version_number=…&build_number=…&os_version_number=…&device_uuid=…&device_language=tr&device_name=…&device_platform=<üretici>&device_type=<phone|Tablet…>#)`. — 391452
  - Dil User-Agent'ta sabit `tr`.
- **Eşleştirme ekranı:** agent hazır değilse WebView yerine dönen gösterge (spinner), "Cihaz Eşleştiriliyor" yazısı ve "Yenile" düğmesi gösteriliyor. Düğme `StartupOperations`'ı çağırıyor. — 392070
- `IPOS_IDENTIFIER` yalnız boş `IPOS_IDENTIFIER_DEVELOPMENT` çerez başlığında geçiyor. Gerçek eşleştirme sunucu tarafında, büyük olasılıkla User-Agent'taki `device_uuid` ile yapılıyor ve sonra oturum çerezi veriliyor (çıkarım).
- **FCM jetonu kaydı (`sendFcm<jeton>`, 406670):**
  - İstek: `POST {host}/devices/api/notification_<jeton>s`, gövde `{device_type:'android', fcm_<jeton>}`.
  - Başlıklar: `Accept/Content-Type: application/json` ve `Custom-User-Agent: <agent>`. Kimlik doğrulama, User-Agent ile oturum çerezi üzerinden.
  - Oturum başına bir kez gönderiliyor (`<jeton>Sent` ref).
  - Hata olursa yalnız log'a "Request failed" yazılıyor; yeniden deneme yok. — dize `'/devices/api/notification_<jeton>s'`
- **Güncelleme denetimi:** Yok. `expo-updates` ve CodePush yok; zorunlu güncelleme kontrolü de yok. İş mantığı web'de olduğu için güncellemeler sunucudan geliyor; kabuk ancak mağaza ya da APK ile güncelleniyor.
- **İzinler (Manifest):**
  - Kamera, `INTERNET`, `ACCESS_NETWORK_STATE`, `POST_NOTIFICATIONS`, `VIBRATE`, `WAKE_LOCK`
  - `RECEIVE_BOOT_COMPLETED`, `SCHEDULE_EXACT_ALARM`, `FOREGROUND_SERVICE` (notifee'den)
  - `SYSTEM_ALERT_WINDOW`, `READ/WRITE_EXTERNAL_STORAGE`
  - Firebase c2dm
  - `usesCleartextTraffic="false"`: düz HTTP kapalı. Bu yüzden yerel ağdaki bir HTTP ajanına WebView'dan doğrudan istek bile engellenirdi.
- Derin bağlantı şemaları: `kardopos://`, `com.kardoapp.KardoPOS://`, `exp+kardopos://`. Kodda işlenmiyor; Expo varsayılanı.

## 7. Çevrimdışı davranış
- Yok. Yerel sunucu, IndexedDB senkronu, istek kuyruğu ya da `NetInfo` kullanımı yok (`offline` geçen tek yer bir ikon adı).
- WebView yalnız `cacheEnabled: true` ile HTTP önbelleğine güveniyor. Ağ koparsa `onError` log'a yazıyor; kullanıcıya özel bir ekran gösterilmiyor. Ön plana dönüşteki otomatik `reload()` çevrimdışıyken sayfayı tamamen kaybettirebilir.
- Çevrimdışı satış ancak web uygulamasının kendi service worker'ı ya da yerel deposuyla mümkün olabilir; bu APK'da bunun izi yok.

---

## Bizim için öneri
1. **Yetenek el sıkışması:** Kabuk, sayfa yüklenmeden `window.<Native>.capabilities = {print:[...], ecr:[...], scale, barcode, customerDisplay, version}` enjekte etsin. Web, yetenek yoksa `print_job`'u yerel tarafa göndermesin ve kendi yoluna (bulut yazıcı ya da tarayıcı) düşsün. Kardo'nun yalnız `barcodeScanner` bayrağı var, bu yüzden yazdırma sessizce kayboluyor.
2. **İstek/yanıt protokolü:** Her köprü mesajı `{id, type, payload}` biçiminde olsun, yerel taraf `{id, ok, error}` ile cevap versin. Web, yazdırmayı ancak yerel "ok" gelince başarılı saysın; zaman aşımında hata ve yeniden deneme göstersin. Kardo'nun "gönderince onayla" modeli fiş kaybına açık.
3. **Bilinmeyen mesajı sessizce yutma:** Bilinmeyen `type` geldiğinde `{ok:false, error:'unsupported'}` dönülsün ve olay log'a yazılsın.
4. **Kalıcı yazdırma kuyruğu (POS-6):** Yazdırma işlerini yerelde kalıcı tutalım (SQLite). Durumlar: bekliyor → gönderildi → bitti/hata. Üstel geri çekilmeli yeniden deneme ve "tekrar bas" düğmesi olsun. Kuyruk yeniden başlatmada ve `reload`'da kaybolmasın.
5. **Ön plana dönüşte körlemesine `reload()` yapmayalım:** Yalnız oturum düşmüşse ya da sürüm değiştiyse yenileyelim. Açık sepet ve taslak yerelde saklansın.
6. **Cihaz kimliği:** Kimliği User-Agent'a gömmek yerine eşleştirmede verilen, imzalı ve iptal edilebilir bir cihaz jetonu (Keystore'da saklı) kullanalım. Yeniden kurulumda kimlik değişmesin. Eşleştirme ekranına kod veya QR ile eşleştirme ekleyelim.
7. **Push teslimini güvenilir yapalım:** Jeton kaydı başarısız olursa yeniden denensin ve jeton yenilenince (`on<jeton>Refresh`) tekrar gönderilsin. Yeni sipariş için push'a ek olarak açık soket ya da SSE kanalı da olsun. Ses kanalı kullanıcı tarafından kısılabilir; bunu ayar ekranında gösterelim.
8. **Güvenlik sıkılaştırma:** Sürüm derlemesinde `webviewDebuggingEnabled` kapalı olsun. `mixedContentMode` `never` olsun. Gezinme alan adımızla sınırlansın (`onShouldStartLoadWithRequest` beyaz listesi). Kullanılmayan izinleri (`SYSTEM_ALERT_WINDOW`, depolama) çıkaralım.
9. **Çevrimdışı mod (POS-10):** Ürün ve menü önbelleği, yerel sipariş numarası ve çevrimdışı sipariş kuyruğu olsun; bağlantı gelince idempotent anahtarla senkronlansın. Ekranda açık bir "çevrimdışı" şeridi göstereceğiz. Kardo'da bunlar hiç yok; burada net bir fark yaratabiliriz.
10. **Kamera tarayıcısından alınacaklar:** Çift okuma kilidi, 80 ms titreşim, fener düğmesi, çok dilli izin ekranı ve "Ayarları Aç" yönlendirmesi iyi örnekler. Bunlara ek olarak HID okuyucu için yerel tuş yakalama ekleyelim.

## POS eşlemesi
- **POS-1 (kabuk):** Kardo modeli = WebView + gömülü alan adı + User-Agent'ta cihaz kimliği + eşleştirme bekleme ekranı + `FLAG_KEEP_SCREEN_ON` + tablette serbest yön + ön plana dönüşte reload + FCM jeton kaydı. Bizde aynı iskeleti kurup şunları ekleyelim: yetenek el sıkışması, `{id,type,payload}`/yanıt protokolü, alan adı beyaz listesi, güvenli cihaz jetonu, debug kapalı.
- **POS-6 (yazıcı/KDS):** Kardo APK'sında yerel yazıcı yok; `print_job` düşüyor. Bizde kabukta ağ (TCP 9100), USB ve Bluetooth ESC/POS sürücüsü, kalıcı kuyruk, yanıtlı onay ve yeniden deneme olsun. KDS için zil ve FCM'e ek olarak gerçek zamanlı kanal (soket) kullanılsın.
- **POS-9 (ÖKC / cihaz komutları):** Kardo'da `pos_device_command` ve ÖKC entegrasyonu yok. Bizde komut kümesi açık bir şemayla tanımlansın (satış, iptal, Z/X raporu, durum sorgusu); her komut idempotent `id` ve yanıt/hata kodu taşısın. Desteklenen cihazlar yetenek listesiyle bildirilsin.
- **POS-10 (çevrimdışı):** Kardo'da çevrimdışı katman yok (yalnız HTTP önbelleği). Bizde yerel veritabanı, çevrimdışı sipariş ve yazdırma kuyruğu, senkron çakışma kuralları ve çevrimdışı göstergesi olsun.

---

## Alıntı kaydı
| kaynak (pos.js işlev/dize) | ne için |
|---|---|
| 390870 `window.KardoNative = Object.assign(… { barcodeScanner: true })` | web'e bildirilen tek yerel yetenek |
| `MessageReceived` 391896, `'ring_bell'` / `'scan_barcode'` | işlenen köprü mesajları |
| `BarcodeScanned` 392199, `CustomEvent('kardo:barcode', { detail: … })` | uygulamadan web'e barkod olayı |
| 392114 `'https://kardoapp.com'` + `'/pos_app'` | yüklenen ana adres |
| 391992 `'/pos_react/customer-display?v='` | müşteri ekranı adresi |
| 392118 `Çerez: IPOS_IDENTIFIER_DEVELOPMENT=""` | boş kimlik çerezi |
| 391452 `'Android->com.kardoapp.KardoPOS/(#version_number='` ve `&device_uuid=` vb. | User-Agent'ta cihaz kimliği biçimi |
| 391574 `'kardo-device-uuid'` | AsyncStorage kimlik anahtarı |
| `onNavigationStateChange` 392144, `'arka-ekran'`, `'customer-display'`, `endsWith('/pos_app')` | tam ekran ve bildirim kurulum tetiği |
| `sendFcm<jeton>` 406670, `'/devices/api/notification_<jeton>s'`, `{device_type:'android', fcm_<jeton>}` | push jetonu kaydı |
| 406382 `{'id': 'KardoPos', 'name': 'KardoPos', 'sound': 'bell'}` | bildirim kanalı |
| `RingBell` 391829, `'bell.wav'` | zil sesi |
| 427945 barkod türleri dizisi | desteklenen barkod biçimleri |
| 427947 dil anahtarları `tr, en, ru, uz, pl, ro, sr, nl` | tarayıcı dilleri |
| `HandleScanned` 428335, `Vibration.vibrate(80)` | çift okuma kilidi ve titreşim |
| WebView prop nesnesi: `webviewDebuggingEnabled: true`, `mixedContentMode: 'compatibility'` | güvenlik bulgusu |
| MainActivity.java `getWindow().addFlags(128)`, `moveTaskToBack(false)` | ekranı açık tutma, geri tuşu |
| AndroidManifest `usesCleartextTraffic="false"`, `screenOrientation="fullUser"` | ağ ve yön yapılandırması |
