# 50. aşama: stok 2 (reçete, satıştan düşüm, maliyet, onaylı sayım, transfer, tüketim)

49. aşamanın hareket defteri üzerine kurulur. Kasadan satılan ürünün hangi
malzemeden ne kadar harcadığı reçeteyle tanımlanır; satış gelince reçete
malzemeleri satış deposundan düşülür, ürünün maliyeti ve kâr marjı son alış
fiyatlarından hesaplanır. Depoda gerçekte ne olduğu envanter sayımıyla
bulunur ve onaylanınca fark sayım düzeltmesi olarak stoğa yazılır. Depolar,
şubeler ve işletmeler arasında ürün transferle gönderilir; başka şubeye giden
transferin irsaliye ve faturaları kendiliğinden oluşabilir. Tüketim raporu
her ürünün aralıktaki giriş, çıkış ve tüketimini hareket türüne göre verir.

Hepsi **Stok** (`STOCK`) modülünün içindedir; modül varsayılan kapalıdır,
satın alınır ve kilitlenir (`docs/ucretli-moduller.md`). Kapalıyken bütün yeni
uçlar `403 MODULE_DISABLED` döner, menüde görünmez.

## Yetkiler

İki yeni yetki eklendi; diğerleri 49. aşamadandır.

| Yetki | Bu aşamada ne yapar |
| --- | --- |
| `STOCK_VIEW` | Reçeteleri, birim maliyetleri, satıştan düşüm listesini, sayımları (beklenen miktar ve farkla), transferleri ve tüketim raporunu görür. |
| `STOCK_MANAGE` | Reçete yazar, arşivler, kasa ürününü yok sayar; satıştan düşüm ayarını değiştirir; elle maliyet girer, maliyetleri yeniden hesaplatır. Reçete ve ayar işletmenin tamamını kapsayan yetki ister. |
| `STOCK_ADJUST` | Sayımı onaylar ("stokları eşitle"), satır satır onaylar, onayı gerekçeyle kaldırır; geriye dönük satış düşümünü çalıştırır. |
| `STOCK_COUNT` (yeni) | Sayım kartı açar, sayar (elle ya da barkodla), onaya gönderir. Stok görme yetkisi yoksa **kör sayar**: beklenen miktar ve fark ona gösterilmez. `STOCK_MANAGE` körlüğü kaldırmaz, yalnız birim maliyeti gösterir. |
| `STOCK_TRANSFER` (yeni) | Kapsadığı şubenin deposundan transfer gönderir, kendi şubesine gelen transferi teslim alır, transferi düzeltir, iptal eder, fatura oluşturur. |

Hazır rollerde: hesap sahibi ve işletme müdürü hepsi; şube müdürü
`STOCK_COUNT` ve `STOCK_TRANSFER` de alır; vardiya sorumlusu zayıya ek olarak
`STOCK_COUNT` alır. Personel ana ekranında sayım izni olana "Envanter sayımı"
kartı çıkar.

## Reçete (T10)

- **Menü ürünü reçetesi:** kasa ürünü (POS eşlemesinden ve satışlardan gelen
  ürün adı) ana malzemeler (stok kartı, miktar, birim) ve opsiyon gruplarıyla
  tanımlanır. Grup zorunlu ya da isteğe bağlıdır; her seçeneğin kendi
  malzemeleri, ek fiyatı ve kasadaki karşılığı (satır adı) vardır. Zorunlu
  grupta bir seçenek "varsayılan" işaretlenir.
- **Yarı mamul reçetesi:** yarı mamul stok kartı için verim (ör. 1 lt şurup)
  ve malzemeler. "Satışta malzemelerinden düş" açıksa menü ürünü satıldığında
  yarı mamulün kendisi değil malzemeleri düşülür (iç içe en çok 5 kat; döngü
  engellenir).
