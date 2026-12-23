# POS-D1a satış ekranı

## Kapanmış satışı bulma

Kasadaki önceki adisyonlar ve panelin gün defteri (`/sales-reports/ledger`, `/ledger-day`) aynı adları kullanır:

| Ad | Anlamı |
|---|---|
| `amountMin`, `amountMax` | Kuruş, uçlar dahil. Adisyonun toplamı ya da geçerli tek bir ödemesi. Ekranda tek tutar yazılırsa ikisi aynı gider ve tam eşleşir |
| `split` | Kişiye bölünerek ya da ürün seçilerek ödenmiş |
| `merged` | Başka bir adisyon bu adisyona birleştirilmiş; geri alınan birleştirme sayılmaz |
| `service`, `discount`, `refunded` | Servis ücretli, indirimli (kampanya dahil), iadeli |

Süzgeçler birlikte uygulanır; sayfa sayısı, toplamlar ve dosyalar aynı koşulu kullanır. İade panelde ayrı fiştir: kasadaki iade kendi tutarıyla değil satışıyla süzülür, net tutar kasadakiyle aynı kalır. Gün defterinde yalnız kasada kapanan satışların bölünmüş ve birleştirilmiş bilgisi vardır.

Ayrıntıdaki `entries` her kalemi kimin, ne zaman, kaçıncı siparişte girdiğini verir. Sipariş, birlikte kayda geçen kalemlerdir. Kesintide girilen kalemde saat cihazındır (`deviceTime`).

## D1d ile birleşim planı

1. A·S-06 ve C·P3-15 için günlük sınırı, elle tükenmeyi, kalan adedi ve işaretleyen bilgisini satışta ve salonda birlikte koru.
2. A·S-06/14 ve C·P3-06/10/16/17/18 için ad klavyelerini, ödeme sonrasını, renk tabanını ve uyarı eşiğini birleştir.
3. A·S-03 ve C·P3-01…19 için iki dalın menü beklentilerini, plan ve çizelge satırlarını, modül kayıtlarını ve göç bantlarını doğrula. POS testlerini ve tür denetimlerini çalıştır.

### Birleşim sonucu

Yedi çakışma çalışma ağacında çözüldü. İki dalın plan, çizelge ve panel menü testine eklediği satırlar ortak ataya göre karşılaştırıldı. Kayıp yok. Göçler D1a için `0800`–`0802`, D1d için `0860`. Yeni göç gerekmedi.

- **A·S-06 ve C·P3-15** — Kalemin eklenme zamanı önceki iş gününün denetiminde ve mevcut kalemi ayırt etmekte kullanılır. Günlük sınır aşımı 400 döner. Elle konan sayaç yetmezse yeni ekleme 400, mevcut kalemi artırma 409 döner. İki sınır da varsa önce günlük sınır denetlenir. Kardo’ya göre fazlamız olan günlük bakiye ve elle konan sayaç ayrı kalır. İki ekranda da işaretleyen kişi ve şube saati görünür. Pencere açıkken kilit sayacı durur.
- **A·S-06 ve C·P3-10/18** — İki klavye de etkinse dokunmada terminal klavyesine öncelik verildi. Ad klavyesi düğmeyle açılır. İkisi de seçimi ve 60 karakter sınırını korur.
- **A·S-14 ve C·P3-06/16/17** — Ödeme sonrası yönlendirme, renk tabanı ve uzun açık eşiği aynı ayar katmanlarında korunur. Cihaz eksikleri nedeniyle C·P3-18 oyu Kardo’da kaldı.

### Doğrulama

Prisma istemcisi çevrimdışı üretildi. `npm run typecheck` API ve web için geçti. UTC’de 35 dosyada 299 API birim testi ve 27 dosyada 419 web testi geçti. Kilit beklentileri eklendikten sonra `PosSalonExtras.test.tsx` UTC’de tekrar geçti. İstanbul saatinde üç dosyada 73 test geçti.

