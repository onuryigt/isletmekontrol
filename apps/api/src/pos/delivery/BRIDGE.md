# Pazaryeri köprüsü v1

İşletmeKontrol burada ortak bir HTTPS istemcisi sağlar. Bu sözleşme Yemeksepeti, Getir Yemek, Migros Yemek veya Trendyol Yemek'in kendi API sözleşmesi değildir. Servis tarafında yetkili bir iş ortağının platforma özgü dönüştürücüleri gerekir. Önce ayrı test ortamı ve örnek veriler kullanın. Canlı şubeyi yönlendirmeyin.

## Kurulum

1. API sunucusunda `DELIVERY_PLATFORM_DRIVER=bridge` ve `DELIVERY_BRIDGE_ORIGIN=https://partner.example` tanımlayın. Örnek adresi kendi güvenilir servisinizle değiştirin. Adres yol, sorgu, kimlik veya son eğik çizgi içermez. Geçerli bir TLS sertifikası gerekir. Çıkış bağlantılarını sunucu tarafında bu servise sınırlayın.
2. Panelden her kanal için benzersiz, yalnız o mağazaya yetkili köprü anahtarı, mağaza kodu ve ürün kodu eşlemeleri girin. Kodu 1–80 karakterlik ASCII harf, rakam, alt çizgi ve tire ile sınırlandırın. Doğrudan platform parolası kullanmayın. Deneme anahtarları bu sürücüde çalışmaz. Anahtarları sohbete, kaynak koduna veya günlük dosyasına eklemeyin.
3. Kanal fiyatlarını doğrulayın. İlk kontrolde otomatik kabulü kapalı tutun. Etkinleştirme sırasında sağlık yanıtı doğrulanır. Terminalde oturum açan satış personeli `POST /pos/terminal/delivery/sync/:platform` çağrısıyla siparişleri alır. Sonuç `{imported,duplicates}` ve yeni iptal bildirimi varsa `cancellations` sayısını içerir. Sunucu arka planda bağımsız dinleme yapmaz.

## HTTPS sözleşmesi

Her istekte `Authorization: Bearer <köprü anahtarı>` kullanılır. Ana yol `/v1/{platform}/{remoteBranch}`. Platform değerleri GETIR, YEMEKSEPETI, TRENDYOL, MIGROS. Servis her anahtarın yalnız kendi platformu ve mağazasına eriştiğini doğrulamalıdır. Yanıt HTTP 200, application/json ve en fazla 512 KiB olmalı. Zaman aşımı 4 saniye. Yönlendirmeler ve belirsiz sonuçlar başarısız sayılır.

**GET /health** yalnız durumu okur.

```json
{"ok":true,"platform":"GETIR","remoteBranch":"A1"}
```

**GET /orders** teslim alındı işareti koymadan açık, henüz kabul edilmeyen siparişleri döndürür. Tek çağrıda en fazla 20 sipariş. Otomatik kabul açıksa sunucu bir çağrıda bir yeni sipariş işler. Servis onaylanmamış siparişleri tekrar sunmalı, yoğunlukta bekleyenleri sırayla döndürmelidir. Şube, platform ve dış kimlik birlikte tekilleştirilir. Dış kimlikleri yeniden kullanmayın. Bir siparişte eşlenmemiş ürün veya farklı toplam varsa işlem geri alınır. Hatalı kayıtları sağlayıcıda doğrulayın.

```json
{"ok":true,"platform":"GETIR","remoteBranch":"A1","orders":[{"externalId":"S1","total":12000,"orderType":"DELIVERY","courier":"PLATFORM","paymentChannel":"ONLINE","items":[{"code":"pide","quantity":1,"note":"Az pişmiş"}]}]}
```

Köprüden gelen her yeni siparişin içeriğini karşılaştırmak için ham sepet yerine SHA-256 özeti tutulur. Alanların yazılış sırası değişse bile aynı sipariş bir kez kaydedilir. Aynı kimlik farklı mağaza kodu, tutar veya içerikle gelirse sistem `409 BRIDGE_ORDER_CONFLICT` döndürür. Eski kayıtlarda özet yoksa sadece kaynak, mağaza ve tutar karşılaştırılabilir. Dizilerde kalemlerin sırası korunmalıdır.

Otomatik kabul açıksa önce sipariş `PENDING` olarak kaydedilir. Yalnızca yeni kayıt açan istek kabulü dener. Kabul yanıtı kaybolursa `502 BRIDGE_APPROVAL_UNCERTAIN` döner. Panodaki bekleyen siparişi sağlayıcıyla karşılaştırın. Platforma yeni bir sipariş göndermeyin. Tekrarlanan sorgular kabulü yeniden denemez. Durum doğrulandıktan sonra gerektiğinde aynı süreyle elle onay verin. Yanıt kaybında otomatik mutabakat henüz yoktur.

Toplam kuruştur. Ödeme ONLINE, CASH veya CARD. Tip DELIVERY veya TAKEAWAY. PLATFORM kuryesi ve gel-al için müşteri zorunlu değildir. OWN ile teslimat için şubede kayıtlı müşteri ve geçerli adresin yerel UUID değerleri customerId ve addressId olarak gerekir. İsteğe bağlı note, promisedLocal (şubenin yerel saatinde YYYY-MM-DDTHH:mm), kalemlerde options ve components yerel seçim şemasını izler. Dış seçenek ve kampanya dönüştürmeleri iş ortağı tarafından doğrulanmalıdır.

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
- Bağlantı geri geldiğinde ve paket ekranı görünür olduğunda yeniden sorgu yapılır. Yeni iptal alındıktan ve pano yenilendikten sonra diğer siparişler için iki saniye içinde bir erken sorgu yapılır. Ardından olağan 30 saniyelik aralığa dönülür. Bu sürüm ekran kapalıyken arka planda dinleme yapmaz.

## Kasada ve mutfakta

1. **Platform iptali bekliyor** filtresiyle açık kayıtları bulun. Hazırlığı durdurun. Çıktı alınmışsa mutfağa ayrıca haber verin. Zamanlı gönderim durur. İptal alan mutfak kartını ilerletmek veya toplu hazır yapmak engellenir.
2. Siparişin gerçekten iptal edildiğini, kuryenin ve ödemenin durumunu platformla karşılaştırın. Bekleyen kaydı reddedin. Kabul edilen kaydı iptal edin. Yola çıkmış siparişi yetkili yönetici gerekçeyle teslim edilemedi olarak kapatabilir. Mevcut PIN ve mali cihaz kuralları geçerlidir.
3. Kasadaki kapatma platforma ikinci bir ret veya iptal göndermez. Banka iadesi ve kurye geri çağırma sonucunu ayrıca kontrol edin. Tamamlanmış satışlar geri alınmaz. Sonradan gelen iptallerde kurumun iade ve mutabakat sürecini izleyin.

Köprüde `cancellations` desteği sağlayıcı başına doğrulanmalıdır. Bu sözleşme tek başına bir sağlayıcının iptallerini aktardığını kanıtlamaz.
