# Faturayı siparişlere satır satır bağlama (ekran sözleşmesi)

Sunucu hazır, ekran yapılmadı. Bir alış faturası birden çok siparişe bölünür; bir sipariş satırı da birden çok faturayla kapanabilir. Bütün faturayı tek siparişe bağlayan bugünkü eşleme (`/purchasing/orders/:id/matches`) aynen çalışır.

**Yetenek bayrağı**: `GET /purchasing/meta` kökünde `acceptsInvoiceLinks: true`. Yoksa bu uçları çağırmayın.

**Yetki**: faturanın ve bağlanan her siparişin şubesinde `STOCK_MANAGE`. Yetkisiz `403`, başka işletmenin kaydı `404`.

## Okuma

`GET /purchasing/invoices/:faturaId/links`

```json
{
  "invoice": { "id": "…", "documentNo": "ABC2027000000001", "documentDate": "2027-03-02", "status": "PENDING", "partyId": "…", "partyName": "Değirmen", "branchId": "…" },
  "revision": "none",
  "wholeMatch": null,
  "lines": [{ "id": "…", "name": "Un çuval", "productId": "…", "productName": "Un", "quantity": 13, "unit": "kg", "linkedQuantity": 0, "remaining": 13, "linkable": true }],
  "links": [{ "id": "…", "invoiceLineId": "…", "orderId": "…", "orderLineId": "…", "orderNo": "S-00012", "quantity": 6, "stockedQuantity": 0, "priceDiffPermille": 25, "note": null, "linkedByName": "Ayşe", "linkedAt": "…" }],
  "hasHiddenLinks": false,
  "orders": [{ "id": "…", "no": "S-00012", "status": "RECEIVED", "orderDate": "2027-03-01", "branch": { "id": "…", "name": "Merkez" },
    "lines": [{ "id": "…", "productId": "…", "productName": "Un", "unit": "kg", "ordered": 6, "received": 6, "linkedToOthers": 0, "available": 6, "unitPrice": 1000 }] }]
}
```

- `lines[].quantity`, `linkedQuantity`, `remaining` ve `links[].quantity` fatura satırının birimindedir. `orders[].lines` miktarları ve `links[].stockedQuantity` stok kartının birimindedir. `unitPrice` kuruş, KDV hariç.
- `linkable: false`: kalem stok kartına bağlı değil; önce faturada kart seçilir.
- `available`: bu satıra hâlâ bağlanabilecek en çok miktar (başka faturalar düşülmüş). Eksikle kapanan siparişte yalnız teslim alınan kadardır.
- `wholeMatch` doluysa fatura bütün olarak eşlidir; satır bağı için önce `DELETE /purchasing/matches/:id`.
- `hasHiddenLinks: true`: fatura kişinin görmediği siparişlere de bağlı; düzenlemeyi kapatın.
- Yalnız faturanın tedarikçisinin, ortak ürünü olan ve bütün eşlemesi olmayan son 100 siparişi gelir.

## Kaydetme

`PUT /purchasing/invoices/:faturaId/links` bağların **tamamını** yazar; gönderilmeyen bağ kalkar. `links: []` hepsini kaldırır.

```json
{ "revision": "none", "note": "Zam geldi", "confirm": false,
  "links": [{ "invoiceLineId": "…", "orderLineId": "…", "quantity": 6 }, { "invoiceLineId": "…", "orderLineId": "…", "quantity": 4 }] }
```

`revision`, `note`, `confirm` isteğe bağlıdır. Yanıt okuma yanıtıdır, ek olarak `stockRewritten` (onaylı faturanın stok girişi yenilendi).

| Durum | `code` | Anlamı |
|---|---|---|
| 400 | `LINK_QUANTITY_EXCEEDED` | `side`: `INVOICE` (`invoiceLineId`) ya da `ORDER` (`orderLineId`); `limit`, `requested` |
| 400 | `DIFF_NOTE_REQUIRED` | Fiyat farkı satın alma ayarındaki sınırı aşıyor; `differences[]` gösterilir, `note` ile yinelenir |
| 409 | `UNLINK_STOCK_WARNING` | Bağsız kalan mal ikinci kez stoğa girebilir; kişi onaylarsa `confirm: true` ile yinelenir |
| 409 | `WHOLE_MATCH_EXISTS` | Fatura ya da sipariş bütün olarak eşli |
| 409 | kodsuz | `revision` eskidi; yeniden okuyun |

## Stok

Mal bir kez girer. Sipariş teslim alındıysa bağlı miktar faturanın onayında stoğa girmez, bağsız kalan girer. Teslim alınmadıysa bağlı miktar onayla girer, sonraki teslim o kadarını atlar. Teslim yanıtındaki `receipt.stockSkipped` yalnız hiçbir şey yazılmadıysa `true` olur.

Teslimin atladığı mal, onu karşılayan fatura siparişten ayrılınca teslim adına stoğa yazılır (teslimin deposu, tarihi ve fiyatıyla). Ayrılma şunlardır: faturanın iptali, onayı kalkmış faturanın silinmesi, satır bağının kaldırılması ya da başka siparişe taşınması, bütün eşlemenin `stock=RELEASE` ile kaldırılması. Yeni istek ya da alan gerekmez.

- İptal yanıtındaki `applied[]` listesinde `key: "STOCK"` ikinci bir satır daha gelebilir.
- Teslim kaydının `stockEntryId` alanı baştan `null` olan teslimde sonradan dolar. Teslim geri alınınca sonradan yazılan giriş de iptal edilir.
- Yalnız onayı kaldırılan (taslağa dönen) fatura siparişe bağlı kalır: mal yeniden onayla döner, araya yazılmaz.
- `DELETE /purchasing/matches/:id?confirm=1&stock=KEEP|RELEASE`: mal faturayla girmiş, teslim atlamışsa da geçerlidir. `KEEP` stoğu değiştirmez ve `stockGuard: true` döner; siparişin kalan teslimi de stoğa yeniden yazılmaz. `RELEASE` teslim alınan malı ayrıca yazar. Bugünkü pencere bu durumda seçimi göstermeyip `KEEP` gönderir; seçim teslim varken her zaman gösterilmelidir.

## Öteki ekranlara etkisi

- `GET /purchasing/orders…` siparişinde `invoiceLinks[]`: `invoiceId`, `documentNo`, `invoiceStatus`, `orderLineId`, `quantity` (stok birimiyle), `unit`, `priceDiffPermille`, `note`, `linkedByName`, `linkedAt`. Bağ varken `can.match` ve `can.cancelReceipt` `false` olur; sipariş "faturasız" süzgecine girmez.
- `PATCH /finance/invoices/:id`: bağlı kalem silinir, miktarı bağlı miktarın altına iner, tedarikçi ya da iade durumu değişirse `409 INVOICE_LINES_LINKED`. Öteki düzeltmelerde bağ korunur.
- `POST /purchasing/orders/:id/matches`: satır bağı varsa `409 LINE_LINKS_EXIST`.
