# E15 · Ayarlar ve son kullanım kontrolü

## Uygulama planı

1. §2.11 ve §3 taramasını önceki paketlerle karşılaştır. Ayarlar bölümünde P0 satırı yok. P1 dil (A·S-15/01,02,04), bileşen (B·A1/04), kiosk ve QR (X-08/10,11), ürün listeleri (X-L01/11,12 ve X-L02/02–05), cüzdanlar (X-L03/11,12).
2. P1 X-08/12 müşteri mobil bahşiş tercihini kasadan ayır. A·S-04, C·P3-18 ve §7/15 için şube, işletme, profil ve terminali geçerli değer ve kaynakla birlikte özetle.
3. P1 A·S-02/10–13, X-26/02 ve P2 A·S-02/06, X-26/01,06. Kilit ve gezinme, kısayollar, bağlantı uyarısı ve süreleri. A·P-97/05,10 için cihazdan panele kodu ekle. Y-16 yenileme ve betik güvencesini doğrula.
4. P2 C·P3-06/15,16 ve D·A3/06 zil, renk ve kuver. X-08/05 mola anahtarı. X-L01/01–10,19–22, X-L02/06–08, X-L03/05,09,10,27–33 kurulum, yöntem, görünüm ve doğrulama. X-A01/09 kapsam sınırını doğrula. P3 X-L03/06–08,14–26 görünümlerini de kontrol et.
5. 360 px, tablet ve kasa akışlarını, dokunuşları, tuşları ve kesintiyi sınayıp sonuçları kaydet. Hesap yalıtımı ve yönetici koşusu için e2e ekle.

## Kapsam ve kararlar

Kıyas raporunun §2.11 tablosunda 50 YOK ve 13 KISMEN satır var. Önceliğe göre dağılım 15 P1, 32 P2 ve 16 P3. §3 ve §7/15 ile kabuk, tanımlı cihazlar, terminal çalışması ve kopma tablolarını ayrıca taradım. Aşağıda aralıkların iki ucu da dahil. Dosyalar API için `apps/api/src/pos/`, satış için `apps/web/src/pages/pos/`, panel için `apps/web/src/pages/panel/pos/` altında.

<details>
<summary>§2.11 satır dizini · kıyas anındaki durum</summary>

| Öncelik | Durum | Kimlikler |
| --- | --- | --- |
| P1 | KISMEN (2) | A·S-15/04, B·A1/04 |
| P1 | YOK (13) | A·S-15/01, A·S-15/02, X-08/10, X-08/11, X-08/12, X-L01/11, X-L01/12, X-L02/02, X-L02/03, X-L02/04, X-L02/05, X-L03/11, X-L03/12 |
| P2 | KISMEN (11) | C·P3-06/15, C·P3-06/16, D·A3/06, X-08/05, X-L01/01, X-L01/09, X-L01/10, X-L02/06, X-L02/07, X-L02/08, X-A01/09 |
| P2 | YOK (21) | X-L01/02, X-L01/03, X-L01/04, X-L01/05, X-L01/06, X-L01/07, X-L01/08, X-L01/19, X-L01/20, X-L01/21, X-L01/22, X-L03/05, X-L03/09, X-L03/10, X-L03/27, X-L03/28, X-L03/29, X-L03/30, X-L03/31, X-L03/32, X-L03/33 |
| P3 | YOK (16) | X-L03/06, X-L03/07, X-L03/08, X-L03/14, X-L03/15, X-L03/16, X-L03/17, X-L03/18, X-L03/19, X-L03/20, X-L03/21, X-L03/22, X-L03/23, X-L03/24, X-L03/25, X-L03/26 |

</details>

### Kapatılanlar

