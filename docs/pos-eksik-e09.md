# E09 · Katalog doğruluğu

## Uygulama planı

1. A·P-54/21, X-14/01–03 ve X-16/07–12 için ürün, ek barkod ve porsiyonları denetle. Çakışmadan düzenlemeye geçişi ve etikete toplu yapıştırmayı ekle.
2. A·P-54F/09–12, A·P-58F/12–15 ve B·A1/04 için formdan çoklu yazıcı seçimini ve bileşen yönlendirmesini doğrula.
3. A·P-58F/20–21 ve A·P-169/11–16 için konaklama birimi, KDV grubu, sıralama ve silme onayını tamamla.
4. A·P-54/14–16,22, A·P-55/13, A·P-57/16, A·P-54F/19,28 ve A·P-58F/24–25,28,36 için arşiv, aktarım, grup, taşıma, etiket, kategori ve stok işlemlerini tamamla.
5. A·P-58/07,22,43–44, A·P-60/12, A·P-61/04, B·P90/12 için kâr, reçete, fiyat ve not akışlarını tamamla.
6. X-15/10–16 ile X-24/09,13–15 için katalogdan açılan rapor grubu ve birim maliyet ayrıntısını ele al. Birim, bileşen ve hesap sınırı testleriyle doğrula.

## Kapsam ve sonuç

Kıyas raporunun 2.3 bölümündeki bütün YOK ve KISMEN satırları ile etiket (X-16), KDV (A·P-169) ve bileşen yönlendirmesi (B·A1) satırları tarandı. Bölüm 3 ve 7 ile karşılaştırıldı. Bu kapsamda P0 yok. 10 P1, 44 P2 ve 3 P3 satırı var. 56 satır uygulandı. B·A1/04 için katalog tarafı hazır, tek satır menünün mutfakta bölünmesi açık.

Tablolardaki dosyaların tam yolları belgenin sonunda. Test sütununda web için test dosyasının kısa adı, API için birim veya e2e dosyasının adı kullanıldı. E2e senaryoları yönetici koşusunu bekliyor.

### P1

| Kimlik | Yapılan iş | Dosya | Test |
| --- | --- | --- | --- |
| A·P-54/21 | Ana, ek ve porsiyon barkodlarını kaynaklarıyla gruplayan çakışma listesi. Kısmi güncellemede aynı ürünün diğer barkodları da denetleniyor. | CatalogSettings.tsx, catalogBarcodes.ts, catalog.service.ts | posCatalogD1b, pos-catalog-e09 |
| X-14/02 | Çakışmasız işletmede açık sonuç mesajı | CatalogSettings.tsx | posCatalogD1b |
| X-16/09 | Etiket seçimine barkod listesi yapıştırma | PosLabelsPage.tsx, catalogBarcodes.ts | posCatalogE09 |
| A·P-54F/09 | Kategoriyle aynı işlemde çoklu yazıcı bağlantısı | CatalogSettings.tsx, catalog-settings.ts | posCatalogD1b, catalog-settings, pos-catalog-e09 |
| A·P-58F/12 | Üründe şube adıyla doğrudan yazıcı seçimi. İstasyonlar korunur. | PosCatalogPage.tsx, catalog-settings.ts | posCatalogD1b, catalog-settings, pos-catalog-e09 |
| A·P-58F/20 | Konaklama, gecelik fiyat, tam gece denetimi, dışa aktarımda gece birimi | pos.dto.ts, tickets.service.ts, catalog-settings.ts, PosCatalogPage.tsx, catalog-tools.service.ts | catalog-settings, posCatalogD1b, pos-catalog-e09 |
| A·P-58F/21 | KDV grubunu üründe seçme ve ayırma. Toplu değişiklik, Excel ve geri almada gruba bağlı oranı koruma | PosCatalogPage.tsx, catalog.service.ts, catalog-tools.service.ts, catalog-d1b.service.ts | posCatalogD1b, catalog-settings, pos-catalog-e09 |
| A·P-169/15 | KDV grubunu silmeden onay, kullanımda silme kilidi ve silme sırasında satır kilidi | PosFiscalPage.tsx, fiscal.controller.ts | posCatalogE09, pos-catalog-e09 |
| A·P-169/16 | Vazgeçildiğinde istek gönderilmez | PosFiscalPage.tsx | posCatalogE09 |
| B·A1/04 | **Kısmen.** Menü bölümünde bileşenin kendi veya kategorisinden gelen hedefleri, ürün bağlantısı ve tek satır uyarısı | ItemLinks.tsx, PosCatalogPage.tsx | posOptions, posOptionsD1c, kitchen-routing |

