# "Bugün satılan" sayacı: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Göç yok. Şube açmadıkça hiçbir menü yanıtı değişmez.

Bayrak: `GET /pos/delivery/:branchId` yanıtında `acceptsSalesCounter: true` varsa uçlar açıktır.

## Ayar (panel, `POS_MANAGE`; şubede yetki yeter)

`GET` ve `PUT /pos/delivery/:branchId/sales-counter`. Yalnız gönderilen alan değişir, `null` varsayılana döndürür; iki uç aynı yanıtı verir.

| Alan | Değer | Boşsa |
|---|---|---|
| `surfaces` | `QR`, `KIOSK`, `APP`: sayının göründüğü menüler | `[]`: sayaç kapalı |
| `categoryIds` | Yalnız bu kategoriler, alt kategorileriyle; en çok 200 | `[]`: bütün ürünler |
| `minimum` | 1-10.000: bundan az satılan üründe sayı çıkmaz | `10` |

`400 POS_COUNTER_CATEGORY`: kategori bu işletmede yok ya da arşivde.

## Menü

`GET /pos/qr`, `GET /pos/qr/kiosk` ve uygulamanın gel-al menüsünde ürüne `soldToday` (tam sayı) eklenir. Alan yoksa hiçbir şey göstermeyin; sıfır yazmayın.

Sayı gerçek satıştır, elle yazılamaz: şubenin iş günü içinde açık ve ödenmiş adisyonlara tek başına ya da menü olarak eklenen adet. Çıkarılan kalem, iptal edilen adisyon ve menünün içindeki ürün sayılmaz. Kiloyla satılan üründe alan gelmez.