| Öncelik ve kimlik | Davranış ve dosya | Sınama |
| --- | --- | --- |
| P1 · §7/15 | Terminal kartındaki **Şube ve terminal özeti** işletme, şube, saat dilimi, gün başlangıcı, QR yayın durumu, kiosk, yazıcılar, köprüler, çekmece, rol, profil, çevrimdışı satış ve geçerli POS değerlerini gösterir. Arama kaynakta da çalışır. İşletmeden farklı olanlar ayrıca süzülebilir. İşletme bağlantısı seçili işletmeyi taşır. `terminals.service.ts`, `TerminalSummary.tsx`, `PosTerminalsPage.tsx`, `settingsLayers.ts`, `common.tsx`, `PosSettingsPage.tsx` | `posSettings.test.tsx`, `pos-settings-e15.e2e-spec.ts` |
| P1 · §7/15, A·S-02/05 (P3) | Satış yolu, şube ve terminal başlığı, dar ekranda kilit ve menü ilk satırda, bağlantı ayrı satırda. Alt sekmelerde sayaç ve QR mesai. Alt+L kilit, Alt+B satışta bekleyenler. Yazı yazarken ve menü veya pencere açıkken bu iki tuş devre dışı. Diğer işlemler menüsünde bağlama göre F2, F4, F6, F7, Esc ve seçenek tuşları. `TopBar.tsx`, `TerminalTools.tsx`, `PosShell.tsx`, `ConnectionIndicator.tsx` | `SettingsE15.test.tsx`, `h-settings-e15.mjs` |
| P1 · A·S-15/04 | Mevcut İngilizce seçimine kabuk menüsü, kısayol yardımı, durum listesi ve kesinti metinleri eklendi. `PosShell.tsx`, `TopBar.tsx`, `ConnectionIndicator.tsx` | `SettingsE15.test.tsx`, `TerminalE08.test.tsx` |
| P1 · X-08/12 | İşletmede **Mobil menüde bahşiş öner** varsayılan kapalı. Fiyatı açık masa sepetinde sunucu işletmenin yüzdeleriyle kuruşa yuvarlar. Öneri kioskta ve fiyatı gizli sepette yok. Kasa, toplam ve ödeme komutları değişmez. `profiles.service.ts`, `settings.ts`, `qr/mobile-tips.ts`, `qr/qr.service.ts`, `delivery/MobileMenu.tsx`, `SettingsEditor.tsx` | `settings-e15.spec.ts`, `posSettings.test.tsx`, `delivery/Guest.test.tsx`, iki hesaplı e2e |
| P1 · X-26/02 | Şubenin POS ve baskı köprüleri için ekranda altı saniyelik canlılık süresi. Yazıcının kendi köprüsü öncelikli. Bulut yazıcısı yerel köprü aramaz. Atama yoksa kesinti üretilmez. Ödeme cihazı kapalıyken de izlenir. `bridge-status.ts`, `edocument/fiscal.controller.ts`, `edocument/fiscal.service.ts`, `FiscalTools.tsx` | `settings-e15.spec.ts`, `SettingsE15.test.tsx` |
| P2 · X-26/01,06 | Menüde tarayıcı ağı, sunucu yanıtı ve canlı akış ayrı görünür. Şeritte ağ, köprü, cihaz sırasındaki ilk sorun ve gönderilmemiş işlem sayısı en çok 60 saniye kalır. Düzelirse hemen kalkar. Üst göstergeden ayrıntı ve kuyruk açılır. `PosShell.tsx`, `TerminalTools.tsx` | `SettingsE15.test.tsx`, `PosD1a.test.tsx`, `PosOffline.test.tsx` |
| P2 · X-08/05 | İşletmede **Satış terminalinde mola QR kodu** varsayılan açık. Kapalıysa sunucu mola kodu üretmez. Giriş ve çıkış kodu kalır. Profil ve terminal iki yeni işletme ayarını ezemez. `terminal-access.controller.ts`, `AttendancePanel.tsx`, `settings.ts`, `profiles.service.ts`, `SettingsEditor.tsx` | `settings-e15.spec.ts`, `SettingsE15.test.tsx`, `posSettings.test.tsx`, iki hesaplı e2e |
| P2 · C·P3-06/15,16 | Eski pasif zil ve hesap rengi satırları doğrudan yazdırma ayarlarına gider. Arama ve yalnız değişenleri gösterme taslağı korur. `apps/web/src/lib/posFloor.ts`, `SettingsEditor.tsx` | `posSalonExtras.test.tsx`, `posSettings.test.tsx` |
| P2 · A·P-97/05,10 | Cihazda altı hane göster, panelde seçili şubeye gir, cihazda işletme, şube ve terminali doğrula. Panelden sekiz karakter alma ve aynı cihazda eşleme korunur. Süresi dolan panel kodu pencerede yenilenir. `device-pairing.ts`, `terminals.service.ts`, `pos.controller.ts`, `pos.dto.ts`, `PairScreen.tsx`, `PosScreenPage.tsx`, `posApi.ts`, `PosTerminalsPage.tsx` | `settings-e15.spec.ts`, `SettingsE15.test.tsx`, `posSettings.test.tsx`, iki hesaplı e2e |

