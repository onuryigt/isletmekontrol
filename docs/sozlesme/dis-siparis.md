# Dış programdan müşteri, paket siparişi ve adisyon: ekran ve entegrasyon sözleşmesi

Sunucu hazır, ekran yapılmadı. Bugünkü ekran ve bugünkü anahtarlar değişmeden çalışır.

## 1. Ekranda yapılacak

Ayarlar > Veri API'si, anahtar oluşturma. **Yetenek bayrağı:** `GET /api-access/keys` → `acceptsOrderGroups: true`. Yoksa bu seçenekleri göstermeyin.

`POST /api-access/keys` gövdesindeki `dataGroups` beş yeni değer alır:

| İzin | Ne açar | Ekranda |
|---|---|---|
| `CUSTOMERS_WRITE` | Müşteri açar, tam telefonla bulur | "Müşteri açar ve bulur" |
| `ORDERS_WRITE` | Paket ve gel-al siparişi açar | "Paket siparişi açar" |
| `TICKETS_WRITE` | Açık adisyonları görür, adisyon açar, ürün ve not ekler, adisyonu kısa süre tutar | "Adisyon açar, ürün ve not ekler" |
| `TICKETS_PAY` | Adisyonun ödemesini yazar ve kapatır | "Adisyonu öder ve kapatır"; tek başına yetmez, `TICKETS_WRITE` ile birlikte seçtirin (adisyonu ve ödeme yöntemlerini o izin okur); yanında "Dış programın bildirdiği nakit ve kart satışa ve gün sonuna yazılır" deyin |
| `TICKETS_CANCEL` | Ödemesi alınmamış adisyonu iptal eder | "Adisyonu iptal eder"; `TICKETS_WRITE` ile birlikte seçtirin. Yalnız `GET /api-access/keys` → `acceptsTicketCancel: true` ise gösterin |

- Beşi de yalnız `scope: "READ_WRITE"` ile verilir (yoksa `400`) ve kendiliğinden açılmaz: `dataGroups: null` olan ya da başka izin taşıyan eski anahtarda kapalıdır. İzin sonradan eklenmez, yeni anahtar açılır.
- Şube seçtirin. `branchIds` boşsa anahtar bütün şubelere yazar.
- Ürün kimliklerini okuyacak program için `CATALOG` da seçilmelidir.
- Satış ekranında, paket panosunda, adisyon geçmişinde ve ödemede işlem yapan `Dış program: <anahtarın adı>` görünür. İşlem kayıtlarına `api.order_written` düşer (`meta.route`, `meta.keyName`, `meta.keyPrefix`); kişi yoktur.

## 2. Ortak kurallar

`Authorization: Bearer <anahtar>`. `API_ACCESS`, `SALES` ve `POS` modülleri hesapta ve şubede açık olmalı. Tutarlar para birimi cinsindendir (`45.5`), kuruş değildir. `message` `Accept-Language` dilinde, varsayılan Türkçe; kararı `code` ile verin.

| Uç | İzin |
|---|---|
| `POST /v1/customers` | `CUSTOMERS_WRITE` |
| `POST /v1/customers/find` | `CUSTOMERS_WRITE` |
| `POST /v1/orders` | `ORDERS_WRITE` |
| `GET /v1/tickets/options?branchId=` | `TICKETS_WRITE` |
| `GET /v1/tickets?branchId=` | `TICKETS_WRITE` |
| `GET /v1/tickets/:id` | `TICKETS_WRITE` |
| `POST /v1/tickets` | `TICKETS_WRITE` |
| `POST /v1/tickets/:id/items` | `TICKETS_WRITE` |
| `POST /v1/tickets/:id/note` | `TICKETS_WRITE` |
| `POST /v1/tickets/:id/lock`, `POST /v1/tickets/:id/unlock` | `TICKETS_WRITE` |
| `POST /v1/tickets/:id/close` | `TICKETS_PAY` |
| `POST /v1/tickets/:id/cancel` | `TICKETS_CANCEL` |

