# Pazaryeri köprüsü v1

İşletmeKontrol burada ortak bir HTTPS istemcisi sağlar. Bu sözleşme Yemeksepeti, Getir Yemek, Migros Yemek veya Trendyol Yemek'in kendi API sözleşmesi değildir. Servis tarafında yetkili bir iş ortağının platforma özgü dönüştürücüleri gerekir. Önce ayrı test ortamı ve örnek veriler kullanın. Canlı şubeyi yönlendirmeyin.

## Kurulum

1. API sunucusunda `DELIVERY_PLATFORM_DRIVER=bridge` ve `DELIVERY_BRIDGE_ORIGIN=https://partner.example` tanımlayın. Örnek adresi kendi güvenilir servisinizle değiştirin. Adres yol, sorgu, kimlik veya son eğik çizgi içermez. Geçerli bir TLS sertifikası gerekir. Çıkış bağlantılarını sunucu tarafında bu servise sınırlayın.
2. Panelden her kanal için benzersiz, yalnız o mağazaya yetkili köprü anahtarı, mağaza kodu ve ürün kodu eşlemeleri girin. Kodu 1–80 karakterlik ASCII harf, rakam, alt çizgi ve tire ile sınırlandırın. Doğrudan platform parolası kullanmayın. Deneme anahtarları bu sürücüde çalışmaz. Anahtarları sohbete, kaynak koduna veya günlük dosyasına eklemeyin.
3. Kanal fiyatlarını doğrulayın. İlk kontrolde otomatik kabulü kapalı tutun. Etkinleştirme sırasında sağlık yanıtı doğrulanır. Terminalde oturum açan satış personeli `POST /pos/terminal/delivery/sync/:platform` çağrısıyla siparişleri alır. Sonuç `{imported,duplicates}` ve yeni iptal bildirimi varsa `cancellations` sayısını içerir. Sunucuda ayrı takip için kanal ayarını açın.

## Satış sırasında takip

- Panelden **Terminaller → ilgili terminal → Cihaz → Yemek platformu siparişlerini otomatik eşitle** seçeneğini yalnız prova için belirlediğiniz kasa veya sipariş terminalinde açın. Ayar başlangıçta kapalıdır. İşletme ve profil ayarlarından diğer cihazlara yayılmaz. Paket ekranının kendi sorgusu bu ayardan bağımsızdır.
- Satış veya masa ekranı görünürken açık test kanalları 30 saniyede bir kontrol edilir. Üst şeritte bekleyen ve henüz yerelde kapatılmamış iptal sayıları görünür. Bildirim ödeme işlemini değiştirmez. İptalde hazırlığı durdurun ve paket ekranında kontrol edin. Zil ayrı ayardır. Kanalda otomatik kabul açıksa satış ekranından alınan sipariş de otomatik kabul sürecine girer.
- Oturum ve yazma yetkisi her istekte denetlenir. `POST /pos/terminal/delivery/watch/:platform` için aynı şube ve kanalda eşzamanlı bir izleme veya son 15 saniye içinde başlayan başarılı bir izleme varsa yanıt `skipped: true` içerir. Bu yanıt platforma ulaşıldığı anlamına gelmez. Başarısız okuma ve yeni iptalden sonra bir sonraki kontrol bekletilmez. Paket ekranındaki `/sync` ayrı sorgu yapabilir. Aynı sipariş anahtarıyla iki adisyon açılmaz.
- Masaüstü deneme paketlerinde yalnız örnek sipariş sürücüsü var. İzleme provası için ayrı test köprüsü gerekir. Bu terminal ayarı yalnızca görünür kasa oturumunu yönetir.

## Kasa kapalıyken sunucuda takip

