# Şubenin ürün talebi: sipariş kuralı, kalan stok, sonraki sevkiyat, arşiv (ekran sözleşmesi)

Sunucu hazır, ekran yapılmadı. Yeni alanların hepsi isteğe bağlıdır; göndermeyen ekran ve kesintideki eski cihaz bugünkü gibi çalışır (tek fark: engelleyen kural, uymayan talebi onlardan da geri çevirir). Tutarlar kuruştur, günler `YYYY-AA-GG`, haftanın günü 1 = Pazartesi … 7 = Pazar.

**Yetenek bayrağı**, `GET /stock/product-requests` kökünde: `canManageRules` anahtarı yoksa sunucu eskidir, bu belgedeki uçları ve alanları kullanmayın. Değeri `true` ise kişi kural yazabilir; "Sipariş kuralları" bağlantısını bununla gösterin.

Ortak hatalar: başka hesabın kaydı `404`; yetki alanı dışındaki şube `403`; bilinmeyen alan `400`. `message` kişinin dilinde gelir.

## 1. Sipariş kuralı

Kural tedarik deposunundur. `branchId` boşsa bütün şubelere geçer; şubeye özel kural genel kuralın **tamamının** yerine geçer. Kural satırı yoksa hiçbir şey denetlenmez (koli katı dahil).

- `mode`: `WARN` uyarır, `BLOCK` engeller. Kuraldaki dört koşulun hepsine birden uygulanır.
- `weekdays`: teslim günleri; `[]` her gün.
- `cutoffTime` + `leadDays`: son sipariş saati, teslim gününden `leadDays` (0–30) gün önce, **talep eden şubenin saatiyle**. `cutoffTime: null` o günün sonudur.
- `minAmount`: en düşük tutar, KDV hariç, tedarik edenin ürün kartındaki son maliyetle. Maliyeti olmayan ürün varsa yalnız uyarılır, engellenmez. Birimi tedarik eden işletmenin para birimidir: kuralda, `order` içinde, `check` yanıtında ve `MIN_AMOUNT` ihlalinde `currency` (`TRY`, `EUR` …) ile gelir; gönderilmez.
- Koli katı ürün kartındadır: `requestPackQuantity` (stok birimiyle; `POST/PUT /stock/products`, `null` serbest). Stok birimi değişince kendiliğinden çevrilir, çevrilemiyorsa boşalır.

| Uç | Yetki | Yanıt |
|---|---|---|
| `GET /stock/product-requests/rules` | tedarik deposunun şubesinde `STOCK_MANAGE` ya da `STOCK_TRANSFER` | `200 { "items": [kural] }`, yalnız kapsanan depolar |
| `PUT /stock/product-requests/rules` | tedarik deposunun şubesinde `STOCK_MANAGE` | `200` kural |
| `DELETE /stock/product-requests/rules/:id` | aynı | `204` |

`PUT` depo ve şube başına tek kaydı yazar; gönderilmeyen koşul **boşalır**, bu yüzden formun tamamını gönderin.

```json
{ "supplyWarehouseId": "…", "branchId": null, "mode": "WARN", "weekdays": [1, 4], "leadDays": 1,
  "cutoffTime": "17:00", "minAmount": 50000, "note": "Pazartesi ve perşembe sevkiyatı" }
```

Yanıt bunlara ek olarak `id`, `supplyWarehouseName`, `supplyBranchName`, `branchName`, `updatedByName`, `updatedAt`, `canEdit` taşır.

## 2. Talep formu

`GET /stock/product-requests/catalog?supplyWarehouseId=…&warehouseId=…`: `warehouseId` (talep eden depo) verilirse kökte `order` gelir, kural yoksa `null`. Ürünlerde `packQuantity` (stok birimiyle, `null` serbest).

```json
"order": { "mode": "WARN", "weekdays": [1, 4], "leadDays": 1, "cutoffTime": "17:00", "minAmount": 50000, "currency": "TRY",
  "timezone": "Europe/Istanbul",
  "days": [{ "date": "2027-03-04", "cutoffAt": "2027-03-03T14:00:00.000Z" }] }
```

`days`: hâlâ yetişilen ilk 14 teslim günü. `cutoffAt` ile geri sayım gösterin, cihaz saatiyle kendiniz hesaplamayın.

