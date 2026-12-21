# Üçüncü denetim: d
Kapsam: ilk denetimde kimseye verilmemiş bölümler (denetim2-d.md ile aynı): 1. Menü yönetimi, 2. Personel, 3. Salon, 4. Cihazlar ve yazıcılar, 5. Satış ekranı, 6. Genel merkez / çok şube, 7. Menüde görünmeyen rotaların sahipsizleri.   Bakılan uç: `aa4bc641` (dal `kardo/ustunluk`)

Yöntem: Kardo tarafı yalnız `00-rea-harita.md` (ikinci denetimdeki satır tanımları); Kardo'ya girilmedi. Bizim taraf yalnız koddan okundu (grep, dosya okuma, `git log`); derleme/test koşulmadı. Kısaltmalar: `SCH` = `apps/api/prisma/schema.prisma`, `A` = `apps/api/src`, `W` = `apps/web/src`, `P` = `W/pages/panel`, `PP` = `P/pos`. İkinci denetimden sonra son tur ve kapanış turunun dokunduğu satırlar (aşağıda **yeniden doğrulandı** işaretli) koddan baştan doğrulandı. Değişmeyen satırlarda ikinci denetimin kanıtı korundu; kanıt dosyalarının yerinde durduğu örneklemle denetlendi (`catalog-bulk.controller.ts`, `catalog-reset.service.ts`, `FloorDesigner.tsx`, `card-terminal.ts`, `pos-hub/error-guide.ts`, `kiosk/KioskPage.tsx`, `stock-out-reasons.ts`, `ownership.service.ts`, `CallerDevices.tsx`, `person/AccountTab.tsx`, `notices.scheduler.ts`: hepsi var), satır numaraları tek tek yeniden sayılmadı.

## Satır satır karşılaştırma

