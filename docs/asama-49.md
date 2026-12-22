# 49. aşama: stok (depo, ürün kartı, giriş, hareket, zayi)

İşletme artık elindeki malı da buradan izler: hangi depoda neyden ne kadar
var, ne zaman ve kaça alındı, ne kadarı zayi oldu, hangi ürün kritik
seviyenin altına düştü. Bu aşama stokun temelini kurar; reçete, satıştan
otomatik düşüm, tüketim raporu, onaylı sayım ve depolar arası transfer 50.
aşamadadır ve bu aşamanın hareket defterine takılacak şekilde tasarlanmıştır.

Özellik, 27. aşamanın modül sisteminde **Stok** (`STOCK`) modülüdür ve
varsayılan olarak **kapalıdır**. Diğer ücretli modüller gibi satın alınır ve
kilitlenir (`docs/ucretli-moduller.md`). Kapalıyken uçlar `403
MODULE_DISABLED`, satın alınmamışken açma isteği `402 MODULE_NOT_PURCHASED`
döner; menüde Stok grubu görünmez, modüller sayfasında kilitli görünür. Başka
bir modüle bağlı değildir.

## Yetkiler

| Yetki | Ne yapar |
| --- | --- |
| `STOCK_VIEW` | Ürün kartlarını, depo bakiyelerini, hareketleri, stok değerini ve genel bakışı görür. Kritik stok bildirimini alır. |
| `STOCK_MANAGE` | Depo, birim, kategori, ürün kartı ve zayi nedenlerini yönetir; ürün kartı içe aktarır. Birim, kategori, ürün ve neden için işletmenin tamamını kapsaması gerekir. |
| `STOCK_ENTRY` | Stok girişi yapar ve girişi iptal eder; giriş listesini görür. |
| `STOCK_WASTE` | Zayi kaydı girer, kendi şubelerinin zayi listesini **maliyetsiz** görür. Zayi tutarını `STOCK_VIEW` ya da `STOCK_MANAGE` sahibi görür. |
| `STOCK_ADJUST` | Miktarı elle düzeltir, depo stoğunu sıfırlar, açılış miktarı yükler. |

Hazır rollerde: hesap sahibi ve işletme müdürü hepsi; şube müdürü görme,
giriş ve zayi; vardiya sorumlusu yalnızca zayi. Kapsam her zamanki gibidir:
şube müdürü yalnızca kendi şubelerinin depolarını görür ve yalnızca onlara
yazar.

## Depolar, birimler, kategoriler (T1, T2, T3)

- **Depo** şubeye bağlıdır; bir şubenin bir ya da birden çok deposu olur.
  Her şubede **tam olarak bir satış deposu** vardır: modül açılınca her şubeye
  "Ana Depo" satış deposu olarak gelir, satış deposu başka bir depoya
  taşınabilir ama kaldırılamaz, satış deposu arşivlenemez. Kural veritabanında
  da (kısmi tekil dizin) korunur. İçinde stok olan depo arşivlenemez.
- **Stok birimi** hesap başınadır: ad, kısaltma, birim ailesi (ağırlık,
  hacim, adet, uzunluk) ve aile temel birimine çevirim oranı. On hazır birim
  gelir (g, kg, ml, cl, lt, adet, deste, düzine, cm, m); "koli = 24 adet" gibi
  özel birimler eklenir. Hazır birimler değiştirilemez; kullanılan birimin
  oranı ve ailesi değişmez. Birimler silinmez, arşivlenir.
- **Kategori** işletme başınadır; sıralanır, arşivlenir ve geri alınır.

## Ürün kartı (T3)

- Alanlar: ad, stok kodu (boşsa otomatik), kategori, tip (hammadde, yarı
  mamul, mamul), stok birimi, gösterim birimi (aynı aileden), kritik seviye,
  azami seviye, liste fiyatı, en çok 10 barkod, marka, not.