- Liste menü ürünleri ve yarı mamuller sekmeleriyle gelir: reçeteli,
  reçetesiz, yok sayılan; 90 günlük satış adedi, maliyet aralığı, satış
  fiyatı, marj. Marj KDV hariç satış fiyatından hesaplanır (menü kataloğu ve
  satış raporuyla aynı kural); hedef marjdan KDV dahil fiyat önerilir, fiyat
  kendiliğinden değişmez. Reçetesiz ürünler satıştan düşüm ekranından tek tıkla
  açılır. Arşiv ve geri alma, CSV ve Excel dışa aktarma vardır.
- **Yok say:** stoktan düşmeyecek kasa ürünü (ör. servis ücreti) yok
  sayılır; reçetesiz listesinde görünmez, geri alınabilir.

## Birim maliyet (M16)

- Ürün maliyeti = ana malzemeler + **zorunlu grupların varsayılan
  seçeneği**. En düşük ve en yüksek maliyet, her grubun en ucuz ve en pahalı
  seçeneğiyle (isteğe bağlı gruplar en düşükte hiç seçilmemiş sayılır)
  aralık olarak gösterilir.
- Malzeme fiyatı stok kartının **son alış fiyatıdır**. Fiyatı olmayan malzeme
  varsa maliyet "eksik" işaretlenir ve hangi malzeme olduğu yazılır.
- Satış fiyatı reçetede girilirse o, girilmezse kasadaki son satış fiyatı
  kullanılır. Brüt kâr, marj (satışa göre) ve kâr oranı (maliyete göre)
  hesaplanır; marjı yüzde 30 altı kritik, 60 altı uyarı rengindedir.
- Maliyet değişince (giriş, fatura, elle maliyet, reçete değişikliği) maliyet
  geçmişine tarihli satır düşer; detayda hangi sebeple değiştiği görünür.
  "Yeniden hesapla" onay ister ve bütün reçeteleri bugünkü fiyatlarla
  hesaplar.
- **Elle maliyet:** ürün kartının Maliyet sekmesinden girilir; stok miktarı
  değişmez, ayrı bir maliyet kaydı olarak geçmişe düşer. Aynı sekmede son
  alış fiyatı, 90 günlük ağırlıklı ortalama, ürünün kullanıldığı reçeteler ve
  son 90 günde satıştan düşen miktar görünür.

## Satıştan düşüm (T11)

- İşletme ayarıdır: açık/kapalı, "stok yetmese de düş" (varsayılan açık),
  "iade fişinde malzemeyi geri yaz" (varsayılan kapalı), düşüm başlangıç günü
  (açılınca bugün).
- Kasa merkezinden (POS) gelen ve dosyayla içe aktarılan her fiş reçeteyle
  malzemelere açılır ve şubenin **satış deposundan** düşülür. Hareketler fişin
  iş gününe yazılır, kaynağı satıştır, yazan "Satıştan düşüm"dür.
- **Uzlaştırma:** fiş başına olması gereken tüketim ile o fiş için yazılmış
  hareketler karşılaştırılır, yalnızca fark yazılır. Aynı fiş yeniden gelirse
  ikinci kez düşülmez; değişirse farkı yazılır; iptal edilen ya da içe
  aktarması geri alınan fişin düşümü ters hareketle geri alınır.
- Fiş başına özet tutulur: düşüldü, kısmen düşüldü, reçetesiz, atlandı, geri
  alındı. Reçetesiz ürünler adet ve fiş sayısıyla ayrı listelenir.
- **Geriye dönük düşüm:** başlangıç gününden önceki ya da düşüm kapalıyken
  gelmiş fişler için tarih aralığı seçilir, önce önizlenir (kaç fiş, kaçı
  işlenmiş), sonra işlenir. En çok 92 gün. İstenirse düşülmüş fişler
  reçetenin bugünkü haliyle yeniden hesaplanır.
- Opsiyon satırları kasada ayrı satır geliyorsa seçeneğin "kasadaki
  karşılığı" ile eşleşir ve o seçeneğin malzemeleri düşülür.
- Stok yetmezse ve ayar kapalıysa o satır düşülmez, "stok yetersiz" görünür.

## Tüketim (T12)