1. Ayrı test sunucusunda `20270301005000_marketplace_server` göçünü ve uygulama rolü izinlerini uygulayın. API sürekli çalışmalı. Kasa uygulamasını kapatmak yerel sunucuyu da durduruyorsa arka plan takibi çalışmaz.
2. Paket ayarlarında ilgili test kanalını açıp **Kasa kapalıyken sunucuda takip et** seçeneğini kaydedin. Her kanal ayrı ve varsayılan kapalıdır. Kanalı kapatıp açmak takibi yeniden başlatmaz. Yönetici yetkisi gerekir.
3. Kasaları kapatın. Test köprüsünde bir örnek sipariş sunun. Paneli yenileyin. Son başarılı kontrol, bekleyen sayısı ve örnek numarayı karşılaştırın. İlk 10 kayıtta çakışmalar önce gösterilir. Ekranda iki dakikadan eski sonuç varsa yenileyin. Hata devam ediyorsa platforma bakın.
4. Sunucu yalnız sağlık ve sipariş okuması yapar. Takip sırasında şube, mağaza, kanal ve sipariş kimliğini, ilk gözlem zamanını, toplam kuruşu ve içerik özetini saklar. Kabul, kurye çağrısı, ödeme veya mali belge oluşturmaz. Geçerli tam iptal açık kayda yansır ve bekleyen eşleşmeyi kaldırır.
5. Kasa açıldığında aynı sipariş yeniden sunulmalıdır. İçerik ilk okumayla uyuşursa normal kasa akışı devreye girer. Kanalda otomatik kabul açıksa kasa bu noktada kabul gönderebilir. Farklı içerik 409 ile durur. Boş yanıtta kayıt bekler. Eksik siparişi kendiniz tekrar girmeden önce köprünün aynı siparişi veya iptalini yeniden sunmasını sağlayın. Açık kayıt varken mağaza değiştirilemez.
6. Sunucu beş saniyede bir sırası gelen en fazla 100 kanalı bulur. Bir süreç en fazla dört kanalı eşzamanlı okur. Normal aralık yaklaşık 30 saniye, yeni iptalden sonraki bekleme en az iki saniyedir. Aynı iş için geçici kilit 30 saniyede sona erer. Ağ isteği sırasında veritabanı bağlantısı tutulmaz. Başarısız sorgu son başarılı zamanı silmez.

**Sınırlar** · Bu prova ortak test köprüsünün tekrar sunma sözleşmesine dayanır. Köprüde hiç görünmeyen veya bir kez gösterilip kaldırılan siparişlerin tam geçmişini çıkaramaz. Sağlayıcı bazında kesinti sonrası geçmiş sorgusu ve performans testleri ayrıca gerekir.

## HTTPS sözleşmesi

Her istekte `Authorization: Bearer <köprü anahtarı>` kullanılır. Ana yol `/v1/{platform}/{remoteBranch}`. Platform değerleri GETIR, YEMEKSEPETI, TRENDYOL, MIGROS. Servis her anahtarın yalnız kendi platformu ve mağazasına eriştiğini doğrulamalıdır. Yanıt HTTP 200, application/json ve en fazla 512 KiB olmalı. Zaman aşımı 4 saniye. Yönlendirmeler ve belirsiz sonuçlar başarısız sayılır.

**GET /health** yalnız durumu okur.

```json
{"ok":true,"platform":"GETIR","remoteBranch":"A1"}
```

**GET /orders** teslim alındı işareti koymadan açık, henüz kabul edilmeyen siparişleri döndürür. Tek çağrıda en fazla 20 sipariş. Otomatik kabul açıksa sunucu bir çağrıda bir yeni sipariş işler. Servis onaylanmamış siparişleri tekrar sunmalı, yoğunlukta bekleyenleri sırayla döndürmelidir. Şube, platform ve dış kimlik birlikte tekilleştirilir. Dış kimlikleri yeniden kullanmayın. Yeni siparişlerde kimlik 1–100 karakter olmalı. Başta ve sonda boşluk, noktalı virgül, çift tırnak, denetim ve görünmez biçimlendirme karakterleri, satır ve paragraf ayırıcıları ile U+FFFD kabul edilmez. Toplam 0–2147483647 aralığında tam kuruş olmalı. Eski siparişler için iptal kodları aynen karşılaştırılır. Bir siparişte eşlenmemiş ürün veya farklı toplam varsa işlem geri alınır. Hatalı kayıtları sağlayıcıda doğrulayın.

```json
{"ok":true,"platform":"GETIR","remoteBranch":"A1","orders":[{"externalId":"S1","total":12000,"orderType":"DELIVERY","courier":"PLATFORM","paymentChannel":"ONLINE","items":[{"code":"pide","quantity":1,"note":"Az pişmiş"}]}]}
```