**Tekrar kimliği zorunlu.** Her yazma `Idempotency-Key` başlığı ister (1-200 karakter, boşluksuz; `customers/find` hariç); yoksa `400 IDEMPOTENCY_REQUIRED`.

- Yanıt ulaşmadıysa aynı kimlik ve aynı gövdeyle yeniden gönderin. Gövdeyi yeniden üretmeyin, ilk gönderdiğinizi bayt bayt aynı yollayın: alan sırası ya da sayı yazımı değişirse başka gövde sayılabilir. İş ikinci kez yapılmaz, ilk yanıt `replayed: true` ile döner. Aynı anda gelen iki istek de tek kayıt açar.
- Aynı kimlik başka gövde ya da başka uçla gelirse `409 IDEMPOTENCY_CONFLICT`.
- Reddedilen istek hiçbir şey yazmaz ve kimliği harcamaz; nedeni giderip aynı kimlikle gönderebilirsiniz.
- Anahtar yenilenince kimlikler geçerli kalır: eski anahtarla gönderilen istek yeni anahtarla yinelenirse yine ilk yanıt döner. Yetki ve şube her zaman isteği getiren anahtarındır.
- Yanıt 30 gün saklanır. Daha eski sipariş ve adisyon kimliği `409 IDEMPOTENCY_EXPIRED` alır, yine ikinci kayıt açmaz.

**Fiyat sunucudadır.** Fiyat, KDV, indirim ve ücret şubenin bugünkü tanımından gelir. Gövdede `price`, `total`, `discount`, `tax` gibi bir alan varsa istek yok sayılmaz, `400 PRICE_NOT_ALLOWED` alır. `expectedTotal` ve `expectedRemaining` yalnız karşılaştırılır: tutmazsa `409 TOTAL_CHANGED` ve doğru tutar döner, hiçbir şey yazılmaz. Açık fiyatlı ürün dışarıdan eklenemez (`400 POS_PRICE_REQUIRED`).

**Kapsam.** Gövdedeki şube anahtarın dışındaysa `403 BRANCH_SCOPE`. Başka şubenin ya da başka hesabın adisyonu ve müşterisi yok sayılır (`404`).

**Metin alanları tek satırdır.** Ad, adres, mahalle, adres notu, sipariş, adisyon ve ürün notunda satır sonu, denetim karakteri ya da yazı yönünü çeviren karakter varsa `400 VALIDATION`.

**Ürün satırı** (`items`, 1-40 satır; bir satır geçersizse hiçbiri yazılmaz):

```json
{ "menuItemId": "…", "quantity": 2, "options": [{ "optionId": "…", "quantity": 1 }], "components": [], "note": "Az şekerli" }
```

Kimlikler `GET /v1/catalog/items` ve `GET /v1/catalog/option-groups` yanıtındaki `id` alanlarıdır. Kesirli miktar yalnız kilogramla satılan üründe geçer.

## 3. Müşteri

`POST /v1/customers` açar ya da var olanı bulur:

```json
{ "branchId": "…", "name": "Ayşe Yılmaz", "phone": "0532 111 22 33", "address": "Lale Sokak 5", "neighborhood": "Moda", "addressNote": "Zil bozuk" }
```

```json
{ "customerId": "…", "addressId": "…", "created": true, "nameMatches": true, "replayed": false }
```

- Zorunlu olanlar `branchId`, `name` ve `phone`. Numara şubede tektir.
- Numara kayıtlıysa o kart kullanılır; adı ve türü değişmez. `nameMatches: false` kayıtlı adın farklı olduğunu söyler, kayıtlı ad yanıtta gelmez.
- Aynı adres metni kayıtlıysa onun `addressId` değeri döner, notu değişmez; değilse yeni adres eklenir.

