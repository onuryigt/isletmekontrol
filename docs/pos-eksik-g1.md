# POS eksikleri · G1

## Uygulama planı

Her satır için mevcut davranışı denetle, eksik kısmı tamamla ve satıra özgü testle doğrula. Para ve rapor hesaplarını koru.

### A01 · Terminal ve satış · 20 satır

- A·S-01/12 · Logo
- A·S-02/05 · Sayfa kırıntısı
- A·S-02/09 · Doğrudan adresi yenileme
- B·S5/04 · Satışta kamerayla ürün tara
- B·S5/05 · Market kipinde çok satırlı QR birleştir
- X-01/01 · Hollandaca
- X-01/02 · Rusça
- X-01/03 · Özbekçe
- X-01/04 · Lehçe
- X-01/05 · Romence
- X-01/06 · Sırpça
- X-10/03 · Beş ondalıklı tartım
- X-10/04 · Toplu giriş sınırı
- X-10/10 · Ekle düğmesini üç saniye kilitle
- C·P3-11/09 · Harici cihazın kilidi
- A·S-15/04 · İngilizce
- D·A3/06 · Kişi başında müşteri sayısı sor
- X-17/08 · Önbellekten arayüzün her zaman açılması
- X-26/01 · İnternet ve bulut erişimini ayrı denetle
- X-26/06 · Altmış saniye altta tut

### A06 · Tahsilat arayüzü · 13 satır

- A·P-87/10 · Multinet
- A·P-87/11 · Sodexo
- A·P-87/21 · Hazır Ödenmez yöntemi
- A·P-87/29 · Ad zorunludur hatası
- A·P-87/30 · Adla sıralama
- A·P-87/31 · Sistem rozeti
- A·P-87/32 · Sistem yönteminin adını kilitle
- D·E8/09 · 100 hızlı tutarı
- D·E8/10 · 150 hızlı tutarı
- D·E8/11 · 200 hızlı tutarı
- X-03/11 · POS’ta ödenmemiş abonelik faturaları
- X-03/12 · 10 dk yenileme
- X-03/13 · Eksik fatura bilgisi

### A16 · Terminal aktivasyonu · 2 satır

- A·P-97/05 · Aktivasyon kodu
- A·P-97/10 · Cihazın ürettiği altı haneyi panele yaz

## Satır sonuçları

İlk incelemede 35 satırın hiçbirinin tamamı hazır değildi. Aşağıdaki dosya adları satışta `apps/web/src/pages/pos/`, panelde `apps/web/src/pages/panel/pos/`, API'de `apps/api/src/pos/` altındadır. Koşullu sonuçların sınırları en altta. Testlerde ilgili satır kimliği aranabilir.

### A01

