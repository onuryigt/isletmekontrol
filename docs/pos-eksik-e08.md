# E08 · Terminal ve satış

## Birleştirme planı

1. A·S-01, A·S-02 ve A·S-15 için çevrimdışı PIN ve kuyruk kaydını dil seçimi ve giriş hedefleriyle birleştir.
2. A·S-06 ve C·P3-11 için bağlantıya göre taslak çıkışını, paket servisi ve kira yenilemeyi denetle.
3. D·E7 ve X-17 için çevrimdışı nakit, son tahsilatın para üstü ve tekrar gönderimi birlikte sına.

### Birleştirme kararları

- PIN ekranı ve satış oturumu aynı terminalin dil ayarlarını kullanır. Girişte hem hedef ekran seçilir hem personel oturumu kalıcı kuyruğu gönderecek bileşene kaydedilir.
- Çevrimiçiyken iki paket kısayolu da taslak kararından geçer. Bağlantı kesildiğinde paket servisi kapanır. Beklet ve adisyon değiştirme, cihazdaki kuyruğu koruyarak çalışır. Bu geçişlerde sunucuya kaydetme veya silme onayı verilmiş sayılmaz.
- Dört saniyelik kira yenilemesi bağlantı kesikken veya önceki istek sürerken çalışmaz. Bağlantı dönünce kira hemen istenir. Çevrimdışı kuyruk hareketsizlik kilidini engellemez.
- Kısmi ödemeden sonra çevrimdışı nakitle kapanışta yalnız son tahsilatın para üstü gösterilir. Önceki 10 TL ile son 35 TL ayrı kalır. Bağlantı dönünce tek çevrimdışı ödeme kaydedilir. Mevcut ödeme hesabı ve göçler değişmedi.
- Birleşime özgü testler `TerminalE08.test.tsx` ve `PosOfflinePayment.test.tsx` içinde. İlki iki paket kısayolunu ve kesintide kirayı, ikincisi bekletilen sepeti ve para üstünü sınar.

## Uygulama planı

1. A·S-01/10, A·S-02/10–13, E·S-05/02–11 — PIN korumalı kalıcı gezinme, kilitte ayrı mesai QR'ı ve şube kapsamlı çizelge.
2. C·P3-08/03, C·P3-11/04,05,07 — gerçek Self Servis masası, personel değişimi ve kira.
3. A·S-06/07–10, A·S-07/06,09, X-11/06,10, D·E7/25 — sepet ve geçmiş, çıkış kararı, yazdırma ve sadakat kısayolları, çift dokunma, marş iptali ve ödeme sonrası açık kalan adisyon.
4. A·S-15/01,02,04, X-01/01–06 — işletme/profil dil seçimi ve satış sözlükleri.
5. X-10/01–04, A·S-10/04 — tartım önizlemesi, tutardan miktar, hassasiyet ve toplu sınır.
6. P2 · A·S-01/06,13–16, A·S-02/06, A·S-03/04–07, E·S-04/09–12, C·P3-08/08, C·P3-16/03, C·P3-06/16, D·E1/10–12, D·E2/08 — kilitli kısayollar, görev geçmişi, masa ve kalem görünümü.
7. Çevrimdışı birim, bileşen ve tür denetimleri, yönetici için hesap sınırı e2e senaryoları ve saha adımları.

## Tarama ve sonuç

Karşılaştırma raporunun 2. bölümünde YOK ve KISMEN satırlarını kimlik, işlem adı ve dosya adına göre taradım. 3. bölümdeki eksik listesini ve 7. bölümdeki 08 paketinin sınırını kullandım. Bu sınırda doğrudan P0 bulmadım. Yerel adisyonun P0 satırları paket 05'e ait. Aşağıdaki yollar aksi belirtilmedikçe `apps/web/src/pages/pos/` altında. Satırların bileşen testleri `TerminalE08.test.tsx` içinde kimlikle aranabilir.

### P1

