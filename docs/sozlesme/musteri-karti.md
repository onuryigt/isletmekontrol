# Müşteri kartı, sipariş geçmişi ve müşteri türü: ekran sözleşmesi

Yeni alanların hepsi isteğe bağlıdır; bu alanları göndermeyen ekran kartı boşaltmaz. Tutarlar kuruştur, oranlar baz puandır (`1000` = %10). Kart şubenindir; tür, cari ve üye işletmenindir.

**Yetenek bayrağı:** `acceptsCustomerCards: true`, paket panosu `GET /pos/terminal/delivery` ve yönetim `GET /pos/delivery/:branchId` kökünde. Yoksa sunucu eskidir, yeni alan göndermeyin. Müşteri kodu, e-posta, cinsiyet ve ek alanlar için `acceptsCustomerDetails: true` aranır, ek fatura kayıtları için `acceptsCustomerTaxes: true`.

`K` = `/pos/terminal/delivery` (kasa oturumu) ya da `/pos/delivery/:branchId` (panel, `POS_MANAGE`). İki yerde aynı uçlar aynı yanıtı verir. Başka hesabın ya da şubenin kaydı `404`.

## 1. Arama ve kaydetme

`POST K/customers` `{ "query": "ışıl" }`: ad, tür, müşteri kodu, tam telefon ya da telefonun bir parçası; ada göre en çok 30 kayıt. Kayda eklenen alanlar:

```json
{ "code": "VIP-12", "typeId": "…", "party": { "id": "…", "name": "Örnek Cari" }, "member": { "id": "…", "name": "…", "code": "…" }, "hasTax": true }
```

`kind` her zaman gösterilecek türdür: tür bağlıysa onun adı, değilse eski serbest metin (`typeId: null`).

Kaydetme uçları aynıdır (`POST /pos/terminal/delivery/customer`, `POST /pos/delivery/:branchId/import` `{ rows }`). Satıra `typeId`, `tax`, `partyId`, `memberId` ve `onNameConflict` eklendi. `typeId` varsa `kind` gerekmez. Yalnız `kind` gelirse ve tanımlı bir türün adıysa o tür seçilir.

**Aynı telefona başka ad** artık eski adı sessizce değiştirmez, hiçbir satır yazılmaz:

```json
{ "statusCode": 409, "code": "CUSTOMER_NAME_DIFFERENT", "message": "Bu telefon \"Ayşe\" adına kayıtlı. …",
  "conflicts": [{ "row": 1, "customerId": "…", "name": "Ayşe" }] }
```

Ekran iki seçenek sunmalı ve isteği satırda `onNameConflict` ile yeniden göndermelidir:

- `KEEP`: kayıtlı ad ve tür kalır, adres ve öteki alanlar kaydedilir.
- `UPDATE`: ad yeni yazılanla değişir.

`row` 1'den başlar. Büyük-küçük harf, Türkçe harf ve boşluk farkı ayrı ad sayılmaz. Müşterinin kendi `addressId` değeriyle gelen satır adı düzeltir; "Düzenle" böyle çalışmayı sürdürür.

## 2. Kart ve geçmiş

