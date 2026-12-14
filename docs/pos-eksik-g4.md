# G4 · Roller, mesai, sadakat ve panel

## Uygulama planı

| Paket | Satır | İş |
| --- | --- | --- |
| A11 | A·P-129/04 | Kayıtlı PIN gizli kalır, yenileme sınanır. |
| A11 | D·S7/22 | Yeni rol formunda üç taşıma iznini yetki sınırında önseç. |
| A11 | X-09/21 | Sipariş bildirimini ayrı izinle sınırla. |
| A11 | X-09/22 | Ödeme bildirimini ayrı izinle sınırla. |
| A11 | X-09/23 | Yönetici görünümüne bağımsız erişim ekle. |
| A11 | X-09/26 | Pano girişini içerik izinleriyle birlikte denetle. |
| A11 | X-09/28 | Kritik stok alıcısını ayır. |
| A11 | X-09/29 | Teslim ve gönderim formunu yetkiye bağla. |
| A12 | X-08/05 | İşletme bazında yeni molayı aç veya kapat. |
| A12 | X-21/05 | Dinlenme, ardışık gün ve saat sınırlarında uyarıyı doğrula. |
| A13 | X-08/13 | Ücretsiz ürün adedini puandan ayır. |
| A13 | X-08/14 | Personel primi oran ve matrahını doğrula. |
| A13 | X-L01/23 | Damga eşiği azaltma düğmesi ekle. |
| A13 | X-L01/24 | Damga eşiği artırma düğmesi ekle. |
| A13 | X-L01/25 | Eksik adım sonrasını kilitle. |
| A13 | X-L03/13 | İşletme QR kodunu müşteri katılımına bağla. |
| A13 | X-L06/14 | Kart satırına işlem menüsü ekle. |
| A13 | X-L06/15 | Kart durumunu ve geçişlerini göster. |
| A14 | X-A01/02 | API kullanım hakkını görünür kıl. |
| A14 | X-A01/03 | API değişiklik kayıtlarını göster. |
| A14 | X-A01/09 | Mevcut satış ve asistan bağlantısını doğrula. |
| A14 | X-25/01 | Masaüstü menüyü açıp kapat. |
| A14 | X-25/06 | Panel dilini seçtir. |
| A14 | X-25/08 | Yarım kalan rehberleri göster. |
| A14 | X-25/13 | Bakiyeden konuşma sayısını tahmin et. |
| A14 | X-25/14 | Kişisel sağlayıcı anahtarı desteğini doğrula. |

## İnceleme sonucu

26 satırın 21’inde uygulama veya bağlantı eklendi. Dört satırda temel davranış zaten vardı. Bu dört satır sınandı, ikisinin ekrandaki açıklaması da tamamlandı. Kalan bir satır dış bağımlılık taşıyor. Kapsam, kalan işler listesindeki A11–A14 satırlarıdır.

Aşağıdaki dosyalar için API kökü `apps/api/src`, web kökü `apps/web/src` olarak okunur. Yeni testlerde satır kimlikleri test adlarında yer alır.

### A11 · Roller ve PIN

