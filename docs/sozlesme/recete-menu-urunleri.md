# Reçetede satılmamış menü ürünleri (ekran sözleşmesi)

Sunucu hazır. Yeni alan isteğe bağlıdır, bugünkü ekran aynen çalışır.

- `GET /stock/recipes?kind=MENU` ve `GET /stock/recipes/sale-products` artık kasa menüsündeki etkin ürünleri de döner: satılmamış ürün `soldQuantity`/`quantity` 0, reçetesi yoksa `MISSING`. Aynı ürün bir kez yazılır.
- `onMenu`: ürün şu an kasa menüsünde etkin mi. Reçete formunda önce `onMenu: true` olanları seçtirin; `key` değerini `productKey` olarak gönderin. Ad elle yazılırsa menüdekinden farklı bir anahtar oluşabilir ve satış stoktan düşmez.
- `sale-products` en çok 200 satır döner; menüdeki ürünler öndedir. `more: true` ise liste kesilmiştir, `q` ile aratın.
- `POST /stock/recipes` içinde `productKey` verilip `name` verilmezse ad menüden gelir.
- Satış fiyatı girilmemiş ve hiç satılmamış üründe `salePrice` ve kâr menü fiyatıyla hesaplanır; satıştan sonra son satış fiyatı geçer. Reçete listesi, ayrıntı, önizleme ve maliyet listesi aynı fiyatı kullanır.
- `price` null olabilir (menüde fiyatı 0 olan ürün).
- Menü (set) ürünleri listeye eklenmez; stokları bileşenlerinden düşer.
- Satış ekranı modülü kapalıysa menü okunmaz, `onMenu` hep `false` olur.
- Reçetesiz ürün sayısı (`total.missing`) bu yüzden artar.