```sh
export npm_config_offline=true NODE_OPTIONS=--max-old-space-size=4096 TZ=UTC
PRISMA_GENERATE_SKIP_AUTOINSTALL=true CHECKPOINT_DISABLE=1 npm run prisma:generate -w apps/api
npm run typecheck
(cd apps/api && npx jest --watchman=false --runInBand --selectProjects unit --testPathPattern='src/(pos/|demo/demo-pos|db/tenant-filter)')
(cd apps/web && npx vitest run src/pages/pos src/lib/pos src/pages/panel/pos/ src/fileCaseCollisions.test.ts --maxWorkers=3)
(cd apps/web && npx vitest run src/pages/pos/PosSalonExtras.test.tsx)
(cd apps/web && TZ=Europe/Istanbul npx vitest run src/pages/pos/PosSalonExtras.test.tsx src/pages/pos/PosD1a.test.tsx src/pages/panel/pos/posSalonExtras.test.tsx --maxWorkers=3)
```

### Yapılmayanlar

Veritabanı ve port gerektiren e2e testleri yönetici ortamına kaldı. `TEST_ADMIN_URL` ayrı test sunucusuna ayarlandığında aşağıdaki komut birleşim senaryolarını da kapsar. Git indeksine dokunulmadı. Aşağıdaki ana dal ve devir notları önceki koşulara aittir.

```sh
(cd apps/api && TZ=UTC npx jest --watchman=false --runInBand --selectProjects db --runTestsByPath test/pos-*.e2e-spec.ts)
```

## Uygulama planı

1. A·S-01, A·S-14 (D1-11/13/14) — Doğrudan PIN, yardım, kilit ve işlem sırasında beklemeyi POS-10c oturum kayıtları, QR ve son kullanıcılarla birleştir.
2. A·S-02…05, E·S-09 (D1-3/15, Y-16) — Yetkili menü, sürüm, bağlantı ve yenileme davranışını paket, görev, dil ve el terminali akışlarıyla denetle.
3. A·S-11 (D1-2) — Önceki adisyonlarda hesap ve şube sınırını, tarih ve durum süzgeçlerini, sayfalamayı, fişi ve fiyat geçmişini doğrula.
4. A·P-87, A·S-12…14 (D1-4/10) — Yöntem sırasını, hızlı tam ödemeyi, ayrılmış tuşları, nakit tuş takımını ve ödeme sonrası yönlendirmeyi koru.
5. A·S-06…09, B·S3 (D1-8/12) — Başlık, uzun basma, açıklama, adet, açık fiyat ve ekran klavyesini tamamla. §6.2 günlük ürün sınırını elle kalan adetle birlikte denetle.
6. D·R1/3/4 (D1-1) — POS-4 satış kaydını kontrol et. Diğer dalların sınırlarını ve kalan işleri yaz. Birim, bileşen ve tür denetimlerini çalıştır, e2e senaryolarını yöneticiye bırak.
7. A·S-06…08, A·S-11/12/14 — Ana dalı birleştirirken kampanya, masa işlemleri ve mutfak olaylarını koru. Geçmişte cihaz barkodunu ve bekleyen marşta hızlı ödemeyi sına.

## Ana dal ile son birleşim

`origin/main` (`bc3303c`) ile POS-4b ve POS-6 da geldi. Şubede günlük sınır, yazıcı, şube bilgisi ve numaratör ilişkileri birlikte kayıtlı. Yeni göç yok. Plan, çizelge ve panel menü testinde iki tarafın eklediği satırlar korundu.

- A·S-11 — Geçmiş ya da menü açıkken cihazdan gelen barkod, klavye barkodu gibi arka plandaki adisyona eklenmez.
- A·S-12/14 — Bekleyen marş varsa hızlı ödeme düğmesi ve F3 önce marş kararını sorar. Marş başka terminalden gönderilince kilit sayacı yeniden işler. İki ödeme yolu ve geçmişte barkod engeli `PosD1a.test.tsx` içinde sınanır.

## Devralma ve sonuç

`git log origin/main..HEAD` sekiz kayıt gösterdi. İlk tur API, web ve ekran denetimini, ikinci tur POS-4 menüsünü, ayrılmış tuşları, kuyruk sayısını, CSP’yi ve UTC düzeltmelerini içeriyor. Ortak atadan itibaren 49 dosyada 3546 ekleme ve 149 silme vardı.

