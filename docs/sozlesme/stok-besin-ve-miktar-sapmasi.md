# Stok kartında besin değeri ve miktar sapma sınırı: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Göç: `20270301280600_stok_besin_miktar_sapma`. **Bayrak:** ürün kartı yanıtında `quantityDeviationPct` anahtarı varsa alanlar gönderilebilir.

## Ürün kartı

`POST /stock/products`, `PATCH /stock/products/:id`. Alan gönderilmezse değişmez, `null` boşaltır.

| Alan | Değer | Anlamı |
| --- | --- | --- |
| `quantityDeviationPct` | 0-500 ya da `null` | Teslimde siparişten fazla gelen miktarın sınırı, yüzde. `null`: sorulmaz. `0`: her fazlası sorulur (fiyat sınırındaki 0'dan farklıdır). |
| `nutrition` | `{ energyKcal, fat, saturatedFat, carbs, sugar, fiber, protein, salt }` | Enerji kcal, ötekiler gram, en çok 2 ondalık. Verilen nesne eskisinin yerine geçer. |

- Yanıtta `nutritionBasis` ölçüyü söyler: `100 g`, `100 ml` ya da `1 adet`. Uzunlukla ölçülen üründe boştur, değer kabul edilmez. Alanın yanında bu ölçüyü gösterin.
- Boş alan "bilinmiyor", `0` "içermiyor" demektir. Bardak ve peçete gibi yenmeyen malzemeye 0 yazılırsa reçetede eksik görünmez.
- Stok birimi tartılandan ölçülene (kg → lt) geçerse eski değer boşalır.

## Reçete

`GET /stock/recipes/:id` yanıtında `nutrition` (hiç değer yoksa `null`):

```json
{ "per": "PORTION", "unit": null, "values": { "energyKcal": 545, "protein": 37.5 }, "complete": false,
  "missing": [{ "productId": "…", "name": "Tuz", "fields": ["energyKcal"] }], "menuItem": { "id": "…", "calories": 500 } }
```

- Yarı mamulde `per: "UNIT"` ve `unit` stok birimidir (1 kg için).
- Fire sayılmaz. Zorunlu grupta varsayılan seçenek sayılır. Yarı mamul reçetesinden açılır; kartına değer yazılmışsa o geçer.
- `complete: false` ise toplam eksiktir: "en az" diye gösterin ve `missing` listesini verin. Pişirme kaybı hesaba girmez; "tahmini" yazın.
- `menuItem.calories` menüdeki bugünkü değerdir. Ekran farkı gösterip kişi isterse `PATCH /pos/menu/items/:id { "calories": 545 }` gönderebilir; sunucu menüyü kendiliğinden değiştirmez.

## Teslim

`POST /purchasing/orders/:id/receipts`: sınırı aşan fazla varsa hiçbir şey yazılmaz, `409 QUANTITY_DEVIATION`:

```json
{ "code": "QUANTITY_DEVIATION", "message": "…", "deviations": [{ "orderLineId": "…", "productId": "…", "name": "Şeker", "unit": "kg", "ordered": 10, "received": 11.5, "excess": 1.5, "changePct": 15, "threshold": 10 }] }
```

- `received` siparişin bütün teslimlerinin toplamıdır. Kişi onaylayınca aynı gövde `confirmQuantityDeviation: true` ile gider.
- Eksik teslim sorulmaz; sipariş zaten kısmi teslim olarak açık kalır.
- Aynı teslimde fiyat sapması da varsa önce bu, onaylanınca `PRICE_DEVIATION` sorulur; ikinci istekte iki onay birlikte gönderilir.
