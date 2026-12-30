# Önceden ödenen ürün paketi (sunucu sözleşmesi)

"10 kahve" gibi bir paket menüdeki sıradan bir ürün olarak satılır. Adisyon ödenince üyeye hak doğar; sonraki gelişlerinde ürün paketten düşer. Tutarlar kuruştur.

## Para nasıl yürür

- Ciro ve fiş paketin satışındadır. Paketten alınan kalemin ana ürünü indirimle 0 ₺ olur; ek seçim farkı müşteriden alınır.
- Ayrı sayaç yoktur: kalan hak, satılan paketten ve ona bağlı kalemlerden hesaplanır. Kalem çıkarılır, iptal edilir ya da adisyon iptal olursa hak kendiliğinden geri gelir.
- Hakkı kullanılmış paketin parası geri verilemez, satışı iptal edilemez, bir kısmı başka adisyona ayrılamaz (409 `PACKAGE_RIGHTS_USED`, `used`). Kalemin tamamı taşınabilir, hakkı onunla gider. Kalan hakkın parası fişsiz iadeyle verilir, paket panelden sonlandırılır.
- Paketi satan adisyon yeniden açılınca hak askıya alınır (`SUSPENDED`), yeniden kapanınca aynı hak sürer.

## Panel: `/pos/packages` (`POS_MANAGE`)

Ekran: Satış ekranı, Menü ve fiyatlar, Ürün paketleri (`/panel/satis-ekrani/urun-paketleri`).

| Uç | İş |
|---|---|
| `GET ?businessId` | Paketler: `menuItemId, name, price, items, categories, quantity, dailyLimit, validDays, archived, sold, activeCount, leftTotal` |
| `POST`, `PUT :id` | `businessId, menuItemId, itemIds, categoryIds, quantity (1-1000), dailyLimit?, validDays?`. Bütün olarak yazılır; satılmış paketler değişmez |
| `POST :id/archive` | `archived`. Kapalı paket yeni hak doğurmaz, satılmış haklar kullanılır |
| `GET grants?businessId&state&packageId&memberId&q&page` | Satılan paketler ve `counts`. Durum: `ACTIVE`, `SOON` (son 5 gün), `USED`, `EXPIRED`, `SUSPENDED`, `UNASSIGNED` |
| `GET report?businessId&from&to` | Rapor (en çok 366 gün): `total` ve `packages[]` için `sold, revenue, used, usedValue, left, leftValue, expired, expiredValue`; `branches[]` için ilk dördü. Hakkın parası, fişte ödenen tutar ÷ hak sayısıdır. `left` bugünkü durumdur, döneme bağlı değildir; `expired` son günü dönemin içinde kalıp kullanılmadan biten haktır. Paket listesinde `report: true` yoksa sunucu bu ucu bilmez |
| `GET report/export` | Aynı rapor, üç sayfalı Excel: paketler, şubeler, müşterilerde kalan haklar |
| `PATCH grants/:id` | `note` zorunlu, `expiresOn` (`null` süresiz, geçmiş gün sonlandırır), `memberId` (yalnız hiç kullanılmamış pakette) |

Hatalar: 400 `PACKAGE_SCOPE`, `PACKAGE_SELF`, `PACKAGE_ITEM_INVALID`; 409 `PACKAGE_ITEM_TAKEN`. Kategori alt kategorilerini de kapsar; paket ürünü başka paketle alınamaz.

## Kasa

`GET /pos/terminal/packages?ticketId` → `member` (yoksa `null`; `blocked`) ve `packages: [{ id, name, total, used, left, dailyLimit, leftToday, expiresOn, daysLeft, lineIds }]`. `lineIds`: bu paketle alınabilecek kalemler. Yalnız kullanılabilir paketler gelir, süresi önce dolan önce.

Açık adisyonda paket satılıyor ama üye yoksa adisyon yanıtında `requiresPackageMember: true` gelir (yalnız tek adisyon yanıtında; adisyon listesi bu alanı taşımaz); karttan çekmeden önce müşteriyi isteyin. Üye değilse kasadan açılır: `kasadan-uye.md`.

Kullanma: `USE_PACKAGE { lineId, packageGrantId, quantity? }`. `quantity` kalemden azsa kalem bölünür. Geri alma: `REMOVE_DISCOUNT { lineId }`, indirim yetkisi istemez. Adisyon kaleminde `packageGrantId` doludur, indirimin adı paketin adıdır.

| Yanıt | Ne zaman |
|---|---|
| 422 `PACKAGE_MEMBER_REQUIRED` | Adisyonda üye yok. Paket satışının ödemesinde de gelir: önce `SET_CUSTOMER` |
| 409 `PACKAGE_EMPTY` (`left`), `PACKAGE_DAILY_LIMIT` (`left`, `dailyLimit`), `PACKAGE_EXPIRED` | Hak yetmiyor |
| 409 `PACKAGE_ITEM`, `PACKAGE_NOT_FOUND`, `PACKAGE_MEMBER_BLOCKED` | Kalem ya da müşteri uygun değil |
| 409 `PACKAGE_LINE` | Paketten alınan kalemin adedi, fiyatı ya da indirimi değiştirilmek istendi |
| 400 `POS_QUANTITY_INVALID` | Paket kesirli adetle satılmak ya da bölünmek istendi. Ürün bilgisinde `isPackage: true` gelir, kasa baştan önleyebilir |
| 400 `PACKAGE_OFFLINE` | İnternet yokken paket kullanılamaz; paket satışı yapılabilir |

Panelde kalemin ürününü değiştirme, hakkı doğmuş pakette 409 `PACKAGE_SOLD_LINE`, paketten alınmış kalemde 409 `PACKAGE_LINE` döner.

İnternet yokken ya da müşterinin telefonundan üyesiz ödenen paketin hakkı sahipsiz yazılır (`UNASSIGNED`); panelden müşteriye verilir.

Günlük sınır müşterinin aynı paketten aldığı bütün haklar için ortaktır; gün, paketin satıldığı şubenin takvim günüdür.

## Müşterinin gördüğü

- Uygulama: `GET /mobile-app/extras` yanıtında `packages: [{ id, name, items, total, left, leftToday, dailyLimit, expiresOn, daysLeft }]`. Yalnız üyenin kendi, kullanılabilir paketleri gelir; biten, süresi dolan ve askıdaki gelmez. `items` pakete giren ürün ve kategori adlarıdır.
- QR menü, kiosk ve uygulama menüsü: ürün paketse ve içindekiler tek tek alınca daha çok tutuyorsa üründe `separately` (kuruş) gelir, ekranda üstü çizili yazar. Panelde aynı alan `GET /pos/packages` yanıtındadır (`null` olabilir).
- `separately` elle girilmez, menüdeki güncel fiyattan hesaplanır: (ürün fiyatı × hak). Pakete farklı fiyatlı ürünler ya da kategori girmişse, ürün o menüde görünmüyorsa veya kiloyla satılıyorsa tek bir doğru tutar olmadığından yazılmaz.
- Kapak görseli ürünün kendi görselidir. Panel listesinde ve `GET /mobile-app/extras` içindeki `packages[]` satırında `imageUrl` olarak gelir (`null`: görsel yok; alan yoksa sunucu eskidir).
