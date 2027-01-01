# Sık yazılan fiyatlar: ekran sözleşmesi

Fiyatı satışta yazılan üründe (`openPrice`) kasa her seferinde tutar sorar. Sık yazılan tutarlar düğme olarak gelir; dokununca ürün o fiyatla eklenir.

`GET /pos/menu/terminal` yanıtında `items[].frequentPrices`: kuruş, en çok dört, küçükten büyüğe. Şubenin dün biten son 30 iş gününde en az iki satışta yazılmış fiyatlardan en sık olanlar; iade ve ikram sayılmaz. Gün içinde değişmez. Seçenekli üründe gelmez (satışın birim fiyatı seçenek farkını da taşır). Alan yoksa düğme yoktur, pencere eskisi gibidir. Fiyat yine `ADD_ITEM.unitPrice` ile gider; yetki ve sınır kuralları aynıdır.
