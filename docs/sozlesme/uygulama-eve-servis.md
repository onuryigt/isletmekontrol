# Üye uygulamasından eve servis

Üye, uygulamada "Gel-al" yanında "Eve servis" seçer; sipariş var olan paket panosuna düşer. Bölge, ücret, en az tutar, kurye ve kapıda ödeme kuralları paket servisinkidir (`teslimat-bolgesi.md`).

## Şube ayarı

`PUT /pos/delivery/:branchId/app` gövdesinde `delivery: true`. Kapalı gelir. Telefon siparişi açık ve QR menü yayında değilse açık olsa da alınmaz. `GET` yanıtında `delivery` alanı yoksa sunucu eskidir, anahtar gösterilmez.

`GET /mobile-app/branches` her şubede `pickup` ve `delivery` döner.

## Uçlar (üye oturumu: `x-member-session`)

| Uç | Ne yapar |
| --- | --- |
| `GET /mobile-app/pickup/:branchId/delivery` | `{ phone, zonesActive, everywhere, neighborhoods, addresses: [{ id, address, neighborhood, note }] }` |
| `POST /mobile-app/pickup/:branchId/delivery` | `{ delivery }` → `{ fee, minimum }`. Hiçbir şey kaydetmez. |
| `GET /mobile-app/pickup/:branchId?delivery=1` | Eve servis menüsü |
| `POST …/quote`, `POST …/order` | Gövdede `delivery` varsa eve servistir |

`delivery`: `{ addressId, note? }` ya da `{ address, neighborhood?, phone?, note? }`. Üyenin kayıtlı telefonu varsa `phone` gerekmez.

- Hesapta `total` teslimat ücretini içerir, ücret `deliveryFee` alanında ayrıca yazar. En az tutar ücretsiz sepetle karşılaştırılır.
- `APP_DELIVERY_OFF` (403): şube almıyor. `DELIVERY_OUT_OF_ZONE`, `DELIVERY_ZONE_UNKNOWN` (400): bölge kuralı. `QR_MINIMUM` (400): en az tutar.
- İzlemede `delivery: true`; durum `PENDING`, `PREPARING`, `ON_WAY`, `SERVED`, `REJECTED`. Kurye bekleyen paket `PREPARING` görünür: "hazır" yazısı üyeyi şubeye çağırırdı. Yola çıkınca bir kez bildirim gider.

## Kurallar

- **Kayıtlı adres yalnız üyenin kendi uygulama siparişlerinden gelir.** Üyenin telefonu doğrulanmamış olabilir: başkasının numarasını yazan üye o kartın adreslerini göremez, `addressId` ile kullanamaz.
- Sipariş müşteri kartına bağlanır (yoksa açılır, kayıtlı ad değişmez), adisyonun müşterisi ise üyenin kendisidir. Kartın carisi ve o telefona ait puan kullanılmaz.
- Aynı adres ikinci kez yazılmaz. Kurye notu değiştiyse siparişin notuna eklenir.
- Uygulamadaki gel-al indirimi eve serviste geçmez; fiyat, uygulamanın fiyat kaynağıdır.
- "Uygulamadan öde" tutarı teslimat ücretiyle birlikte alınır. Tahsilat doğrulanmadan onay, hazır, yola çıkış ve teslim adımları geçmez.
- `mobile_orders.kind` eve serviste de `PICKUP`'tır (paket panosuna bağlı uygulama siparişi); tür `pos_deliveries.channel` alanındadır. Göç yoktur.