### P2

| Kimlik | Yapılan iş | Dosya | Test |
| --- | --- | --- | --- |
| X-14/01, X-14/03 | Çakışmadan ürün veya porsiyon düzenlemeye geçiş, geri oku | CatalogSettings.tsx | posCatalogD1b |
| X-16/07, X-16/08 | Arama sonucu ve seçim boşken ayrı açıklama | PosLabelsPage.tsx | posCatalogE09 |
| X-16/10, X-16/11, X-16/12 | Çok satırlı ayırıcılar, algılanan kod ve ürün sayısı, eşleştirme | catalogBarcodes.ts, PosLabelsPage.tsx | posCatalogE09 |
| A·P-54F/10, A·P-54F/11, A·P-54F/12 | Kategoride yazıcı ara, görünenleri seç ve kutuyu kapat | CatalogSettings.tsx | posCatalogD1b |
| A·P-58F/13, A·P-58F/14, A·P-58F/15 | Üründe aynı üç işlem | CatalogSettings.tsx | posCatalogD1b |
| A·P-54F/19, A·P-58F/25 | Tanımsız, evet, hayır tercihleri ve tek dokunuşla etiket seçimi | CatalogSettings.tsx, catalog.service.ts, catalogBarcodes.ts, PosLabelsPage.tsx | posCatalogD1b, posCatalogE09, pos-catalog-e09 |
| A·P-169/11, A·P-169/12, A·P-169/13, A·P-169/14 | Ada, orana, POS sırasına göre sıralama ve üç nokta menüsü | PosFiscalPage.tsx | posCatalogE09 |
| A·P-54/14 | Ürünü veya kategoriyi arşivlemeden önce onay. Sonrasında geri alma korunur. | PosCatalogPage.tsx, PosPreviewTab.tsx, CatalogSettings.tsx | posCatalogD1b, posPanel |
| A·P-54/15, A·P-57/16 | Katalog ve kategori görünümünden açık şubelere yenileme bildirimi ve denetim kaydı | PosCatalogPage.tsx, pos.controller.ts, catalog.service.ts, audit.ts | posCatalogD1b, pos-catalog-e09 |
| A·P-54/16 | Excel dosyasının ikinci sayfasında boş kategoriler dahil kategori ağacı ve arşivlenmemiş ürünler. İlk sayfa fiyat aktarımı için korunur. | catalog-tools.service.ts | pos-catalog-extras |
| A·P-54/22 | Katalogdan yetkiye göre ürün rapor gruplarına geçiş | PosCatalogPage.tsx | posCatalogD1b |
| A·P-55/13 | Ön izlemede uygun kategoriyi doğrudan başka üst kategoriye veya ana düzeye taşıma | PosPreviewTab.tsx | posCatalogD1b |
| A·P-58F/24 | Ürün formunda zorunlu kategori ve eksikse açıklama | PosCatalogPage.tsx, catalog.service.ts | posCatalogD1b, pos-catalog-e09 |
| A·P-58F/28 | Stok yetkisiyle ürün kaydından kart seçimine geçiş | PosCatalogPage.tsx, StockLinkDialog.tsx | posCatalogD1b |
| A·P-58/07, A·P-58/22 | Maliyeti tam reçetede KDV hariç fiyat eksi maliyet ve ham madde rehberi | catalog.service.ts, PosItemDetailPage.tsx | posCatalogD1b |
| A·P-58/43, A·P-58/44 | Katalogdan açılan reçetede mevcut malzemeyi kilitleme ve silme onayı | RecipesPage.tsx | posCatalogD1b |
| A·P-60/12 | İsteğe bağlı satırdan çıkınca kaydetme. Ardışık satırlar birbirinin yanıtını beklemez. | BulkPriceTab.tsx | posCatalogExtras |
| A·P-61/04 | Dosya okunduktan sonra Devam et ile ön izleme | ExcelPriceDialog.tsx | posCatalogExtras |
| B·P90/12 | Çok satırlı hazır not. Boş ve aynı satırlar atlanır, hata olursa kalanlar kutuda kalır. | PosOptionsPage.tsx | posOptions |
| X-15/10, X-15/11 | Rapor grubu rehberi ve iki yönlü Türkçe ad sırası | ReportGroupsPage.tsx | posCatalogE09 |
| X-15/13, X-15/14, X-15/15, X-15/16 | Ürün sayısı, opsiyon sayısı veya her ikisi. Türe göre grup süzgeçli rapor bağlantıları | ReportGroupsPage.tsx, sales-depth-admin.service.ts, sales-depth.service.ts, option-reports.ts | salesReports, posCatalogE09, pos-catalog-e09 |
| X-24/09 | Tek reçeteyi yeniden hesaplama ve sonucu gösterme | CostsPage.tsx | posCatalogE09 |
| X-24/13, X-24/14, X-24/15 | Brüt kâr geçmişi, eksiksiz kayıt sayısı, en düşük ve en yüksek kârı gizleme | CostsPage.tsx | posCatalogE09 |

