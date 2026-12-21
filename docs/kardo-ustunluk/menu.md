# Kardo üstünlük turu: Menü yönetimi

Dal: `kardo/u-menu` · Göç aralığı: 20270301101000–20270301101999 · Veritabanlı test kapısı: 54401

Ayrıntılı Kardo incelemesi: `menu-kardo-inceleme.md` (beş sayfa da açıldı, hiçbir şey kaydedilmedi). Madde madde kıyas ve kanıt (dosya:satır): `menu-fark.md` (95 madde).

Özet: 95 maddenin 62'si başlangıçta bizde zaten eşit ya da daha iyiydi. Kardo'nun daha iyi olduğu 33 maddeden **23'ü kapatıldı**, 10'u gerekçeyle yapılmadı (aşağıda).

| Kardo sayfası | Kardo'da daha iyi olan | Bizde durum (önce) | Yapılan (dosya) | Sonuç: kim iyi |
|---|---|---|---|---|
| Ürün Satış Durumu | T4 Kapatma sebebi | Sebep yoktu | `pos_stock_outs.reason` + CHECK (göç `20270301101000_pos_stock_out_reason`), `A/pos/stock-out-reasons.ts`, satış ekranı `StockOutDialog.tsx` sebep seçimi. Sebep isteğe bağlı, yeniden işaretlemede korunur | Biz (sebep satış ekranından da girilir; kalan adet sayacı ve Z'de isteğe bağlı sıfırlama zaten bizde) |
| Ürün Satış Durumu | T1 Panelden bütün katalogda kapat/aç, Ürünler/Seçenekler sekmeleri | Panel yalnız kapalıları listeleyip açabiliyordu | `A/pos/stock-out-panel.controller.ts` (`GET /pos/branch-stock-outs/board`, `PUT /pos/branch-stock-outs`), `stock-out-admin.service.ts`, `W/pages/panel/pos/PosStockOutsPage.tsx` yeniden | Eşit+ |
| Ürün Satış Durumu | T2 Arama ve "yalnız kapalılar" | Yoktu | `PosStockOutsPage.tsx` | Eşit |
| Ürün Satış Durumu | T3 Kategori yolu başlıkları | Panelde yoktu | `PosStockOutsPage.tsx` | Eşit |
| Ürün Satış Durumu | T5 Merkez özeti (şubeler, sebebe göre) | Tek şube | `GET /pos/stock-outs/summary` (yetkili şubelerle sınırlı), "Bütün şubeler" görünümü | Biz (şube + sebep kırılımı birlikte) |
| Ürün Satış Durumu | T10 Boş/hata durumları | Yalnız "liste boş" | `PosStockOutsPage.tsx` | Eşit |
| Fiyat Versiyonları | F1 Versiyonlu yayın ayarı | Yoktu | `pos_settings.price_versioning` (göç `20270301101110_pos_price_versioning_setting`) | Eşit |
| Fiyat Versiyonları | F2 Fiyat girişleri tek açık taslakta birikir | Yoktu | `A/pos/price-versions.service.ts`; `catalog.service.ts` (ürün ve şube fiyatı), `catalog-tools.service.ts` (toplu ve Excel) taslağa yönlenir; göç `20270301101100_pos_price_versions` (2 tablo, RLS, işletme başına tek taslak dizini) | Eşit |
| Fiyat Versiyonları | F3 Versiyon listesi ve durum süzgeci | Yoktu | `W/pages/panel/pos/PosPriceVersionsPage.tsx`, `PosPriceVersionDetail.tsx`, menüde "Fiyat versiyonları" | Biz ("yayınlanıyor" ara durumu yok: yayın tek işlemde ya hep ya hiç) |
| Fiyat Versiyonları | F4 Şimdi ya da zamanlanmış yayın | İleri tarihli fiyat vardı, taslak yoktu | `price-versions.service.ts` (en çok 90 gün; mevcut `PosMenuPriceSchedule` ile) | Eşit |
| Fiyat Versiyonları | F5 Etki analizi | Yoktu | `A/pos/price-version-impact.ts` (son satışlarla ciro etkisi) | Eşit |
| Fiyat Versiyonları | F6 Büyük değişiklik / başka şube uyarıları | Yoktu | `price-version-impact.ts`, detay ekranı | Eşit |
| Fiyat Versiyonları | F7 Zamanlamayı kaldır, taslağı at, kalem sil/ara | Kısmi | `price-versions.controller.ts` | Eşit |
| Fiyat Versiyonları | (bildirim) Taslağa yazıldığını kullanıcıya söyleme | — | Ürün penceresi, şube fiyatı satırı ve Excel penceresinde bilgi (`PosCatalogPage.tsx`, `ExcelPriceDialog.tsx`), toplu fiyatta bant (`BulkPriceTab.tsx`) | Biz (Kardo'da her ekranda görülmedi) |
| Menü Yönetimi | M42 Toplu seçim: taşı / arşivle / arşivden çıkar | Çoklu seçim yoktu | `A/pos/catalog-bulk.{service,controller,dto}.ts`, `PosCatalogPage.tsx`, `W/lib/posCatalogBulk.ts`; en çok 500 ürün, onay + 8 sn "Geri al", çakışan kod/barkodlu ürünler atlanıp nedeniyle listelenir | Biz (geri al ve çakışma açıklaması) |
| Menü Yönetimi | M47 Başlıkta sayaç | Yoktu | `PosCatalogPage.tsx` "Satış kataloğu (N)" | Eşit |
| Menü Yönetimi | M32 Günlük limit panelden | Yalnız satış ekranında | `A/pos/daily-limits.service.ts`, `PosItemDetailPage.tsx` kartı (şube başına 7 gün, "her güne uygula", bugün kalan) | Biz (gün bazında ve şube bazında) |
| Menü Yönetimi | M20 Ürün formunda rapor grubu | Yalnız rapor kategorisi | `PosItemDetailPage.tsx` "Rapor grupları" kartı (mevcut uçlarla) | Eşit |
| Menü Yönetimi | M6 Excel ile yeni ürün içe aktarma | Yoktu | `A/pos/catalog-import.service.ts` (`POST /pos/menu/items-import`, ön izleme, satır no + neden, kategoriye adla bağlama/oluşturma, barkod tekilliği, işletme kilidi), `W/pages/panel/pos/ProductImportStep.tsx`, örnek dosya | Biz (ön izleme ve satır bazlı hata) |
| Menü Yönetimi | M3 Tam katalog dışa aktarma | Yalnız fiyat listesi | `A/pos/catalog-export.service.ts` (`GET /pos/menu/export`, xlsx/csv; kategori ağacı, barkodlar, şube ve kanal fiyatları, seçim grupları) | Biz |
| Ürün Opsiyonları | O8 Soru metni çevirisi | Yalnız ad çevirisi | `prompt_i18n` (göç `20270301101300_pos_option_prompt_i18n_pause`), `options.service.ts`, `option-defs.ts`, `optionEditors.tsx`; satış ekranı seçilen dilde gösterir | Eşit |
| Ürün Opsiyonları | O11 Grubu arşivlemeden geçici kapatma | Yoktu | `POST /pos/option-groups/:id/pause|resume`, `selection.ts` (`POS_OPTION_PAUSED`), etkiyi anlatan onay, liste rozeti | Biz (zorunlu grup kapanınca ürünün satılamayacağı açıkça söylenir ve satış/QR'de engellenir) |
| Menü Slotları | S3 Açıklama (soru) çevirisi | Yalnız ad | Aynı göç, `pos_set_menu_slots.prompt_i18n` | Eşit |

## Yapılmayanlar

| Madde | Neden |
|---|---|
| M11 Sınırsız derinlikte kategori ağacı | İki seviye satış ekranında yeterli; ağaç modeli satış ekranı, QR ve raporlarda geniş değişiklik ister. |
| M22 Kategori düzeyinde QR/kiosk görünürlüğü | QR ekibinin dosyaları; ürün bazında gizleme bizde zaten var. QR ekibine devir. |
| M23 Varsayılan servis sırası | Uygulaması adisyon servisinde; adisyon ekibine devir. |
| M26 "Konaklama" ürün tipi | Otel işletmesi hedeflenmiyor. |
| M31 Katalogda açıklama/alerjen | QR ürün ayarında zaten var; katalog modeline taşımak QR veri modelini değiştirir. |
| M33 Favori ürün | Kardo'nun formunda da görünmüyor; satış ekranında hızlı erişim bizde var. |
| M38 Sürümlü reçete | Stok/reçete ekibinin alanı. |
| M40 Ayrı kiosk görseli | Bizde kiosk kanalı yok. |
| M46 Demo veriyi silme | Kurulum alanı. |
| O16 Seçim grubunu kategoriden doldurma | Menü bölümünde var; seçeneklerde kullanımı nadir. |
| F11 Versiyon kaleminde paket servis fiyatı | Kanal fiyatının zamanlayıcısı yok; `price-schedule.ts` değişikliği ister. Kanal fiyatı şimdilik hemen geçer. |
| T kalan adet panelden | Uç değeri kabul ediyor; sayaç satış ekranında kalıyor (bilinçli sadelik). |

Ek kararlar ("sormadan yap"): içe aktarılan yeni ürünün ilk fiyatı, KDV ve satış durumu taslağa değil doğrudan yazılır (yalnız mevcut ürünün fiyat değişikliği versiyonlanır). Versiyon açıkken toplu/Excel fiyatta ileri tarih seçilemez (400 `POS_VERSION_DATE`); tarih versiyonda seçilir. Panelden günlük sınırı, o şubede katalog düzenleme ya da tükendi yetkisi olan yazar. Yetkisiz işletmeye toplu/ içe aktarma istekleri 404 döner (mevcut fiyat içe aktarma davranışıyla aynı).

## Sınama

Hepsi `kardo/u-menu` çalışma kopyasında, son commit'ten önce, ortak sıra (`agir.sh`) ile koşuldu:

- `apps/api`: `npx tsc --noEmit -p tsconfig.json` → hata yok (çıkış 0)
- `apps/web`: `npx tsc --noEmit -p tsconfig.json` → hata yok (çıkış 0)
- Web vitest, 13 dosya (`posCatalogExtras`, `posCatalogBulk`, `posCatalogD1b`, `posPriceVersions`, `posPanel`, `posStockOuts`, `posOptionsP4`, `posOptionsD1c`, `posOptions`, `productImport`, `PosSalonExtras`, `PosTables`, `PosScreenD1c`) → 221/221 geçti
- API birim (jest unit), 8 dosya (`stock-out-reasons`, `price-version-impact`, `selection-p4`, `catalog-import`, `d1a`, `qr/menu`, `option-recipes`, `price-plan`) → 42/42 geçti
- Veritabanlı (PG_PORT=54401), 15 dosya: yeni `pos-stock-out-panel`, `pos-price-versions`, `pos-catalog-bulk`, `pos-option-pause`, `pos-catalog-import` ve gerileme için `pos-catalog`, `pos-catalog-d1b`, `pos-catalog-extras`, `pos-catalog-e09`, `pos-options`, `pos-options-d1c`, `pos-options-extras`, `pos-stock-out`, `pos-salon-extras`, `pos-qr-order` → 112/112 geçti
- Tarayıcıda gözle bakılmadı (makine dar); davranış testlerle sınandı.

## Bizde zaten daha iyi olanlar (kısa)

Kasalara otomatik katalog yayını (ETag + menü olayı; Kardo'da elle "kasalara aktar"), toplu fiyat ve Excel fiyatta ön izleme / ileri tarih / geri alma, barkod etiketlerinde adet ve KG birim fiyatı, satış ekranı görünümü, kopyala/arşiv + geri al, liste ve kartta marj/maliyet, kim-neden kayıtlı fiyat geçmişi, koşullu soru ve "bu üründe gizle", porsiyon barkodu, set menüde alternatif slot grubu ve varsayılan bileşen, menü bölümünü geçici kapatma, tükendide kalan adet sayacı ve Z'de isteğe bağlı sıfırlama.

## Yönetici için riskler

- Çakışma beklenen ortak dosyalar: `apps/api/src/pos/pos.parts.ts` (dosya sonuna P1/P2/P3/P5 blokları), `schema.prisma` (`PosStockOut.reason`, `PosSettings.priceVersioning`, iki yeni model, `PosOptionGroup.promptI18n/pausedAt`, `PosSetMenuSlot.promptI18n`), `apps/api/src/audit/audit.ts` (yeni eylemler), `catalog.service.ts`, `floor-terminal.service.ts`, `selection.ts`, `qr/qr.service.ts`, `apps/web/src/pages/pos/SaleScreen.tsx`, `posApi.ts`, `lib/pos.ts`.
- Göçler: `20270301101000_pos_stock_out_reason`, `20270301101100_pos_price_versions`, `20270301101110_pos_price_versioning_setting`, `20270301101300_pos_option_prompt_i18n_pause`. Yeni tablolar mevcut "ALL TABLES" GRANT'ı ile kapsanıyor; `apply-app-role.js` değişmedi.
- Commit'ler paket paket; ortak dosya satırları son commit'te. Ara commit'ler tek başına derlenmeyebilir, dal ucu derlenir ve testler geçer.
- QR misafir sayfası yeni `promptI18n` alanını henüz göstermiyor (veri gidiyor; gösterim QR ekibinin dosyası).