| Kimlik | Yapılan ve sınanan davranış | Dosya |
| --- | --- | --- |
| A·S-01/10, E·S-05/02,03,04 | Kilitte giriş-çıkış ve mola için iki farklı süreli QR. Eşlenmiş terminal kodu gösterebilir. İşlem telefondaki personel yetkisiyle yapılır. Kod satış oturumu açmaz. | PinScreen.tsx, AttendancePanel.tsx, posApi.ts |
| A·S-02/10,11,12,13 | Masalar, Görevler, QR mesai, Paket servis altta kalır. Masalar kapalı profilde sekme pasiftir. Paket sayfasından Masalar'a dönüş hızlı açılış ayarına bakmaz. | TerminalApp.tsx, TerminalTools.tsx, SaleScreen.tsx, PosScreenPage.tsx |
| E·S-05/05,06,07,08,09,10,11 | Personel, net dakika, şube saatinde giriş ve çıkış, açık veya eksik çıkışta çizgi, mola simgesi ve süresi. | TerminalTools.tsx, AttendancePanel.tsx |
| C·P3-08/03 | Self Servis, şubedeki gerçek masaya gider. Tek eşleşme tek dokunuş. Adaşlar bölüm adıyla ayrılır. Mevcut yetki, temizlik, açık adisyon ve kişi sayısı işlemleri korunur. | FloorScreen.tsx, ../panel/pos/SettingsEditor.tsx |
| A·S-06/07,08,09,10 | Sarı Sepet, Geçmiş, karma adisyonda Tümü. Adisyona ekle mevcut kira bırakma işlemini kullanır. Ret halinde ekran kapanmaz. Telefonda sepet sayısı ve tutarı görünür. | TicketPanel.tsx, SaleScreen.tsx, TableContext.tsx |
| A·S-06/07,08, C·P3-11/05 | Masalar, Esc, başka adisyon, Beklet, Paket servis ve personel değişiminde taslak listesi ile Onayla ve çık, Sil ve çık, Vazgeç. Tarayıcıdan yenileme ve kapatmada yerleşik uyarı. | SaleScreen.tsx, TopBar.tsx |
| X-11/06 | Çift dokunma mevcut iptal/zayi penceresini açar. Kendiliğinden silme yapılmaz. | TicketPanel.tsx, SaleScreen.tsx |
| X-11/10 | Bekleyen marşta gönderme, atlama ve vazgeçmenin yanında her bekleyen kalem için ayrı iptal seçeneği. Ödeme başlamadan mevcut gerekçe ve onay akışı açılır. | SaleScreen.tsx |
| C·P3-11/04,05,07 | Personel adından oturumu kapatıp PIN'e dönme. Dört saniyede kira yenileme, devam eden isteği üst üste göndermeme, açık bırakma isteğinde 500 ms bekleme, devralmadan önceki yanıtı yok sayma. | TopBar.tsx, PosScreenPage.tsx, useLease.ts |
| A·S-07/06,09 | Yazdır simgesi mevcut Mutfak ve fiş penceresine gider. Sadakat yöntemi olan kasada hediye simgesi müşteri veya mevcut sadakat akışını açar. Kısayol baskı ya da tahsilat başlatmaz. | SaleScreen.tsx, TicketPanel.tsx |
| D·E7/25 | Ödeme kesinleşmiş, bekleyen ve kalan sıfır, adisyon hâlâ açık ise tekrar tahsilat uyarısı. Normal elle kapatmada da görünür. Bekleyen provizyonda gösterilmez. | PaidOpenWarning.tsx, TicketPanel.tsx, payment/PaymentScreen.tsx |
| A·S-15/01,02 | İşletme, profil veya terminalde etkin dil listesi ve ilk dil. Geçersiz, boş, tekrarlı liste reddedilir. Varsayılan dil kapatılamaz. | ../panel/pos/SettingsEditor.tsx, ../../lib/posFloor.ts, terminalLanguage.ts |
| A·S-15/04, X-01/01,02,03,04,05,06 | İngilizce marş kararı ve yeni satış metinleri. Hollandaca, Rusça, Özbekçe, Lehçe, Romence ve Sırpça için PIN, gezinme, görev, mesai, masa, sepet, marş, tartım ve ödeme uyarısı sözlükleri. Ürünler seçili dildeki adı kullanır. Çeviri kapsamı aşağıda. | LanguagePicker.tsx, terminalLanguage.ts, terminalWords.ts |
| X-10/01,02 | Kilogramdan canlı fiyat ve hedef tutardan en yakın gram. Satıra gidecek gram ve karşılık gelen tutar önceden görünür. | QuantityDialogs.tsx |
| X-10/03 · kısmen | Beş ondalığa kadar giriş ve ölçüm görüntüleme. Dördüncü veya beşinci hane varsa gram açıkça onaylanana kadar doğrudan ekleme kapalıdır. | QuantityDialogs.tsx |

### P2

