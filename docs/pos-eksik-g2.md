# POS kalan işler · G2

## Uygulama planı

1. A04 · A·P-58/56, /57 için S barkodu ve boş alan uyarısı. A·P-60/15, /16 için boş seçim ve işletme KDV oranları. A·P-61/06, /07 için fiyat dosyasında 25 MB ve kategori araması. B·P68/29, /31 için X ile çıkarma ve kayıt bildirimi.
2. A05 · D·P3/19–21 için onaylı silme ve başlık sırası. /23–29 için ay, gün, saat, dakika, Şimdi, Bugün, Temizle ve bitiş sınırı. D·P4/01–02 için ayrı ayrıntı ve koşullar kartı.
3. A05 · D·P5/01–06, /20–23 için Happy Hour listesi, boş durum, ekleme ve düzenleme, indirim ve günler, başlık ve tarih sırası, onaylı silme. D·P6/01–06, /18–21, /23–25 için süreli indirim listesi, boş durum, ekleme ve düzenleme, dönem ve hedef rozetleri, başlık ve dönem sırası, onaylı silme ve üç tarih kısayolu. D·P7/12–13 için ad ve tür sırası.
4. A03 · A·P-58/45, /51 için mg ve mm, özel birim çakışmaları. X-24/16–19 için ürün tipi ve reçete, seçenek, opsiyon boş durumları.
5. Satırları birim, bileşen ve e2e testleriyle doğrula. Fiyatlama ve rapor hesaplarını koru.

## Satır karşılıkları

A04, A05 ve A03 toplam 51 satır. Aşağıdaki dosya adlarında POS sunucu kökü `apps/api/src/pos/`, panel kökü `apps/web/src/pages/panel/pos/`. Stok için bu dizinlerin `stock/` kardeşleri kullanılır. Testler aynı dizinlerde, uçtan uca testler `apps/api/test/` altında.

### A04 · Katalog ve fiyat

| Kimlik | Sonuç | Dosya ve doğrulama |
| --- | --- | --- |
| A·P-58/56 | S ve dokuz rakam, baştaki sıfırlar dahil. Mevcut EAN-13 ve Ctrl+B korunur. İki biçim de aynı işletmede ürün, ek ve porsiyon barkodlarıyla karşılaştırılır. | `catalog-extras.ts`, `catalog-tools.service.ts`, `catalog-tools.controller.ts`, `pos.dto.ts`, `CatalogExtras.tsx` · `catalog-extras.spec.ts`, `posCatalogD1b.test.tsx` |
| A·P-58/57 | Kartta boş ek satır veya silinmiş asıl değer hatayı gösterir. Asıl barkodu bilerek kaldırmak ayrı seçimdir. Ürün formunda da boş ek satır kaydedilmez. | `PosItemDetailPage.tsx`, `PosCatalogPage.tsx` · `posCatalogD1b.test.tsx`, `pos-catalog-extras.e2e-spec.ts` |
| A·P-60/15 | Kategoriye KDV listesindeki boş seçime dönülünce Uygula kapanır. %0 ayrı bir seçimdir. | `BulkPriceTab.tsx` · `posCatalogExtras.test.tsx` |
| A·P-60/16 | İşletmenin KDV grupları, arşivsiz ürünlerdeki özel oranlar ve hazır oranlar tekilleştirilip kategori ve ürün satırlarında sunulur. Mali gruba bağlı satırlar kilitli kalır. | `BulkPriceTab.tsx` · `posCatalogExtras.test.tsx` |
| A·P-61/06 | Fiyat aktarımında 25 MB dahil, üstü reddedilir. Diğer dosyalarda 15 MB ve fiyat aktarımında 5.000 satır sınırı sürer. | `ExcelPriceDialog.tsx`, `apps/web/src/lib/sheet.ts` · `sheet.test.ts`, `posCatalogExtras.test.tsx` |
| A·P-61/07 | Kategori ve alt kategori adıyla arama. İndirme isteği seçilen kimliği taşır. | `ExcelPriceDialog.tsx` · `posCatalogExtras.test.tsx` |
| B·P68/29 | Zaten var. X ile çıkarılan bileşen yeniden seçilebilir. | `optionEditors.tsx:722` · `posOptions.test.tsx` |
| B·P68/31 | Liste ve bölüm ayrıntısında başarılı kayıttan sonra bildirim. | `PosOptionsPage.tsx`, `OptionDetailPages.tsx` · `posOptions.test.tsx` |

### A05 · Kampanya ve indirim

Tüm satırların bileşen testi `posPromos.test.tsx` içinde, D·P7 için `posOps.test.tsx` içinde. Türün ve silmenin API testleri `promo-admin.spec.ts` ve `pos-promotions.e2e-spec.ts` içinde.

