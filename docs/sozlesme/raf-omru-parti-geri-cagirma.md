# Raf ömrü, sevkte parti seçimi ve geri çağırma zinciri: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Yeni alanların hepsi isteğe bağlıdır; göndermeyen ekran bugünkü gibi çalışır. Miktarlar ürünün stok birimiyledir (sevk satırında satırın birimi), günler `YYYY-AA-GG`.

**Yetenek bayrakları** (yoksa sunucu eskidir, yeni alan göndermeyin):

- Ürün kartı yanıtında `shelfLifeDays` anahtarı varsa kart alanları çalışır.
- `GET /stock/transfers/targets` kökünde `acceptsLots: true`: sevkte parti seçimi.
- `GET /stock/recalls` kökünde `acceptsSplit: true`: bölünen sonuç, üretim zinciri, bildirim ve yapılacaklar.

## 1. Ürün kartı

`POST /stock/products`, `PATCH /stock/products/:id` (yetki bugünkü gibi). Alan gönderilmezse değişmez, `null` boşaltır.

| Alan | Değer | Anlamı | Boşken |
|---|---|---|---|
| `shelfLifeDays` | 1-3650 | Raf ömrü. Tarihi yazılmayan girişin ve üretimin son günü hesaplanır. | Tarihsiz parti |
| `minShipDays` | 0-3650 | Sevkte partinin en az kalan günü | Uyarı yok |
| `expiryWarnDays` | 1-365 | "Yaklaşan" sayılacak gün | Süzgeçteki gün (7) |
| `priceDeviationPct` | 0-500 | Fiyat sapma sınırı, yüzde. `0`: bu üründe sorulmaz. | Genel ayar |

İlk üçü yalnız `trackLots: true` üründe işe yarar.

- Son gün giriş gününden sayılır. Elle yazılan gün her zaman geçerlidir. Aynı parti numarasına ikinci giriş, günü hesaplanmışsa reddedilmez: yazılı gün kalır, ikisi de hesaplanmışsa erken olan kalır. Farklı iki yazılı gün bugünkü gibi `400`.
- Giriş yanıtında `lots: [{ id, productId, lotNo, expiryDate, expiryComputed, quantity }]` gelir. `expiryComputed: true` ise "raf ömründen hesaplandı" yazın.
- Parti listesinde ve ayrıntısında `warnDays` (bu partide geçerli uyarı günü) ve `expiryComputed` gelir.
- Fiyat sapması girişte, sipariş tesliminde ve fatura onayında yine `409 PRICE_DEVIATION`; her satırda o ürünün geçerli sınırı `threshold` alanındadır (girişte ve teslimde maliyeti görmeyene gönderilmez).

## 2. Sevkte parti seçimi

### Seçenekler

`GET /stock/transfers/lot-options?warehouseId=…&productId=…`: kaynak depoda `STOCK_TRANSFER` ister (`403`), başka hesabın deposunda ya da başka işletmenin ürününde `404`.

```json
{
  "today": "2027-03-01",
  "product": { "id": "…", "name": "Et", "unit": "kg", "trackLots": true, "minShipDays": 6 },
  "items": [
    { "lotId": "…", "lotNo": "E-1", "expiryDate": "2027-03-04", "daysLeft": 3, "remaining": 10, "shortLife": true, "blocked": null },
    { "lotId": "…", "lotNo": "E-3", "expiryDate": "2027-04-10", "daysLeft": 40, "remaining": 5, "shortLife": false, "blocked": "QUARANTINED" }
  ]
}
```

İlk biten önce, engelli olanlar sondadır. `blocked`: `RECALLED` ya da `QUARANTINED`; seçtirmeyin. Seçim yapılmazsa üstten başlayarak düşülür.

### Transfer

`POST /stock/transfers` ve `PUT /stock/transfers/:id` satırlarına `lotId`, gövdeye `confirmShortLife` eklendi.

```json
{ "sourceWarehouseId": "…", "targetWarehouseId": "…", "confirmShortLife": false,
  "lines": [ { "productId": "…", "quantity": 3, "unitId": "…", "lotId": "…" }, { "productId": "…", "quantity": 4, "unitId": "…" } ] }
```

- Aynı üründen birden çok parti için birden çok satır gönderin. `lotId` boş satır ilk bitenden gider.
- Düzeltmede `lotId` hiç gönderilmezse kayıtlı seçim kalır; `null` seçimi kaldırır.
- Yanıtta satır başına `lotId`, `lotNo`, `lotExpiryDate`; kökte `lotWarnings` gelir: `[{ productId, productName, lotId, lotNo, expiryDate, daysLeft, minDays, quantity }]`.
- `confirmShortLife: false` gönderin: sınırın altında parti varsa hiçbir şey yazılmaz, `409 LOT_SHORT_LIFE` ve `lotWarnings` döner. Kişi onaylayınca aynı gövdeyi `true` ile yeniden gönderin. Alan yoksa sorulmaz, yalnız uyarı döner.
- Hedefte aynı numara ve günle parti açılır. Numarası kendiliğinden verilen (`G20270301-1`) parti, hedefte aynı numarada günü başka mal varsa ek sıra alır (`G20270301-1-2`). Eksik gelen miktar seçilen partiye döner.

### Talepten sevk

`POST /stock/product-requests/ship`: satıra `lots`, gövdeye `confirmShortLife` eklendi.

```json
{ "ids": ["…"], "confirmShortLife": false, "lines": [ { "lineId": "…", "quantity": 5, "lots": [ { "lotId": "…", "quantity": 3 } ] } ] }
```

Seçilmeyen miktar (burada 2) ilk bitenden gider.

### Hata kodları

