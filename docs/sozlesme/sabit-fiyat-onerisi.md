# Hep aynı fiyattan satılan açık fiyatlı ürün

Fiyatı satışta sorulan ürün hep aynı fiyattan satılıyorsa panel bunu söyler, tek onayla fiyatı sabitler. Ekran: Satış kataloğu, Ürünler. `GET /pos/menu` yanıtında `steadyPrices: true` varsa çağrılır.

- `GET /pos/menu/steady-prices?businessId=` (`POS_MANAGE`, işletme düzeyinde): `{ days: 60, items: [{ itemId, name, price, sales, days, others }] }`, en çok 10 ürün.
- `POST /pos/menu/steady-prices/keep` `{ businessId, itemId, price }`: bu fiyat bir daha önerilmez, başka fiyata oturursa önerilir. `price: null` geri alır.
- Kabul: `PATCH /pos/menu/items/:id` `{ openPrice: false, price }`.

## Ne zaman önerilir

- Son 60 günde en az 20 satış, 10 ayrı gün, ilk ve son satış arasında en az 21 gün.
- Satışların en az %95'i aynı fiyattan. Her şubenin son satış gününde başka fiyat yazılmamış olmalı.
- Satış yapan her şubede en çok yazılan fiyat aynı olmalı.
- İade, ikram ve menünün içinde satılan pay sayılmaz.

Seçenekli ürün, şubede, fiyat listesinde ya da satış kanalında ayrı fiyatı olan ürün ve ileri tarihli fiyatı bekleyen ürün önerilmez. Fiyat versiyonu açıkken yeni fiyat taslağa düştüğü için yalnız kayıtlı fiyatı zaten aynı olan ürün önerilir.

Fiyatı sabitlenen ürün QR menüde ve kioskta da görünür (açık fiyatlı ürün oralarda yoktur). Ekran bunu onaydan önce yazar.