- **Hareket türüne göre:** her ürün için açılış, her hareket türünde giriş ve
  çıkış (giriş, fatura, satış, zayi, sayım düzeltmesi, transfer, elle
  düzeltme ve ters hareketler), kapanış, tüketim miktarı ve tutarı, alış
  tutarı. Şube, depo, kategori ve ürün araması süzgeçleri; CSV ve Excel.
- **Reçete, zayi ve sayım:** gün, hafta, ay ya da yıl dönemleriyle reçeteden
  düşen, zayi ve sayım farkı; gerçek kullanım ve sapma (sayım farkının
  reçeteden düşene oranı). Ürün bazında da verilir.

## Envanter sayımı (T13, R14)

- Sayım kartı depo ve gün için açılır. İstenirse yalnızca seçilen kategoriler sayılır.
  Açılınca stok değişmez. Bir depoda aynı gün en fazla bir açık kart olabilir.
  Tüketim raporundaki “Sayım iste” ürünü açık karta ekler. Açık kart yoksa
  önceki kartlara dokunmadan yeni bir kart açar. Aynı günün önceki kartı
  veya başka bir gün aynı depoda aynı ürünü içeren bir ölçüm onay bekliyorsa
  miktarlar kaydedilebilir. Yeni gönderim önceki ölçümün sonuçlanmasını bekler.
  Günlük kontrolde aynı ürünün en son girilen miktarı kullanılır.
- Sayan kişi miktarı birimiyle girer ya da barkodu/stok kodunu okutur (her
  okutma 1 ekler; destekleyen tarayıcıda kamerayla). "Stokta yok"
  işaretlenebilir. Her giriş hemen kaydedilir.
- **Onaya gönder:** beklenen miktar ve birim maliyet o anda dondurulur; kart
  artık değiştirilemez. Sayılmayan ürünlere dokunulmaz.
- **Onay:** stok düzeltme yetkisi olan kişi farkı (miktar ve son alış
  fiyatıyla tutar) görür, satırları tek tek ya da hepsini onaylar ve
  "stokları eşitle" der. Fark **sayım düzeltmesi** hareketi olarak yazılır;
  yalnızca onaylanan satırlar (hiçbiri işaretli değilse sayılanların hepsi).
- **Onayı kaldır / yeniden aç:** gerekçe ister; yazılmış düzeltmeler ters
  hareketle geri alınır.
- **Sayım kontrolü:** bir şubenin bir gündeki bütün depo sayımları yan yana;
  önceki sayım, aradaki tüketim, beklenen, fark ve fark tutarı. Son beş onaylı
  sayımın en az üçünde eksik çıkan ürünler ayrıca uyarılır.
- 47. aşamanın kör sayımı (`/panel/sayim`, `/m/sayim`) **ayrı bir türdür** ve
  değişmedi; envanter sayımı `/panel/stok/sayim` altındadır.

## Depo transferi (T14, R15)

- Kaynak depo, hedef depo, gün, ürün satırları (miktar, birim, birim fiyat,
  yüzde iskonto), KDV oranı, not. Birim fiyat boşsa son alış fiyatı
  kullanılır; hedef depoda maliyet bu fiyattan yazılır.
- Kaynakta çıkış, hedefte giriş iki bacaklıdır. **Aynı şubede** hemen teslim
  alınır. **Başka şubeye** giden transfer hedef şubede `STOCK_TRANSFER` olan
  kişi teslim alana kadar "yolda" kalır (istenirse hemen teslim alınmış
  sayılır). Kaynakta stok yetmezse uyarı çıkar; "Yine de gönder" ile bakiye
  eksiye düşebilir.
- **Başka işletmeye** transfer (aynı hesapta): gönderen kişi hedef şubeyi de
  kapsamalıdır. Ürün hedef işletmede önce stok koduyla, bulunamazsa adıyla
  eşleşir; eşleşmeyen ürün için transfer reddedilir ve önce hedefte kart
  açılması istenir (birim ailesi de uymalıdır). Hesaplar arası transfer
  yoktur (hesap yalıtımı).
