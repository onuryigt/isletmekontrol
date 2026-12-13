# 17 · Kardo internet kesilince ne yapıyor (REA ile)

İstek: Kardo'nun internet kesintisindeki davranışını REA ile incelemek. Tarih: 14 Aralık 2026.
Kaynaklar:
- Satış ekranı (pos_react 1.94.0) kaynak haritasından çıkarılan yerel dosyalar.
- Android paketleri.
- Girişsiz ekranda canlı çevrimdışı deneme.

Gösterim:
- `[REA: …]` bulgunun hangi REA aracından ve kanıtından geldiğini gösterir.
- "Koddan okundu": REA'nın işaret ettiği dosyanın ilgili satırları okundu.
- "Çıkarım": kodda açık yazmıyor, yorum.

## Kısa sonuç
- **Bulut kipi:** Kardo'nun normal kurulumu, kardoapp.com üzerinden çalışan tarayıcı uygulaması.
  - İnternet kesilince satış durur.
  - Bekleyen işlem kuyruğu yok, yeniden deneme yok, yerel kayıt yok.
  - Bu bilinçli bir karar. Kaynakta şu not var (çeviri): "Çevrimdışı kuyruk yok: internet gerektiren işlemler çevrimdışında yönetilmez (2026-11-06 kararı)."
- **Yerel sunucu kipi (KardoOffline):** Ayrı bir yerel sunucu var.
  - Uygulama yerel ağdaki bir adresten (localhost ya da IP, port ≥ 5000) açılırsa tüm API'ler yerel sunucuya gider.
  - Anlık kanal yerel SignalR'a bağlanır.
  - Yazdırma işleri yerel sunucuda kalıcı kuyrukta tutulur.
  - Yalnız paket servis platformu işlemleri buluta gider ve internet ister.
- **Uygulama ön belleği:** Uygulama kendi dosyalarını önbelleğe almıyor; service worker yok.
  - Canlı denemede sayfa çevrimdışında yeniden açıldı. Ekran dosyaları tarayıcı önbelleğinden geldi, PIN ekranı göründü.
  - Ama ürünler, sürüm ve giriş sorgularının hepsi "internet yok" hatasıyla düştü.

## 1. Satış ekranı (bulut kipi)
REA ile analiz edilen dosyalar: `helpers/http.js`, `socket/*`, `components/Footer/*`, `operations/TableLockOperations.js`, `helpers/utils.js`, `components/LockScreen/LockScreen.js`.
- REA analizi `ev_7f951d8f…` (`analyze_javascript_application`, tam anlamsal).
- "offline" izi `ev_1f1c199f…` (`trace_application_feature`). İz şu birimlere vardı:
  - `helpers/utils.js` içinde `isOfflineMode`, `DomainResolver`, `CloudDomainResolver`, `CableUrl`.
  - Bunlardan `helpers/http.js` ve `socket/connection.js` dosyalarına.

| Soru | Bulgu | Dayanak |
|---|---|---|
| İstek hatasında ne oluyor | Tek bir `apiRequest` var (axios). Hata olursa `network_error: true` ve `status: 500` döner; yeniden deneme yok. Ekran çoğu yerde hata metnini gösteriyor. | [REA: ev_1f1c199f… izi → http.js], koddan okundu |
| Bekleyen işlem kuyruğu | Yok. Kaynakta açık not var (yukarıda). | koddan okundu (http.js) |
| Yerel depolama | Kalıcı olan yalnız `shop` ve `app` durumu (redux-persist → localStorage). Adisyon, masa ve ödeme durumu kalıcı değil. IndexedDB kullanımı bulunmadı. | koddan okundu (`store/store.js`); IndexedDB için dosya taraması |
| Service worker | Yok. Canlı denemede sayfada çalışan worker 0. | [REA: inspect_web_page ev_c589e821…, ev_79809160…] |
| İnternet göstergesi | Alt çubukta "İnternet bağlantınız bulunmamaktadır" uyarısı var. Koşul: tarayıcının `navigator.onLine` değeri ve yerel sunucudan gelen `connectivity_changed` bilgisi. Bulut kipinde ikinci değer hep "var" kalıyor. **Çıkarım:** kablosuz ağ çalışıp modemin interneti gittiğinde uyarı çıkmaz. | koddan okundu (`StatusPanel.js`; kaynak yorumu da bunu söylüyor) |
| Anlık kanal kopunca | Bağlantı durumu tutuluyor ama yalnız konsola yazılıyor; ekranda gösterge yok. | [REA: ev_7f951d8f… kapsamı], koddan okundu (`SocketConnection.js`) |
| Masa kilidi kalp atışı | 4 saniyede bir `PUT tables/:id/lock` gönderiliyor. Ağ hatasında sessizce bir sonraki atışı bekliyor ("TTL'e güveniriz"). Kesinti uzarsa kilidin sunucuda süresi dolar; başka cihaz masayı alabilir. Bu durum ancak bağlantı dönünce `lost` cevabıyla anlaşılır. | [REA: ev_7f951d8f… zamanlayıcı ilişkileri], koddan okundu (`TableLockOperations.js`) |
| Ödeme sırasında kesinti | Ödeme isteği ağ hatası alırsa hata penceresi açılıyor, iş orada bitiyor. Kuyruk ya da tekrar yok. Kart cihazı sonucu anlık kanaldan geliyor; yedek olarak en az 2 saniye arayla `GET restaurant_transactions/:id` ile soruluyor. İstek sunucuya ulaşıp cevap kaybolduysa istemci bunu bilmiyor. | koddan okundu (`ReceiptItemOperations.js` 1238-1283, `Payment.js` 350-357) |
| Sayfa yenilenince | Ekran açılıyor (dosyalar tarayıcı önbelleğinden), PIN ekranı görünüyor. Ama giriş, ürün, sürüm ve QR istekleri `ERR_INTERNET_DISCONNECTED` ile düşüyor; satış yapılamaz. | [REA: capture_browser_scenario ev_3141c5cd…] |