### P3

| Kimlik | Yapılan iş | Dosya | Test |
| --- | --- | --- | --- |
| A·P-54F/28, A·P-58F/36 | Kategori ve ürün formuna sağ üst kapatma düğmesi | CatalogSettings.tsx, PosCatalogPage.tsx | posCatalogD1b |
| X-15/12 | Tür rozeti | ReportGroupsPage.tsx | posCatalogE09 |

## Zaten var

Kıyas satırlarının hiçbirinde akış bütünüyle hazır çıkmadı. Aşağıdaki parçalar yeniden kullanıldı.

- A·P-54/21 için tek barkod sahibini arama ve çakışmayı reddetme zaten var (`apps/api/src/pos/catalog-extras.ts:89–111`).
- A·P-54/14 için işlem sonrası geri alma zaten var (`apps/web/src/pages/panel/pos/CatalogD1b.tsx:115`).
- A·P-54/15 ve A·P-57/16 için terminalin menü bildirimini dinlemesi zaten var (`apps/web/src/pages/pos/SaleScreen.tsx:163`, `apps/api/src/pos/events.service.ts:272`).
- A·P-58F/21 ve A·P-169/15 için oranı gruptan alma, eşleme ve kullanım kontrolü zaten var (`apps/api/prisma/migrations/20270301001400_pos_9_mali_belge/migration.sql:151–160`, `apps/api/src/pos/edocument/fiscal.controller.ts:135–160`).
- B·A1/04 için bölme ve hedef önceliği zaten var (`apps/api/src/pos/kitchen/kitchen-routing.ts:125–169`, `kitchen-routing.spec.ts:110–131`). Bölme açık ve her iki tek satır ayarı kapalı olmalı.
- X-15/11 için sunucuda artan ad sırası zaten var (`apps/api/src/sales/sales-depth-admin.service.ts:93`). X-24/09 için tek reçete hesabı zaten var (`apps/api/src/stock/stock-costs.service.ts:283–289`).

## Varsayımlar ve sonraki aşamalar

