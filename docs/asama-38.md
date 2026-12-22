# 38. aşama: satış verisini derinleştirme

Kasadan gelen fiş artık yalnızca "toplam, kalemler, ödeme" değildir. Masa,
kişi sayısı, satış kanalı, ikram, bahşiş, servis bedeli, indirim adı ve
nedeni, iptal notu, silen kişi, cihaz, açık adisyon ve iş günü de alınır;
bu bilgilerle yirmi yeni rapor, ürün rapor grupları, şube bazlı iş günü
kuralı ve ürün, kategori, ödeme tipi hedefleri gelir. Hepsi var olan
**Satış ve kasa** modülünün parçasıdır; yeni ücretli modül yoktur.

Önceden satış tarafında fiş listesi, günlük ve dönemlik toplamlar, ürün ve
personel sekmeleri vardı. Tek tek kalem ya da ödeme listesi, gün defteri,
masa ve kuver, silinen ürün, fiyat değişikliği, serbest aralık ve gün
karşılaştırması yoktu; gece yarısından sonra satış yapan şubede sabaha karşı
kesilen fiş ertesi günün cirosuna yazılıyordu.

## 1. Fişte alınan ek alanlar (S5, S20)

Bütün alanlar isteğe bağlıdır. Göndermeyen kasa için hiçbir şey değişmez;
eski istekler aynen çalışır. Aynı alanlar üç yoldan da alınır: gönderim ucu
(`POST /integrations/sales`), CSV / Excel içe aktarma ve çekme bağlantıları.

### Gönderim ucu

Fişte:

| Alan | Açıklama |
| --- | --- |
| `status: "OPEN"` | Açık adisyon. Ciroya ve hiçbir satış toplamına girmez. Kapanınca aynı `externalId` ile `COMPLETED` gönderilir, fiş tamamlanmış fişe dönüşür. |
| `table`, `tableSection` | Masa adı ve bölümü. |
| `guestCount` | Kişi sayısı (kuver). |
| `channel` | Satış kanalının kasadaki adı (ör. Salon, Paket, bir platform adı). Serbest metindir; adlar koda gömülmez. |
| `orderType` | `DINE_IN`, `TAKEAWAY`, `DELIVERY` ya da kasadaki yazısı. Verilmezse kanal adından çıkarılmaya çalışılır. |
| `tip` | Bahşiş (TL). Fiş toplamına **dahil değildir**. |
| `serviceCharge` | Servis bedeli (TL). Fiş toplamına **dahildir**. |
| `treatTotal` | İkramların liste değeri. Verilmezse ikram satırlarından toplanır. |
| `discountName`, `discountReason` | İndirimin adı ve nedeni. |
| `cancelNote`, `cancelledBy: { id, name }` | İptal notu ve iptal eden kişi. |
| `device` | Satışın yapıldığı cihaz (kasa, el terminali). |
| `openedAt`, `closedAt` | Adisyonun açılış ve kapanış zamanı (saat dilimiyle). |
| `businessDate` | Kasanın kendi iş günü (`YYYY-AA-GG`). Verilirse şubenin kuralının yerine geçer. |

Kalemde: `treat` (ikram: müşteriden alınmaz; satırın tutarı ikramın liste
değeri olarak saklanır, ciroya girmez), `inBundle` (menü içinde satıldı),
`discount`, `discountName`, `discountReason` (kalem indirimi) ve `note`.

Silinen kalem de kalem listesinde gönderilir: `removed: true`, isteğe bağlı
`waste` (hazırlandıktan sonra silindi, zayi), `sentToKitchen`,
`removeReason`, `removedBy: { id, name }`, `removedAt`. Silinen kalem satış
değildir; ciroya ve adetlere girmez, ayrı tutulur.

Ödemede: `bank`, `authCode`, `reference`, `terminalId`, `batchNo`,
`cardLast4` (yalnızca son dört hane; tam kart numarası kabul edilmez),
`origin`, `paidAt`, `staff`, `status` (`SUCCESS` varsayılan, `PENDING`,
`FAILED`) ve `removed` (silinmiş ödeme, isteğe bağlı `removedBy`).
Geçmeyen, bekleyen ve silinen ödemeler ayrı tutulur; ödenen tutara ve
ciroya girmez.