## 2. Yerel sunucu kipi (KardoOffline)
REA izi `ev_1f1c199f…` `isOfflineMode` ve `CableUrl` birimlerine vardı; aşağısı koddan okundu (`helpers/utils.js`, `socket/connection.js`, `helpers/http.js`).
- **Nasıl devreye giriyor:** Ayar ile değil, adresle.
  - Aynı satış ekranı uygulaması yerel ağdaki bir adresten açılırsa (localhost ya da IP, port ≥ 5000) "çevrimdışı kip" sayılıyor.
  - Bu durumda API kökü `…/pos/api`, anlık kanal aynı adreste `/cable` (Microsoft SignalR, kendiliğinden yeniden bağlanır).
- **Yerel sunucu:** Kaynak yorumlarında adı "KardoOffline server", "SocketHub" ve "AuthMiddleware".
  - **Çıkarım:** SignalR ve bu adlar bir .NET sunucusuna işaret ediyor.
  - Hangi cihazda çalıştığı (Windows kasa mı, ayrı makine mi) koddan **bilinmiyor**.
- **İnternetsiz süren işlemler:** `target: 'cloud'` işaretli olmayan her `apiRequest` yerel sunucuya gidiyor. Bu, adisyon, ürün, ödeme ve masa işlemlerinin tamamı demek. Yerel sunucunun bunları gerçekten işleyip işlemediği istemciden **bilinmiyor**.
- **İnternet isteyenler:** Paket servis platformu siparişleri, yazdırma, ÖKC fişi ve kurye listesi. Bunlar `target: 'cloud'` ile her zaman buluta gidiyor. Kesintide "Bu işlem için internet gerekli" uyarısı çıkıyor ve iş kuyruğa alınmıyor.
- **Buluta eşitleme:** İstemci tarafında eşitleme kodu yok; eşitlemeyi yerel sunucu yapıyor olmalı. Yöntemi **bilinmiyor**. Yerel sunucu buluta erişimi değişince satış ekranına `connectivity_changed {internet_up}` gönderiyor.
- **`offline_configuration` ve `offline_test_active`:** Satış ekranı kaynağında hiç okunmuyor (dosya taraması, 0 eşleşme). Bu ayarları muhtemelen yerel sunucu ya da panel kullanıyor. Panel kaynağı (kaynak haritası yok) bu turda incelenmedi. Ne yaptıkları **bilinmiyor**.
- **Mali cihaz:** Mali cihaz komutları (`pos_device_command`) cihaz grubuna gidiyor. Satış ekranı bunları kabuğa iletiyor (Windows WebView2, CefSharp ya da React Native WebView); tarayıcı mali cihazla doğrudan konuşamıyor.

