# Dördüncü denetim: d
Kapsam: denetim3-d.md ile aynı: 1. Menü yönetimi, 2. Personel, 3. Salon, 4. Cihazlar ve yazıcılar, 5. Satış ekranı, 6. Genel merkez / çok şube, 7. Menüde görünmeyen rotaların sahipsizleri.   Bakılan uç: `f1d94dcb` (dal `kardo/ustunluk`; üçüncü denetimden bu yana 136 commit, `aa4bc641..f1d94dcb`)

Yöntem: Kardo tarafı yalnız `00-rea-harita.md` (gerekirse ilgili satır numarası verildi); Kardo'ya girilmedi, dış adrese istek atılmadı. Bizim taraf yalnız okuma (`grep`, dosya okuma, `git log`/`git diff --stat`); derleme/test koşulmadı, dosya değiştirilmedi. Kısaltmalar: `SCH` = `apps/api/prisma/schema.prisma`, `A` = `apps/api/src`, `W` = `apps/web/src`, `P` = `W/pages/panel`, `PP` = `P/pos`.

Bu aralıkta kapsamı etkileyen birleşmeler: üstünlük turu `u-menu` (048348d2), `u-personel` (1162c088), `u-merkez` (9163124f); ayrıca üçüncü denetimin "bekleyen teslim"leri: eğitim ikinci geçiş (9cba58a3: yüz yüze oturum, yoklama, ihtiyaç, prim paylaşımı defter kilidi) ve müşteri uygulaması üçüncü geçiş (254b9307: gel-al, uygulamadan ödemenin adisyona işlenmesi, satış ekranında hediye kodu).