Fiyat değişikliği için ayrı uç: `POST /integrations/sales/price-changes`,
aynı şube anahtarıyla.

```json
{ "priceChanges": [{ "externalId": "pc-881", "product": "Latte", "code": "LAT", "oldPrice": 95, "newPrice": 105, "changedAt": "2027-01-14T09:30:00+03:00", "changedBy": { "id": "7", "name": "Ece" }, "reason": "Zam" }] }
```

Yanıt `{ "received": 1, "saved": 1 }`. Aynı `externalId` ikinci kez gelirse
atlanır.

### Dosyadan içe aktarma

Eşleme ekranına şu sütunlar eklendi: masa, masa bölümü, kişi sayısı, satış
kanalı, satış türü, bahşiş, servis ücreti, indirim adı, indirim sebebi,
iptal notu, iptal eden, cihaz, ikram, silindi, zayi, silen, silme sebebi,
kalem indirimi, kalem notu, banka, yetki kodu ve referans. "Silindi" sütunu
dolu satır silinen kalem olarak, "ikram" sütunu dolu satır ikram olarak
okunur. Fiyat değişikliği dosyadan alınmaz.

### Çekme bağlantıları

Bağlayıcı sonucu (`PullResult`) aynı alanları ve isteğe bağlı
`priceChanges` listesini taşır. Kardo bağlayıcısı ek alanları yalnızca
yanıtta varsa okur. **Dürüst not:** bu ek alanların Kardo yanıtındaki adları
canlı sistemde doğrulanmadı; bağlayıcı olası adları savunmacı biçimde dener,
alan yoksa hiçbir şey yazmaz. Canlı bağlantıda ilk çekimden sonra alan
adlarının gözle doğrulanması gerekir.

## 2. İş günü kuralı

Her fişin bir **iş günü** vardır (`sales.business_date`) ve bütün satış
raporları, şüpheli işlem listesi ve yeni raporlar iş gününe göre toplar.
İş günü şöyle belirlenir:

1. Kasa `businessDate` gönderdiyse o gün.
2. Şubeye kesim saati girildiyse (`0`–`12`): yerel saatle kesim saatinden
   önceki satış önceki güne yazılır.
3. Kesim saati girilmediyse ve şubenin ciro hedefindeki çalışma saatleri
   gece yarısını geçiyorsa (kapanış saati açılıştan küçük), kapanış saati
   kesim sayılır.
4. Hiçbiri yoksa takvim günü.

Kural veritabanında bir tetikleyiciyle uygulanır; fiş hangi yoldan gelirse
gelsin aynı hesap yapılır. Şubenin kesim saati, saat dilimi ya da çalışma
saatleri değişince o şubenin (kasa günü göndermemiş) fişleri yeniden
günlenir. Sayfa: **Satış raporları › İş günü kuralı**
(`/panel/satis-raporlari/is-gunu`). Değişiklik onay ister, işlem kaydına
`sales.day_rule_set` yazılır ve geri alınabilir (eski saati seçmek yeter).

- `GET /sales-reports/day-rule` (`SALES_VIEW`)
- `PUT /sales-reports/day-rule/:branchId` gövde `{ "cutoffHour": 0..12 | null }` (`SALES_MANAGE`, şube kapsamı)

## 3. Satış raporları (`/panel/satis-raporlari`)

Menüde "Satış ve kasa" grubunda. İzin `SALES_VIEW`; kişi yalnızca
kapsamındaki şubeleri görür; modül kapalıysa uçlar `403 MODULE_DISABLED`
döner ve sayfa modül uyarısını gösterir. Bütün raporlar aynı kabuğu
kullanır: süzgeçler adres çubuğunda durur, hazır tarih aralıkları (bugün,
dün, son 7 ve 30 gün, bu ay, geçen ay, bu yıl), özet kartları, grafik,
sıralanabilir sütunlar, toplam satırı, boş durum, CSV ve Excel dışa
aktarma, **Yazdır / PDF** (temiz yazdırma görünümü; tarayıcıdan PDF olarak
kaydedilir) ve satırdan ilgili rapora ya da fişe inme.