- **İrsaliye ve fatura:** Gider ve kasa modülü açıksa başka şubeye giden
  transferde (gönderirken ya da sonradan) kaynak şubede satış faturası ve
  irsaliye, hedef şubede alış faturası oluşur. Karşı taraf şubedir (cari
  bakiyeleri iki şubede de görünür), belgeler onaylı gelir ve **stoğu ikinci
  kez oynatmaz**. Transfere bağlı belgeler fatura ekranından düzenlenemez ve
  onayı kaldırılamaz (409); transfer iptal edilince belgeler de iptal olur.
- **Düzeltmede fiyat:** yanıttaki satır `id`si düzeltmede geri gönderilir; satır
  kimliği düzeltmeden sonra da aynı kalır. Maliyeti görmeyen kişi (iki şubeden
  birinde `STOCK_VIEW` ya da `STOCK_MANAGE` yok) fiyatı boş gönderir ve kayıtlı
  birim fiyat korunur; birim değişirse fiyat çevrilir (kuruşun altı
  `exactUnitPrice` ile saklanır). Kimliksiz istekte aynı ürünün satırları farklı
  fiyatlıysa ve satırlar aynen durmuyorsa `409 TRANSFER_PRICE_AMBIGUOUS` döner.
  Transferde olmayan satır kimliği `409 TRANSFER_LINES_CHANGED` döner.
- **Bilinmeyen fiyat:** fiyat yazılmamış ve kartın maliyeti yoksa satır fiyatsızdır
  (`unpriced`, fiyat ve tutar boş); yazılan 0 gerçek sıfırdır. Toplamın yanında
  `unpricedCount` gelir. Bu ayrım 20270301188000 göçünden sonraki satırlarda
  vardır; daha eski 0'ların hangisinin bilinmeyen olduğu bilinemez.
- Tutarı 32 bitlik sütuna sığmayan transfer, maliyeti görene `400 Tutar çok büyük.`
  döner. Görmeyene bu hata verilmez (sınırın yerinden fiyat hesaplanırdı);
  satırları fiyatsız yazılır.
- **Varsayılan fiyat:** kartın maliyeti satırın birimine kuruşun altıyla çevrilir
  (3 TL/kg = 0,3 kuruş/g), yalnız satır tutarı yuvarlanır. Hedef kart kaynağın
  maliyetini aynen alır. Satın alma siparişi, teslim, stok girişi ve
  stoğa giren alış faturası da böyledir;
  siparişte `unitPrice` kesirli gelir, girişte aslı `exactUnitPrice` alanındadır.
- **İptalde maliyet:** transfer, giriş ya da fatura iptal edilince kartın maliyeti
  bu belgeden geliyorsa kalan en yeni geçerli maliyet kaydına (kaynağı ne olursa
  olsun) döner; kayıt yoksa belgeden önceki maliyete. Daha yeni maliyet değişmez.
- Yoldaki transfer düzeltilebilir (fatura oluşturulmamışsa); teslim alınmış
  transfer düzeltilmez, iptal edilir (ters hareket). Belge numarası
  `TRF-YYYYAAGG-NNN`.
- Liste giden/gelen, durum, depo, arama ve tarih süzgeçleriyle; "ürüne göre
  grupla" seçeneğiyle ürün başına toplam miktar ve tutar. CSV ve Excel.

### Aynı isteğin tekrarı

`POST /stock/wastes`, `POST /stock/entries` ve `POST /stock/transfers` isteğe bağlı
`clientRequestId` (UUID) alır; sözleşme kasa hareketleriyle aynıdır.

- Aynı kimlik ve aynı içerik `201` ile ilk kaydı `"duplicate": true` alanıyla
  döndürür, stok ikinci kez oynamaz. Kaydın o anki hali döner (iptal edildiyse
  iptal edilmiş görünür). Maliyet alanları isteği gönderenin yetkisine göredir.
- Aynı kimlik başka içerik, tür, şube ya da hesapla `409 REQUEST_ID_REUSED` alır.
- Reddedilen istek kimliği tüketmez. `force` ve `confirmPriceDeviation` içerik
  sayılmaz; uyarıdan sonra aynı kimlikle gönderilir.