`POST /stock/product-requests/check`: gövdesi yeni taleple aynıdır, **kayıt açmaz**. Sepet değiştikçe (gecikmeli) çağırın.

```json
{ "ok": false, "mode": "WARN", "neededDate": "2027-03-04", "amount": 42000, "minAmount": 50000, "currency": "TRY", "unpricedCount": 0,
  "violations": [{ "code": "MIN_AMOUNT", "blocking": false, "minAmount": 50000, "amount": 42000, "unpricedCount": 0, "currency": "TRY",
    "message": "Talebin tutarı 420,00 TL; en düşük tutar 500,00 TL." }] }
```

`amount: null`: kişi maliyet görmüyor. `neededDate`: gün yazılmadıysa konacak ilk uygun gün.

| `code` | Alanlar |
|---|---|
| `DELIVERY_DAY` | `neededDate`, `nextDate` |
| `CUTOFF` | `neededDate`, `cutoffAt`, `cutoffLocal` (`2027-03-03 17:00`), `nextDate` |
| `MIN_AMOUNT` | `minAmount`, `amount`, `unpricedCount`, `currency` |
| `PACK` | `productId`, `productName`, `quantity`, `unit`, `packQuantity`, `packUnit`, `suggestedQuantity` (satırın birimiyle, yukarı) |

Hepsinde `blocking` ve hazır cümle `message` vardır. `nextDate` ve `suggestedQuantity` için tek dokunuşluk düzeltme düğmesi koyun.

`POST /stock/product-requests` ve `PUT /stock/product-requests/:id` yeni alanı `confirmRules`:

- `false` gönderin: uyarı varsa `409 REQUEST_RULES`, kayıt açılmaz. Cümleleri gösterip "Yine de gönder" ile `true` gönderin.
- `true`: uyarıyla kaydeder; uyarılar talepte kalır.
- Gönderilmezse (eski ekran) sormadan kaydeder.
- Engelleyen ihlalde her zaman `409 REQUEST_RULE_BLOCKED`; onay düğmesi göstermeyin.
- Düzeltmede kural yeniden ölçülür: son saat geçtikten sonra engelleyen kural, yalnız notu değişen talebi de durdurur; yeni gün seçtirin.

```json
{ "statusCode": 409, "code": "REQUEST_RULE_BLOCKED", "message": "Talep sipariş kurallarına uymuyor. …", "violations": [ … ] }
```

`neededDate` bugünden en çok bir yıl uzak olabilir (`400`).

Liste satırında `ruleWarningCount`, ayrıntıda `ruleWarnings` (yukarıdaki biçimde) vardır; onaylayan görsün.

### Fiyat ve toplam

Bayrak: `catalog` yanıtının kökünde `pricesCurrency` anahtarı varsa sunucu fiyat verir. Fiyat, talep bugün sevk edilse transfere yazılacak fiyattır (depo çiftinin kuralı, kartın şube fiyatı ve indirimi, son maliyet); saklanmaz. İki şubeden birinde stok maliyetini göremeyene (`STOCK_VIEW` ya da `STOCK_MANAGE`) bütün alanlar `null` gelir: sütunu göstermeyin, "0,00" yazmayın.

| Nerede | Alanlar |
|---|---|
| `catalog?…&warehouseId=` ürünü | `unitPrice` (ürünün `unitId` birimiyle), `exactUnitPrice` (kuruşun küsuratı varsa), `discountBp` |
| `check` kökü | `pricing: { currency, total, unpricedCount, lines: [{ productId, unitPrice, exactUnitPrice, discountBp, lineTotal }] }`; satırlar gönderilen sırayla |
| Talep ayrıntısı | kökte `pricing: { currency, total, unpricedCount }`, satırda `unitPrice`, `exactUnitPrice`, `discountBp`, `lineTotal` |

- Toplamı ekranda hesaplamayın. `unpricedCount` sıfırdan büyükse toplamın yanında "N ürünün fiyatı bilinmiyor" yazın; hiçbirinin fiyatı yoksa `total` `null` gelir.
- Ayrıntıda onay bekleyende istenen, onaylıda henüz gitmemiş miktar fiyatlanır. Sevk edilmiş ya da kapanmış talepte `pricing` `null` gelir: geçerli tutar transferdedir.
- `amount` değişmedi: yalnız en düşük tutar kuralı içindir ve son maliyetle ölçülür. Ekranda toplam olarak `pricing.total` gösterin.