| Satır | Önceki durum, uygulama ve sınama | Dosyalar |
| --- | --- | --- |
| A·P-129/04 | **Zaten var** (web `pages/panel/pos/PosPinSection.tsx:33`, API `pos/pin.ts:34`). Ürün kararı gereği kimse kayıtlı PIN’i okuyamaz. Yenileme ve kilit açma korunur. Sürüm değişimi, gizli alanlar ve diğer hesap sınandı. | `personPosPin.test.tsx`, `access/pos-g4.spec.ts`, `test/pos-g4.e2e-spec.ts` |
| D·S7/22 | Yeni form boş başlıyordu. Artık masa taşıma, birleştirme ve kalem taşıma yalnız devredilebildiğinde şube düzeyinde önseçili. Boş başlama, kopyalama ve düzenleme korunur. API açıkça istenmeyen izni eklemez. | `pages/panel/RolesPage.tsx`, `roles/roles.service.ts:40` |
| X-09/21 | Ayrı izin yoktu. İlk satış kaleminde şubedeki yetkili alıcılara uygulama içi sipariş bildirimi ekledik. | `pos/sales-bridge.ts`, `access/notice-access.ts` |
| X-09/22 | Ayrı izin yoktu. Satış kaydındaki başarılı ödeme sayısı arttığında ödeme bildirimi üretilir. Tutar bildirime girmez. İki bildirim de satış tercihine uyar. | `pos/sales-bridge.ts`, `notifications/preferences.ts`, `notifications/recipients.ts` |
| X-09/23 | Yönetici canlı durum şeridine ayrı izin eklendi. İzin kapalıyken şerit sorgu yapmaz, doğrudan çağrı veri döndürmez. | `overview/pano.controller.ts`, `components/shell/PulseStrip.tsx` |
| X-09/26 | Dönem panosunun içerik izinleri vardı. Ek giriş izni hem paneli hem dönem ve tazelik uçlarını kapsar. İçerik izinleri ayrıca denetlenir. | `overview/pano.controller.ts`, `pages/panel/pano/PanoSection.tsx` |
| X-09/28 | Stok görüntüleyen herkes alıcıydı. Kritik eşik geçişinde stok ve bildirim izni aynı şubede aranır. Hesap, şube ve eksik izin sınandı. | `stock/stock-ledger.ts`, `access/notice-access.ts` |
| X-09/29 | Teslim formu izni yoktu. Transferin görülebilen ucunda form izni varsa imza alanlarıyla yazdırma açılır. İptal, başka hesap ve farklı şube sınandı. | `stock/stock-transfers.service.ts`, `pages/panel/stock/TransfersPage.tsx` |

Altı iznin ortak tanımları `access/permissions.ts`, `access/role-templates.ts`, `modules/modules.ts` ve `lib/permissions.ts` içinde. Bildirim alıcıları etkin üyelik, açık modül ve süresi geçmemiş kişi istisnalarına göre seçilir.

### A12 · Mesai kuralları

| Satır | Önceki durum, uygulama ve sınama | Dosyalar |
| --- | --- | --- |
| X-08/05 | Mola hakkı vardı, bağımsız anahtar yoktu. Varsayılan açık. İşletmede kapatılınca uygulama, QR ve kod ile yeni mola engellenir. Başlanmış mola bitirilebilir. | `workforce/break-policy.service.ts`, `workforce/breaks.service.ts`, `workforce/attendance.service.ts`, `AttendanceRulesPage.tsx`, `MyAttendancePage.tsx` |
| X-21/05 | **Zaten var** (API `workforce/shift-issues.ts:201,224,243,263`). Dinlenme ve ardışık günde Uyar seçilebilir. Günlük ve haftalık saatte Uyar sabittir. Ayar sayfasında açıklandı. Tek vardiyada dört uyarı aynı anda sınandı. | `pages/panel/PlanningSettingsPage.tsx`, `access/pos-g4.spec.ts` |

### A13 · Sadakat ve personel hakları