- Ekran kimliği taslak başına bir kez üretir; başarıdan sonra ve içerik değişince
  yeniler. Önceki sunucu sürümü bu alanı `400` ile reddeder: önce API yayımlanır.

## Alış faturası ve stok (R13, 48. aşamayla bağ)

- Tedarikçiden alış faturasında stok modülü açık ve kişinin stok yetkisi
  varsa "Stoğa giriş deposu" seçilir, kalemler stok kartına (ve birime)
  bağlanır. **Taslak fatura stoğa ve maliyete dokunmaz.** Fatura onaylanınca
  bağlı kalemler o depoya stok girişi olarak yazılır, son alış fiyatı
  güncellenir; onay kaldırılınca giriş iptal edilir (ters hareket). Faturadan
  gelen giriş stok girişi ekranından ayrıca iptal edilemez (409).
- İade faturası, satış faturası ve irsaliye stoğu oynatmaz.

## Aynı anda gelen istekler

Belgenin durumunu değiştiren her istek önce belgenin satırını kilitler, durumu
ve satırları sonra okur (`src/stock/stock-locks.ts`). Aynı belgeye aynı anda
gelen ikinci istek, birincinin bıraktığı durumu görür ve o durumun 409'unu
alır; stok bir kez değişir. Kapsam: transfer, stok girişi, zayi, sayım, depo
sıfırlama, açılış aktarımı, ürün talebi, geri çağırma, satış düşümü, sipariş
teslimi ve iptali, alış ve iade faturası, fatura eşleme.

- Kilit sırası her yerde aynıdır: fatura, sipariş, stok belgesi ya da satış
  fişi, ürün talepleri, depo (sayım), belge numarası, ürün kartları. Aynı
  türden satırlar kimlik sırasıyla kilitlenir. Yeni bir işlem bu sırayı bozarsa
  iki istek birbirini kilitler.
- Bir işlem birden çok kez hareket yazacaksa bütün ürünlerini baştan kilitler.
  400 fişten büyük satış aktarımı parça parça işlenir; o işletmelerin bütün
  kartları baştan kilitlenir.
- Kısmi teslim ve kısmi sevk belgeyi açık bırakır; yinelenen istek durumdan
  anlaşılmaz. Beklerken miktar değiştiyse 409 "Belge bu arada değişti; sayfayı
  yenileyip yeniden deneyin." döner. Sonradan yinelenen istek için ekran
  gördüğü miktarı gönderir: teslimde `lines[].receivedBefore`, talep sevkinde
  `lines[].shippedBefore` (isteğe bağlı; güncel miktardan farklıysa aynı 409).
- Yeni belge açan istek (giriş, zayi, transfer) iki kez gelirse iki belge
  açılır; bunu ayırt edecek bir istek anahtarı yoktur.

Testler: `test/stok-cift-istek.e2e-spec.ts`, `test/satinalma-cift-istek.e2e-spec.ts`.

## Ekranlar

Stok menüsüne eklendi: Envanter sayımı (`/panel/stok/sayim`, kart
`/panel/stok/sayim/:id`, kontrol `/panel/stok/sayim/kontrol`), Depo transferi
(`/panel/stok/transfer`), Reçeteler (`/panel/stok/receteler`), Birim
maliyetler (`/panel/stok/maliyet`), Satıştan düşüm
(`/panel/stok/satis-dusumu`), Tüketim (`/panel/stok/tuketim`). Ürün kartına
"Maliyet" sekmesi, alış faturası formuna stok bağlantısı eklendi. Bütün
süzgeçler adreste tutulur.

## Uçlar

Hepsi `/stock` altındadır.

- Reçete: `GET recipes`, `GET recipes/export`, `GET recipes/sale-products`,
  `POST recipes/ignore`, `GET recipes/:id`, `POST recipes`, `PUT
  recipes/:id`, `POST recipes/:id/archive`, `POST recipes/:id/restore`
- Maliyet: `GET costs`, `GET costs/export`, `POST costs/recalculate`, `GET
  costs/:id`, `GET products/:id/costs`, `POST products/:id/costs`, `GET
  products/:id/insights`
