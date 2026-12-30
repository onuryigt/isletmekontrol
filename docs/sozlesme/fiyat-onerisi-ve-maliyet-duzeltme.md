# Hedef marjdan fiyat önerisi ve elle maliyetin iptali: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Bugünkü ekran aynen çalışır. Tutarlar kuruştur; `unitCost` ve `lastCost` stok birimi başına kuruştur ve ondalıklı olabilir.

**Yetenek bayrakları:** `GET /stock/costs` yanıtında `priceSuggestion: true` ve `profitBase: "NET"`; `GET /stock/products/:id/costs` yanıtında `manualCancel: true`. Bayrak yoksa sunucu eskidir: `targetMargin` göndermeyin, iptal düğmesini göstermeyin.

## 1. Kâr oranında tek kural

Kâr, marj ve maliyet üzerine kâr artık her yerde **KDV hariç** satış fiyatından hesaplanır (menü kataloğu ve satış raporuyla aynı): `netPrice = salePrice - KDV`, `grossProfit = netPrice - cost`, `margin = grossProfit / netPrice`.

`GET /stock/costs`, `GET /stock/costs/:id`, `GET /stock/recipes/:id` (`cost` içinde kâr alanları, üstte `taxRateBp`) ve `POST /stock/recipes/preview` yanıtlarına `taxRateBp` (on binde) ve `netPrice` eklendi. KDV oranı katalogdaki üründen, yoksa son satıştan gelir. `taxRateBp: null` ise oran bilinmiyordur, KDV ayrılamamıştır: "KDV oranı bilinmiyor" diye gösterin.

**Ekranda düzeltilecek yer:** `apps/web/src/lib/stock2.ts` içindeki `profitOf` kârı KDV dahil fiyattan hesaplar. Kaydetmeden gösterilen kâr için `preview` yanıtındaki `grossProfit` ve `margin` kullanılmalı.

## 2. Fiyat önerisi

`GET /stock/costs?businessId=…&targetMargin=70&roundTo=500`

| Alan | Kural |
|---|---|
| `targetMargin` | %1 ile %95 arası, en çok bir ondalık. KDV hariç fiyat üzerinden hedef marj |
| `roundTo` | 1, 10, 25, 50, 100, 250, 500 ya da 1000 kuruş; öneri bu kata **yukarı** yuvarlanır. Varsayılan 1 |

Aynı iki alan `GET /stock/costs/:id`, `GET /stock/costs/export` (dosyaya "Hedef marj" ve "Önerilen fiyat" sütunları) ve `POST /stock/recipes/preview` gövdesinde de vardır.

`GET /stock/costs/:id?branchId=…`: üstte listedeki `branchCost`, `branchDifference`, `branchPricedIngredients`; satırlarda `branchUnitCost`, `branchCost` ve `branchPriced` (`false`: şube bu malzemeyi almamış, işletmenin fiyatı kullanıldı). Şubenin maliyetini göremeyene 403, başka işletmenin şubesinde 404. Alanlar yoksa sunucu eskidir.

```json
{ "id": "…", "kind": "MENU", "name": "Dana ızgara", "cost": 2500, "incomplete": false,
  "salePrice": 11000, "taxRateBp": 1000, "netPrice": 10000, "grossProfit": 7500, "margin": 75, "markup": 300,
  "suggestedPrice": 13750, "suggestedDifference": 2750, "suggestionBlocked": null }
```

- `suggestedPrice` KDV dahildir. `suggestedDifference` bugünkü fiyata göre farktır; fiyat yoksa `null`. `preview` yanıtında `suggestedDifference` yoktur.
- `suggestedPrice` boşsa neden `suggestionBlocked` içindedir: `COST` maliyeti eksik ya da yok (`missing` malzemeleri sayar), `TAX` KDV oranı bilinmiyor.
- `targetMargin` gönderilmezse ve yarı mamulde bu alanlar hiç gelmez.
- **Sunucu hiçbir fiyatı değiştirmez.** Kişi öneriyi isterse ekran bugünkü fiyat değiştirme uçlarını kullanır.

Okuma `STOCK_VIEW` ya da `STOCK_MANAGE` ister.

## 3. Elle girilen maliyetin iptali

`GET /stock/products/:id/costs` satırlarına eklenen alanlar:

```json
{ "id": "…", "source": "MANUAL", "status": "CANCELLED", "unitCost": 30000, "previousCost": 3000,
  "cancellable": false, "cancelledAt": "2027-03-12T09:20:00.000Z", "cancelledByName": "Onur", "cancelReason": "Yanlış girildi" }
```

İptal düğmesi yalnız `cancellable: true` satırda görünür.

`POST /stock/cost-records/:id/cancel` `{ "reason": "Yanlış girildi" }` (5-300 karakter)

```json
{ "id": "…", "status": "CANCELLED", "alreadyCancelled": false, "reverted": true, "lastCost": 3000, "lastCostAt": "2027-03-07" }
```

- Kayıt silinmez, listede iptal edilmiş olarak kalır.
- `reverted: true`: kartın maliyeti bu kayıttandı, önceki geçerli maliyete döndü; etkilenen reçetelerin maliyet geçmişine de yazıldı. `false`: kartta daha yeni bir maliyet vardı, değişmedi.
- Art arda yanlış girilen kayıtlar hangi sırayla iptal edilirse edilsin kart ilk yanlıştan önceki maliyete döner (açılış ve üretim maliyeti dahil); iptal edilmiş bir maliyete hiç dönmez.
- `lastCost: null`: kartın başka maliyeti yoktu.
- İstek yinelenirse 200 ve `alreadyCancelled: true` döner; ikinci iptal yazılmaz.

Seçilen iki kaydın farkı için ayrı uç yoktur; ekran iki satırın `unitCost` değerlerini çıkarır (ikisi de stok birimindedir).

## Hatalar

| Yanıt | Kod | Neden |
|---|---|---|
| 400 | | Hedef marj ya da yuvarlama sınır dışı; gerekçe kısa |
| 403 | | Yetki yok. İptal, işletmenin tamamını kapsayan `STOCK_MANAGE` ister |
| 404 | | Kayıt ya da reçete bulunamadı |
| 409 | `COST_RECORD_FROM_DOCUMENT` | Maliyet stok girişi, fatura ya da transferden geliyor: belge iptal edilir |