| Kimlik | Sonuç | Dosya |
| --- | --- | --- |
| D·P3/19, D·P3/20 | Kalıcı silme ve adı gösteren onay. POS_MANAGE ve işletme yetkisi aranır. Açık adisyonda seçili veya uygulanmışsa 409 döner. Geçmiş kalemler ve adisyon notları korunur. | `PosPromotionsPage.tsx`, `promo.controller.ts`, `promo-admin.ts`, `apps/api/src/audit/audit.ts` |
| D·P3/21 | Başlığa göre iki yönde Türkçe sıralama. | `PosPromotionsPage.tsx` |
| D·P3/23, D·P3/24, D·P3/25 | Başlangıç ve bitiş takviminde ay değiştirme, gün seçme, 24 saat ve dakika seçimi. | `PromotionEditor.tsx`, `PromotionCalendar.tsx` |
| D·P3/26, D·P3/27, D·P3/28, D·P3/29 | Şimdi işletme saatini, Bugün yalnız günü alır. Temizle gün ve saati siler. Bitişte başlangıçtan önceki günler kapalıdır. Başlangıç yoksa alt sınır bugündür. | `PromotionCalendar.tsx`, `apps/web/src/lib/posPromos.ts` |
| D·P4/01, D·P4/02 | Adresle açılabilen ayrı görünüm ve koşullar kartı. Birincil ve ikincil seçimler, adet, etki, dönem, şube, öncelik, birlikte uygulama ve kullanım özeti. | `PosPromotionsPage.tsx` |
| D·P5/01, D·P5/02, D·P5/03, D·P5/04 | Happy Hour listesi ve boş durumu, programa hazır ekleme, türü koruyan düzenleme. | `PosPromotionsPage.tsx`, `PromotionEditor.tsx`, `apps/web/src/lib/posPromos.ts`, `ops.dto.ts`, `promo-admin.ts` |
| D·P5/05, D·P5/06 | İndirim rozeti ve programdaki günlerin ayrı rozetleri. | `PosPromotionsPage.tsx` |
| D·P5/20, D·P5/21 | Başlık ve başlangıç tarihi sırası, eşit başlangıçta bitişe bakılır. | `PosPromotionsPage.tsx` |
| D·P5/22, D·P5/23 | Happy Hour kaydını onayla kalıcı silme. | `PosPromotionsPage.tsx`, `promo.controller.ts`, `promo-admin.ts` |
| D·P6/01, D·P6/02, D·P6/03, D·P6/04 | Süreli indirim listesi ve boş durumu, işletme gününden başlayan haftalık taslak ve düzenleme. | `PosPromotionsPage.tsx`, `PromotionEditor.tsx`, `apps/web/src/lib/posPromos.ts`, `ops.dto.ts`, `promo-admin.ts` |
| D·P6/05, D·P6/06 | Sunucunun biçimlediği dönem, ürün ve kategori sayısı rozetleri. | `PosPromotionsPage.tsx` |
| D·P6/18, D·P6/19 | Başlık ve dönem sırası. | `PosPromotionsPage.tsx` |
| D·P6/20, D·P6/21 | Süreli indirimi onayla kalıcı silme. | `PosPromotionsPage.tsx`, `promo.controller.ts`, `promo-admin.ts` |
| D·P6/23, D·P6/24, D·P6/25 | Şimdi, Bugün ve Temizle kısayolları. | `PromotionCalendar.tsx` |
| D·P7/12, D·P7/13 | Ad ve türe göre iki yönde sıralama. Arşiv, dar ekran kartları ve tablo aynı sırayı kullanır. | `OpsLists.tsx` |

### A03 · Stok ve maliyet

| Kimlik | Sonuç | Dosya ve doğrulama |
| --- | --- | --- |
| A·P-58/45, A·P-58/51 | 1 mg = 0,001 g, 1 mm = 0,1 cm. Hesaba özgü ad ve kısaltma çakışmaları ile 60 birim sınırı denetlenir. Arşivden dönen birim de aynı kısaltmayı alamaz. | `stock.ts`, `stock-common.ts`, `stock-setup.service.ts`, `SettingsPage.tsx` · `stock.spec.ts`, `stock.e2e-spec.ts`, `stock2.test.tsx` |
| X-24/16 | Ürün tipi kartı menü ürünü için kategoriyi, yarı mamul için verimi gösterir. | `CostsPage.tsx` · `stock2.test.tsx` |
| X-24/17 | Malzemesiz ana reçete ve opsiyon satırında açıklama. | `CostsPage.tsx` · `stock2.test.tsx` |
| X-24/18, X-24/19 | Seçenek grubu yoksa, grup boşsa veya hiç opsiyon yoksa ayrı açıklamalar. | `CostsPage.tsx` · `stock2.test.tsx` |