- Konaklama için birim bir tam gece. 120,01 TL × 2 gece = 240,02 TL. Mevcut pozitif miktar kuralına ek olarak ekleme, miktar değiştirme ve satır düzenlemede kesirli gece reddedilir. Menü ürününde konaklama seçilemez. Rezervasyon, tarih aralığı veya ayrı vergi hesabı tanımlanmadı.
- Kategori, paneldeki ürün formunda zorunlu. API açıkça boş kategoriyle yeni ürün açmayı ve mevcut kategoriyi boşaltmayı reddeder. Alanı göndermeyen eski istemciler ve kasadan içe alma uyumluluk için korunur.
- Ürün etiketi önce üründen, sonra kategori ve üst kategoriden devralınır. Hiçbiri tanımlı değilse ürün otomatik seçilmez. Yapıştırılan ek veya porsiyon barkodu ürün seçmek içindir. Mevcut etiket şablonu ana barkodu basar. Tekrarlanan kodlar adede eklenir, birden fazla ürüne giden kodlar elle çözülür.
- Ürün ve kategori yazıcıları mevcut yönlendirme tablosuna kaydedilir. Alanın gönderilmemesi mevcut seçimi korur. Boş liste yalnız doğrudan yazıcı bağlantılarını kaldırır. Şube, hesap ve işletme eşleşmesi aranır. Etiket yazıcısı bu listeye girmez.
- Yayın, işletmenin açık şubelerindeki bağlı terminallere menüyü yeniden okuma bildirimi gönderir. Şube sayısı teslim alındısı değildir. Çevrimdışı kuyruğa müdahale edilmedi.
- Satış kategorisi ile hesap genelindeki ürün rapor grubu ayrı tutuldu. Rapor grubu mevcut satış ürün anahtarlarıyla çalışır. Eski gruplar ürün sayısı türünde başlar. Seçenekleri görmek için ürün opsiyonları raporuna aynı grup süzgeci eklendi.
- Ürün ayrıntısı katalog fiyatından KDV'yi düşer. Birim maliyet grafiği stok modülünün kaydettiği satış fiyatı ve maliyet geçmişini kullanır. Karşılaştırırken bu iki fiyatın kaynağına dikkat edin.
- Göç bandı `1700` devir tablosuna işlendi. Göç iki boş bırakılabilir etiket tercihi ve rapor türünü ekler. Başka tablo veya yeni bağımlılık yok.

## Kardo'ya göre fazlamız

- Çakışma listesinde kodun kaynağı ve ilgili ürün veya porsiyon birlikte görülür. Etiket eşleştirmesi baştaki sıfırları korur, belirsiz kodu sessizce seçmez ve eksik kodları ayrı listeler.
- Yazıcılarda arama sürerken tümünü seçmek yalnız sonuçları ekler. Önceden seçilenler ve istasyonlar korunur. Bileşenlerde kategoriden gelen hedef ayırt edilir.
- Arşivlemede hem ön onay hem geri alma var. Notları toplu kaydederken yarıda kesilirse yalnız kalan satırlar yeniden düzenlenir. Fiyatlarda toplu onay ile satırdan çıkınca kayıt arasında seçim yapılır.
- Reçetede kayıtlı kart değiştirilemezken miktar düzenlenebilir. Kâr grafiği eksik maliyetleri sıfır kâr gibi çizmez. Rapor grubu rozetinden hangi sayımlara ulaşılacağı görülür.

## Yapılmayanlar

- **B·A1/04 kısmi.** Tek satır açıkken ayrı KDS kartı çıkarma POS-6 ve eksik paket 07'nin mutfak kodunda. O koda ve mevcut tek satır sözleşmesine dokunulmadı. 07 için kabul denemesi, tek satır menüde iki istasyona giden bileşenlerin iki ayrı karta düşmesi.
- **Dış bağımlılık.** E·P-01/05 fiziksel etiket, E·P-18/05 ÖKC departman iletimi, X-27/04 ağdan baskı, B·S3/05 fiziksel not teslimi ve B·S5/04 terminal kamerası gerçek cihaz gerektirir. Sağlayıcılar değiştirilmedi.
- **Diğer paketler.** B·S5/05 markette çok satırlı QR ve X-10/01 terazi fiyatı terminale, B·S8/09 marşta bileşen seçimi mutfağa, D·R2/05 katalog değişim raporu raporlar paketine aittir. E·P-10/15–16 dış platform ürün işleyişi kapsam dışıdır.
- Port ve veritabanı gerektiren göç uygulaması, e2e, tarayıcıda canlı doğrulama ve tüm depo test kapısı yönetici koşusuna bırakıldı. Gerçek baskı, ödeme, dış bağlantı ve dağıtım yapılmadı.

