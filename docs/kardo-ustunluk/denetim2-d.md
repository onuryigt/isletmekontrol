# İkinci denetim d: ilk denetimde kimseye verilmemiş bölümler

Denetlenen kod: `origin/kardo/ustunluk` ucu `24ceb4bc` (`~/Projects/isletmekontrol-wt/ustun`, yalnız okundu; derleme ve test koşulmadı). Kardo tarafı için tek kaynak `00-rea-harita.md`; Kardo'ya girilmedi. Dosya yolları `apps/` altına göredir. Kısaltmalar: `SCH` = `api/prisma/schema.prisma`, `P` = `web/src/pages/panel`, `PP` = `web/src/pages/panel/pos`, `A` = `api/src`.

## Kapsamım

Üç ilk denetimin kapsam satırları:

- a: POS Ayarları (**menü yönetimi sayfaları hariç**), QR Menü, Entegrasyonlar, Kardo AI, Ayarlar, Cari Hesap, Şikâyetler, POS Onay Talepleri.
- b: Muhasebe Kayıtları, Stok (+ üretim, mal kabul, ürün talebi, sevkiyat, banka, çek, maliyet kapanışı).
- c: Loyalty, Raporlar, Anasayfa, Tekil üst öğeler, Alt tekiller, Destek ve yardım, ⌘K, Genel yapı.

Haritada olup bu üç satırda geçmeyenler, yani benim kapsamım:

1. **Menü yönetimi** (POS Ayarları'ndan a'nın dışarıda bıraktığı beş sayfa): Menü Yönetimi, Fiyat Versiyonları, Ürün Opsiyonları, Menü Slotları, Ürün Satış Durumu; menü dışı ürün rotaları (`/products/categories/pos`, ürün ve opsiyon ayrıntısı, `barcode-labels`, `recurring-barcodes`, `report-groups`, `mobile-gifts`, `all-products`, `bulk`, `bulk-update-prices`, `import`, `product-packages`); uçlardan kanal fiyatı, şube geçersiz kılma, menü yayını, ürün lansmanı.
2. **Personel Yönetimi** (12 sayfa) + Tekil `/shift-qr` + menü dışı personel rotaları (`hq-audits`, `hq-messages`, `hq-tasks`, `register-opening-logs`, `trainings`, `shift-settings`, `schedule`, `bonus-shares`).
3. **Salon ve masa düzeni**: Bölümler/Masalar, Masa Renkleri (a'nın kapsamına yazılı ama a raporunda satırı yok; görev gereği yeniden bakıldı).
4. **Cihazlar ve yazıcılar**: Tanımlı Cihazlar, Yazıcılar, Numaratör, Fiş Şablonları, Arka Ekran Slider, `pos-devices`, `tsm-configs`, `mobile-menu` (a ile örtüşür; a yalnız numaratör ve fiş türlerine değinmiş).
5. **Satış ekranının kendisi** (harita Kardo POS uygulamasını değil, ayarlarını anlatıyor; Kardo tarafı yalnız ayar adlarından biliniyor).
6. **Genel merkez / çok şube**: `/franchises` (+`$id`, `branch-overrides`, `daily-report`), `franchise-matrix`, `franchise-critical`, `branches` ve "İşletme/ağ" uçları (bölgeler, şube profili ve formatı, açılış projeleri, şube belgeleri, ağ cihazları, ücret çizelgeleri, genel merkez kampanyaları). Ciro sayfası c'de.
7. **Menüde görünmeyen rotaların sahipsizleri**: Mobil uygulama (`/mobile` ve alt parçaları, `/payments`), "Diğer" (`/scheduled-tasks`, `/dashboard-old`, `/test/flow-test`), "Destek/iletişim"in c'de olmayanları (`/notifications`, `/tutorials`, `/suggestions`, `/feedback`, `forms/$formId`), "Hesap/kimlik/kurulum" (`/auth/*`, `/account/*`, `/onboarding/*`, `/business/*`, `/isletme/*`). `/oauth/consent`, `/wifi-passwords`, anlaşmalı şirketler a'da; `/fast-control` b'de.

## Satır satır

Hüküm kuralı: "Biz" yalnız Kardo'da (haritada) olmayan somut bir fazlalık gösterilebildiğinde; yalnız "var" ise "Eşit". Kardo içeriği haritada yalnız uç adıyla geçen satırlarda hüküm "uç düzeyinde" işaretlidir.

### 1. Menü yönetimi

| # | Kardo (harita) | Bizde (kanıt) | Hüküm |
|---|---|---|---|
| M1 | Menü Yönetimi: Liste / POS sekmesi, arama, arşiv, kategori ekle, sürükle sırala | `PP/PosCatalogPage.tsx` + `PP/PosPreviewTab.tsx` (POS görünümü), başlıkta sayaç | Eşit |
| M2 | Kategori ağacı (`rebuild` ucu) | En çok 5 seviye, döngü denetimi: `A/pos/menu-tree.ts:10`; satış ekranında kırıntı yolu `web/src/pages/pos/CatalogPane.tsx:212` | Eşit |
| M3 | Toplu işlemler (`bulk`) | Toplu taşı/arşivle/arşivden çıkar, 8 sn geri al, çakışma nedenleri: `A/pos/catalog-bulk.controller.ts:24-36` | Biz (geri al ve çakışma açıklaması) |
| M4 | Toplu Fiyat Düzenle, toplu "KDV Oranını Güncelle" (`update_prices`, `update_vat_rates`) | `PP/BulkPriceTab.tsx:186` ("Toplu fiyat ve KDV"), fiyat versiyonuna yönlenir | Eşit |
| M5 | Excel'den ürün içe aktarma, alan eşleme (`select_excel_fields`) | `A/pos/catalog-import.controller.ts:18`, ön izleme ve satır bazlı hata; sabit şablon (alan eşleme seçicisi yok) | Eşit |
| M6 | Dışa aktarma (`export`, `export_prices`) | `A/pos/catalog-export.service.ts` (kategori ağacı, barkod, şube ve kanal fiyatı, seçim grupları) | Eşit |
| M7 | Ürün ayrıntısı: fiyat geçmişi, kopyala, görsel + kiosk görseli, barkodlar, opsiyon ilişkileri, reçete | `A/pos/catalog-tools.controller.ts:60` (fiyat geçmişi), `A/pos/catalog-d1b.controller.ts:17` (kopyala), `SCH:7516` (`kioskImageKey`), `PP/PosItemDetailPage.tsx` | Eşit |
| M8 | Ürünü kategori düzeyinde servis sırası (`apply_course`) | `SCH:7438`, `SCH:7504` (`courseNo` kategori ve üründe, ata zincirinden miras) | Eşit |
| M9 | — (haritada açıklama/alerjen/favori/günlük limit yok) | `SCH:7506` favori, `SCH:7512` alerjen, kalori; günlük limit şube başına 7 gün `A/pos/catalog-bulk.controller.ts:42-47` | Biz |
| M10 | Kategori QR/kiosk görünürlüğü (QR uçları) | `SCH:7434` `showOnQr/showOnKiosk`, alt ağaç da düşer (`A/pos/qr/visibility.ts`) | Eşit |
| M11 | Rapor grupları `/products/report-groups` | Ürün kartında kart `PP/PosItemDetailPage.tsx:737`, sayfa `/panel/satis-raporlari/gruplar` | Eşit |
| M12 | Barkod etiketleri `/products/barcode-labels` (`bulk_search`, `print`) | `A/pos/printing/labels.controller.ts:45`, `PP/receipts/PosLabelsPage.tsx`; tek seferde 1000 etiket | Eşit |
| M13 | Tekrarlayan barkod `/products/recurring-barcodes` (içerik haritada yok) | Tartı barkodu (27/28/29 önekli EAN-13): `A/pos/tickets.service.ts:1172` | Eşit (uç düzeyinde) |
| M14 | Ürün paketleri `product-packages` (içerik haritada yok) | Set menü ve slotlar (`SCH:8436`) | Eşit (uç düzeyinde; aynı şey olduğu doğrulanamadı) |
| M15 | Fiyat Versiyonları: taslak, yayın, zamanla, `unschedule`, `impact` | `A/pos/price-versions.controller.ts:70` (`publish`), `A/pos/price-version-impact.ts`, `PP/PosPriceVersionsPage.tsx`; kanal fiyatı da versiyonda | Eşit |
| M16 | Ürün Opsiyonları: tekli/çoklu, min/maks, Zorunlu/Opsiyonel, "Reçeteleri yönet", klonla | `A/pos/options.service.ts:318` (kopya), `A/pos/option-recipes.service.ts`, `PP/PosOptionsPage.tsx` | Eşit |
| M17 | Opsiyonda ürüne göre gizleme (`override_activity`) | `A/pos/options.service.ts:385` | Eşit |
| M18 | — | Grubu geçici kapatma `A/pos/options-extra.controller.ts:47-54`; kategoriden kalıcı doldurma `SCH:8365`; soru metni çevirisi | Biz |
| M19 | Menü Slotları: bileşenler, min/maks, tekrar seçim, durum | `SCH:8436`, `A/pos/selection.ts:47` (`allowRepeat`), duraklatılmış slot `selection.ts:228` | Eşit |
| M20 | Ürün Satış Durumu: Ürünler/Opsiyonlar, "yalnız kapalılar", kategori yolu, satışa kapat | `PP/PosStockOutsPage.tsx`, `A/pos/stock-out-panel.controller.ts:13` | Eşit |
| M21 | — | Kapatma sebebi (`SCH:8654`, `A/pos/stock-out-reasons.ts`) ve şube + sebep özeti `stock-out-panel.controller.ts:25` | Biz |
| M22 | Kanal fiyatı (paket/platform) | `/panel/satis-ekrani/paket/fiyatlar`, `SCH:9556` `PosChannelPrice`, `A/pos/delivery/channels.ts:6` | Eşit |
| M23 | Şube geçersiz kılma (`branch_product_overrides`, `/franchises/branch-overrides`) | Şube fiyatı ve satışta/değil: `SCH:7538` `PosMenuItemPrice`, `A/pos/catalog.service.ts:255` | Eşit |
| M24 | Kasalara menü yayını (`menu_publications`, `rebuild`, `reset_cache`) | ETag'li tek paket, kasalar kendiliğinden yeniler: `A/pos/catalog.service.ts:859` | Eşit |
| M25 | Ürün lansmanı ve hazırlık (`product_launches`, `product_readiness`) | Yok (aramada yalnız platform sürüm yayını çıktı) | Kardo (uç düzeyinde) |
| M26 | Mobil hediye ürünleri `/products/mobile-gifts` | Yok; mobil uygulamaya bağlı (bkz. G1) | Kardo |
| M27 | — | "Kataloğu temizle" (önizleme, yazarak onay, satışlı ürün arşivlenir): `A/pos/catalog-reset.service.ts` | Biz |

### 2. Personel

| # | Kardo (harita) | Bizde (kanıt) | Hüküm |
|---|---|---|---|
| P1 | `/shops`: arama, rol çoklu süzgeci, Email/Pozisyon/Rol sütunları | `P/PeoplePage.tsx`: çoklu rol (`?rol=a,b`), sıralama, şube/durum süzgeci, CSV | Biz (sıralama, CSV, ayrılanlar arşivi) |
| P2 | Kişi formu: pozisyon Personel/Kurye | Kurye şube teslimat ayarında personelden seçilir: `A/pos/delivery/settings.ts:80` | Eşit |
| P3 | Günlük ücretsiz içecek | `A/pos/staff-points.ts:134` (`freeItemsToday`, `freeItemLimit`) | Eşit |
| P4 | Mesai planlama profili (çalışma şekli, haftalık hedef/en fazla, günlük en fazla, dinlenme, üst üste gün, günler, istasyonlar, not) | `SCH:6388` `PlanningLimit`: alanların hepsi bire bir; kişi > rol > işletme önceliği | Eşit |
| P5 | Satış ekranı PIN'i, "PIN göster" | PIN atanır, gösterilmez (bilinçli): `P/person/AccountTab.tsx:71` | Eşit (bilinçli fark) |
| P6 | Davet yenile (`reinvite`) | Davet 7 gün geçerli (`A/members/members.service.ts:23`); yenileme ucu yok, yalnız sil + yeniden davet (`members.controller.ts:50,62`) | **Kardo** |
| P7 | Sahibi yap (`make_owner`) | `A/personnel/ownership.service.ts:2` | Eşit |
| P8 | Sabit vardiyalar, zamanlanmış görevler | Vardiya şablonları (`P/ShiftTemplatesPage.tsx`), görev yinelemeleri (`A/workforce/task-recurrences.service.ts`) | Eşit |
| P9 | Personel Rolleri: hazır roller, yalnız ad, yetkiler sunucudan | Kapsamlı izin seçimi, grup "tümünü seç", rol karşılaştırma: `P/RolesPage.tsx`; hazır şablonlar `web/src/pages/pos/rolePresets.ts:5-13` | Biz (Kardo rol penceresi yalnız ad) |
| P10 | Mesai: Takvim/Liste, Ay/Hafta/Gün, "İndir" (haftalık/aylık PDF), toplu ekleme, rapor | `P/ShiftCalendarViews.tsx`, `P/ShiftListPrintPage.tsx` (yazdırma sayfası, sunucu PDF'i değil), `P/TimesheetPage.tsx:59` (csv/xlsx/pdf) | Eşit |
| P11 | Otomatik planlama: istasyon, şablon, kural, kadro şablonu geçmişten, taslak üret → hücre → uygula/geri al/onayla | `SCH:4610` Station, `SCH:4648` StaffingRule, `A/workforce/workforce.controller.ts:315` (`from-history`), `A/workforce/shift-drafts.controller.ts:9`, `SCH:10437` | Eşit |
| P12 | — | Taslak hücresinde sorun rozeti (izinli, çakışma, müsait değil), ay görünümünde kadro eksiği (`t-personel2.md`; `P/ShiftDrafts.tsx`) | Biz |
| P13 | Personel Takip: süzgeç, Kayıt Ekle, dışa aktarma | `P/AttendancePanelPage.tsx`, düzeltme geçmişi `P/CorrectionHistory.tsx:16`; dışa aktarma puantajda | Biz (düzeltme geçmişi) |
| P14 | Hedefler: 4 tür, prim adımları, Aktif/Süresi Doldu/Arşiv, `create_bonuses` | `A/bonus/bonus.service.ts` (kademeler), `P/BonusPage.tsx:82` (aktif/geçmiş/silinen); "Abonelik" yerine sadakat üyesi ölçütü | Eşit |
| P15 | Personel Bildirimleri: Genel/Kişisel/Vardiyası olan, görsel | `SCH:5178` (ALL, MEMBERS, ON_SHIFT, CLOCKED_IN), görsel `A/notices/notices.controller.ts:153` | Biz ("şu an mesaide" kitlesi) |
| P16 | Mola Süreleri | `A/workforce/phase41.controller.ts` (`BreakRule`) | Eşit |
| P17 | İzin Talepleri: süzgeç, onay/ret | Saatlik izin (`LeaveRequest.startMinute/endMinute`), bakiye (`P/leaveBalance.test.tsx` ile sınanan bakiye) | Biz (saatlik izin, bakiye) |
| P18 | Personel Görevleri: 5 sıklık, bireysel/ekip/rol, saat, yanıt ve fotoğraf zorunlu, acil, görev raporu | `A/workforce/task-recurrences.service.ts:118` (acil), `P/TaskSingleReportPage.tsx`, `P/TaskReview.tsx`, madde havuzu | Biz (madde bazında fotoğraf, değerlendirme kuyruğu) |
| P19 | Anket Soruları (ağırlıklı soru bankası), Operasyon Anketleri (evet/hayır yüzdesi) | `A/inspections/inspections.dto.ts:59` (ağırlık), `P/inspections/QuestionBankPage.tsx` | Eşit (bizimki denetim; günlük personel anketi biçimi farklı) |
| P20 | Personel Ürün Puanları | `PP/PosStaffPointsPage.tsx`, kategoriye önizlemeli uygula, değişiklik geçmişi | Biz |
| P21 | Mesai / Mola QR (`mode=shift|break`) | `web/src/pages/kiosk/KioskPage.tsx:17`, geri sayım ve elle yenileme | Eşit |
| P22 | Personel İndirimleri (Kalan Puan, Günlük Puan) | `A/pos/staff-points.ts:35` (`dailyPoints`), `PP/PosStaffWalletsPage.tsx` | Eşit |
| P23 | `hq-audits`, `audit_templates/visits/findings` | `A/inspections/*`, denetim planı, formlar, rapor | Eşit |
| P24 | `hq-messages` (genel merkez ↔ şube yazışma, talebe çevirme, `hq_inbox`, `branch_tickets`) | Yok (arama: `hq_conversation`, `HqMessage`, `branch_ticket` sonuçsuz); duyuru tek yönlü | **Kardo** |
| P25 | `hq-tasks` (merkezden şubelere görev) | Görev yinelemeleri şubeye bağlı ve şube kapsamlı yetkiyle (`task-recurrences.service.ts:98,139`); çok şubeye tek seferde dağıtma görülmedi | Eşit (uç düzeyinde) |
| P26 | `register-opening-logs` (kasa açılış kayıtları) | Çekmece kaydı `PP/printers/PosDrawerLogPage.tsx`, kasa ve gün sonu | Eşit |
| P27 | `trainings` (kurs, oturum, katılım, sertifika, ihtiyaç) | Yok (`Training`, `Course`, `Certificate` sonuçsuz); yalnız belge onayları (`P/AckDocumentsPage.tsx`) | **Kardo** |
| P28 | `bonus_shares[calculate]` (prim paylaşımı) | Prim planları var; dağıtım/paylaşım hesabı yok | **Kardo** (uç düzeyinde) |

### 3. Salon

| # | Kardo (harita) | Bizde (kanıt) | Hüküm |
|---|---|---|---|
| S1 | Bölümler/Masalar: satır×sütun, ızgara tasarımcısı, bölüm ayrıntısında masalar | `PP/FloorDesigner.tsx:6` (sürükle, klavye, geri al/yinele, döndür, sürüm çakışması koruması), aksesuarlar `A/pos/floor-admin.service.ts:20` (`FIXTURE_KINDS`) | Biz (geri al, döndür, çakışma koruması) |
| S2 | Toplu masa oluşturma | `A/pos/floor-admin.service.ts:406` | Eşit |
| S3 | Masa Renkleri (renk + dakika) | `PP/ColorRulesEditor.tsx`, bölüme özel kural ve önizleme | Biz (bölüme özel) |

### 4. Cihazlar ve yazıcılar

| # | Kardo (harita) | Bizde (kanıt) | Hüküm |
|---|---|---|---|
| D1 | Tanımlı Cihazlar (boş durum + ekle) | Eşleme kodu `A/pos/device-pairing.ts:6`, `PP/PosTerminalsPage.tsx`, son görülme | Eşit |
| D2 | Yazıcılar: Termal/Etiket/Nokta vuruşlu, Ethernet/USB, 48/42, varsayılan | `A/pos/printing/printers.dto.ts:11` (3 tür), `SCH:8999` (NETWORK/USB/CLOUD), `printers.service.ts:97` (32/42/48); yedek yazıcı, baskı kuyruğu (`/satis-ekrani/yazdirma-kuyrugu`) | Biz (yedek yazıcı, kuyruk, deneme çıktısı) |
| D3 | Numaratör: tema, logo, renkler + logodan öneri, süre, ses türü (7), masalı, rozet, paket şeridi, jeton yenile, son bağlantı | `A/pos/kitchen/boards.service.ts:114-117` (anahtar yenileme, son görülme), renk önerisi `web/src/lib/boardLook.ts:100`; 4 ses (Kardo 7), pano başına logo yok (işletme logosu) | Eşit (canlı önizleme ve kiosk rozeti bizde; ses çeşidi ve pano logosu Kardo'da) |
| D4 | Fiş Şablonları: 3 tür, blok aç/kapa, önizleme, varsayılana dön | `A/pos/printing/receipt-blocks.ts:18` (6 tür: adisyon, mutfak, iptal, taşıma, rapor, etiket), `A/pos/printing/templates.controller.ts:11` | Biz (6 tür, şubeye özel şablon) |
| D5 | Arka Ekran Slider (+ ayrı kiosk slider ucu) | `A/pos/printing/slides.controller.ts:70` (tarihli yayın, ürün kartı slaytı); kiosk slider yok | Eşit |
| D6 | `pos-devices`, `pos_credentials` (kart terminali) | Sürücü arayüzü ve yalnız sahte sürücü: `A/pos/card-terminal.ts:7,48` | Eşit (kodda); gerçek cihaz kodla kapanmaz |
| D7 | `tsm-configs` (ÖKC) | `PP/PosFiscalPage.tsx:48,83` ("Deneme ortamı") | Eşit (kodda); gerçek ÖKC kodla kapanmaz |
| D8 | `mobile-menu` | `/panel/satis-ekrani/paket/menu` ("QR ve mobil menü") | Eşit |
| D9 | — | Garson zilleri, müşteri ekranı, mutfak istasyonları, mutfak raporu, çekmece kaydı: `web/src/pages/pos/pos6Routes.tsx:28-59` | Biz |

### 5. Satış ekranı

Kardo POS uygulaması haritada yok; satırlar Kardo'nun ayar adlarından bilinen davranışlarla kıyaslandı.

| # | Kardo (harita, ayarlardan) | Bizde (kanıt) | Hüküm |
|---|---|---|---|
| E1 | Yetki menü/düğme gizler (`ability-provider`) | "Adisyonu iptal et" izinsize de görünür, onaya düşer: `web/src/pages/pos/OpsMenus.tsx:244` (`needsApproval: lacks(...)`); yeniden yazdır geçmiş ekranında izne bağlı `HistoryScreen.tsx:597` | Eşit (iş s-satis 1'de) |
| E2 | Anlaşmalı şirket kullanıcıları (`contracted_companies[users]`) | Satış ekranında kod girişi yok (`web/src/pages/pos` içinde `contracted|anlaşmalı` sonuçsuz) | Kardo (iş s-satis 2'de) |
| E3 | Marş (kurs) sistemi, KDS yönlendirme | `web/src/pages/pos/kds/KdsPage.tsx:137`, varsayılan servis sırası | Eşit |
| E4 | Tartı entegrasyonu | Tartı barkodu `A/pos/tickets.service.ts:1172`; seri tartı sürücüsü aramada yok | Eşit (barkodla); gerçek tartı kodla kapanmaz |
| E5 | Telefondan sipariş (arayan numara) | Android arayan numara cihazı `web/src/pages/pos/delivery/CallerDevices.tsx:42`, simülasyon `DeliveryScreen.tsx:225` | Eşit (kodda); santral kodla kapanmaz |
| E6 | — | Çevrimdışı satış ve kuyruk (`web/src/pages/pos/offline/`), el terminali (`Handheld.tsx`), favoriler sekmesi `SaleScreen.tsx:156`, dil seçici `LanguagePicker.tsx` | Eşit (Kardo tarafı bilinmediği için "Biz" denmedi) |

### 6. Genel merkez / çok şube

| # | Kardo (harita) | Bizde (kanıt) | Hüküm |
|---|---|---|---|
| F1 | `/franchises`, `/franchises/$id` | `P/BusinessesPage.tsx`, `P/BranchesPage.tsx` (arama, sıralama, çalışma saatleri `:250`, sessiz saatler, arşiv) | Eşit |
| F2 | `/franchises/daily-report` (asenkron) | Satış raporunda "Günlük rapor XLSX" `P/sales-reports/SalesReportPage.tsx:792`, arka plan rapor dosyaları | Eşit |
| F3 | `franchise-matrix`, `franchise-critical` | `A/stock/stock-branch-levels.service.ts:201` (matris), kritik sorgu | Eşit |
| F4 | `opening_hour_schedules`, `special_days`, `public_holidays` | Şube çalışma saatleri, `SCH:2663` `BusinessHoliday` | Eşit |
| F5 | `hq_campaigns[branches, local]` | Promosyonda şube listesi `A/pos/promo-admin.ts:80`, `A/pos/promotions.ts:383` | Eşit |
| F6 | `royalty_rate` | `SCH:11241` `BranchRoyaltyRate` | Eşit |
| F7 | `fee_schedules`, `fee_billing_*` (şubeye ücret çizelgesi ve faturalama) | Yok | **Kardo** (uç düzeyinde) |
| F8 | `regions[areas]` (bölge, alan) | Yok (`SCH`'da bölge modeli yok) | **Kardo** |
| F9 | `branch_profiles`, `branch_formats`, `branch_status_changes` | Yok | **Kardo** (uç düzeyinde) |
| F10 | `store_opening_projects` (şube açılış projesi) | Yok | **Kardo** (uç düzeyinde) |
| F11 | `branch_documents` | Yok (belge takibi yalnız personel için `P/PersonnelDocumentsPage.tsx`) | **Kardo** (uç düzeyinde) |
| F12 | `network_devices`, `device_faults` | Kasa bağlantı merkezi ve arıza kılavuzu `A/pos-hub/error-guide.ts:2`, `A/pos-hub/agents.service.ts:5` | Eşit |
| F13 | `chain_companies[merge]`, `network_scope` | İşletmeler ve iş modeli geçişi `P/BusinessModelSwitch.tsx`; birleştirme yok | Eşit (uç düzeyinde) |
| F14 | — | Franchise modül talepleri `/panel/market/talepler`, şube modül politikası `P/BranchModulePolicy.tsx` | Biz |

### 7. Menüde görünmeyen rotaların sahipsizleri

| # | Kardo (harita) | Bizde (kanıt) | Hüküm |
|---|---|---|---|
| G1 | `/mobile`: hikâyeler, slider, açılır pencere, duyuru, bildirim şablonu, puan, kullanıcılar, rozetler, öneriler, puanlama, şubeler (müşteri mobil uygulaması) | Müşteri mobil uygulaması yok; en yakını sadakat web/cüzdan ve QR menü | **Kardo** (bu hesapta modül kapalı açılıyor) |
| G2 | `/payments` (+`$id`; mobil ödeme iade/iptal) | Yok (mobil uygulamaya bağlı) | **Kardo** |
| G3 | `wifi-passwords` | Şube bilgisinde Wi-Fi, fişte basılır: `A/pos/printing/receipts.service.ts:180,237` | Eşit |
| G4 | `/scheduled-tasks` | Zamanlanmış bildirim ve hatırlatmalar `A/notices/notices.scheduler.ts:8`, görev yinelemeleri | Eşit |
| G5 | `/notifications` | `/panel/bildirimler` | Eşit |
| G6 | `/tutorials` (video) | Etkileşimli turlar var; video yok | Eşit (video içerik işi, kodla kapanmaz) |
| G7 | `/suggestions`, `/feedback`, `forms/$formId` | QR geri bildirim formları (`/panel/satis-ekrani/paket/formlar`); panelden ürün önerisi formu yok | Eşit (uç düzeyinde) |
| G8 | `/auth/*`: giriş, kayıt, şifre, davet kabul, `callback`, `handoff`, `inspection` | `web/src/routes.tsx` (`/giris`, `/kayit`, `/sifremi-unuttum`, `/sifre-yenile`, `/davet`, `/eposta-dogrula`, `/goruntule`) | Eşit |
| G9 | `/onboarding/*` (kurulum, doğrulama, telefon doğrulama) | `P/SetupWizard.tsx:224`, telefon doğrulama `A/auth/auth.controller.ts:25,44` | Eşit |
| G10 | `/account/*` (güvenlik, pasif hesap, e-posta doğrula) | `/panel/hesabim`, oturumlar `A/account/sessions.service.ts`, `/panel/gizlilik`; iki adımlı doğrulama yok (Kardo'da da haritada yok) | Eşit |
| G11 | `/dashboard-old`, `/test/flow-test` | Kardo'nun iç/eski sayfaları; karşılaştırma dışı | — |

## Sayılar

97 satır hükümlü (G11 sayılmadı): **Biz 19 · Eşit 64 · Kardo 14** (E2 dahil; E1 ve E2 s-satis'te işte).

## Sonuç 1: hâlâ "Kardo" olan satırlar (öncelik sırasıyla)

| Sıra | Satır | Önerilen iş | Büyüklük |
|---|---|---|---|
| 1 | P6 Davet yenile | `POST /invitations/:id/resend`: süreyi uzat, aynı belirteci yeniden gönder (ya da yenisini üret, eskisini geçersiz kıl); kişiler listesinde bekleyen davette düğme | küçük |
| 2 | E2 Anlaşmalı şirket kodu satış ekranında | s-satis (2) işte | küçük |
| 3 | P24 Genel merkez ↔ şube yazışma | Şube–merkez konuşma dizisi (iki yönlü, okundu, ek), destek talebine çevirme; duyuru ve bildirim altyapısı üzerinde | orta |
| 4 | F8 Bölgeler | `Region` + şube–bölge bağı; rapor ve yetki süzgeçlerinde bölge | orta |
| 5 | P27 Eğitim | Kurs, oturum, katılım, sertifika (geçerlilik tarihi, belge takibindeki süre uyarısıyla), eğitim ihtiyacı | orta-büyük |
| 6 | P28 Prim paylaşımı | Prim planı sonucunu ekibe pay oranıyla dağıtma (`calculate`), ödeme kaydına aktarma | küçük-orta |
| 7 | F7 Ücret çizelgesi ve faturalama | Royalty oranının yanında şubeye dönemsel ücret kalemleri ve cari hareketi | orta |
| 8 | F9–F11 Şube profili/formatı/durum geçmişi, açılış projeleri, şube belgeleri | Şube kartına format ve durum geçmişi; şube belgeleri (personel belge takibinin şube karşılığı); açılış projesi kontrol listesi (görev sistemiyle) | her biri küçük-orta |
| 9 | M25 Ürün lansmanı/hazırlık | Yeni ürünün şubelerde hazırlık kontrolü (reçete, fiyat, görsel, eğitim) ve planlı açılış | küçük-orta |
| 10 | G1, G2, M26 Müşteri mobil uygulaması (hikâye, slider, popup, push şablonu, mobil ödeme, mobil hediye) | Ürün kararı gerekir; sadakat cüzdanı ve QR menü kısmen karşılıyor | büyük (yayını kodla kapanmaz) |

Not: F7–F11, M25, P28 hükümleri yalnız Kardo uç adlarına dayanıyor; ekranları haritada yok (tek şube hesabında görünmüyor).

## Sonuç 2: "Eşit", küçük işle "Biz" olur

- D3 Numaratör: ses türü 4'ten 7'ye (yalnız ses dosyası/üreteç), pano başına logo isteğe bağlı. Canlı önizleme zaten bizde.
- D5 Slider: kiosk ekranı için ayrı slider kümesi (slayta hedef alanı).
- M5 İçe aktarma: sütun eşleme seçicisi (Kardo'daki `select_excel_fields`); ön izleme bizde var, birleşince Biz.
- P10 Mesai indirme: sunucuda haftalık/aylık PDF (bugün tarayıcı yazdırma sayfası).
- F13 İşletme birleştirme: iki işletme kaydını birleştirme yoksa küçük bir yönetim aracı.
- P25 Genel merkez görevi: tek seferde birden çok şubeye görev dağıtma ve şube bazında tamamlanma özeti.

## Sonuç 3: kodla kapanmayanlar

- D6 Kart terminali (yalnız sahte sürücü), D7 ÖKC/TSM (deneme ortamı), E4 seri tartı, E5 santral arayan numara: gerçek cihaz/hizmet gerekir.
- G6 Video eğitimler: içerik işi.
- G1 Müşteri mobil uygulamasının mağaza yayını: dış hesap gerekir.

## Sonuç 4: abartılı ya da dayanaksız ekip beyanları

- **menu.md "Bizde zaten daha iyi olanlar": "Kardo'da elle 'kasalara aktar'"**: haritada böyle bir düğme yok; yalnız `menu_publications`, `rebuild`, `reset_cache` uçları var. Kardo'nun yayını elle yaptığı kanıtlanmıyor; M24 bu yüzden Eşit.
- **menu.md "Yapılmayanlar" M40: "Bizde kiosk kanalı yok"**: yanlış; kiosk ucu var (`A/pos/qr/qr.controller.ts:13,17`) ve t-menu2 kiosk görselini oraya bağladı (`A/pos/qr/qr.service.ts:165`). İki rapor birbiriyle çelişiyor.
- **t-personel2 "Abonelik satış hedefi: Kapandı (bizim karşılığıyla)"**: kapanmadı, ikame edildi. Kardo'nun abonelik hedefi (büyük olasılıkla mobil paket aboneliği) yerine sadakat üyesi sayısı ölçülüyor. Hüküm "Biz" değil, en çok "Eşit".
- **t-personel2 "Satış ekranı izinlerinin ayrı ayrı tanımı: Kapandı"**: sunucu tarafında kapandı, satış ekranında düğme hâlâ izinsize görünüyor (`OpsMenus.tsx:244`); ekip bunu "Yapılmayanlar"da yazmış, ama tablo hükmü "Kapandı". s-satis (1) işte.
- **cihaz.md Numaratör "Ses türü seçimi: Eşit/biz"**: Kardo'da 7 ses, bizde 4; ses çeşidinde Kardo önde. Satır en çok "Eşit".
- **personel.md "/staff/restaurant-questionnaires, /staff/questionnaires: Biz"**: bizim karşılık denetim modülü. Kardo'nun operasyon anketi (personelin günlük evet/hayır anketi, yüzde sonucu) ile biçim farklı; "Biz" için karşılaştırılabilir fazlalık değil, ayrı bir ürün. Eşit saydım.
- **personel.md "Mesai: PDF indir" (dolaylı, "hepsi vardı")**: bizde sunucu PDF'i değil, yazdırma sayfası var (`P/ShiftListPrintPage.tsx`). Küçük fark.
- **salon.md tablonun tümü "Biz"**: S2 toplu masa ve kampanya/indirim satırlarının bir kısmı yalnız "var"; kuralla "Eşit". S1 ve S3'te somut fazlalık var (geri al, bölüme özel renk kuralı).

## Sonuç 5: alan alan özet

| Alan | Satır | Biz | Eşit | Kardo |
|---|---|---|---|---|
| Menü yönetimi | 27 | 5 | 20 | 2 |
| Personel | 28 | 8 | 16 | 4 |
| Salon | 3 | 2 | 1 | 0 |
| Cihaz ve yazıcı | 9 | 3 | 6 | 0 |
| Satış ekranı | 6 | 0 | 5 | 1 |
| Genel merkez | 14 | 1 | 8 | 5 |
| Menü dışı rotalar | 10 | 0 | 8 | 2 |
| **Toplam** | **97** | **19** | **64** | **14** |