Biz satırlarının yoklaması (21 dosya): `catalog-bulk.controller.ts`, `BulkPriceTab.tsx`, `productImport.ts`, `options-extra.controller.ts`, `stock-out-reasons.ts`, `catalog-reset.service.ts`, `PeoplePage.tsx`, `ShiftDrafts.tsx`, `CorrectionHistory.tsx`, `notices.controller.ts`, `task-recurrences.service.ts`, `PosStaffPointsPage.tsx`, `FloorDesigner.tsx`, `ColorRulesEditor.tsx`, `printers.dto.ts`, `board-look.ts`, `receipt-blocks.ts`, `slides.service.ts`, `pos6Routes.tsx` üstünlük turunda **dokunulmamış** ve yerinde. Dokunulan ikisi: `RolesPage.tsx` (+6 satır, 2FA bölümü eklendi; P9 kanıtı bozulmadı) ve `phase41.dto.ts` (+12 satır; `maxBreaks` `:44` yerinde). İçerik yoklaması: `BOARD_SOUNDS` 10 ses (`A/pos/kitchen/board-look.ts:14`), `SLIDE_SCREENS` (`A/pos/printing/slides.service.ts:32`), `ROUNDING_CHOICES` (`W/lib/posCatalog.ts:78`), toplu işlemde çakışma nedeni (`A/pos/catalog-bulk.service.ts:90-92`). İki kanıt satırı üçüncü denetimde yanlış dosyayı gösteriyordu, düzeltildi (hüküm değişmez): M9 alerjen `A/pos/allergens.ts` (günlük sınır `catalog-bulk.controller.ts:6-7`), P15 `CLOCKED_IN` kitlesi `A/notices/announcements.service.ts:46,188` + `notices.dto.ts:8` (controller'da değil).

## Satır satır karşılaştırma

### 1. Menü yönetimi
| # | Kardo sayfası | Bizde (kanıt: dosya:satır) | Hüküm | Üçüncü denetimdeki hüküm |
|---|---|---|---|---|
| M1 | Menü Yönetimi (liste/POS sekmesi, arama, arşiv, kategori, sırala) | Önceki liste/POS sekmesi + **sunucu ön izlemesi**: `GET pos/menu/preview` (`A/pos/menu-insights.controller.ts:31`) kasanın aldığı paketin kendisini döndürür (`A/pos/catalog.service.ts:769` `terminalPackage(..., {preview})`, `:840` ön izlemede kasa kaydı yazılmaz); ekran şube + kanal seçimiyle bunu çeker (`PP/PosPreviewTab.tsx:121`) | **Biz** (şube ve kanal bazında kasanın gerçekten göreceği menü: tükendi, kanal fiyatı, yayınlanmış versiyon) | Eşit |
| M2 | Kategori ağacı | `A/pos/menu-tree.ts` | Eşit | Eşit |
| M3 | Toplu işlemler | değişmedi (`A/pos/catalog-bulk.service.ts:90-92`) | Biz | Biz |
| M4 | Toplu fiyat/KDV | değişmedi (`PP/BulkPriceTab.tsx`, dokunulmamış) | Biz | Biz |
| M5 | Excel içe aktarma, alan eşleme | değişmedi (`P/pos/productImport.ts`, dokunulmamış) | Biz | Biz |
| M6 | Dışa aktarma | Dışa aktarılan katalog aynen geri yüklenir: şube fiyatı ve "satışta" sütunları okunur, ön izlemede şube şube değişiklik; uygulama `applyBranchPrice` yolundan (versiyon açıksa taslak, fiyat geçmişi) `A/pos/catalog-tools.service.ts:28,437-441`; ekran `PP/ExcelPriceDialog.tsx:86,121` | **Biz** (geri yükleme + ön izleme + şube sütunları) | Eşit |
| M7 | Ürün ayrıntısı | Önceki kanıt + "Şubelerde" özeti: `PP/PosItemDetailPage.tsx:47,201` (`ItemBranchSummary`), veri `GET pos/menu/branch-matrix` (`menu-insights.controller.ts:36`, `menu-insights.service.ts:82`) | **Biz** (tek bakışta şube bazında fiyat/kapalı/tükendi) | Eşit |
| M8 | Servis sırası | `SCH` `courseNo` | Eşit | Eşit |
| M9 | — | değişmedi (alerjen `A/pos/allergens.ts`, günlük sınır `catalog-bulk.controller.ts:6-7`) | Biz | Biz |
| M10 | QR/kiosk görünürlüğü | Kategoriye saat aralığı: `A/pos/qr/visibility.ts:23,59,64` (`categoryWindow`), sepette sunucu reddi `A/pos/qr/cart.ts:16,55` (`categoryClosedText`); ekran `PP/PosCatalogPage.tsx:837`, rozet `PP/CatalogExtras.tsx:601-607` | **Biz** (saat aralıklı kategori, sunucuda zorlanır) | Eşit |
| M11 | Rapor grupları | `PP/PosItemDetailPage.tsx` | Eşit | Eşit |
| M12 | Barkod etiketleri | Fiyatı değişen etiket listesi (zaten vardı) + yayın sonrası "rafta eski fiyatlı etiket" uyarısı: `A/pos/menu-insights.service.ts:169` (`relabel`), `PP/VersionReachCard.tsx:75,85` | **Biz** (fiyatı değişenleri seçme ve versiyondan yeniden basım uyarısı) | Eşit |
| M13 | `/products/recurring-barcodes` | Tartı barkodu `A/pos/tickets.service.ts` | Eşit (uç düzeyinde) | Eşit (uç düzeyinde) |
| M14 | `product-packages` | Set menü ve slotlar | Eşit (uç düzeyinde) | Eşit (uç düzeyinde) |
| M15 | Fiyat Versiyonları (taslak, yayın, zamanla, etki) | Önceki kanıt + kasaya "ulaştı": kasa paketi çekince sürüm/zaman yazılır `A/pos/catalog.service.ts:843-844` (`catalogVersion`, `catalogFetchedAt`); `GET pos/price-versions/:id/reach` (`menu-insights.controller.ts:41`, `menu-insights.service.ts:127`); ekran `PP/PosPriceVersionDetail.tsx:69,139` | **Biz** (şube/kasa bazında yayının ulaşıp ulaşmadığı) | Eşit |
| M16 | Ürün Opsiyonları | Önceki kanıt + seçenek satışları: `GET pos/options/sales` (`menu-insights.controller.ts:46`, `menu-insights.service.ts:175`); ekran `PP/OptionDetailPages.tsx:240,282` (`OptionSalesCard`) | **Biz** (seçenek başına adet, ek ciro, grup içi pay) | Eşit |
| M17 | Ürüne göre gizleme | `A/pos/options.service.ts` | Eşit | Eşit |
| M18 | — | değişmedi (`A/pos/options-extra.controller.ts`, dokunulmamış) | Biz | Biz |
| M19 | Menü slotları | `A/pos/selection.ts` | Eşit | Eşit |
| M20 | Ürün Satış Durumu ("bugünlük tükendi", harita:223) | Kendiliğinden açılış: `A/pos/stock-out-reopen.ts:15` (`reopenInstant`, şube saat dilimi), `:28` (`expireStockOuts`, okumada kalkar), zamanlayıcı `stock-out-reopen.scheduler.ts:21`; kural `A/pos/stock-out-admin.service.ts:136` (yeniden işaretlemede korunur); ekran `PP/PosStockOutsPage.tsx:43,65` | **Biz** (bugün/yarın + saat seçilebilir; M21 kapatma sebebiyle birlikte) | Eşit |
| M21 | — | değişmedi (`A/pos/stock-out-reasons.ts`) | Biz | Biz |
| M22 | Kanal fiyatı | `A/pos/delivery/channels.ts` | Eşit | Eşit |
| M23 | Şube geçersiz kılma (`branch_product_overrides`) | Önceki kanıt + ürün × şube fiyat tablosu: `menu-insights.service.ts:82` (`matrix`), `PP/PosCatalogPage.tsx:110,317` (`BranchPriceMatrix`), süzgeç ve sapma vurgusu `PP/BranchMatrix.tsx` | **Biz** (Kardo'nun menü uç listesinde (harita:371) karşılaştırma ya da matris yok; bizde var) | Eşit |
| M24 | Menü yayını | `A/pos/catalog.service.ts` (ETag'li paket) | Eşit | Eşit |
| M25 | Ürün lansmanı | `A/network/network.controller.ts`, `P/network/NetworkTabs.tsx` | Eşit (uç düzeyinde) | Eşit (uç düzeyinde) |
| M26 | `/products/mobile-gifts` | Önceki kanıt + satış ekranında hediye kodu: `POST pos/tickets/:id/mobile-gift` (`A/mobile-app/mobile-pos.controller.ts:50`), `W/pages/pos/posApi.ts:123`, `W/pages/pos/MobileGiftDialog.tsx`, `W/pages/pos/useTicketOps.tsx:14,677` (bekleyen teslim kapandı) | Eşit (Kardo sayfası boş açılıyor) | Eşit |
| M27 | — | değişmedi (`A/pos/catalog-reset.service.ts`) | Biz | Biz |

### 2. Personel
| # | Kardo sayfası | Bizde (kanıt: dosya:satır) | Hüküm | Üçüncü denetimdeki hüküm |
|---|---|---|---|---|
| P1 | `/shops` | değişmedi (`P/PeoplePage.tsx`, dokunulmamış) | Biz | Biz |
| P2 | Kişi formu: Personel/Kurye | `A/pos/delivery/settings.ts` | Eşit | Eşit |
| P3 | Günlük ücretsiz içecek | `A/pos/staff-points.ts` | Eşit | Eşit |
| P4 | Mesai planlama profili | `PlanningLimit` (`SCH:6467`) | Eşit | Eşit |
| P5 | PIN göster | `P/person/AccountTab.tsx` (bilinçli fark) | Eşit (bilinçli fark) | Eşit (bilinçli fark) |
| P6 | Davet yenile (`reinvite`) | Yeniden gönderme (sınırlı) + açılma takibi: önizlemede yazılır `A/auth/auth.service.ts:238` (`firstOpenedAt`, `lastOpenedAt`, `openCount`), listede `A/members/members.service.ts:308`; ekran `P/PeopleDialogs.tsx:48,105` (`seenText`) | **Biz** (davetin görülüp görülmediği, kaç kez açıldığı, gönderim sayısı) | Eşit |
| P7 | Sahibi yap | `A/personnel/ownership.service.ts` | Eşit | Eşit |
| P8 | Sabit vardiya, zamanlı görev | `P/ShiftTemplatesPage.tsx`, `A/workforce/task-recurrences.service.ts` | Eşit | Eşit |
| P9 | Personel Rolleri | değişmedi (`P/RolesPage.tsx`; turda yalnız 2FA bölümü eklendi `:45`) | Biz | Biz |
| P10 | Mesai: takvim/liste, haftalık/aylık PDF | PDF + kişiye gönderim: `POST working-hours/.../send` (`A/workforce/working-hours.controller.ts:52-56`, `SHIFT_MANAGE`), `A/workforce/shift-list-send.service.ts`; ekran `P/ShiftListSendDialog.tsx:27`, `P/ShiftPlanExtras.tsx:43` | **Biz** (her kişiye yalnız kendi satırı, PDF ekli e-posta + uygulama bildirimi) | Eşit |
| P11 | Otomatik planlama, taslak | `A/workforce/shift-drafts.controller.ts` | Eşit | Eşit |
| P12 | — | değişmedi (`P/ShiftDrafts.tsx`) | Biz | Biz |
| P13 | Personel Takip | değişmedi (`P/CorrectionHistory.tsx`) | Biz | Biz |
| P14 | Hedefler (4 tür: Ürün/Kategori/Ödeme yöntemi/Abonelik, prim adımları; harita:254) | Önceki kanıt + personel ekranında canlı hedef: `W/pages/staff/MyTargetCard.tsx` (`useLiveBonus`), `W/pages/staff/StaffHome.tsx:50,231`, `MyBonusPage.tsx:11,16`. "Abonelik" hedef türü hâlâ yok: `A/bonus/bonus.dto.ts:69` `REVENUE|QUANTITY|RECEIPTS|LOYALTY_MEMBERS` | Eşit (Kardo'nun bir hedef türü bizde ikameyle; canlı kart "Biz" yapmaya yetmez) | Eşit |
| P15 | Personel Bildirimleri | değişmedi (`CLOCKED_IN`: `A/notices/announcements.service.ts:46,188`, `notices.dto.ts:8`) | Biz | Biz |
| P16 | Mola Süreleri | değişmedi (`A/workforce/phase41.dto.ts:44` `maxBreaks`) | Biz | Biz |
| P17 | İzin Talepleri | değişmedi | Biz | Biz |
| P18 | Personel Görevleri | değişmedi (`A/workforce/task-recurrences.service.ts`, dokunulmamış) | Biz | Biz |
| P19 | Anket soruları (soru + **Ağırlık**) / Operasyon Anketleri (Tarih, Evet, Hayır, Yüzde) (harita:259-260) | Günlük anket eklendi: `A/inspections/daily-survey.controller.ts:9-18` (`inspection-surveys/my`, özet), `SCH:13503` `InspectionSurveyResponse`; personel `W/pages/staff/MySurveyPage.tsx`; panel `P/inspections/SurveySummaryDialog.tsx:39`, `FormsPage.tsx:50`. Ama günlük yüzde **ağırlıksız**: `A/inspections/daily-survey.ts:19-20,62-64` (evet/toplam); soru bankasında ağırlık var (`SCH:5405`) ama ankette kullanılmıyor | Eşit (doldurmayan sayısı ve kırılım bizde artı; Kardo'nun ağırlıklı yüzdesi bizde eksik) | Eşit |
| P20 | Ürün Puanları | değişmedi (`PP/PosStaffPointsPage.tsx`) | Biz | Biz |
| P21 | `/shift-qr` | `W/pages/kiosk/KioskPage.tsx` | Eşit | Eşit |
| P22 | Personel İndirimleri | `A/pos/staff-points.ts` | Eşit | Eşit |
| P23 | `hq-audits` | `A/inspections/*` | Eşit | Eşit |
| P24 | `hq-messages` | `A/iletisim/iletisim.controller.ts` | Eşit (uç düzeyinde) | Eşit (uç düzeyinde) |
| P25 | `hq-tasks` | `A/network/network.controller.ts` | Eşit (uç düzeyinde) | Eşit (uç düzeyinde) |
| P26 | `register-opening-logs` | `PP/printers/PosDrawerLogPage.tsx` | Eşit | Eşit |
| P27 | `trainings` (kurs, oturum, katılım, sertifika; harita:263, yalnız uç adı) | Bekleyen teslim kapandı: `SCH:13467` `TrainingSession`, `SCH:13523` `TrainingSessionAttendee`, `SCH:13549` `TrainingNeed`; uçlar `A/training/training-sessions.controller.ts:68-164` (oturum CRUD, davet, yoklama `:108`, katılım kodu `:114`, kapat `:120` → kursu tamamlanmış sayıp sertifika verir `training-sessions.service.ts:498-518`; ihtiyaç `:150-164`); takvim `.ics` `:43,87`, hatırlatma `training-reminder.scheduler.ts`; ekran `P/TrainingPage.tsx:53-59,90-91` (Oturumlar, İhtiyaçlar sekmeleri), `W/pages/staff/MyTrainingSessions.tsx` | Eşit (uç düzeyinde; Kardo içeriği yalnız uç adı) | **Kardo (kodla kapanır)** |
| P28 | `bonus_shares[calculate]` | Önceki kanıt + defter kilidi: `A/staff-payments/staff-payments.ts:41,44` (`isBonusShareEntry`), `staff-payments.service.ts:187,195,437` (409 `BONUS_SHARE_LOCKED`) | Eşit (uç düzeyinde) | Eşit (uç düzeyinde) |

### 3. Salon
| # | Kardo sayfası | Bizde (kanıt: dosya:satır) | Hüküm | Üçüncü denetimdeki hüküm |
|---|---|---|---|---|
| S1 | Izgara tasarımcısı | değişmedi (`PP/FloorDesigner.tsx`) | Biz | Biz |
| S2 | Toplu masa | `A/pos/floor-admin.service.ts` | Eşit | Eşit |
| S3 | Masa renkleri | değişmedi (`PP/ColorRulesEditor.tsx`) | Biz | Biz |

### 4. Cihazlar ve yazıcılar
| # | Kardo sayfası | Bizde (kanıt: dosya:satır) | Hüküm | Üçüncü denetimdeki hüküm |
|---|---|---|---|---|
| D1 | Tanımlı Cihazlar | `A/pos/device-pairing.ts`, `PP/PosTerminalsPage.tsx` | Eşit | Eşit |
| D2 | Yazıcılar | değişmedi (`A/pos/printing/printers.dto.ts`) | Biz | Biz |
| D3 | Numaratör | değişmedi (`A/pos/kitchen/board-look.ts:14`) | Biz | Biz |
| D4 | Fiş şablonları | değişmedi (`A/pos/printing/receipt-blocks.ts`) | Biz | Biz |
| D5 | Arka ekran slider | değişmedi (`A/pos/printing/slides.service.ts:32`) | Biz | Biz |
| D6 | `pos-devices` | `A/pos/card-terminal.ts` (sahte sürücü) | Eşit (gerçek cihaz kodla kapanmaz) | Eşit |
| D7 | `tsm-configs` | `PP/PosFiscalPage.tsx` (deneme ortamı) | Eşit (gerçek ÖKC kodla kapanmaz) | Eşit |
| D8 | `mobile-menu` | `/panel/satis-ekrani/paket/menu` | Eşit | Eşit |
| D9 | — | değişmedi (`W/pages/pos/pos6Routes.tsx`) | Biz | Biz |

### 5. Satış ekranı
| # | Kardo sayfası | Bizde (kanıt: dosya:satır) | Hüküm | Üçüncü denetimdeki hüküm |
|---|---|---|---|---|
| E1 | `ability-provider` | `W/pages/pos/OpsMenus.tsx` (onay iste tasarımı) | Eşit | Eşit |
| E2 | `contracted_companies[users]` | `W/pages/pos/payment/CorporateCode.tsx` | Eşit (Kardo tarafı bilinmiyor) | Eşit |
| E3 | Marş, KDS | `W/pages/pos/kds/KdsPage.tsx` | Eşit (Kardo tarafı bilinmiyor) | Eşit |
| E4 | Tartı | Tartı barkodu | Eşit (seri tartı kodla kapanmaz) | Eşit |
| E5 | Arayan numara | `W/pages/pos/delivery/CallerDevices.tsx` | Eşit (santral kodla kapanmaz) | Eşit |
| E6 | — | Çevrimdışı satış, el terminali, favoriler | Eşit (Kardo tarafı bilinmiyor) | Eşit |

### 6. Genel merkez / çok şube
| # | Kardo sayfası | Bizde (kanıt: dosya:satır) | Hüküm | Üçüncü denetimdeki hüküm |
|---|---|---|---|---|
| F1 | `/franchises` | `P/BusinessesPage.tsx`, `P/BranchesPage.tsx` | Eşit | Eşit |
| F2 | Günlük rapor | `A/franchise-office/franchise-daily.ts` | Eşit | Eşit |
| F3 | Matris, kritik | `A/stock/stock-branch-levels.service.ts` | Eşit | Eşit |
| F4 | `opening_hour_schedules`, `public_holidays`, `opening_hours[resolved]` (harita:370, yalnız uç adı) | Eksik kapandı: saf kural `A/settings/holiday-hours.ts:57` (`resolveDay`: özel gün > tatil kuralı > haftalık saat), `A/settings/holiday-calendar.ts`; uçlar `A/settings/settings.controller.ts:79,86,92`; QR/kiosk/paket `A/pos/qr/qr.service.ts:2`, uygulama `A/mobile-app/mobile-extras.service.ts:8-9,150`; ekran `P/settings/HolidaysSection.tsx:39`, `P/settings/WorkingHoursDialog.tsx:16`; şemada `SCH:13674` `BranchHolidayPolicy`, `SCH:13688` `BranchSpecialDay` | Eşit (Kardo'nun üç ucu da bizde karşılığını buldu; şube istisnası ve özel gün Kardo'nun `opening_hour_schedules`'ında da olabilir, içerik bilinmiyor) | Eşit |
| F5 | `hq_campaigns` | `A/pos/promo-admin.ts` | Eşit | Eşit |
| F6 | `royalty_rate` | `BranchRoyaltyRate` (`SCH:11459`) | Eşit | Eşit |
| F7 | `fee_schedules`, `fee_billing_*` | `A/franchise-office/franchise-fees.ts` | Eşit (uç düzeyinde) | Eşit (uç düzeyinde) |
| F8 | `regions[areas]` | `A/network/region-access.ts` | Eşit | Eşit |
| F9 | Profil, format, durum | `A/network/network.controller.ts` | Eşit (uç düzeyinde) | Eşit (uç düzeyinde) |
| F10 | Açılış projesi | `A/network/network.controller.ts` | Eşit (uç düzeyinde) | Eşit (uç düzeyinde) |
| F11 | Şube belgeleri | `A/network/network-documents.service.ts` | Eşit (uç düzeyinde) | Eşit (uç düzeyinde) |
| F12 | `network_devices`, `device_faults` (harita:370, yalnız uç adı) | Eksik kapandı: `SCH:13707` `PosAgentFault`; `A/pos-hub/agent-faults.ts:22,46,74` (aç, kapat, şube özeti); ajan koptuğunda kendiliğinden açılır `A/pos-hub/pos-sync.service.ts:37,461`; `GET pos-hub/faults` (`A/pos-hub/agents.controller.ts:53`); ekran `P/posAgentFaults.tsx`, `P/posAgent.tsx:57` | Eşit (Kardo'da arıza kaydı var, içeriği bilinmiyor; süre ve şube özeti "Biz" için kanıtlanamaz) | Eşit |
| F13 | `chain_companies[merge]` | Birleştirme yok (talimatla yapılmadı) | Eşit (uç düzeyinde) | Eşit (uç düzeyinde) |
| F14 | — | değişmedi | Biz | Biz |

### 7. Menüde görünmeyen rotaların sahipsizleri
| # | Kardo sayfası | Bizde (kanıt: dosya:satır) | Hüküm | Üçüncü denetimdeki hüküm |
|---|---|---|---|---|
| G1 | `/mobile` (mağaza uygulaması + yönetim) | Panel yönetimi önceki gibi; gel-al eklendi: `A/mobile-app/mobile-pos.controller.ts:14-40` (`mobile-app/pickup` menü, fiyat, sipariş, izleme), `mobile-pos.service.ts:4`; üye ekranı `W/pages/pos/MemberAppExtras.tsx:32,273`. Müşteri için mağaza (yerel) uygulaması hâlâ yok: `apps/mobile` personel uygulaması (`apps/mobile/app.json` izin metinleri giriş-çıkış için) | **Kardo (kodla kapanmaz)** (mağaza yayını); panel yönetimi ve gel-al Eşit | Kardo (kodla kapanmaz) |
| G2 | `/payments` | Önceki kanıt + ödemenin adisyona işlenmesi: `A/mobile-app/mobile-pos.service.ts:279-283` (`posTicketPayment` satırı, `ticketPaymentId`, `postedAt`), iade kontrolü `:322-323`; yalnız sahte sağlayıcı `A/mobile-app/mobile-pay.ts` | Eşit (sahte sağlayıcıyla; gerçek ödeme kuruluşu kodla kapanmaz) | Eşit |
| G3 | Wi-Fi | `A/pos/printing/receipts.service.ts` | Eşit | Eşit |
| G4 | `/scheduled-tasks` | `A/notices/notices.scheduler.ts` | Eşit | Eşit |
| G5 | `/notifications` | `A/notifications/notifications.controller.ts` | Eşit | Eşit |
| G6 | `/tutorials` | Etkileşimli turlar | Eşit (video içerik işi) | Eşit |
| G7 | Öneri, geri bildirim, form | `P/iletisim/FeedbackPage.tsx` | Eşit | Eşit |
| G8 | `/auth/*` | `W/routes.tsx` | Eşit | Eşit |
| G9 | `/onboarding/*` | `P/SetupWizard.tsx` | Eşit | Eşit |
| G10 | `/account/*` (security) | İki adımlı doğrulama: `A/account/two-factor.controller.ts:32,76,82` (kişi, rol zorunluluğu `PUT roles/:id/two-factor`), `A/account/two-factor.service.ts`, `POST auth/login/2fa` (`A/auth/auth.controller.ts:91`), 2FA'sız kişiye `TWO_FACTOR_REQUIRED` (`A/common/auth.guard.ts:119`), `SCH:13728` `UserTrustedDevice`; ekran `P/account/AccountPage.tsx:47` (`TwoFactorCard`), `P/RolesPage.tsx:45` (`RoleTwoFactorSection`), giriş `W/pages/auth/LoginPage.tsx`. Kardo'nun kimlik uçlarının tam listesinde (harita:369: sessions, passwords, registrations, verifications, invitations, profile, permissions, panel_session, oauth) iki adımlı doğrulama yok | **Biz** (rol bazında zorunlu TOTP, yedek kod, hatırlanan cihaz) | Eşit |
| G11 | `/dashboard-old`, `/test/flow-test` | Karşılaştırma dışı | — | — |

## Kardo kalan satırlar

- **G1 Müşteri mobil uygulaması (kodla kapanmaz).** Eksik: mağazada yayınlanan müşteri uygulaması; bizde üye uygulaması kurulabilir web uygulaması, `apps/mobile` ise personel uygulaması. Mağaza hesabı ve yayın kodla kapanmaz. Üçüncü denetimde kodla kapanır alt eksik olarak yazılan gel-al artık var (`mobile-app/pickup`), bu satırda kodla kapanacak iş kalmadı.

Kardo (kodla kapanır) satır yok. Üçüncü denetimdeki tek satır P27 eğitim ikinci geçişiyle kapandı.

## Eşit kalan satırlar

### 1. Menü yönetimi
- M2 Kategori ağacı: düz yapı tanımı; anlamlı fazlalık olmaz.
- M8 Servis sırası: tek alanlı tanım.
- M11 Rapor grupları: düz tanım ekranı.
- M13 Tekrarlayan barkod: Kardo tarafı bilinmiyor (yalnız rota adı).
- M14 Ürün paketleri: Kardo tarafı bilinmiyor.
- M17 Ürüne göre gizleme: düz anahtar.
- M19 Menü slotları: Kardo sütunlarının hepsi var; ek alan süs olur.
- M22 Kanal fiyatı: Kardo tarafında kanal fiyatı ayrıntısı bilinmiyor.
- M24 Menü yayını: Kardo'nun yayın biçimi bilinmiyor.
- M25 Ürün lansmanı: Kardo tarafı yalnız uç adı.
- M26 Mobil hediye: Kardo sayfası boş açılıyor (satış ekranında kod girişi artık bizde var).

### 2. Personel
- P2 Personel/Kurye: Kardo kurye tarafı bilinmiyor.
- P3 Ücretsiz içecek: düz sayı tanımı.
- P4 Planlama profili: Kardo alanlarıyla bire bir.
- P5 PIN göster: bilinçli güvenlik farkı.
- P7 Sahibi yap: tek işlem.
- P8 Sabit vardiya: Kardo tarafı yalnız uç adı.
- P11 Otomatik planlama: Kardo adımlarının hepsi var; fazlalık P12'de ayrı sayılıyor.
- P14 Hedefler: bizde eksik ayrıntı. Kardo'nun "Abonelik" hedef türü yok (`A/bonus/bonus.dto.ts:69`). Biz yapacak iş: `metric`'e abonelik/üyelik satışı ölçütü ekle (`A/bonus/bonus.service.ts` ilerleme hesabı + `P/BonusPage.tsx` seçeneği); canlı hedef kartı zaten var.
- P19 Anketler: bizde eksik ayrıntı. Günlük anket yüzdesi soru ağırlığını kullanmıyor (`A/inspections/daily-survey.ts:19-20,62-64`), Kardo'nun soru bankası ağırlıklı (harita:259). Biz yapacak iş: günlük anket özetinde `InspectionQuestion.weight` ile ağırlıklı evet yüzdesi (`daily-survey.ts` `pct` ve gün özeti, `SurveySummaryDialog.tsx` sütunu). Doldurmayan sayısı ve kişi kırılımı zaten artı.
- P21 Mesai QR: Kardo QR yenilemesi bilinmiyor.
- P22 Personel indirimleri: düz bakiye ekranı.
- P23 `hq-audits`: Kardo tarafı yalnız uç adı.
- P24 `hq-messages`: Kardo tarafı yalnız uç adı.
- P25 `hq-tasks`: Kardo tarafı yalnız uç adı.
- P26 Kasa açılış kaydı: Kardo tarafı yalnız uç adı.
- P27 Eğitimler: Kardo tarafı yalnız uç adı (kurs, oturum, katılım, sertifika); bizde hepsi + sınav, sertifika doğrulama, `.ics`, hatırlatma.
- P28 Prim paylaşımı: Kardo tarafı yalnız uç adı.

### 3. Salon
- S2 Toplu masa: tek işlem.

### 4. Cihazlar ve yazıcılar
- D1 Tanımlı cihazlar: Kardo sayfası yalnız boş durum + ekle.
- D6 Kart terminali: gerçek sürücü kodla kapanmaz.
- D7 ÖKC: gerçek cihaz kodla kapanmaz.
- D8 Mobil menü: Kardo sayfası boş açılıyor.

### 5. Satış ekranı
- E1 Yetki: Kardo ayarı biliniyor, bizim "onay iste" tasarımı bilinçli fark.
- E2 Anlaşmalı şirket: Kardo tarafı bilinmiyor.
- E3 Marş/KDS: Kardo tarafı bilinmiyor.
- E4 Tartı: seri tartı cihaz gerektirir.
- E5 Arayan numara: santral kodla kapanmaz.
- E6 Satış ekranı fazlaları: Kardo POS uygulaması haritada yok.

### 6. Genel merkez / çok şube
- F1, F2, F3, F6, F7, F9, F10, F11: Kardo tarafı yalnız uç/rota adı.
- F4 Tatil ve geçerli saat: Kardo tarafı yalnız uç adı. Üç ucun karşılığı bizde var (`holiday-hours.ts`, `settings.controller.ts:79-92`). Şube istisnası ve özel gün fazlalık gibi duruyor, ama `opening_hour_schedules` aynı işi görüyor olabilir. Kuşkuda Eşit.
- F5 Merkez kampanyası: Kardo `hq_campaigns[local]` içeriği bilinmiyor.
- F8 Bölgeler: Kardo tarafı yalnız uç adı.
- F12 Ağ cihazı/arıza: Kardo tarafı yalnız uç adı. Eksik olan arıza kaydı kapandı, süre ölçümü ve şube özeti Kardo'yla kıyaslanamıyor.
- F13 Birleştirme: talimatla yapılmadı, gerekirse platform paneli işi.

### 7. Sahipsiz rotalar
- G2 Mobil ödeme: sahte sağlayıcı; gerçek ödeme kuruluşu kodla kapanmaz.
- G3 Wi-Fi: düz tanım.
- G4, G7, G8, G9: Kardo tarafı yalnız rota adı.
- G5 Bildirimler: iki tarafta da toplu okundu/sil var.
- G6 Video eğitim: içerik işi.

## Raporla kod arasındaki tutarsızlıklar

u-menu, u-personel ve u-merkez raporlarının "yapıldı" dediği her parça kodda bulundu (sunucu kuralı + ekran). Yok sayılan iş yok. Tutarsızlıklar hükme ya da yarımlığa ilişkin:

1. **u-personel P19 "Biz" diyor, kod Kardo'nun bir ayrıntısını karşılamıyor.** Günlük anket yüzdesi ağırlıksız (`A/inspections/daily-survey.ts:19-20,62-64`). Soru bankasında `weight` var (`SCH:5405`) ama ankette kullanılmıyor. Kardo'nun soru bankası ağırlıklı (harita:259).
2. **u-personel P14 "Biz" diyor.** Kardo'nun "Abonelik" hedef türü hâlâ yok (`A/bonus/bonus.dto.ts:69`). Eklenen canlı kart görsel bir yenileme. Kural 4'e göre Kardo'nun bir yeteneği eksikken "Biz" denemez.
3. **u-merkez F4 ve F12 "Biz" diyor.** Kod sağlam, ama Kardo tarafı haritada yalnız uç adı (`opening_hour_schedules`, `public_holidays`, `opening_hours[resolved]`, `device_faults`). Bizdeki fazlalığın Kardo'da olmadığı gösterilemiyor. Eşit verildi.
4. **u-menu M20 zamanlayıcısı canlıda kapalı kalabilir.** `A/pos/stock-out-reopen.scheduler.ts:21` değeri `?? 0`; `POS_STOCK_OUT_REOPEN_INTERVAL_MINUTES` ne `deploy/docker-compose.yml`'da ne `deploy/.env.example`'da tanımlı. İşaret kasa paketi ve panel okunurken yine kalkıyor (`stock-out-reopen.ts:28`). Ama kasalara anlık menü olayı gitmiyor. Yarım risk.
5. **Eğitim hatırlatması ortama bağlı.** `A/training/training-reminder.scheduler.ts:21` değeri `?? 0`; `apps/api/.env.example:114` değeri `0`, `deploy/docker-compose.yml:91` varsayılanı ise 15. Docker dışı kurulumda hatırlatma kapalı başlar.
6. **Raporların kendi "yapılmayanlar"ı kodla uyumlu, hükmü değiştirmiyor:** M20'de kasadan açılış saati seçilemiyor; M15 yalnız paketin çekildiğini ölçüyor; G10 personel PIN girişlerini kapsamıyor; F4 mobil yolunda gece yarısını aşan vardiyada tatil kuralına bakılmıyor.

## Alan özeti

- **1. Menü yönetimi:** Biz 16, Eşit 11, Kardo 0. Biz önde: u-menu'nun dokuz işi de sunucuda zorlanan kural ve ekranla kodda, kalan Eşitler düz tanım ya da Kardo tarafı bilinmeyen satırlar.
- **2. Personel:** Biz 11, Eşit 17, Kardo 0. Biz hafif önde: Kardo'da bilinen ekranların çoğunda fazlamız var; Eşitlerin çoğu Kardo'da yalnız uç adı olan genel merkez satırları, ikisi (P14, P19) bizde eksik birer ayrıntı.
- **3. Salon:** Biz 2, Eşit 1, Kardo 0. Biz önde: tasarımcı ve bölüme özel renk kuralları.
- **4. Cihazlar ve yazıcılar:** Biz 5, Eşit 4, Kardo 0. Biz önde: yazıcı, numaratör, fiş, slider fazlaları; Eşitler gerçek cihaz ya da boş Kardo sayfası.
- **5. Satış ekranı:** Biz 0, Eşit 6, Kardo 0. Kıyas yapılamıyor: Kardo'nun satış uygulaması haritada yok.
- **6. Genel merkez / çok şube:** Biz 1, Eşit 13, Kardo 0. Eşit: Kardo'nun bütün merkez uçlarının karşılığı bizde var, ama Kardo içeriği yalnız uç adı olduğu için üstünlük kanıtlanamıyor.
- **7. Sahipsiz rotalar:** Biz 1, Eşit 8, Kardo (kodla kapanmaz) 1. Eşit: tek açık müşteri uygulamasının mağaza yayını (kod dışı); iki adımlı doğrulama Biz.

## Sayım

97 hükümlü satır (G11 sayılmadı): **Biz 36, Eşit 60, Kardo (kodla kapanır) 0, Kardo (kodla kapanmaz) 1 (G1).**

Üçüncü denetime göre değişen satır: **13**.
- Eşit→Biz 12: M1, M6, M7, M10, M12, M15, M16, M20, M23, P6, P10, G10.
- Kardo (kodla kapanır)→Eşit 1: P27.

Üstünlük turunun "Biz" dediği ama Eşit'te kalanlar: P14, P19, F4, F12. Gerekçeleri yukarıda.
