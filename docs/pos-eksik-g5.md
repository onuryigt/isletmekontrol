# POS eksikleri · G5

## Uygulama planı

### A15 · Satış raporları · 32 satır

- `D·P12/03` Personel tüketimi / 365 gün üst sınırı
- `D·R1/03` İptaller / 90 günlük üst sınır
- `D·R1/04` İptaller / Son sekiz gün varsayılanı
- `D·R2/06` Fiyat değişikliği / Bir dakikalık rehber
- `D·R2/07` Fiyat değişikliği / 365 gün sınırı
- `D·R2/08` Fiyat değişikliği / Bu ay varsayılanı
- `D·R4/11` İndirim özeti / Sebep sayısı kartı
- `D·R4/12` İndirim özeti / İskelet kartlar
- `D·R4/13` İndirim özeti / 365 gün üst sınırı
- `D·R7/10` Personel satışları / Başlıkla sıralama
- `X-R00/12` Ortak rapor denetimleri / Yan yana iki takvim
- `X-R00/13` Ortak rapor denetimleri / Ay seçimi
- `X-R00/14` Ortak rapor denetimleri / Yıl seçimi
- `X-R00/15` Ortak rapor denetimleri / Önceki ay oku
- `X-R00/16` Ortak rapor denetimleri / Sonraki ay oku
- `X-R00/17` Ortak rapor denetimleri / Seçili gün sayısı
- `X-R04/16` Satış Grafikleri / Her ürün ayrı seri
- `X-R04/17` Satış Grafikleri / Her kategori ayrı seri
- `X-R05/25` Kategorilere Göre Satış / Kategori ortalama kartı
- `X-R05/26` Kategorilere Göre Satış / Artış azalış rengi
- `X-R08/12` Masa Geçmişi / Bugün kartı
- `X-R08/16` Masa Geçmişi / Take Away sekmesi
- `X-R08/20` Masa Geçmişi / Ürün sayısı kartı
- `X-R08/21` Masa Geçmişi / Varsayılan son dört gün
- `X-R08/27` Masa Geçmişi / Durum rozeti
- `X-R13/09` Ödeme Yöntemi Karşılaştırma / İlk gün geçen hafta
- `X-R13/10` Ödeme Yöntemi Karşılaştırma / İkinci gün bugün
- `X-R15/23` Satılan Ürünler / Masaya Eklenmedi süz
- `X-R15/24` Satılan Ürünler / Onaylandı süz
- `X-R15/25` Satılan Ürünler / Mutfağa Gönderilmeden Silindi rozeti
- `X-R15/26` Satılan Ürünler / Gözle adisyon detayına git
- `X-R15/27` Satılan Ürünler / Rehber

### A02 · Salon tasarımı · 7 satır

- `C·P3-03/23` Bölüm ayrıntısı / Bölüm içi rehber
- `C·P3-04/03` Kroki / Hücre koordinatıyla erişilebilir ad
- `C·P3-04/15` Kroki / Aksesuar yerleştir
- `C·P3-04/16` Kroki / Yerleştirmeyi iptal et
- `C·P3-04/17` Kroki / Hücreye masa bağlama listesi
- `C·P3-04/18` Kroki / Yerleşmemiş masa çipleri
- `C·P3-04/36` Kroki / Üst çubukta tasarım modu

Aynı süzgeçle ekran, sorgu ve dosya çıktısı karşılaştırılacak. Mevcut para ve toplam hesapları korunacak. Kroki yerleştirme havuzu taslakta tutulacak, bekleyen masalar varken kayıt engellenecek.

## Kapanış

A15’te 32, A02’de 7 satırın kodu ve testleri hazır. Tamamı için bölüm 2-A’daki açık nokta kaynakta kontrol edildi. Aşağıdaki dosya adları bu belgenin sonundaki dosya listesine göre okunur. Veritabanlı doğrulama yöneticiye kaldı.

### A15 · Satış raporları