- Satıştan düşüm: `GET sale-deduction/settings`, `PUT
  sale-deduction/settings`, `GET sale-deduction`, `POST
  sale-deduction/backfill`
- Sayım: `GET counts`, `GET counts/export`, `GET counts/check`, `GET
  counts/check/export`, `POST counts`, `GET counts/:id`, `GET
  counts/:id/export`, `GET counts/:id/scan`, `POST counts/:id/entries`, `POST
  counts/:id/submit`, `POST counts/:id/lines/approve`, `POST
  counts/:id/approve`, `POST counts/:id/reopen`, `POST counts/:id/archive`,
  `POST counts/:id/restore`
- Transfer: `GET transfers`, `GET transfers/export`, `GET transfers/targets`,
  `POST transfers`, `GET transfers/:id`, `PUT transfers/:id`, `POST
  transfers/:id/receive`, `POST transfers/:id/cancel`, `POST
  transfers/:id/invoice`
- Rapor: `GET consumption`, `GET consumption/export`, `GET usage`
- Finans: `POST /finance/invoices` ve `PATCH /finance/invoices/:id` gövdesine
  `stockWarehouseId`, kalemlere `stockProductId` ve `stockUnitId` eklendi.

Yeni denetim kayıtları: `stock.recipe_saved`, `stock.recipe_archived`,
`stock.recipe_ignored`, `stock.cost_recorded`, `stock.costs_recalculated`,
`stock.sale_settings_saved`, `stock.sale_backfill`, `stock.count_opened`,
`stock.count_submitted`, `stock.count_approved`, `stock.count_reopened`,
`stock.count_archived`, `stock.transfer_sent`, `stock.transfer_updated`,
`stock.transfer_received`, `stock.transfer_cancelled`,
`stock.transfer_invoiced`.

## Veri

Göç: `20270126000000_stock_recipes`. On iki tablo: `stock_settings`,
`stock_recipes`, `stock_recipe_groups`, `stock_recipe_options`,
`stock_recipe_lines`, `stock_recipe_costs`, `stock_cost_records`,
`stock_sale_syncs`, `stock_counts`, `stock_count_lines`, `stock_transfers`,
`stock_transfer_lines`. Hepsi hesap yalıtımındadır (RLS ENABLE + FORCE,
`tenant_isolation`), kişisel veri dışa aktarımında yer alır (reçeteler,
maliyet geçmişi, satış düşümleri, sayımlar, transferler) ve hesap silinince
silinir. Hareket türlerine `TRANSFER_REVERSAL` eklendi; stok girişine fatura
ve tedarikçi kartı bağı, faturaya depo ve transfer bağı, fatura kalemine stok
kartı ve birim bağı eklendi.

## Kararlar ve varsayımlar

- **Yetki dağılımı:** sayım ve transfer ayrı yetkidir (sayan kişi stok
  değerini görmeden sayabilsin, transfer giriş yetkisinden ayrılsın). Onay,
  onay kaldırma ve geriye dönük düşüm `STOCK_ADJUST` ister (stoğu toplu
  değiştirdikleri için); reçete, ayar, elle maliyet ve yeniden hesaplama
  `STOCK_MANAGE` ister.
- **Maliyet esası son alış fiyatıdır** (49. aşamanın değerlemesiyle aynı).
  Ağırlıklı ortalama yalnızca bilgi olarak (90 gün) gösterilir.
- **Ürün maliyeti = ana reçete + zorunlu grubun varsayılan seçeneği;**
  isteğe bağlı ekler maliyete katılmaz, aralık olarak gösterilir.
- **Satıştan düşüm varsayılanları:** düşüm kapalı başlar; açılınca başlangıç
  bugündür (geçmiş fişler kendiliğinden düşülmez); "stok yetmese de düş"
  açıktır (kasadaki satış durmaz, fark sayımla düzelir); iade fişi stoğa geri
  yazılmaz (iade edilen ürün çoğunlukla tekrar satılamaz). Yok sayılan
  ürünler düşülmez.