| Kimlik | Uygulama | Dosya |
| --- | --- | --- |
| A·S-01/12 | PIN başlığına mevcut uygulama logosu ve erişilebilir adı eklendi. | PinScreen.tsx |
| A·S-02/05 | Satış, kip, salon, masa ve adisyon yolu. Şube ve terminal başlıkta. | TopBar.tsx, SaleScreen.tsx |
| A·S-02/09 | Hızlı satış, masalar, açık masa adisyonu, kasa, giderler, görevler, mesai ve onaylar doğrudan adresten açılır. PIN, rol ve açık adisyon denetimleri korunur. | TerminalApp.tsx, TerminalTools.tsx |
| B·S5/04 | Destekleyen tarayıcıda arka kamera, fener, tekrarlı okuma koruması, izin uyarısı ve kapanışta akışı durdurma. | SaleScanner.tsx, SaleScreen.tsx |
| B·S5/05 | Market QR açıkken kamera ve okuyucudan 150 ms içinde gelen satırlar tek kod olur. Varsayılan tekli okuma değişmedi. | SaleScanner.tsx, SaleScreen.tsx |
| X-01/01 | Hollandaca giriş, satış, kamera, miktar ve durum metinleri. | terminalLanguage.ts, terminalWords.ts |
| X-01/02 | Aynı terminal akışları için Rusça. | terminalWords.ts |
| X-01/03 | Aynı terminal akışları için Özbekçe. | terminalWords.ts |
| X-01/04 | Aynı terminal akışları için Lehçe. | terminalWords.ts |
| X-01/05 | Aynı terminal akışları için Romence. | terminalWords.ts |
| X-01/06 | Aynı terminal akışları için Sırpça. Eksik anahtarda Türkçe kaynak kullanılır. | terminalWords.ts |
| X-10/03 | Beş haneli ham kg ölçümü gram onayından sonra `measuredKg` alanında saklanır. Seçili kalemde ve düzenlemede geri gelir. Sunucu gramla eşleşmeyi doğrular. | QuantityDialogs.tsx, SaleScreen.tsx, lib/pos.ts, pos.dto.ts, money.ts, tickets.service.ts, schema.prisma |
| X-10/04 | Tek eklemede en çok 2500. Hızlı çarpan, miktar penceresi ve API aynı sınırı uygular. | QuantityDialogs.tsx, SaleScreen.tsx, money.ts, tickets.service.ts |
| X-10/10 | Tartımı eklerken düğme ve Enter üç saniye yeniden gönderemez. | QuantityDialogs.tsx |
| C·P3-11/09 | İşlemdeki cihaz, personel kilidinden ayrı gösterilir. Kira ve devralma 423 döner. Kullanıcı kilidi yenileyebilir. | tickets.service.ts, useLease.ts, SaleScreen.tsx |
| A·S-15/04 | İngilizce PIN, satış, miktar, kamera, bağlantı ve abonelik metinleri. | PinScreen.tsx, TopBar.tsx, TerminalApp.tsx, SaleScreen.tsx, QuantityDialogs.tsx, ConnectionIndicator.tsx, terminalWords.ts |
| D·A3/06 | Otomatik kişi başı servis açık ve masada geçerliyse genel soru kapalıyken de sayı zorunlu. Açık adisyonda eksik sayı bir kez sorulur. | TerminalApp.tsx, SaleScreen.tsx |
| X-17/08 | Son eksiksiz arayüzün ayrı yedeği tutulur. Yarım indirme yedeği bozmaz. Tüm kopyalar kayıpsa kurtarma sayfası gösterilir. **Kısmi**. | apps/web/public/sw.js |
| X-26/01 | Statik siteye önbelleksiz HEAD ve API sağlık yoklaması ayrı. 5xx durumunda bulut uyarısı verilir, eşitleme politikası korunur. | offline/runtime.ts, offline/connectivity.ts, ConnectionPanel.tsx |
| X-26/06 | Öncelikli ağ uyarısı altta 60 saniye durur. Bağlantı düzelince kalkar. | ConnectionIndicator.tsx |

### A06

| Kimlik | Uygulama | Dosya |
| --- | --- | --- |
| A·P-87/10 | Multinet, MULTINET sağlayıcılı yemek kartı şablonu. | PosPaymentMethodsPage.tsx |
| A·P-87/11 | Sodexo, PLUXEE sağlayıcılı yemek kartı şablonu. | PosPaymentMethodsPage.tsx |
| A·P-87/21 | Hazır Ödenmez tek dokunuşla seçili işletmeye kurulur. Kurulu ve arşivli durumları ayrılır. | PosPaymentMethodsPage.tsx, payment-methods.service.ts |
| A·P-87/29 | Boş veya boşluklardan oluşan ad için açıklama ve kayıt engeli. | PosPaymentMethodsPage.tsx |
| A·P-87/30 | Türkçe ada göre görünüm ve kalıcı kasa sırasına dönüş. | PosPaymentMethodsPage.tsx |
| A·P-87/31 | Ödenmez yönteminde Sistem rozeti. | PosPaymentMethodsPage.tsx, payment-methods.service.ts |
| A·P-87/32 | Sistem adı ve türü panelde ve API'de kilitli. | PosPaymentMethodsPage.tsx, payment-methods.service.ts |
| D·E8/09 | 100 TL nakit düğmesi. | PaymentDialog.tsx, apps/web/src/lib/pos.ts |
| D·E8/10 | 150 TL nakit düğmesi. | PaymentDialog.tsx, apps/web/src/lib/pos.ts |
| D·E8/11 | 200 TL nakit düğmesi. Ortak tutarlar önerilerde ve tam tutarda tek kez görünür. | PaymentDialog.tsx, apps/web/src/lib/pos.ts |
| X-03/11 | Hesap sahibi kasada gecikmiş aboneliği, varsa ilgili dönem ve başarısız yenileme tutarını görür. Abonelik sayfasına geçebilir. | terminal-access.controller.ts, posApi.ts, TerminalTools.tsx, SubscriptionNotice.tsx |
| X-03/12 | Çevrimiçiyken girişte ve her 10 dakikada yenileme. | SubscriptionNotice.tsx |
| X-03/13 | Alıcı bilgilerini cihaza taşımadan eksik fatura profili uyarısı. | terminal-access.controller.ts, SubscriptionNotice.tsx |

