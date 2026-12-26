# Menüde olmayan ürün: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Varsayılan kapalıdır.

- Ayar: satış ekranı ayarlarında `customItems` (işletme, profil ya da terminal). Kapalıysa düğme gösterilmez; istek 403 `POS_CUSTOM_ITEM_OFF` alır.
- Ekleme: `POST /pos/tickets/:id/commands`

```json
{ "type": "ADD_ITEM", "customItem": { "name": "Doğum günü pastası", "price": 45000, "taxRateBp": 1000 }, "quantity": 1, "note": null }
```

- `price` kuruş ve KDV dahildir, en az 1. `taxRateBp` zorunludur (1000 = %10); ekran kasiyere oranı seçtirir. Kabul edilen oranlar: %0, %1, %10, %20, KDV gruplarının ve menü ürünlerinin oranları; başkası 400 `POS_TAX_RATE_INVALID`.
- `name` 1-60 karakterdir; satır sonu ve görünmeyen işaretler sunucuda temizlenir; birleşik emoji ve Farsça yazımındaki birleştiriciler kalır.
- Bir satır en çok 1.000.000 ₺ olur (adet × fiyat); aşan ekleme, adet artışı ve fiyat artışı 400 `POS_AMOUNT_TOO_LARGE` alır. Menü ürünlerinde aynı kod yalnız sığmayan tutarda döner.
- Kesintide eklenen ürün, ayar sonradan kapatılsa da işlenir. Kuyruktaki istek satış anını `clientAt` ile gönderir; satış kapanıştan önceyse kabul edilir, değilse 403 `POS_CUSTOM_ITEM_OFF`.
- Yazarkasada aynı KDV oranındaki departmana yazılır; o oranda departman yoksa fiş gönderilirken 422 `FISCAL_DEPARTMENT`.
- `menuItemId`, `barcode`, seçenek ve `unitPrice` birlikte gönderilmez (400 `POS_COMMAND_INVALID`).
- Yanıt öbür eklemeler gibidir (`addedLineIds`). Satırda `menuItemId` boştur. Her giriş ayrı kalemdir.
- Adet, not, ikram, iptal, zayi, indirim ve ödeme öbür kalemlerle aynıdır; seçimi `UPDATE_LINE` ile değişmez.
- Mutfakta varsayılan istasyona gider. Stoktan düşmez. Raporda yazılan adla ve "Menü dışı ürün" kategorisiyle görünür.