`POST /v1/customers/find` `{ "branchId": "…", "phone": "05321112233" }` → `{ "customerId": "…", "name": "Ayşe Y." }`; yoksa `404`. Yalnız numaranın tamamıyla tek kişi bulunur. Liste, ad ya da numara parçasıyla arama yoktur; tam ad, adres, telefon, borç ve sipariş geçmişi dönmez. Telefonu adrese yazmayın, gövdede gönderin.

İki uç birlikte anahtar başına dakikada 30, günde 1.000 istek alır; aşılırsa `429 RATE_LIMIT` ve `retryAfterSec`. Bu sınır genel istek sınırından ayrıdır, ayarla kapanmaz; anahtarı yenilemek sayacı sıfırlamaz.

## 4. Paket siparişi

`POST /v1/orders`

```json
{ "branchId": "…", "orderType": "DELIVERY", "customerId": "…", "addressId": "…", "paymentOnDelivery": "CASH", "note": "Az acılı", "expectedTotal": 600, "items": [] }
```

```json
{ "orderId": "…", "ticketId": "…", "number": 128, "status": "PENDING", "total": 600, "deliveryFee": 0, "replayed": false }
```

- `orderType`: `DELIVERY` (müşteri ve adres zorunlu) ya da `TAKEAWAY`.
- `paymentOnDelivery`: teslimde alınacak ödeme, `CASH` ya da `CARD`. Önceden alınmış ödeme bildirilemez.
- `promisedLocal` (isteğe bağlı, `2027-03-01T19:30`, şubenin saati): şubede ileri tarihli sipariş açıksa geçer.
- Sipariş paket panosuna onay bekleyen olarak düşer. Onaylayınca mutfağa gider; iptal, kurye ve teslim panodan yürür.
- Teslimat bölgesi, ücreti, alt sınır ve kampanya panodan açılan siparişle aynıdır. Şubede telefon siparişi kapalıysa `403`.

## 5. Adisyon

`GET /v1/tickets/options` masaları (`tables`: `id`, `name`, `area`) ve kapatmada kullanılabilecek yöntemleri (`paymentMethods`: `id`, `name`, `kind`) ve iptal sebeplerini (`cancelReasons`: `name`, `needsNote`) verir. `GET /v1/tickets` açık adisyonları verir (en yeni 500; paket siparişleri yoktur). `GET /v1/tickets/:id` ayrıca `lines` döner. Müşteri ve personel bilgisi gelmez.

Her yazma ve okuma şu alanları döner:

```json
{ "ticketId": "…", "number": 129, "status": "OPEN", "orderType": "DINE_IN", "table": "M1", "total": 340, "paid": 0, "remaining": 340 }
```

**Açma**, `POST /v1/tickets`: `{ "branchId": "…", "tableId": "…", "guestCount": 2, "items": [] }`. Yalnız `branchId` zorunludur; masa yoksa hızlı satış adisyonu açılır. Ürünleri açarken gönderin: ürünü ve kişi sayısı olmayan masa adisyonu satış ekranındaki kuralla bir dakika sonra kendiliğinden iptal olur. Masada açık adisyon varsa `409 TABLE_OCCUPIED` (şubede çoklu adisyon kapalıysa); açık olana `GET /v1/tickets` ile ulaşıp ürün ekleyin.

**Ürün ekleme**, `POST /v1/tickets/:id/items`: `{ "items": [] }`. Eklenenler hemen kayda geçer, mutfağa gider ve stoktan düşer. Tek ürün çıkarma, ikram ve indirim dışarıdan yapılamaz; kasadan yapılır.

**Kısa not**, `POST /v1/tickets/:id/note`: `{ "note": "Oda 204 havlu istedi" }`, en çok 140 karakter. Adisyon notunun sonuna ` · ` ile eklenir, kasanın yazdığı silinmez; kasada, mutfakta ve fişte adisyon notunun göründüğü yerde çıkar. Adisyon notu toplam 300 karakterdir, dolarsa `409 NOTE_FULL`. Adisyon kasada açıkken de not bırakılabilir.