## 3. Telefon uygulamaları (POS kabuğu, Boss, HR)
**Kurulum (14 Aralık 2026, işletme sahibinin onayıyla):** REA'nın Android sağlayıcısı için `jadx-headless-mcp-0.8.0-all.jar` indirildi. SHA-256 doğrulandı (`4b9a01c2…0a2372`). Mevcut Homebrew JDK 21 kullanıldı. `rea doctor --provider jadx`: sağlıklı. Çalışan REA MCP sunucusu bu ayarı görmediği için Android araçları aynı REA 7.1.0 sürümünün komut satırından (`rea search-android-classes`, `rea inspect-android-class`) çalıştırıldı.

**Bulgular (JADX ile, Java/Kotlin katmanı):**
- Üç uygulamada da Kardo'ya ait Java sınıfları yalnız kabuk: `MainActivity`, `MainApplication`, `BuildConfig`, `R`. POS kabuğu sınıf incelemesi [REA: inspect_android_class ev_d2cb9527…]. Bu, iş mantığının tamamen React Native (Hermes) paketinde olduğunu gösteriyor.
- Kayıtlı yerel modüller (sınıf adı aramaları, `search_android_classes`):
  - Üçünde de `AsyncStorage` (anahtar-değer depolama) ve React Native ağ modülü var.
  - POS kabuğu ve HR'de `react-native-webview` var. POS kabuğu satış ekranını WebView içinde açıyor; bu, satış ekranı kaynağındaki `ReactNativeWebView` köprüsüyle uyumlu.
  - Üçünde de `NetInfo` (bağlantı durumu modülü) sınıfı **bulunmadı**.
  - `androidx.sqlite` / `androidx.room` sınıfları var, ama bunlar kütüphane bağımlılığı olarak geliyor. Uygulamanın yerel veritabanı kullandığı buradan **kanıtlanamaz**.
- **Kesintideki davranış:** ekran, kuyruk, yeniden bağlanma ve yerel sunucuyla ilişki Hermes bayt kodunda. JADX bunu okumuyor. REA'nın JS analizi de hermes-dec çıktısını ayrıştıramadı [REA: ev_c8333296…]. Bu yüzden bu sorular REA ile **cevaplanamadı** ve başka yolla doldurulmadı.
- **Çıkarım:** POS kabuğu satış ekranını WebView'da açtığı için kesintide büyük olasılıkla 1. bölümdeki web davranışını gösterir. NetInfo olmaması, uygulamanın bağlantı durumunu yerel modülle izlemediğine işaret ediyor. İkisi de doğrulanmadı.

## 4. Yazdırma ve ÖKC
- **Yerel sunucu kipinde** (koddan okundu, `socket/connection.js`):
  - Yazdırma işleri yerel sunucuda **kalıcı kuyrukta**; teslim "en az bir kez".
  - Satış ekranı işi kabuğa iletir, sonra `PUT print_jobs/:id` ile onaylar. Onay başarısız olursa 3 saniye sonra bir kez daha dener.
  - Kabuk yoksa onay vermez; iş, yazdırabilen bir cihaz için beklemede kalır.
  - Bağlanınca ve her yeniden bağlanmada `GET print_jobs` ile bekleyen işler çekilir. Cihaz grubuna yeniden katılınır.
  - Böylece yerel ağda kesintide yazdırma işi kaybolmuyor.
- **Bulut kipinde:**
  - Mutfak ekranına giden `new-order-print` anlık kanal mesajı; kanal kopuksa geldiği an kaçar. Yeniden bağlanınca bekleyenleri çekme kodu bulunmadı.
  - Kaynakta bu yolla ilgili "ara sıra kaybolan siparişler" için geçici tanı kaydı var. Kaybın nedeni **bilinmiyor**.
  - Android kabuğun `print_job` mesajını sessizce bıraktığı pos/15'te görülmüştü.
- **ÖKC fişi (paket servis):** `orders/:id/print_okc_ticket` buluta gidiyor; internetsiz çalışmıyor, kuyruğa alınmıyor.