### A16

| Kimlik | Uygulama | Dosya |
| --- | --- | --- |
| A·P-97/05 | Terminal eklemede seçimlik altı haneli kod, baştaki sıfırlar korunur. Sekiz karakterli eski yön de çalışır. | PosTerminalsPage.tsx, PairScreen.tsx |
| A·P-97/10 | Cihaz rastgele kod üretir. Panelde yetkili kişi şubeyi seçip onaylar. Beş dakika içinde tek kullanımlı eşleme ve cihaz anahtarıyla durum yoklaması. | PairScreen.tsx, PosScreenPage.tsx, posApi.ts, terminal-access.controller.ts, terminals.service.ts, schema.prisma |

## Zaten var

- A·S-02/09 için paket ve kurye yolları zaten var (apps/web/src/pages/pos/routes.tsx:38–39). Önceki adisyonların filtre kodlayıcısı zaten var (apps/web/src/lib/posD1a.ts:140).
- C·P3-11/09 için mali işlem komutlarında cihaz kilidi zaten var (apps/api/src/pos/edocument/fiscal.service.ts:29–33).
- D·A3/06 için elle servis uygularken kişi sorusu zaten var (apps/web/src/pages/pos/useTicketOps.tsx:506–507). Sunucu denetimi zaten var (apps/api/src/pos/ticket-ops.ts:593–596).
- A·P-87/21 için üç otomatik başlangıç yöntemi zaten var (apps/api/src/pos/payment-methods.service.ts:26–30). Ödenmez ayrıca kurulabilir.
- A·P-97/10 için panelden cihaza kodla eşleme zaten var (apps/api/src/pos/terminals.service.ts:251).

## Birleştirme notları

- **A16 · A·P-97/05,10** — Altı haneli iki kodun onay adımları farklı. Panelde aynı anda tek alan doldurulur. “Cihaz kodu göster” yolunda cihazda işletme ve şube doğrulanır. “Aktivasyon kodu üret” yolunda panel onayından sonra cihaz sonucu kendi anahtarıyla sorgular. İki alan boşsa panel sekiz karakterli kod üretir. “Bu cihazı terminal yap” seçeneği de korunur.
- **A01 · B·S5/04,05 ve X-26** — İki kamera girişi ve klavye okuyucusu aynı terminalin Market QR tercihini kullanır. Klavye satırları bir kez birleştirilir. Kesinti uyarısı kuyruk sayısıyla alt çubukta görünür. Site veya bulut yoklaması başarısızken eşitleme hâlâ açıksa ayrı uyarı gösterilir.
- **A06 · D·E7, D·E8 ve E·S-09** — Hızlı nakit düğmeleri alınan tutarı seçer. Çevrimdışı ödeme kalıcı kuyrukta kalır. Kapanışta yalnız son tahsilatın para üstü gösterilir. Örneğin önceki tahsilatta 10 TL para üstü verilmişse 65 TL kalan için alınan 100 TL ekranda 35 TL para üstü verir. `PosOfflinePayment.test.tsx` yeniden bağlantıda tek ödeme kaydını da denetler.

## Varsayımlar ve devir