Birleştirmede API’de `pin.ts`, `pos-auth.service.ts`, `pos.parts.ts`, `staff.service.ts`, web’de `CatalogPane`, `PinScreen`, `PosScreenPage`, `SaleScreen`, `TerminalApp`, `TicketPanel` ve `TopBar` çakıştı. On bir dosyada iki tarafın değişiklikleri bir araya getirildi. Belgelerde devralma anında işaret yoktu. Çizelgenin tarihsel toplamları ve planın mevcut kabul maddeleri korundu.

| Kimlik | Birleşik davranış ve kanıt |
| --- | --- |
| D1-1 · D·R1/3/4 | POS-4 `mirror.ts` indirim, ikram, servis, kayıtlı iptal ve zayiyi aktarır. `pos-ticket-ops.e2e-spec.ts` silinen kalem ve zayiyi ayırır. Taslak için aşağıdaki istisna geçerli. |
| D1-2 · A·S-11 | `GET /pos/receipts` ve `/:id` yalnız etkin hesabın şubesinde kapanmış adisyonları döndürür. Tarih, durum, numara, masa, personel ve yöntem adreste kalır. Yöntemler önbelleksiz açılışta da yüklenir. İptal süzgecinde ödenen toplam sıfırdır. Fişte ödemeler, kalan, çıkarılan kalemler, eski ve yeni fiyat, gerekçe ve şube saati vardır. `d1a.spec.ts`, `pos-d1a.e2e-spec.ts`, `PosD1a.test.tsx`. |
| D1-3/15 · A·S-02…05, E·S-09, Y-16 | Yetkili menü, sürüm, panele dönüş, POS-4 işlemleri, POS-7 paket ve çağrıları, POS-10c görev, mesai, onay ve güncelleme uyarısı birlikte çalışır. Bağlantı uyarısı önceliği internet, köprü, cihaz sırasındadır. `PosD1a.test.tsx`, `posD1a.test.ts`, `posCsp.test.ts` ve `RemoteApproval.test.tsx`. |
| A·S-04 | `showImages` kapalıysa ürün fotoğrafı istenmez. `orderBell` açıksa terminalin mevcut gelen kutusu yenilenince yeni paket ve QR siparişleri için tek zil çalar. İlk açılıştaki liste sessizdir. Garson çağrıları ayrı `waiterCallBell` ayarını korur. `PosD1a.test.tsx` ve `pos-d1a.e2e-spec.ts`. |
| D1-4/10 · A·P-87, A·S-12/13 | `PUT /pos/payment-methods/order` işletmeyi ve bütün yöntemleri doğrular. Panelde sürükleme ve klavye sırası terminalde korunur. Hızlı yöntem tam tutarı tek komutla alır. F2 arama, F4 kalem, F6 adisyon işlemleri, F7 ödeme ekranı için ayrılmıştır. Çakışma 409 döndürür. POS-5 kabulüne eklendi. `posPaymentOrder.test.tsx`, `posD1a.test.ts`, `PosD1a.test.tsx`, `pos-d1a.e2e-spec.ts`. |
| D1-8 · A·S-07…09, B·S3 | Başlıkta şube saatinde açılış, adet ve son sipariş süresi görünür. Köşe simgesi ve uzun basma ile not, hazır not ve toplu adet girilir. Açık fiyat POS-4 penceresinde sorulur. Diğer ürünlerde fiyatı sunucu belirler. `PosD1a.test.tsx`, `PosTicketOps.test.tsx`. |
| D1-11/13/14 · A·S-01/14 | Doğrudan PIN, adla PIN ve QR aynı imzalı oturum ve sunucu izin kaydını kullanır. Birden fazla eşleşmede ad seçilir. Doğrudan girişte on hatada terminal 15 dakika bekler. Adla girişte kişi başına beş hata kuralı korunur. Kilit izin kaydını siler ve o terminalde daha önce verilmiş oturumları geçersiz kılar. Ağ kesilirse çıkış ilk bağlantıda iletilir. Satış pencereleri ve bekleyen komutlarda hareketsizlik süresi durur. Geçmiş açıkken barkod ve ödeme kısayolu çalışmaz. `pos-d1a.e2e-spec.ts`, `d1a.spec.ts`, `PosD1a.test.tsx`. |
| D1-12 · A·S-06/13 | İsteğe bağlı Türkçe ekran klavyesi, arama, müşteri, masa müşteri adı ve nakit tuş takımı var. F2 ile odaklanmak klavye açmaz. `PosD1a.test.tsx`. |