- **Uzlaştırma fiş başınadır**, satır başına değil: fiş içeriğinin özeti
  tutulur ve fark yazılır. Böylece yeniden içe aktarma, kasanın tekrar
  göndermesi ve iptal aynı kuralla çözülür.
- **Sayım:** beklenen miktar ve birim maliyet onaya gönderirken dondurulur.
  Sayım satırı eksik bırakılabilir; sayılmayan ürün düzeltilmez. Stok görme
  yetkisi olmayan kişi her zaman kör sayar. Bir depoda bir günde tek kart.
  Onaylı sayım arşivlenemez (önce onay kaldırılır).
- **Transfer:** aynı şubede hemen teslim alınır, başka şubeye yolda başlar.
  Başka işletmede eşleşen kart yoksa kart kendiliğinden açılmaz (yanlış kart
  çoğalmasın diye); kullanıcıdan önce kartı açması istenir.
  Faturalar iki şube arasında şube cari tipiyle açılır, onaylı gelir ve
  stoğu oynatmaz (stok transferle oynar). KDV oranı varsayılan yüzde 10'dur
  ve transfer başına tektir.
- **Fatura stok etkisi** yalnızca tedarikçiden alış faturasında ve bağlı
  kalemlerde vardır. Stok modülü sonradan açılırsa eski onaylı faturalar
  geriye dönük stoğa yazılmaz. İrsaliye stoğu oynatmaz.
- **Rakipte doğrulanan davranışlar** (`site-semasi-eslesme.md` bölüm
  "Aynen uyacağımız"): taslak fatura stoğa dokunmaz; elle düzeltme ayrı
  hareket; sayım onaylanana kadar stoğu değiştirmez; transfer iki bacaklı;
  ürün maliyeti ana reçete ve zorunlu opsiyon. Hepsi uygulandı.
- **Kardo'da görülemedi:** opsiyon slotları ve set menü bileşenlerinin
  maliyete etkisi (bizde opsiyon grubu olarak çözüldü), sayım kontrolündeki
  "izin verilen pay" eşiğinin nasıl hesaplandığı (bizde hata oranı hesaplanır,
  eşik yok), transfer faturasında karşı tarafın nasıl seçildiği.
- **Yapılmayanlar:** set menü (menü slotu ve alternatif grup) POS aşamasına
  bırakıldı; hızlı sayımda bağlantı kopunca taslak saklama yok (her okutma
  anında sunucuya yazılır); faturadan gelen yeni kart açma yok (kalem mevcut
  karta bağlanır). Mobil (Expo) uygulamasına ekran eklenmedi; ekranlar dar
  ekranda web üzerinden çalışır.