- `docs/pos-devir.md` tablosuna 2500 bandı eklendi. Göç `apps/api/prisma/migrations/20270301002500_pos_terminal_g1/migration.sql` ile ölçüm sütununu ve geçici aktivasyon kayıtlarını ekler. Şema yalnız ekleme içerir. Yönetici göçü uygulayıp istemciyi yeniden üretmeli.
- Henüz eşlenmemiş cihazın hesabı yoktur. `pos_activations` yalnız kod ve anahtar özetleri, son geçerlilik zamanı ve kullanım işareti taşır. Hesap veya şube verisi içermez. Süresi geçen kayıtlar yeni istekte temizlenir. Onay POS_MANAGE ve şube kapsamını gerektirir. Kod kullanımı ve terminal oluşturma aynı işlemde gerçekleşir. Durum ucu hesap bilgisi vermez.
- Tartıda 0,35056 kg saklanır. Satıştaki 351 g ve 120 TL/kg için 42,12 TL korunur. 0,5 g altı sıfır grama yuvarlanacağı için kabul edilmez. 2500 tek giriş sınırıdır. Birikmiş satırın 9999 sınırı değişmedi. Arayüz ve API sınırları ayrı sabitlerdir, birlikte sınanır.
- Sistem yöntemi mevcut veride de tam `UNPAID` ve `Ödenmez` eşleşmesidir. Önceden bu ad ve türle oluşturulan kayıtlar da kilitlenir. Yeni işletmelerin üç otomatik yöntemini ve rapor türlerini korumak için kurulum düğmesi kullanıldı.
- `apps/api/src/billing/invoice.service.ts:61–63` başarılı tahsilattan fatura üretir. Gecikmeyi `PAST_DUE` belirler. Aynı dönemin son başarısız yenilemesi yoksa tutar gösterilmez. Borçlar müşteri carilerine eklenmez.
- Menü, yönlendirme, kuyruk işleme, ödeme, fiyat ve rapor hesaplarına müdahale edilmedi. Ortak istemci sözleşmesi ve oturum geçişi için `posApi.ts`, `PosScreenPage.tsx`, ağ ölçümü için `offline/runtime.ts` ve önbellek sınamaları için `apps/web/src/pwa.test.ts` kullanıldı.

## Kardo'ya göre görünür fazlamız

- Ölçümle birlikte tahsilata esas gramı gösteriyoruz. Toplu giriş uyarısı uygulanan sınırı söylüyor.
- Ada göre geçici sıralamada kasadaki düğmelerin sırası değişmiyor. Kurulu ve arşivli şablonlar ayırt ediliyor.
- İki eşleme yönü, cihazda geri sayım ve panelden aynı tarayıcıyı terminal yapma birlikte kullanılabiliyor.

## Değişen dosyalar

- `apps/api/prisma/migrations/20270301002500_pos_terminal_g1/` `migration.sql`
- `apps/api/prisma/` `schema.prisma`
- `apps/api/src/pos/` `money.ts`, `payment-methods.service.ts`, `pos.dto.ts`, `terminal-access.controller.ts`, `terminal-g1.spec.ts`, `terminals.service.ts`, `tickets.service.ts`
- `apps/api/test/` `pos-terminal-g1.e2e-spec.ts`
- `apps/web/public/` `sw.js`
- `apps/web/src/lib/` `pos.ts`
- `apps/web/src/pages/panel/pos/` `PanelG1.test.tsx`, `PosPaymentMethodsPage.tsx`, `PosTerminalsPage.tsx`
- `apps/web/src/pages/pos/` `ConnectionIndicator.tsx`, `ConnectionPanel.tsx`, `PairScreen.tsx`, `PaymentDialog.tsx`, `PinScreen.tsx`, `PosScreenPage.tsx`, `QuantityDialogs.tsx`, `SaleScanner.tsx`, `SaleScreen.tsx`, `SubscriptionNotice.tsx`, `TerminalApp.tsx`, `TerminalG1.test.tsx`, `TerminalTools.tsx`, `TopBar.tsx`, `posApi.ts`, `terminalLanguage.ts`, `terminalWords.ts`, `useLease.ts`
- `apps/web/src/pages/pos/offline/` `connectivity.ts`, `runtime.ts`
- `apps/web/src/` `pwa.test.ts`
- `docs/` `pos-devir.md`, `pos-eksik-g1.md`

