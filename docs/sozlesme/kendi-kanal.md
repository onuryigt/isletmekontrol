# İşletmenin kendi satış kanalı: ekran sözleşmesi

Karşılanan eksikler: simpra-urun-stok-59, simpra-musteri-baglanti-40. Sunucu hazır. Fiyatı türe bağlama (1. bölüm) panelde "Fiyat listeleri" ekranında; satış ekranı `areaPrices` ve `typePrices` bildirimini henüz göndermiyor, öbür bölümlerin ekranı yapılmadı.

Kendi kanalı bir sipariş türüdür (`kendi-siparis-turleri.md`): "Wolt" adı `settings.orderTypes` listesine eklenir, fiyatı bir fiyat listesine yazılır, liste türe bağlanır. Raporda kendi adıyla ayrılır.

## 1. Fiyatı türe bağlama (panel)

- `PUT /pos-admin/price-lists/:id/links` gövdesine isteğe bağlı `orderTypes: ["Wolt"]` eklendi; tam listedir, gönderilmezse bağ kalır. İşletmenin bütün şubelerinde geçer. Bir tür tek listeye bağlıdır, başka listeye bağlanınca ilkinden çıkar. `GET` yanıtlarında `orderTypes` gelir; alan yoksa sunucu eskidir, göndermeyin.
- 400 `POS_ORDER_TYPE_INVALID`: tür tanımlı değil.
- 409 `POS_TYPE_PRICES_NOT_READY`, bölüm için 409 `POS_AREA_PRICES_NOT_READY`: `terminals` içindeki kasaların ekranı bu fiyatı göstermiyor. Son 7 günde açılmış satış kasaları sayılır.
- Türün adı ayarlarda değişirse bağ eski adda kalır, yeni ad yeniden bağlanır.

## 2. Kasa

- `GET /pos/menu/terminal` isteğine ekranın gösterebildiği fiyatlar yazılır: `areaPrices=1` (bölüm), `typePrices=1` (tür). Her istekte gönderilir; göndermeyen ekran gösteremiyor sayılır. Bölüm fiyatının engeli bununla kalktı.
- Yanıtta `typePrices: [{ name, orderTypes, prices: [{ target, price }] }]`. Adisyonun `typeName` alanı `orderTypes` içindeyse ürünün ve seçeneğin fiyatı buradan gösterilir.
- Sıra: türün listesi, bölümün listesi, satış kanalının fiyatı, şubenin listesi, şube fiyatı, merkez fiyatı.
- Tür ürün eklenmeden seçtirilmelidir. Sonradan değişirse eklenmiş kalemlerin fiyatı aynı kalır.
- 409 `POS_SCREEN_OUTDATED`: ayrı fiyatlı yerde, o fiyatı göstermediği bilinen kasadan ürün eklendi. Kesintideki satış reddedilmez.

## 3. Telefonla gelen paket siparişi

- `GET /pos/terminal/delivery` yanıtında `acceptsTypeName: true` varsa `POST /pos/terminal/delivery/orders` gövdesine `typeName` eklenebilir. Fiyat o türün listesinden gelir. Listede `orders[].typeName` gelir.
- Platformdan çekilen siparişte okunmaz. Otomatik sipariş çekme yoktur.

## 4. Komisyon (panel)

- `GET /pos/delivery/:branchId` yanıtında `ownChannels: [{ name, commission: { rateBp, history } }]`: satış ayarlarındaki türler ve işletmenin herhangi bir şubesinde oranı girilmiş eski türler. Alan yoksa sunucu eskidir, bölüm çizilmez.
- `POST /pos/delivery/:branchId/commission` gövdesinde `platform: "TYPE:Wolt"`; `from` ve `rateBp` hazır kanallardaki gibidir. Tür tanımlı değilse 400.
- Oran siparişe yazılmaz: Kanal payları raporu satışın iş günündeki oranı okur; iade, asıl satışın gününün oranıyla komisyonu geri alır. Geçmiş güne oran girmek raporu da değiştirir.
- İşletmenin bir şubesinde oran girilince o tür işletmenin bütün şubelerinde kendi satırına çıkar; oranı olmayan şubenin ve başlangıçtan önceki günlerin satışı "oran girilmedi" sayılır. Hiç oran yoksa ya da hepsi boşaltılırsa rapor eskisi gibidir.
- Türün adı değişirse oran eski adda kalır, yeni ada yeniden girilir.
- "Paket platformları" bölümünde kendi kanalın bütün satışı tek satırdır (`type: 'Kendi kanalı'`); paket olan kısmı `deliveryReceipts`, `deliveryNet`, `deliveryCommission`, `deliveryAfter` alanlarındadır. Paket payı kartı ve asistanın paket yanıtı yalnız bu kısmı sayar.
- Sipariş panosunun kanal tablosu bu komisyonu düşmez; `ownCommission: true` gelince ekran bunu söyler.