| Kimlik | Yapılan ve sınanan davranış | Dosya |
| --- | --- | --- |
| A·S-01/06,13,14,15,16, A·S-02/06 | Kilitte dil ve dört hedef. Mesai kodu dışında personel verisi açılmadan giriş beklenir. Seçilen araç oturum açılınca gelir. | PinScreen.tsx, LanguagePicker.tsx, TerminalTools.tsx |
| A·S-03/04,05,06,07 | Kilitte kasa, gider ve mutfak hedefleri. Oturum açıkken mutfak ayrı sekmede açılır. Kasa ve gider için terminal rolü denetlenir. | PinScreen.tsx, TopBar.tsx, TerminalApp.tsx |
| E·S-04/09,10,11,12 | Bugün tamamlanan görev, yapan personel, planlanan saat ve bitiş saati. Gün sınırı şubenin saat diliminden gelir. | TerminalTools.tsx |
| C·P3-08/08, C·P3-16/03, C·P3-06/16 | Boş masada çizgi, hesap basımından itibaren beş dakika gri kart ve yazılı rozet. 299 ve 300 saniye sınırları sınandı. | FloorScreen.tsx |
| D·E1/10 | Gruplu satırda Tek tek, onarlı gösterim ve tek adet seçili iptal penceresi. | TicketPanel.tsx |
| D·E2/08 | Sadakat kullan adisyon başlığından mevcut doğrulama akışına ulaşır. | SaleScreen.tsx |

## Zaten var

Satır numaraları değişiklik öncesi sürüme göre verildi.

- X-11/10 kısmen zaten var (`SaleScreen.tsx:1383–1388`). İlk eşleşen kalem seçiliyordu. Mevcut `useTicketOps.tsx:281–315` akışını tüm ilgili kalemlere açtım.
- C·P3-11/05 personel ve terminal denetimi zaten var (`apps/api/src/pos/tickets.service.ts:578–596,608`). A·S-06/08 için kayıt ve mutfak bildirimi de zaten var (aynı dosya 604–620). İkinci gönderim yolu eklenmedi.
- D·E1/11,12 ikram rozeti, çizili fiyat ve sıfır tutar zaten var (`TicketOpsView.tsx:24,46–50,78–90`, `PosTicketOps.test.tsx:522–537`).
- D·E7/25 kapatmayı yeniden deneme zaten var (`payment/PaymentScreen.tsx:369–372`). Yeni uyarı mevcut tutarları okur.
- X-10/01 önizleme ve A·S-10/04 okuma arayüzü zaten var (`QuantityDialogs.tsx:105–114`). X-10/04 sınır zaten var (`apps/api/src/pos/money.ts:10–21`, `apps/web/src/lib/posCatalog.ts:14,56–60`, `SaleScreen.tsx:973`). Bizde 9999. Raporda kod 2500, ileti 25 dediğinden mevcut ortak iş kuralı korundu. 10000 girişi ve API sınırı sınandı.

## API, hesap sınırı ve varsayımlar

- `apps/api/src/pos/settings.ts` mevcut ayar katmanlarında `languages` ve `selfServiceTable` saklar. Varsayılan masa adı Self Servis. Bölümle sınırlamak için `Salon / 2` yazılır. Boş bırakmak düğmeyi gizler. Masa oluşturulmaz. `docs/pos-devir.md` içinde 1600 ayrıldı. Yeni sütun veya göç gerekmedi.
- `apps/api/src/pos/terminal-access.controller.ts` içinde `POST /pos/terminal/attendance-qr` cihazı doğrular. `apps/api/src/workforce/attendance.service.ts` imzalı QR için hesap içindeki eşlenmiş ve iptal edilmemiş terminali kabul eder. Kiosk sayısal kodu değişmedi. `GET /pos/terminal/work` personel oturumu ister. Şube mevcudu ayrı okunur. İsimler ve süreler ekip yetkisinde şube, kişisel yetkide yalnız kendisi için sorgulanır. Görev görünürlüğünü mevcut görev servisi belirler.
- `apps/api/src/pos/terminal-e08.spec.ts` şube günü, hesap, kişinin kendi kaydı, ekip ve yetkisiz durum, ayar doğrulaması ile miktar sınırlarını sınar. `apps/api/test/pos-terminal-e08.e2e-spec.ts` başka hesapta kodu kullanmayı, cihaz ve oturum karışmasını, giriş, mola, çıkış ve ayar yalıtımını sınar.
- Dil tercihi terminal kimliğiyle saklanır. Eski tarayıcı tercihi etkinse korunur. Tercih yoksa listenin ilk dili kullanılır. Etkin diller varsayılan olarak sekizinin tamamıdır.
- Sil ve çık yalnız mevcut personelin bu kirada silebildiği taslakları sırayla çıkarır. Kayda geçmiş kalemler ve adisyon bilgileri kalır. Bir komut reddedilirse ekrandan çıkılmaz. Daha önce kabul edilmiş silmeler geri alınmaz. Otomatik kilit ve ağ yokken personel kilidi güvenlik için karar beklemez. Bileşenin zorunlu kapanışında mevcut bırakma davranışı sürer.

