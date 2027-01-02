# Fişten puan

Kartını göstermeyi unutan müşteri, dijital fişin karekodunu açar, "Puanımı al"a basar, üye girişi yapar ya da üye olur; o adisyonun puanı kartına yazılır. Kasiyere dönmez.

- Ayar: Sadakat, Denetim sekmesi, "Müşteri puanını fişinden alabilsin". Kapalı gelir. `PUT /pos-admin/loyalty/control/receipt-claim` `{ businessId, receiptClaim }` (`LOYALTY_MANAGE`, işletme düzeyinde); okuma `GET /pos-admin/loyalty/control/insights` `receiptClaim`.
- Fiş şablonunda "Karekodla 30 gün dijital fiş" açık olmalıdır (`dijital-fis.md`).
- `POST /pos/qr/receipt` yanıtında `claim: { appToken } | null`. Doluysa sayfa düğmeyi gösterir ve `/uye#<appToken>` adresini açar. Fişin kodu sayfa geçiş bilgisinde (`history.state`) taşınır; adrese ve telefonun deposuna yazılmaz, kesin yanıttan sonra oradan da silinir.
- `POST /mobile-app/receipt-claim` `{ token }`, başlık `x-member-session`: `{ points, balance }`. Aynı üye aynı fişi yeniden isterse aynı yanıt döner, ikinci puan yazılmaz.

## Ne zaman alınır

- Adisyon ödenmiş, iadesiz, müşterisi yok, sadakatle ödenmemiş ve kapanalı en çok 48 saat olmuş. Yemek platformlarının siparişi alınmaz.
- Adisyon başına bir üye, üye başına 24 saatte bir fiş. Bulunan fişlerle puan toplamayı sınırlar; tümüyle önlemez, bu yüzden ayar kapalı gelir.
- Dondurulmuş kart ve puan kazandırmayan fiş (en az harcama, kapsam dışı ürün) 409 alır; adisyona müşteri yazılmaz. Fişteki düğme en az harcamaya satış anındaki kademelerle birlikte bakar; ürün kapsamına bakmaz, onu istek söyler.
- İşletmenin ortak programı kapalıysa müşteri uygulaması açılmaz; şubenin kendi programı açık olsa da düğme çıkmaz.

Adisyona üyenin kartı kasadaki müşteri seçimi gibi yazılır (`SET_CUSTOMER`, `receipt: true`), satış yeniden yazılır, puan her satıştaki yoldan kazanılır. Tutar ve kampanya değişmez; adisyonun tutar alanları yazılmadığı için gün sonu alınmış günün fişi de puan verir. Üyenin son ziyareti geriye gitmez. Sonradan iade edilirse puan geri alınır.