| Satır | Önceki durum, uygulama ve sınama | Dosyalar |
| --- | --- | --- |
| X-08/13 | Günlük tek içecek yerine personel ve işletme başına seçilen bir puanlı üründe 0–100 tam adet. Başlangıç değeri 1. Aynı ürünün farklı satırları tek sınırı paylaşır. Bugünkü tam geri almada yalnız o işlemdeki hak geri gelir. Tarih değişimi, sıfır ve parçalı satırlar sınandı. | `pos/staff-points.ts`, `pos/staff-points.service.ts`, `PosStaffWalletsPage.tsx`, `MyStaffPointsPage.tsx` |
| X-08/14 | **Zaten var** (API `bonus/bonus.ts:265,426–435`, web `pages/panel/BonusPage.tsx:1021,1030`). Ciro primi seçili kapsamdaki sayılan ciroya kademe oranıyla uygulanır. Üst sınır sınandı. Personel haklarından yetkili yöneticiye prim planı bağlantısı eklendi. | `pages/panel/pos/PosStaffWalletsPage.tsx` |
| X-L01/23 | Tek sayı alanına azaltma düğmesi eklendi. 2’de durması sınandı. | `pages/panel/pos/PosLoyaltyProgramPage.tsx` |
| X-L01/24 | Artırma düğmesi eklendi. 100’de durması sınandı. | `pages/panel/pos/PosLoyaltyProgramPage.tsx` |
| X-L01/25 | Yalnız kayıt sırasında denetim vardı. Ad, oran, eşik, kart metinleri ve kazanım satırlarına bağlı sekme ve sonraki adım kilidi eklendi. | `pages/panel/pos/PosLoyaltyProgramPage.tsx` |
| X-L03/13 | QR personel sayfasına gidiyordu. İmzalı işletme bağlantısıyla müşteri oturumsuz, ad veya takma ad ve üyelik onayıyla yeni kart kodunu alır. İmzada hesap ve işletme birlikte doğrulanır. Bozuk imza, onaysız kayıt ve kapalı program için test yazıldı. | `pos/pos-loyalty.controller.ts`, `pos/loyalty-join.controller.ts`, `pages/pos/LoyaltyJoinPage.tsx` |
| X-L06/14 | Tek düğmeye ek olarak kart satırında cüzdan ve durum işlemleri menüsü eklendi. | `pages/panel/pos/PosLoyaltyRecords.tsx` |
| X-L06/15 | Etkin, arşivde ve tümü süzgeçleri ile kart durumu eklendi. Mevcut arşivleme ve geri alma uçları kullanılır. Hesaplar arası okuma ve işlem reddi e2e kapsamındadır. | `pos/pos-loyalty.controller.ts`, `pages/panel/pos/PosLoyaltyRecords.tsx` |

### A14 · Panel ve asistan

| Satır | Önceki durum, uygulama ve sınama | Dosyalar |
| --- | --- | --- |
| X-A01/02 | Kullanım günlüğü vardı. API kredisi olarak anahtarın mevcut dakika penceresindeki kalan istek hakkı gösterilir. Sayaç okuması hak tüketmez. Anahtar ayrımı ve yenilenme sınandı. | `common/rate-limit.ts`, `api-access/api-access.controller.ts`, `pages/panel/ApiAccessPage.tsx` |
| X-A01/03 | **Zaten var** (web `pages/panel/ApiAccessPage.tsx:57`, `pages/panel/help/ReleaseNotesPage.tsx:165`). Yenilikler sekmesinin yalnız API kapsamlı değişiklikleri istediği sınandı. | `pages/panel/pos/posG4.test.tsx` |
| X-A01/09 | Satış menüsünden mevcut panel asistanına bağlantı eklendi. Terminalde şube izni, çevrimiçi olma, adisyondan ayrılma ve açık panel üyeliği denetlenir. Geçerken kasa kilitlenir. Panel ayrıca oturum ve izin ister. | `pos/pos.controller.ts`, `pages/pos/SaleScreen.tsx`, `PosScreenPage.tsx`, `assistantAccess.ts` |
| X-25/01 | Masaüstünde sabit olan menü artık kapanıp açılır. Dar ekran davranışı korundu. | `pages/panel/PanelLayout.tsx` |
| X-25/06 | Panel menüsü ve üst çubuk araçlarına Türkçe ve İngilizce seçimi eklendi. Tercih tarayıcıda üyeliğe göre saklanır. | `pages/panel/panelLanguage.ts`, `PanelLayout.tsx`, `components/shell/TopBarTools.tsx` |
| X-25/08 | Rehber ilerlemesi vardı. Yardım rozetinde yalnız görülebilen ve başlanmış rehberler sayılır. Bitmiş rehberin dışarıda kaldığı sınandı. | `components/shell/TopBarTools.tsx` |
| X-25/13 | Kullanıcı menüsü ve asistan sayfasına konuşma tahmini eklendi. Hesap bakiyesi ve kalan kişi sınırının küçüğü, son kredili görüşmelerin ortalama tüketimine bölünür. Geçmiş yoksa sayı üretilmez. | `components/shell/ConversationEstimate.tsx`, `pages/panel/PanelLayout.tsx` |
| X-25/14 | **Dış bağımlılık.** Mevcut bağlantı anahtarı harici asistana salt okunur erişim açıyor. Kişisel sağlayıcı anahtarı işlevi yok. | İncelenen web dosyaları `pages/panel/ai/AiConnectionsTab.tsx:99,226`, `AiSettingsTab.tsx:124` |

