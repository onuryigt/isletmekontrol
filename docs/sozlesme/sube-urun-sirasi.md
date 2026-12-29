# Şubeye özel ürün sırası: ekran sözleşmesi

Panel ekranı: Satış kataloğu, "Şube sırası" sekmesi. Göç: `20270301279700_sube_urun_sirasi`. Şube sıra kaydetmedikçe hiçbir ekranda değişiklik olmaz.

Bayrak: `GET /pos/menu` yanıtında `branchItemOrder: true` varsa uçlar açıktır.

## Kurallar

- Şube, bir kategorinin ürünlerini kendi sırasına dizer. Kategorilerin sırası ve öteki şubeler değişmez.
- Şubenin sırası kasa paketinde, kasa önizlemesinde, tükendi listesinde, QR, kiosk ve uygulama menüsünde, basılı menüde geçer. QR ayarında ürüne elle verilen sıra (`rank`) QR'da önce gelir.
- `items` dizisi hazır sıralı gelir. `sortOrder` da şubeye göredir; ekran yeniden sıralamasın.
- Sonradan eklenen ürün, şubenin listesinin sonunda görünür. Arşivlenen ya da başka kategoriye taşınan ürün listeden düşer.
- `GET /pos/menu` ve raporlar işletmenin sırasını göstermeye devam eder.
- Şube kopyalanırken `PRICES` seçiliyse sıra da taşınır (`copied.itemOrders`: sıralı kategori sayısı).

## Uçlar (panel, `POS_MANAGE`; şubede yetki yeter)

| Uç | Gövde |
| --- | --- |
| `GET /pos-admin/branch-item-order?branchId=…` | |
| `PUT /pos-admin/branch-item-order` | `{ "branchId", "categoryId", "itemIds": ["…"] }` |

`categoryId: null` kategorisiz ürünlerdir; alan zorunludur. `itemIds` kategorinin tam dizilişidir, en çok 2.000 ürün; `[]` işletmenin sırasına döndürür.

İki uç da aynı yanıtı verir: `{ "categories": [{ "categoryId", "itemIds" }] }`. Yalnız şubenin kendi sırası olan kategoriler gelir; `itemIds` kategorinin bugünkü bütün ürünlerini şubenin sırasıyla taşır.

| Kod | Ne zaman |
| --- | --- |
| `400 POS_ITEM_ORDER_INVALID` | Listede o kategoride olmayan ya da arşivlenmiş ürün var |
| `404 POS_CATEGORY_NOT_FOUND` | Kategori bu işletmede yok ya da arşivli |

## Şubenin favorileri

Bayrak: `GET /pos/menu` yanıtında `branchFavorites: true`. Göç: `20270301282000_sube_favorileri`. Şube seçim yapmadıkça ürünün işletmedeki `favorite` değeri geçer.

| Uç | Gövde |
| --- | --- |
| `GET /pos-admin/branch-favorites?branchId=…` | |
| `PUT /pos-admin/branch-favorites` | `{ "branchId", "itemId", "favorite": true }` |

İki uç da `{ "favorites": [{ "itemId", "favorite" }] }` verir: yalnız işletmeden ayrılan seçimler. İşletmeyle aynı değer yazılınca ayrı kayıt kalkar; ürün sonradan merkezde değişirse şube onu izler.

- Kasa paketindeki `items[].favorite` şubenin geçerli değeridir; kasa ekranında iş yoktur.
- `GET /pos/menu` işletmenin değerini göstermeye devam eder.
- Şube kopyalanırken `PRICES` seçiliyse taşınır (`copied.favorites`).
- Ürün bu işletmede yoksa ya da arşivliyse `404 POS_ITEM_NOT_FOUND`.