## Kardo'ya göre görünür fazlamız

Karma adisyonda Tümü ile sepet ve geçmiş tek bakışta karşılaştırılır. Marş kararında ürün adı doğrudan seçilir. Self Servis için aynı adı taşıyan masalar bölüm adıyla ayrılır. Mesai ve tamamlanan görevler başka sayfaya geçmeden şube saatinde okunur. Tartımda hedef ile satışa girecek gerçek tutar birlikte görülebilir.

## Yapılmayanlar

- Birleşim için PostgreSQL ve port isteyen testler yöneticiye bırakıldı. Aşağıdaki e2e komutuna `test/pos-offline-replay.e2e-spec.ts` ve `test/pos-offline-payment.e2e-spec.ts` de eklendi.
- X-10/03 için beş ondalığın kalıcı satış, stok ve ödemeye aktarımı yapılmadı. Sunucu miktarı binde bir kabul ediyor. Daha hassas kayıt için stok, ödeme ve çevrimdışı sözleşmelerin birlikte değişmesi gerekir.
- A·S-15/04 ve X-01/01–06 terminalde uygulanır. Eski yardımcı pencerelerin, sunucu hata metinlerinin ve diğer paketlerin tüm çevirileri tamamlanmadı. Eksik sözlük karşılıkları İngilizceye, eksik ürün adları kayıtlı ada döner.
- **Dış bağımlılık** olan A·S-10/04 fiziksel tartı, D·E2/07 ve C·P3-09/07 çekmece, A·S-04/08,09 ve C·P3-18/07,12 yazıcı ve POS köprüsü için gerçek cihaz, sürücü ve servis doğrulaması yapılmadı. Sahte sağlayıcı değiştirilmedi.
- B·S8/09 bileşen bazlı mutfak işlemleri ve C·P3-06/15 zil sorusu paket 07'ye ait. `kds/TerminalKitchen.tsx:196–217` içinde seçim ve numara girişi mevcut. X-17/03,06,07 ve X-18/04–08 çevrimdışı kuyruk ve yerel ağ paket 05'e bırakıldı. X-26/01,02,06 servis bağlantısı bu paketlerin alanında.
- B·S5/04,05 kamera ve çok satırlı market QR'ı mobil satışa, C·P3-18/05 sipariş kiosku paket 12'ye ait. A·P-129/04 panelde saklı PIN'i gösterme ve F·H-01/16,61 mobil profil ayarları terminal girişinden ayrı. Bu alanlar değişmedi.
- Ödeme hesapları, banka, gerçek baskı, dış platformlar, SMS ve bildirimler değişmedi. Test sitesine bağlanılmadı. Port ve veritabanı isteyen e2e koşusu yöneticiye bırakıldı.

## Test sitesinde denenecek adımlar

1. Satış ekranı ayarlarında iki dil bırakıp varsayılanı seçin. İki bölümde aynı isimli masa ile önce yalnız adı, sonra bölüm / adı deneyin. Boş ayarda kısayol kaybolmalı.
2. Kilitte Mesai ve Mola kodları arasında geçin. Görevler'i seçin. PIN öncesi mesai çizelgesi ve görev ayrıntısı görünmemeli. Yetkili test personeliyle kendi kaydını ve ekip yetkisiyle şubeyi karşılaştırın.
3. Self Servis masasından bir ürün ekleyip Adisyona ekle'ye basın. Tekrar açıp yeni ürün ekleyin. Tümü, Sepet, Geçmiş arasında geçin. Masalar, Esc ve kullanıcı değiştir ile üç çıkış kararını ayrı ayrı deneyin. İkinci terminalin devralmasını denetleyin.
4. Gruplu satırda Tek tek ve çift dokunmayı deneyin. Gerekçe penceresinden vazgeçin. İki bekleyen kalemli marşta F7 ile ikinci kalemi seçin. Tahsilat başlamamalı.
5. Kilogram fiyatı 120 TL olan üründe 42 TL girin. 0,350 kg görünmeli. 0,35056 kg için 351 g onayı ve 42,12 TL görünmeli. Gerçek cihaz kullanmayın.
6. Test verisinde kalan sıfır olan açık tahsilatı inceleyin. İkinci ödeme yerine kapatma sunulmalı. Bekleyen provizyonda uyarı çıkmamalı. Hesap basım zamanından beş dakika sonra rozet kalkmalı.