| Rapor | Hedef | Ne gösterir |
| --- | --- | --- |
| Gün defteri | S8 | Her iş günü: ciro, KDV hariç tutar ve KDV (orana göre ayrışmış), indirim, ikram, servis, bahşiş, iptal, iade, silinen ve zayi tutarları, ödeme tipleri. Güne tıklayınca o günün fişleri açılır. |
| Günün fişleri | S8 | Seçilen günün bütün fişleri, KDV ve ödeme dökümü; satırdan fiş ayrıntısına inilir. |
| Kalem dökümü | S6 | Satılan her kalem tek tek; ikram, indirimli, menü içi süzgeçleri; garson, kategori, rapor grubu, kanal, cihaz ve arama. |
| Ödemeler | S7 | Alınan her ödeme banka künyesiyle (banka, yetki kodu, referans, terminal, kart son dört hane); geçmeyen ve silinen ödemeler ayrı durumla. |
| Şube ciroları | S9 | Şubeler yan yana: ciro, fiş, kişi, ortalama hesap, servis, ikram, iptal, zayi, ödeme tipleri ve önceki döneme göre değişim. |
| Kasa özeti | S10 | Dönemin kasası; ödeme tipine, kanala, satış türüne, cihaza, kasiyere ya da bankaya göre kırılım; adlı indirimler, servis, bahşiş, iptaller, açık adisyonlar, kişi başı. |
| Açık adisyonlar | S5, S20 | Kapanmamış adisyonlar: masa, kişi, garson, tutar ve ne kadar süredir açık. |
| Satış sayıları | S11 | Ürün ürün adet; ikram ve menü içi adetler ayrı, indirim, ortalama fiyat, pay; kategoriye, rapor grubuna ya da satış türüne göre toplanır; personel, cihaz, kanal ve en az adet süzgeci. |
| Zaman kırılımı | S12, S22 | Ürün, kategori, garson, ödeme tipi ya da kanal satırları; saat, haftanın günü, gün, hafta, ay ya da yıl sütunları. Gün görünümü 92 güne, yıllık görünüm beş yıla kadar. |
| Kategori karşılaştırma | S13 | İki serbest tarih aralığı kategori ya da ürün bazında yan yana: adet, tutar, fark ve yüzde. |
| Gün karşılaştırma | N16 | İki gün "aynı saate kadar": toplam, ödeme tipleri ve kanallar. |
| Günler yan yana | N16 | Seçilen en fazla 10 gün tek tabloda. |
| Kuver | S14 | Kişi sayısı ve kişi başı ciro; günlük, haftalık, aylık, yıllık. |
| Masa raporu, masa geçmişi | S15 | Masa masa ciro, fiş, kişi, ortalama hesap, oturma süresi, günlük devir; masaya tıklayınca adisyonları. |
| Silinen ürünler | S16 | Silinen kalemler: kim, ne zaman, neden; mutfağa gitmiş miydi, zayi mi. Kişiye ya da güne göre toplanır. |
| Fiyat değişiklikleri | S16 | Eski ve yeni fiyat, fark, değiştiren, neden. |
| İndirimler | S5 | İndirim adına, nedenine ya da garsona göre. |
| İkramlar | S5, S11 | İkram edilen ürünler; ürüne, garsona ya da güne göre adet ve liste değeri. |
| Personel satış tablosu | S17 | Garson × kategori ya da garson × ürün; adet ya da tutar. |

Uçlar:

- `GET /sales-reports` rapor listesi, `GET /sales-reports/options` süzgeç seçenekleri
- `GET /sales-reports/:slug` rapor; `GET /sales-reports/:slug/export?format=csv|xlsx` dışa aktarma (işlem kaydı `report.exported`)

Dışa aktarma ekrandaki sütunları ve süzgece uyan bütün satırları (en fazla
50.000) verir; tutarlar TL'dir. Fiş ayrıntısı penceresi de derinleşti: masa,
kişi, kanal, açılış ve kapanış, servis, bahşiş, ikram, indirim adı ve
nedeni, iptal eden ve notu, cihaz; silinen kalemler, geçmeyen ödemeler ve
banka bilgileri. Fişler sayfasına "Açık adisyonlar" süzgeci eklendi.

### Ürün rapor grupları (S18)

