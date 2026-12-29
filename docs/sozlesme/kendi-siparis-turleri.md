# İşletmenin kendi sipariş türleri: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Liste boşken hiçbir şey değişmez.

- Tanım: `PUT /pos/settings` → `settings.orderTypes`, ad listesi (en çok 12, her biri 30 karakter, sırası korunur). Yalnız işletme genelinde değişir. `settings.orderTypeRequired` işletme, profil ve terminalde verilebilir.
- Kasa iki ayarı `GET /pos/terminal/settings` yanıtında okur. Liste doluysa hızlı satışta ve masada tür seçtirilir.
- Seçim: `POST /pos/tickets` gövdesinde `typeName` ya da `SET_INFO` komutunda `typeName` (`null` kaldırır). Listede olmayan ad: 400 `POS_ORDER_TYPE_INVALID`. Kesintide seçilen ad liste değişse de yazılır.
- Zorunluysa tür seçilmeden ödeme: 400 `POS_ORDER_TYPE_REQUIRED`. Ekran bu yanıtta tür seçimini açmalıdır. Kesintide alınan ödemeye, paket ve misafir siparişine uygulanmaz; kesintide de ekran türü kendisi sormalıdır.
- Adisyonda `orderTypeExempt` gelir: paket ve misafir siparişinde `true`, ekran bunlarda tür sormaz. Alan yoksa (eski sunucu) bilinmiyor sayılır; ödeme denenir, sunucunun yanıtına bakılır.
- Adisyonda, masa planında ve mutfak ekranında (`orders[]`) `typeName` gelir. Mutfak ekranı türü sipariş gönderildikten sonra değişirse kendiliğinden yenilemez.
- Adisyon ve mutfak fişinde "Gel-al" gibi hazır adın yerine bu ad yazar.
- Türe fiyat listesi bağlanabilir (`kendi-kanal.md`). Servis ücreti ve kampanya hazır türe (masa, gel-al, paket) bakmayı sürdürür.
- Satış raporu (`register`, `groupBy=orderType`) türü kendi adıyla ayırır; iadesi de aynı türden düşer. Ad değişirse eski satışlar eski adıyla kalır.
