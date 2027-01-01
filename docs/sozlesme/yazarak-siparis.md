# Yazarak ya da söyleyerek sipariş

Kasiyer ya da garson, satış ekranının "Ürün ara" kutusuna siparişi olduğu gibi yazar ya da klavyenin mikrofonuyla söyler: `2 çay 1 az pişmiş köfte, 3 ayran`. Uyan ürünler kutunun altında satır satır görünür; Enter ya da "… ürünü ekle" hepsini ekler.

- Bütün iş cihazda, açık menüyle yapılır (`apps/web/src/lib/typedOrder.ts`). Sunucu ucu, internet ve yapay zekâ yoktur; kesintide de çalışır. Ekleme, tek tek dokunmayla aynı `ADD_ITEM` komutlarıdır.
- Yalnız yazı hiçbir ürün aramasına uymuyorsa devreye girer; bilinen arama, kod ve barkod davranışı değişmez.
- Adet rakamla ya da sözle (`iki`, `on iki`, `3x`, `çay 2`) yazılır, en çok 99. Ürün adındaki sayı (`7 Up`, `Dört Peynirli Pizza`) adet sayılmaz.
- Üründen artan söz önce seçeneğidir (`büyük`, `yulaf sütü`), uymuyorsa nottur ve eklenmeden önce yazılır.
- Eklenmeyenler: birkaç ürüne uyan (`Hangisi?`), zorunlu seçimi eksik, tartılan, menü ya da fiyatı satışta yazılan (`Seç ve ekle`), tükenen ve menüde olmayan. Bunların yazısı kutuda kalır.