## Doğrulama

Yerel kurulu bağımlılıklar kullanıldı. Bu çalışma ağacında eksik olan kök ve API bağımlılık dizinleri aynı kilit dosyasına sahip komşu çalışma ağacından yerel olarak kopyalandı. Paket indirilmedi. Prisma istemcisi bu şemadan yeniden üretildi.

| Denetim | Sonuç |
| --- | --- |
| Prisma istemci üretimi | Geçti |
| API birim | 10 dosya, 91 test geçti |
| Web | 12 dosya, 191 test geçti. Üç işçili ilk toplu koşuda bir test süre sınırını aştı. Son koşuda iki işçi kullanıldı. Bazı bileşenlerde React act uyarıları var. |
| API ve web tip denetimi | İkisi de geçti |
| git diff --check | Geçti |

```sh
export npm_config_offline=true
export NODE_OPTIONS=--max-old-space-size=4096
PRISMA_HIDE_UPDATE_MESSAGE=1 CHECKPOINT_DISABLE=1 npm run prisma:generate -w apps/api
(cd apps/api && npx jest --watchman=false --runInBand --selectProjects unit --runTestsByPath src/pos/{catalog-settings,catalog-d1b,catalog-extras,money,pricing,selection,selection-d1c,pos.dto,kitchen/kitchen-routing,edocument/fiscal}.spec.ts)
(cd apps/web && npx vitest run posCatalogE09.test posCatalogD1b.test posCatalogExtras.test posPanel.test posOptions.test posOptionsD1c.test pos6.test salesReports.test stock2.test FiscalTools.test --maxWorkers=2 --testTimeout=30000)
npm run typecheck
git diff --check
```

### Yöneticinin koşacağı e2e dosyaları

`TEST_ADMIN_URL` test PostgreSQL bağlantısını göstermeli. İlk iki dosya bu paketle eklendi veya genişletildi. Diğerleri bağlı akışların regresyon denetimidir.

```sh
(cd apps/api && npx jest --watchman=false --runInBand --selectProjects db --runTestsByPath \
  test/pos-catalog-e09.e2e-spec.ts test/pos-catalog-extras.e2e-spec.ts \
  test/pos-catalog.e2e-spec.ts test/pos-catalog-d1b.e2e-spec.ts \
  test/pos-options.e2e-spec.ts test/pos-options-d1c.e2e-spec.ts \
  test/pos-edocument-fake.e2e-spec.ts test/pos-kitchen.e2e-spec.ts \
  test/pos-kitchen-isolation.e2e-spec.ts test/sales-depth.e2e-spec.ts)
```

## Test sitesinde denenecek adımlar

1. İki deneme hesabı açın. A hesabında iki yazıcı, iki KDV grubu, üst ve alt kategori tanımlayın. B hesabında A'nın yazıcı, grup, barkod ve rapor grubu görünürlüğünü kontrol edin. A'nın işletme kimliğiyle B'den yayının reddedildiğini doğrulayın.
2. Kategori ve üründe yazıcı arayın, sonuçları topluca seçin ve kaydedip yeniden açın. Ürünün seçimini temizleyin. Menü bölümündeki bileşende kategoriden gelen hedefi kontrol edin. Tek satır ayarını açarken uyarıyı inceleyin.
3. Kategorisiz kaydetmeyi deneyin. Kategori, konaklama, gecelik 120,01 TL ve KDV grubu seçin. İki gecelik adisyon toplamını ve kesirli miktarın reddini kontrol edin. KDV gruplarını üç biçimde sıralayın. Kullanımdakini silmeyi deneyin. Boş grupta önce vazgeçin, sonra silin.
4. İki ürünün paylaştığı bir porsiyona barkod verin. Tekrarlanan barkodlardan ilgili kayda gidin. Etiketlere bir ana kodu iki kez, bir ek kodu, bir bilinmeyen ve ortak porsiyon kodunu yapıştırın. Adedi, eksik ve belirsiz listelerini doğrulayın. Üst kategoride evet, üründe hayır ile etiket seçimini deneyin.
5. Ön izlemede kategoriyi taşıyın. Arşivden önce vazgeçin, ardından onaylayıp geri alın. Değişiklikleri POS'a aktarın ve bağlı test terminalinin menüyü yenilediğini kontrol edin.
6. Excel'de Fiyatlar ve Katalog sayfalarına, boş kategoriye ve gece birimine bakın. Geri yüklemede Devam et öncesi istek gitmediğini kontrol edin. Satır kaydını açıp iki fiyatı peş peşe değiştirin.
7. Stok kartına bağlanan ürünün reçetesinde kilitli malzemeyi, satır silme onayını ve brüt kârı kontrol edin. Birim maliyeti yeniden hesaplayıp grafikte aralığı gizleyin.
8. Hazır notlarda Shift+Enter ile birden fazla not girin. Ürün rapor gruplarında Her ikisi seçip kaydedin. İki bağlantının da aynı grup süzgeciyle açıldığını kontrol edin.

