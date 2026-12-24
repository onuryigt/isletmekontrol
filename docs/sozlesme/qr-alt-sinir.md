# QR menüde en az sepet tutarı: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Bugünkü ekran değişmeden çalışır: hesap yine `400` döner, cümle aynıdır ve sipariş düğmesi kapalı kalır.

Sepet şubenin alt sınırının altındayken hesap ve sipariş uçları sepetin tutarını ve eksik kalan miktarı da döner. Yetenek bayrağı ayrı değildir: hata gövdesinde `code: "QR_MINIMUM"` ve `missing` varsa kullanın; yoksa bugünkü gibi yalnız `message` gösterin.

## Uçlar

| Uç | Alt sınırın altında |
|---|---|
| `POST /pos/qr/quote`, `POST /pos/qr/kiosk/quote` | `400 QR_MINIMUM` |
| `POST /pos/qr/order`, `POST /pos/qr/kiosk/order` | `400 QR_MINIMUM`, sipariş açılmaz |
| `POST /mobile-app/pickup/:branchId/quote` | `200`, bugünkü hesaba `minimum` ve `missing` eklenir |
| `POST /mobile-app/pickup/:branchId/order` | `400 QR_MINIMUM`, sipariş açılmaz |
| Kasada garsonun QR isteğini onaylaması | `400 QR_MINIMUM` |

İstek gövdeleri değişmedi.

## Hata gövdesi

Tutarlar kuruştur; ilk beş alan başarılı hesapla aynıdır.

```json
{
  "statusCode": 400,
  "code": "QR_MINIMUM",
  "message": "Sepet şubenin alt sınırının altında. Sepete ürün ekleyin.",
  "subtotal": 11000,
  "discount": 100,
  "service": 0,
  "total": 10900,
  "amounts": [10000, 900],
  "minimum": 15000,
  "missing": 4100
}
```

- `total`: sepetin indirim sonrası tutarı. `missing`: alt sınıra kalan. `amounts`: satır tutarları, sepet sırasıyla.
- Menüde fiyat gizliyse (`showRequestPrice: false`) tutar alanları gelmez, yalnız `code` ve `message` gelir.
- `message` istek diline çevrilir; ekran kararını `code` ile verin.

## Ekranda

- Hesap `QR_MINIMUM` dönerse satır tutarlarını ve toplamı bugünkü yerinde gösterin; altına "En az sepet tutarı ₺150,00 · ₺41,00 daha ekleyin" yazın. "Yeniden hesapla" düğmesi gerekmez.
- Sipariş düğmesi kapalı kalır; sepet değişince yeniden hesap istenir.
- Gel-al hesabında `missing` varsa aynı satırı gösterin ve sipariş düğmesini kapatın.