## Zaten var

- B·P68/29 zaten var (`apps/web/src/pages/panel/pos/optionEditors.tsx:722`). Seçim doğrudan satıra ekleniyor. X o satırı kaldırıyor. Yeni test kaldırma ve yeniden eklemeyi sınar.
- Kısmi dayanaklar hazırdı. B·P68/31 için ürün içinden ekleme bildirimi `ItemLinks.tsx:362`, A·P-60/16 için işletmeye ait KDV grupları `catalog-settings.ts:16` ve `catalog.service.ts:136`, A·P-58/45 ve /51 için altı ondalık basamak `stock.dto.ts:62`. Maliyet yanıtında tür ve gruplar `apps/api/src/stock/stock-costs.service.ts:260` üzerinden geliyor.

## Varsayımlar ve devir

- `apps/api/prisma/migrations/20270301002600_pos_promosyon_turu/migration.sql` yalnız `PosPromotion.kind` ekler. Bant `docs/pos-devir.md` tablosunda. Göçten sonra istemciyi yeniden üretin. Eski satırlar değiştirilmez. Elle, kuponlu, koşullu, tetikli ve X al Y öde tanımları kampanya sayılır. Kalanlardan haftalık veya saatli program Happy Hour, yalnız tarihli tanım süreli indirim, diğerleri kampanyadır. Kullanıcı türü formdan düzeltebilir. Tür, fiyat motorunu etkilemez.
- Silinen tanım arşivde bulunmaz ve artık tanım üzerinden günlük kullanım penceresi açılamaz. Ödenmiş adisyonlarda kimlik, ad, indirim ve toplam saklıdır. Geri alma gerekiyorsa arşiv seçilmelidir.
- Barkodsuz ürün oluşturmak mümkün. Boş bırakılmış ek satır, barkodu olmayan üründen ayrı ele alınır. S dahil 10 karakter varsayıldı.
- Yeni birimler hesabın ilk normal stok okumasında mevcut hazırlama yolu ile eklenir. Dolu hesapta yer açılması, çakışmada ad veya kısaltmanın boşalması beklenir. Özel birimin oranı, kimliği ve eski hareketleri değişmez.
- Kardo'ya göre görünür fazlalar arasında iki barkod biçimi, işletmenin saat dilimi, liste sırasından bağımsız satış önceliği, arşiv seçeneği, açık adisyon koruması, özel birim çakışma uyarısı ve maliyette verim bilgisi bulunur.

## Test sitesinde deneme

1. Ürün ayrıntısında S barkodu üretin, boş ek barkod açın, uyarıyı görün. Satırı doldurup kaydedin. Başka üründe aynı barkodu deneyin.
2. Toplu fiyatta özel oranı seçip boş seçime dönün. KDV grubuna bağlı satırı kontrol edin. Excel aktarımında alt kategori arayıp indirin. 25 MB ve bir bayt üzerindeki iki dosyayı karşılaştırın.
3. Menü bölümünde bir bileşeni X ile çıkarıp yeniden ekleyin. Kaydedince bildirimi kontrol edin.
4. Promosyonlarda üç görünümden kayıt oluşturup düzenleyin. Günü ve saati takvimden seçin. Bitişte eski tarihin kapalı olduğunu ve üç kısayolu kontrol edin. Başlık ve tarih sırasını değiştirip Tümü görünümünde önceliğin korunduğunu doğrulayın.
5. Koşullar sayfasını yenileyin. Silme onayından vazgeçin. Açık deneme adisyonuna bağlıyken silmenin reddedildiğini kontrol edin. Kapanmış deneme satışı olan tanımı silip satış tutarını karşılaştırın. İşlem kurallarında indirim türlerini ada ve türe göre sıralayın.
6. Stok tanımlarında mg ve mm çevrimlerini, eski özel birimi olan bir hesapta uyarıyı kontrol edin. Birim maliyetlerde menü ürünü, yarı mamul ve boş reçete ayrıntılarını açın. Masaüstü, tablet ve 360 piksel genişlikte tekrarlayın.

## Değişen dosyalar