## Test kapısı

Çalışma klasöründe kurulum eksikti. Kilit dosyasındaki bağımlılıklar yalnız yerel önbellekten `npm ci --offline --no-audit --no-fund --ignore-scripts` ile kuruldu. Prisma istemcisi yereldeki motorlarla `npm run prisma:generate -w apps/api` üzerinden üretildi. Yeni bağımlılık yok.

```sh
(cd apps/api && npx --offline jest --watchman=false --runInBand --selectProjects unit --runTestsByPath src/pos/terminal-g1.spec.ts src/pos/terminal-e08.spec.ts src/pos/money.spec.ts src/pos/pricing.spec.ts src/pos/tickets-payment.spec.ts src/db/tenant-filter.spec.ts)
(cd apps/web && npx --offline vitest run --maxWorkers=3 TerminalE08 PosD1a.test.tsx PosTicketOps.test.tsx PosScreen.test.tsx PosTables.test.tsx PosOffline.test.tsx connectivity.test posPaymentOrder posPanel.test PaymentScreen.test PosScreenD1c TerminalG1 PanelG1 pwa.test.ts)
npm run typecheck
npm run build -w apps/web -- --outDir ../../node_modules/.g1-dist
git diff --check
```

API'de 6 dosyada 59 test, web'de 14 dosyada 247 test geçti. Yeni testler `apps/api/src/pos/terminal-g1.spec.ts`, `apps/web/src/pages/pos/TerminalG1.test.tsx`, `apps/web/src/pages/panel/pos/PanelG1.test.tsx` ve `apps/web/src/pwa.test.ts` içindedir. İki uygulamanın tip denetimi ve web derlemesi geçti. Derlemede 500 kB üzeri parça uyarısı, bazı eski web testlerinde `act` uyarıları görüldü.

### Birleştirme denetimi

API ve web tür denetimleri geçti. POS ve hesap süzgecinde 57 dosyada 511 birim testi, web'de 40 dosyada 593 test geçti. `TerminalG1.test.tsx` iki kod yolunu satış ekranından PIN'e kadar ayrı ayrı ve Market QR tercihinin yeniden açılışta korunmasını sınar.

```sh
(cd apps/api && npx --offline jest --watchman=false --runInBand --selectProjects unit --testPathPattern='src/(pos/|db/tenant-filter.spec.ts)')
(cd apps/web && npx --offline vitest run --maxWorkers=3 src/pages/pos/ src/pages/panel/pos/PanelG1.test.tsx src/pages/panel/pos/posSettings.test.tsx src/pages/panel/pos/posPanel.test.tsx src/pages/panel/pos/posPaymentOrder.test.tsx src/lib/pos src/pwa.test.ts)
npm run typecheck
```

Ek API koşusunda yerel port açan `src/observability/error-reporter.spec.ts` dışarıda bırakıldığında 144 dosyadaki 1234 test geçti. Bu sayı yukarıdaki 511 testi de içerir.

### Yöneticinin koşacağı e2e dosyaları

`TEST_ADMIN_URL` geçici PostgreSQL kümesine ayarlandıktan sonra aşağıdaki komut çalıştırılır. İlk dosya yeni. Hesap, şube ve oturum yalıtımı, kod çakışması, eşzamanlı kullanım, süre sonu, yöntem kilidi, cihaz kilidi, kayıtlı ölçüm ve kuruş tutarlarını sınar. Diğer dosyalar gerileme kontrolüdür.

```sh
(cd apps/api && npx --offline jest --watchman=false --runInBand --selectProjects db --runTestsByPath test/pos-terminal-g1.e2e-spec.ts test/pos-settings-e15.e2e-spec.ts test/pos-offline-replay.e2e-spec.ts test/pos-offline-payment.e2e-spec.ts test/pos-terminal.e2e-spec.ts test/pos-terminal-e08.e2e-spec.ts test/pos-catalog.e2e-spec.ts test/pos-catalog-extras.e2e-spec.ts test/pos-ticket-ops.e2e-spec.ts test/pos-payments.e2e-spec.ts)
```

