# Adisyonsuz zayi: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Kırılan ya da dökülen ürün, adisyon açmadan kasadan girilir.

## `POST /pos/waste`

```json
{ "clientOpId": "uuid", "items": [{ "menuItemId": "uuid", "quantity": 2, "options": [], "components": [], "note": null }],
  "reason": "Kırılma ya da dökülme", "reasonNote": null, "approval": { "membershipId": "uuid", "pin": "0000" } }
```

- En çok 40 ürün. Seçenek ve menü bileşeni adisyona eklemedeki gibidir; açık fiyatlı üründe `unitPrice` (kuruş) istenir.
- Sebepler `GET /pos/terminal/ops` içindeki `reasons.WASTE` listesidir.
- Yanıt: `{ "ticketId", "number", "count", "amount", "undoUntil", "duplicate" }`. Aynı `clientOpId` ikinci kez yazılmaz.
- Onay kuralı adisyondaki zayiyle aynıdır: 403 `POS_APPROVAL_REQUIRED`, ardından `approval` ile yeniden gönderilir. Bu uçta uzaktan onay yoktur, yalnız kasada PIN.
- Tükendi işaretli, günlük sınırı dolmuş ya da satış saati dışındaki ürün de girilir. Kalan adet 0'ın altına inmez; geri alınca düştüğü kadar döner.
- Bağlantı yokken kullanılamaz.

## `POST /pos/waste/:ticketId/undo`

`{ "clientOpId": "uuid" }`. Giren kişi 30 dakika içinde (`undoUntil`) geri alır. Geri alınan zayi gün sonunda, onay özetlerinde ve rol sınırında sayılmaz; işlem günlüğünde geri alındığıyla durur. Hatalar: 403 `POS_UNDO_NOT_YOURS`, 409 `POS_UNDO_EXPIRED`, 400 `POS_UNDO_INVALID`.

## Nasıl kaydolur

Arkada numaralı, sıfır tutarlı ve kapalı bir adisyon oluşur; sebebi "Adisyonsuz zayi"dir. Ciroya girmez, mutfağa gitmez. Stok zayi listesi, işlem günlüğü ve gün sonundaki zayi toplamı bu kayıttan beslenir. İptal edilen adisyon sayısında bir adet, sıfır tutarla görünür.