- Miktarlar her zaman **stok birimiyle** saklanır; ekranda gösterim birimine
  çevrilir. İlk hareketten ya da ilk fiyat kaydından sonra stok birimi
  kilitlenir.
- Barkod ve stok kodu işletme içinde tekildir.
- Silme yoktur: kart **arşivlenir** ve geri alınır. Bakiyesi sıfır olmayan
  kart arşivlenemez.
- **Liste:** arama (ad, kod, barkod, marka), kategori, tip, yalnızca kritik,
  arşiv sekmesi; sıralanabilir sütunlar, toplam satırı, CSV ve Excel.
- **Detay sayfası** dört sekmelidir: özet (toplam miktar, değer, son alış
  fiyatı ve değişimi, kritik göstergesi), hareketler, girişler, depo bazında
  miktarlar.

## Hareket defteri (T6)

Stok miktarını değiştiren **tek yazma noktası** `StockLedger.post`
yöntemidir. Giriş, zayi, düzeltme, sıfırlama ve açılış bu yöntemi çağırır;
başka hiçbir kod `stock_levels` tablosuna yazmaz.

- Her hareket ürün, depo, tür, stok birimiyle imzalı miktar, girilen birim
  ve miktar, birim maliyet, **hareket sonrası bakiye**, iş günü, yapan kişi
  ve kaynağını (giriş satırı, zayi kaydı) taşır. Hareketler **yalnızca
  eklenir**; iptal, ters yönde yeni bir hareketle yapılır.
- Türler: `OPENING`, `PURCHASE`, `PURCHASE_REVERSAL`, `WASTE`,
  `WASTE_REVERSAL`, `ADJUSTMENT`, `RESET`. 50. aşama için ayrılanlar:
  `SALE`, `SALE_REVERSAL`, `COUNT_CORRECTION`, `TRANSFER_OUT`, `TRANSFER_IN`
  (şemada ve defterde tanımlı, bu aşamada üreten uç yok).
- **Eşzamanlılık:** defter önce ürün satırlarını sabit sırayla kilitler, sonra
  bakiye satırını kilitleyip günceller. Aynı ürüne aynı anda gelen yazmalar
  sıraya girer; bakiye her zaman hareketlerin toplamına eşittir (testte 22
  eşzamanlı yazma ile doğrulanır).
- **Birim çevirimi tek yerdedir** (`src/stock/stock.ts`): girilen miktar ve
  birim fiyat stok birimine burada çevrilir; aile uyuşmazsa reddedilir.
- **Elle düzeltme her zaman ayrı bir harekettir** ve gerekçesi zorunludur
  (sayım farkı, bozulma, kayıp, hatalı giriş, diğer; "diğer" için not şart).
- Yetersiz stokta çıkış `409 INSUFFICIENT_STOCK` döner; zayi, kullanıcı
  açıkça onaylarsa eksiye düşebilir.

## Stok girişi (T4)

- Çok satırlı form: depo, tarih, tedarikçi adı ve fatura numarası (ikisi de
  serbest metin), not; her satırda ürün, marka, miktar, birim, birim fiyat.
  Satır tutarı ve belge toplamı anında hesaplanır. Ürün barkodla seçilince
  yeni satır kendiliğinden açılır.
- Giriş, ürünün **son alış fiyatını** günceller (daha eski tarihli bir giriş
  yeni fiyatı ezmez).
- Giriş düzeltilmez; **gerekçeyle iptal edilir**, iptal ters hareket yazar.
- **Liste:** tarih aralığı ve hazır aralıklar, şube, depo, arama (ürün,
  tedarikçi, fatura no), iptal edilenler; toplam tutar; CSV ve Excel; satıra
  tıklayınca belge detayı.

## Stok durumu (T5)

- Ürün başına depo sütunları, toplam, kritik göstergesi ve **son alış
  fiyatıyla değer**. Süzgeçler: şube, depo, kategori, arama, yalnızca kritik,
  sıfırları gizle. CSV ve Excel.