### Zaten var

| Öncelik ve kimlik | Kodda doğrulanan karşılık |
| --- | --- |
| P1 · A·S-15/01,02,04 ve X-01/01–06 | E08 dil sırası ve varsayılan dil `SettingsEditor.tsx:79–91`, `terminalLanguage.ts:15–31`. İngilizce marş kararı `SaleScreen.tsx:1607–1618`. Diğer altı sözlük `terminalWords.ts:4–154`. |
| P1 · B·A1/04 | E07 menü bileşenlerini ayrı istasyonlara yönlendirir. `kitchen/kitchen-routing.ts:121–140`, `kitchen/kitchen-routing.spec.ts:133`. |
| P1 · X-08/10, C·P3-18/05 | E12 şube kiosk tercihi `delivery/Settings.tsx:138`, kiosk rol denetimi ve sipariş `qr/qr.service.ts:51,107,212`. |
| P1 · X-08/11 | E13 QR bakiye yükleme anahtarı `PosLoyaltyProgramPage.tsx:134`. |
| P1 · X-L01/11,12 ve X-L02/02–05 | E13 kazanım ve ödül listeleri, tek ürün, kategori ve tümünü ekleme `PosLoyaltyProgramPage.tsx:156–161,218–226`. |
| P1 · A·S-02/10–13, P2 · A·S-02/06, A·S-03/04–07 | E08 alt sekmeler ve PIN öncesi kasa, gider, mutfak hedefleri `TerminalTools.tsx:88–98`, `PinScreen.tsx:100–102,135–146,179`. |
| P1 · C·P3-18/07,12, P2 · A·S-04/08,09 | E07 fiş yazıcısı, baskı köprüsü ve çekmece `printers/PosPrintersPage.tsx:120–142`. POS köprüsü `PosTerminalsPage.tsx:369`, aynı şube denetimi `terminals.service.ts:201–206`. |
| P1 · X-17/03,06,07 | Kalıcı kuyruk, kesikken kilit, yeniden giriş ve açılış `useLease.ts:8–11,22`, `PosScreenPage.tsx:77`, `PosOffline.test.tsx:26,82,105,136`. |
| P2 · C·P3-06/15,16 | Elle zil numarası sorusu `kds/TerminalKitchen.tsx:176,230`, gri masa ve rozet `FloorScreen.tsx:632–637,706,733`, yazdırma tercihleri `receipts/PosPrintSettingsPage.tsx:9,48`. |
| P2 · D·A3/06 | Kişi başı servis ücretinde sayı sorulur `useTicketOps.tsx:507,699–705`. Sunucu sayıyı zorunlu tutar `ticket-ops.ts:592–599`. |
| P2 · X-L01/01–10 | Genel bakış, kurulumu tamamlama ve sıfırlama, sekiz adımlı ileri geri tur, yöntem ve görünüm `PosLoyaltyProgramPage.tsx:12–29,108–136,193–195`. |
| P2 · X-L01/19–22 | Canlı örnek ve üç önizleme `PosLoyaltyProgramPage.tsx:168–182`. |
| P2 · X-L02/06–08 | Geçerli yöntemler, kaydet ve iptal `PosLoyaltyProgramPage.tsx:129–136,193–195`. |
| P2 · X-L03/05,09,10, P3 · X-L03/06–08,14–26 | Tema, simge, iki logo, konum ve e-posta tercihi `PosLoyaltyProgramPage.tsx:12–29,144–155`. Doğrulama iletisi aşağıdaki dış bağımlılıklar arasında. |
| P2 · X-L03/27–33 | İki damga ızgarası, üye ve ödül, örnek kodu düzenleme, arka plan ve QR indirme `PosLoyaltyProgramPage.tsx:168–182`. E13 bileşen kanıtı `posLoyalty.test.tsx:34,65,71`. |
| P2 · X-A01/09 | Ayrı panelde sağlayıcı seçimi zaten var. Kıyas §2.11 satır 2909'daki ayar sekmesinin 39–44 ve 124. satırları. Paket 56 sınırı korundu. |
| Y-16 | Satış ekranında betik kaynağı `deploy/Caddyfile:89`, `posCsp.test.ts:10–16`. Yenilemede açık adisyon `PosD1a.test.tsx:563`. |

