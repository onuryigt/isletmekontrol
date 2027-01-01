# Teslimat bölgesi, kurye paket sınırı ve kurye teslimat raporu: ekran sözleşmesi

Sunucu ve panel ekranı hazır (bölgeler, kurye sınırı, kurye raporu, adresin mahallesi). Kasada mahalle sorma, ücret gösterme ve otomatik kurye atama ekranı yapılmadı. Yeni alanların hepsi isteğe bağlıdır; bölge tanımlanmamış şubede ve bu alanları göndermeyen ekranda davranış değişmez. Tutarlar kuruş ve KDV dahildir; oranlar baz puandır (`2000` = %20). Harita ve canlı konum yoktur.

**Yetenek bayrakları** (paket panosu `GET /pos/terminal/delivery` ve yönetim `GET /pos/delivery/:branchId` kökünde):

- `acceptsZones: true`: bu sözleşmenin tamamı çalışır. Yoksa sunucu eskidir, yeni alan göndermeyin.
- `zonesActive: true`: şubede en az bir etkin bölge var. Sipariş ekranı mahalleyi yalnız o zaman sormalı ve ücreti göstermelidir.

## 1. Bölge tanımlama

Yönetim uçları `POS_MANAGE` ister (`403`); başka hesabın şubesi ya da bölgesi `404`.

| Uç | İş |
|---|---|
| `GET /pos/delivery/:branchId/zones` | `{ zonesActive, zones: [...] }` |
| `POST /pos/delivery/:branchId/zones` | Ekler, `201` ve bölge |
| `PUT /pos/delivery/:branchId/zones/:id` | Bölgenin tamamını yazar, `200` ve bölge |
| `DELETE /pos/delivery/:branchId/zones/:id` | `{ "ok": true }`. Geçmiş siparişte ad ve ücret kalır. |
| `GET /pos/terminal/delivery/zones` | Kasada aynı liste (kasa oturumu) |

```json
{ "name": "Yakın", "neighborhoods": ["Caferağa", "Osmanağa"], "minimum": 5000, "fee": 2990, "taxRateBp": 2000, "active": true, "sortOrder": 0 }
```

| Alan | Değer | Gönderilmezse |
|---|---|---|
| `name` | 1-60 harf, şubede tek | zorunlu |
| `neighborhoods` | 1-200 mahalle, her biri en çok 80 harf | `everywhere` yoksa zorunlu |
| `everywhere` | `true`: mahallesi başka açık bölgede yazmayan bütün adresler; `neighborhoods` okunmaz, yanıtta `[]` gelir | `false` |
| `minimum` | En az sepet, teslimat ücreti hariç. `0`: sınır yok. | `null`: şubenin en az tutarı geçerli |
| `fee` | Teslimat ücreti | `0` |
| `taxRateBp` | Ücretin KDV oranı; ücret varsa zorunlu | `0` |
| `active`, `sortOrder` | | eski değer (yenide `true`, sona) |

`PUT` tam kayıttır: `minimum` ve `fee` gönderilmezse eski değer kalmaz.

**Bütün adreslere tek ücret:** tek kayıt, `{ "name": "Bütün adresler", "everywhere": true, "fee": 4000, "taxRateBp": 2000 }` (`acceptsEverywhereZone: true` olan sunucuda). Mahalle sorulmaz, `quote` yanıtında `neighborhood` `null` gelir. Mahalleli bölgelerle birlikte de çalışır: önce onlar aranır. Adreste onlardan birinin adı mahalle olduğu yazmadan geçiyorsa ("Göztepe Sokak") ya da adreste iki mahalle yazıp yalnız biri listedeyse ("Moda Mah. 5 Yeni Mah. 4") ücret tahmin edilmez, `400 DELIVERY_ZONE_UNKNOWN` döner.

