# En çok seçilen hâller: ekran sözleşmesi

Seçenekli üründe (`groupIds`) kasiyer her seferinde boy, süt, ek seçer. Şubede en çok seçilen hâller pencerenin üstünde düğme olur; dokununca ürün o seçimlerle eklenir.

`GET /pos/menu/terminal` yanıtında `items[].frequentChoices`: en çok üç hâl, çoktan aza; her biri `[{ optionId, quantity? }]` (`ADD_ITEM.options` ile aynı biçim). Şubenin dün biten son 30 iş gününde ödenmiş en az üç adisyonda geçen hâller sayılır; silinen kalem ve iptal edilen adisyon sayılmaz, aynı adisyondaki tekrar bir sayılır. Gün içinde değişmez. Set menüde ve kiloyla satılan üründe gelmez. Alan yoksa düğme yoktur.

Kasa, seçeneği kalkmış ya da tükenmiş, zorunlu seçimi eksik kalan hâli göstermez. Fiyat bugünkü fiyattır. Adet yazılıysa o adetle, not yazılıysa notuyla eklenir; her adedi ayrı seçilen üründe adet birden çoksa düğmeler çıkmaz.