### 1. Menü yönetimi
| # | Kardo sayfası | Kardo'da | Bizde (kanıt: dosya:satır) | Hüküm | İkinci denetimdeki hüküm |
|---|---|---|---|---|---|
| M1 | Menü Yönetimi | Liste/POS sekmesi, arama, arşiv, kategori, sürükle sırala | `PP/PosCatalogPage.tsx`, `PP/PosPreviewTab.tsx` | Eşit | Eşit |
| M2 | Menü Yönetimi | Kategori ağacı (`rebuild`) | `A/pos/menu-tree.ts:10`; `W/pages/pos/CatalogPane.tsx:212` | Eşit | Eşit |
| M3 | Menü Yönetimi | Toplu işlemler | `A/pos/catalog-bulk.controller.ts:24-36` (geri al, çakışma nedeni) | Biz | Biz |
| M4 | Menü Yönetimi (`all-products`) | Toplu Fiyat Düzenle: kategoriye göre tablo (Ürün/Barkod/Fiyat/KDV), toplu "KDV Oranını Güncelle" | **İkinci bakışta yeniden doğrulandı.** Aynı tablo ve toplu KDV (`PP/BulkPriceTab.tsx:3-4,40`), üstüne seçili ürünlere yüzde artış/azalış (`:65,154-156`), yuvarlama seçenekleri (`W/lib/posCatalog.ts:78` `ROUNDING_CHOICES`), ileri tarihli uygulama (`localToIso`, `:38`; ürün başına zamanlı fiyat `A/pos/catalog-tools.controller.ts:48,54`) | Biz (yüzdeyle toplu değişim, yuvarlama, zamanlı fiyat) | Eşit |
| M5 | Menü Yönetimi | Excel içe aktarma, alan eşleme (`select_excel_fields`) | **Yeniden doğrulandı.** Sütun eşleme eklendi: `P/pos/productImport.ts:2,7,35` (başlık eşleme, 10 alan), `P/pos/ProductImportStep.tsx`; ön izleme ve satır bazlı hata `A/pos/catalog-import.controller.ts:18`, `A/pos/catalog-import.service.ts` | Biz (eşleme + ön izleme ve satır bazlı hata) | Eşit |
| M6 | Menü Yönetimi | Dışa aktarma | `A/pos/catalog-export.service.ts` | Eşit | Eşit |
| M7 | Ürün ayrıntısı | Fiyat geçmişi, kopyala, görseller, barkod, opsiyon, reçete | `A/pos/catalog-tools.controller.ts:60`, `A/pos/catalog-d1b.controller.ts:17`, `PP/PosItemDetailPage.tsx` | Eşit | Eşit |
| M8 | Menü Yönetimi | Servis sırası (`apply_course`) | `SCH` `courseNo` (kategori ve ürün) | Eşit | Eşit |
| M9 | — | — | Favori, alerjen, kalori, günlük limit: `A/pos/catalog-bulk.controller.ts:42-47` | Biz | Biz |
| M10 | Menü Yönetimi | QR/kiosk görünürlüğü | `A/pos/qr/visibility.ts` | Eşit | Eşit |
| M11 | `/products/report-groups` | Rapor grupları | `PP/PosItemDetailPage.tsx:737` | Eşit | Eşit |
| M12 | `/products/barcode-labels` | Etiket arama ve baskı | `A/pos/printing/labels.controller.ts:45` | Eşit | Eşit |
| M13 | `/products/recurring-barcodes` | (içerik haritada yok) | Tartı barkodu `A/pos/tickets.service.ts` | Eşit (uç düzeyinde) | Eşit (uç düzeyinde) |
| M14 | `product-packages` | (içerik haritada yok) | Set menü ve slotlar | Eşit (uç düzeyinde) | Eşit (uç düzeyinde) |
| M15 | Fiyat Versiyonları | Taslak, yayın, zamanla, etki | `A/pos/price-versions.controller.ts:70`, `A/pos/price-version-impact.ts` | Eşit | Eşit |
| M16 | Ürün Opsiyonları | Tekli/çoklu, min/maks, reçete, klon | `A/pos/options.service.ts:318`, `A/pos/option-recipes.service.ts` | Eşit | Eşit |
| M17 | Ürün Opsiyonları | Ürüne göre gizleme | `A/pos/options.service.ts:385` | Eşit | Eşit |
| M18 | — | — | Grubu geçici kapatma `A/pos/options-extra.controller.ts:47-54`, kategoriden doldurma | Biz | Biz |
| M19 | Menü Slotları | Bileşen, min/maks, tekrar | `A/pos/selection.ts:47,228` | Eşit | Eşit |
| M20 | Ürün Satış Durumu | Ürün/opsiyon kapat | `PP/PosStockOutsPage.tsx`, `A/pos/stock-out-panel.controller.ts:13` | Eşit | Eşit |
| M21 | — | — | Kapatma sebebi `A/pos/stock-out-reasons.ts`, şube+sebep özeti | Biz | Biz |
| M22 | Kanal fiyatı | Paket/platform fiyatı | `A/pos/delivery/channels.ts:6`, `PosChannelPrice` | Eşit | Eşit |
| M23 | Şube geçersiz kılma | `branch_product_overrides` | `PosMenuItemPrice`, `A/pos/catalog.service.ts:255` | Eşit | Eşit |
| M24 | Menü yayını | `menu_publications`, `rebuild`, `reset_cache` | `A/pos/catalog.service.ts:859` (ETag'li paket) | Eşit | Eşit |
| M25 | Ürün lansmanı | `product_launches`, `product_readiness` | **Yeniden doğrulandı.** `SCH:12404` `ProductLaunch`, `SCH:12434` `ProductLaunchBranch`; uçlar `A/network/network.controller.ts:179-218` (liste, oluştur, `live`, `revert`, şube ekle, şube başına hazırlık kontrolleri `:218`); ekran `P/network/NetworkTabs.tsx:553,596` | Eşit (uç düzeyinde) | Kardo (uç düzeyinde) |
| M26 | `/products/mobile-gifts` | Mobil hediye ürünleri | **Yeniden doğrulandı.** `SCH:12824` `MobileGiftProduct`, `SCH:12849` `MobileGiftRedemption`; `A/mobile-app/mobile-extras.controller.ts:61-81` (katalog, panelde kullan `redeem`); `P/loyalty/MobileAppExtras.tsx:40,73`. Satış ekranında hediye kodu girişi yok (bekleyen teslim, bkz. tutarsızlıklar) | Eşit | Kardo |
| M27 | — | — | "Kataloğu temizle" `A/pos/catalog-reset.service.ts` | Biz | Biz |

### 2. Personel
| # | Kardo sayfası | Kardo'da | Bizde (kanıt: dosya:satır) | Hüküm | İkinci denetimdeki hüküm |
|---|---|---|---|---|---|
| P1 | `/shops` | Arama, rol süzgeci | `P/PeoplePage.tsx` (sıralama, CSV, arşiv) | Biz | Biz |
| P2 | Kişi formu | Personel/Kurye | `A/pos/delivery/settings.ts:80` | Eşit | Eşit |
| P3 | Kişi formu | Günlük ücretsiz içecek | `A/pos/staff-points.ts:134` | Eşit | Eşit |
| P4 | Kişi formu | Mesai planlama profili | `PlanningLimit` (kişi > rol > işletme) | Eşit | Eşit |
| P5 | Kişi formu | PIN göster | PIN atanır, gösterilmez `P/person/AccountTab.tsx:71` | Eşit (bilinçli fark) | Eşit (bilinçli fark) |
| P6 | Kişi formu | Davet yenile (`reinvite`) | **Yeniden doğrulandı.** `A/members/members.controller.ts:64` `POST invitations/:id/resend` → `A/members/members.service.ts:328`; 5 dk aralık (`:25`), en çok 10 gönderim (`:27`); düğme `P/PeopleDialogs.tsx:49,77` | Eşit | Kardo |
| P7 | Kişi formu | Sahibi yap | `A/personnel/ownership.service.ts` | Eşit | Eşit |
| P8 | Kişi | Sabit vardiya, zamanlı görev | `P/ShiftTemplatesPage.tsx`, `A/workforce/task-recurrences.service.ts` | Eşit | Eşit |
| P9 | Personel Rolleri | Hazır roller, yalnız ad | `P/RolesPage.tsx` (izin seçimi, karşılaştırma) | Biz | Biz |
| P10 | Mesai | Takvim/Liste, haftalık/aylık PDF | **Yeniden doğrulandı.** Sunucu PDF'i eklendi: `A/workforce/working-hours.controller.ts:60` (`format=pdf`), `A/workforce/shift-list-pdf.ts`, `A/workforce/phase41.dto.ts:233-243` (haftalara bölme, imza kutuları) | Eşit (imza kutusu küçük artı, "Biz" için yetmez) | Eşit |
| P11 | Mesai | Otomatik planlama, taslak | `A/workforce/shift-drafts.controller.ts:9`, `from-history` | Eşit | Eşit |
| P12 | — | — | Taslak hücresinde sorun rozeti `P/ShiftDrafts.tsx` | Biz | Biz |
| P13 | Personel Takip | Süzgeç, kayıt, dışa aktarma | `P/AttendancePanelPage.tsx`, `P/CorrectionHistory.tsx:16` | Biz | Biz |
| P14 | Hedefler | 4 tür, prim adımları | `A/bonus/bonus.service.ts`, `P/BonusPage.tsx:82` | Eşit | Eşit |
| P15 | Personel Bildirimleri | Genel/kişisel/vardiyalı | `CLOCKED_IN` kitlesi, `A/notices/notices.controller.ts:153` | Biz | Biz |
| P16 | Mola Süreleri | "Mola Süre Aralığı Ekle" (süre aralığına göre mola) | **İkinci bakışta yeniden doğrulandı.** Kural: vardiya süresi aralığı (en az/en çok dk) → mola dakikası, ayrıca **en çok mola sayısı** (`A/workforce/phase41.dto.ts` `CreateBreakRuleDto`: `minShiftMinutes`, `maxShiftMinutes`, `breakMinutes`, `maxBreaks`) ve **mola türü** ataması (`SetBreakTypeDto`, `phase41.dto.ts:35-36`); uçlar `A/workforce/phase41.controller.ts:26-43` | Biz (mola sayısı sınırı, mola türü) | Eşit |
| P17 | İzin Talepleri | Onay/ret | Saatlik izin, bakiye | Biz | Biz |
| P18 | Personel Görevleri | 5 sıklık, fotoğraf, acil | `A/workforce/task-recurrences.service.ts:118`, `P/TaskReview.tsx` | Biz | Biz |
| P19 | Anketler | Soru bankası, operasyon anketi | `A/inspections/inspections.dto.ts:59` | Eşit | Eşit |
| P20 | Ürün Puanları | Puan | `PP/PosStaffPointsPage.tsx` (önizleme, geçmiş) | Biz | Biz |
| P21 | `/shift-qr` | Mesai/mola QR | `W/pages/kiosk/KioskPage.tsx:17` | Eşit | Eşit |
| P22 | Personel İndirimleri | Kalan/günlük puan | `A/pos/staff-points.ts:35` | Eşit | Eşit |
| P23 | `hq-audits` | Denetim | `A/inspections/*` | Eşit | Eşit |
| P24 | `hq-messages` | Merkez↔şube yazışma, talebe çevirme, `hq_inbox`, `branch_tickets` | **Yeniden doğrulandı.** `SCH:12469` `HqConversation`, `SCH:12509` `HqMessage`; `A/iletisim/iletisim.controller.ts:17-87` (şubeler, liste, aç, ek dosya, okundu `:50`, yanıt `:56`, kapat/yeniden aç `:63,69`, son tarih `:75`, göreve çevir `:81`, destek talebine çevir `:87`); `P/iletisim/HqConversationPage.tsx` | Eşit (uç düzeyinde; göreve çevirme ve son tarih Kardo'da var mı bilinmiyor) | Kardo |
| P25 | `hq-tasks` | Merkezden şubelere görev | **Yeniden doğrulandı.** `SCH:12452` `NetworkTaskDispatch`; `A/network/network.controller.ts:224-235` (dağıt, hatırlat `:235`), hedef önizleme `:97`; `P/network/NetworkTabs.tsx:665-666` | Eşit (uç düzeyinde; bölge/format hedefleme ve hatırlatma bizde, Kardo içeriği bilinmiyor) | Eşit (uç düzeyinde) |
| P26 | `register-opening-logs` | Kasa açılış kaydı | `PP/printers/PosDrawerLogPage.tsx` | Eşit | Eşit |
| P27 | `trainings` | Kurs, oturum, katılım, sertifika, ihtiyaç | **Yeniden doğrulandı.** Kurs, ders, hedef kitle, sınav, ilerleme, sertifika: `SCH:13019-13139` (`TrainingCourse`…`TrainingCertificate`, `expiresAt` var); `A/training/training.controller.ts:24-203` (kendi eğitimlerim, sınav `:54`, sertifika PDF `:33,105`, doğrula `:100`, iptal `:110`, rapor `:82`); `P/TrainingPage.tsx`, `P/TrainingCoursePage.tsx`. **Yüz yüze oturum, yoklama ve eğitim ihtiyacı kaydı yok** (şemada ve serviste `session/attend/need` sonuçsuz) — bekleyen teslim | **Kardo (kodla kapanır)** | Kardo |
| P28 | `bonus_shares[calculate]` | Prim paylaşımı | **Yeniden doğrulandı.** `SCH:13159` `BonusShare`, `SCH:13200` `BonusShareLine`; `A/bonus/bonus-share.controller.ts:52` (`calculate`), `:59` satır düzelt, `:65` `finalize` → personel defterine yazar (`A/bonus/bonus-share.service.ts:383`), `:72` geri al; aktarılmış paylaşım değiştirilemez (`service:308,342,352`); `P/BonusSharePage.tsx`. Defterdeki kaydın ayrıca kilitlendiği kod bulunamadı — bekleyen teslim | Eşit (uç düzeyinde) | Kardo (uç düzeyinde) |

### 3. Salon
| # | Kardo sayfası | Kardo'da | Bizde (kanıt: dosya:satır) | Hüküm | İkinci denetimdeki hüküm |
|---|---|---|---|---|---|
| S1 | Bölümler/Masalar | Izgara tasarımcısı | `PP/FloorDesigner.tsx:6` (geri al, döndür, çakışma koruması) | Biz | Biz |
| S2 | Bölümler/Masalar | Toplu masa | `A/pos/floor-admin.service.ts:406` | Eşit | Eşit |
| S3 | Masa Renkleri | Renk + dakika | `PP/ColorRulesEditor.tsx` (bölüme özel) | Biz | Biz |

### 4. Cihazlar ve yazıcılar
| # | Kardo sayfası | Kardo'da | Bizde (kanıt: dosya:satır) | Hüküm | İkinci denetimdeki hüküm |
|---|---|---|---|---|---|
| D1 | Tanımlı Cihazlar | Ekle | `A/pos/device-pairing.ts:6`, `PP/PosTerminalsPage.tsx` | Eşit | Eşit |
| D2 | Yazıcılar | Tür, bağlantı, genişlik | `A/pos/printing/printers.dto.ts:11`; yedek yazıcı, kuyruk | Biz | Biz |
| D3 | Numaratör | Tema, logo, 7 ses, rozet, jeton | **Yeniden doğrulandı.** 10 ses `A/pos/kitchen/board-look.ts:14` (`BOARD_SOUNDS`), ses düzeyi ve tekrar `A/pos/kitchen/boards.service.ts:42,66-68`, panoya özel logo `:72-73` (`ownLogo`), DTO `A/pos/kitchen/kitchen.dto.ts:120,141`; canlı önizleme ve logodan renk önerisi `W/lib/boardLook.ts` | Biz (10 ses + ses düzeyi/tekrar, canlı önizleme; Kardo'nun ses ve logo üstünlüğü kapandı) | Eşit |
| D4 | Fiş Şablonları | 3 tür | `A/pos/printing/receipt-blocks.ts:18` (6 tür) | Biz | Biz |
| D5 | Arka Ekran Slider (+ kiosk slider) | Slider, ayrı kiosk ucu | **Yeniden doğrulandı.** `A/pos/printing/slides.service.ts:31-34` (`SLIDE_SCREENS` PAY/KIOSK/BOTH), `A/pos/printing/slides.controller.ts:44,70`; tarihli yayın ve ürün kartı slaytı | Biz (tarihli yayın, ürün kartı slaytı; kiosk eksiği kapandı) | Eşit |
| D6 | `pos-devices` | Kart terminali | `A/pos/card-terminal.ts:7,48` (yalnız sahte sürücü) | Eşit (kodda; gerçek cihaz kodla kapanmaz) | Eşit |
| D7 | `tsm-configs` | ÖKC | `PP/PosFiscalPage.tsx:48,83` (deneme ortamı) | Eşit (kodda; gerçek ÖKC kodla kapanmaz) | Eşit |
| D8 | `mobile-menu` | Mobil menü | `/panel/satis-ekrani/paket/menu` | Eşit | Eşit |
| D9 | — | — | Garson zili, müşteri ekranı, mutfak istasyonu: `W/pages/pos/pos6Routes.tsx:28-59` | Biz | Biz |

### 5. Satış ekranı
| # | Kardo sayfası | Kardo'da | Bizde (kanıt: dosya:satır) | Hüküm | İkinci denetimdeki hüküm |
|---|---|---|---|---|---|
| E1 | (ayar) `ability-provider` | Yetki düğme gizler | **Yeniden doğrulandı.** `W/pages/pos/OpsMenus.tsx:247` "Adisyonu iptal et" izinsize görünür, kilit simgesiyle onaya düşer (`:102`); bilinçli "onay iste" tasarımı | Eşit | Eşit |
| E2 | (ayar) `contracted_companies[users]` | Anlaşmalı şirket kullanıcısı | **Yeniden doğrulandı.** `W/pages/pos/payment/CorporateCode.tsx:2-7` (cari ödemede çalışan kodu, yetkili PIN onayı, kod gövdede), `W/pages/pos/payment/AccountPicker.tsx`, `W/pages/pos/payment/usePayments.tsx` | Eşit | Kardo |
| E3 | (ayar) | Marş, KDS | `W/pages/pos/kds/KdsPage.tsx:137` (bekletilen servis sıraları çipi), `:170` (kanal, servis sırası, garson) | Eşit | Eşit |
| E4 | (ayar) | Tartı | Tartı barkodu; seri tartı kodla kapanmaz | Eşit (barkodla) | Eşit |
| E5 | (ayar) | Arayan numara | `W/pages/pos/delivery/CallerDevices.tsx:42`; santral kodla kapanmaz | Eşit | Eşit |
| E6 | — | (Kardo POS bilinmiyor) | Çevrimdışı satış, el terminali, favoriler | Eşit | Eşit |

### 6. Genel merkez / çok şube
| # | Kardo sayfası | Kardo'da | Bizde (kanıt: dosya:satır) | Hüküm | İkinci denetimdeki hüküm |
|---|---|---|---|---|---|
| F1 | `/franchises`, `$id` | Şube listesi, ayrıntı | `P/BusinessesPage.tsx`, `P/BranchesPage.tsx` | Eşit | Eşit |
| F2 | `/franchises/daily-report` | Asenkron günlük rapor | Ayrıca ayrı uç: `A/franchise-office/franchise-office.controller.ts:232` (`franchise-daily`), `A/franchise-office/franchise-daily.ts`, `P/franchise/FranchiseDailyPage.tsx` | Eşit | Eşit |
| F3 | `franchise-matrix`, `-critical` | Matris, kritik | `A/stock/stock-branch-levels.service.ts:201` | Eşit | Eşit |
| F4 | `opening_hour_schedules` vb. | Saat, özel gün | Şube saatleri, `BusinessHoliday` | Eşit | Eşit |
| F5 | `hq_campaigns` | Şube kampanyası | `A/pos/promo-admin.ts:80` | Eşit | Eşit |
| F6 | `royalty_rate` | Royalty | `BranchRoyaltyRate` | Eşit | Eşit |
| F7 | `fee_schedules`, `fee_billing_*` | Ücret çizelgesi, faturalama | **Yeniden doğrulandı.** `SCH:13279` `FranchiseFeeItem`, `SCH:13306` `FranchiseFeeBill`; `A/franchise-office/franchise-office.controller.ts:170-223` (kalemler, önizleme, üret, kes `:216`, iptal `:223`), `A/franchise-office/franchise-fees.ts`, dönem sonu taslağı `franchise-office.scheduler.ts`; `P/franchise/FeesTab.tsx`, `P/franchise/BillsTab.tsx` | Eşit (uç düzeyinde) | Kardo (uç düzeyinde) |
| F8 | `regions[areas]` | Bölge, alan | **Yeniden doğrulandı.** `SCH:12253` `NetworkRegion` (üst bölge › alan); `A/network/network.controller.ts:46-56`, bölge satışı `:91`, bölgeye göre yetki `A/network/region-access.ts:14`; `network-branch-regions` uç `:244` | Eşit | Kardo |
| F9 | `branch_profiles`, `branch_formats`, `branch_status_changes` | Profil, format, durum geçmişi | **Yeniden doğrulandı.** `SCH:12271,12285,12310`; `A/network/network.controller.ts:61-86` (format, profil, durum geçişi, geçmiş) | Eşit (uç düzeyinde) | Kardo (uç düzeyinde) |
| F10 | `store_opening_projects` | Açılış projesi | **Yeniden doğrulandı.** `SCH:12328` `StoreOpeningProject`, `SCH:12351` `StoreOpeningStep`; `A/network/network.controller.ts:104-135` (adımı göreve çevir `:135`) | Eşit (uç düzeyinde) | Kardo (uç düzeyinde) |
| F11 | `branch_documents` | Şube belgeleri | **Yeniden doğrulandı.** `SCH:12376` `BranchDocument`; `A/network/network.controller.ts:141-167` (dosya yükle/indir), `A/network/network-documents.service.ts` | Eşit (uç düzeyinde) | Kardo (uç düzeyinde) |
| F12 | `network_devices`, `device_faults` | Ağ cihazı, arıza | `A/pos-hub/error-guide.ts:2`, `A/pos-hub/agents.service.ts:5` | Eşit | Eşit |
| F13 | `chain_companies[merge]` | Birleştirme | Birleştirme yok (şemada `merge` modeli yok); iş modeli geçişi `P/BusinessModelSwitch.tsx` | Eşit (uç düzeyinde) | Eşit (uç düzeyinde) |
| F14 | — | — | Modül talepleri, şube modül politikası | Biz | Biz |

### 7. Menüde görünmeyen rotaların sahipsizleri
| # | Kardo sayfası | Kardo'da | Bizde (kanıt: dosya:satır) | Hüküm | İkinci denetimdeki hüküm |
|---|---|---|---|---|---|
| G1 | `/mobile` | Müşteri mobil uygulaması (mağaza uygulaması) ve yönetimi: hikâye, slider, popup, duyuru, bildirim şablonu, puan, kullanıcılar, rozet, öneri, puanlama, şubeler | **Yeniden doğrulandı.** Panel tarafı var: `SCH:12635-12999` (`MobileContent`, `MobilePushCampaign`, `MobilePointGift`, `MobileRating`, `MobileAutoRule`, `MobileBranchInfo`, `MobileOrder` …); `A/mobile-app/mobile-app.controller.ts:108-168` (içerik, kitle, kampanya, gönderim), `A/mobile-app/mobile-extras.controller.ts:57-123` (katalog, puanlama yanıtı, otomatik kurallar, şubeler, siparişler, raporlar); tarayıcı bildirimi `A/mobile-app/web-push.ts`; `P/loyalty/MobileAppPage.tsx`. Üye uygulaması kurulabilir web uygulaması; mağaza (yerel) uygulaması yok. Gel-al siparişi yok (sipariş masadaki QR isteğine bağlı, `mobile-extras.service.ts:272-293`) — bekleyen teslim | **Kardo (kodla kapanmaz)** (mağaza yayını); panel yönetimi Eşit | Kardo |
| G2 | `/payments` (+`$id`) | Mobil ödeme iade/iptal | **Yeniden doğrulandı.** `SCH:12799` `MobilePayment`; `A/mobile-app/mobile-app.controller.ts:101,163,168`; iade/iptal `A/mobile-app/mobile-app.service.ts:662-676` (denetim kaydıyla); `P/loyalty/MobileAppPage.tsx:349-350`. Yalnız sahte sağlayıcı `A/mobile-app/mobile-pay.ts:17` (gerçek ödeme kuruluşu kodla kapanmaz). Ödemenin adisyona işlenmesi yok — bekleyen teslim | Eşit (sahte sağlayıcıyla; not düşüldü) | Kardo |
| G3 | `wifi-passwords` | Wi-Fi | `A/pos/printing/receipts.service.ts:180,237` | Eşit | Eşit |
| G4 | `/scheduled-tasks` | Zamanlanmış iş | `A/notices/notices.scheduler.ts:8` | Eşit | Eşit |
| G5 | `/notifications` | Bildirimler; uçlarda `mark_as_read`, `bulk_mark_as_read`, `bulk_destroy` | `/panel/bildirimler`; `A/notifications/notifications.controller.ts:194` (tümünü okundu), `:209` (seçilenleri okundu), `:217,223` (toplu/tekil sil), `:231` (cihaz kaydı) | Eşit | Eşit |
| G6 | `/tutorials` | Video eğitim | Etkileşimli turlar; video içerik işi | Eşit (kodla kapanmaz kısmı içerik) | Eşit |
| G7 | `/suggestions`, `/feedback`, `forms/$formId` | Öneri, geri bildirim, form | **Yeniden doğrulandı.** `SCH:12531` `ProductFeedback`; `A/iletisim/iletisim.controller.ts:95-125` (`feedback`, platform tarafı `platform/feedback`); `P/iletisim/FeedbackPage.tsx`, `W/pages/platform/PlatformFeedbackPage.tsx`; QR formları | Eşit | Eşit (uç düzeyinde) |
| G8 | `/auth/*` | Giriş, kayıt, davet | `W/routes.tsx` | Eşit | Eşit |
| G9 | `/onboarding/*` | Kurulum, telefon doğrulama | `P/SetupWizard.tsx:224`, `A/auth/auth.controller.ts:25,44` | Eşit | Eşit |
| G10 | `/account/*` | Güvenlik, e-posta | `A/account/sessions.service.ts` | Eşit | Eşit |
| G11 | `/dashboard-old`, `/test/flow-test` | Kardo iç/eski sayfa | Karşılaştırma dışı | — | — |

## Kardo kalan satırlar

- **P27 Eğitim (kodla kapanır).** Eksik: yüz yüze eğitim oturumu (tarih, yer, eğitmen, kontenjan), oturuma katılım yoklaması ve eğitim ihtiyacı kaydı. Kurs/ders/sınav/sertifika tarafı var. En küçük iş: `SCH`'a `TrainingSession` (courseId, branchId, başlangıç, eğitmen, kontenjan) + `TrainingAttendance` (sessionId, membershipId, durum) + `TrainingNeed` (membershipId/rol, konu, kaynak, durum); `A/training/training.controller.ts`'e oturum CRUD, yoklama işaretleme ve ihtiyaç listesi uçları; yoklamada "katıldı" kursu tamamlanmış sayıp mevcut sertifika akışına bağlansın; `P/TrainingCoursePage.tsx`'e "Oturumlar" sekmesi. (k-egitim'in bekleyen teslimi.)
- **G1 Müşteri mobil uygulaması (kodla kapanmaz).** Eksik: mağazada yayınlanan yerel uygulama (bizde kurulabilir web uygulaması). Mağaza hesabı ve yayın kodla kapanmaz. Kodla kapanan alt eksik: gel-al siparişi (bekleyen teslim): `A/mobile-app/mobile-extras.service.ts`'teki `linkOrder` masaya bağlı; masasız "gel-al" kanalıyla adisyon açan bir uç (`POST mobile-app/orders` için `mode=PICKUP`, şube ve hazır olma saati) ve numaratöre çağrı numarası.

## Eşit kalan satırlar

İkinci bakış (yönetici isteği): her "Eşit" satırda haritadaki Kardo içeriği yeniden okundu, bizim karşılık gelen uç/ekran açıldı. Aşağıdaki her satır: satırı "Biz" yapacak en küçük iş (modül/dosya) ya da gerekçeli "öneri yok". "Kardo tarafı bilinmiyor" = haritada yalnız uç adı var ya da sayfa boş açılıyor; bu satırlarda bizim artılarımız sayılsa da ölçüt gereği "Biz" denemez.

### 1. Menü yönetimi
- M1 Menü Yönetimi: POS sekmesini şube ve kasa seçerek (o şubenin geçersiz kılınmış fiyat/satış durumuyla) önizleme — `PP/PosPreviewTab.tsx`'e şube seçici, veri `A/pos/catalog.service.ts` paketinden.
- M2 Kategori ağacı: öneri yok — düz yapı tanımı (Kardo'nun `rebuild/reset_cache/cache_status` uçları bakım işi); anlamlı fazlalık olmaz.
- M6 Dışa aktarma: dışa aktarılan Excel'in değiştirilip aynı dosyayla geri yüklenmesi (kimlik sütunu `A/pos/catalog-export.service.ts:103` zaten var; `A/pos/catalog-tools.controller.ts:83` `price-import` ile kimliğe göre güncellemeyi birleştir ve önizle).
- M7 Ürün ayrıntısı: ürün kartında "şube bazında satış durumu ve fiyat" özeti (hangi şubede kapalı/farklı fiyatlı) — `PP/PosItemDetailPage.tsx`, veri `PosMenuItemPrice`.
- M8 Servis sırası: öneri yok — tek alanlı tanım (`apply_course` karşılığı miras), anlamlı fazlalık olmaz.
- M10 QR/kiosk görünürlüğü: kategoriye saat aralığı görünürlüğü (ör. kahvaltı yalnız 07–11 QR'da) — `A/pos/qr/visibility.ts` + kategori alanı.
- M11 Rapor grupları: öneri yok — düz tanım ekranı.
- M12 Barkod etiketleri: etiket boyutları yalnız A4 ve 60×40 (`A/pos/printing/labels.ts:19`); fiyatı değişen ürünler için "yeniden basılacak etiketler" listesi (fiyat versiyonu yayınından türetilir) — `A/pos/printing/labels.controller.ts`.
- M13 Tekrarlayan barkod: öneri yok — Kardo tarafı bilinmiyor (yalnız uç adı).
- M14 Ürün paketleri: öneri yok — Kardo tarafı bilinmiyor.
- M15 Fiyat versiyonları: yayın sonrası kasaların yeni sürümü çektiğini şube bazında gösteren "ulaştı" durumu — `A/pos/price-versions.service.ts` + kasa paket ETag'i (`A/pos/catalog.service.ts`).
- M16 Ürün opsiyonları: opsiyon başına satış adedi/ciro sütunu (hangi seçenek satıyor) — `PP/PosOptionsPage.tsx`, veri satış satırlarından.
- M17 Ürüne göre gizleme: öneri yok — düz anahtar; anlamlı fazlalık olmaz.
- M19 Menü slotları: öneri yok — Kardo sütunlarının (bileşen, min/maks, tekrar, durum) hepsi var; ek alan süs olur.
- M20 Ürün satış durumu: tükendi kaydına "şu saatte/yarın kendiliğinden aç" süresi (Kardo "bugünlük tükendi" diyor; bizde kendiliğinden açılma kodda görülmedi) — `A/pos/stock-out-admin.service.ts` + gece işi.
- M22 Kanal fiyatı: öneri yok — Kardo tarafında kanal fiyatı ayrıntısı bilinmiyor.
- M23 Şube geçersiz kılma: şubeler arası fiyat farkı tablosu (ürün × şube matrisi, sapma vurgusu) — `A/pos/catalog.service.ts` üstünde salt-okur uç.
- M24 Menü yayını: öneri yok — Kardo'nun yayını nasıl yaptığı bilinmiyor (bkz. ikinci denetim Sonuç 4).
- M25 Ürün lansmanı: öneri yok — Kardo tarafı yalnız uç adı (`product_launches`, `product_readiness`); bizde hazırlık kontrolü ve kasada açma var.
- M26 Mobil hediye: öneri yok — Kardo sayfası bu hesapta boş açılıyor; hediye kodunun satış ekranında girilmesi bekleyen teslim.

### 2. Personel
- P2 Pozisyon/kurye: öneri yok — Kardo yalnız "Personel/Kurye" seçimi; bizde kurye seçimi ve açık kurye vardiyası denetimi var (`A/pos/delivery/settings.ts:78-82`), ama Kardo kurye tarafı bilinmiyor.
- P3 Günlük ücretsiz içecek: öneri yok — düz sayı tanımı (bizde günlük sınır ayarlanabilir, `A/pos/staff-points.ts:134-136`); anlamlı fazlalık olmaz.
- P4 Mesai planlama profili: öneri yok — Kardo'nun alanlarıyla bire bir; fazlalık süs olur.
- P5 PIN göster: öneri yok — bilinçli güvenlik farkı.
- P6 Davet yenile: davet bağlantısının açılıp açılmadığını ("görüldü") ve son gönderim zamanını kişiler listesinde göstermek — `A/members/members.service.ts` (açılışta damga), `P/PeopleDialogs.tsx`.
- P7 Sahibi yap: öneri yok — tek işlem (bizde denetim kaydıyla, `A/personnel/ownership.service.ts:44,84`).
- P8 Sabit vardiya / zamanlı görev: öneri yok — Kardo tarafı yalnız uç adı.
- P10 Mesai: haftalık listeyi personele e-postayla/bildirimle gönderme (PDF eki) — `A/workforce/shift-list-pdf.ts` + bildirim altyapısı; bugün imza kutusu ve haftalara bölme küçük artı.
- P11 Otomatik planlama: öneri yok — Kardo'nun adımlarının hepsi var; "Biz" için P12 ayrı satır.
- P14 Hedefler: Kardo'nun "Abonelik" hedef türü bizde yok, sadakat üyesi ölçütüyle ikame (`A/bonus/bonus.dto.ts:69` `REVENUE|QUANTITY|RECEIPTS|LOYALTY_MEMBERS`); ciro ve fiş sayısı ölçütü bizde artı. İş: hedef ilerlemesini personelin kendi ekranında canlı göstermek — `P/BonusPage.tsx` + personel uygulaması.
- P19 Anketler: Kardo'nun "Operasyon Anketleri" (tarih başına evet/hayır/yüzde, personelin doldurduğu günlük anket) biçimi bizde ayrı kip olarak yok; bizim denetimde 4 yanıt türü, kritik madde, başarısızlıkta not var (`A/inspections/inspections.dto.ts:29,60,62`). İş: soru bankasından personelin vardiya başında doldurduğu günlük evet/hayır anketi ve günlük yüzde listesi — `A/inspections` üzerinde "öz denetim" kipi. Bu yapılmadan "Biz" denemez; şimdilik Eşit (Kardo'ya çekmedim: denetim formunun evet/hayır sorusu ve yüzde puanı aynı işi görüyor, yalnız sunuş farklı).
- P21 Mesai/Mola QR: öneri yok — bizde geri sayımlı yenilenen QR var (`W/pages/kiosk/KioskPage.tsx:164,242,259`); Kardo QR yenilemesi bilinmiyor.
- P22 Personel indirimleri: öneri yok — düz bakiye ekranı.
- P23 `hq-audits`: öneri yok — Kardo tarafı yalnız uç adı.
- P24 `hq-messages`: öneri yok — Kardo tarafı yalnız uç adı; bizde göreve çevirme ve son tarih var.
- P25 `hq-tasks`: öneri yok — Kardo tarafı yalnız uç adı; bizde bölge/format hedefleme, hatırlatma var.
- P26 `register-opening-logs`: öneri yok — Kardo tarafı yalnız uç adı; bizde neden kırılımı ve satışsız açılış sayacı var (`PP/printers/PosDrawerLogPage.tsx:4-16`).
- P28 `bonus_shares`: öneri yok — Kardo tarafı yalnız uç adı; defter kilidi bekleyen teslim.

### 3. Salon
- S2 Toplu masa: öneri yok — tek işlem (ad öneki + adet); anlamlı fazlalık olmaz.

### 4. Cihazlar ve yazıcılar
- D1 Tanımlı Cihazlar: öneri yok — Kardo sayfası yalnız boş durum + ekle; bizde eşleme kodu ve son görülme var, Kardo içeriği bilinmiyor.
- D6 `pos-devices`: öneri yok — gerçek kart terminali sürücüsü kodla kapanmaz.
- D7 `tsm-configs`: öneri yok — gerçek ÖKC kodla kapanmaz.
- D8 `mobile-menu`: öneri yok — Kardo sayfası bu hesapta boş açılıyor.

### 5. Satış ekranı
- E1 Yetki: öneri yok — bizim "onay iste" tasarımı bilinçli; Kardo'nun gizlemesine çevirmek geri adım olur.
- E2 Anlaşmalı şirket: öneri yok — Kardo POS tarafı bilinmiyor.
- E3 Marş/KDS: öneri yok — Kardo POS tarafı bilinmiyor.
- E4 Tartı: öneri yok — seri tartı sürücüsü cihaz gerektirir.
- E5 Arayan numara: öneri yok — santral kodla kapanmaz.
- E6 Satış ekranı fazlaları: öneri yok — Kardo POS uygulaması haritada yok.

### 6. Genel merkez / çok şube
- F1 `/franchises`: öneri yok — Kardo tarafı yalnız rota adı.
- F2 Günlük rapor: öneri yok — Kardo tarafı yalnız uç adı.
- F3 Matris/kritik: öneri yok — Kardo tarafı yalnız uç adı.
- F4 Saat/özel gün/resmi tatil: Kardo'da `public_holidays` ve `opening_hours[resolved]` var; bizde işletme tatili (`BusinessHoliday`) elle, resmi tatil listesi yalnız izin/ücret hesabında (`A/workforce/leave-terms.ts`). İş: resmi tatillerin şube çalışma saatlerine kendiliğinden uygulanması ve "bugün geçerli saat" uç — `A/workforce/leave-terms.ts` listesini şube saatleri servisine bağla.
- F5 Genel merkez kampanyası: öneri yok — Kardo `hq_campaigns[local]` içeriği bilinmiyor; bizde şube listesi ve kupon şube denetimi var (`A/pos/promo-admin.ts:80,114`, `A/pos/promotions.ts:395`).
- F6 Royalty: öneri yok — Kardo tarafı yalnız uç adı.
- F7 Ücret çizelgesi: öneri yok — Kardo tarafı yalnız uç adı.
- F8 Bölgeler: öneri yok — Kardo tarafı yalnız uç adı (`regions[areas]`); bizde bölgeye göre yetki ve satış var.
- F9 Şube profili/format/durum: öneri yok — Kardo tarafı yalnız uç adı.
- F10 Açılış projeleri: öneri yok — Kardo tarafı yalnız uç adı.
- F11 Şube belgeleri: öneri yok — Kardo tarafı yalnız uç adı.
- F12 Ağ cihazı/arıza: Kardo'da `device_faults` (arıza kaydı) var; bizde ajan durumu (bayat/düştü eşikleri, `A/pos-hub/agents.service.ts:35-36`) ve arıza kılavuzu var, arıza kaydı/takibi yok. İş: ajan "düştü" olduğunda kendiliğinden açılan, kapanış süresi ölçülen arıza kaydı — `A/pos-hub/agents.service.ts`.
- F13 Birleştirme: iki işletme kaydını birleştirme yönetim aracı (Kardo `chain_companies[merge]` karşılığı) — gerekirse platform paneli.

### 7. Sahipsiz rotalar
- G2 `/payments`: öneri yok — ödemenin adisyona işlenmesi bekleyen teslim; gerçek ödeme kuruluşu kodla kapanmaz.
- G3 Wi-Fi: öneri yok — düz tanım.
- G4 `/scheduled-tasks`: öneri yok — Kardo tarafı yalnız rota adı.
- G5 Bildirimler: öneri yok — iki tarafta da toplu okundu/sil var; düz ekran.
- G6 Video eğitim: öneri yok — içerik işi.
- G7 Öneri/geri bildirim: öneri yok — Kardo tarafı yalnız rota adı.
- G8 `/auth/*`: öneri yok — Kardo tarafı yalnız rota adları.
- G9 `/onboarding/*`: öneri yok — Kardo tarafı yalnız rota adları.
- G10 `/account/*`: iki adımlı doğrulama (bizde yok; Kardo'nun `/account/security` içeriği bilinmiyor) — `A/auth`, `A/account`.

İş önerisi olan Eşit satır: **17** (M1, M6, M7, M10, M12, M15, M16, M20, M23, P6, P10, P14, P19, F4, F12, F13, G10; F13 ve G10 düşük öncelikli). Gerekçeli "öneri yok": **54** (çoğu "Kardo tarafı haritada yalnız uç adı / boş sayfa", kalanı "düz tanım ekranı" ya da "kodla kapanmaz").

## Raporla kod arasındaki tutarsızlıklar

- **k-mobil "uygulamadan sipariş":** sipariş yalnız masadaki QR isteğine bağlanıyor (`A/mobile-app/mobile-extras.service.ts:272-293`, `MobileOrder.ticketId` zorunlu `SCH:12948`); **gel-al siparişi yok** (bekleyen teslim).
- **k-mobil uygulamadan ödeme:** `payMode=APP` olduğunda `payNow` yalnız `MobilePayment` açıyor ve siparişe `paymentId` bağlıyor (`mobile-extras.service.ts:296-299`); adisyonun ödemesine/`paidTotal`'ına yazan kod bulunamadı (bekleyen teslim).
- **k-mobil hediye kodu:** kullanım yalnız panel ucunda (`mobile-extras.controller.ts:81` `mobile-admin/redeem`); satış ekranında (`W/pages/pos`) `redeem` sonuçsuz (bekleyen teslim).
- **k-egitim:** yüz yüze oturum, yoklama, eğitim ihtiyacı kaydı kodda yok (bekleyen teslim).
- **k-egitim prim paylaşımı "defterde kilit":** aktarılmış paylaşım değiştirilemiyor (`A/bonus/bonus-share.service.ts:308,342,352`), ama defterdeki `bshare:` kaynaklı kaydın personel ödemeleri tarafında ayrıca kilitlendiğini gösteren kod bulunamadı (`A/staff-payments/*` içinde `sourceKey`/`bshare` denetimi yok) (bekleyen teslim).
- **k-ag "Yapılmayanlar"** kendisi bazı şube seçicilerinin düz listede kaldığını söylüyor; hükmü etkilemiyor.
- Sahte sağlayıcıyla çalışan akışlar (G2 mobil ödeme `mobile-pay.ts:17`, D6 kart terminali) "var" sayıldı; gerçek sağlayıcı kodla kapanmaz.

## Sayım
97 hükümlü satır (G11 sayılmadı): **Biz 24, Eşit 71, Kardo (kodla kapanır) 1 (P27), Kardo (kodla kapanmaz) 1 (G1).**
İkinci denetime göre değişen satır: **17** — Kardo→Eşit 12 (M25, M26, P6, P24, P28, F7, F8, F9, F10, F11, G2, E2); Eşit→Biz 5 (M4, M5, D3, D5, P16). P27 ve G1 Kardo'da kaldı.

## İkinci bakışta değişenler
- **M4 Eşit → Biz:** Kardo'nun toplu fiyat/KDV tablosunun hepsi var; üstüne yüzdeyle toplu değişim, yuvarlama seçenekleri ve ileri tarihli fiyat (`PP/BulkPriceTab.tsx:38,65,154-156`, `W/lib/posCatalog.ts:78`, `A/pos/catalog-tools.controller.ts:48`).
- **P16 Eşit → Biz:** Kardo'nun süre aralığına göre mola tanımı var; üstüne en çok mola sayısı ve mola türü (`A/workforce/phase41.dto.ts:35-36` ve `CreateBreakRuleDto`).
- Kardo'ya çekilen satır yok. Yakın bakılan iki satır Eşit'te bırakıldı, gerekçesi yazıldı: P19 (Kardo'nun personel günlük operasyon anketi bizde ayrı kip değil, denetim formu aynı işi görüyor) ve P14 (Kardo'nun "Abonelik" hedef türü bizde sadakat üyesiyle ikame).
- Kodda bakılıp yeni kanıt eklenen ama hükmü değişmeyenler: G5 (`notifications.controller.ts:194-231`), E3 (`KdsPage.tsx:137,170`), F4, F5, F12, M12, M20, P21, P26.
- Sınır: 71 Eşit satırın her biri için uç/ekran açıldı ya da haritada Kardo içeriğinin yalnız uç adı olduğu doğrulandı; ama haritada yalnız uç adı olan 30'a yakın satırda bizim artılarımız ölçüt gereği "Biz" sayılmadı.