| Kimlik | Uygulama | Dosya |
| --- | --- | --- |
| D·P12/03 | Personel tüketiminde 365 gün dahil. Daha uzun aralıkta panel sorguyu ve indirmeyi kapatır, sunucu 400 döndürür. | pos5-reports.service.ts, PosPaymentReportsPage.tsx |
| D·R1/03 | Silinen ürünlerde 90 güne kadar seçim ve dosya. | sales-depth.service.ts, SalesReportPage.tsx |
| D·R1/04 | Bitiş gününden geriye sekiz gün. | sales-depth.service.ts, SalesReportPage.tsx |
| D·R2/06 | Bir dakikalık turda tarih, ürün ve değiştiren araması, önceki ve sonraki yedi günlük adet. | guides.ts, SalesReportPage.tsx |
| D·R2/07 | Fiyat değişikliklerinde 365 gün. | sales-depth.service.ts, SalesReportPage.tsx |
| D·R2/08 | Ayın ilk gününden raporun bitiş gününe kadar. | sales-depth.service.ts, SalesReportPage.tsx |
| D·R4/11 | Kırılım ve liste sınırından bağımsız farklı sebep sayısı. Sebepsiz kayıtlar tek grup. | sales-depth.service.ts |
| D·R4/12 | Beş özet kartının yükleme iskeleti. | SalesReportPage.tsx |
| D·R4/13 | İndirimlerde 365 gün. | sales-depth.service.ts, SalesReportPage.tsx |
| D·R7/10 | Panelde metin ve sayı sütunları iki yönde sıralanır. Terminalde özet ve ayrıntının başlıkları birbirinden bağımsız sıralanır. | SalesReportPage.tsx, drawer/Report.tsx |
| X-R00/12 | Ortak aralık süzgecinde yan yana iki ay, dar alanda alt alta. | ReportCalendar.tsx, SalesReportPage.tsx |
| X-R00/13 | İki taraftan da ay seçimi. | ReportCalendar.tsx |
| X-R00/14 | İki taraftan da yıl seçimi. | ReportCalendar.tsx |
| X-R00/15 | Önceki aya geçiş. | ReportCalendar.tsx |
| X-R00/16 | Sonraki aya geçiş. | ReportCalendar.tsx |
| X-R00/17 | İki uç dahil seçili gün sayısı ve izin verilen üst sınır. | ReportCalendar.tsx |
| X-R04/16 | Ürün serileri 200’den sonra da ayrı. | sales-depth.service.ts, SalesReportPage.tsx |
| X-R04/17 | Kategori serileri 200’den sonra da ayrı. | sales-depth.service.ts, SalesReportPage.tsx |
| X-R05/25 | Günler yan yana ve kategori karşılaştırmasında kategori ortalaması kartı. | sales-depth.service.ts |
| X-R05/26 | Önceki seçili güne göre artış ve azalış renk ve okla gösterilir. Dönem farkında işaret korunur. | SalesReportPage.tsx |
| X-R08/12 | Bugün kartında aralık ve süzgeç kapsamındaki bugünkü adisyon sayısı. | sales-depth.service.ts |
| X-R08/16 | Gel-al (Take Away) sekmesi yalnız masasız TAKEAWAY kayıtlarını getirir. Masasız sekmesi bütün kanalları korur. | salesReports.ts, SalesReportPage.tsx, sales-depth.service.ts |
| X-R08/20 | Ürün sayısı kartı, sayfalama öncesinde adisyonlardaki adetlerin toplamı. | sales-depth.service.ts |
| X-R08/21 | Masalar, masa geçmişi ve masasız sekmelerinde varsayılan son dört gün. | sales-depth.service.ts, SalesReportPage.tsx |
| X-R08/27 | Açık, tamamlanan, iptal ve iade durumları yazılı rozet. | SalesReportPage.tsx |
| X-R13/09 | İlk gün varsayılanı yedi gün önce. | sales-depth.service.ts, SalesReportPage.tsx |
| X-R13/10 | İkinci gün varsayılanı bugün. Açıkça verilen günler korunur. | sales-depth.service.ts, SalesReportPage.tsx |
| X-R15/23 | Masaya eklenmedi seçimi satış yansıması bulunmayan silinmiş taslakları da bulur. | receipt-integrity.ts, sales-depth.service.ts |
| X-R15/24 | Onaylandı seçiminde belirsiz gönderim olumlu veya olumsuz sayılmaz. Gönderim bilgisi yok ayrı süzülür. | dto.ts, sales-depth.service.ts, salesReports.ts, SalesReportPage.tsx |
| X-R15/25 | Fişsiz taslakta da gönderilmeden silindi rozeti, bilinmeyen gönderimde ayrı nötr rozet. | receipt-integrity.ts, SalesReportPage.tsx |
| X-R15/26 | Fişi olan satırda göz düğmesi adisyonu açar. Fişsiz satırda düğme yok. | SalesReportPage.tsx |
| X-R15/27 | Kalem dökümüne özel süzgeç, gönderim ve fiş adımları. | guides.ts, SalesReportPage.tsx |

