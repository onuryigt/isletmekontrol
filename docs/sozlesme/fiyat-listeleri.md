# Adlı fiyat listeleri: ekran sözleşmesi

Sunucu ve panel ekranı hazır (Satış ekranı, Fiyat listeleri: `apps/web/src/pages/panel/pos/PosPriceListsPage.tsx`). "Bahçe", "Sahil şubeleri" gibi bir liste açılır, yalnız farklı fiyatlar yazılır, sonra bölümlere ya da şubelere bağlanır. Yetki: `POS_MANAGE`, işletmenin tamamı.

| Uç | İş |
|---|---|
| `GET /pos-admin/price-lists?businessId` | Listeler: fiyat sayısı, bağlı şube ve bölümler, `canEdit` |
| `GET /pos-admin/price-lists/:id` | Fiyatlar: `target`, `name`, `centerPrice`, `price` |
| `POST /pos-admin/price-lists` | `businessId`, `name`, `copyFromId` (kopya) |
| `PUT /pos-admin/price-lists/:id` | Adını değiştirir |
| `PUT /pos-admin/price-lists/:id/prices` | `prices: [{ target: "item:<ürün>" ya da "option:<seçenek>", price }]`; yalnız gönderilenler değişir, `price: null` listeden çıkarır. Yalnız boy grubunun seçeneği eksi olabilir. İsteğe bağlı `was`: ekranın okuduğu liste fiyatı (`null`: listede yoktu). O arada değişmişse hiçbir satır yazılmaz: 409 `POS_PRICE_LIST_STALE`, güncel değerler `prices: [{ target, price }]` içinde. Yalnız tekil liste yanıtında `acceptsWas: true` varsa gönderin |
| `POST /pos-admin/price-lists/:id/fill` | Toplu: `from: "CENTER"` ya da `"LIST"`, `percentBp`, `amount`, `roundTo`, `categoryIds`. `LIST` ile listenin okunduğu andaki `updatedAt`, `expectedUpdatedAt` olarak gönderilir; liste o arada değiştiyse 409 `POS_PRICE_LIST_CHANGED` (aynı zam iki kez işlenmez) |
| `PUT /pos-admin/price-lists/:id/links` | `branchIds`, `areaIds` tam listesi. Yer başka listedeyse bu listeye geçer |
| `DELETE /pos-admin/price-lists/:id` | Siler; o yerler eski fiyatına döner |

Geçerli fiyat, özelden genele: adisyonun kendi türüne bağlı liste (`kendi-kanal.md`), masanın bölümüne bağlı liste, satış kanalının fiyatı, şubeye bağlı liste, şube fiyatı, merkez fiyatı.

- Kasa: `GET /pos/menu/terminal` yanıtında `areaPrices: [{ name, areaIds, prices: [{ target, price }] }]`. Masanın bölümü `areaIds` içindeyse ürünün ve seçeneğin fiyatı buradan gösterilir. Alan yoksa bölüm listesi yoktur. Kesin fiyatı sunucu yazar.
- Masadaki QR menü ve QR sipariş aynı fiyatı kullanır.
- Adisyon başka bölüme taşınınca eklenmiş kalemlerin fiyatı değişmez, yeni eklenenler yeni bölümün fiyatıyla girer. Mutfağa gitmemiş kalemin seçimi değişirse kalem yeni bölümün fiyatını alır; yalnız not ya da adet değişirse fiyatı aynı kalır.
- Şubeye bağlı liste raf etiketine, terazi dosyasına, basılı QR menüye ve müşteri ekranındaki ürün tanıtımına da geçer. Liste değişince etiket ve terazi dosyası yeniden alınmalı.
- Şube kopyalanınca liste bağları da taşınır (`copies.priceLists`, `copied.priceLists`; bağ yoksa alan gelmez). Bölümün bağı masa planı da kopyalanırsa taşınır.
- Arşivdeki bölüm `areaIds` içinde gelmez; bağı saklanır, bölüm geri alınınca sürer.
- Bölüm bağı, kasa ekranları bölüm fiyatını gösterebildiğini bildirince kurulur; ekran bunu `GET /pos/menu/terminal?areaPrices=1` ile bildirir. Bildirmeyen kasa varsa 409 `POS_AREA_PRICES_NOT_READY`, `terminals` içinde adları. Bağdan sonra eklenen eski ekranlı kasa o bölümde satamaz (409 `POS_SCREEN_OUTDATED`). Ayrıntı ve sipariş türüne bağlama: `kendi-kanal.md`.
- Liste fiyatı hemen geçer; fiyat versiyonu taslağına girmez. Ekran bunu söylemeli.