| Kod | Durum | Ne zaman |
|---|---|---|
| `LOT_NOT_FOUND` | 400 | Parti bu depoda ya da bu üründe değil |
| `LOT_NOT_TRACKED` | 400 | Ürün parti takipli değil |
| `LOT_PICK_TOO_MUCH` | 400 | Seçilen partiler satır miktarını aşıyor (`lineId`) |
| `LOT_BLOCKED` | 409 | Geri çağrılmış ya da karantinada (`productId`, `lotId`) |
| `LOT_INSUFFICIENT` | 409 | Partide yetecek kadar yok (`available`); `force` bunu aşmaz |
| `LOT_SHORT_LIFE` | 409 | Onay bekleyen kısa ömür uyarısı (`lotWarnings`) |

Günü geçmiş parti engelli sayılmaz (imha deposuna taşınabilsin diye), elle seçilince uyarı verir.

## 3. Geri çağırma

Değiştiren uçların hepsi `STOCK_MANAGE` ister ve güncel geri çağırma ayrıntısını döner. Başka hesapta `404`.

### Açma ve zincir

`POST /stock/recalls` isteğe bağlı iki alan alır: `includeProduced` (bu malzemeden üretilen partiler de kullanımdan çekilsin) ve `photoRequired`. Verilmezse üretilen partiler yalnız listelenir.

`GET /stock/recalls/:id` yanıtına eklendi:

```json
{
  "productionChain": {
    "lots": [
      { "lotId": "…", "lotNo": "U20270301-1", "product": { "id": "…", "name": "Hamur", "unit": "kg" },
        "branchName": "Merkez", "warehouseName": "Ana depo", "expiryDate": null, "received": 4, "remaining": 2,
        "visible": true, "transferred": false, "viaLotIds": ["…"], "workOrders": [ { "id": "…", "no": 1 } ],
        "inRecall": false, "otherRecall": false, "canAdd": true }
    ],
    "untracked": [ { "workOrder": { "id": "…", "no": 3 }, "branchName": "Merkez", "product": { "id": "…", "name": "Şurup", "unit": "kg" }, "producedQuantity": 1 } ]
  },
  "tasks": [ { "id": "…", "title": "Müşterileri ara", "dueOn": "2027-03-02", "done": false, "doneAt": null, "doneByName": null, "createdByName": "…", "late": false } ],
  "canManageTasks": true
}
```

- `viaLotIds` partiye götüren partilerdir; ağacı bununla çizin. `transferred: true` o partinin transferle giden kopyasıdır.
- `visible: false` ise miktar, depo ve iş emri gelmez (görülmeyen şube).
- `untracked`: çıktısı parti takipli olmadığı için izi süren üretimler. "Elle arayın" diye gösterin.
- `lots` satırlarında `produced`, kapanınca `wastedQuantity` ve `returnedQuantity` gelir. Kökteki `remaining` ve `disposedQuantity` yalnız geri çağrılan üründür; üretilen partiler başka birimde olabilir.

`POST /stock/recalls/:id/lots` `{ "lotIds": ["…"] }`: seçilen üretilmiş partileri kopyalarıyla birlikte kullanımdan çeker; gövde boşsa zincirin tamamını. İşletmenin tamamında yetki ister (`403`). `400 LOT_NOT_IN_CHAIN`, `409 RECALL_CLOSED`. Parti başka geri çağırmada da varsa hepsi kapanana kadar kullanıma açılmaz.

### Bildirim, tutanak, yapılacaklar

- `PATCH /stock/recalls/:id` `{ authorityNotifiedOn, customersNotifiedOn, reportNo, photoRequired }`: kuruma ve müşterilere bildirim günü (gelecek olamaz, `400`), tutanak numarası (en çok 60), fotoğraf isteği. `recall.canEdit` `false` ise göstermeyin. Kapanmış kayıtta fotoğraf isteği dışındakiler yazılabilir. Buradan bildirim gönderilmez, yalnız günü kaydolur.
- `POST /stock/recalls/:id/tasks` `{ title, dueOn }` (en çok 50 iş), `PATCH …/tasks/:taskId` `{ title, dueOn, done }`, `DELETE …/tasks/:taskId` (kapanınca `409 RECALL_CLOSED`). Partisi kendi şubesinde olan stok yöneticisi de yazabilir.
- Listede `openTaskCount` gelir. Açık iş kapanışı engellemez; ekranda uyarın.

### Kapatma: imha ve iade

`POST /stock/recalls/:id/close` bugünkü `WASTED`, `RETURNED`, `RELEASED` yanında `SPLIT` alır.

```json
{ "disposition": "SPLIT", "note": "Tutanak ekte",
  "split": [ { "lotId": "…", "wasted": 2, "returned": 3 }, { "lotId": "…", "wasted": 0, "returned": 0, "released": true } ] }
```

- Kalanı olan **her** parti için bir satır gönderin; `wasted + returned` partinin kalanına tam eşit olmalı. Değilse hiçbir şey yazılmaz: `409 RECALL_SPLIT_MISMATCH`, `lots: [{ lotId, lotNo, expected, given }]`.
- `released: true` yalnız üretilen partide geçer: sorunsuz çıktı, kullanıma açılır.
- `photoRequired` ise ve belgelerde görsel (JPEG, PNG, WebP) yoksa `RELEASED` dışındaki kapanış `409 RECALL_PHOTO_REQUIRED`. PDF fotoğraf sayılmaz. Fotoğraf bugünkü `POST …/documents` ucuyla eklenir.
- Dört göz kuralı sürer (`409 FOUR_EYES`).
- İmha zayi kaydı, iade stok düzeltmesi olarak yazılır; ortalama maliyet değişmez.
- `dispositionLabel` için "Kalan miktar imha ve iade arasında bölündü" metni ekran sözlüğüne eklenmeli.
