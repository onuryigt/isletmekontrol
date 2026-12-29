# Üründe işletmenin kendi ek alanları: ekran sözleşmesi

Karşılanan eksik: simpra-urun-stok-25. Panel ekranı: Satış kataloğu, "Ek alanlar" sekmesi ve ürün penceresi. Göç: `20270301281200_urun_ozel_alanlari`.

İşletme ürüne kendi alanını açar (tedarikçi kodu, raf ömrü, sözleşme bitişi, depo rafı). Alanlar yalnız panelde görünür; kasaya, fişe ve misafir menüsüne gitmez. Bayrak: `GET /pos/menu` yanıtında `itemFields` dizisi varsa sunucu destekler.

| Uç | İş |
|---|---|
| `GET /pos/item-fields?businessId=` | `{ canEdit, limit, kinds, fields: [{ id, name, kind, options, sortOrder, archived, itemCount }] }` |
| `POST /pos/item-fields` | `{ businessId, name, kind, options? }`, `201` |
| `PATCH /pos/item-fields/:id` | `name`, `options`, `archived`; tür sonradan değişmez |
| `PUT /pos/item-fields/order` | `{ businessId, ids }` |
| `POST /pos/menu/items`, `PATCH /pos/menu/items/:id` | `fields: { "<alan>": "değer" }` |

- Hepsi `POS_MANAGE` ister; alan açma ve düzeltme işletmenin tamamında yetki ister (`canEdit`).
- `kind`: `TEXT` (en çok 500 karakter), `NUMBER` (virgül ya da nokta; noktalı saklanır), `DATE` (`YYYY-AA-GG`), `CHOICE` (`options`, en çok 50 seçenek).
- `fields` yazarken yalnız gönderilen alan değişir; boş metin ya da `null` siler. Okurken her ürün satırında `fields` gelir, boş alan yer almaz.
- İşletmede en çok 30 açık alan. Arşivlenen alanın değerleri saklanır, geri alınınca döner.
- Seçenek listesinden çıkarılan değer onu taşıyan üründe durur; yeniden seçilemez.

| Kod | Durum |
|---|---|
| 400 `POS_FIELD_INVALID` | Değer türe uymuyor, alan kapalı ya da seçenek listesi hatalı |
| 400 `POS_FIELD_LIMIT` | 30 alan sınırı |
| 409 `POS_FIELD_EXISTS` | Bu adda açık alan var |