## Varsayımlar ve devir

- Göç bandı `2800` devir tablosuna eklendi. `20270301002800_pos_g4` görünüm izinlerini yönetici rolleri ve ilgili verileri görebilen eski roller için doldurur. Önceki kritik stok alıcılarını ve kullanılmış günlük içecek hakkını korur. Mola kullanımı başlangıçta açıktır.
- Boss karşılığı web yönetici şeridi, pano karşılığı dönem kartları ve tazelik, teslim formu karşılığı şubeler arası veya şube içi stok transferidir. Durum akışı ve asıl veri yetkileri ayrı kalır. Bildirimler satış kaydına yansıyan sipariş ve ödemeler içindir. Personel tüketimi gibi ikram olarak işlenen satırlar ödeme bildirimi üretmez.
- Günlük sınır ürün değişince sıfırlanmaz. Geriye uyum için seçili ürün alanının eski adı korunur. Alımda mevcut şube gün hesabı kullanılır. Para, prim, vergi, rapor toplamı ve ödeme yöntemleri için hesap formüllerine dokunulmadı.
- Katılım QR’ı basılı kullanılabilir. Hesap ve işletme imzalanır. Program kapatılınca katılım durur. Sunucu imza anahtarı değişirse QR yeniden basılmalı. Üyelik onayı kampanya izni vermez. Tekrar katılım yeni kart üretir. Doğrulanmamış telefonla mevcut kart eşleştirilmez.
- API hakkı anahtar başına mevcut sunucu sayacından gelir. Birden çok süreçte ortak sayaç gerekirse mevcut istek sınırlayıcı arayüzünün ortak depoya bağlanması gerekir.
- Dil seçimi panelin gezinme, arama ve üst çubuk araçları içindir. Terminalin kendi dil tercihi korunur. Asistan için PIN veya cihaz anahtarı panele aktarılmaz. Satıştan açılan panelde yetkili kişi oturumu gerekir.

## Kardo’ya göre görünür ekler

Rol formunda tek tıkla boş başlama ve şube sınırında taşıma önseçimi, dört vardiya uyarısının birlikte gösterimi, günün kalan ücretsiz adedi, arşivdeki kartı yeniden açma, takma adla katılım ve kişisel sınıra göre konuşma tahmini bulunuyor. PIN gösterme farkı açıkça korunuyor. Tüm ekranlar için üstünlük iddiası yok.

## Doğrulama

Bu çalışma ağ kullanmadan yürütüldü. Kurulu bağımlılık dizini bulunmadığından kilit dosyasıyla yerel önbellekten `npm ci --offline --ignore-scripts --no-audit --no-fund --no-update-notifier` çalıştırıldı. Yerel motorlarla `npm run prisma:generate -w apps/api` tamamlandı. Paket veya kilit dosyası değişmedi.

- API birim testlerinde 11 dosyada 98 test geçti.
- Web tarafında 9 dosyada 103 test geçti. Mevcut satış ekranı testinde durum güncelleme, API erişimi testinde seçim değeri uyarısı yazıldı.
- `npm run typecheck` API ve web için geçti. `git diff --check` temiz.

```sh
(cd apps/api && npm_config_offline=true npx jest --watchman=false --runInBand --selectProjects unit --runTestsByPath src/access/pos-g4.spec.ts src/access/role-templates.spec.ts src/modules/modules.spec.ts src/pos/loyalty-products.spec.ts src/workforce/shift-issues.spec.ts src/notifications/preferences.spec.ts src/pos/pin.spec.ts src/workforce/break-allowance.spec.ts src/workforce/breaks.spec.ts src/access/access.spec.ts src/access/permission-overrides.spec.ts)
(cd apps/web && npm_config_offline=true npx vitest run posG4.test.tsx personPosPin.test.tsx rolesDepth.test.tsx phase41.test.tsx phase51.test.tsx posLoyalty.test.tsx apiAccess.test.tsx PosScreen.test.tsx stock2.test.tsx --maxWorkers=2)
npm run typecheck
git diff --check
```

