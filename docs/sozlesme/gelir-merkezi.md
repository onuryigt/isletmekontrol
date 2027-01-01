# Gelir merkezi: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Göç: `20270301279600_gelir_merkezi`. Merkez açılmadıkça hiçbir ekranda ve hesapta değişiklik olmaz.

Gelir merkezi, şube içinde geliri ayrı izlenen satış yeridir: bar, bahçe, vitrin. Salon bölümü masaların yerini, gelir merkezi satışın kime yazılacağını söyler; birden çok bölüm aynı merkeze bağlanabilir.

## Kurallar

- Masadaki adisyon, masanın bölümünün merkezine yazılır. Bölümün merkezi yoksa ya da satış masasızsa adisyonu açan cihazın merkezi geçer. O da yoksa satış merkezsizdir.
- Merkez adisyon açılırken yazılır, açık adisyon başka masaya geçince yeniden belirlenir. Birleştirmede hedef adisyonun merkezi kalır. İade, asıl satışın merkezinden düşer.
- Bölümün ya da cihazın merkezi sonradan değişirse yalnız yeni adisyonları etkiler; geçmiş raporlar değişmez.
- Müşterinin masadan verdiği sipariş bölümün merkezine yazılır. Cihazdan geçmeyen paket siparişi merkezsizdir.
- Merkez silinmez: kaldırılınca eski satışları adıyla kalır, bölümleri ve cihazları merkezsiz olur. Adı değişince geçmiş raporlarda da yeni adı görünür.
- Şube kopyalanırken bölümler taşınıyorsa merkezler de bölüm bağlarıyla taşınır; cihazlar taşınmaz.
- Merkezin fiyatı bölüme bağlı fiyat listesiyle verilir; ayrı servis kuralı yoktur.
- Merkezde satılmayan kategoriler seçilebilir (`hiddenCategoryIds`): bar yalnız içecek satar. Üst kategori kapanınca altındakiler de kapanır; sonradan açılan kategori satılır. Kasada `ADD_ITEM` 400 `POS_ITEM_CENTER` `{ menuItemId }` döner. Adisyondaki kalem masa değişse de kalır, adedi değişebilir. Menünün (set) içindeki ürüne bakılmaz. Kesintide eklenmiş ürün, müşterinin kendi siparişi ve paket siparişi geri çevrilmez. Göç: `20270301284300_gelir_merkezi_menusu`.
- Merkezde alınmayan dövizler seçilebilir (`closedCurrencies`, ISO kodu). O merkezin adisyonunda `PAY` `foreign` 409 `POS_CURRENCY_CLOSED` döner, iletide merkezin adı yazar. Sonradan kuru girilen döviz her merkezde alınır. Göç: `20270301284500_gelir_merkezi_dovizi`.
- Merkezin kendi hazırlık yerleri seçilebilir (`stationSwaps`): bahçede "Bar" yerine "Bahçe barı". Sipariş, mutfak ekranı, sipariş ve iptal fişi o yere gider; ürünün doğrudan bağlı olduğu yazıcı değişmez. Karşılık bir kez uygulanır, zincirlenmez. Yer arşivlenirse ürün kendi yerine gider. Gönderilmiş ürün masa değişse de hazırlandığı yerde kalır. Şube kopyalanırken ortak yer aynı kalır, şubeye özel yer kopyasına döner. Göç: `20270301284600_gelir_merkezi_hazirlik_yeri`.
- Merkezin kendi KDV oranları seçilebilir (`taxRates`): bahçede içecekler %20. Oran kategoriye verilir, altındakiler en yakın üst kategorinin oranını alır; ürünün şubedeki oranının önündedir. Menünün (set) içindeki ürün kendi kategorisine bakar, kendi oranı olan seçenek değişmez. Fiyat KDV dahil olduğundan tutar aynı kalır, yalnız KDV'si değişir. Masa başka merkeze geçince yazılmış kalemin oranı kalır, yeni eklenen aynı ürün ayrı satıra yazılır. Panelden ürün değiştirmede de adisyonun merkezi geçer. Şube kopyasında taşınır. Göç: `20270301286400_gelir_merkezi_kdv`.
- Merkezin kendi adisyon kuralları seçilebilir (`ticketRules`): bahçede kişi sayısı zorunlu, barda sorulmaz. Seçilebilen kurallar: masa açılışında kişi sayısı sor, kişi sayısı zorunlu, masa açılışında müşteri adı sor, ödemeden önce sipariş türü zorunlu, ödeme bitince masa boşalsın. Merkezin kuralı şube, profil ve cihaz ayarının önündedir; seçilmeyen kuralda kasanın ayarı geçer. Masa başka merkeze geçince yeni merkezin kuralı geçer. Zorunlu kişi sayısı, sorma ayarı kapalı olsa da masa açılırken sorulur. Kesintide alınmış ödeme kuralla geri çevrilmez. Bir masada birden çok adisyon ayarı merkeze göre değişmez. Merkeze özel servis ücreti yoktur ve yapılmayacaktır. Şube kopyasında taşınır. Göç: `20270301290000_gelir_merkezi_kurali`.
- Merkeze kişi bağlanabilir. Bağlı kişi kasada yalnız bağlı olduğu merkezlerin salon bölümlerini görür; öteki bölümde masa açamaz, oraya adisyon ya da ürün taşıyamaz (403 `POS_AREA_HIDDEN`). Hiçbir merkeze bağlı olmayan kişide ve bölümü olmayan merkezde kısıt yoktur. Cihaz da bölümlere ayrılmışsa ikisinin ortağı, ortak yoksa kişinin kendi bölümleri geçer. Kural kasanın ekranı içindir, rapor yetkisini değiştirmez; kesinti sırasında açılmış masa sonradan reddedilmez. Göç: `20270301283500_gelir_merkezi_kisileri`.

