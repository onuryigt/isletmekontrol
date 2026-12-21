# u-menu: menü yönetimi (üstünlük turu)

Kaynak: `denetim3-d.md` "Eşit kalan satırlar" (M1, M6, M7, M10, M12, M15, M16, M20, M23). Kardo'ya girilmedi. Göç: `20270301168000_menu_ustunluk` (yeni tablo yok; üç tabloya sütun ve bir SECURITY DEFINER fonksiyon).

| Kardo sayfası | Kardo'da daha iyi olan | Bizde durum (önce) | Yapılan (dosya) | Sonuç |
|---|---|---|---|---|
| M1 Menü Yönetimi › POS sekmesi | Şube seçerek o şubenin satış ekranını görme | Şube seçici vardı ama görünüm panel kataloğundan istemcide hesaplanıyordu: tükendi işaretleri, kanal fiyatı, yayınlanmış versiyon, günlük sınır yoktu | Görünüm kipinde sunucunun o şubenin kasasına gönderdiği paketin kendisi gösterilir (`GET /pos/menu/preview?branchId&channel`; `terminalPackage` ön izleme kipinde, kasa kaydı değişmez). Kanal seçici (kasa, masa, paket, QR), "N ürün bu şubede tükendi". Sunucu kuralı: POS_MANAGE + şubeyi kapsama (başka şube 403), kanal listesi doğrulanır. `api/src/pos/menu-insights.{service,controller}.ts`, `catalog.service.ts` (`terminalPackage` `preview`), `web/.../PosPreviewTab.tsx` | **Biz** |
| M6 Menü Yönetimi › dışa aktarma | Dışa aktarılan dosyayı değiştirip geri yükleme | Fiyat listesi Kimlik'le önizlemeli geri yükleniyordu (**zaten vardı**); dışa aktarılan katalogdaki şube fiyatı / "satışta" sütunları geri okunmuyordu | Katalog dosyası aynen yüklenebilir: `<Şube> fiyatı (TL)` ve `<Şube> satışta` (Evet/Hayır) sütunları okunur, ön izlemede satır başına şube değişikliği ("Kadıköy: merkez fiyatı → 95,00 · satışa kapanır"); boş şube fiyatı şubeye özel fiyatı kaldırır. Sunucu kuralı: şube işletmenin ve kullanıcının kapsamında olmalı, okunamayan hücre ve ileri tarihli uygulamada şube sütunu satır hatası; uygulama mevcut şube fiyatı yolundan (`applyBranchPrice`: fiyat versiyonu açıksa taslak, fiyat geçmişi, denetim kaydı) geçer, kasalara menü olayı gider. Yönetilmeyen şube sütunları istemcide atlanır ve söylenir. `api/src/pos/catalog-tools.service.ts`, `pos.dto.ts`, `catalog.service.ts`, `web/.../ExcelPriceDialog.tsx`, `web/src/lib/posCatalog.ts`, `posMenuUstun.ts` | **Biz** |
| M7 Ürün ayrıntısı | Ürün kartında şube bazında satış durumu ve fiyat | Ürün kartında şube fiyatları penceresi vardı, tek bakışta özet yoktu | Ürün kartında "Şubelerde" özeti: kaç şubede özel fiyat, satışa kapalı, tükendi ve şubeler arası açıklık; farklıysa şube şube fiyat/durum (tükendi üstü çizili). Birden çok şube varsa görünür. Kaynak `GET /pos/menu/branch-matrix?businessId&itemId` (yalnız kullanıcının kapsadığı şubeler). `web/.../BranchMatrix.tsx` (`ItemBranchSummary`), `PosItemDetailPage.tsx` | **Biz** |
| M10 QR/kiosk görünürlüğü | Kategoriye saat aralığı | Kategoride yalnız QR/kiosk aç-kapa vardı | Kategori penceresinde "Görünme başlangıcı/bitişi" (ikisi birlikte; gece yarısını aşabilir). Aralık dışında QR/kiosk/uygulama menüsünde kategorinin ürünleri "şu saatlerde" bilgisiyle görünür, sepete eklenirse sunucu 400 döner (alt kategori üstünün aralığına uyar; işletme saat dilimi). Katalogda "QR 07:00–11:00" rozeti. `api/src/pos/qr/visibility.ts` (`categoryClosedText`), `qr/qr.service.ts`, `qr/cart.ts`, `catalog.service.ts` (`categoryWindowInput`), `pos.dto.ts`, `web/.../PosCatalogPage.tsx`, `CatalogExtras.tsx` | **Biz** |
| M12 Etiket | Fiyatı değişen ürünlerin yeniden basılacak etiket listesi | **Zaten vardı**: `GET /pos/labels/changed` ve etiket sayfasında "Fiyatı değişenleri seç" | Fiyat versiyonu yayınlanınca versiyon sayfasında "N ürünün rafta eski fiyatlı etiketi var" uyarısı ve etiket sayfasına bağlantı (son basılan etiket fiyatı ≠ geçerli fiyat, şube bazında). `menu-insights.service.ts` (`reach.relabel`), `web/.../VersionReachCard.tsx` | **Biz** |
| M15 Fiyat Versiyonları | Yayından sonra şube/kasa bazında "ulaştı" | Yayın durumu vardı, kasaya ulaşma yoktu | Kasa satış paketini çektiğinde sunucu paket sürümünü ve zamanını kasaya yazar (`pos_terminals.catalog_version`, `catalog_fetched_at`; 60 sn'de bir, sürüm değişince hemen). Yayınlanmış versiyon sayfasında şube şube, kasa kasa "Ulaştı / Bekliyor / Kasa çevrimdışı olabilir" (15 dk sessiz) ve "N/M kasa yeni fiyatları aldı". `GET /pos/price-versions/:id/reach` (kapsam dışı şubeler görünmez). `catalog.service.ts`, `menu-insights.service.ts`, `web/.../VersionReachCard.tsx`, `PosPriceVersionDetail.tsx` | **Biz** |
| M16 Ürün Opsiyonları | Opsiyon başına satış adedi ve ciro | Satış raporlarında seçim grubu raporu vardı; tanım sayfasında yoktu | Seçim grubu sayfasında "Seçenek satışları": 7/30/90 gün, seçenek başına adet, ek tutar ve grup içi pay çubuğu (ödenmiş adisyonlar, kaldırılan satır sayılmaz, kapsanan şubeler). `GET /pos/options/sales?businessId&days`. `menu-insights.service.ts` (`optionSales`), `web/.../OptionDetailPages.tsx` (`OptionSalesCard`) | **Biz** |
| M20 Ürün Satış Durumu | Tükendi kaydına "şu saatte / yarın kendiliğinden aç" | Elle açma | Kapatma penceresinde "Kendiliğinden satışa aç: Bugün / Yarın + saat" (şube saat dilimi; geçmiş saat 400, yalnız kapatırken). İşarette "Kendiliğinden açılır: yarın 06:00". Zamanı gelen işaret kasa paketi, panel listesi ve pano okunurken hemen kalkar; ayrıca zamanlayıcı bütün hesaplarda kaldırır ve kasalara menü olayı yollar. Denetim kaydı `pos.stock_back` (`from: schedule`). Yeniden işaretlemede açılış zamanı korunur. `api/src/pos/stock-out-reopen.ts`, `stock-out-reopen.scheduler.ts`, `stock-out-admin.service.ts`, `pos3.dto.ts`, göç (`pos_stock_outs.reopen_at`, `pos_stock_out_reopen_account_ids()`), `scripts/apply-app-role.js`, `web/.../PosStockOutsPage.tsx` | **Biz** |
| M23 Şube geçersiz kılma | Şubeler arası fiyat farkı tablosu | Şube fiyatı ürün ürün giriliyordu, karşılaştırma tablosu yoktu | Katalogda "Şube fiyatları" sekmesi: ürün × şube tablosu (şubeye özel fiyat kalın, merkezden %10 ve üstü sapma vurgulu, tükendi üstü çizili, kapalı), açıklık sütunu, süzgeçler (şubelerde farklı / %10 üstü sapma / bir şubede kapalı-tükendi / tümü), arama; dar ekranda ürün başına kart (`ResponsiveTable`). Sunucu: kanal fiyatı hariç geçerli şube fiyatı, sapma on binde, yalnız kapsanan şubeler. `menu-insights.service.ts` (`matrix`), `web/.../BranchMatrix.tsx` (`BranchPriceMatrix`), `PosCatalogPage.tsx` | **Biz** |

## Yapılmayanlar

- M1: ön izlemede tek tek kasa seçimi yok (aynı şubenin kasaları aynı paketi alır; kanal seçici var).
- M20: satış ekranından (kasadan) tükendi işaretlenirken açılış saati seçilemiyor; panelden konur, kasadan yeniden işaretleme var olan zamanı korur.
- M15: "ulaştı" kasanın paketi çektiği anı ölçer; kasanın ekranı yenilediğini ayrıca doğrulamaz.
- Yeni sayfa ya da menü satırı eklenmedi (hepsi var olan sayfaların içinde); bu yüzden tur ve çeviri eklenmedi. Yeni metinler sayfa gövdesinde Türkçe.

## Sınama

- Sunucu ve web tip denetimi: temiz (ortak dal birleştirildikten sonra).
- Sunucu birim: yeni `src/pos/menu-ustun.spec.ts` (kategori aralığı, gece yarısı, açılış anı, ulaşma durumu, sapma, Evet/Hayır). Sayılar teslim mesajında.
- Veritabanı (PG 54478): yeni `test/pos-menu-ustun.e2e-spec.ts` (10 test: M20 ×3, M10, M1, M7/M23, M15/M12, M16, M6 ×2) ve etkilenen `rls-coverage`, `kiosk`, `pos-catalog*`, `pos-price-version*`, `pos-qr-menu-extras`, `pos-stock-out*`.
- Web: yeni `src/lib/posMenuUstun.test.ts` (9 test), `posStockOuts.test.tsx` (+1: yarın saatiyle açılış); `src/pages/panel/pos`, `src/lib` (rehber dahil), `src/design/design.test.tsx`, `src/pages/panel/kabuk2.test.tsx`, `src/i18n`.

## Canlıya geçiş

- Göç: `20270301168000_menu_ustunluk`.
- Rol betiği: `apps/api/scripts/apply-app-role.js` yeniden çalıştırılmalı (`pos_stock_out_reopen_account_ids()` için EXECUTE yetkisi).
- Ortam değişkeni: `POS_STOCK_OUT_REOPEN_INTERVAL_MINUTES=1` (önerilen). Konmazsa zamanlayıcı kapalı kalır; işaretler yine kasa paketi ve panel okunurken zamanında kalkar.

## Bizde zaten daha iyi olanlar

- M6: Kimlik'le eşleme, önizleme, ileri tarihli uygulama, fiyat versiyonu taslağı ve tek adımda geri alma zaten vardı.
- M12: fiyatı değişen etiketleri seçme zaten vardı.
