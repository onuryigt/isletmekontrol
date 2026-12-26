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
- Bağlantı yokken kullanılamaz.

## `POST /pos/waste/:ticketId/undo`

`{ "clientOpId": "uuid" }`. Giren kişi 30 dakika içinde (`undoUntil`) geri alır. Hatalar: 403 `POS_UNDO_NOT_YOURS`, 409 `POS_UNDO_EXPIRED`, 400 `POS_UNDO_INVALID`.

## Nasıl kaydolur

Arkada numaralı, sıfır tutarlı ve kapalı bir adisyon oluşur; sebebi "Adisyonsuz zayi"dir. Ciroya girmez, mutfağa gitmez. Stok zayi listesi, işlem günlüğü ve gün sonundaki zayi toplamı bu kayıttan beslenir. İptal edilen adisyon sayısında bir adet, sıfır tutarla görünür.