**Kapatma**, `POST /v1/tickets/:id/close`:

```json
{ "paymentMethodId": "…", "expectedRemaining": 340, "tendered": 400 }
```

Kalanın tamamını tek ödemeyle yazar ve adisyonu kapatır; yanıtta `change` para üstüdür. `tendered` yalnız nakitte, isteğe bağlıdır.

**Tutma**, `POST /v1/tickets/:id/lock`: `{ "seconds": 60 }` (10-300, verilmezse 60). Siz çalışırken (örneğin kart çekilirken) kasa adisyonu salt okunur açar ve başka program yazamaz (`409 TICKET_LOCKED`); siz ürün ekler, kapatır ya da iptal edersiniz. Yanıtta `lockedUntil` vardır, süre kendiliğinden biter.

- Uzatmak için yeni bir `Idempotency-Key` ile yeniden isteyin; süre o andan başlar. Aynı kimliğin yinelenmesi süreyi uzatmaz, ilk yanıtı döner.
- Kasada açık olan ya da yazarkasanın işlediği adisyon tutulamaz (`409 TICKET_LOCKED`, `423 TICKET_FISCAL_LOCKED`).
- Kasada devralma yetkisi olan personel adisyonu sizden alabilir, panelden işlem de sürer. Bu yüzden parayı çektikten sonra yine `expectedRemaining` ile kapatın; `TICKET_LOCKED`, `TOTAL_CHANGED` ya da `TICKET_CLOSED` gelirse çekimi iade edin ya da kasaya haber verin.
- `POST /v1/tickets/:id/unlock`: `{}`. Yalnız kendi tuttuğunuzu bırakır; `released: false` süresinin dolduğunu ya da kasanın devraldığını söyler. Kapatma ve iptal zaten bırakır.
- Ekranda: `lock.terminalId` boş gelir, ad `Dış program: <anahtarın adı>` olur; ayrı iş gerekmez.

**İptal**, `POST /v1/tickets/:id/cancel`: `{ "reason": "Müşteri ayrıldı", "note": "Telefonla vazgeçti", "expectedTotal": 340 }`. `reason` listedeki adlardan biridir (`400 POS_REASON_INVALID`); `needsNote` olan sebepte `note` zorunludur (`422 NOTE_REQUIRED`). `expectedTotal` adisyonun toplamıdır; kasada ürün eklendiyse `409 TOTAL_CHANGED` gelir ve iptal olmaz.

- Ürünler mutfakta iptal görünür, stok ve kalan adet geri döner; kasadaki iptalle aynıdır ve iptal raporlarında anahtarın adıyla çıkar.
- Ödemesi alınmış ya da bekleyen adisyon iptal edilmez (`409 POS_TICKET_PAID`).
- İşletmenin onay kuralı bu iptali onaya bağlıyorsa `409 APPROVAL_REQUIRED`: iptal kasadan yapılır. Rol sınırları dış programa uygulanmaz; tutar sınırı isteyen işletme onay kuralını açar.

### Hangi ödeme dışarıdan alınır

| Tür | Durum |
|---|---|
| Nakit | Alınır. Şubede açık kasa olmalı (`409 DRAWER_REQUIRED`); para o kasanın sayımına girer |
| Kart | Yalnız "cihaz bağlantısı olmadan kapatılabilir" işaretli yöntemle (değilse `409 TERMINAL_UNAVAILABLE`). Karttan parayı sizin cihazınız çekmiş olmalı; Roof çekim yapmaz ve doğrulamaz. Panelden yazılan kart gibi hiçbir kasanın sayımına girmez, gün toplamına girer |
| Cari, puan, personel puanı, ödenmez, yemek kartı, mobil, bankadan QR | Alınmaz: `400 PAYMENT_METHOD_NOT_ALLOWED`. Bakiye, kişi onayı ya da cihaz ister |
| Yazarkasa bağlı şube | Kapatma kapalıdır: `409 FISCAL_DEVICE_REQUIRED`. Fişi kasadaki cihaz kesmelidir |