Hatalar: `409 DELIVERY_ZONE_NAME`; `409 DELIVERY_ZONE_EVERYWHERE` + `{ zoneName }` (şubede açık böyle bir bölge var); `409 DELIVERY_ZONE_OVERLAP` + `{ neighborhood, zoneName }` (mahalle başka etkin bölgede); ad, mahalle ya da KDV oranı eksikse `400`. Şube başına en çok 100 bölge.

Yalnız mahalle adı karşılaştırılır: büyük-küçük harf, Türkçe harf, nokta ve sondaki "Mah.", "Mh.", "Mahallesi" fark yaratmaz. Aynı adlı mahalle birden çok ilçedeyse ilçesi ayraç içinde yazılır: `Cumhuriyet (Şişli)`. Böyle bir kayıt yalnız adreste o ilçe de geçiyorsa ya da mahalle alanında ilçesiyle seçildiyse tutar. İlçe anlaşılmıyorsa `400 DELIVERY_ZONE_UNKNOWN` döner ve iletisi ilçeyi ister. İlçesiz kayıt, ilçesi tutmayan adresleri alır.

## 2. Adresin mahallesi

`POST /pos/terminal/delivery/customer` gövdesine `neighborhood` (en çok 80 harf) eklendi; `POST …/customers` yanıtındaki adreslerde de gelir (`""`: girilmemiş).

- Alan doluysa bölge **yalnız** ondan bulunur. Ekran bölge listesindeki mahallelerden seçtirmelidir.
- Alan boşsa sunucu açık adresteki "… Mah." yazımından okur. Kayıtlı adresler ve eski ekran böyle çalışır.
- Alan gönderilmeden kayıtlı adresin metni değiştirilirse eski mahalle silinir; metin aynıysa kalır.

## 3. Sipariş öncesi hesap

`POST /pos/terminal/delivery/quote` hiçbir şey kaydetmez. Gövde: `{ "addressId": "…" }` ya da `{ "neighborhood": "…", "address": "…" }`.

```json
{ "zonesActive": true, "zone": { "id": "…", "name": "Yakın" }, "neighborhood": "Osmanağa", "minimum": 5000, "fee": 2990, "feeTax": 498, "taxRateBp": 2000 }
```

Bölge yoksa `zonesActive: false`, `zone: null`, `fee: 0` ve şubenin `minimum` değeri gelir. Bölge dışı adreste siparişle aynı `400` döner. Başka şubenin adresi `404`.

## 4. Sipariş

`POST /pos/terminal/delivery/orders` gövdesi değişmedi. Ücreti sunucu koyar; ekran tutar göndermez (bilinmeyen alan `400`). Kural yalnız işletmenin kendi aldığı adrese teslimde işler; gel-al ve platform siparişinde bölge aranmaz, ücret eklenmez.

Bölge varsa yanıta `zoneName` ve `deliveryFee` eklenir; `total` ücreti içerir:

```json
{ "id": "…", "ticketId": "…", "total": 12990, "duplicate": false, "zoneName": "Yakın", "deliveryFee": 2990 }
```

| Durum | Kod | Ek alan | Ekranda |
|---|---|---|---|
| `400` | `DELIVERY_OUT_OF_ZONE` | | Bölge dışı; sipariş alınmaz |
| `400` | `DELIVERY_ZONE_UNKNOWN` | | Mahalleyi sorun, adresi kaydedip yeniden gönderin |
| `400` | `DELIVERY_ZONE_MINIMUM` | `zoneName, minimum, cartTotal` | Eksik tutar `minimum - cartTotal` |
| `409` | `DELIVERY_ONLINE_CONFIRMATION` | ücret varsa `total, deliveryFee` | Tutarı yeniden gösterip onaylatın |

Çevrimiçi ödemede `confirmedOnlineKurus` **ücret dahil** toplamdır. Tahsilattan önce `quote` ile ücreti ekleyin.

Ücret adisyonda ayrı satırdır: `kind: "FEE"`, adı "Teslimat ücreti". Fişte ve satışta da ayrı satır olarak kalır; mutfağa gitmez, stok düşmez, ürün adedine sayılmaz, indirim, kampanya ve servis ücreti ona uygulanmaz. Bölge sonradan değişse de verilmiş siparişin ücreti değişmez.

