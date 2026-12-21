# Menü alanı: Kardo ile fark analizi

Girdi: `docs/kardo-ustunluk/menu-kardo-inceleme.md` (Kardo'nun yaptığı) ve bu çalışma kopyasının kodu (`kardo/u-menu`, taban `03cbb53b`).
Yöntem: kod okuma ve arama; hiçbir şey çalıştırılmadı, kod yazılmadı. Kanıtlar `dosya:satır` biçimindedir; şema için model başlangıç satırı verilmiştir.
Kısaltmalar: `W` = `apps/web/src`, `A` = `apps/api/src`, `S` = `apps/api/prisma/schema.prisma`.

Karar anahtarı: **VAR-DAHA İYİ** (bizde var, Kardo'dan güçlü) · **VAR-EŞİT** · **KISMI** · **EKSİK**.

## Özet sayılar

| Sayfa | Madde | VAR-DAHA İYİ | VAR-EŞİT | KISMI | EKSİK |
|---|---|---|---|---|---|
| Menü Yönetimi (M) | 48 | 12 | 21 | 10 | 5 |
| Fiyat Versiyonları (F) | 11 | 1 | 2 | 3 | 5 |
| Ürün Opsiyonları (O) | 16 | 2 | 11 | 1 | 2 |
| Menü Slotları (S) | 10 | 3 | 6 | 1 | 0 |
| Ürün Satış Durumu (T) | 10 | 2 | 2 | 4 | 2 |
| **Toplam** | **95** | **20** | **42** | **19** | **14** |

33 KISMI/EKSİK maddenin 23'ü beş iş paketine girer; 10'u "Yapılmayacak" bölümündedir (neden yazılı).

---

## 1. Menü Yönetimi — `/products/categories`

| # | Kardo yeteneği | Bizde durum (kanıt) | Karar | Önerilen iş |
|---|---|---|---|---|
| M1 | Liste / POS görünümü (kasadaki gibi sekmeler, alt kategori satırı, yeni kategori kutuları) | Satış ekranı görünümü ekranın kendi parçalarıyla, etkileşimli; düzenleme kipinde sürükle ve klavyeyle sırala, "+ Ürün / + Alt kategori" kutuları — `W/pages/panel/pos/PosPreviewTab.tsx:1-10` | VAR-DAHA İYİ | — |
| M2 | "Değişiklikleri POS'a Aktar" + önbellek durumu | Terminal paketi ETag'li, değişiklik `menu` olayıyla kendiliğinden gider (`A/pos/catalog.service.ts:11-12`, `A/pos/price-schedule.ts:6-8`); elle bildirim düğmesi de var (`W/pages/panel/pos/PosCatalogPage.tsx:221`, `A/pos/catalog.service.ts:73-81`). Terminal başına "son alım" durumu gösterilmiyor | VAR-DAHA İYİ | (isteğe bağlı, değer düşük) terminal listesinde son katalog alım zamanı |
| M3 | Excel'e Aktar (katalog + fiyatlar) | Yalnız fiyat listesi dışa aktarımı (xlsx/csv, kategori süzgeçli) — `A/pos/catalog-tools.controller.ts:73-76`, `W/pages/panel/pos/ExcelPriceDialog.tsx:88`. Tam katalog (kategori ağacı, seçim grupları, şube/kanal fiyatı, arşiv durumu, görünürlük) dışa aktarımı yok | KISMI | **P5**: `GET /pos/menu/export` (yeni servis dosyası), "Kataloğu Excel'e aktar" |
| M4 | Toplu Fiyat Düzenle (kategori başlıklı tablo, satır içi fiyat/KDV) | Var; ayrıca ileri tarihli uygulama, değişiklik nedeni, tek adımda geri alma — `W/pages/panel/pos/BulkPriceTab.tsx:1-5,483-505`, `A/pos/catalog-d1b.controller.ts:61-67` | VAR-DAHA İYİ | — |
| M5 | Excel ile toplu fiyat (kategori seç, dosya, sütun eşleme) | Var; dosya tarayıcıda okunur, önce ön izleme (`dryRun`), satır numaralı hata, ileri tarih, geri alma — `W/pages/panel/pos/ExcelPriceDialog.tsx:1-5,146`, `A/pos/catalog-tools.service.ts:8-10` | VAR-DAHA İYİ | — |
| M6 | Excel ile **ürün içe aktarma** (`import_products`) | Excel'den yeni ürün oluşturma yok. Kurulum asistanı yalnız fotoğraf/bağlantı/metin kaynağı alır (`W/pages/panel/pos/SetupSource.tsx:10`); "Kasadan gelen ürünleri içe al" ayrı iş (`PosCatalogPage.tsx:229-231`) | EKSİK | **P5**: Excel'den ürün içe aktarma (eşleme, ön izleme, kategori adına göre bağlama/oluşturma) |
| M7 | Barkod Etiketleri (ara-seç / barkod listesi yapıştır, boyut, PDF) | Var; ürün başına adet, KG'da birim fiyat, son ölçüyü hatırlama, "değişenleri bas" — `A/pos/printing/labels.service.ts:1-7`, `W/pages/panel/pos/receipts/PosLabelsPage.tsx:68,86` | VAR-DAHA İYİ | — |
| M8 | Tekrarlanan Barkodlar listesi | Var (`W/pages/panel/pos/CatalogSettings.tsx:70-73`, düğme `PosCatalogPage.tsx:219`); ek barkod işletmede tekil (`S:7452` `@@unique([businessId, barcode])`), kayıtta çakışma uyarısı (`CatalogExtras.tsx:301`) | VAR-EŞİT | — |
| M9 | Ürün Rapor Grupları (ad, tür, grup kodu, ürün sayısı, arşiv) | Var: `S:2148` (reportType, accountingCode), `W/pages/panel/sales-reports/ReportGroupsPage.tsx:123`, katalogdan kısa yol `PosCatalogPage.tsx:220` | VAR-EŞİT | — |
| M10 | Tek arama kutusu (kategori veya ürün) | `matchesCatalogSearch` — `PosCatalogPage.tsx:75` | VAR-EŞİT | — |
| M11 | Sınırsız derinlikte kategori ağacı (`lft/rgt/depth`) | Tek alt seviye (üst kategori köktür) — `S:7317` (`parentId` açıklaması) | KISMI | Yapılmayacak (aşağıda) |
| M12 | Sürükle-bırak sıralama | Kategori ve ürünler sürüklenir; klavye/ok düğmeleriyle erişilebilir — `PosCatalogPage.tsx:532-547`, `PosPreviewTab.tsx:7-9` | VAR-DAHA İYİ | — |
| M13 | POS'ta görünürlük (göz simgesi) | `showOnPos` — `S:7317` | VAR-EŞİT | — |
| M14 | Satır "…" Düzenle / Kopyala / Arşivle (silme yok) | Satır menüsü, ürün/kategori kopyalama, arşivde 5 sn "Geri al" — `W/pages/panel/pos/CatalogD1b.tsx:1-5`, `A/pos/catalog-d1b.controller.ts:17,23`, `A/pos/catalog-d1b.service.ts:4-8` | VAR-DAHA İYİ | — |
| M15 | Arşivi Göster | `?arsiv=1` — `PosCatalogPage.tsx:151,163` | VAR-EŞİT | — |
| M16 | Ad + dil seçici (7 dil) | `nameI18n`; Kardo'nun dilleri + Hollandaca — `A/pos/catalog-extras.ts:19` | VAR-EŞİT | — |
| M17 | Kategori yazıcıları | Kategori/ürün → istasyon/yazıcı yönlendirmesi ayrı ekranda — `W/pages/panel/pos/printers/PosStationsPage.tsx:50,64`, `A/pos/kitchen/kitchen-routing.ts:53` | VAR-EŞİT | — |
| M18 | Kategori Tipi (Ana / Ekstra / Dahil edilmeyecek) | `kind` MAIN/EXTRA/EXCLUDED — `S:7317` | VAR-EŞİT | — |
| M19 | Etiket Yazdır (miras / Hayır / Evet) | `printLabel Boolean?` kategori ve üründe — `S:7317`, `S:7360` | VAR-EŞİT | — |
| M20 | Rapor Grubu (kategori/ürün formunda seçim) | Formda yalnız "rapor kategorisi" (`productCategoryId`, `PosCatalogPage.tsx:752,833,1178`); `ProductReportGroup` bağı (`S:2168`, ürün anahtarıyla) formdan kurulamıyor | KISMI | **P3**: ürün formu/detayında "Rapor grupları" çoklu seçimi (`sales-report-groups` uçları, `A/sales/sales-depth.controller.ts:61`) |
| M21 | Kategori fotoğrafı | `imageKey` + yükleme uçları — `A/pos/catalog-d1b.controller.ts:41,49` | VAR-EŞİT | — |
| M22 | Mobil / QR / kiosk görünürlüğü (kategori ve ürün) | Ürün bazında QR'de gizleme şube ayarında var (`W/pages/pos/delivery/Settings.tsx:283-285`); kategori düzeyinde QR gizleme ve ayrı kiosk görünürlüğü yok | KISMI | Yapılmayacak burada (QR ekibinin dosyaları) |
| M23 | Servis sırası (`course_no`, kategoriye toplu uygulama) | Adisyonda marş sistemi var (`W/lib/printRender/print-settings.ts:43-47`, `W/lib/pos.ts:909-910`); ürün/kategori için varsayılan servis sırası yok | EKSİK | Yapılmayacak burada (adisyon ekibine devir) |
| M24 | Fiyat zorunlu, eksi olamaz | Var (form doğrulaması `PosCatalogPage.tsx:1288` çevresi) | VAR-EŞİT | — |
| M25 | Paket servis fiyatı | Ürün formunda (`PosCatalogPage.tsx:1446`, detay `PosItemDetailPage.tsx:320`) + kanal fiyatları sayfası (`S:9368` `PosChannelPrice`, `W/pages/panel/pos/posNav.tsx:47`) | VAR-DAHA İYİ | — |
| M26 | Ürün tipi Adet / KG / Konaklama | Adet ve KG (`saleUnit`, `S:7360`); Konaklama yok | KISMI | Yapılmayacak (değer düşük) |
| M27 | KDV grubu | `taxRateBp` + `fiscalTaxGroupId` — `S:7360` | VAR-EŞİT | — |
| M28 | Menü ürünü (set) | `kind=SET`, alternatif slot grubu, fişte tek satır — `S:7360`, `S:8266` | VAR-DAHA İYİ | — |
| M29 | Stoka ekle | Ürün anahtarıyla reçete/stok kartı bağı — `A/pos/catalog.service.ts:8-9` | VAR-EŞİT | — |
| M30 | Dinamik fiyatlandırma | Açık fiyatlı ürün `openPrice` — `S:7360` | VAR-EŞİT | — |
| M31 | Açıklama (+çeviri), alerjen | QR ürün ayarında açıklama, alerjen, kalori (şube bazında) — `W/pages/pos/delivery/types.ts:19`, `Settings.tsx:289-290`; katalogda ve çok dilli değil | KISMI | Yapılmayacak burada (QR ekibinin dosyaları) |
| M32 | Günlük limit (`daily_limits`) | `PosDailyLimit` + satış ekranında pencere (`W/pages/pos/DailyLimitDialog.tsx:11`, `SaleScreen.tsx:1780`, `A/pos/daily-limits.service.ts:1`); panelden yönetilemiyor | KISMI | **P3**: ürün detayına "Günlük sınır" kartı (panel ucu) |
| M33 | Favori | Yok | EKSİK | Yapılmayacak (Kardo formunda da görünmüyor; değer düşük) |
| M34 | Personel ödülü (`badge_reward`) | `staffAllowed`, `staffPoints` — `S:7360` | VAR-EŞİT | — |
| M35 | Ürün detayında maliyet / brüt kâr | Liste ve kartta marj rozeti, set menü maliyeti, "reçetesi olmayan" sayacı — `PosCatalogPage.tsx:303,880,1256` | VAR-DAHA İYİ | — |
| M36 | Fiyat geçmişi (kaynak rozetli) | Her değişiklik eski/yeni, kim, neden ile kayda geçer — `A/pos/catalog.service.ts:7-8`, `PosCatalogPage.tsx:1574` | VAR-DAHA İYİ | — |
| M37 | Ürüne özel opsiyon ekleme | "Bu ürüne özel seçenek" kısa yolu — `W/pages/panel/pos/ItemLinks.tsx:5-8` | VAR-EŞİT | — |
| M38 | Ham madde reçetesi (sürümlü taslak → yayın) | Reçete ürün detayında düzenlenir (`PosItemDetailPage.tsx:5-6`); reçete sürümü/taslak stok alanının konusu | KISMI | Yapılmayacak burada (stok ekibine) |
| M39 | Ek barkod + rastgele barkod üret | `W/pages/panel/pos/CatalogExtras.tsx:1-3` (iç barkod üretimi) | VAR-EŞİT | — |
| M40 | Ürün görseli + ayrı kiosk görseli | Tek ürün görseli (`imageKey`); kiosk görseli yok | KISMI | Yapılmayacak (kiosk kanalı yok) |
| M41 | Zorunlu / isteğe bağlı opsiyon kartları, "Bağlı" anahtarı | Var; ayrıca koşullu soru ve "bu üründe gizle" — `ItemLinks.tsx:1-8`, `S:8243` | VAR-DAHA İYİ | — |
| M42 | Toplu ürün seçimi: Taşı / Arşivle / Arşivden çıkar, "n ürün seçildi" | Yok (katalogda çoklu seçim yok) | EKSİK | **P3** |
| M43 | Kategori taşıma (kök / başka kategori) | `PosPreviewTab.tsx:162`, kategori formunda üst kategori | VAR-EŞİT | — |
| M44 | Kategoriye toplu KDV | `BulkPriceTab.tsx:342` | VAR-EŞİT | — |
| M45 | Set ürün "Menü" rozeti, KDV'siz | Toplu fiyatta SET atlanır — `BulkPriceTab.tsx:170,332` | VAR-EŞİT | — |
| M46 | Demo veriyi silme | Katalogda yok | EKSİK | Yapılmayacak (kurulum alanı; değer düşük) |
| M47 | Başlıkta sayaç ("Menü Yönetimi (9)") | Başlık sayaçsız — `PosCatalogPage.tsx:212` | KISMI | **P3** (küçük) |
| M48 | Rehber düğmesi ("Rehber · N dk") | `PosCatalogPage.tsx:224` | VAR-EŞİT | — |

## 2. Fiyat Versiyonları — `/products/price-versions`

| # | Kardo yeteneği | Bizde durum (kanıt) | Karar | Önerilen iş |
|---|---|---|---|---|
| F1 | Ayar: "fiyatları versiyonla yayınla" aç/kapa + açıklama | Yok; fiyat kaydedildiği anda geçer | EKSİK | **P2**: işletme ayarı (`A/pos/catalog-settings.ts` desenine ek, yeni alan) |
| F2 | Açıkken her fiyat girişi tek açık taslağa düşer | Yok | EKSİK | **P2**: ürün formu, şube fiyatı, toplu fiyat ve Excel yazımı taslağa yönlenir |
| F3 | Versiyon listesi, durum süzgeci (Taslak/Zamanlandı/Yayınlanıyor/Yayında/Başarısız), boş durum | Toplu değişiklik kaydı var (`S:7501` `PosPriceBatch`) ama liste ekranı yok; yalnız "son toplu değişikliği geri al" (`A/pos/catalog-d1b.controller.ts:61`) | EKSİK | **P2**: `/panel/satis-ekrani/fiyat-versiyonlari` + detay |
| F4 | Yayınla: şimdi / zamanla (ileri tarih zorunlu, en çok N gün) | İleri tarihli toplu fiyat ve tek ürün ileri tarihli fiyat var (`BulkPriceTab.tsx:483-505`, `ExcelPriceDialog.tsx:146`, `S:7471`); çok ürünün tek pakette birlikte yayını yok | KISMI | **P2**: yayın `PosMenuPriceSchedule` + `PosPriceBatch` ile (mevcut uygulayıcı `price-schedule.ts` yeniden kullanılır) |
| F5 | Etki analizi: son N gün satışıyla ciro etkisi tahmini | Yok; ürün satış özeti ucu hazır (`A/pos/catalog-d1b.controller.ts:35` `menu/sales`) | EKSİK | **P2**: `GET …/:id/impact` (adet × fark, kalem ve toplam) |
| F6 | Uyarılar: büyük değişiklik, başka şubeler etkilenir, kendi fiyatı değişmiyor | Yok | EKSİK | **P2**: yayın penceresinde uyarılar (≥%20 değişim, miras alan şube sayısı) |
| F7 | Zamanlamayı kaldır, taslağı at, kalem sil, kalem ara | İleri tarihli fiyat iptali (`S:7471` `cancelledAt`), son toplu geri alma; versiyon düzeyinde yok | KISMI | **P2** |
| F8 | Şube fiyatı ve merkez fiyatını miras alma | `PosMenuItemPrice.price` boşsa varsayılan geçer — `S:7427` | VAR-EŞİT | — |
| F9 | Ürün bazında versiyon/fiyat geçmişi | Fiyat geçmişi (kim, neden) — M36 | VAR-EŞİT | — |
| F10 | Yayınlanınca kasalar menüyü kendiliğinden yeniler | ETag + `menu` olayı; elle aktarım gerekmez — `A/pos/price-schedule.ts:6-8` | VAR-DAHA İYİ | — |
| F11 | Kalemde paket servis fiyatı | Kanal fiyatı ayrı tabloda (`S:9368`), versiyona girmez | KISMI | **P2** (isteğe bağlı: kalemde kanal fiyatı) |

## 3. Ürün Opsiyonları — `/products/product-variants`

| # | Kardo yeteneği | Bizde durum (kanıt) | Karar | Önerilen iş |
|---|---|---|---|---|
| O1 | Tümü / Zorunlu / Opsiyonel sekmeleri | Tür sekmesi adreste (`tur=`) — `W/pages/panel/pos/PosOptionsPage.tsx:6-8` | VAR-EŞİT | — |
| O2 | Aktif / Arşivlenenler dahil | `arsiv=1` — `PosOptionsPage.tsx:7` | VAR-EŞİT | — |
| O3 | Ada göre sıralama | `sirala=ad|ad-azalan` — `PosOptionsPage.tsx:7` | VAR-EŞİT | — |
| O4 | Tablo: seçim (tekli/çoklu), tür, min/maks rozetleri | `PosOptionsPage.tsx`, `optionShared.tsx` | VAR-EŞİT | — |
| O5 | Öğe reçetesi + "aynı opsiyonun tüm öğelerine uygula" | Satır içi malzeme düzenleyici, "Tüm seçeneklere uygula", maliyet listede — `W/pages/panel/pos/OptionDetailPages.tsx:7-10`, `A/pos/option-recipes.service.ts`, `A/pos/options.service.ts:6-8` | VAR-DAHA İYİ | — |
| O6 | Detay: müşteriye soru metni, kullanan ürünler | `OptionDetailPages.tsx:1-5`, `prompt` — `S:8176` | VAR-EŞİT | — |
| O7 | Zorunlu/opsiyonel, tekli/çoklu, min/maks doğrulaması | `minSelect`/`maxSelect` (`S:8176`), satır doğrulamaları `W/lib/posPanel.ts:227-239` | VAR-EŞİT | — |
| O8 | Gösterim adı **ve soru metni** çevirisi | Ad çevirisi var (`nameI18n`); soru metninin (`prompt`) çevirisi yok | KISMI | **P4**: `promptI18n` |
| O9 | Öğe satırı: ad, ek fiyat, varsayılan, aktif, sürükle | Var; ayrıca porsiyon barkodu, porsiyonda eksi fiyat — `W/pages/panel/pos/optionEditors.tsx:152,235`, `S:8212` | VAR-DAHA İYİ | — |
| O10 | Kopyala / Arşivle | Adla kopyalama — `PosOptionsPage.tsx:8`, `W/lib/posOptionPages.ts:55` | VAR-EŞİT | — |
| O11 | Grup etkin/pasif (`toggle`, arşivlemeden satıştan çek) | Seçim grubunda yok (yalnız arşiv); menü bölümünde var (`pausedAt`, `S:8266`) | EKSİK | **P4**: seçim grubunda "geçici kapat" |
| O12 | Sıralama (`move`) | `sortOrder` + sürükle | VAR-EŞİT | — |
| O13 | Öğe etkinliğini ürün bazında geçersiz kılma | `hiddenOptionIds` — `S:8243` | VAR-EŞİT | — |
| O14 | Ürüne iki yönlü bağlama | Ürün penceresi (`ItemLinks.tsx`) ve grup detayı | VAR-EŞİT | — |
| O15 | Aynı öğe birden çok kez (`allow_duplicates`) | `allowRepeat` — `S:8176` | VAR-EŞİT | — |
| O16 | Opsiyon öğelerini kategoriden otomatik doldurma (`source_category_id`) | Seçim grubunda yok (yalnız slotta) | EKSİK | Yapılmayacak (değer düşük; slotta var) |

Bizde ek olarak: porsiyon türü (`kind=PORTION`), koşullu soru (`showWhenOptionIds`), "Stok kartından ekle", hazır notlar (`PosOptionsPage.tsx:2-5`).

## 4. Menü Slotları — `/products/bundle-slots`

| # | Kardo yeteneği | Bizde durum (kanıt) | Karar | Önerilen iş |
|---|---|---|---|---|
| S1 | Liste: bileşen sayısı, min/maks, tekrar seçim, durum | `PosOptionsPage.tsx` bölüm sekmesi | VAR-EŞİT | — |
| S2 | Detay sayfası (özet rozetleri, bileşenler) | `W/pages/pos/routes.tsx:66`, `OptionDetailPages.tsx` | VAR-EŞİT | — |
| S3 | Ad ve **açıklama** çevirisi | Ad çevirisi var; açıklamanın (`prompt`) çevirisi yok — `S:8266` | KISMI | **P4**: `promptI18n` |
| S4 | Kaynak kategori (bileşenler kategoriden otomatik) | `sourceCategoryId` — `S:8266` | VAR-EŞİT | — |
| S5 | Min/maks doğrulaması | Var | VAR-EŞİT | — |
| S6 | Aynı bileşen birden çok kez | `allowRepeat` — `S:8266` | VAR-EŞİT | — |
| S7 | Bileşen satırı: ürün, ek fiyat, aktif, sürükle | Var + varsayılan bileşen — `S:8299` | VAR-DAHA İYİ | — |
| S8 | Düzenle / Kopyala / Arşivle / sıralama | Var + "geçici kapalı" (zorunluysa menü satılamaz uyarısı) — `OptionDetailPages.tsx:599,673` | VAR-DAHA İYİ | — |
| S9 | Set bileşen satışları raporu | Bölüm detayından "Bileşen satışları" bağlantısı — `OptionDetailPages.tsx:9-10` | VAR-EŞİT | — |
| S10 | Slotları ürüne sıralı bağlama | Sıralı + alternatif grup (`alternativeGroup`) — `S:8266` sonrası `PosSetMenuItemSlot` | VAR-DAHA İYİ | — |

## 5. Ürün Satış Durumu (tükendi) — `/products/sold-outs`

| # | Kardo yeteneği | Bizde durum (kanıt) | Karar | Önerilen iş |
|---|---|---|---|---|
| T1 | Panelde Ürünler / Opsiyonlar sekmeleri; bütün katalog listelenir, panelden "Satışa kapat / aç" | Panel sayfası yalnız şu an kapalı olanları listeler ve açar (`W/pages/panel/pos/PosStockOutsPage.tsx:1-6,84`, `A/pos/pos.controller.ts:95-105`); kapatma yalnız satış ekranında (`W/pages/pos/StockOutDialog.tsx:1-5`, terminal ucu `A/pos/pos.controller.ts:662`) | KISMI | **P1**: panelden kapatma ucu ve sekmeli liste |
| T2 | Arama + "Yalnızca satışa kapalılar" anahtarı | Panelde arama yok; liste zaten yalnız kapalılar | KISMI | **P1** |
| T3 | Kategori yolu başlıkları, "Kategorisiz" | Satış ekranı penceresinde kategori sekmeleri var; panelde yok | KISMI | **P1** |
| T4 | Kapatma sebebi (Malzeme gelmedi / Bitti / Makine arızası / Birleşik menü / Kalıcı kapalı / sebepsiz) | `PosStockOut` modelinde sebep yok — `S:8480`; `StockOutDto` sebep almaz — `A/pos/pos3.dto.ts:159-166` | EKSİK | **P1**: `reason` sütunu + pencere |
| T5 | Merkez raporu: bugün kapalılar, şubeleri toplar, sebebe göre gruplar | Liste tek şube (`branch-stock-outs?branchId`) | EKSİK | **P1**: işletme özet görünümü (bütün şubeler, sebep kırılımı) |
| T6 | "Ne zamandan beri" | Kim + ne zaman — `PosStockOutsPage.tsx:77` | VAR-DAHA İYİ | — |
| T7 | Gün sonunda kendiliğinden kalkar | Z raporunda isteğe bağlı (`resetStock`), kalan adet sayacı olanlar korunur — `A/pos/drawer/drawer.service.ts:265-266` | VAR-DAHA İYİ | — |
| T8 | Kasa ve QR aynı listeyi görür | `loadStockOuts` → `loadMenuDefs`; QR, adisyon, paket servis aynı tanımları okur — `A/pos/option-defs.ts:55,85`, `A/pos/qr/qr.service.ts:21`, `A/pos/qr/cart.ts:9` | VAR-EŞİT | — |
| T9 | Ürün ve opsiyon öğesi ayrı ayrı | `menuItemId` / `optionId` — `S:8480` | VAR-EŞİT | — |
| T10 | Boş/hata durumları (kapatılacak ürün yok, aramaya uyan yok, kapatılamadı…) | Panel sayfası yalnız "liste boş" durumunu bilir | KISMI | **P1** |

Bizde ek olarak: kalan adet sayacı (`remaining`, KG için gram), günlük sınırla otomatik tükenme (`A/pos/daily-limits.service.ts:1`).

---

## Yapılmayacak (neden)

| # | Madde | Neden |
|---|---|---|
| M11 | Sınırsız derinlikte kategori ağacı | İki seviye satış ekranında yeterli; ağaç modeline geçiş satış ekranı, QR ve raporlarda geniş değişiklik ister, işletme değeri düşük. |
| M22 | Kategori düzeyinde QR/kiosk görünürlüğü | QR menü ayarları QR ekibinin dosyalarında (`W/pages/pos/delivery/Settings.tsx`); oraya devredilmeli. Ürün bazında gizleme zaten var. |
| M23 | Ürün/kategori varsayılan servis sırası | Satışta uygulanması adisyon dosyalarında (`A/pos/tickets.service.ts`) olur; adisyon ekibine devir. Değeri orta. |
| M26 | "Konaklama" ürün tipi | Otel işletme türü hedeflenmiyor; değer düşük. |
| M31 | Katalogda açıklama/alerjen ve çevirileri | QR ürün ayarında zaten var; katalog modeline taşımak QR ekibinin veri modelini değiştirir. QR ekibine not. |
| M33 | Favori ürün | Kardo'nun formunda da yok; satış ekranında kendi hızlı erişimimiz var. Değer düşük. |
| M38 | Reçete sürümü (taslak → yayın) | Stok/reçete ekibinin alanı. |
| M40 | Ayrı kiosk görseli | Bizde kiosk kanalı yok; ayrı görsel anlamsız. |
| M46 | Demo veriyi silme | Kurulum/onboarding alanı; menü değeri düşük. |
| O16 | Seçim grubunda kaynak kategori | Slotta var; seçeneklerde kullanım nadir. |

---

## İş paketleri

Öncelik sırası işletme değerine göredir. Paketler birbirinin dosyalarına dokunmaz; ortak dosyalar en altta, yalnız ekleme kuralıyla.

### P1 — Tükendi yönetimi: sebep, panelden kapatma, merkez özeti (öncelik 1)
- Maddeler: T1, T2, T3, T4, T5, T10.
- Neden önce: her gün kullanılan ekran; sebep kırılımı malzeme tedarik sorunlarını görünür kılar. Kardo'da var, bizde panelden kapatılamıyor.
- Dokunacağı dosyalar:
  - api: `A/pos/stock-out-admin.service.ts` (kapatma, toplu liste, işletme özeti), yeni `A/pos/stock-out-panel.controller.ts` (`PUT /pos/branch-stock-outs`, `GET /pos/stock-outs/summary`), `A/pos/pos3.dto.ts` (`StockOutDto.reason` ve yeni panel DTO'su), `A/pos/floor-terminal.service.ts` (terminal kapatmasında sebebi saklama; yalnız `stockOut` işlevi).
  - web: `W/pages/panel/pos/PosStockOutsPage.tsx` (Ürünler/Opsiyonlar sekmeleri, arama, "yalnız kapalılar", kategori başlıkları, kapatma penceresi, boş/hata durumları, şube/merkez görünümü), `W/pages/pos/StockOutDialog.tsx` (sebep seçimi), yeni `W/lib/stockOutReasons.ts` (sebep listesi ve metinleri).
  - test: `W/pages/panel/pos/posStockOuts.test.tsx` (yeni), `A/pos/stock-out-reasons.spec.ts` (yeni, saf), API e2e: yeni `apps/api/test/pos-stock-out-panel.e2e-spec.ts`.
- Göç: `20270301101000_pos_stock_out_reason` (aralık **20270301101000–20270301101099**): `pos_stock_outs.reason text NULL` + CHECK (NOT_DELIVERED, SOLD_OUT, MACHINE_FAULT, MERGED_MENU, CLOSED_PERMANENTLY). Yeni tablo yok, GRANT gerekmez.
- Büyüklük: orta (~600–800 satır + test).

### P2 — Fiyat versiyonları: taslak, yayın, zamanlama, etki analizi (öncelik 2)
- Maddeler: F1, F2, F3, F4, F5, F6, F7, F11.
- Neden: çok şubeli işletmede fiyatların bütün kasalara aynı anda ve denetlenmiş geçmesi, etki tahmini Kardo'nun güçlü yanı. Mevcut ileri tarihli fiyat ve toplu değişiklik kaydı altyapı olarak kullanılır (yeniden yazılmaz).
- Dokunacağı dosyalar:
  - api: yeni `A/pos/price-versions.service.ts`, yeni `A/pos/price-versions.controller.ts`, yeni `A/pos/price-versions.dto.ts`, yeni `A/pos/price-version-impact.ts` (saf hesap); `A/pos/catalog-settings.ts` (ayar alanı, ekleme); yönlendirme için tek giriş noktası: `A/pos/catalog.service.ts` (ürün/şube fiyatı yazımında "ayar açıksa taslağa yaz" çağrısı) ve `A/pos/catalog-tools.service.ts` (toplu ve Excel yazımında aynı çağrı). Yayın `PosMenuPriceSchedule` + `PosPriceBatch` kayıtlarıyla yapılır; `A/pos/price-schedule.ts` değişmez.
  - web: yeni `W/pages/panel/pos/PosPriceVersionsPage.tsx` (liste, durum süzgeci, ayarlar çekmecesi), yeni `W/pages/panel/pos/PosPriceVersionDetail.tsx` (kalemler, kapsam sekmeleri, yayınla/zamanla, etki ve uyarılar), yeni `W/lib/posPriceVersions.ts`; `W/pages/panel/pos/BulkPriceTab.tsx` ("taslağa yazılır" bandı).
  - test: `W/pages/panel/pos/posPriceVersions.test.tsx`, `A/pos/price-version-impact.spec.ts`, e2e `apps/api/test/pos-price-versions.e2e-spec.ts` (taslak → zamanla → uygula; kapalı ayarda eski davranış).
- Göç: aralık **20270301101100–20270301101199**: `…101100_pos_price_versions` — `pos_price_versions` (business, number, status draft|scheduled|publishing|published|failed|discarded, effective_at, published_at, created_by…), `pos_price_version_items` (item, branch NULL = temel, old_price, new_price, channel_price NULL); `…101110_pos_price_versioning_setting` (işletme katalog ayarına bayrak). RLS mevcut `pos_price_batches` göçündeki desenle; **yeni tablolar için `apps/api/scripts/apply-app-role.js` GRANT**. FK'ler göçte kurulur (PosPriceBatch gibi Prisma ilişkisi eklenmez, böylece `Account`/`Business` modellerine dokunulmaz).
- Not: `PosCatalogPage.tsx` P3'ündür; P2 ürün formuna dokunmaz. Sunucu, taslağa yazdığında yanıtta `priceDraft: true` döner; ürün formunda bilgi satırı birleştirmeden sonra tek satırla eklenebilir (yönetici).
- Büyüklük: büyük (~1500–1800 satır + test).

### P3 — Katalog toplu işlemleri ve ürün ekleri (öncelik 3)
- Maddeler: M42, M20, M32, M47.
- Neden: menüsü büyük işletmede ürünleri tek tek taşımak/arşivlemek zaman kaybı; günlük sınırın yalnız kasadan verilebilmesi yöneticiyi kasaya bağlıyor.
- Dokunacağı dosyalar:
  - api: yeni `A/pos/catalog-bulk.service.ts` + yeni `A/pos/catalog-bulk.controller.ts` + yeni `A/pos/catalog-bulk.dto.ts` (`POST /pos/menu/items/bulk-move`, `…/bulk-archive`, `…/bulk-unarchive`; panel günlük sınır uçları `GET|PUT /pos/menu/items/:id/daily-limits` — `A/pos/daily-limits.service.ts` içine panel işlevi ekleme).
  - web: `W/pages/panel/pos/PosCatalogPage.tsx` (seçim kipi, "n ürün seçildi" çubuğu, başlık sayacı), `W/pages/panel/pos/CatalogD1b.tsx` (taşıma penceresi, toplu arşivde "Geri al"), `W/pages/panel/pos/PosItemDetailPage.tsx` (Günlük sınır ve Rapor grupları kartları), yeni `W/lib/posCatalogBulk.ts`.
  - test: `W/pages/panel/pos/posCatalogBulk.test.tsx`, e2e `apps/api/test/pos-catalog-bulk.e2e-spec.ts`.
- Göç: gerekmiyor (aralık **20270301101200–20270301101299** ayrılmış, kullanılmazsa boş kalır). Rapor grubu bağı mevcut `sales-report-groups` uçlarıyla kurulur (`A/sales/sales-depth.controller.ts:61`); o dosyaya dokunulmaz.
- Büyüklük: orta (~700–900 satır + test).

### P4 — Seçenek ve menü bölümü eksikleri (öncelik 4)
- Maddeler: O8, O11, S3.
- Dokunacağı dosyalar:
  - api: `A/pos/options.service.ts` (promptI18n okuma/yazma, grup duraklatma), `A/pos/options-extra.controller.ts` + `A/pos/options-extra.dto.ts` (`POST /pos/option-groups/:id/pause|resume`), `A/pos/option-defs.ts` (duraklatılmış grubu satış tanımından düşürme; zorunluysa ürünü satılamaz işaretleme — slottaki `pausedAt` deseni), `A/pos/catalog-extras.ts` yalnız okunur (dil doğrulayıcı yeniden kullanılır).
  - web: `W/pages/panel/pos/optionEditors.tsx` (soru metni dil alanları), `W/pages/panel/pos/optionShared.tsx`, `W/pages/panel/pos/OptionDetailPages.tsx` (grup "Geçici kapat / Satışa aç"), `W/pages/panel/pos/PosOptionsPage.tsx` (durum rozeti), `W/lib/posOptions.ts` (satış ekranında soru çevirisi).
  - test: `W/pages/panel/pos/posOptionsP4.test.tsx`, `A/pos/selection-p4.spec.ts` (saf), e2e `apps/api/test/pos-option-pause.e2e-spec.ts`.
- Göç: aralık **20270301101300–20270301101399**: `…101300_pos_option_prompt_i18n_pause` — `pos_option_groups.prompt_i18n jsonb NULL`, `pos_option_groups.paused_at timestamptz NULL`, `pos_set_menu_slots.prompt_i18n jsonb NULL`. Yeni tablo yok.
- Büyüklük: küçük-orta (~350–500 satır + test).

### P5 — Excel ile ürün içe aktarma ve tam katalog dışa aktarma (öncelik 5)
- Maddeler: M6, M3.
- Dokunacağı dosyalar:
  - api: yeni `A/pos/catalog-import.service.ts` (satırlar tarayıcıdan gelir; `dryRun` ön izleme; kategori adına göre bağla/oluştur; barkod tekilliği; satır numaralı hata), yeni `A/pos/catalog-export.service.ts` (kategori, alt kategori, ürün, kod, barkodlar, fiyat, KDV, şube fiyatları, kanal fiyatları, seçim grupları, arşiv/POS görünürlüğü → xlsx/csv), yeni `A/pos/catalog-import.controller.ts`, yeni `A/pos/catalog-import.dto.ts`. `A/pos/catalog-tools.*` dosyalarına **dokunulmaz** (P2'nin).
  - web: `W/pages/panel/pos/ExcelPriceDialog.tsx` (yeni sekmeler: "Yeni ürünleri içe al", "Kataloğu dışa aktar"; düğme zaten katalog başlığında), yeni `W/pages/panel/pos/ProductImportStep.tsx`; okuma için mevcut `W/lib/sheet.ts:178` `readXlsx` kullanılır.
  - test: `W/pages/panel/pos/productImport.test.tsx`, `A/pos/catalog-import.spec.ts` (saf satır doğrulama), e2e `apps/api/test/pos-catalog-import.e2e-spec.ts`.
- Göç: gerekmiyor (aralık **20270301101400–20270301101499** ayrılmış).
- Büyüklük: orta (~600–800 satır + test).

### Ortak dosyalar (yalnız ekleme; kendi satırlarını bir arada tut)

| Dosya | P1 | P2 | P3 | P4 | P5 | Ne eklenir |
|---|---|---|---|---|---|---|
| `apps/api/prisma/schema.prisma` | ✔ | ✔ | — | ✔ | — | P1: `PosStockOut.reason`; P2: iki yeni model (ilişkisiz, PosPriceBatch gibi); P4: `PosOptionGroup.promptI18n/pausedAt`, `PosSetMenuSlot.promptI18n`. Farklı modeller, çakışma düşük. |
| `apps/api/src/pos/pos.parts.ts` | ✔ | ✔ | ✔ | — | ✔ | `POS_CONTROLLERS` / `POS_PROVIDERS` dizilerine yeni sınıflar (satır 65–66). **Aynı satırda birleşme çakışması beklenir**; dizinin sonuna, her paket kendi satırında ekler. |
| `apps/api/scripts/apply-app-role.js` | — | ✔ | — | — | — | İki yeni tablo için GRANT. |
| `apps/web/src/pages/pos/routes.tsx` | — | ✔ | — | — | — | Fiyat versiyonları listesi ve detayı (2 satır). |
| `apps/web/src/pages/panel/pos/posNav.tsx` | — | ✔ | — | — | — | "Fiyat versiyonları" bağlantısı (1 satır). |
| `apps/api/src/pos/catalog.service.ts` | — | ✔ | — | — | — | Yalnız P2: fiyat yazım noktasında taslak yönlendirmesi. |
| `apps/api/src/pos/floor-terminal.service.ts` | ✔ | — | — | — | — | Yalnız P1 (`stockOut` işlevi). Adisyon/salon ekipleri de bu dosyada olabilir: birleştirmede dikkat. |
| `apps/web/src/routes.tsx`, `PanelLayout.tsx`, `app.module.ts` | — | — | — | — | — | Hiçbir pakette gerekmiyor (menü rotaları `pages/pos/routes.tsx`, modüller `pos.parts.ts` üzerinden). |

Paketler arası dosya ayrımı: `PosCatalogPage.tsx`, `CatalogD1b.tsx`, `PosItemDetailPage.tsx` yalnız P3; `BulkPriceTab.tsx`, `catalog-tools.service.ts` yalnız P2; `ExcelPriceDialog.tsx` yalnız P5; seçenek dosyaları ve `option-defs.ts` yalnız P4; tükendi dosyaları yalnız P1.

### Çakışma riskleri
1. `pos.parts.ts` dört pakette aynı dizi satırına ekleme yapar: birleştirmede elle çözülecek (her paket diziyi yeni satıra bölerek eklerse kolaylaşır).
2. P2 ile P5 aynı akışa (Excel fiyat) dokunmaz: P5 yalnız yeni ürün içe aktarır; içe aktarılan ürünün ilk fiyatı taslağa değil doğrudan yazılır (yeni ürün, canlı fiyat yok). Bu karar P2'nin ayar açıklamasına yazılmalı.
3. P4 `option-defs.ts` (satış tanımı) değişikliği QR, adisyon ve paket servisi etkiler; e2e ile satılamama kuralı sınanmalı.
4. P1 `floor-terminal.service.ts` başka ekiplerin de çalışabileceği dosya.
5. Göç sırası: P1 (1010xx) → P2 (1011xx) → P4 (1013xx); hepsi bağımsız, sıra önemli değil.