`/panel/satis-raporlari/gruplar`. Kendi ürün kümeleriniz ve muhasebe grup
kodu. Satış sayıları, kalem dökümü, zaman kırılımı ve personel satış
tablosunda süzgeç; satış sayılarında gruplama olarak kullanılır. Gruplar
hesap genelindedir: okumak için `SALES_VIEW`, kurmak ve değiştirmek için
hesap kapsamında `SALES_MANAGE` gerekir. Grup silinmez; arşivlenir (onayla)
ve Arşiv sekmesinden geri alınır. Aktif gruplarda ad tektir. Bir ürün
birden çok gruptaysa her grupta sayılır.

- `GET /sales-report-groups[?archived=true]`, `GET /sales-report-groups/products?q=`
- `POST /sales-report-groups`, `PATCH /sales-report-groups/:id`, `DELETE /sales-report-groups/:id` (arşiv), `POST /sales-report-groups/:id/restore`

### Satış sayılarında maliyet ve brüt kâr

Satış sayıları raporu `cost=yes` ile istenince sekiz sütun daha verir: ortalama
adet maliyeti, toplam maliyet, bunun ikramı, maliyeti bilinen satış (KDV hariç),
brüt kâr, kâr marjı, maliyeti bilinen kalem ve maliyet durumu. Aynı sütunlar CSV,
Excel ve arka plan dosyasında da vardır. İstenmezse rapor eskisiyle aynıdır.

- Maliyet bir tahmindir: satış günündeki son alış fiyatı ve bugünkü reçete
  kullanılır. O günden önce fiyat kaydı yoksa kartın kayıtlardan önceki fiyatı,
  o da yoksa bugünkü fiyatı geçerlidir. Sıfır fiyat, fiyatsız sayılır. İptal
  edilen alış hiçbir günün fiyatını belirlemez; geriye tarihli kayıt yalnız
  kendi gününden sonrasını değiştirir. Ana sayfa da aynı kuralı kullanır.
- Maliyeti bilinmeyen kalem boş kalır, 0 yazılmaz; nedeni "Maliyet durumu"
  sütununda ve `costInfo.missing` listesinde yazar. Kâr ve marj yalnız maliyeti
  ve KDV oranı bilinen kalemlerden hesaplanır.
- İkramın ve tamamı "Ödenmez" ya da personel puanıyla kapatılan kalemin geliri
  yoktur, maliyeti vardır. Bir kısmı ödenmeyen kalem tam maliyetli satıştır.
- İade edilenin maliyeti yalnız iadeler stoğa geri yazılıyorsa düşer. Kasadan
  iade edilen menü ve seçenek satıştaki satırlarıyla geri alınır. Bu düzenden
  önceki menü iadeleri tek satırdır ve "Reçete yok" görünür; bunlarda
  `costInfo.uncoveredRevenue` eksi olabilir.
- Ayrı satır olarak satılan seçenek kendi maliyetini taşır; zorunlu seçim fişte
  varsa varsayılan seçenek sayılmaz. Kural stok düşümüyle aynıdır.
- Toplam, ekranda görünen satırların toplamıdır; silinen, atık ve ciro dışı
  kalemler ile iptal edilen fişler girmez.
- Maliyet için stok modülü ve raporun bütün şubelerinde stok değerini görme ya da
  stok yönetme yetkisi gerekir. Eksikse rapor maliyetsiz açılır ve nedeni yazar.
- Satışın para birimi işletmenin bugünkü ayarından farklıysa maliyet kullanılmaz.
- İkram raporundaki reçete maliyeti aynı hesaptan gelir. Hiçbir ikramın maliyeti
  bilinmiyorsa toplam, kart ve "Bunun ikramı" boştur; grafikte maliyet yoktur.

## 4. Hedef türleri (P36)

Prim ve hedef sayfasındaki (`/panel/prim`) kademeli hedef planı artık dört
türde kurulur: **genel**, **ürün**, **kategori** ve **ödeme tipi** satış
hedefi.

- Ürün ve kategori hedefinde yalnızca eşleşen kalemler sayılır: adette
  miktar, ciroda kalem tutarı, fişte eşleşen kalemi olan fiş. İkram
  edilen ürün sayılmaz.
- Ödeme tipi hedefinde ciroda seçilen tiplerle ödenen tutar, fişte o
  tiplerden ödemesi olan fiş sayılır.
