# Fişsiz iade: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Müşteri ürünü getirir ama adisyon bulunamazsa ürün, yöntem ve sebep seçilerek iade edilir. Varsayılan kapalıdır.

- Ayar: satış ekranı ayarlarında `looseRefund` (işletme, profil ya da terminal). Kapalıysa düğme gösterilmez; istek 403 `POS_LOOSE_REFUND_OFF` alır.
- Adisyon bulunabiliyorsa oradan iade edilir (`REFUND`): ekran bu yolu önce önermelidir.

## `POST /pos/loose-refunds`

```json
{ "clientOpId": "uuid", "items": [{ "menuItemId": "uuid", "quantity": 1, "options": [], "components": [], "note": null }],
  "methodId": "uuid", "amount": 25000, "restock": false,
  "reason": "sebep", "reasonNote": null, "approval": { "membershipId": "uuid", "pin": "0000" } }
```

- En çok 40 ürün. Seçenek, menü bileşeni ve açık fiyatlı üründe `unitPrice` adisyona eklemedeki gibidir. Tükenen, şubede satışa kapatılan ya da satış saati dışındaki ürün de iade edilir; kalan adet değişmez.
- `amount` kuruştur ve isteğe bağlıdır: boşsa ürünlerin bugünkü fiyatı. Daha azı ürünlere oranla bölünür, fazlası 400 `POS_REFUND_INVALID` alır.
- `restock` boşsa ürün stoğa dönmez.
- Sebepler `GET /pos/terminal/ops` içindeki `reasons.REFUND` listesidir.
- Yöntem: nakit, kart, yemek kartı ya da mobil. Cari, puan, Ödenmez ve ödeme cihazına bağlı yöntem 400 `POS_REFUND_INVALID` alır.
- Yanıt: `{ "ticketId", "number", "refundId", "saleId", "amount", "currency", "restock", "lines", "payments", "duplicate" }`. Aynı `clientOpId` ikinci kez yazılmaz.

## Para birimi

Adisyonsuz zayi (`POST /pos/waste`) için de aynıdır.

- `expectedCurrency` (isteğe bağlı, üç harf): kasiyerin tutarı gördüğü birim. İşletmenin birimi bu arada değiştiyse hiçbir şey yazılmaz, 409 `POS_CURRENCY_CHANGED` döner: `{ "currency": "USD", "expectedCurrency": "EUR" }`. Alan verilmezse kayıt işletmenin o anki biriminde yazılır.
- Önce `clientOpId` aranır. Kayıt varsa birim değişmiş olsa da ilk sonuç `duplicate: true` ve kendi birimiyle döner.
- Yanıttaki `currency` kaydın birimidir; `POST /pos/waste/:id/undo` yanıtında da vardır.
- Yazmadan sorgu: `GET /pos/ops/:clientOpId`. İşlem fişsiz iade ya da adisyonsuz zayiyse yanıta `loose` eklenir; içeriği o ucun `duplicate: true` yanıtıdır. `applied: false` kesin değildir: istek hâlâ yolda olabilir.
- Vazgeçme: `POST /pos/ops/:clientOpId/close` (gövdesiz). İşlem yazılmışsa sorgunun `applied: true` yanıtı döner ve bir şey kapanmaz. Yazılmamışsa kimlik kapanır, yanıt `applied: false, closed: true` olur; sonra gelen aynı istek 409 `POS_OPERATION_CLOSED` alır ve yazılmaz. Kapanışın süresi yoktur, günler sonra gelen istek de aynı yanıtı alır. Yalnız fişsiz iade ve adisyonsuz zayi içindir; ödemede `abandon` kullanılır. Uç, yazılmamış bir kimliğin ödeme olduğunu bilemez; kapatılırsa aynı kimlikle gelen `PAY` komutu da 409 `POS_OPERATION_CLOSED` alır. Desteklendiği, sorgunun `applied: false` yanıtındaki `acceptsClose: true` ile anlaşılır.
- Sunucunun desteklediği `GET /pos/terminal/menu` içindeki `terminal.acceptsExpectedCurrency: true` ile anlaşılır. Bu alan yoksa `expectedCurrency` gönderilmez; eski sunucu tanımadığı alana 400 verir.