### A02 · Salon tasarımı

| Kimlik | Uygulama | Dosya |
| --- | --- | --- |
| C·P3-03/23 | Seçili bölümün masa listesi, bekleyen masalar, aksesuar ve kayıt turu. | guides.ts, PosFloorPage.tsx, FloorDesigner.tsx |
| C·P3-04/03 | Boş hücrelerin sütun ve satır adı var. Oklar boş hücreler arasında ilerler, Enter yerleştirir. | FloorDesigner.tsx |
| C·P3-04/15 | Hücre seçerek yerleştir açıkken önce aksesuar, ardından hedef seçilir. Hızlı ekleme ve sürükleme korunur. | FloorDesigner.tsx |
| C·P3-04/16 | İptal düğmesi ve Escape bekleyen seçimi geçmişe yazmadan bırakır. | FloorDesigner.tsx |
| C·P3-04/17 | Boş hücredeki listeden bekleyen veya mevcut masayı seçme. Taşımada kimlik, boyut, şekil ve sandalye sayısı korunur. | FloorDesigner.tsx |
| C·P3-04/18 | Yeni veya krokiden beklemeye alınan masalar çip olarak görünür. Çipten hücreye yerleştirme, geri al ve yinele. | FloorDesigner.tsx |
| C·P3-04/36 | Kroki araç çubuğundaki POS’ta tasarım modu bölüm kartıyla aynı ayarı değiştirir. | FloorDesigner.tsx, PosFloorPage.tsx |

## Zaten var çıkanlar

Bütünüyle kapalı çıkan satır yok. Şu parçalar zaten var ve yeniden kullanıldı.

- D·P12/03 için gerçek uç zaten var (`apps/api/src/pos/staff-points.controller.ts:223`). İşleyici `pos5-reports.service.ts:108`. Pakette işaret edilen `payment-reports.service.ts:44` içindeki rapor listesinin kapsamı farklı. Diğer ödeme raporlarının tarih sınırına dokunulmadı.
- D·R7/10 panel başlıkları zaten var (`SalesReportPage.tsx:400`). X-R15/23–26 için evet/hayır seçenekleri, mutfak etiketleri ve satırla fiş açma zaten var (`SalesReportPage.tsx:293,416`, `receipt-integrity.ts:83`).
- C·P3-03/23 genel tur zaten var (`guides.ts:249`). C·P3-04/15,36 için doğrudan aksesuar ekleme ve bölüm kartındaki anahtar zaten var (`FloorDesigner.tsx:404`, `PosFloorPage.tsx:255`). Sunucuda ayar, sürüm ve yerleşim doğrulaması zaten var (`apps/api/src/pos/floor-admin.service.ts:233,274–306`).

## Varsayımlar ve sonraki işler için notlar

- Rapor dönemleri takvim günüyle, iki uç dahil ölçülür. Bugün, mevcut rapor kapsamının saat dilimindeki son gündür. Gün karşılaştırmasında fark hâlâ ilk gün eksi ikinci gündür. Varsayılan sıralama değiştiği için farkın işareti de bu sırayı izler.
- Ürün ve kategori grafikleri mevcut ad kırılımını korur. Kategori ortalaması seçilen günlerin toplamının kategori sayısına bölümüdür. İki dönem karşılaştırmasında ilk dönem tutarı karşılaştırılan kategori sayısına bölünür. Hesaplanan para değerleri sunucuda kuruşa yuvarlanır.
- Kalem süzgecinde kayıtlı DRAFT silmeleri kullanılır. Satış bağlantısı yoksa adisyonun iş günü, o da yoksa açılış anı ve şubenin gün kesimi kullanılır. Birleşmiş kaynaklar ve alt satırlar yeniden sayılmaz. Taslakta adet ve brüt bilgi satırda görünür, satış adedine ve cirosuna eklenmez. Açıkça tamamlanan fişler seçilirse fişsizler dışarıda kalır.
- Bekleme havuzu kaydedilmemiş taslağın parçasıdır. Yerleşim kaydında eksik masa arşivlendiği için bekleyen masa varken kayıt yapılamaz. Tasarım modu mevcut bölüm ayarı gibi hemen kaydolur. Yeni uç ve göç gerekmedi. 2900 bandı devir tablosuna eklendi.
- Ortak rehber kaydına üç tur ve satış sorgusu DTO’suna tek isteğe bağlı süzgeç eklendi. Personel tüketimi sınırı için gerçek işleyici ile tarih ve indirme kontrollerinin bulunduğu sayfa kullanıldı.