- Dönem haftalık ve aylığın yanında **tarih aralığı** olabilir (en fazla
  366 gün). Aralıklı hedefin tek dönemi vardır; bitince **Geçmiş** sekmesine
  düşer ve hakediş ödendi işaretlenir.
- Kişiler (rol ya da kişi listesi) ve kademeli ödül var olan plan
  düzenindedir.
- Sekmeler: **Aktif**, **Geçmiş**, **Silinen**. Silinen plan geri alınır
  (`POST /bonus/plans/:id/restore`, işlem kaydı `bonus_plan.restored`);
  ödeme kayıtları yerinde durur.

`GET /bonus/plans?state=active|past|deleted`. Plan gövdesine `targetScope`
(`ALL`, `PRODUCT`, `CATEGORY`, `PAYMENT`), `categoryMatch`,
`paymentMethods`, `period: "CUSTOM"`, `startsOn`, `endsOn` eklendi. Tür
göndermeyen eski istek aynı sonucu verir (adet hedefi ürün hedefidir).

## 5. Rakipte görülemeyen raporlar

Rakip panelin şu raporlarında tablo ve grafik yapısı, incelenen hesapta veri
olmadığı için görülemedi. Bu aşamaya düşenler **Kardo'da görülemedi**;
kendi tasarımımızla yapıldı:

| Rapor | Durum |
| --- | --- |
| Kanal raporu | Kardo'da görülemedi. Bizde: Kasa özeti, kanala göre kırılım; kanalı gelmeyen satış ayrı satırda. |
| Silinen ürün raporu | Kardo'da görülemedi. Bizde: Silinen ürünler. |
| Fiyat değişiklikleri raporu | Kardo'da görülemedi. Bizde: Fiyat değişiklikleri. |
| Gelir ve gider grafiği (yıllık görünüm) | Kardo'da görülemedi. Gider ve kasa raporlarında yıl seçeneği 47. aşamadan beri var; satış tarafında Zaman kırılımı ve Kuver yıllık görünüm verir. |
| Ödeme tipi grafiği | Kardo'da görülemedi. Bizde: Zaman kırılımı, satır olarak ödeme tipi. |
| Ödeme yöntemi karşılaştırma | Kardo'da görülemedi. Bizde: Gün karşılaştırma (aynı saate kadar). |
| İkram ve personel (iki sekme) | Kardo'da görülemedi. Bizde: İkramlar, ürüne ya da garsona göre. |
| Paket satışları tablosu | Kardo'da görülemedi. Bizde: Satış sayıları, satış türüne göre. |
| Seçim grubu, ürün opsiyonu, menü bileşeni ve opsiyon raporları (dört rapor) | Kardo'da görülemedi. Bu aşamanın kapsamında değil (kendi satış ekranı aşamaları, S19). |
| Kasa kapanış giderleri | Kardo'da görülemedi. Gider ve kasa modülünün konusu (47. aşama). |
| Puan ile satışlar | Kardo'da görülemedi. Sadakat aşamasının konusu. |

## Kararlar ve varsayımlar

- **Açık adisyon** yeni bir fiş durumudur (`OPEN`). Ciro sorgularının hepsi
  tamamlanan fişi süzdüğü için açık adisyon hiçbir toplama girmez; şüpheli
  işlem sayılmaz.
- **İkram** satış kalemidir ama tutarı 0'dır; liste değeri ayrı tutulur.
  Var olan ürün raporu ikram adedini saymaya devam eder; yeni Satış sayıları
  raporu ikramı ayrı sütunda verir. Prim ve hedefte ikram sayılmaz.
- **Servis bedeli toplama dahil, bahşiş dahil değil** kabul edildi.
- **Kanal** serbest metindir; satış türü (masa, gel-al, paket) kanal
  adından çıkarılır.
- **Silinen kalem** ve **geçmeyen ödeme** ayrı tablolardadır; satış ve
  ödeme toplamlarını etkilemez.
- **Maliyet rakamları yoktur.** İkram ve zayi satış fiyatıyla (liste
  değeriyle) gösterilir; reçeteden gelen maliyet stok aşamalarına
  bırakıldı. Raporlar bunu not olarak yazar.