## Yönetim (panel, `POS_MANAGE`)

| Uç | Gövde |
| --- | --- |
| `GET /pos-admin/revenue-centers?branchId=…` | |
| `POST /pos-admin/revenue-centers` | `{ "branchId", "name" }` |
| `PATCH /pos-admin/revenue-centers/:id` | `{ "name"?, "sortOrder"?, "memberIds"?, "groupName"?, "hiddenCategoryIds"?, "closedCurrencies"?, "stationSwaps"?, "taxRates"?, "ticketRules"? }`; `ticketRules` `{ "askGuestCount"?, "guestCountRequired"?, "askCustomerName"?, "orderTypeRequired"?, "closeTableOnPay"? }` (`true`/`false`) bütün listedir, boş nesne her kuralı kasanın ayarına bırakır; `taxRates` `[{ "categoryId", "rateBp" }]` bütün listedir, boş dizi ürünlerin kendi oranını kullanır; `stationSwaps` `[{ "from", "to" }]` bütün listedir, boş dizi her yerde aynı yönlendirmeyi kullanır; `closedCurrencies` bütün listedir, boş dizi hepsini açar; `hiddenCategoryIds` bütün listedir, boş dizi menünün tamamını açar; `groupName` en çok 40 harf, boş metin ya da `null` gruptan çıkarır; `memberIds` bütün listedir, boş dizi herkesi ayırır |
| `DELETE /pos-admin/revenue-centers/:id` | |
| `PATCH /pos/areas/:id` | `{ "revenueCenterId": "…" }`, ayırmak için `null` |
| `PATCH /pos/terminals/:id` | `{ "revenueCenterId": "…" }`, ayırmak için `null` |

Liste: `{ "limit": 30, "centers": [{ "id", "name", "sortOrder", "areas": [{ "id", "name" }], "terminals": [{ "id", "name" }], "members": [{ "id", "name" }], "groupName": null, "hiddenCategoryIds": [] }], "categories": [{ "id", "name", "parentId" }], "groups": ["İçecek noktaları"], "people": [{ "id", "name" }] }`. `people` şubede çalışan kişilerdir; alan yoksa sunucu eskidir, `memberIds` gönderilmez. `categories` yoksa `hiddenCategoryIds` gönderilmez. `currencies: ["EUR"]` kuru girilmiş dövizlerdir; yoksa `closedCurrencies` gönderilmez. `stations: [{ "id", "name" }]` şubede kullanılan hazırlık yerleridir; yoksa `stationSwaps` gönderilmez. `taxRates: [0, 100, 1000, 2000]` seçilebilecek oranlardır (baz puan); yoksa merkezin `taxRates` alanı gönderilmez. `ticketRuleKeys: ["guestCountRequired", …]` seçilebilen kurallardır; yoksa `ticketRules` gönderilmez. Ekleme ve düzeltme aynı satırı döner.

`GET /pos/floor-plan` bölümlerinde ve terminal listesinde `revenueCenterId` gelir. Alan hiç yoksa sunucu eskidir; seçici gösterilmez.