- **Satırdan düzeltme:** yeni miktar ve gerekçe girilir; fark defterde ayrı
  hareket olur.
- **Depoyu sıfırlama** tehlikeli toplu işlemdir: `STOCK_ADJUST` yetkisi,
  onay sözcüğünün (`SIFIRLA`) yazılması ve en az 5 karakterlik gerekçe ister;
  her ürün için hareket yazılır ve işlem denetim kaydına geçer.
- **Açılış miktarı** Excel ya da CSV ile yüklenir (aşağıda).

## Zayi (T7)

- Çok satırlı form: depo, tarih; her satırda ürün, miktar, birim, neden, not
  ve isteğe bağlı **fotoğraf** (39. aşamanın yükleme düzeni; JPG, PNG, WEBP;
  kayıt başına bir fotoğraf).
- **Nedenler** işletme başına yönetilir; altı hazır neden gelir, yenisi
  eklenir, arşivlenir.
- Zayi, o anki son alış fiyatıyla maliyetlenir. Kayıt gerekçeyle iptal
  edilir.
- **Liste:** tarih aralığı, şube, depo, neden, arama; **nedene, ürüne ya da
  güne göre gruplama**; toplam adet ve toplam maliyet; CSV ve Excel. Yalnızca
  `STOCK_WASTE` yetkisi olan kişi listeyi maliyetsiz görür.
- Personel ana sayfasında `STOCK_WASTE` yetkisi olanlara "Zayi kaydı" kartı
  çıkar.

## Kritik stok bildirimi (T8)

- Ürünün şubedeki toplamı kritik seviyeye **inince ya da altına düşünce**
  bildirim gider; yalnızca **aşağı yönlü geçişte** bir kez. Zaten kritikteyken
  yapılan yeni çıkışlar tekrar bildirim üretmez; stok yeniden kritik üstüne
  çıkıp tekrar düşerse yeniden gider.
- Yeni bildirim kategorisi **Stok** (`STOCK`), `STOCK_VIEW` yetkisine
  bağlıdır: yetkisi olmayan kişi kategoriyi tercihlerinde görmez. Bildirim o
  şubeyi kapsayan `STOCK_VIEW` sahiplerine gider ve stok durumunu o şube ve
  kritik süzgeciyle açar.

## Barkod, Excel ve CSV (T9)

- **Barkod:** ürün seçilen her yerde (stok girişi, zayi, düzeltme, ürün
  listesi araması) seçim alanı klavye gibi yazan el terminalleriyle çalışır:
  okutulan kod Enter ile gelir, tam eşleşen barkod ya da stok kodu ürünü
  seçer; bulunamazsa uyarır. Ürün kartında her okutma bir barkod ekler.
- **Kamera:** tarayıcı `BarcodeDetector` destekliyorsa alanın yanında kamera
  düğmesi çıkar; desteklemiyorsa düğme görünmez. Yeni bağımlılık eklenmedi.
- **İçe aktarma:** ürün kartları ve açılış miktarları Excel ya da CSV ile
  yüklenir. Dosya önce **denenir** (hiçbir şey yazılmaz), satır satır "yeni",
  "güncellenecek", "hata" sonucu ve hata nedeni gösterilir; onaylanınca hatasız
  satırlar işlenir, hatalılar atlanır. Hata raporu CSV olarak indirilir. Boş
  şablon ve mevcut veriler aynı sütunlarla indirilir. En çok 2000 satır.
- **Dışa aktarma:** ürün kartları, stok durumu, hareketler, girişler ve zayi
  listeleri CSV ve Excel olarak iner (depodaki mevcut dışa aktarım kodu).

## Stok genel bakış

