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
- Yanıt: `{ "ticketId", "number", "refundId", "saleId", "amount", "restock", "lines", "payments", "duplicate" }`. Aynı `clientOpId` ikinci kez yazılmaz.

## Onay

Hesap sahibi dışında herkes başka bir yetkilinin PIN'ini ister; iade ve onay yetkisi olan yönetici de. İlk istek 403 `POS_APPROVAL_REQUIRED` döner, `approval` ile yeniden gönderilir. Onaylayacak kimse yoksa 403 `POS_NO_APPROVER`. Bu uçta uzaktan onay yoktur.

## Yapılamadığı durumlar

- Kasa kapalı ya da gün kapanmış: 409, adisyon iadesindeki kodlarla.
- Yazar kasa bağlı: 409 `POS_LOOSE_REFUND_FISCAL`. Cihaz iadeyi asıl fişe bağlar.
- Bağlantı yok: kullanılamaz.

## Nasıl kaydolur

Arkada numaralı, ödemesiz ve kapalı bir adisyon oluşur; sebebi "Fişsiz iade"dir. Mutfağa gitmez, iptal satışı yazılmaz. Para açık kasadan çıkar; iade fişi (`<numara>-İ1`) ciroya, KDV'ye, ürün ve gün sonu raporlarına eksi yazılır. İade raporunda ve adisyon ayrıntısında `kind` değeri `LOOSE`, adı "Fişsiz iade"dir. Muhasebe aktarımına satışı beklemeden gider. Geri alması yoktur.
