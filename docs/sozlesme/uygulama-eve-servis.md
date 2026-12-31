# Üye uygulamasından eve servis

Üye, uygulamada "Gel-al" yanında "Eve servis" seçer; sipariş var olan paket panosuna düşer. Bölge, ücret, en az tutar, kurye ve kapıda ödeme kuralları paket servisinkidir (`teslimat-bolgesi.md`).

## Şube ayarı

`PUT /pos/delivery/:branchId/app` gövdesinde `delivery: true`. Kapalı gelir. Telefon siparişi açık ve QR menü yayında değilse açık olsa da alınmaz. `GET` yanıtında `delivery` alanı yoksa sunucu eskidir, anahtar gösterilmez.

`GET /mobile-app/branches` her şubede `pickup` ve `delivery` döner.

## Uçlar (üye oturumu: `x-member-session`)

| Uç | Ne yapar |
| --- | --- |
| `GET /mobile-app/pickup/:branchId/delivery` | `{ currency, phone, zonesActive, everywhere, neighborhoods, addresses: [{ id, address, neighborhood, note, phone }] }` |
| `POST /mobile-app/pickup/:branchId/delivery` | `{ delivery }` → `{ fee, minimum }`. Hiçbir şey kaydetmez. |
| `GET /mobile-app/pickup/:branchId?delivery=1` | Eve servis menüsü |
| `POST …/quote`, `POST …/order` | Gövdede `delivery` varsa eve servistir |

`delivery`: `{ addressId, note?, phone? }` ya da `{ address, neighborhood?, phone?, note? }`. Üyenin kayıtlı telefonu varsa `phone` gerekmez.

- Hesapta `total` teslimat ücretini içerir, ücret `deliveryFee` alanında ayrıca yazar. En az tutar ücretsiz sepetle karşılaştırılır.
- Hesap yanıtında `acceptsSeenTotal: true` varsa siparişe ekranda yazan toplam `seenTotal` olarak eklenir (gel-alda da). Tutar bu arada değiştiyse sipariş açılmaz, para alınmaz: 409 `APP_TOTAL_CHANGED`, yeni tutar `total` alanında.
- `APP_DELIVERY_OFF` (403): şube almıyor. `DELIVERY_OUT_OF_ZONE`, `DELIVERY_ZONE_UNKNOWN` (400): bölge kuralı. `QR_MINIMUM` (400): en az tutar.
- İzlemede `delivery: true`; durum `PENDING`, `PREPARING`, `ON_WAY`, `SERVED`, `REJECTED`. Kurye bekleyen paket `PREPARING` görünür: "hazır" yazısı üyeyi şubeye çağırırdı. Yola çıkınca bir kez bildirim gider.

## Kurallar

- **Kayıtlı adres, üyenin kendi siparişinde yazdığıdır.** Müşteri kartındaki adres, not ve konum üyeye hiç gitmez: üye başkasının numarasını yazmış ya da kasiyer kartı gerçek sahibinin adresiyle düzeltmiş olabilir. `addressId` uygulama siparişinin kimliğidir.
- Yazılan adres, telefon ve not `mobile_orders.home_cipher` içinde şifreli durur, şubenin adres saklama süresi (`retention`) dolunca silinir.
- Üye silinince bu kayıtlar, bitmiş eve servis siparişlerinin notu ve yalnız onun siparişleri için açılmış müşteri kartı da silinir. Süren siparişinki kalır.
- Sipariş müşteri kartına bağlanır (yoksa açılır, kayıtlı ad değişmez), adisyonun müşterisi ise üyenin kendisidir. Kartın carisi ve o telefona ait puan kullanılmaz.
- Uygulama karttaki hiçbir şeyi değiştirmez. Aynı adres ve mahalle kartta varsa o kullanılır, yoksa yeni adres eklenir. Kurye notu adrese değil siparişin notuna yazılır.
- Uygulamanın açtığı kartın türü "Uygulama" yazar, tanımlı tür değildir: türe özel kampanya hesapta görünmeden adisyona gelmez.
- Uygulamadaki gel-al indirimi eve serviste geçmez; fiyat, uygulamanın fiyat kaynağıdır.
- "Uygulamadan öde" tutarı teslimat ücretiyle birlikte alınır. Tahsilat doğrulanmadan onay, hazır, yola çıkış ve teslim adımları geçmez.
- `mobile_orders.kind` eve serviste de `PICKUP`'tır (paket panosuna bağlı uygulama siparişi); tür `pos_deliveries.channel` alanındadır. Göç: `20270301287450_eve_servis_adresi`.