Kısmi ödeme, bahşiş, ödeme silme ve iade dışarıdan yapılmaz. Kapanmış iş günü (`DAY_CLOSED`), nakit sınırı, sadakat ve kampanya hakkı kuralları satış ekranındakiyle aynıdır.

## 6. Hatalar

| Durum | `code` | Neden |
|---|---|---|
| 400 | `VALIDATION` | Gövde, `branchId` ya da adisyon kimliği geçersiz; bilinmeyen alan ve aşırı iç içe gövde de hatadır |
| 400 | `TEXT_INVALID` | Metinde kaydedilemeyen karakter var; `field` alanın yeridir |
| 400 | `IDEMPOTENCY_REQUIRED` | `Idempotency-Key` yok |
| 400 | `PRICE_NOT_ALLOWED` | Dışarıdan fiyat, vergi ya da indirim gönderildi |
| 400 | `PAYMENT_METHOD_NOT_ALLOWED`, `TENDERED_SHORT` | Yöntem dışarıya kapalı; alınan nakit az |
| 400 | `POS_ITEM_NOT_FOUND`, `POS_ITEM_UNAVAILABLE`, `POS_QUANTITY_INVALID`, `POS_TABLE_NOT_FOUND`, `POS_GUEST_COUNT_REQUIRED`… | Satış ekranının kuralları |
| 401 | | Anahtar yok, iptal ya da süresi dolmuş |
| 403 | `SCOPE`, `BRANCH_SCOPE`, `MODULE_DISABLED`, `ACCOUNT_READ_ONLY` | İzin yok, şube kapsam dışı, modül kapalı, hesap salt okunur |
| 404 | `NOT_FOUND` | Şube, adisyon ya da müşteri yok, başka şubede ya da başka hesapta |
| 409 | `IDEMPOTENCY_CONFLICT`, `IDEMPOTENCY_EXPIRED` | Kimlik daha önce kullanıldı |
| 409 | `TOTAL_CHANGED` | Beklenen tutar tutmuyor; `total` ya da `remaining` doğrusudur |
| 409 | `POS_TICKET_PAID`, `APPROVAL_REQUIRED` | İptal edilecek adisyonun ödemesi var; iptal yönetici onayı ister |
| 409 | `TICKET_LOCKED` | Adisyon kasada düzenleniyor ya da başka program tutuyor; biraz sonra aynı kimlikle yeniden gönderin |
| 409 | `TICKET_CLOSED`, `TICKET_DELIVERY` | Adisyon kapanmış; adisyon paket siparişidir, panodan yönetilir |
| 409 | `POS_DRAFT_LINES`, `POS_PENDING_COURSES` | Kapatmadan önce kasada kaydedilmemiş ürün ya da bekleyen marş sonuçlanmalı |
| 409 | `PAYMENT_PENDING`, `DRAWER_REQUIRED`, `DAY_CLOSED`, `POS_PROMO_CHANGED` | Ödeme şu an alınamaz |
| 422 | `CASH_LIMIT_EXCEEDED` | Adisyon yasal nakit sınırının üstünde; nakit alınamaz |
| 422 | `METHOD_NOT_LOYALTY` | Adisyonda sadakat kullanılmış, bu yöntem onunla geçmez |
| 423 | `TICKET_FISCAL_LOCKED` | Yazarkasa bu adisyonda işlem yapıyor; bitince yeniden gönderin |
| 429 | `RATE_LIMIT`, `DAILY_LIMIT` | İstek sınırı |
| 503 | `BUSY` | Sistem yoğun; birkaç saniye sonra aynı kimlik ve aynı gövdeyle yineleyin |

Hata yanıtı yalnız `statusCode`, `code`, `message` ve yukarıda adı geçen alanları taşır; satış ekranı ek alan döndürse de dışarı verilmez.