Köprüden gelen her yeni siparişin içeriğini karşılaştırmak için ham sepet yerine SHA-256 özeti tutulur. Alanların yazılış sırası değişse bile aynı sipariş bir kez kaydedilir. Aynı kimlik farklı mağaza kodu, tutar veya içerikle gelirse sistem `409 BRIDGE_ORDER_CONFLICT` döndürür. Eski kayıtlarda özet yoksa sadece kaynak, mağaza ve tutar karşılaştırılabilir. Dizilerde kalemlerin sırası korunmalıdır.

Otomatik kabul açıksa önce sipariş `PENDING` olarak kaydedilir. Yalnızca yeni kayıt açan istek kabulü dener. Kabul yanıtı kaybolursa `502 BRIDGE_APPROVAL_UNCERTAIN` döner. Panodaki bekleyen siparişi sağlayıcıyla karşılaştırın. Platforma yeni bir sipariş göndermeyin. Tekrarlanan sorgular kabulü yeniden denemez. Durum doğrulandıktan sonra gerektiğinde aynı süreyle elle onay verin. Yanıt kaybında otomatik mutabakat henüz yoktur.

Toplam kuruştur. Ödeme ONLINE, CASH veya CARD. Tip DELIVERY veya TAKEAWAY. PLATFORM kuryesi ve gel-al için müşteri zorunlu değildir. OWN ile teslimat için şubede kayıtlı müşteri ve geçerli adresin yerel UUID değerleri customerId ve addressId olarak gerekir. İsteğe bağlı note, promisedLocal (şubenin yerel saatinde YYYY-MM-DDTHH:mm), kalemlerde options ve components yerel seçim şemasını izler. Seçenek, yerel optionId yerine platformun kendi koduyla da gönderilebilir: {"code":"ACI","quantity":1}; kod şubenin platform eşlemesinde yoksa sipariş alınmaz (docs/sozlesme/platform-eslemesi.md). İkisi birlikte gönderilmez. Dış seçenek ve kampanya dönüştürmeleri iş ortağı tarafından doğrulanmalıdır.

**POST /actions** JSON gövdesi externalId, action ve gerektiğinde minutes veya reason içerir. Eylemler approve, reject, prepared, call, handover, arrive, deliver, fail, cancel. Kabulde minutes zorunlu, ret, iptal ve başarısızlık için reason zorunludur. Sağlayıcı desteklemediği duruma sahte onay dönmemelidir.

```json
{"externalId":"S1","action":"approve","minutes":15}
```

```json
{"ok":true,"platform":"GETIR","remoteBranch":"A1","externalId":"S1","action":"approve"}
```

Servis Idempotency-Key başlığını kalıcı saklamalı, aynı eylemi iki kez uygulamamalı, aynı anahtarla değişik içerik gelirse çakışma döndürmelidir. Ağ kesintisi veya yerel kayıt hatası sonrasında karşı tarafı kontrol edin. İki sistem arasında atomik işlem garantisi yoktur. İptal dışındaki değişiklikler otomatik işlenmez. Mevcut mali fiş sürücüsü deneme moduyla sınırlı olduğundan gerçek ÖKC doğrulaması olmadan köprü üzerinden teslimat kapanmaz. Bu aşamada siparişler üzerinde saha operasyonu yapmayın.


## Platformdan gelen tam iptal

Köprü bir siparişin tümüyle iptal edildiğini doğruladıysa `GET /orders` yanıtına isteğe bağlı `cancellations` dizisini ekler. Kısmi iptal, tutar düzeltmesi, iade veya henüz onaylanmamış iptal talebi bu diziye girmemelidir.

```json
{"ok":true,"platform":"GETIR","remoteBranch":"A1","orders":[],"cancellations":["S1"]}
```

