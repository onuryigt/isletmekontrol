# Adlı fiyat listeleri: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. "Bahçe", "Sahil şubeleri" gibi bir liste açılır, yalnız farklı fiyatlar yazılır, sonra bölümlere ya da şubelere bağlanır. Yetki: `POS_MANAGE`, işletmenin tamamı.

| Uç | İş |
|---|---|
| `GET /pos-admin/price-lists?businessId` | Listeler: fiyat sayısı, bağlı şube ve bölümler, `canEdit` |
| `GET /pos-admin/price-lists/:id` | Fiyatlar: `target`, `name`, `centerPrice`, `price` |
| `POST /pos-admin/price-lists` | `businessId`, `name`, `copyFromId` (kopya) |
| `PUT /pos-admin/price-lists/:id` | Adını değiştirir |
| `PUT /pos-admin/price-lists/:id/prices` | `prices: [{ target: "item:<ürün>" ya da "option:<seçenek>", price }]`; yalnız gönderilenler değişir, `price: null` listeden çıkarır. Yalnız boy grubunun seçeneği eksi olabilir |
| `POST /pos-admin/price-lists/:id/fill` | Toplu: `from: "CENTER"` ya da `"LIST"`, `percentBp`, `amount`, `roundTo`, `categoryIds`. `LIST` ile listenin okunduğu andaki `updatedAt`, `expectedUpdatedAt` olarak gönderilir; liste o arada değiştiyse 409 `POS_PRICE_LIST_CHANGED` (aynı zam iki kez işlenmez) |
| `PUT /pos-admin/price-lists/:id/links` | `branchIds`, `areaIds` tam listesi. Yer başka listedeyse bu listeye geçer |
| `DELETE /pos-admin/price-lists/:id` | Siler; o yerler eski fiyatına döner |

Geçerli fiyat, özelden genele: masanın bölümüne bağlı liste, satış kanalının fiyatı, şubeye bağlı liste, şube fiyatı, merkez fiyatı.

- Kasa: `GET /pos/menu/terminal` yanıtında `areaPrices: [{ name, areaIds, prices: [{ target, price }] }]`. Masanın bölümü `areaIds` içindeyse ürünün ve seçeneğin fiyatı buradan gösterilir. Alan yoksa bölüm listesi yoktur. Kesin fiyatı sunucu yazar.
- Masadaki QR menü ve QR sipariş aynı fiyatı kullanır.
- Adisyon başka bölüme taşınınca eklenmiş kalemlerin fiyatı değişmez, yeni eklenenler yeni bölümün fiyatıyla girer. Mutfağa gitmemiş kalemin seçimi değişirse kalem yeni bölümün fiyatını alır; yalnız not ya da adet değişirse fiyatı aynı kalır.
- Şubeye bağlı liste raf etiketine, terazi dosyasına, basılı QR menüye ve müşteri ekranındaki ürün tanıtımına da geçer. Liste değişince etiket ve terazi dosyası yeniden alınmalı.
- Şube kopyalanınca liste bağları da taşınır (`copies.priceLists`, `copied.priceLists`; bağ yoksa alan gelmez). Bölümün bağı masa planı da kopyalanırsa taşınır.
- Arşivdeki bölüm `areaIds` içinde gelmez; bağı saklanır, bölüm geri alınınca sürer.
- Bölüm bağı şimdilik kapalıdır: `links` içinde listeye bağlı olmayan bir bölüm gelirse 409 `POS_AREA_PRICES_NOT_READY`. Önce açılırsa kasa bir tutar gösterir, sunucu başka tutar yazar. Engel geçicidir ve şöyle kalkar:
  1. Kasa ekranı `areaPrices` alanını okumaya başlayınca `GET /pos/menu/terminal` isteğine `areaPrices=1` ekler. Bilinmeyen parametre bugünkü sunucuda sorun çıkarmaz.
  2. Sunucu bu bildirimi terminalde saklar ve engeli şuna çevirir: bölümün şubesindeki etkin kasalardan bildirmeyen varsa 409, yanıtta o kasaların adları (`terminals`); hepsi bildirdiyse bağ kurulur.
  3. Bağ kurulduktan sonra şubeye eklenen eski sürüm kasa, bildirene kadar bölüm fiyatı olan masada satış yapamaz; iletide ekranı yenilemesi yazar.
- Liste fiyatı hemen geçer; fiyat versiyonu taslağına girmez. Ekran bunu söylemeli.
