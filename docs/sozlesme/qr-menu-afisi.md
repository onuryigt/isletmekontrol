# QR menü afişi

Şube ya da işletme slaytı (`/pos/slides`) `screen: "QR"` ile QR menünün üstünde afiş olarak gösterilir. Göç: `20270301283700_qr_menu_afisi`.

- **Panel:** Satış ekranı, Müşteri ekranı ve slaytlar. `GET /pos/slides` yanıtındaki `screens` listesinde `QR` yoksa sunucu eskidir; seçeneği göstermeyin.
- Görsel (en çok 2 MB; 5:3 oran önerilir, farklı oran kesilmeden sığdırılır) ya da ürün kartı olur. Video `400 POS_SLIDE_TYPE`. Başlangıç, bitiş, şube, sıra ve arşiv öteki slaytlarla aynıdır.
- `BOTH` yalnız müşteri ekranı ile kiosktur; QR menüye çıkmaz.
- **Misafir:** `GET /pos/qr` yanıtında, afiş varsa `banners` (sırayla, en çok 5): `{ id, title, url }` görsel, `{ id, title, itemId }` ürün afişi. Ürünün adı, görseli ve fiyatı aynı yanıtın `items` listesindendir. Tükenen, saati dışında ya da o menüde olmayan ürünün afişi gelmez.
- Üye uygulamasının gel-al menüsüne ve kioska gelmez.
