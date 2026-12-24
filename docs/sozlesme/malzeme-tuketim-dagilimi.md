# Malzeme tüketiminin ürünlere dağılımı ve dönem sütunlu dosya: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Miktarlar malzemenin stok birimindedir, tutarlar kuruştur. İki uç da `STOCK_VIEW` ister (`STOCK_MANAGE` tek başına yetmez) ve yalnız kişinin gördüğü şubeleri kapsar.

**Yetenek bayrağı:** `GET /stock/usage` yanıtında `periodExport: true` (iki ucu da bildirir). Bayrak yoksa sunucu eskidir.

## 1. Dağılım

`GET /stock/products/:id/consumption-breakdown?from=2027-03-01&to=2027-03-31&branchId=…&warehouseId=…`

Bütün alanlar isteğe bağlıdır. Tarih verilmezse son 30 gün, en çok 731 gün.

```json
{
  "product": { "id": "…", "name": "Süt", "code": "SUT", "unit": "lt" },
  "from": "2027-03-01", "to": "2027-03-31",
  "branches": [ { "id": "…", "name": "Merkez" } ], "seesCost": true,
  "total": { "quantity": 0.9833, "value": 3277 },
  "items": [
    { "productKey": "mocha", "name": "Mocha", "recipeId": "…", "via": "RECIPE", "soldQuantity": 4, "receipts": 2, "quantity": 0.5333, "value": 1777, "share": 54.2 },
    { "productKey": "latte", "name": "Latte", "recipeId": "…", "via": "RECIPE", "soldQuantity": 2, "receipts": 3, "quantity": 0.4, "value": 1333, "share": 40.7 }
  ],
  "unmatched": { "quantity": 0.05, "value": 167, "receipts": 1, "share": 5.1 },
  "withoutRecipe": { "count": 1, "quantity": 3, "items": [ { "productKey": "simit", "name": "Simit", "quantity": 3, "receipts": 1 } ] }
}
```

- `items` ile `unmatched` toplamı `total`e, `total` de ürün grafiğindeki (`GET /stock/products/:id/timeline`) `totals.out.sale` değerine eşittir. Zayi, üretim ve sayım farkı bu dağılıma girmez.
- `via: "OPTION"`: malzeme, ayrı satır olarak satılan bir seçenekten düşmüştür.
- `soldQuantity`: malzemeyi düşen fişlerdeki net adet (iade ve başka güne yazılan satış düzeltmesi eksi). Aralık yalnız düzeltmeyi kapsıyorsa adet ve miktar eksi olabilir.
- `unmatched`: fişi silinmiş ya da reçetesi sonradan değişip bu malzemeyi artık kullanmayan ürünlerin düşümü. 0 ise gösterilmez.
- `withoutRecipe`: aynı dönemde satılıp reçetesi olmadığı için hiçbir malzeme düşmeyen ürünler. Malzemeye özgü değildir ve toplama girmez; ayrı bölümde, reçete yazma bağlantısıyla gösterilir. En çok 200 satır gelir, `count` hepsidir.
- `seesCost: false` ise tutarlar `null` gelir.
- Pay bugünkü reçeteden hesaplanır: aynı fişteki iki üründen birinin reçetesi sonradan değiştiyse aralarındaki pay yaklaşıktır, toplam değişmez.

## 2. Dönem sütunlu dosya

`GET /stock/usage/export?businessId=…&from=…&to=…&branchId=…&period=week&measure=actual&format=xlsx`

Süzgeçler `GET /stock/usage` ile aynıdır.

| Alan | Kural |
|---|---|
| `period` | `day` (varsayılan), `week`, `month`, `year` |
| `measure` | Dönem sütunlarında yazan miktar: `actual` gerçek tüketim (varsayılan), `recipe` satıştan düşen, `waste` zayi, `count` sayım farkı |
| `format` | `csv` (varsayılan) ya da `xlsx` |

Her malzeme bir satırdır: kod, ad, birim, dönem sütunları, dört toplam, tüketim maliyeti. Dönem sütunlarının toplamı ekrandaki tablonun aynı alanına eşittir. Hareketi olmayan dönem 0 yazılır. Kenardaki hafta seçilen aralıkla kırpılır ("2027-03-03 / 2027-03-07"). Son satırda yalnız tutar toplanır; birimleri farklı miktarlar toplanmaz.

## Hatalar

| Yanıt | Neden |
|---|---|
| 400 | Tarih biçimi, bitiş başlangıçtan önce, 731 günden uzun aralık, listede olmayan `period` ya da `measure` |
| 403 | Yetki yok ya da `branchId` görülen şubelerde değil |
| 404 | Malzeme ya da depo bulunamadı |