Stok menü grubunun ilk sayfası: stok değeri, kritik seviyedeki ürün sayısı,
bu haftanın zayi tutarı ve bu ayın giriş tutarı kutuları; kritik ürünler listesi; nedene
göre haftanın zayisi; son hareketler; şube bazında stok değeri.

Menü: Stok genel bakış, Stok durumu, Stok girişi, Zayi, Ürün kartları, Stok
hareketleri, Stok tanımları (depolar, birimler, kategoriler, zayi nedenleri).

## Uçlar

Hepsi `/stock` altındadır.

- `GET meta`, `GET overview`
- `units`, `warehouses`, `categories`, `waste-reasons`: `GET`, `POST`,
  `PATCH :id`, `POST :id/archive`, `POST :id/restore`; `POST
  categories/reorder`
- `GET products`, `GET products/export`, `GET products/lookup`, `POST
  products/import`, `GET products/:id`, `POST products`, `PATCH
  products/:id`, `POST products/:id/archive`, `POST products/:id/restore`
- `GET levels`, `GET levels/export`, `POST adjustments`, `POST reset`, `GET
  opening/template`, `POST opening/import`
- `GET movements`, `GET movements/export`
- `GET entries`, `GET entries/export`, `GET entries/:id`, `POST entries`,
  `POST entries/:id/cancel`
- `GET wastes`, `GET wastes/export`, `POST wastes`, `POST wastes/:id/cancel`,
  `POST | GET | DELETE wastes/:id/photo`

## Veri

Göç: `20270125000000_stock`. On bir tablo: `stock_units`,
`stock_warehouses`, `stock_categories`, `stock_products`,
`stock_product_barcodes`, `stock_levels`, `stock_movements`,
`stock_entries`, `stock_entry_lines`, `stock_waste_reasons`, `stock_wastes`.
Hepsi hesap yalıtımındadır (RLS), kişisel veri dışa aktarımında yer alır ve
hesap silinince silinir. Para kuruş tam sayıdır; miktar 4 ondalıklıdır.

## Kararlar ve varsayımlar

- **Modül ve fiyat:** anahtar `STOCK`, ad "Stok", başka modül gerektirmez.
  Fiyat **yer tutucudur**: şube başına aylık ₺360 (KDV hariç). Gerçek fiyatı
  hesap sahibi belirler ve `BILLING_PRICING_JSON` ile verir.
- **Veri kapsamı:** birimler hesap başına; depolar şube başına; kategori,
  ürün kartı, barkod ve zayi nedenleri işletme başına. Birim, kategori, ürün
  ve neden yönetimi işletmenin tamamını kapsayan yetki ister; şube müdürü
  bunları görür ama değiştirmez.
- **48. aşamayla sınır:** stok girişi tedarikçi ve fatura tablolarına
  bağlanmaz; tedarikçi adı ve fatura numarası serbest metindir. 50. aşama
  bunları tedarikçi kartına ve faturaya bağlar; metin alanları yedek kalır.
- **50. aşama için hazırlık:** satış, sayım düzeltmesi ve transfer hareket
  türleri şemada ayrılmıştır; defter bu türleri bugünden kabul eder. Reçete,
  satıştan düşüm, tüketim raporu, birim maliyet hesabı (ağırlıklı ortalama),
  onaylı sayım ve transfer bu aşamada **yapılmadı**.
- **Değerleme:** stok değeri ve zayi maliyeti **son alış fiyatıyla**
  hesaplanır. Son alış fiyatı en yeni tarihli girişten gelir; açılış
  yüklemesindeki fiyat yalnızca ürünün hiç fiyatı yoksa yazılır.
- **Eksi stok:** çıkışlar yetersiz stokta reddedilir. İki istisna: zayi
  kullanıcı onayıyla ("Yine de kaydet") eksiye düşebilir; giriş iptali, mal bu
  arada kullanıldıysa bakiyeyi eksiye düşürebilir (iptal engellenmez, eksi
  bakiye stok durumunda görünür).