## 5. Raporlarda ücret

Aynı kuruş her yerde vardır: fişin KDV tablosu, gün sonu ve kanal raporları. Alanlar toplamın **içindedir**, üstüne eklemeyin.

- Pano siparişi ve sipariş geçmişi: `zoneName`, `deliveryFee`; geçmiş ayrıntısında `deliveryFeeTax`.
- `GET /pos/delivery/:branchId/orders` → `channels[]`: `deliveryFee`, `deliveryFeeTax`. CSV'de ücret sütunları yalnız ücret varsa çıkar.
- `GET /finance/closings/form` → `deliveries[]`: ücret varsa `deliveryFee`, `deliveryFeeTax`.
- `GET /sales-reports/channels`: ücret varsa "Teslimat ücreti" bölümü (`label, receipts, fee, vat`). Bölüm ve sütun başlıklarının çevirisi ekran sözlüğüne eklenmelidir.
- Kasa raporunun ürün dökümünde "Teslimat ücreti" kategorisi: tutarı var, adedi `0`.
- Satış raporlarında (satış sayıları, zaman kırılımı, personel) da öyle: satırının tutarı vardır, adedi `0` gelir; fiş başına ürün sayısına girmez. Reçetesiz ürün ve ürün eşleme listelerinde çıkmaz.

## 6. Kurye paket sınırı

`POST /pos/delivery/:branchId/settings` gövdesine `courierLimit` (0-100, `0`: sınır yok) eklendi. Gönderilmezse kayıtlı değer kalır. Sayılan: kuryenin üstündeki, teslim edilmemiş ve kapanmamış paketler. Panoda `couriers[].full: true` ise kurye seçtirmeyin.

`POST /pos/terminal/delivery/orders/:id`, `action: "call"`:

- `{ "action": "call", "shiftId": "…" }`: bugünkü gibi. Kurye doluysa `409 DELIVERY_COURIER_FULL` + `{ limit, active }`; başka kurye seçtirin.
- `{ "action": "call", "auto": true }`: en az paketi olan, sınırı dolmamış açık kuryeye atar. Hepsi doluysa `409 DELIVERY_COURIER_NONE_FREE` + `{ limit }`.

Denetim şube kilidi altındadır; iki kasa aynı anda atasa da sınır aşılmaz. Sınır düşürülürse kuryenin elindeki paketler geri alınmaz.

### Kurye bekleyen paket

Aynı ayar gövdesine `courierMinutes` (0-180, `0`: kapalı) eklendi; gönderilmezse kayıtlı değer kalır. Süre paket "Hazır" olunca başlar, kurye atanınca biter. Yalnız işletmenin kendi kuryesinde ve kurye ataması (`assign`) açıkken işler.

- `orders[].courierWait`: paketin kuryesiz beklediği dakika, beklemiyorsa `null`.
- `orders[].courierLate`: süre doldu. Satırda "Kurye bekliyor · 6 dk" gösterin.
- Panonun kökünde `courierLate: ["sipariş"]`: yeni kimlik gelince `urgent` gibi bir kez ses verin. Panel yanıtında `branch.courierMinutes` hiç ayarlanmamış şubede `0` gelir; alan yoksa sunucu eskidir, ayarı göstermeyin ve göndermeyin.
- Yalnız uyarıdır: sunucu kuryeyi kendiliğinden atamaz, siparişi durdurmaz.

### Birlikte gidecek paketler

Kasa panosunda (`GET /pos/terminal/delivery`) her siparişte `together` alanı vardır; öneri yoksa `null`, alan hiç yoksa sunucu eskidir. Yalnız işletmenin kendi kuryesinde ve kurye ataması açıkken dolar.