- En çok 20 benzersiz sipariş kimliği gönderin. Uzunluk 1–100 karakter. Başta veya sonda boşluk ve kontrol karakteri kabul edilmez. Eksik dizi eski sürümle uyumludur.
- Yeni iptaller diğer siparişlerden önce ayrı olarak kaydedilir. Bozuk bir ürün eşlemesi doğrulanmış iptali engellemez. Geçersiz zarf veya bozuk iptal listesinde değişiklik yapılmaz. Köprü, okunmamış siparişleri ve iptalleri sonraki sorgularda yeniden sunmalıdır. GET isteğini teslim alındı saymayın.
- Aynı şube, mağaza, kanal ve sipariş kimliğine ait iptal tekrar işlenmez. Bildirim siparişten önce gelirse o siparişin aktarımı durur. Mağaza kodunu ve sipariş kimliğini başka siparişler için yeniden kullanmayın.
- Bağlantı geri geldiğinde ve paket ekranı veya takibi açık satış ekranı görünür olduğunda yeniden sorgu yapılır. Yeni iptal alındıktan ve pano yenilendikten sonra diğer siparişler için iki saniye içinde bir erken sorgu yapılır. Ardından olağan 30 saniyelik aralığa dönülür. Sunucunun ayrı takip döngüsü aşağıdaki kanal iznine bağlıdır.

## Kasada ve mutfakta

1. **Platform iptali bekliyor** filtresiyle açık kayıtları bulun. Hazırlığı durdurun. Çıktı alınmışsa mutfağa ayrıca haber verin. Zamanlı gönderim durur. İptal alan mutfak kartını ilerletmek veya toplu hazır yapmak engellenir.
2. Siparişin gerçekten iptal edildiğini, kuryenin ve ödemenin durumunu platformla karşılaştırın. Bekleyen kaydı reddedin. Kabul edilen kaydı iptal edin. Yola çıkmış siparişi yetkili yönetici gerekçeyle teslim edilemedi olarak kapatabilir. Mevcut PIN ve mali cihaz kuralları geçerlidir.
3. Kasadaki kapatma platforma ikinci bir ret veya iptal göndermez. Banka iadesi ve kurye geri çağırma sonucunu ayrıca kontrol edin. Tamamlanmış satışlar geri alınmaz. Sonradan gelen iptallerde kurumun iade ve mutabakat sürecini izleyin.

Köprüde `cancellations` desteği sağlayıcı başına doğrulanmalıdır. Bu sözleşme tek başına bir sağlayıcının iptallerini aktardığını kanıtlamaz.

## Şube günü için geçmiş sorgusu

Yetkili yönetici **Sipariş karşılaştırma → Günlük rapor** ekranında açık bir test kanalı ve tarih seçer. Sunucudaki `POST /pos/delivery/:branchId/history/:platform` çağrısı yalnız `day` (YYYY-MM-DD) ve `remoteBranch` alır. Zaman dilimi şube ayarından gelir. Takvim günü yerel gece yarısından sonraki gece yarısına kadardır. Başlangıç dahil, bitiş hariçtir. İşletmenin Z raporu saati bu aralığı değiştirmez.

Köprü bu işlevi destekliyorsa aşağıdaki gibi salt okunur istekleri yanıtlar. Örnek İstanbul'da 1 Şubat 2025 içindir.

```http
GET /v1/GETIR/A1/history?from=2025-01-31T21%3A00%3A00.000Z&until=2025-02-01T21%3A00%3A00.000Z&page=1
```

```json
{
  "ok": true,
  "platform": "GETIR",
  "remoteBranch": "A1",
  "from": "2025-01-31T21:00:00.000Z",
  "until": "2025-02-01T21:00:00.000Z",
  "page": 1,
  "pages": 1,
  "count": 1,
  "snapshot": "example-1",
  "rows": [
    {"externalId":"ABC-1","total":12050,"cancelled":false,"createdAt":"2025-02-01T12:10:00.000Z"}
  ]
}
```

