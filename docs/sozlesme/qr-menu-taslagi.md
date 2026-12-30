# QR menü taslağı: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Bugünkü ekran değişmeden çalışır: `POST /pos/delivery/:branchId/menu` eskisi gibi hemen yayına yazar. Yeni ekran içeriği taslakta düzenler, tek düğmeyle yayımlar.

Bayrak: `GET /pos/delivery/:branchId` yanıtında `acceptsMenuDraft: true`.

Uçlar `POS_MANAGE` ister: başka hesabın şubesi `404`, yetkisiz şube `403`.

## Ne taslağa girer

Misafirin gördüğü içerik: `products` (gizleme, sıra, etiket metni, açıklama, saatler, kanala özel ad ve görsel dahil), `color`, `theme`, `logo`, `cover`, `slides`, `wifi`, `wifiQr`, `social`, `instagram`, `facebook`, `website`, `reviews`, `showRequestPrice`, `suggestions`, `foreignPrices`, `priceSource`.

İşletim anahtarları taslağa girmez ve gönderilirse `400` döner: `published`, `orders`, `calls`, `gps`, `direct`, `kiosk`, `requireName`, `validateProductRequest`, `start`, `end`. Bunlar bugünkü uçtan hemen geçer; o uca `live` içeriğini gönderin, taslağı değil.

Ürünün katalogdaki adı ve fiyatı da taslağın dışındadır; fiyat için katalogdaki fiyat sürümleri kullanılır. Ürünler kioskla ve uygulamayla ortaktır: yayımlama üçünü birden değiştirir.

## Uçlar

Kök: `/pos/delivery/:branchId/qr-menu`

| Uç | Gövde | İş |
|---|---|---|
| `GET /draft` | | Yayındaki içerik, açık taslak, son 20 yayın |
| `PUT /draft` | `{ "revision": 3, "content": { … } }` | Taslağı bütün olarak yazar; açık taslak yoksa `revision: null` |
| `DELETE /draft` | | Taslağı siler |
| `GET /draft/preview?channel=QR&view=` | | Misafir menüsünün taslakla görüneceği yanıt (`GET /pos/qr` biçiminde). `channel`: `QR` ya da `APP`; `view`: menü görünümü. Menü yayında değilken de çalışır, sipariş anahtarı taşımaz |
| `POST /draft/publish` | `{ "revision": 3, "force": false }` | Tek işlemde yayımlar |
| `POST /draft/undo` | `{ "id": "…", "force": false }` | En son yayını geri alır |

`GET /draft` (yayımlama ve geri alma da bunu döner):

```json
{
  "live": { "color": "#167461", "theme": "LIGHT", "products": [] },
  "draft": {
    "revision": 3, "content": { "color": "#112233", "theme": "LIGHT", "products": [] },
    "changes": { "fields": ["color"], "itemIds": ["…"] },
    "stale": false, "updatedAt": "2027-03-01T10:00:00.000Z", "updatedByName": "Ayşe"
  },
  "history": [{ "id": "…", "status": "PUBLISHED", "publishedAt": "…", "publishedByName": "Ayşe", "undoneAt": null, "undoneByName": null, "canUndo": true }]
}
```

`PUT /draft` yalnız `draft` nesnesini döner. `changes` ekranda "3 ürün, renk değişti" özetini yazmak içindir.

- Geri alınan yayının içeriği taslak olur; açık taslak varsa ona dokunulmaz. Geri aldıktan sonra bir önceki yayın da geri alınabilir.
- `revision` ilk değeri 1 olmayan bir sayıdır; ekran onu üretmez, son okuduğunu olduğu gibi geri yollar. Taslak silinip yeniden açılınca sürüm değişir.
- Satışa kapatılmış ya da arşivlenmiş ürünün kayıtlı satırı `live` ve `content` içinde kalabilir. Olduğu gibi geri yollayın: misafire görünmez, ürün yeniden açılınca gizliliği ve sırası korunur.
- Yayın geçmişi yalnız içeriği geri getirir, işletim anahtarlarını değiştirmez.

## Hatalar

| Kod | Durum | Ekran |
|---|---|---|
| `409 QR_DRAFT_CHANGED` | Taslak başka ekranda değişti | Yenileyin, kullanıcının değişikliğini yeniden uygulatın |
| `409 QR_MENU_CHANGED` | Taslak açıldıktan (ya da yayımlandıktan) sonra yayındaki içerik değişti; `stale: true` bunu önceden bildirir | Onay sorun, kabul edilirse `force: true` |
| `409 QR_PUBLISH_NOT_LAST` | Yalnız son yayın geri alınır | Listeyi yenileyin |
| `404` | Yayımlanacak taslak yok | Listeyi yenileyin |
| `400` | Bilinmeyen ürün, başka hesabın görseli, eksik ya da fazla alan | İletiyi gösterin |