```json
{ "by": "PLACE", "name": "Caferağa", "orders": [{ "id": "…", "number": 43, "address": "Moda Cad. 1" }], "soon": [{ "number": 45, "minutes": 4 }], "couriers": [{ "shiftId": "…", "numbers": [40, 41] }] }
```

- Hazır pakette `by: "PLACE"`: aynı mahalle. Mahalle önce açık bölgelerin mahalle listesinde aranır; yoksa adres kaydındaki alandan, o da boşsa "… Mah." yazımından okunur. İlçesi ya da teslimat bölgesi farklı yazılmış aynı adlı mahalleler ayrıdır. O mahalleye giden yoksa ve iki paketten birinin mahallesi bilinmiyorsa `ZONE`: aynı teslimat bölgesi (bütün adresleri alan bölge sayılmaz).
- `orders`: kuryeye hazır en çok 30 paket. İlçesi yalnız açık adreste yazan aynı adlı mahalleler ayırt edilemez; ekran `address` alanını göstermelidir. `soon`: on dakika içinde hazır olacak en çok beş paket, yalnız bilgi; söylenen süresi beş dakikadan çok geçmiş paket yazılmaz. `couriers`: aynı yere paketi olup yola çıkmamış, sınırı dolmamış kuryeler.
- Kuryeye verilmiş pakette `by: "COURIER"`: aynı kuryedeki, yola çıkmamış öteki paketler.

`POST /pos/terminal/delivery/orders/:id` gövdesine `together: ["sipariş"]` (en çok 30) eklendi; yalnız `call` ve `handover` adımında geçer, ötekinde `400`. Paketlerin hepsi birlikte yazılır, biri olmazsa hiçbiri değişmez:

- `409 DELIVERY_TOGETHER_CHANGED` + `{ numbers }`: paket artık hazır değil, başkasına verildi ya da platform iptal etti. Panoyu yenileyip yeniden seçtirin.
- `409 DELIVERY_TOGETHER_LIMIT` + `{ limit }`: seçilenler kuryenin sınırına sığmıyor. `auto` yalnız hepsine yeri olan kuryeyi seçer.

Ekran ret nedenini, açık siparişin adımı değişse de göstermelidir.

Platform siparişinde adım platforma da bildirilir. Birlikte gönderilen paketlerden birinin bildirimi hata verirse bizde hiçbiri değişmez, ama öncekiler platforma bildirilmiş olabilir. Aynı istek yinelenince düzelir.

Öneridir: hiçbir paket kendiliğinden eklenmez, mesafe ve yol hesaplanmaz.

## 7. Kurye teslimat raporu

`GET /pos/delivery/:branchId/courier-deliveries?courier=&from=&to=&page=0`, yetki `POS_MANAGE`. Günler `YYYY-AA-GG` iş günüdür, en çok 92 gün; ikisi de boşsa bugün, yalnız `to` verilirse o gün. Geçersiz gün, ters aralık ya da bozuk `courier` `400`. `courier` boşsa hepsi; değer `couriers[].key` alanından alınır.

```json
{
  "from": "2027-03-01", "to": "2027-03-01", "timezone": "Europe/Istanbul", "currency": "TRY", "courier": "…",
  "couriers": [{ "key": "…", "kind": "MEMBER", "name": "Ali", "delivered": 2, "total": 33000, "cash": 11500, "card": 21500, "online": 0, "deliveryFee": 3000, "returnedTotal": 0, "averageMinutes": 24 }],
  "totals": { "delivered": 2, "total": 33000, "cash": 11500, "card": 21500, "online": 0, "deliveryFee": 3000, "returnedTotal": 0 },
  "page": 0, "pageSize": 50, "count": 2,
  "rows": [{ "id": "…", "ticketId": "…", "number": 12, "courierKey": "…", "courierName": "Ali", "channel": "DELIVERY", "paymentChannel": "CARD", "zoneName": "Yakın", "total": 21500, "deliveryFee": 1500, "refundedTotal": 0, "createdAt": "…", "completedAt": "…", "closedAt": "…", "minutes": 24 }]
}
```

