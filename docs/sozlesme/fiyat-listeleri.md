# Adlı fiyat listeleri: ekran sözleşmesi

Sunucu ve panel ekranı hazır (Satış ekranı, Fiyat listeleri: `apps/web/src/pages/panel/pos/PosPriceListsPage.tsx`). "Bahçe", "Sahil şubeleri" gibi bir liste açılır, yalnız farklı fiyatlar yazılır, sonra bölümlere ya da şubelere bağlanır. Yetki: `POS_MANAGE`, işletmenin tamamı.

| Uç | İş |
|---|---|
| `GET /pos-admin/price-lists?businessId` | Listeler: fiyat sayısı, bağlı şube ve bölümler, `canEdit` |
| `GET /pos-admin/price-lists/:id` | Fiyatlar: `target`, `name`, `centerPrice`, `price` |
| `POST /pos-admin/price-lists` | `businessId`, `name`, `copyFromId` (kopya) |
| `PUT /pos-admin/price-lists/:id` | Adını değiştirir |
| `PUT /pos-admin/price-lists/:id/prices` | `prices: [{ target: "item:<ürün>" ya da "option:<seçenek>", price }]`; yalnız gönderilenler değişir, `price: null` listeden çıkarır. Yalnız boy grubunun seçeneği eksi olabilir. İsteğe bağlı `was`: ekranın okuduğu liste fiyatı (`null`: listede yoktu). O arada değişmişse hiçbir satır yazılmaz: 409 `POS_PRICE_LIST_STALE`, güncel değerler `prices: [{ target, price }]` içinde. Yalnız tekil liste yanıtında `acceptsWas: true` varsa gönderin |
| `POST /pos-admin/price-lists/:id/fill` | Toplu: `from: "CENTER"` ya da `"LIST"`, `percentBp`, `amount`, `roundTo`, `categoryIds`. `LIST` ile listenin okunduğu andaki `updatedAt`, `expectedUpdatedAt` olarak gönderilir; liste o arada değiştiyse 409 `POS_PRICE_LIST_CHANGED` (aynı zam iki kez işlenmez). Yuvarlama fiyatı sıfıra düşürmez, en az bir kat yazılır; indirim sıfıra düşürüyorsa 400 |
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

## Dövizle yazılan liste

Listenin fiyatları avro, dolar gibi bir dövizle yazılabilir. Satış, ödeme, fiş ve rapor işletmenin birimiyle kalır: yazılan fiyat kasa kuruyla (`dovizle-odeme.md`) çevrilir ve `price` olarak saklanır; satış tarafının tamamı bu alanı okur.

- `PUT /pos-admin/price-lists/:id/currency` `{ currency: "EUR" | null, roundTo? }`. `roundTo`: lira karşılığının yuvarlandığı kat (kuruş). Yazılı fiyatlar o anki kurla dövize çevrilir; `null` ile son lira fiyatları kalır. Kuru girilmemiş döviz 409 `POS_PRICE_LIST_RATE_MISSING`.
- Tekil liste yanıtı: `currency`, `roundTo`, `rate`, `currencies` (kuru girilmiş dövizler; alan yoksa sunucu bunu bilmez), dövizli listede `prices[].foreignPrice`.
- Dövizli listede `PUT .../prices` ve `POST .../fill` isteği `currency` taşır; `price`, `was`, `amount` ve doldurmadaki `roundTo` o dövizin yüzde biridir. Birim uyuşmazsa 409 `POS_PRICE_LIST_CURRENCY`: dövizi bilmeyen eski ekran avro yerine lira yazamaz.
- Kur elle ya da Merkez Bankası'ndan değişince dövizli listelerin `price` alanı aynı işlemde yenilenir, kasalara `menu` gider. Açık adisyona girmiş kalemin fiyatı değişmez.
- Kesintide eklenen ürün, kasanın gösterdiği fiyatla girer: satış paketindeki `pricedAt` (sunucu saati, `ETag` hesabına girmez) `ADD_ITEM` ve `UPDATE_LINE` ile `offline: true` yanında geri gönderilir, fiyat o anda geçen kurla hesaplanır. Alan gelmezse (eski ekran, ana kasanın taşıdığı ikinci kasa) siparişin anı kullanılır. Liste son bir günün kurlarını saklar (`recent_rates`); daha önce bitmiş kur geçmez, bugünkü fiyat yazılır. Döviz fiyatının kendisi ya da yuvarlama katı kesintide değişirse yenisi geçer.
- Listenin dövizi kurlardan kaldırılamaz: 409 `POS_CURRENCY_IN_PRICE_LIST`, `lists` içinde adları.
- Kasa: `areaPrices` ve `typePrices` listesinde `currency` ile `prices[].foreign`, şubeye bağlı listede üründe `foreign: { code, amount }`. Yalnız gösterilir.
- Şube fiyat tablosunda dövizli liste salt okunurdur (`areas[].currency`, `lists[].currency`).
- Raf etiketi ve terazi dosyası kur değişince kendiliğinden yenilenmez; yeniden alınmalıdır.