## Kardo’ya göre görünür fazlalar

- İki ay arasında ters yönde seçim de yapılır. Üst sınır seçimin yanında görünür. Yirmiden fazla seride grafik içinde arama yapılır, tablonun ve dosyanın toplamları aynı kalır.
- Gönderim bilgisinin eksikliği ayrı süzülür. Satışa dönüşmemiş taslak ile gerçek fişin ayrımı görünür. Kategori değişimi renk yanında yön oku taşır.
- Masa önce veya hücre önce seçilebilir. Beklemeye alma geri alınabilir. Masayı yeni bir hücreye bağlamak için eski masayı silmek gerekmez.

## Dış bağımlılık

Bu 39 satır için dış servis, gerçek cihaz veya yeni bağımlılık gerekmedi. Sağlayıcılara dokunulmadı.

## Değişen dosyalar

- `apps/api/src/pos/pos5-reports.service.ts`
- `apps/api/src/sales/dto.ts`
- `apps/api/src/sales/pos-g5.spec.ts`
- `apps/api/src/sales/receipt-integrity.ts`
- `apps/api/src/sales/sales-depth.service.ts`
- `apps/api/test/pos-eksik-g5.e2e-spec.ts`
- `apps/web/src/lib/guides.ts`
- `apps/web/src/lib/salesReports.ts`
- `apps/web/src/pages/panel/pos/FloorDesigner.tsx`
- `apps/web/src/pages/panel/pos/PosFloorPage.tsx`
- `apps/web/src/pages/panel/pos/PosPaymentReportsPage.tsx`
- `apps/web/src/pages/panel/pos/posFloorG5.test.tsx`
- `apps/web/src/pages/panel/sales-reports/ReportCalendar.tsx`
- `apps/web/src/pages/panel/sales-reports/SalesReportPage.tsx`
- `apps/web/src/pages/panel/sales-reports/posG5.test.tsx`
- `apps/web/src/pages/pos/drawer/Report.tsx`
- `docs/pos-devir.md`
- `docs/pos-eksik-g5.md`

## Doğrulama

Bu çalışma klasöründe bağımlılıklar eksikti. Kilit dosyası aynı olan yerel g2 kopyasındaki kurulu paketler G5’e kopyalandı. Prisma istemcisi bu klasörün şemasıyla çevrimdışı üretildi. Kilit dosyası değişmedi.

```sh
PRISMA_GENERATE_SKIP_AUTOINSTALL=1 CHECKPOINT_DISABLE=1 npm_config_offline=true npm run prisma:generate -w apps/api
(cd apps/api && npm_config_offline=true npx jest --watchman=false --runInBand --selectProjects unit --runTestsByPath src/sales/pos-g5.spec.ts src/sales/receipt-integrity.spec.ts src/sales/sales-depth.spec.ts src/sales/kiyas.spec.ts src/pos/salon-extras.spec.ts)
(cd apps/web && npm_config_offline=true npx vitest run src/pages/panel/pos/posFloorG5.test.tsx src/pages/panel/pos/posFloor.test.tsx src/pages/panel/pos/posSalonExtras.test.tsx src/pages/panel/pos/floorLayout.test.ts src/pages/panel/pos/posPayments.test.tsx src/pages/panel/sales-reports src/pages/pos/drawer/Drawer.test.tsx src/lib/phase51.test.ts src/lib/salesReportsQty.test.ts)
npm run typecheck
npm run typecheck -w apps/web
git diff --check
```

- API’de 5 dosyada 43 birim testi geçti. Boş indirim listesinde sebep sayısı için gereksiz sorgu kaldırıldı ve ilgili testler yeniden geçti.
- Webde 12 dosyada 143 test geçti. Mevcut `posFloor.test.tsx` koşusunda React `act(...)` uyarıları görüldü.
- API ve web tip kontrolleri geçti. Son eklenen iki bileşen testinden sonra web tip kontrolü tekrar geçti. Git boşluk denetimi temiz.

## Yöneticinin koşacağı e2e

`TEST_ADMIN_URL` yalnızca test PostgreSQL sunucusunu gösterecek şekilde ayarlandıktan sonra depo kökünde çalıştırın. İlk dosya G5 için yeni, kalan beş dosya ilgili eski davranışları sınar.

```sh
(cd apps/api && npx jest --watchman=false --runInBand --selectProjects db --runTestsByPath \
  test/pos-eksik-g5.e2e-spec.ts test/pos-report-integrity.e2e-spec.ts \
  test/sales-depth.e2e-spec.ts test/pos-staff-points.e2e-spec.ts \
  test/pos-salon-extras.e2e-spec.ts test/pos-tables.e2e-spec.ts)
```