## Değişen dosyalar

- `apps/api/prisma/migrations/20270301001700_pos_katalog_dogrulugu/migration.sql`
- `apps/api/prisma/schema.prisma`
- `apps/api/src/audit/audit.ts`
- `apps/api/src/pos/catalog-d1b.service.ts`
- `apps/api/src/pos/catalog-settings.spec.ts`
- `apps/api/src/pos/catalog-settings.ts`
- `apps/api/src/pos/catalog-tools.service.ts`
- `apps/api/src/pos/catalog.service.ts`
- `apps/api/src/pos/edocument/fiscal.controller.ts`
- `apps/api/src/pos/pos.controller.ts`
- `apps/api/src/pos/pos.dto.ts`
- `apps/api/src/pos/tickets.service.ts`
- `apps/api/src/sales/dto.ts`
- `apps/api/src/sales/option-reports.ts`
- `apps/api/src/sales/sales-depth-admin.service.ts`
- `apps/api/src/sales/sales-depth.service.ts`
- `apps/api/test/pos-catalog-e09.e2e-spec.ts`
- `apps/api/test/pos-catalog-extras.e2e-spec.ts`
- `apps/web/src/lib/pos.ts`
- `apps/web/src/lib/posCatalog.ts`
- `apps/web/src/lib/salesReports.ts`
- `apps/web/src/pages/panel/pos/BulkPriceTab.tsx`
- `apps/web/src/pages/panel/pos/CatalogSettings.tsx`
- `apps/web/src/pages/panel/pos/ExcelPriceDialog.tsx`
- `apps/web/src/pages/panel/pos/ItemLinks.tsx`
- `apps/web/src/pages/panel/pos/PosCatalogPage.tsx`
- `apps/web/src/pages/panel/pos/PosFiscalPage.tsx`
- `apps/web/src/pages/panel/pos/PosItemDetailPage.tsx`
- `apps/web/src/pages/panel/pos/PosOptionsPage.tsx`
- `apps/web/src/pages/panel/pos/PosPreviewTab.tsx`
- `apps/web/src/pages/panel/pos/StockLinkDialog.tsx`
- `apps/web/src/pages/panel/pos/catalogBarcodes.ts`
- `apps/web/src/pages/panel/pos/posCatalogD1b.test.tsx`
- `apps/web/src/pages/panel/pos/posCatalogE09.test.tsx`
- `apps/web/src/pages/panel/pos/posCatalogExtras.test.tsx`
- `apps/web/src/pages/panel/pos/posOptions.test.tsx`
- `apps/web/src/pages/panel/pos/posOptionsD1c.test.tsx`
- `apps/web/src/pages/panel/pos/posPanel.test.tsx`
- `apps/web/src/pages/panel/pos/receipts/PosLabelsPage.tsx`
- `apps/web/src/pages/panel/sales-reports/ReportGroupsPage.tsx`
- `apps/web/src/pages/panel/sales-reports/salesReports.test.tsx`
- `apps/web/src/pages/panel/stock/CostsPage.tsx`
- `apps/web/src/pages/panel/stock/RecipesPage.tsx`
- `docs/pos-devir.md`
- `docs/pos-eksik-e09.md`
