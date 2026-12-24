# QR menü, kiosk ve uygulama menüsünün içeriği: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Bugünkü ekran değişmeden çalışır: yeni alanların hepsi isteğe bağlıdır, göndermeyen ekran kayıtlı değeri bozmaz, değer yoksa misafir yanıtında yeni alan görünmez. Tutarlar kuruştur.

Bütün yönetim uçları `POS_MANAGE` ister: başka hesabın şubesi `404`, yetkisiz şube `403` döner. `GET /pos/delivery/:branchId` yanıtındaki bayrak yoksa ilgili bölümü göstermeyin.

## Fiyat kaynağı

Bayrak: `GET /pos/delivery/:branchId` yanıtında `priceSources` (seçenek listesi).

| Uç | Alan |
|---|---|
| `POST /pos/delivery/:branchId/menu` | `priceSource`: QR menünün kaynağı |
| `PUT /pos/delivery/:branchId/kiosk` | `priceSource`: kioskun kaynağı; `null` ise QR menününki |

Seçenekler: `QR_ORDER` QR kanal fiyatı (varsayılan), `BRANCH` şube fiyatı, `DINE_IN` masa, `TAKEAWAY` gel-al, `DELIVERY` paket kanalının fiyatı. O kanala fiyat yazılmamış ürün şube fiyatından satılır. `null` varsayılana döner, tanınmayan değer `400`.

Seçilen kaynak menüde, sepet hesabında, adisyonda, kiosk slaytındaki ürün kartında ve basılı menüde aynıdır.