### Yöneticinin koşacağı e2e

Yeni dosya `apps/api/test/pos-g4.e2e-spec.ts`. İki deneme hesabı, rol ve PIN, pano, mola, ürün hakkı, satış bildirimi, asistan izni, imza, kart yaşam döngüsü ve API hakkını kapsar. `TEST_ADMIN_URL` yalnız test veritabanı için tanımlanmış olmalı.

```sh
(cd apps/api && npx jest --watchman=false --runInBand --runTestsByPath test/pos-g4.e2e-spec.ts)
```

İlgili mevcut e2e dosyalarıyla ek kontrol yapılabilir.

```sh
(cd apps/api && npx jest --watchman=false --runInBand --runTestsByPath test/phase51.e2e-spec.ts test/approvals.e2e-spec.ts test/pos-e13.e2e-spec.ts test/pos-catalog-d1b.e2e-spec.ts test/api-access.e2e-spec.ts test/ebelge-sadakat.e2e-spec.ts)
```

## Test sitesinde denenecek adımlar

1. İki deneme hesabı açın. İlkinde satış, stok, sadakat, API ve asistan modüllerini etkinleştirin. İkinci hesapta ilk hesabın kartları, bildirimleri ve API anahtarları görünmemeli.
2. Roller ekranında yeni rol açın. Şubede üç taşıma iznini, boş başlangıcı ve kopyalamayı deneyin. Kişi kartında PIN yenileyin. Önceki terminal oturumu düşmeli, PIN ekranda görünmemeli.
3. Bir şubede yöneticiye sipariş, ödeme ve kritik stok bildirimlerini ayrı ayrı verip kaldırın. Deneme adisyonuna ürün ekleyin, yerel test yöntemiyle kapatın, stok eşiğini geçin. Yalnız yetkili alıcılara bildirim gitmeli. Transfer ayrıntısından baskı önizlemesini açıp iki imza alanına bakın. İptal edilmiş transferde düğme olmamalı.
4. Pano ve canlı şeridi ayrı kapatın. Diğer görünüm çalışmalı. Mesai kurallarında açık mola varken yeni molaları kapatın. Açık molayı bitirin, yeni mola deneyin. Diğer işletmeyi de kontrol edin. Planlamada dinlenme ve ardışık gün için Uyar seçin, günlük ve haftalık süreleri aşan vardiyada dört uyarıyı inceleyin.
5. Personel haklarında bir yiyecek seçip ücretsiz adedi iki yapın. Aynı üründen üç adet için alım önizlemesinde yalnız bir adet puan gerektirmeli. Prim bağlantısında ayrı ciro yüzdesini kontrol edin.
6. Kasada sadakat kurulumunda adı boş bırakın, damga eşiklerini ve sekme kilitlerini deneyin. Programı etkinleştirin. QR bağlantısını oturumsuz pencerede açıp onayla kart oluşturun. Kartı kodla bulun, satır menüsünden arşivleyip geri alın. Programı kapatıp bağlantıyı yeniden açın.
7. Masaüstü menüsünü kapatıp açın, dili değiştirip yenileyin. Bir rehberi yarıda bırakıp rozete bakın. API ekranında kalan hakkı ve Yenilikler sekmesini kontrol edin.
8. Satış menüsünde yetkili personelle Asistan’ı açın. Farklı panel üyeliğiyle geçiş engellenmeli. Eşleşen üyelikte kasa kilitlenmeli. Kullanıcı menüsünde geçmişe bağlı tahmini veya açıklamayı kontrol edin. Sağlayıcıya istek göndermeyin.

## Yapılmayanlar

