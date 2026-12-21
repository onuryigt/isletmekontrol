# d-stok — dil ikinci aşama raporu

Alan: `apps/web/src/pages/panel/stock/`, `purchasing/`, `production/` (45 kaynak dosya). Sözlük parçası: `stok`. Dal: `kardo/d-stok`.

## Sayılar

- Başlangıç: 2833 sarılmamış metin (`i18n-denetim --dosya`, 45 dosya).
- Bitiş: 0 sarılmamış metin. `stock/fixtures.ts` içindeki 26 satır test verisi olduğu için `// i18n-ignore: test verisi` ile işaretlendi.
- Parça: `stok` 1836 anahtar; `i18n-parca durum stok` → çevrilecek 0, her dilde eksik 0 (en, de, fr, es, ru, ar).
- `origin/kardo/ustunluk` üç kez birleştirildi (`tur`, `finans`, `panel3`, `genel`, `panel1` parçaları geldi); alana yeni dosya ya da metin girmedi. `tur` ile aynı anahtarlarda farklı çeviriler (en 11, de 16, fr 18, es 16 ve ru/ar'da birkaç) ilk parçadaki çeviriye eşitlendi (tur ile ~70, finans/panel3 ile 143, genel/panel1 ile 78 değer); i18n çelişki testi yeşil.

## Testler

- Web `tsc --noEmit`: 0 hata.
- `vitest run src/i18n` + stok, satın alma, üretim: 15 dosya, 144 test geçti, 0 başarısız.

## Yapılanlar (davranış değişmedi)

- Bölünmüş cümleler adlı yer tutuculu tek anahtara toplandı (`{n}`, `{miktar}`, `{urun}`, `{kisi}`, `{zaman}` vb.); araç yer tutucuları (`{v}`, `{fmtX}`) anlamlı adlara çevrildi.
- Türkçe harfsiz görünür metinler de (`Kapat`, `Hat yok`, tablo başlıkları, ay kısaltmaları, durum etiketleri) elle sarıldı.
- Modül düzeyi sabitler `tx()` ile işaretlendi, çizildikleri yerde `t()` ile çevrildi (sekme etiketleri, `ResponsiveTable` başlıkları, ay adları, durum metinleri).
- `toLocaleString('tr-TR')` / `Intl.*('tr-TR')` kullanan biçimler `currentLocale()`'a bağlandı (LotsExtras, CostsPage, RecipesPage, SuppliersTab, ProductTimelineChart). `toLocaleLowerCase('tr-TR')` aramaları olduğu gibi bırakıldı.
- Cümle içi kalın parça için `stock/common.tsx`'e küçük yardımcı eklendi: `BOLD_MARK` + `withBold(cümle, değer)`.
- SettingsPage: `{what} ekle` gibi tür adı yapıştıran kalıplar her tür için ayrı tam cümleye bölündü.
- Tarif sürüm etiketi `{n}. sürüm` tek anahtar oldu (önceden sayı + `. sürüm` yapıştırılıyordu).
- Koordinatör bulgusu üzerine ikinci elle tarama: `tx()`/lib sabitlerinin çizildiği yerler `t()` ile sarıldı: `ImportDialog` sütun eşleme başlıkları (`translate(c.header)`; d-finans'ın `PARTY_IMPORT_COLUMNS` başlıkları da bundan geçer), `LINE_STATUS_LABEL`, `SYNC_STATUS_LABEL`, `TRANSFER_STATUS_LABEL`, `INVOICE_KIND_LABEL`, `COUNT_STATUS_LABEL`, `DIFFERENCE_REASON_LABEL`, `REQUEST_STATUS_LABEL`, `PLAN_STATUS_LABEL`, `WORK_ORDER_STATUS_LABEL`, `FLAG_LABEL`, `EVENT_LABEL`, `RECALL_SOURCE_OPTIONS`, `DISPOSITION_OPTIONS`, `LOT_STATE_OPTIONS`, `ORDER_FILTERS`, `REQUEST_FILTERS`, `WEEKDAYS`, `PRODUCTION_TABS`, `WORK_ORDER_FILTERS`, `expiryText`, tarih aralığı ön ayarları ve tarif durum etiketi. Bu sabitlerin çoğu `lib/` içinde (d-lib); anahtarları d-lib parçasında çevrilmeli. Sunucudan gelen etiketler (`meta.adjustReasons`, `productTypes`, `unitFamilies`, hareket türleri) sarılmadı.
- Türkçe harfsiz görünür metin taraması (AST, `label`/`title`/`placeholder`/`helperText`/`aria-label`/JSX metni) yeniden koşuldu: CSS değerleri dışında bulgu kalmadı.

## Ortak dosyalar

- `kabuk.ts` ve başka ekiplerin parçalarına dokunulmadı.
- `lib/production.ts` (`STEP_ACTION_LABEL`) ve `lib/stock.ts` (`IMPORT_ACTION_LABEL`) d-lib'in dosyaları; değiştirilmedi, yalnız benim alanımdaki çizim yerinde `t(...)` ile sarıldı. Bu sabitlerin anahtarları d-lib parçasında çevrilmeli.

## Emin olunmayan çeviriler / terim önerileri

Sözlükte olmayan, ekip içinde tutarlı kullanılan terimler (sözlüğe eklenebilir):

| TR | en | de | fr | es | ru | ar |
|---|---|---|---|---|---|---|
| parti | batch | Charge | lot | lote | партия | دفعة |
| SKT | Exp. | MHD | DLC | Caduca | Годен до | تنتهي الصلاحية |
| iş emri | work order | Fertigungsauftrag | ordre de fabrication | orden de producción | производственное задание | أمر عمل |
| hat | line | Linie | ligne | línea | линия | خط |
| yarı mamul | semi-finished | Halbfertigprodukt | produit semi-fini | semielaborado | полуфабрикат | منتج نصف مصنّع |
| talep | request | Anforderung | demande | solicitud | заявка | طلب |
| sevk | dispatch | Versand | expédition | envío | отгрузка | شحن |
| karantina | quarantine | Sperre/gesperrt | quarantaine | cuarentena | карантин | الحجر |
| malzeme | ingredient | Zutat | ingrédient | ingrediente | ингредиент | مكوّن |

Gözden geçirilmesi önerilenler:

- `Tedarik eden` (talep akışında tedarik eden depo): en "Supplier", fr "Fournisseur" — tedarikçi firma ile karışabilir. de `Teslim deposu`/`Tedarik deposu` ikisi de "Lieferlager".
- `talep` Arapçada `طلب`, sipariş/adisyon ile aynı kelime; bazı yerlerde "طلب شراء/أمر شراء" ile ayrıldı.
- Almanca "Ürün talepleri" için kabuk.ts'teki karşılıkla (Anfrage?) "Anforderung" uyumu kontrol edilmeli.
- `Brüt kâr`: de "Rohgewinn", fr "Marge brute" (fr'de "Marj" ile benzer okunur).
- `Eksik çıkan` / `Fazla çıkan` (sayım sonucu), `Karşılama` (tedarikçi karnesi teslim oranı), `Kalem kapsaması {rateText}`, `Uyum puanı {score}`, `Kaydırma önerileri`, `Bana gelenler`, `Yaklaşan sayılır`: bağlam kısa, çeviriler makul ama kontrol edilmeli.
- `Aç` / `Açık`: ru/ar "aç (open)" olarak çevrildi; anahtar başka yerde aç/kapa düğmesi olarak kullanılıyorsa uymayabilir.
- `Son alışa göre {deger}%{miktar}`: `{deger}` işaret (+/boş), bazı dillerde `%` sona alındı.
- Ay kısaltmaları (Oca…Ara): ar'da kısaltma olmadığından tam ay adı; fr/de kısaltmalar eşit uzunlukta değil.
- `Stok koruması`, menü yolları (`Muhasebe › KDV raporları › Beyanname kilidi`, `Stok ▸ Reçeteler`): diğer ekiplerin menü çevirileriyle aynı olmalı.
- Arapça `{n} منتج` gibi sayılı kalıplar tekil isimle; arayüz için kabul edilebilir, dilbilgisi açısından ideal değil. Rusça sayılı kalıplar "Товаров: {n}" biçiminde çoğul sorunundan kaçınıyor.

## Bağlam gerek

`tur`, `finans`, `panel3`, `genel`, `panel1` (ve kabuk) parçalarında zaten çevrilmiş anahtarlar o çeviriyle alındı; stok sayfalarındaki anlam farklı. Kabuktaki bağlamlı anahtar desteği gelince ayrılmalı.

| Anahtar | Dosya | Stokta kastedilen anlam | Alınan çeviri (sorunlu diller) |
|---|---|---|---|
| `Hedef` | stock/TransfersPage.tsx | transferin varış deposu | fr "Objectif", es "Objetivo" (hedef/amaç) |
| `Kart` | stock/BranchLevelsEditor.tsx | ürün kartındaki değer (kaynak) | fr "Carte", es "Tarjeta" |
| `İptal` | purchasing/OrderDetail.tsx, stock/TransfersPage.tsx | durum/eylem "iptal edildi/iptal et" | fr "Annulation", es "Anulación" (isim) |
| `Teslim` | purchasing/OrderDetail.tsx, stock/TransferShipping.tsx | teslim alınan miktar (sütun) | de "Übergabe", fr "Remise" |
| `Puan` | purchasing/SuppliersTab.tsx | tedarikçi değerlendirme puanı | en/fr "Points" (sadakat puanı) |
| `İşlem` | stock/RecipesPage.tsx, stock/LevelsPage.tsx, purchasing/SuppliersTab.tsx, production/Setup.tsx, production/Recipes.tsx | eylem/işlemler sütunu | en "Transaction", de "Vorgang" |
| `Önerilen` | stock/CrossBranchCriticalView.tsx | önerilen sipariş/transfer miktarı | en "Recommended" (uyar ama "Suggested" daha yakın) |
| `Kalan` | stock/LotsPage.tsx, purchasing/OrderDetail.tsx | kalan miktar | es "Restante", de "Verbleibend" (kabul edilebilir) |
| `Açılış` | stock/ConsumptionPage.tsx, stock/LotsPage.tsx | açılış stoku (dönem başı miktar) | de "Eröffnung" (Anfangsbestand olmalı) |
| `Bakiye` | stock/MovementsPage.tsx, stock/ProductTimelineChart.tsx | stok bakiyesi (miktar) | de "Saldo" (parasal bakiye; Bestand olmalı) |
| `Giren` | stock/ProductCostTab.tsx | stoğa giren miktar | fr/es "Entrées/Entradas" (kabul edilebilir) |
| `Durum` | stok/satın alma/üretim sayfalarının çoğu | kayıt durumu | fr "Statut" (uygun) |
| `Geri al` / `Geri alındı` | ProductsPage, SettingsPage, RecipesPage, WorkOrders, OrderDetail … | ters kayıtla geri alma (iptal hareketi) | en "Undone", es "Deshacer/Deshecho" (ters kayıt değil, geri al düğmesi anlamı) |
| `Yeni talep` | purchasing/RequestsTab.tsx, stock/ProductRequestsPage.tsx | satın alma / ürün talebi | de "Neue Anfrage" (stokta "Anforderung" kullanıldı) |
| `Parti` | stock/LotsPage.tsx, stock/LotSelect.tsx, production/WorkOrders.tsx | üretim/alış partisi (lot) | de "Stapel" (finans'tan; "Charge" olmalı) |
| `Kapananlar` | stock/LotsPage.tsx | kapatılmış geri çağırma kayıtları | en "Settled", fr "Soldés", es "Cancelados" (ödeme kapanışı anlamı) |
| `Gelen` | stock/TransfersPage.tsx, stock/TransferShipping.tsx | depoya gelen transfer | en/fr/es "Incoming/Entrant/Entrante" (kabul edilebilir) |
| `Giriş` | stock/EntriesPage.tsx, stock/ProductTimelineChart.tsx | stok girişi (mal kabul) | en "In", de "Eingang" |
| `Adet` | stock/SaleDeductionPage.tsx | satılan adet (sayı) | fr "Quantité", es "Cantidad" (uygun) |
| `Önceki` | stock/common.tsx, stock/ProductCostTab.tsx, stock/CountsPage.tsx | önceki sayım/fiyat değeri | de "Zurück" (gezinme düğmesi anlamı) |
| `Beklenen` | stock/CountsPage.tsx | sayımda beklenen (kayıtlı) miktar | es "Previsto" (uygun) |
| `Günlük süre` | production/Setup.tsx | hattın günlük çalışma süresi | uygun |
| `Eksik` | CrossBranchCriticalView, TransferShipping, ProductRequestsPage, Plans, parts | eksik miktar | en "Missing", de "Fehlt" (sütunda "Fehlmenge" daha doğru) |
| `Talep` / `Talebi gönder` | stock/ProductRequestsPage.tsx, purchasing/RequestsTab.tsx | ürün / satın alma talebi | de "Anfrage" (genel'den; stokta diğer yerler "Anforderung") |
| `Teslim al` | purchasing/ReceiveTab.tsx, stock/TransferShipping.tsx | malı teslim almak | de "Übernehmen" |
| `Eksi bakiye` | stock sayfaları | eksi stok miktarı | de "Negativer Saldo" (parasal; "Negativer Bestand" olmalı) |
| `Açan` / `Açan:` | stock/LotsPage.tsx | geri çağırmayı açan kişi | de "Geöffnet von" |
| `İptal edilen` | stock/TransfersPage.tsx, purchasing | iptal edilmiş belge | en "Voided" (uygun) |

## Yapılmayanlar

- Yok (alan içinde). d-lib sabitlerinin çevirisi d-lib'e kalır.