## Varsayımlar ve günlük sınır

A·S-06 ve KP-123’ü satış ekranında tamamladım. D1d’deki elle tükenme yönetimi bağımsız kalır. Göçler `20270301000800`–`20270301000802` bandında. Son göç `pos_daily_limits` tablosuna zorunlu satır güvenliği, bileşik hesap anahtarları ve satış satırlarına sorgu dizini ekler.

- ⋮ → Günlük satış sınırı, şubeyi kapsayan `POS_STOCK_OUT` yetkisi ister. `PUT /pos/daily-limits/:itemId` pazartesiden pazara yedi tam sayı alır. Boş gün sıfır gönderilir ve sınırsızdır. Tümü sıfırsa kural kalkar. Ayar değişikliği denetim günlüğüne yazılır.
- Sınır satışa eklenen üst ürün içindir. Set içindeki bileşenler ayrıca sayılmaz. Miktar adet veya kg, duyarlılık binde birdir. Şubenin açık ve ödenmiş adisyonlarında iş günü içinde eklenen kalemler sayılır. Çıkarma ve iptal hakkı geri verir. Açık veya ödenmiş adisyonda zayi miktarı tüketilmiş kalır.
- Kesim saati satış raporundaki şube ayarından gelir. Yoksa gece yarısını geçen çalışma saatlerinde kapanış, diğer durumlarda yerel gece yarısı kullanılır. Önceki iş günündeki satır artırılmaz, ürün yeni satır olarak eklenir. Aynı şube ve üründe son hakkı iki terminalin kullanmasını satır kilidi önler. Sınır aşılırsa `POS_ITEM_UNAVAILABLE` döner.
- `d1a.spec.ts` kesim, yaz saati, son gram ve hesap sınırını, `PosD1a.test.tsx` yedi gün ayarı ve kilitli kutucuğu sınar. `pos-d1a.e2e-spec.ts` aynı anda iki terminali, 20 + 1 eklemeyi, iş gününün değişmesini, yetkisiz ve yabancı hesabı kapsar.

## Kardo’ya göre fazlamız

- Önceki adisyonlarda paylaşılabilir süzgeçler, ödeme farkı rozeti, gerekçeli fiyat geçmişi ve mobil kart görünümü.
- Ortak PIN uzunluğunda son haneyle giriş, aynı PIN’de güvenli ad seçimi, kalan deneme hakkı ve sunucuda kilit.
- Kutucukta iş günü bakiyesi, elle tükenme ayarıyla birlikte kullanım, ayrıntıyla ekleme için görünür düğme ve uzun basma.
- Kısayol çakışmasında tuşu kullanan yöntem, çevrimdışı bekleyen komut sayısı ve yenilemede açık adisyona dönüş.

## Yapılmayanlar