## 3. Onayda kalan stok

`GET /stock/product-requests/:id` satırlarında (stok birimiyle; `available` eskiden de vardı):

| Alan | Anlamı |
|---|---|
| `available` | Tedarik deposunda şu an olan |
| `stockAfter` | Bu talep gidince kalacak. Eksi olabilir: kırmızı gösterin. Kapanmış talepte `null` |
| `reserved` | Aynı depodan onaylanıp henüz gitmemiş öteki talepler. Yalnız tedarik eden görür, ötekine `null` |
| `stockAfterReserved` | İkisi de çıkınca kalacak |
| `stockRatio` | Satır biriminin stok birimi karşılığı |

Onaylanan miktar formda değiştikçe: `kalan = stockAfter + (istenen − yazılan) × stockRatio`. Aynı ürün birden çok satırdaysa `stockAfter` ürünün bütün satırlarını sayar.

## 4. Eksiği sonraki sevkiyata bırakmak

**Onayda**: `POST /stock/product-requests/:id/approve` gövdesine `deferShortage: true`. Düşürülen miktarların toplamı sevke hazır tek taslak olur. Miktar düşürülmediyse taslak açılmaz.

```json
{ "lines": [{ "lineId": "…", "approvedQuantity": 6 }], "deferShortage": true }
```

**Teslimde**: `POST /stock/transfers/:id/receive` gövdesinde `shortageAction: "NEXT_SHIPMENT"` (öteki değerler `RETURN_TO_SOURCE`, `WRITE_OFF`). Eksik kaynak depoya döner ve taslak olur; yanıtta `shortageAction` `RETURN_TO_SOURCE`, `nextShipment` dolu gelir. Seçim transferin tamamınadır, satır başına değildir.

Taslak, `APPROVED` durumunda yeni bir ürün talebidir: stoğa dokunmaz, listede görünür ve öteki talepler gibi `POST /stock/product-requests/ship` ile gönderilir. Aynı onaydan ya da teslimden tek taslak açılır; çift basışta ikinci teslim `409` alır.

Talep ayrıntısında `nextShipment` ve `carriedFrom`, transfer ayrıntısında `nextShipment`:

```json
"nextShipment": { "id": "…", "documentNo": "TLP-20270304-002", "status": "APPROVED" },
"carriedFrom": { "type": "TRANSFER", "id": "…", "documentNo": "TRF-20270304-001" }
```

`type`: `REQUEST` ya da `TRANSFER`. İkisi de yoksa `null`.

Onay ya da teslim geri alınınca bekleyen taslak kendiliğinden kapanır; taslağın kendi eksiği de bırakıldıysa ondan açılan taslaklar da kapanır. Bunlardan biri sevk edildiyse ya da başka taleple birleştirildiyse geri alma `409 NEXT_SHIPMENT_USED` döner; `requestId` engelleyen taleptir, kişiyi ona götürün. Kaynak ya da hedef depo arşivdeyse `NEXT_SHIPMENT` `409` alır.

## 5. Birleşen birimler

Birleştirmede ve sevkte aynı ürün tek satırdır: 500 g + 1 kg = 1,5 kg. Toplam, satırlardaki en büyük birimle yazılır; o birimde yuvarlanacaksa küçüğüyle. Notlar ` · ` ile birleşir, istenen günlerin en erkeni kalır. Ekranda iş yoktur.

## 6. Arşiv

`POST /stock/product-requests/archive` ve `/unarchive`, gövde `{ "ids": ["…"] }` (en çok 100), yanıt `200 { "ids": […], "archived": true }`. Talep eden de tedarik eden de yapabilir. Yalnız teslim alınmış, reddedilmiş ya da geri çekilmiş talep arşivlenir; biri açıksa hiçbiri değişmez (`409`, `message` belge numarasını söyler). Düğmeleri `can.archive` ve `can.unarchive` ile gösterin.

Arşivdeki talep listede ve dosyada görünmez, silinmez: `GET /stock/product-requests?archived=true` yalnız arşivdekileri verir (tarih aralığı yine geçerlidir). Satırda `archivedAt`, `archivedByName`. Arşiv iki tarafın ortak görünümüdür. Reddi geri alınan ya da teslimi iptal edilen talep arşivden kendiliğinden çıkar.