## Doğrulama

Ağ kullanılmadı. Çalışma ağacında bağımlılık klasörü olmadığından aynı kilit dosyası ve Prisma şemasına sahip yerel kurulumun yalnız bağımlılık klasörü bu çalışma ağacına kopyalandı. Bağımlılık tanımları değişmedi.

### Değişen dosyalar

| Dizin | Dosyalar |
| --- | --- |
| `apps/api/src/pos/` | `settings.ts`, `terminal-access.controller.ts`, `terminal-e08.spec.ts` |
| `apps/api/src/workforce/` | `attendance.service.ts` |
| `apps/api/test/` | `pos-terminal-e08.e2e-spec.ts` |
| `apps/web/src/lib/` | `posFloor.ts` |
| `apps/web/src/pages/panel/pos/` | `SettingsEditor.tsx` |
| `apps/web/src/pages/pos/` | `AttendancePanel.tsx`, `FloorScreen.tsx`, `LanguagePicker.tsx`, `PaidOpenWarning.tsx`, `PinScreen.tsx`, `PosScreenPage.tsx`, `QuantityDialogs.tsx`, `SaleScreen.tsx`, `TableContext.tsx`, `TerminalApp.tsx`, `TerminalE08.test.tsx`, `TerminalTools.tsx`, `TicketPanel.tsx`, `TopBar.tsx`, `posApi.ts`, `terminalLanguage.ts`, `terminalWords.ts`, `useLease.ts` |
| `apps/web/src/pages/pos/payment/` | `PaymentScreen.tsx` |
| `docs/` | `pos-devir.md`, `pos-eksik-e08.md` |

### Birleşim doğrulaması

API'de 7 dosyada 62 birim testi, web'de 29 dosyada 412 test geçti. Bazı komşu testlerde React `act` uyarısı görüldü. İki uygulamanın tür denetimleri, değişen dosyalarda çakışma işareti taraması ve boşluk denetimi geçti.

```sh
(cd apps/api && npx jest --watchman=false --runInBand --selectProjects unit --runTestsByPath src/pos/terminal-e08.spec.ts src/pos/settings.spec.ts src/pos/money.spec.ts src/workforce/kiosk-qr.spec.ts src/workforce/breaks.spec.ts)
(cd apps/api && npx jest --watchman=false --runInBand --selectProjects unit --runTestsByPath src/pos/offline.spec.ts src/pos/tickets-payment.spec.ts)
(cd apps/web && npx vitest run --maxWorkers=2 src/pages/pos/ src/lib/posCatalog.test.ts src/pages/panel/pos/posSettings.test.tsx src/lib/posTicketOps.test.ts)
npm run typecheck
git diff --check HEAD
```

### Birleşim öncesi yerel komutlar

Son koşuda API'de beş dosyada 39 test, web'de 12 dosyada 245 test geçti. Web sayısına 21 E08 senaryosu dahil. Bazı komşu web testlerinde React `act` uyarısı çıktı. API ve web tür denetimleri ile `git diff --check` geçti.

```sh
(cd apps/api && npx jest --watchman=false --runInBand --selectProjects unit --runTestsByPath src/pos/terminal-e08.spec.ts src/pos/settings.spec.ts src/pos/money.spec.ts src/workforce/kiosk-qr.spec.ts src/workforce/breaks.spec.ts)
(cd apps/web && npx vitest run --maxWorkers=1 src/pages/pos/{TerminalE08,PosTables,PosScreen,PosD1a,PosScreenD1c,PosTicketOps,RemoteApproval,PosSalonExtras}.test.tsx src/pages/pos/payment/PaymentScreen.test.tsx src/lib/posCatalog.test.ts src/pages/panel/pos/posSettings.test.tsx src/lib/posTicketOps.test.ts)
npm run typecheck
git diff --check
```

### Yöneticinin koşacağı e2e dosyaları

`TEST_ADMIN_URL` test veritabanına ayarlı ortamda ilk dosya yeni paketi, devamı komşu akışları sınar.

```sh
(cd apps/api && npx jest --watchman=false --runInBand --selectProjects db --runTestsByPath \
  test/pos-terminal-e08.e2e-spec.ts test/pos-lock.e2e-spec.ts \
  test/pos-offline-replay.e2e-spec.ts test/pos-offline-payment.e2e-spec.ts \
  test/pos-profiles.e2e-spec.ts test/pos-ticket-ops.e2e-spec.ts \
  test/pos-approval-remote.e2e-spec.ts test/kiosk.e2e-spec.ts)
```