`GET K/customers/:id?page=0&pageSize=20` (`page` 0'dan başlar, `pageSize` 1-100):

```json
{
  "customer": {
    "id": "…", "name": "Fatma", "kind": "Kurumsal", "typeId": "…", "createdAt": "…", "phone": "905…",
    "tax": { "taxId": "…", "kind": "VKN", "title": "Örnek Gıda Ltd.", "taxOffice": "Kadıköy", "city": "İstanbul" },
    "billing": { "source": "CUSTOMER", "taxId": "…", "kind": "VKN", "title": "Örnek Gıda Ltd." },
    "hasTax": true, "party": { "id": "…", "name": "…" }, "member": null, "memberLinked": false, "addresses": []
  },
  "stats": { "orders": 2, "total": 20000, "refunded": 40000, "average": 10000, "cancelled": 1, "open": 1, "refundedOrders": 1, "firstAt": "…", "lastAt": "…" },
  "history": { "page": 0, "pageSize": 20, "count": 5, "orders": [
    { "ticketId": "…", "number": 12, "at": "…", "closedAt": "…", "orderType": "DELIVERY", "channel": "DELIVERY", "status": "PAID",
      "total": 20000, "refunded": 10000, "net": 10000, "deliveryId": "…", "deliveryStatus": "DELIVERED", "paymentChannel": "CASH",
      "items": [{ "name": "Örnek ürün", "quantity": 2, "total": 20000 }] }
  ] }
}
```

- `stats` bütün geçmişindir, sayfaya bağlı değildir. `total` iadesi düşülmüş ödenen tutardır; `average = total / orders`, sipariş yoksa `null`.
- `orders` ödenmiş siparişleri sayar. İptal (`cancelled`), açık (`open`) ve tamamı iade edilen (`refundedOrders`) ayrı sayılır, `orders` içinde değildir. Listede hepsi görünür; toplam sayısı `history.count`.
- `status`: `OPEN`, `PAID`, `CANCELLED`. `deliveryId` boşsa kasada açılmış adisyondur; müşterinin telefonundan ya da üyesinden bulunur.
- `repeat` paket siparişini yeniden açmak içindir: `{ items, addressId, paymentChannel, note, createdAt, ticket: { orderType, total } }`, arama yanıtındaki `last` ile aynı biçim. `items` yeni siparişe olduğu gibi gönderilir; fiyat ve stok o anda yeniden hesaplanır. Kasada açılmış adisyonda `null`. Kasadaki müşteri aramasında "Geçmiş siparişler" bunu kullanır.
- `billing` faturaya hazır alıcıdır: `source` `CUSTOMER` karttan, `PARTY` bağlı cariden gelir; bilgi yoksa `null`.
- `customer` içinde `code`, `email`, `gender` ve `extra` da döner. E-posta, cinsiyet ve ek alanlar şifreli saklanır; denetim izine yalnız alanın adı yazılır.
- `tax` ve `billing` yalnız tahsilat ya da yönetim yetkisi olana döner. Ötekine `null` gelir, `hasTax` kartta bilgi olduğunu söyler; ekran "bilgi yok" yazmamalıdır.
- `taxes` de aynı yetkiye bağlıdır; yetkisi olmayana `null` gelir, `taxCount` kaç ek kayıt olduğunu söyler.
- `promotions`: `{ id, name }[]`, müşterinin türüne ya da üyesine tanımlanmış, süresi bitmemiş açık kampanyalar. Müşteriye bağlı indirim budur; koşulu tutan adisyonda kendi kuralıyla uygulanır.
- `memberLinked: false` ve `member` doluysa üye aynı telefondan kendiliğinden bulunmuştur.

`GET /pos/delivery/:branchId/customers/:id/cost` (yalnız panel) ödenmiş siparişlerin tahmini maliyetini verir:

```json
{ "state": "OK", "text": "Tahmini maliyet: …", "cost": 12000, "base": 27273, "grossProfit": 15273, "margin": 56, "covered": 2, "lines": 2 }
```

- Hesap ürün satış raporuyla aynıdır: satış günündeki malzeme fiyatı, bugünkü reçete, KDV hariç gelir (`base`), iade düşülür. Kâra yalnız maliyeti bilinen kalem girer (`covered`/`lines`); hiçbiri bilinmiyorsa tutarlar `null`.
- `state`: `STOCK_OFF` stok modülü kapalı, `NO_PERMISSION` kişi şubenin stok değerini göremiyor; tutarlar `null` gelir, ekran bölümü göstermez.
- Ayrı istektir: kart bu hesabı beklemez.

`PUT K/customers/:id`: yalnız gönderilen alan değişir, `null` boşaltır; `200` ve kartın ilk sayfası döner. Ekran değişmeyen alanı göndermemelidir.

| Alan | Değer |
|---|---|
| `name`, `kind`, `phone` | 1-80, 1-35 harf, cep telefonu. `null` olmaz. |
| `typeId` | Tanımlı tür; `null` türü kaldırır, adı metin olarak kalır |
| `tax` | `taxId` zorunlu. Vergi numarasında `title`, T.C. kimlik numarasında `firstName` ve `lastName` zorunlu. İsteğe bağlı: `taxOffice`, `city`, `district`, `address`, `email`. Bütün olarak yazılır. |
| `code` | Müşteri kodu: en çok 30 İngilizce harf, rakam, `.`, `_`, `/`, `-`. Büyük harfe çevrilir, şubede tekildir. |
| `email`, `gender` | E-posta; `FEMALE` ya da `MALE` |
| `extra` | İşletmenin kendi alanları: `[{ "label": "Araç plakası", "value": "34 ABC 01" }]`. En çok 10; aynı ad iki kez olmaz. Bütün olarak yazılır. |
| `taxes` | Ek fatura kayıtları: `[{ "label": "Yazlık şube", …tax alanları }]`. En çok 9; aynı ad iki kez olmaz. Bütün olarak yazılır, şifreli saklanır. Ana kayıt `tax` olarak kalır. |
| `partyId`, `memberId` | İşletmenin carisi ve üyesi. Kasada yalnız yönetici (`POS_MANAGE`) değiştirir. |

Aynı üyeye birden çok kart bağlıysa üyenin telefonu ya da kart koduyla açılmış kasa adisyonları, telefonu üyeninkiyle aynı olan kartta görünür; öyle bir kart yoksa hiçbirinde görünmez. Paket siparişi her zaman siparişi veren karttadır.

Telefon değişince paket siparişleri kartta kalır; eski telefonla açılmış kasa adisyonları görünmez.

| Hata | Anlamı |
|---|---|
| `400 TAX_ID_INVALID`, `400 BUYER_NAME` | Numara geçersiz; unvan ya da ad soyadı eksik |
| `400 CUSTOMER_TYPE_NOT_FOUND`, `400 CUSTOMER_PARTY_NOT_FOUND`, `400 CUSTOMER_MEMBER_NOT_FOUND` | Kayıt bu işletmede yok, arşivde ya da cari müşteri değil |
| `403 CUSTOMER_LINK_NOT_ALLOWED` | Cari ya da üye bağını kurma yetkisi yok |
| `409 CUSTOMER_MEMBER_NO_PHONE` | Üyenin telefonu yok; siparişe üye olarak yazılamaz |
| `409 CUSTOMER_PHONE_IN_USE` | Telefon başka müşteride |
| `409 CUSTOMER_CODE_IN_USE`, `400 CUSTOMER_EXTRA_REPEATED`, `400 CUSTOMER_TAX_REPEATED` | Kod başka müşteride; aynı ek alan iki kez yazılmış; aynı adlı iki fatura kaydı var |

## 3. Yeni sipariş

İstek değişmedi: `POST /pos/terminal/delivery/orders` gövdesindeki `customerId` yeter. Sunucu kendiliğinden:

- bağlı cariyi adisyona yazar (`GET /pos/tickets/:id` içinde `partyId`, `partyName`). Cariye ödeme müşteri seçilmeden gönderilirse bu cariye işlenir. Başka cari seçilebilir.
- adisyonun müşterisini bağlı üye yapar; puan ve müşteriye özel kampanya ona sayılır.
- yanıta `"customer": { "id", "typeId", "kind", "party", "member", "hasTax" }` ekler (kartta bağ ya da fatura bilgisi yoksa ve yinelenen istekte yoktur).

Fatura penceresi: `GET /pos/terminal/fiscal/:ticketId` yanıtındaki `buyer`, karttaki `billing` ile aynı biçimdedir. Alan adları `POST …/fiscal/document/:id` gövdesiyle aynıdır; `source`, `kind` ve `taxOffice` gönderilmez, vergi dairesi `officeId` ile seçilir. Müşteri yoksa, bilgi yoksa ya da tahsilat yetkisi yoksa `null`. Aynı yanıtta `buyers` seçilebilecek bütün alıcılardır: önce önerilen (`label: null`), sonra kartın ek fatura kayıtları (`label` dolu). Birden çoksa ekran seçtirir; alan yoksa sunucu eskidir. Karttaki cari faturayı kilitlemez. Borcu bir cariye yazılmış adisyonun faturası yalnız o cariye kesilir; `buyer` de o caridir (`source: "PARTY"`), carinin vergi numarası yoksa `null` gelir.

## 4. Müşteri türleri

| Uç | İş | Yetki |
|---|---|---|
| `GET /pos/customer-types?businessId=` | Liste | işletmede `POS_MANAGE` |
| `POST /pos/customer-types` | `{ businessId, name, sortOrder? }` → `201 { id, name, sortOrder, customers }` | aynı |
| `PUT /pos/customer-types/:id` | `{ name, sortOrder? }`; müşterilerdeki ad da değişir | aynı |
| `DELETE /pos/customer-types/:id` | Kaldırır; müşterilerde ad serbest metin olarak kalır | aynı |
| `GET K/customer-types` | Aynı liste, sayılar yalnız o şubenin | şube / kasa |
| `GET /pos/customer-types/results?businessId=` | Türlerin sonucu. Liste yanıtında `results: true` varsa çağrılır | işletmede `POS_MANAGE` ve `POS_REPORTS_VIEW` |

```json
{ "types": [{ "id": "…", "name": "Vip", "sortOrder": 0, "customers": 2 }], "freeTexts": [{ "name": "Site sakini", "customers": 1 }] }
```

Sonuç: `{ "days": 30, "currency": "TRY", "types": [{ "typeId", "came", "cameBefore", "gone", "orders", "spend", "spendBefore" }] }`. Son 30 gün ve ondan önceki 30 gün; tutarlar kuruştur. `typeId: null` türü olmayan müşterilerdir, iki dönemde de gelmeyen tür yazılmaz. `gone`: önceki dönemde gelip bu dönemde gelmeyen. Yalnız müşterisi bilinen ödenmiş adisyon sayılır, iade düşer, tamamı iade edilen sayılmaz. Aynı telefon iki şubede bir kişidir; kartlarının türü farklıysa en çok sipariş verdiği kartın türündedir (türü olmayan kart, türü olanın önüne geçmez). Satış, müşteri kartında kime görünüyorsa ona yazılır; silinmiş müşterinin satışı sayılmaz. Tür, müşterinin şimdiki türüdür.

`freeTexts` türe bağlanmamış eski metinlerdir. Aynı adla tür eklenince o müşteriler kendiliğinden bağlanır (`customers` kaç kişi olduğunu söyler). Önceki kasadan alınan kayıtlarda da tip tanımlı bir türün adıysa o tür seçilir. Seçim listesinde `types` gösterilmeli, eski metni olan müşteride o metin seçili kalmalıdır.

Hatalar: `409 CUSTOMER_TYPE_NAME` (aynı ad), `409 CUSTOMER_TYPE_IN_USE` + `promotionName` (kampanyada kullanılıyor), en çok 100 tür (`400`).

## 5. Türe bağlı kampanya

`POST/PUT /pos/ops/promotions` gövdesine `customerTypeIds` (en çok 100) eklendi; kampanya listesinde de döner. Boş dizi: tür koşulu yok. `PUT` isteğinde gönderilmezse kayıtlı koşul kalır. Başka işletmenin ya da kaldırılmış tür `400 POS_PROMO_INVALID`.

- Yalnız o türdeki müşterinin adisyonunda uygulanır. Müşteri yoksa, kartı yoksa ya da türü başkaysa uygulanmaz; nedeni adisyonun kampanya notlarında yazar ("Bu müşteri türünde geçerli değil.").
- Müşteri uygulamasının kampanya listesinde türe bağlı kampanya gösterilmez.
- Tür şubenin müşteri kartından okunur. Kasadaki adisyonda müşteri telefon ya da kart koduyla eklenir (`SET_CUSTOMER`).
- Kasa kesintide türü doğrulayamaz: kampanya uygulanmaz ve sunucu da o siparişte uygulamaz.
- Ödeme alındıktan sonra tür değişse de indirim değişmez; müşteri değiştirmek `409 POS_PROMO_CUSTOMER_FIXED` döner.
- Deneme sepeti (`POST /pos/ops/promotions/simulate`) isteğe bağlı `customerTypeId` alır.