## Test sitesinde denenecekler

1. İki deneme hesabı ve ayrı şubeler kullan. Satışı ve POS'u aç. Eşlenmemiş tarayıcıda `/satis` üzerinden kod üret. Panelde Terminaller → Terminal ekle ekranına gir. Eşleme sonrasında logoyu ve PIN girişini gör. Aynı kodu yeniden ve beş dakika dolduktan sonra dene.
2. PIN ile gir. `/satis?ekran=hizli`, `?ekran=masalar`, `?ekran=kasa`, `?ekran=giderler`, `?ekran=onceki`, `?arac=tasks`, `?arac=shift`, `?arac=approvals` ve `/satis/paket` adreslerini yenile. Açık bir masada sayfa yolunu ve yenileme sonrası adisyonu kontrol et. Yetkisiz rolde kasa açılmamalı.
3. Terminalin yedi ek dilini sırayla seç. PIN, ürün tarama ve miktar uyarılarını denetle. Market QR açıkken iki satıra bölünmüş bir deneme barkodunu okut. Kamera iznini reddet ve sonra izin ver.
4. Otomatik kişi başı servisle masa aç. Kişi sayısını boş bırakmayı dene. 120 TL/kg ürüne 0,35056 kg yaz, gramı onayla ve art arda Enter'a bas. Tek satırı yeniden açıp ölçümü ve 42,12 TL tutarı doğrula. 2500 ve 2501 çarpanlarını dene. İşlemdeki cihaz kilidinde devralma olmamalı.
5. Hazır yöntemleri kur, ad sırasına geç ve kasa sırasına dön. Ödenmez adını değiştirmeyi ve boş adla kaydı dene. Nakit ekranında 100, 150 ve 200 TL'yi seç. Tahsilatı tamamlamadan kapat.
6. Gecikmiş deneme aboneliğinde sahip ve personel görünümünü karşılaştır. Eksik profil uyarısını ve on dakika sonra yenilemeyi denetle. Gerçek ödeme başlatma.
7. Üretim derlemesini çevrimiçi bir kez aç. API ile statik siteyi ayrı ayrı engelle. Alt uyarı süresini kontrol et. Yalnız deneme tarayıcısında ana arayüz önbelleklerini kaldırıp yedeği, ardından tüm kopyaları kaldırıp kurtarma sayfasını dene.

## Dış bağımlılık

Gerçek tahsilat, Multinet, Sodexo, ÖKC, yazıcı ve resmî belge hizmetine bağlanılmadı. Mevcut sahte sağlayıcılar değiştirilmedi. Kamera için güvenli tarayıcı bağlamı, izin ve `BarcodeDetector` desteği gerekir. Donanım yokken bileşen testi sahte görüntü akışı kullanır.

## Yapılmayanlar

- X-17/08 için tüm tarayıcı verileri silinmişse, hizmet çalışanı kaldırılmışsa veya ilk indirme tamamlanmamışsa çevrimdışı satış ekranı garanti edilemez. Hizmet çalışanı hâlâ kuruluysa son çare olarak yeniden deneme sayfası vardır.
- X-26/01 statik siteyi internet erişimi için kullanır. Üçüncü taraf bağlantısı yasak olduğundan genel internet ile sitenin tümüyle çökmesini kesin ayıramaz.
- X-03/11 için tahsilat öncesi resmî fatura listesi mevcut kayıtlardan üretilemez. Yalnız doğrulanmış abonelik gecikmesi gösterilir. X-10/03'te ham ölçüm fiyat hesabına taşınmadı. Bu değişiklik para ve rapor sonuçlarını etkilerdi.
- Diğer paketlerin pencereleri, sunucudan gelen serbest hata metinleri ve işletmenin çevirmediği katalog adları bu sözlük çalışmasının dışında kaldı. Ayrı cihaz ve köprü sürücülerinden canlı durum alınmadı.
- Veritabanı ve port isteyen e2e, fiziksel kamera ve test sitesi denemeleri bu ortamda yapılmadı. Yönetici için dosyalar ve adımlar yukarıda. Yayın, git kaydı ve dış hesap işlemi yapılmadı.