## Kardo'ya göre fazlamız ve kullanım kaydı

Şubeye ait durumu ve terminaldeki her değerin kaynağını tek kartta karşılaştırma, yalnız farklı değerleri süzme, iki yönlü eşleme ve kopan bağlantının hangi aşamada kaldığını görme. Aşağıdaki sayılar arayüzdeki düğme yollarından ve bileşen testlerinden gelir. Kaydırma, PIN girişi, zorunlu seçenekler, onaylar ve cihaz gecikmesi dahil değildir.

| Hızlı satışta işlem | 360 px | 768 px | 1366 px | Klavye |
| --- | --- | --- | --- | --- |
| Basit ürünü ekle | 1 | 1 | 1 | F2 aramaya odaklanır |
| Bekleyenler | 1 | 1 | 1 | Alt+B |
| Kilitle | 1 | 1 | 1 | Alt+L |
| Bağlantı paneli | 1 | 1 | 1 | Düğmede Enter |
| Kısayol yardımı | 2 | 2 | 2 | Menüden seç, Esc ile kapat |
| Ödeme ekranına git | Adisyon ve ödeme, 2 | Otomatik düzende 1, el terminalinde 2 | 1 | Yetkili kasada F7 |
| Panelde şube ve terminal özeti | 1 | 1 | 1 | Düğmede Enter |

## Varsayımlar ve sonraki aşamalar

- Şube bilgisi ayrı bir ayar katmanı oluşturmaz. Varsayılan, işletme, profil ve terminal sırasından sonra satış akışı zorunlulukları uygulanır. Sunucuda izin verilen hesap ve şubelerle sınırlı özet döner. Teslimat ve yazıcı kimlik bilgileri yanıta girmez.
- Yeni tercihler mevcut JSON alanında. `docs/pos-devir.md` tablosunda 2400 ayrıldı. Şema değişikliği ve göç gerekmiyor.
- Altı hane cihazın isteğiyle sunucuda üretilir. Eşleme öncesi istekler beş dakika ve tek süreçle sınırlı. Panel yetkisi ve şube doğrulaması sonrası cihaza özgü gizli değerin özeti terminale bağlanır. Hesap mevcut eşleme çözümleyicisinden gelir. Aynı anda tek istek kullanabilir. Panel, cihaz oturum anahtarını almaz.
- Bağlantı kaydı tarayıcı ağı, mevcut sunucu yoklaması, canlı kanal ve köprü kayıtlarını kullanır. Yeni dış yoklama yok. Açık köprü akışı canlı kabul edilir. Son sinyal ve süre ekran uyarısını etkiler. Baskı kuyruğu ve ödeme kararı değişmez.

## Testler

Çalışma ağacında bağımlılık klasörü bulunmadığından aynı kilit dosyalı komşu çalışma ağacının yerel bağımlılıklarını buradaki yok sayılan dizinlere kopyaladım. Kurulum, ağ erişimi ve yeni bağımlılık yok. İstemciyi bu ağacın şemasından çevrimdışı ürettim. Web testlerinin bazılarında bileşen güncellemesi için `act` uyarısı var.