- D1-1’de taslak `REMOVE_LINE` rapora yazılmadı. POS-4 kuralı (`docs/pos-4.md`, satış kaydı) taslağı rapor dışında tutar. Geçmişte çıkarılan kalem görünür. Bahşiş ve sadakat kısıtı POS-5 ödeme kaydında uygulanır.
- POS-5 birleşiminde bölme, kısmi ödeme, ödenmez, cari, iade ve yeniden açma bağlandı. Önceki adisyonlarda yetkili kasiyer gerekçeyle iade alabilir ve yeniden açabilir. Kopya fiş için yazıcı tanımı gerekir. Terminaldeki mutfak, KDS ve yazıcı işlemlerinin kapsamı için bkz. `docs/pos-6.md`.
- POS-8 kasa kapanışı, çıkış, giderler ve raporlar ile POS-9 ödeme cihazı ve ÖKC bağlantısı eksik. Durum bileşeninde sahte köprü ve cihaz durumları sınandı. Gerçek sürücüler, yetenek bildirimi, cihaz kalp atışı ve süreli uyarı için POS-6/9 gerekir.
- POS-10a kalıcı satış kuyruğu, D1b–d katalog, seçenek ve masa değişiklikleri ayrı işlerde. D1-5/6/7/9 katalog ve kişi kartı kapsamındadır.
- POS-10c’deki Türkçe ve İngilizce geçişi ile oturum QR’ı korundu. A·S-01/15 için sekiz tam arayüz dili ve PIN ekranında 15 saniyede dönen mesai QR’ı yok. Yerel kiosk davranışı ve satış yapmayan rollerin tam ekranları ayrı aşamalara bağlı. Yardım telefonu `VITE_SUPPORT_PHONE` verilince görünür.
- Bu çalışma ağ, veritabanı, port, gerçek terminal veya dış servis kullanmaz. Göçler uygulanmadı. E2e, gerçek cihazda ses ve masaüstü, tablet, telefon görsel denetimleri yönetici ortamına kaldı. Birleştirme Git dizinine alınmadı.

## Doğrulama

Son birleşimde Prisma istemcisi çevrimdışı yeniden üretildi. API tür denetimi ve 34 dosyada 294 birim testi geçti. Web tür denetiminde yalnız macOS kroki dosyası ad çakışması kaldı. İlk web koşusunda aynı nedenle `posFloor.test.tsx` içinde 9 test başarısız oldu. Cihaz barkodu düzeltmesi ve yeni marş testiyle bu dosya dışında 23 dosyada 363 test geçti.

```sh
(cd apps/api && npx jest --watchman=false --runInBand --selectProjects unit --testPathPattern='src/(pos/|demo/demo-pos|db/tenant-filter)')
(cd apps/web && npx vitest run src/pages/pos src/lib/pos src/pages/panel/pos/ --exclude '**/posFloor.test.tsx' --maxWorkers=3)
```

### Önceki koşular

Yerel bağımlılıklar kullanıldı. Prisma istemcisi ilk tür denetiminde eksik olan POS-7 alanları için birleştirilmiş şemadan tekrar üretildi.

| Komut | Sonuç |
| --- | --- |
| `PRISMA_GENERATE_SKIP_AUTOINSTALL=true CHECKPOINT_DISABLE=1 npm_config_offline=true npm run prisma:generate -w apps/api` | Başarılı |
| `(cd apps/api && TZ=America/New_York npx jest --watchman=false --runInBand --selectProjects unit --testPathPattern='src/pos/')` | 14 dosya, 157 test geçti |
| `(cd apps/api && npx jest --watchman=false --runInBand --selectProjects unit --testPathIgnorePatterns='src/observability/error-reporter.spec.ts')` | 99 dosya, 867 test geçti. Tam koşuda bu dosyanın üç testi yerel port açarken EPERM aldı. |
| `(cd apps/web && TZ=America/New_York npx vitest run src/pages/pos src/lib/pos src/pages/panel/pos/posPaymentOrder.test.tsx --maxWorkers=3)` | 13 dosya, 192 test geçti |
| `(cd apps/web && npx vitest run --maxWorkers=3)` | Görsel ve zil testleri eklenmeden önce 1237 geçti. Yalnız `posFloor.test.tsx` içinde 9 kroki testi kaldı. |
| `npm run typecheck` ve `npm run build -w apps/web` | API tür denetimi geçti. Web tür denetimi ve derleme, macOS’ta `FloorDesigner.tsx` ve `floorDesigner.ts` çakışmasıyla durdu. Kroki dosyalarında ana dala göre fark yok. |
| `git diff --check origin/main` | Temiz. Çakışma işareti kalmadı. |

Yönetici, geçici PostgreSQL için `TEST_ADMIN_URL` tanımlı ortamda aşağıdaki komutla POS e2e ve hesap kapsamı denetimini çalıştırabilir.