`kind`: `MEMBER` (personel), `CARRIER` (dış kurye firması), `PLATFORM`, `UNASSIGNED`. `couriers` seçimden bağımsız olarak aralığın bütün kuryeleridir (seçim listesi); `totals` ve `rows` seçilen kuryenindir, yeni teslimat üstte. Aynı günler için `total`, kasa raporundaki kurye satırıyla aynıdır. İade toplamdan düşülmez, `returnedTotal` ve `refundedTotal` alanlarında ayrı durur. Aralıkta birden çok para birimi varsa tutarlar ve `currency` `null` gelir, adetler kalır.

## Paketler nerede bekliyor

`GET /pos/delivery/:branchId/courier-deliveries/delays?courier&from&to` (`delivery-delays.ts`): kurye raporuyla aynı paketler ve aynı yetki. Her paketin süresi dört aşamaya ayrılır: onay (`created_at` → `accepted_at`), hazırlama (→ `prepared`), kurye bekleme (→ `handover`), yol (→ `completed_at`). En uzun süren dörtte bir, ötekilerle ortanca süreleri üzerinden karşılaştırılır (geç basılan tek adım sonucu değiştirmez); fazlalığı en büyük olan aşama `main` olur.

- 20 paketten azsa `slow` boştur. Fark 10 dakikadan azsa `main`, `hours` ve `zone` boştur.
- Saat dilimi (en çok iki saat, sipariş saatine göre) ve bölge yalnız uzun sürenlerin en az yarısı oradaysa ve payı genel payın bir buçuk katıysa yazılır.
- Saati müşterinin seçtiği siparişler sayılmaz; adımı eksik paketler `skipped` içindedir. Yeniden yola çıkan paket ilk çıkışında yola çıkmış sayılır. Anlar düğmelere basılan zamandır.

## Kurye paket sınırı önerisi

`GET /pos/delivery/:branchId/courier-deliveries/limit` (`courier-limit.ts`, panel yetkisi; panel yanıtında `courierLimitAdvice: true` varsa sorun): `{ days: 90, limit, tours, skipped, usual, long, sizes: [{ size, tours, minutes, long }], advice }`. Hiçbir ayarı değiştirmez.

- Tur: aynı kurye vardiyasında, ilk paketten sonra on dakika içinde ve turun ilk tesliminden önce yola çıkan paketler. Yalnız işletmenin kendi kuryesi ve teslim edilen paket sayılır.
- Ölçü yol süresidir (`handover` → `completed_at`). Söz verilen saat çoğu siparişte yazılmadığı için gecikme oranı kullanılmaz. Yeniden yola çıkan paket turun boyuna girer, süresi sayılmaz. Birden çok teslimi iki dakika içinde basılan tur ölçülmez (`skipped`).
- `usual`: en az on turu olan en küçük tur boyunun ortanca yolu. `long`: bunun 1,5 katı ya da on dakika fazlası, hangisi büyükse. Paketlerinin ortalama yolu bundan uzun olan tur uzundur.
- `advice`: `{ limit, tours, long, otherTours, otherLong }`. `limit + 1` ve daha çok paketli turlarda uzun tur payı ötekilerin en az 1,5 katıysa, iki yanda da en az on tur varsa ve fark rastlantıyla açıklanmıyorsa gelir. Ayrıca aynı saatlerin içinde (pazar, cuma-cumartesi ve öteki günler ayrı) kalabalık turun ortanca yolu en az beş dakika ve olağanın dörtte biri kadar uzun olmalıdır: akşam trafiği tek başına öneri çıkarmaz. Şubenin sınırı (`limit`) zaten bu kadar ya da daha sıkıysa da döner; ekran sınırın kayıtlara uyduğunu yazar.
- Bilinen sınır: durak başına beş dakika gibi küçük uzama çoğu zaman söylenmez. Ekran sınırın kurye beklemeyi uzatabileceğini söyler.