## 5. Canlı doğrulama (girişsiz ekran)
- REA'nın bağlandığı ayrı ve geçici bir Chrome profilinde `kardoapp.com/pos_react/` açıldı. Giriş ya da PIN denenmedi, kayıt yazılmadı.
- **Kesintiyi kim açtı:** REA'nın tarayıcı yakalama aracında ağ kesme seçeneği yok (izinli eylemler: goto, click, fill, press, select_option, check, uncheck, wait_for, request, wait_for_timeout). Bu yüzden ağ, REA dışında ayrı bir CDP oturumuyla kesildi (`Network.emulateNetworkConditions offline`). Kesik ağdaki davranışı REA yakaladı.
- **Bulgular:**
  - Yeniden açılışta belge, ana JS ve CSS 200 döndü (0,5–14 ms). **Çıkarım:** tarayıcı önbelleğinden geldiler.
  - `GET authentications`, `GET products`, `GET version`, `POST qr_codes` ve analitik istekleri `net::ERR_INTERNET_DISCONNECTED` ile düştü [REA: ev_3141c5cd…].
  - Ekranda PIN tuş takımı görünüyor [REA: inspect_web_page ev_79809160…]. Erişilebilirlik metninde kesinti uyarısı bulunmadı. Metnin yalnız ilk 60/168 düğümü okundu.
- Deneme bitince tarayıcı kapatıldı ve profil silindi.

## Bizim için sonuç: Kardo'yu geçmek için çevrimdışında en azı
1. **Bulut kipinde de satış durmasın.**
   - Adisyon, kalem ve ödeme işlemleri cihazda kalıcı bir kuyruğa (IndexedDB) yazılsın.
   - Her işlem bir kimlik anahtarıyla (idempotency) gönderilsin ve bağlantı gelince sırayla gitsin.
   - Kardo'da bu hiç yok; kendi kararlarıyla kapalı.
2. **Ödemede cevap kaybı güvenli olsun.** Ödeme isteği kimlik anahtarıyla gitsin. Cevap kaybolursa aynı anahtarla sorulsun; çift tahsilat olmasın.
3. **Gerçek internet göstergesi olsun.**
   - Yalnız `navigator.onLine` değil, sunucuya düzenli yoklama ve anlık kanal durumu birlikte kullanılsın.
   - Kanal kopukluğu ekranda görünsün. Kardo'da kablosuz ağ var ama internet yokken uyarı çıkmıyor.
4. **Uygulama kabuğu önbellekte olsun.** Service worker ile ekran ve son menü/fiyat verisi çevrimdışında açılsın. PIN girişi yerelde doğrulanabilsin; personel PIN'inin özeti cihazda tutulsun.
5. **Masa kilidi kesintiye dayanıklı olsun.** Kesintide kilit yerelde tutulsun. Bağlantı dönünce çakışma açıkça gösterilsin; Kardo'da sessizce TTL'e bırakılıyor.
6. **Yazdırma kuyruğu kalıcı ve onaylı olsun.** Kardo'nun yerel kipindeki "kalıcı kuyruk + onay + bağlanınca çek" modeli bulutta da uygulansın.
7. **Yerel sunucu (isteğe bağlı, ikinci adım).** Kardo'nun asıl çevrimdışı çözümü yerel ağ sunucusu. Bizde önce 1-6 yapılsın; çok kasalı işletmeler için yerel sunucu sonra düşünülsün.

## Yapılmayanlar
1. **Telefon uygulamalarının kesinti davranışı (3. bölüm):** kısmen yapıldı. JADX kuruldu; Java katmanı incelendi. Davranış Hermes bayt kodunda ve REA bunu okuyamıyor.
   - Ne gerekiyor: REA'nın Hermes bayt kodu desteği; ya da işletme sahibinin telefonunda, REA'nın ADB araçlarıyla uçak kipinde gözlem (kayıt yazmadan).
2. **Yerel sunucunun kendisi (KardoOffline):** incelenmedi.
   - Neden: kurulum dosyası elimizde yok.
   - Ne gerekiyor: Windows kurulum paketi. REA ile .NET analizi (`inspect_managed_artifact`) yapılabilir.
3. **`offline_configuration` ve `offline_test_active`:** ne yaptıkları bilinmiyor.
   - Neden: satış ekranında okunmuyorlar; panelin kaynak haritası yok; yerel sunucu yok.
   - Ne gerekiyor: yerel sunucu paketi ya da panel paketinin REA ile analizi.
4. **Oturumlu ekranda kesinti denemesi:** yapılmadı.
   - Neden: giriş ve PIN gerekir; ajan giriş yapmaz. Adisyonlu denemede kayıt yazılır.
   - Ne gerekiyor: işletme sahibinin kendi oturumunda, REA izlerken, kayıt yazmadan ağı kesmesi.
5. **Çevrimdışı ekrandaki metnin tamamı:** okunmadı. Yalnız ilk 60 erişilebilirlik düğümü okundu.
6. **REA'nın tarayıcı aracında ağ kesme seçeneği yok.** Kesinti REA dışından açıldı; yakalama REA ile yapıldı.
