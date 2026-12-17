# Pazaryeri köprüsü v1

İşletmeKontrol burada ortak bir HTTPS istemcisi sağlar. Bu sözleşme Yemeksepeti, Getir Yemek, Migros Yemek veya Trendyol Yemek'in kendi API sözleşmesi değildir. Servis tarafında yetkili bir iş ortağının platforma özgü dönüştürücüleri gerekir. Önce ayrı test ortamı ve örnek veriler kullanın. Canlı şubeyi yönlendirmeyin.

## Kurulum

1. API sunucusunda `DELIVERY_PLATFORM_DRIVER=bridge` ve `DELIVERY_BRIDGE_ORIGIN=https://partner.example` tanımlayın. Örnek adresi kendi güvenilir servisinizle değiştirin. Adres yol, sorgu, kimlik veya son eğik çizgi içermez. Geçerli bir TLS sertifikası gerekir. Çıkış bağlantılarını sunucu tarafında bu servise sınırlayın.
2. Panelden her kanal için benzersiz, yalnız o mağazaya yetkili köprü anahtarı, mağaza kodu ve ürün kodu eşlemeleri girin. Kodu 1–80 karakterlik ASCII harf, rakam, alt çizgi ve tire ile sınırlandırın. Doğrudan platform parolası kullanmayın. Deneme anahtarları bu sürücüde çalışmaz. Anahtarları sohbete, kaynak koduna veya günlük dosyasına eklemeyin.
3. Kanal fiyatlarını doğrulayın. İlk kontrolde otomatik kabulü kapalı tutun. Etkinleştirme sırasında sağlık yanıtı doğrulanır. Terminalde oturum açan satış personeli `POST /pos/terminal/delivery/sync/:platform` çağrısıyla siparişleri alır. Sonuç `{imported,duplicates}` içerir. Sunucu arka planda bağımsız dinleme yapmaz.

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

Toplam kuruştur. Ödeme ONLINE, CASH veya CARD. Tip DELIVERY veya TAKEAWAY. PLATFORM kuryesi ve gel-al için müşteri zorunlu değildir. OWN ile teslimat için şubede kayıtlı müşteri ve geçerli adresin yerel UUID değerleri customerId ve addressId olarak gerekir. İsteğe bağlı note, promisedLocal (şubenin yerel saatinde YYYY-MM-DDTHH:mm), kalemlerde options ve components yerel seçim şemasını izler. Dış seçenek ve kampanya dönüştürmeleri iş ortağı tarafından doğrulanmalıdır.

**POST /actions** JSON gövdesi externalId, action ve gerektiğinde minutes veya reason içerir. Eylemler approve, reject, prepared, call, handover, arrive, deliver, fail, cancel. Kabulde minutes zorunlu, ret, iptal ve başarısızlık için reason zorunludur. Sağlayıcı desteklemediği duruma sahte onay dönmemelidir.

```json
{"externalId":"S1","action":"approve","minutes":15}
```

```json
{"ok":true,"platform":"GETIR","remoteBranch":"A1","externalId":"S1","action":"approve"}
```

Servis Idempotency-Key başlığını kalıcı saklamalı, aynı eylemi iki kez uygulamamalı, aynı anahtarla değişik içerik gelirse çakışma döndürmelidir. Ağ kesintisi veya yerel kayıt hatası sonrasında karşı tarafı kontrol edin. İki sistem arasında atomik işlem garantisi yoktur. Dışarıdan başlatılan iptal/değişiklikler henüz otomatik alınmaz. Mevcut mali fiş sürücüsü deneme moduyla sınırlı olduğundan gerçek ÖKC doğrulaması olmadan köprü üzerinden teslimat kapanmaz. Bu aşamada siparişler üzerinde saha operasyonu yapmayın.