Yeni dosyada tarih uçları, kartlar, kalemler, CSV toplamları, aynı masanın taşınması ve iki ayrı deneme hesabının veri yalıtımı sınanır.

## Test sitesinde denenecek adımlar

1. İki deneme hesabında aynı adlı masa ve ürünler kullanın. Birinci hesaba masalı, gel-al ve paket satışları, indirim nedenleri ve silinmiş taslaklar ekleyin. İkinci hesapta birincinin rapor satırlarının, dosya verisinin ve krokisinin görünmediğini kontrol edin.
2. Silinen ürünlerde son sekiz günü, fiyat değişikliklerinde ay başından bugüne aralığını, masa geçmişinde son dört günü kontrol edin. Çift takvimde okları, ay ve yıl listelerini kullanın. Önce 3 Mart 2024’ü sonra 29 Şubat’ı seçin. Dört gün görünmeli.
3. Silinen ürünlerde 90 ve 91, fiyat değişiklikleri, indirimler ve personel tüketiminde 365 ve 366 gün deneyin. Sınırın üzerindeki aralık uygulanamamalı. Geçerli aralıkta ekran, CSV ve Excel’in satır ve toplamlarını karşılaştırın.
4. Fiyat değişiklikleri turunu açın ve değiştiren kişiyi arayın. İndirimlerde yüklenirken beş iskeleti, ardından sebep sayısını kontrol edin. Garson veya indirim adı kırılımına geçince aynı süzgeçte sebep sayısı değişmemeli.
5. Personel satışlarında metin ve sayı başlıklarına iki kez basın. Terminalde özet ve ayrıntıyı ayrı sıralayın. Gün karşılaştırmasında ilk gün geçen haftanın aynı günü, ikincisi bugün olmalı. İki günü elle değiştirip farkın ilk günden ikinci gün çıkarılarak hesaplandığını doğrulayın.
6. Zaman kırılımında 201 ayrı ürün ve 201 ayrı kategori içeren deneme verisiyle son seriyi arayın. Arama tabloyu ve toplamı değiştirmemeli. Günler yan yana ekranında kategori ortalamasını, önceki güne göre artış ve azalış oklarını inceleyin.
7. Masa geçmişinde durum rozetlerini ve sayfalar arasında sabit kalan Bugün ile Ürün sayısı kartlarını inceleyin. Masasız sekmesinde paket ve gel-al birlikte, Gel-al sekmesinde yalnız gel-al görünmeli. İki dosya biçiminde de aynı kapsamı doğrulayın.
8. Kalem dökümü turunu açın. Masaya eklenmedi, Onaylandı ve Gönderim bilgisi yok seçeneklerini ayrı deneyin. Fişsiz taslak ciroya eklenmemeli. Gönderilmeden silinen kalemde rozet, fişi olan kalemde adisyonu açan göz görünmeli.
9. Yetkili kullanıcıyla bölüm turunu açın. Hücre seçerek yerleştir seçeneğinde aksesuar seçip Escape ve İptal ile vazgeçin. Yeniden seçip koordinatları ok tuşlarıyla izleyin ve Enter ile yerleştirin. Hızlı eklemeyi ve sürüklemeyi de deneyin.
10. Bir masayı beklemeye alın, bir yeni masa ekleyip bekletin. Bekleyen varken kayıt kapanmalı. Çip ve boş hücre listesi üzerinden yerleştirin. Yerleşmiş masayı listeden taşıyın, geri alıp yineleyin. Kaydet ve yenile sonrasında kopya veya kayıp olmamalı.
11. Üst çubukta POS’ta tasarım modunu değiştirin. Bölüm kartı ve yeniden açılan kroki aynı ayarı göstermeli. Düzenleme yetkisi olmayan kullanıcıyla değişiklik yapılamadığını sınayın.

## Yapılmayanlar

- PostgreSQL ve port gerektiren e2e koşusu görev gereği yöneticiye bırakıldı. Gerçek veritabanında sorgular ve yalıtım henüz doğrulanmadı.
- Test sitesinde elle deneme ve dağıtım yapılmadı. Dış bağlantı ve dağıtım bu çalışma kapsamında yasak. Birleşik test koşusu, commit ve PR yöneticide.
- A15 ve A02’de ertelenen satır yok. Şema değişmediğinden göç dosyası gerekmedi.