- `apps/api/prisma/migrations/20270301002600_pos_promosyon_turu/` — `migration.sql`
- `apps/api/prisma/` — `schema.prisma`
- `apps/api/src/audit/` — `audit.ts`
- `apps/api/src/pos/` — `catalog-extras.spec.ts`, `catalog-extras.ts`, `catalog-tools.controller.ts`, `catalog-tools.service.ts`, `ops.dto.ts`, `pos.dto.ts`, `promo-admin.spec.ts`, `promo-admin.ts`, `promo.controller.ts`
- `apps/api/src/stock/` — `stock-common.ts`, `stock-setup.service.ts`, `stock.spec.ts`, `stock.ts`
- `apps/api/test/` — `pos-catalog-extras.e2e-spec.ts`, `pos-promotions.e2e-spec.ts`, `stock.e2e-spec.ts`
- `apps/web/src/lib/` — `posPromos.ts`, `sheet.test.ts`, `sheet.ts`
- `apps/web/src/pages/panel/pos/` — `BulkPriceTab.tsx`, `CatalogExtras.tsx`, `ExcelPriceDialog.tsx`, `OpsLists.tsx`, `OptionDetailPages.tsx`, `PosCatalogPage.tsx`, `PosItemDetailPage.tsx`, `PosOptionsPage.tsx`, `PosPromotionsPage.tsx`, `PromotionCalendar.tsx`, `PromotionEditor.tsx`, `posCatalogD1b.test.tsx`, `posCatalogExtras.test.tsx`, `posOps.test.tsx`, `posOptions.test.tsx`, `posPromos.test.tsx`
- `apps/web/src/pages/panel/stock/` — `CostsPage.tsx`, `SettingsPage.tsx`, `stock2.test.tsx`
- `docs/` — `pos-devir.md`, `pos-eksik-g2.md`

## Doğrulama

Bu çalışma klasöründe başlangıçta bağımlılık dizini yoktu. Aynı deponun kurulu bağımlılıkları yerel kopyayla alındı. Kilitteki `fake-indexeddb` 6.2.9 yerel önbellekteki SHA-512 özeti doğrulandıktan sonra tamamlandı. Paket tanımı ve kilit değişmedi. Prisma istemcisi yerelde üretildi.

- API birim testleri 6 dosyada 60/60 geçti.
- Web testleri 9 dosyada 169/169 geçti. Bazı mevcut senaryolar React `act` ve seçim alanı uyarısı verdi.
- Takvim, şablon ve dosya okuma testleri `TZ=America/Los_Angeles` ile de 12/12 geçti.
- API ve web tür denetimleri, `git diff --check` geçti.

```bash
PRISMA_GENERATE_SKIP_AUTOINSTALL=true CHECKPOINT_DISABLE=1 npm run prisma:generate -w apps/api
(cd apps/api && npm_config_offline=true npx jest --watchman=false --runInBand --selectProjects unit --runTestsByPath src/pos/catalog-extras.spec.ts src/pos/catalog-settings.spec.ts src/pos/promo-admin.spec.ts src/pos/promotions.spec.ts src/pos/promotions-4b.spec.ts src/stock/stock.spec.ts)
(cd apps/web && npm_config_offline=true npx vitest run src/lib/sheet.test.ts src/pages/panel/pos/posCatalog src/pages/panel/pos/posOptions src/pages/panel/pos/posOps.test.tsx src/pages/panel/pos/posPromos.test.tsx src/pages/panel/stock/stock2.test.tsx --maxWorkers=3)
(cd apps/web && TZ=America/Los_Angeles npm_config_offline=true npx vitest run src/lib/sheet.test.ts src/pages/panel/pos/posPromos.test.tsx -t 'takvim|şablonlar|Excel|CSV|sütun tahmini')
NODE_OPTIONS=--max-old-space-size=4096 npm run typecheck
git diff --check
```

## Dış bağımlılık

Üç paketin kapsamındaki satırlarda dış sağlayıcı gerekmiyor. Sürücüler ve deneme sağlayıcıları değişmedi.

## Yapılmayanlar

- PostgreSQL ve port gerektiren uçtan uca testler ile göçün veritabanında uygulanması yönetici koşusuna bırakıldı. Yönetici, `TEST_ADMIN_URL` yalnız test veritabanına ayarlıyken aşağıdaki üç dosyayı çalıştırmalı. Stok dosyasının eski tarih duyarlı senaryoları için devir belgesindeki karşılaştırma kuralı geçerli.
- Test sitesinde canlı görsel kontrol yapılmadı. Ağ ve sunucu çalıştırma kısıtları nedeniyle ekranlar bileşen testleriyle denetlendi. Elle deneme adımları yukarıda.
- Diğer A paketleri, mobil ve ayarlar kapsam dışı. Bu üç pakette ertelenen satır yok.

```bash
(cd apps/api && npx jest --watchman=false --runInBand --selectProjects db --runTestsByPath test/pos-catalog-extras.e2e-spec.ts test/pos-promotions.e2e-spec.ts test/stock.e2e-spec.ts)
```