- **X-25/14 · Dış bağımlılık.** Kişisel sağlayıcı anahtarını kullanmak için sağlayıcı sözleşmesi, anahtarın güvenli saklanması, iptali ve kullanıcıya göre sağlayıcı seçimi gerekiyor. 56. paketin sunucu ayarlarına ve sahte sağlayıcılarına dokunulmadı. Kullanıcıdan anahtar toplanmıyor.
- **A·P-129/04 · Ürün kararı.** Kayıtlı PIN’in açık gösterimi yapılmadı. Yenileme korundu.
- **X-09/23, X-A01/09 ve X-25/06 · Kapsam sınırı.** Ayrı mobil yönetici uygulaması, satış ekranı içinde doğrudan dış sağlayıcı çağrısı ve tüm modüllerin içerik çevirisi yapılmadı. İlgili paketler ve terminal üst çubuğu korunarak web bağlantıları kullanıldı.
- **X-A01/02 · Kredi yorumu.** Ücretli bakiye, satın alma veya fiyatlama uygulanmadı. Depoda doğrulanabilen hak dakika başına istek sınırıdır.
- **Doğrulama.** Göç veritabanına uygulanmadı, port ve veritabanı isteyen e2e ile test sitesi ve fiziksel baskı denenmedi. Yönetici için komutlar ve kabul adımları yukarıda. Gerçek servis çağrısı, dağıtım ve git kayıt işlemi yapılmadı.

## Değişen dosyalar

Toplam 57 dosya.

- `apps/api/prisma/migrations/20270301002800_pos_g4/` — `migration.sql`
- `apps/api/prisma/` — `schema.prisma`
- `apps/api/src/access/` — `notice-access.ts`, `permissions.ts`, `pos-g4.spec.ts`, `role-templates.ts`
- `apps/api/src/api-access/` — `api-access.controller.ts`
- `apps/api/src/common/` — `rate-limit.ts`
- `apps/api/src/modules/` — `modules.ts`
- `apps/api/src/notifications/` — `preferences.ts`, `recipients.ts`
- `apps/api/src/overview/` — `pano.controller.ts`
- `apps/api/src/pos/` — `loyalty-join.controller.ts`, `pos-loyalty.controller.ts`, `pos.controller.ts`, `pos.parts.ts`, `pos5-extras.dto.ts`, `sales-bridge.ts`, `staff-points.service.ts`, `staff-points.ts`
- `apps/api/src/stock/` — `stock-ledger.ts`, `stock-transfers.service.ts`
- `apps/api/src/workforce/` — `attendance.service.ts`, `break-policy.service.ts`, `breaks.service.ts`, `phase41.dto.ts`
- `apps/api/test/` — `pos-g4.e2e-spec.ts`
- `apps/web/src/api/` — `phase41.ts`, `types.ts`
- `apps/web/src/components/shell/` — `ConversationEstimate.tsx`, `PulseStrip.tsx`, `TopBarTools.tsx`
- `apps/web/src/lib/` — `permissions.ts`, `posFloor.ts`, `posPayments.ts`, `stock2.ts`
- `apps/web/src/pages/panel/` — `ApiAccessPage.tsx`, `AttendanceRulesPage.tsx`, `PanelLayout.tsx`, `PlanningSettingsPage.tsx`, `RolesPage.tsx`, `panelLanguage.ts`
- `apps/web/src/pages/panel/pano/` — `PanoSection.tsx`
- `apps/web/src/pages/panel/pos/` — `PosLoyaltyProgramPage.tsx`, `PosLoyaltyRecords.tsx`, `PosStaffWalletsPage.tsx`, `posG4.test.tsx`
- `apps/web/src/pages/panel/stock/` — `TransfersPage.tsx`
- `apps/web/src/pages/pos/` — `LoyaltyJoinPage.tsx`, `PosScreenPage.tsx`, `SaleScreen.tsx`, `assistantAccess.ts`, `routes.tsx`
- `apps/web/src/pages/staff/` — `MyAttendancePage.tsx`, `MyStaffPointsPage.tsx`
- `docs/` — `pos-devir.md`, `pos-eksik-g4.md`