Kasa, `GET /pos/menu/terminal` içinde `centerMenus: { "terminal": ["kategori"], "areas": [{ "areaId", "categoryIds": [] }] }` alır; alt kategoriler listeye eklenmiş gelir. Adisyonun masasının bölümü `areas` içindeyse onun listesi, değilse (masasız satış da) `terminal` geçer. Bu kategorilerin ürünleri kapalı gösterilir. Şubede kapatılmış kategori yoksa alan gelmez.

Aynı düzende `centerCurrencies: { "terminal": ["EUR"], "areas": [{ "areaId", "codes": [] }] }`: bu dövizler o adisyonun ödeme penceresinde gösterilmez. `currencyRates` değişmez. Şubede kapatılmış döviz yoksa alan gelmez.

Aynı düzende `centerTaxes: { "terminal": {}, "areas": [{ "areaId", "rates": { "kategori": 2000 } }] }`: ekran yeni eklenen ürünün KDV'sini buradan alır, kesintide basılan fişin KDV dökümü de böyle hesaplanır. Alt kategoriler eklenmiş gelir. Şubede oran seçilmemişse alan gelmez.

Aynı düzende `centerRules: { "terminal": {}, "areas": [{ "areaId", "rules": { "guestCountRequired": true } }] }`: ekran bu kuralları kasa ayarının yerine kullanır. Şubede kural seçilmemişse alan gelmez.
- Açık adisyonun yanıtında `centerRules`: adisyonun kendi merkezindeki kurallar, merkezi yoksa `{}`. Varsa menü paketindekinin önündedir: bir merkezin kasasında açılan satış başka kasada ödenebilir. Alan yoksa paketten okunur.
- Kesintide açılmış masa, kişi sayısı kuralı o arada açılsa da geri çevrilmez.

`GET /pos/print/kit` hazırlık yerlerini `centerRoutes: { "terminal": "merkez" | null, "tables": { "masa": "merkez" | null }, "routes": { "merkez": { "destinations", "fallback" } } }` ile verir. Masa `tables` içindeyse onun değeri, değilse (masasız satış da) `terminal` geçer; boş değer genel yönlendirmedir. Şubede seçim yoksa alan gelmez. Ana kasa başka cihazın masasız siparişini basarken kendi merkezine bakar.

| Kod | Durum |
| --- | --- |
| 400 `POS_REVENUE_CENTER_CATEGORY_INVALID` | Seçilen kategori işletmenin menüsünde yok ya da KDV listesinde iki kez yazılmış |
| 400 `POS_TAX_RATE_INVALID` | Yazılan KDV oranı işletmede tanımlı değil |
| 400 `POS_REVENUE_CENTER_STATION_INVALID` | Hazırlık yeri bu şubede kullanımda değil, kendisiyle değiştirilmiş ya da iki kez yazılmış |
| 409 `REVENUE_CENTER_NAME_TAKEN` | Şubede bu adda merkez var (büyük küçük harf ayrılmaz) |
| 409 `REVENUE_CENTER_LIMIT` | Şubede 30 merkez sınırı |
| 404 `REVENUE_CENTER_NOT_FOUND` | Merkez yok ya da kaldırılmış |
| 400 `POS_REVENUE_CENTER_MEMBER_INVALID` | Eklenen kişi bu şubede çalışmıyor |
| 400 `POS_REVENUE_CENTER_INVALID` | Bağlanacak merkez bu şubede kullanımda değil |

## Raporlar

- `GET /sales-reports/matrix?dim=revenueCenter`: satır merkez, sütun gün (ya da seçilen `bucket`). `measure` ve ürün süzgeçleri öteki kırılımlardaki gibidir. Eski sunucu 400 döner.
- `GET /sales-reports/register?groupBy=revenueCenter`: kasa özetinin merkez kırılımı.
- `dim=revenueCenterGroup` ve `groupBy=revenueCenterGroup`: satır, merkezin grubu. Gruba alınmamış merkezler "Merkez grubu yok" satırında toplanır. Grup işletmenin bütün şubelerinde ortaktır; farklı harflerle yazılan ad kayıtlı yazımına çevrilir. Listede `groups` yoksa sunucu eskidir, `groupName` gönderilmez.
- Merkezi olmayan satış "Gelir merkezi yok" satırındadır; satırların toplamı dönemin net cirosudur. Birden çok şubede aynı adlı merkezler tek satırda toplanır; ayırmak için şube süzgeci kullanılır.
- Bölüm kırılımı (`dim=section`) olduğu gibi kalır.
