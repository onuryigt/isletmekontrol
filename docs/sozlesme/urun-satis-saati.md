# Ürün satış saati: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Boş kısıt bugünkü gibidir. QR menü ve kioskun saatleri ayrı ayardır, değişmedi.

- Panel: `POST /pos/menu/items` ve `PATCH /pos/menu/items/:id` isteğe bağlı `saleWindow` alır; `GET /pos/menu` döner.
  `{ "from": "07:00", "to": "11:00", "days": [1, 2, 3, 4, 5] }`. Saat şube saatidir ve gece yarısını aşabilir (22:00–02:00, gün aralığın başladığı gündür). Gün 1 Pazartesi, 7 Pazar; boş liste her gün. Yalnız gün de verilebilir. `null` kısıtı kaldırır.
- Kasa: `GET /pos/menu/terminal` içinde kısıtlı üründe `saleWindow` gelir. Kasa, `terminal.timezone` ile saatin dışında ürünü kapalı gösterir ve saatini yazar.
- `ADD_ITEM` ile adet artıran `SET_QUANTITY` ve `UPDATE_LINE`: 400 `POS_ITEM_HOURS` `{ menuItemId, saleWindow }`. Adet azaltma, çıkarma ve zayi her saatte yapılır.
- Menünün (set) içindeki ürünün saati de aranır; hatadaki `menuItemId` o üründür. Yazılmış kalemde adet artmadıkça yalnız yeni seçilen bileşene bakılır.
- Personelin girdiği telefon ve gel-al siparişinde de aranır (`POST /pos/terminal/delivery/orders`); ileri tarihli siparişte teslim saatine bakılır. Platform, uygulama ve QR siparişinde aranmaz.
- Panelden yapılan adisyon düzeltmesinde aranmaz: düzeltme satıştan sonra yapılır.
- Bağlantı yokken eklenen üründe, eklendiği andaki saat aranır.