```sh
(cd apps/api && npx jest --watchman=false --runInBand --selectProjects db --testPathPattern='test/(pos-|rls-coverage)')
```

D1a senaryoları `apps/api/test/pos-d1a.e2e-spec.ts` içinde. Dalın önceki turunda `pos-catalog-extras.e2e-spec.ts` yöntem alanları ve `pos-terminal.e2e-spec.ts` UTC düzeltmesi vardı. Sonuncusu ana dalla aynı. Tam API ve web kapısı, yalın ana dal karşılaştırması ve Git birleştirmesi yöneticide.

## Değişen dosyalar

Ana dala göre dalın tamamı, devralma düzeltmeleri ve henüz izlenmeyen yeni dosyalar birlikte listelendi.

```text
apps/api/prisma/migrations/20270301000800_pos_d1a_satis_ekrani/migration.sql
apps/api/prisma/migrations/20270301000801_pos_d1a_kisayol_pos4/migration.sql
apps/api/prisma/migrations/20270301000802_pos_d1a_gunluk_sinir/migration.sql
apps/api/prisma/schema.prisma
apps/api/src/audit/audit.ts
apps/api/src/db/tenant-filter.ts
apps/api/src/pos/catalog.service.ts
apps/api/src/pos/d1a.controller.ts
apps/api/src/pos/d1a.spec.ts
apps/api/src/pos/daily-limits.service.ts
apps/api/src/pos/delivery/reports.ts
apps/api/src/pos/payment-methods.service.ts
apps/api/src/pos/pin.ts
apps/api/src/pos/pos-auth.service.ts
apps/api/src/pos/pos-d1a.dto.ts
apps/api/src/pos/pos.controller.ts
apps/api/src/pos/pos.dto.ts
apps/api/src/pos/pos.parts.ts
apps/api/src/pos/receipts.service.ts
apps/api/src/pos/settings.ts
apps/api/src/pos/staff.service.ts
apps/api/src/pos/tickets.service.ts
apps/api/test/pos-catalog-extras.e2e-spec.ts
apps/api/test/pos-d1a.e2e-spec.ts
apps/web/src/config.ts
apps/web/src/lib/pos.ts
apps/web/src/lib/posD1a.test.ts
apps/web/src/lib/posD1a.ts
apps/web/src/lib/posFloor.ts
apps/web/src/pages/panel/pos/PosPaymentMethodsPage.tsx
apps/web/src/pages/panel/pos/SettingsEditor.tsx
apps/web/src/pages/panel/pos/posPaymentOrder.test.tsx
apps/web/src/pages/pos/CatalogPane.tsx
apps/web/src/pages/pos/CustomerDialog.tsx
apps/web/src/pages/pos/DailyLimitDialog.tsx
apps/web/src/pages/pos/DetailAddDialog.tsx
apps/web/src/pages/pos/HistoryScreen.tsx
apps/web/src/pages/pos/OnScreenKeyboard.tsx
apps/web/src/pages/pos/PaymentDialog.tsx
apps/web/src/pages/pos/PinScreen.tsx
apps/web/src/pages/pos/PosD1a.test.tsx
apps/web/src/pages/pos/PosScreenPage.tsx
apps/web/src/pages/pos/PosShell.tsx
apps/web/src/pages/pos/SaleScreen.tsx
apps/web/src/pages/pos/TableDialogs.tsx
apps/web/src/pages/pos/TerminalApp.tsx
apps/web/src/pages/pos/TicketPanel.tsx
apps/web/src/pages/pos/TopBar.tsx
apps/web/src/pages/pos/delivery/DeliveryScreen.tsx
apps/web/src/pages/pos/delivery/types.ts
apps/web/src/pages/pos/hooks.ts
apps/web/src/pages/pos/posApi.ts
apps/web/src/pages/pos/posCsp.test.ts
apps/web/src/pages/pos/useBarcode.ts
apps/web/src/pages/pos/useTicket.ts
apps/web/vite.config.ts
deploy/Caddyfile
docs/pos-d1a.md
docs/pos-devir.md
docs/pos-kardo-cizelge.md
docs/pos-plan.md
```