```sh
export npm_config_offline=true NODE_OPTIONS=--max-old-space-size=6144
PRISMA_GENERATE_SKIP_AUTOINSTALL=1 CHECKPOINT_DISABLE=1 npm run prisma:generate -w apps/api
(cd apps/api && npx jest --watchman=false --runInBand --selectProjects unit --runTestsByPath src/pos/settings-e15.spec.ts src/pos/settings.spec.ts src/pos/terminal-e08.spec.ts src/pos/kitchen/kitchen-routing.spec.ts src/pos/printing/terminal-print.spec.ts src/pos/qr/cart.spec.ts)
(cd apps/web && npx vitest run --maxWorkers=2 src/pages/pos/SettingsE15.test.tsx src/pages/panel/pos/posSettings.test.tsx src/pages/panel/pos/posSalonExtras.test.tsx src/pages/panel/pos/posPanel.test.tsx src/pages/pos/PosD1a.test.tsx src/pages/pos/TerminalE08.test.tsx src/pages/pos/PosOffline.test.tsx src/pages/pos/PosOfflinePayment.test.tsx src/pages/pos/delivery/Guest.test.tsx src/pages/panel/pos/posLoyalty.test.tsx src/pages/pos/PosScreen.test.tsx src/pages/pos/PosTicketOps.test.tsx src/pages/pos/PosTables.test.tsx posCsp.test.ts)
npm run typecheck
node --check apps/web/e2e/scenarios/h-settings-e15.mjs
git diff --check
```

API 6 dosyada 38 test, web 14 dosyada 236 test geçti. API ve web tip denetimi, senaryo söz dizimi ve fark denetimi geçti. Web koşusu gerçek tarayıcı genişliğini ölçmez. Adisyon satırında miktar, not, seçenek, işlem ve silme yan yana sığmadığında düğmelerin alt satıra geçmesi için `TicketPanel.tsx` içinde iki yerleşim satırı değişti.

### Yönetici koşusu

Yalnız test veritabanına erişen ortamda `TEST_ADMIN_URL` tanımlı olmalı. API'nin veritabanı projesi `db`. İlk dosya iki hesap, hatalı şube, tek kullanımlı ve eşzamanlı eşleme, şube özeti, işletme tercihi, mola, menü fiyatı ve köprü atanmaması için yeni. Diğer dört dosya eski akışlar için.

```sh
(cd apps/api && npx jest --watchman=false --runInBand --selectProjects db --runTestsByPath test/pos-settings-e15.e2e-spec.ts test/pos-terminal.e2e-spec.ts test/pos-profiles.e2e-spec.ts test/pos-terminal-e08.e2e-spec.ts test/pos-misafir.e2e-spec.ts)
node apps/web/e2e/run.mjs h-settings-e15
```

### Test sitesinde denenecekler

1. Deneme hesabında iki şubeye farklı yazıcı ve kiosk tercihleri ver. Bir terminalde profilden kilidi, terminalden sipariş sonrasını değiştir. Terminaller › Şube ve terminal özeti altında kaynakları, değişenleri ve doğru işletmeye geçişi kontrol et. Şube değişiminde eski şube kartı kaybolmalı.
2. Ayarlar ve profillerde “mola” ve “mobil” ara. Molayı kapat, mobil öneriyi aç. Yalnız değişenleri göster ve kaydet. Yeni QR üretiminde yalnız giriş ve çıkış kalmalı. Fiyatı görünen masa sepetinde öneriler çıkmalı. Kiosk ve diğer hesabın tutarı aynı kalmalı.
3. İkinci tarayıcıda /satis aç, cihaz kodunu göster. Panelde Terminal ekle ile altı haneyi yaz. Cihazdan işletme ve şubeyi görüp onayla. Eski kodu ikinci kez kullanmayı dene. Ayrıca sekiz karakterlik yolun süre dolunca yenilendiğini kontrol et.
4. 360×740, 768×1024 ve 1366×900 boyutlarında uzun şube adıyla ürün ekle, adedi artır, not ve kalem menüsüne ulaş. Ödeme ekranına kadar ilerle, tahsilat yapma. Görevler, mesai, bekleyenler, kilit ve bağlantı yatay kaydırma gerektirmemeli. Klavyeyle F2, Alt+B ve Alt+L dene. Yazarken ve yardım açıkken Alt+L çalışmamalı.
5. Bağlantıyı kes. Paket servis kapanmalı. İzinli çevrimdışı satışta bir ürün ekleyip gönderilmeyen işlem sayısını kontrol et. Üst ayrıntı ve menüden ağ, sunucu, akış ayrımını gözle. Bağlantı gelince kuyruğun boşaldığını ve adisyonun yenilemeden sonra tek kaldığını doğrula. Deneme köprüsünde son sinyali kes, altıncı saniye ve 60 saniyelik alt uyarıyı izle.

