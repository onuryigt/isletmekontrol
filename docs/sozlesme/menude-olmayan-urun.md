# Menüde olmayan ürün: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Varsayılan kapalıdır.

- Ayar: satış ekranı ayarlarında `customItems` (işletme, profil ya da terminal). Kapalıysa düğme gösterilmez; istek 403 `POS_CUSTOM_ITEM_OFF` alır.
- Ekleme: `POST /pos/tickets/:id/commands`

```json
{ "type": "ADD_ITEM", "customItem": { "name": "Doğum günü pastası", "price": 45000, "taxRateBp": 1000 }, "quantity": 1, "note": null }
```

- `price` kuruş ve KDV dahildir, en az 1. `taxRateBp` zorunludur (1000 = %10); ekran kasiyere oranı seçtirir.
- `menuItemId`, `barcode`, seçenek ve `unitPrice` birlikte gönderilmez (400 `POS_COMMAND_INVALID`).
- Yanıt öbür eklemeler gibidir (`addedLineIds`). Satırda `menuItemId` boştur. Her giriş ayrı kalemdir.
- Adet, not, ikram, iptal, zayi, indirim ve ödeme öbür kalemlerle aynıdır; seçimi `UPDATE_LINE` ile değişmez.
- Mutfakta varsayılan istasyona gider. Stoktan düşmez. Raporda yazılan adla ve "Menü dışı ürün" kategorisiyle görünür.
