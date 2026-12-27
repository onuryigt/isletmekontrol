# Uygulamada kuponlarım: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Göç: `20270301279900_uygulama_kuponu`. Yetenek bayrağı: `GET /mobile-app/home` → `features.coupons: true`.

Müşteri, basılı ya da gönderilmiş tek kullanımlık kodu (ücretsiz ürün ya da indirim) uygulamaya ekler. Kod "Kuponlarım" listesinde durur, kasada gösterilir. Kasada bugünkü "Kupon" girişiyle kullanılır; kasa ekranında değişiklik gerekmez.

## Uçlar (`x-member-session`)

| Uç | İş |
|---|---|
| `GET /mobile-app/coupons` | Üyenin kodları, en son eklenen üstte, en çok 50 |
| `POST /mobile-app/coupons` `{ "code": "abcde 23456" }` | Kodu ekler; büyük-küçük harf, boşluk ve tire önemsizdir |

Ekleme `{ "coupon": {…} }` döner. Kod zaten bu üyedeyse aynı yanıt `duplicate: true` ile gelir; yanıtı kaybolan istek olduğu gibi yinelenir.

```json
{
  "id": "…", "code": "ABCDE-23456", "name": "Kahve bizden", "description": "Bir kahve", "freeItem": true, "status": "AVAILABLE",
  "startsAt": null, "endsAt": "2027-02-01T20:59:59.000Z", "weekdays": [], "dailyStart": null, "dailyEnd": null, "branches": [], "claimedAt": "…"
}
```

- `status`: `AVAILABLE` (kasada gösterilebilir), `RESERVED` (şu anda bir adisyonda), `USED`, `CANCELLED` (işletme iptal etti), `EXPIRED` (kampanya bitti ya da kapandı). Kodu yalnız `AVAILABLE` ve `RESERVED` iken büyük gösterin.
- `branches` boşsa bütün şubelerde geçer. `weekdays` 1 = Pazartesi; boşsa her gün.
- Kod kasada QR ya da barkod olarak okutulabilir: içerik `code` metnidir.

| Kod | Ekranda |
|---|---|
| `404 APP_COUPON_NOT_FOUND` | Kod yanlış |
| `409 APP_COUPON_USED` | Kullanılmış, iptal edilmiş, başka hesapta ya da başka üyeye özel; hangisi olduğu söylenmez |
| `409 APP_COUPON_ENDED` | Kampanya bitmiş |
| `400 APP_COUPON_SHARED` | Herkese açık kod; kasada söylenir |
| `403` | Kart incelemede |
| `429 POS_COUPON_LOCKED` | On yanlış denemeden sonra 10 dakika beklenir |

Kodu eklemek hakkı kullanmaz. Kod kâğıtta da duruyorsa kasada ilk kullanan alır.

## Panel

`GET /pos/ops/promotions/:id/coupons` satırında `claimedAt`: kod uygulamaya eklendiyse an, yoksa `null`. Kimin eklediği dönmez.