- `createdAt` platformdaki ilk sipariş zamanı, `total` iptalden önceki brüt tutar (kuruş), `cancelled` tam iptal bilgisidir. Fazladan müşteri veya ödeme alanı göndermeyin.
- `count` günün tüm sipariş sayısıdır. Sayfa numarası 1'den başlar. Sayfa başına 100, gün başına 500 satır ve 5 sayfa sınırı vardır. Boş gün için tek sayfa, sıfır kayıt ve boş dizi gönderin. Daha büyük günleri kırparak göndermeyin.
- `snapshot` 1–128 karakterlik sürüm kimliğidir. Aynı raporun tüm sayfalarında aynı veri kümesini ve sırayı koruyun. Veri değişirse sürüm de değişmelidir. Eksik sayfa, mükerrer numara, değişen sürüm, farklı mağaza, tarih dışı satır veya hatalı sayım raporun tamamını geçersiz kılar. Servisin kendi eksik beyanı bağımsız doğrulanamaz.
- `localOnly` aynı mağaza ve kanalın o takvim gününde kasaya giren, platformun o günkü listesinde bulunmayan sipariş numaralarını içerir. Gecikmiş siparişleri komşu günlerde de araştırın. Platformdan gelen numaralar ise kasada tarihle kısıtlanmadan aranır. İki listenin zamanları farklı olabileceği için sayı farkını kayıp satış saymayın.
- Rapor sipariş açmaz, kabul veya iptal göndermez, iade ya da hakediş kanıtı oluşturmaz. Kısmi iptaller için ayrı sağlayıcı doğrulaması gerekir. Bağlantının değişmesi veya sayfa hatasında kullanıcı raporu yeniden başlatır.

## Tek sipariş için iade dökümü

İsteğe bağlı test sözleşmesi. Yalnız `POS_MANAGE` yetkili kullanıcı panelde aynı şubede, mağazada ve bağlantıda kasaya alınmış bir siparişi sorgulayabilir. Panel `POST /pos/delivery/:branchId/refunds/:platform` ile `remoteBranch` ve `externalId` gönderir. Sunucu veritabanı işlemi dışındayken köprüye yalnız `GET /v1/GETIR/A1/refunds?externalId=TEST-1` gibi bir okuma isteği yapar. Dönüşte yetki, bağlantı, sipariş ve tutarlar yeniden kontrol edilir.

```json
{
  "ok": true, "platform": "GETIR", "remoteBranch": "A1", "externalId": "TEST-1",
  "complete": true, "count": 3,
  "refunds": [
    { "reference": "R1", "amount": 3000, "state": "SUCCEEDED" },
    { "reference": "R2", "amount": 1000, "state": "PENDING" },
    { "reference": "R3", "amount": 500, "state": "FAILED" }
  ]
}
```

Her sorgu tek siparişin tam, güncel dökümünü döndürür. Her iade için bir satır ve benzersiz sabit referans gerekir. Durum geçmişi gönderilmez. Tutar pozitif tam kuruştur. En çok 100 satır kabul edilir. Eksik döküm, yinelenen referans, fazladan alan veya uyuşmayan kapsam raporu engeller. Başarılı ve bekleyen satırların toplamı kasa sipariş tutarını aşamaz. Boş liste yalnız tam dökümde anlamlıdır. Desteklenmeyen uç nokta için boş liste taklit edilmemelidir.

Bu sorgu ödeme, iade veya mali belge oluşturmaz. Banka ve mali cihaz hakkında kanıt içermez. Sağlayıcının iş ortağı ortamında ayrı doğrulama gerekir.

## Telefon ve gel-al siparişlerinde manuel ödeme

Kasa personeli yeni bir manuel siparişte **Çevrimiçi ödendi** seçtiğinde o sipariş için gerçekten tahsil edilen tutarı kontrol eder. Önceki siparişin ödeme onayı taşınmaz. Sepet, kanal veya müşteri değişirse yeniden onay gerekir. Bu adım bir banka sorgusu yapmaz.

`POST /pos/terminal/delivery/orders` isteğinde `paymentChannel` değeri `ONLINE` ise `confirmedOnlineKurus` alanına personelin kontrol ettiği tam kuruş tutarı gönderilir. Sunucuda hesaplanan toplam uyuşmuyorsa veya tutar eksikse yeni sipariş kaydedilmez ve `409 DELIVERY_ONLINE_CONFIRMATION` döner. Eski kasa sürümünde bu durumda önce uygulamayı güncelleyin. Nakit ve kart siparişleri ile köprüden alınan siparişlerde bu alan gerekmez.