- İş günü, kesim saatinden **önceki** satışı önceki güne yazar; kesim saati
  0–12 arasındadır. İşletmenin saat dilimi değişirse (şubenin değil) geçmiş
  fişler kendiliğinden yeniden günlenmez; şubenin kesim saatini yeniden
  kaydetmek yeniden günler.
- Prim hesabı satış anına göre dönem ayırmaya devam eder (iş gününe
  geçirilmedi; 35. aşamanın davranışı korunur).
- Sayfalı raporlar sunucuda zamana göre sıralanır; sütun başlığıyla
  sıralama yüklenen sayfanın içinde çalışır.
- Zaman kırılımında gün sütunu en fazla 92 gün, saat ve haftanın günü 366
  gün, hafta, ay ve yıl beş yıla kadar.
- Rapor grupları ürünü kasadaki adından üretilen anahtarla tutar; kasada adı
  değişen ürün gruptan düşer.
- Fiyat değişikliği yalnızca gönderim ucundan ve çekme bağlantısından
  alınır.
- PDF için yeni bağımlılık eklenmedi: yazdırma görünümü kullanıldı.
- Demo verisi: üretilen demo fişlerine kanal, satış türü, masa, kişi sayısı
  ve cihaz eklendi (rastgele sayı üretecini tüketmeden; diğer demo verisi
  aynı). İkram, silinen kalem, açık adisyon ve fiyat değişikliği demo
  verisine eklenmedi; eklenirse günlük toplamları tutturan demo
  denetimlerinin de güncellenmesi gerekir.

## Bu aşamada yapılmayanlar

- Eşleme tablosundaki "bizde daha iyisi" önerilerinden şunlar yapılmadı:
  hiç adisyon açılmamış masaların listelenmesi (masa tanımı yok; masa
  yalnızca fişten bilinir), uzun süre açık kalan adisyon için gün sonu
  bildirimi, silinen kalemin şüpheli işlem kuralına bağlanması, fiyat
  değişikliğinin sonraki günlerin adedine etkisi, kalem dökümünden personel
  kartına geçiş.
- Panelden fişe ödeme ekleme ve kalem kaldırma kendi satış ekranı
  aşamalarının konusudur.
- İkram ve zayi maliyeti (reçeteden) stok aşamalarındadır.

## Veritabanı

Göçler `20270114000000` – `20270114000210`:

- `sale_status_open`: `SaleStatus` enum değerine `OPEN`.
- `sales_depth`: `sales`, `sale_items`, `sale_payments` tablolarına isteğe
  bağlı sütunlar; `branches.day_cutoff_hour`; yeni tablolar
  `sale_removed_items`, `sale_void_payments`, `sale_price_changes`,
  `product_report_groups`, `product_report_group_items` (hepsinde
  `account_id`, zorunlu RLS ve `tenant_isolation` politikası); iş günü
  tetikleyicisi ve var olan fişlerin iş günü.
- `business_date_sync`: şube kuralı değişince fişleri yeniden günleyen
  tetikleyiciler.
- `bonus_period_custom`, `bonus_target_scope`: hedef türleri ve tarih
  aralığı.

Yeni tablolar kiracı modelleri listesine ve kişisel veri dışa aktarımına
(rapor grupları, fiyat değişiklikleri) eklendi.

## Testler

- API: `test/sales-depth.e2e-spec.ts` (alımın üç yolu, yeniden gönderim,
  fiyat değişikliği, iş günü kuralı, her raporun rakamları, dışa aktarma,
  rapor grupları; her rapor için hesaplar arası ayrım, şube kapsamı ve modül
  kapalıyken `MODULE_DISABLED`), `test/bonus-targets.e2e-spec.ts` (hedef
  türleri, tarih aralığı, durum sekmeleri, geri alma, ayrım, modül kilidi),
  `src/sales/sales-depth.spec.ts`, `src/bonus/bonus.spec.ts`.
- Web: `src/pages/panel/sales-reports/salesReports.test.tsx` (rapor listesi,
  rapor sayfası, süzgeçler, inme, dışa aktarma, boş ve hata durumları, rapor
  grupları, iş günü kuralı, fiş ayrıntısı, yetki ve modül kapalı),
  `src/pages/panel/bonusDepth.test.tsx` (hedef türleri).