- **Demo verisi:** `apps/api/src/demo/` tasarım ekibinindir; dokunulmadı.
  Öneri: demo kafe için 6 menü ürününe reçete (latte, americano, çay,
  limonata, tost, kurabiye; latte'de süt seçeneği grubu), 1 yarı mamul
  (şeker şurubu), satıştan düşümün açılması ve son 7 günün geriye dönük
  düşümü, bir onaylı ve bir bekleyen envanter sayımı, ana depodan bar
  deposuna bir transfer.

## Rakip şemasında stok satırları

`site-semasi-eslesme.md` bölüm 2.9 ve ilgili rapor ve muhasebe satırları,
bu aşamadan sonra:

| Kardo sayfası | Bizde | Durum |
| --- | --- | --- |
| Depolar | `/panel/stok/tanimlar` | var |
| Depo Transferleri | `/panel/stok/transfer` | var |
| · Yeni Depo Transferi | `/panel/stok/transfer` "Transfer yap" | var |
| · Depo Transferini Düzenle | `/panel/stok/transfer` ayrıntı, "Düzenle" | var |
| Stok Birimleri | `/panel/stok/tanimlar` | var |
| Stoklu Ürün Kategorileri | `/panel/stok/tanimlar` | var |
| Stoklu Ürünler | `/panel/stok/urunler` | var |
| ↳ Stoklu Ürünler: açık grup | `/panel/stok/urunler?kategori=…` | var |
| · Stoklu ürün detayı | `/panel/stok/urunler/:id` (Maliyet sekmesi dahil) | var |
| · Stok Hareketleri | `/panel/stok/urunler/:id?sekme=hareketler` | var |
| · Tüm Hareketler | `/panel/stok/hareketler` | var |
| · Stok Tüketimi (ürün bazlı) | `/panel/stok/tuketim?ara=…`, ürün Maliyet sekmesi | var |
| Stok Girişi | `/panel/stok/giris` | var |
| · Stok girişi detayı | `/panel/stok/giris` ayrıntı | var |
| Stok Kartları (sayım) | `/panel/stok/sayim` | var |
| · Sayım kartı detayı | `/panel/stok/sayim/:id` | var |
| ↳ Sayım kartı: tüm depolar | `/panel/stok/sayim/kontrol` (depolar yan yana) | var |
| · Hızlı Sayım | `/panel/stok/sayim/:id` barkod ve kamera | var |
| · Kontrol Et | `/panel/stok/sayim/kontrol`, kartta "Stokları eşitle" | var |
| Stok Durumu | `/panel/stok/durum` | var |
| ↳ Stok Durumu: depo seçili | `/panel/stok/durum?depo=…` | var |
| ↳ Stok Durumu: düzenleme modu | `/panel/stok/durum` düzeltme | var |
| Atık Ürünler | `/panel/stok/zayi` | var |
| · Toplu Atık Ekle | `/panel/stok/zayi` çok satırlı kayıt | var |
| Stok Tüketimi (rapor) | `/panel/stok/tuketim?gorunum=kullanim` | var |
| Stok Tüketim Raporu | `/panel/stok/tuketim` | var |
| ↳ Stok Tüketim Raporu: tarih ön ayarı | `/panel/stok/tuketim` tarih ön ayarları | var |
| Birim Maliyetler | `/panel/stok/maliyet` | var |
| · Ürün Maliyet Detayı | `/panel/stok/maliyet` ayrıntı (geçmişle) | var |

Menü ürünü detayı, ürün opsiyonları ve set menü satırları POS aşamalarına
aittir (K1, K7); reçete tarafı (T10) bu aşamada bitti.

## Testler

- API birim: `src/stock/stock-calc.spec.ts` (reçete açma, yarı mamul,
  döngü, maliyet ve aralık, marj, uzlaştırma farkı, transfer tutarı, sayım
  farkı), `src/stock/stock.spec.ts`, `src/modules/modules.spec.ts`.
- API uçtan uca: `test/stock-recipes.e2e-spec.ts` (34 test: modül kapalı,
  yetkiler, reçete ve yarı mamul maliyeti, döngü ve çift reçete, yok say,
  elle maliyet ve yeniden hesaplama, satıştan düşümde tekrar gönderimde tek
  düşüm, değişiklik farkı, iptal, opsiyon satırı, geriye dönük düşüm, eksi
  stok kapalıyken yetersiz satır, dosya içe aktarma ve geri alma, taslak ve
  onaylı alış faturasının stok etkisi, kör sayım, satır onayı, düzeltme
  hareketi, yeniden açma, transfer aynı şube, başka şube, teslim, iptal,
  faturalı transfer ve kilitli belgeler, başka işletmeye kodla eşleşme,
  ikinci hesabın göremediği ve değiştiremediği kayıtlar, tüketim raporu,
  kişisel veri dışa aktarımı). `test/stock.e2e-spec.ts`,
  `test/rls-coverage`, `test/privacy` yeni tablolarla geçer.
- Web: `src/pages/panel/stock/stock2.test.tsx` (hesaplar, personel kartı,
  reçete yazma ve yok sayma, yeniden hesaplama onayı, geriye dönük düşüm
  önizleme ve işleme, kör sayım, stokları eşitleme, sayım açma, transfer ve
  "yine de gönder", tüketim), `stock.test.tsx` (menü),
  `finance/ledger.test.tsx` (alış faturasında stok bağlantısı).