## Yapılmayanlar

- **Dış bağımlılık** · X-L03/11,12 gerçek Apple ve Samsung cüzdanına ekleme, X-L03/10 doğrulama iletisi, X-08/11 gerçek para yükleme, X-08/12 müşterinin kendi uygulamasından gerçek bahşiş tahsilatı. İlgili hesap, imza, ileti veya ödeme kanalı bu işin dışında. X-08/12 burada masa QR menüsündeki işletme tercihi ve öneriyle sınırlı.
- **Dış bağımlılık** · X-26/02,03 ve köprü tercihlerinde fiziksel yazıcı, servis, ödeme cihazı ve banka doğrulaması yapılmadı. Mevcut sağlayıcılar değişmedi. İlk durum yanıtı gelene kadar köprü izlenemeyebilir. Açık akışın fiziksel cihazla haberleştiği varsayılmamalı.
- X-18/01–08 yerel satış ve X-19/01 kalıcı baskı kuyruğu ayrı paketler. Bu aşamada bağlantı ve bekleyen işlem bilgisi mevcut kuyruktan okunur.
- X-08/05 yalnız POS mola kodunu yönetir. Personel uygulamasının mola hakkı ve süre kuralları ayrı. X-A01/09 için 56 paketinin sayfasına ve satışa yeni bir dış hizmet eklenmedi. Dil kapsamı kabuk ve E08 sözlükleriyle sınırlı. Diğer paketlerin bütün yardımcı pencereleri ve sunucu hataları çevrilmedi.
- A·P-97/10 onay öncesi kodlar sunucu yeniden başlarsa kaybolur. Birden çok API süreci için ortak süreli kayıt gerekir. Panel onayından sonrası mevcut veritabanı kaydını kullanır.
- Veritabanı ve port gerektiren e2e koşuları yöneticiye bırakıldı. Yerel Chromium denemesi kısıtlı ortamda kapandı. Ortam dışı çalıştırma için otomatik onay isteği başarısız oldu, gerekçe dönmedi. Üç boyutta piksel ve dokunma denetimi ile gerçek test sitesi denemesi henüz doğrulanmadı.

## Değişen dosyalar

- `apps/api/src/pos/` — `bridge-status.ts`, `device-pairing.ts`, `pos.controller.ts`, `pos.dto.ts`, `profiles.service.ts`, `settings-e15.spec.ts`, `settings.ts`, `terminal-access.controller.ts`, `terminals.service.ts`
- `apps/api/src/pos/edocument/` — `fiscal.controller.ts`, `fiscal.service.ts`
- `apps/api/src/pos/qr/` — `mobile-tips.ts`, `qr.service.ts`
- `apps/api/test/` — `pos-settings-e15.e2e-spec.ts`
- `apps/web/e2e/scenarios/` — `h-settings-e15.mjs`
- `apps/web/src/lib/` — `pos.ts`, `posFloor.ts`
- `apps/web/src/pages/panel/pos/` — `PosSettingsPage.tsx`, `PosTerminalsPage.tsx`, `SettingsEditor.tsx`, `TerminalSummary.tsx`, `common.tsx`, `posSalonExtras.test.tsx`, `posSettings.test.tsx`, `settingsLayers.ts`
- `apps/web/src/pages/pos/` — `AttendancePanel.tsx`, `ConnectionIndicator.tsx`, `FiscalTools.tsx`, `PairScreen.tsx`, `PosScreenPage.tsx`, `PosShell.tsx`, `SettingsE15.test.tsx`, `TerminalTools.tsx`, `TicketPanel.tsx`, `TopBar.tsx`, `posApi.ts`
- `apps/web/src/pages/pos/delivery/` — `Guest.test.tsx`, `MobileMenu.tsx`
- `docs/` — `pos-devir.md`, `pos-eksik-e15.md`