## Onay

Hesap sahibi dışında herkes başka bir yetkilinin PIN'ini ister; iade ve onay yetkisi olan yönetici de. İlk istek 403 `POS_APPROVAL_REQUIRED` döner, `approval` ile yeniden gönderilir. Onaylayacak kimse yoksa 403 `POS_NO_APPROVER`. Bu uçta uzaktan onay yoktur.

## Yapılamadığı durumlar

- Kasa kapalı ya da gün kapanmış: 409, adisyon iadesindeki kodlarla.
- Yazar kasa bağlı: 409 `POS_LOOSE_REFUND_FISCAL`. Cihaz iadeyi asıl fişe bağlar.
- Bağlantı yok: kullanılamaz.

## Nasıl kaydolur

Arkada numaralı, ödemesiz ve kapalı bir adisyon oluşur; sebebi "Fişsiz iade"dir. Mutfağa gitmez, iptal satışı yazılmaz. Para açık kasadan çıkar; iade fişi (`<numara>-İ1`) ciroya, KDV'ye, ürün ve gün sonu raporlarına eksi yazılır. İade raporunda ve adisyon ayrıntısında `kind` değeri `LOOSE`, adı "Fişsiz iade"dir. Muhasebe aktarımına satışı beklemeden gider. Geri alması yoktur.

## Asıl adisyonu bulma

`GET /pos/receipts/match?items=<ürün>:<adet>[:<kimlik>_<kimlik>…][@<birim fiyat>],…` (personel oturumu, yalnız okur; en çok 40 satır) seçilen ürünlerin **hepsini** istenen adet kadar iade edilebilir olarak içeren ödenmiş adisyonları verir: son 30 gün, aynı şube, en yeni üç adisyon.

- Yalnız kişinin görebildiği adisyonlar gelir; kapanan ve geçmiş adisyon izinleri adisyon listesindekiyle aynıdır.
- Ücretli satırlar toplanır; ikram satırı sayılmaz. Paket ve platform siparişi kasadan iade edilmediği için gelmez. Menünün içindeki ürün tek başına aranmaz; menü kendisi aranır.
- Üçüncü parça seçilen seçenekler, porsiyon ve menü bileşenleridir (`_` ile ayrılır): yalnız hepsini içeren kalem uyar. `@` sonrası açık fiyatlı üründe elle yazılan fiyattır; tutan kalem öne alınır.
- Uyan kalemler birbirinden farklıysa (ör. Büyük ve Küçük, hangisi olduğu yazılmamış) ya da yazılan fiyat hiçbir kaleme uymuyorsa `lines` boştur ve `amount` gelmez. Kasa tutar yerine "Kalemi siz seçin" yazar, iade penceresi seçimsiz açılır.
- `rows[].lines` iade edilecek kalemler, `amount` o kalemler iade edilirse dönecek tutardır: indirim ve servis payı dahil, `refund-preview` ile aynı hesap.
- `blocked`: ürünün satıldığı ama iadesi yapılmış (`REFUNDED`, `at` son iadenin zamanı) ya da süren (`PENDING`) adisyonlar, en çok üç. Kasa bunu uyarı olarak yazar; para ikinci kez verilmesin.
- Kasa ekranı ürün seçildikçe arar; sonuç alanının yeri baştan ayrılıdır. Adisyona dokununca ayrıntısı açılır, "İade al" aranan kalemler seçili gelir. Geri dönülünce fişsiz iadede girilen ürün, tutar ve yöntem durur; iade tamamlanınca, uzaktan onaya gidince ya da adisyon yeniden açılınca silinir. Arama okunamazsa fişsiz iade yine yapılabilir.
- Adisyon ayrıntısında `can.refundByApproval`: kişinin iade yetkisi yok, yönetici onayıyla yapabilir.