- **Kritik kuralı:** ölçü, ürünün **şubedeki toplamıdır** (depo depo değil) ve
  "kritik seviyeye eşit ya da altında" demektir. Yalnızca o şubede taşınan
  (en az bir hareketi olan) ürünler kritik sayılır; hiç girilmemiş ürün için
  uyarı çıkmaz.
- **Açılış yüklemesi** yalnızca o depoda hiç hareketi olmayan ürünlere yazar;
  hareketi olan ürün için satır hata verir (düzeltme kullanılır).
- **Sayı okuma:** içe aktarmada "1.250,5" ve "1250.5" kabul edilir; birden
  çok nokta binlik ayırıcı sayılır.
- **Zayi fotoğrafı** kayıt başına birdir ve isteğe bağlıdır.
- **Panele giriş:** beş stok yetkisinden biri panele giriş sayılır (zayi formu
  panelde durduğu için); 47. aşamadaki kasa kapanışı yetkisiyle aynı karar.
- **Listeler süzgeç değişirken boşalmaz:** yeni sonuç gelene kadar önceki
  satırlar ekranda kalır.
- **Kamera ile okuma** yalnızca `BarcodeDetector` olan tarayıcılarda çıkar
  (bugün Chrome ve Edge, Android); diğerlerinde el terminali ya da elle yazma
  kullanılır.
- **Gider raporundaki fire sütunu** (47. aşamada bu aşamaya bırakılmıştı)
  eklenmedi: gider modülünün dosyaları aynı anda 48. aşamada değiştiği için
  dokunulmadı. Zayi toplamı Stok genel bakışta ve Zayi sayfasında görünür;
  günlük özete bağlamak 50. aşamaya uygun bir iştir.
- **Mobil:** Expo uygulamasına ekran eklenmedi; formlar dar ekranda web
  üzerinden çalışır.
- **Demo verisi:** `apps/api/src/demo/demo-stock.ts` eklendi ve ana kurulumun
  sonunda çağrılır (`demo-seed.ts` içinde bir içe aktarma ve bir çağrı
  satırı). Stok modülünü açar; depo, 41 ürün, girişler, zayi ve kritik ürünler
  ekler (`docs/demo-verisi.md`). Kurulum zaten "var mı" denetimiyle tekrar
  çalışmaya dayanıklıdır; sıfırlamada stok verisi hesapla birlikte silinir.

## Testler

- API birim: `src/stock/stock.spec.ts` (birim çevirimi, sayı okuma, kritik
  geçiş kuralı, barkod kuralı, içe aktarma satır çözümü).
- API uçtan uca: `test/stock.e2e-spec.ts` (modül kapalı / satın alınmamış,
  yetki ve şube kapsamı, hesaplar arası yalıtım, tek satış deposu kuralı,
  hazır birimler, ürün kartı ve arşiv, defter matematiği ve birim çevirimi,
  eşzamanlı yazmada bakiye tutarlılığı, giriş ve iptal, son alış fiyatı,
  düzeltme ve gerekçe, sıfırlama onayı ve denetim, zayi ve eksi stok onayı,
  fotoğraf, kritik bildirimin yalnızca bir kez gitmesi, içe aktarma denemesi
  ve satır hataları, dışa aktarım, kişisel veri dışa aktarımı).
  `test/demo-seed.e2e-spec.ts` stok verisini de doğrular.
- Web: `src/pages/panel/stock/stock.test.tsx`, `stock-entries.test.tsx`,
  `stock-levels.test.tsx` (yardımcılar, menü ve kilitli modül, genel bakış,
  ürün kartları ve içe aktarma ön izlemesi, barkod okuyucuyla ürün seçimi,
  çok satırlı giriş ve birim çevirimi, hareketler ve tanımlar, stok durumu,
  gerekçeli düzeltme, yazılı onaylı sıfırlama, zayi ve "yine de kaydet").
