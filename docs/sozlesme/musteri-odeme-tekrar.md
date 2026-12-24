# Müşteri uygulaması: ödeme, hediye ve iade isteklerinde tekrar

Sunucu hazır; ekranların yapacağı iş aşağıda. Bugünkü ekran hiçbir alan göndermeden aynen çalışır.
Amaç: ağ koptuğunda aynı para ikinci kez alınmasın, ikinci kez verilmesin, kullanıcı sonucu görsün.

## Ortak kural

- **Yetenek bayrağı:** `acceptsRequestId: true`. Yoksa (eski sunucu) `clientRequestId` gönderilmez; bilinmeyen alan 400 alır.
  Bayrağın yeri: `GET /mobile-app/me`, `GET /mobile-admin/payments`, `GET /mobile-admin/payments/:id/refunds`.
- **`clientRequestId`** (UUID, isteğe bağlı): kullanıcı düğmeye bastığında bir kez üretilir. Yanıt gelmezse (ağ hatası, 5xx,
  `PAYMENT_PENDING`) **aynı kimlikle** yinelenir. İçerik değişirse (tutar, alıcı, not, kalem) yeni kimlik üretilir.
- Aynı kimlik ve aynı içerik: ilk sonuç, `duplicate: true` ile. Başka içerik, kişi ya da hesap: 409 `REQUEST_ID_REUSED`.
- Reddedilen (4xx) istek kimliği tüketmez. İki istisna: `PAYMENT_FAILED` ve `REFUND_FAILED` sonuçtur; aynı kimlik aynı reddi
  döndürür, yeni deneme yeni kimlik ister.

## Üye uçları (`x-member-session` başlığı)

| Uç | Gövde | Yinelenince |
| --- | --- | --- |
| `POST /mobile-app/payments` | `amount`, `note?`, `clientRequestId?` | aynı ödeme |
| `POST /mobile-app/gifts` | `toCode`, `points`, `note?`, `clientRequestId?` | aynı hediye, güncel `balance` |
| `POST /mobile-app/redemptions` | `productId`, `clientRequestId?` | aynı kod; kod kapandıysa `code: null`, `status` dolu |
| `POST /mobile-app/redemptions/:id/cancel` | değişmedi | `{ ok, balance, duplicate: true }`; puan ikinci kez eklenmez |
| `POST /mobile-app/pickup/:branchId/order` | değişmedi (`requestId` zorunlu) | aynı sipariş, tek tahsilat |
| `POST /mobile-app/orders` | değişmedi (`requestId`) | aynı sipariş ve ödemesi |

Gel-al ve masa siparişinde ayrı kimlik gerekmez: siparişin `requestId` değeri ödemeyi de korur. Ekran, sipariş sonuçlanana kadar
`requestId` değerini değiştirmemeli; reddedilen karttan sonra aynı `requestId` ile yeniden denenebilir.

```http
POST /mobile-app/payments
{ "amount": 5000, "note": "Hesap", "clientRequestId": "7a1f0c1e-3b0e-4c55-9d5b-0a9c6b7f2d11" }

201 { "id": "7a1f0c1e-3b0e-4c55-9d5b-0a9c6b7f2d11", "status": "PAID", "provider": "FAKE" }
201 { "id": "7a1f0c1e-...", "status": "PAID", "provider": "FAKE", "duplicate": true }
409 { "code": "PAYMENT_PENDING", "paymentId": "7a1f0c1e-...", "message": "Ödemenin sonucu bekleniyor. ..." }
409 { "code": "PAYMENT_FAILED", "message": "..." }
```

- `PAYMENT_PENDING`: "Ödemenin sonucu bekleniyor" gösterilir, birkaç saniye arayla **aynı kimlikle** yinelenir. Yeni ödeme
  başlatılmaz. Sunucu da dakikada bir sorar; kuruluş yanıt verince `PAID` ya da `FAILED` olur.
- `clientRequestId` göndermeyen ekranda, sonucu beklenen ödemeyle tutarı ve notu aynı olan istek onun tekrarı sayılır
  (`duplicate: true`). Sonuç belli olduktan sonra gelen istek yeni ödemedir; bu yüzden kimlik gönderilmelidir.
- `GET /mobile-app/me` artık `pendingPayments: [{ id, amount, note, createdAt }]` verir ("Sonucu bekleniyor" satırı) ve
  `payments[]` içinde `refundedAmount` taşır. `payments[]` listesine bekleyen ödeme girmez.
- Masa siparişinde ödeme alınamazsa yanıt 201 kalır: `{ "payment": null, "paymentError": "...", "paymentCode": "PAYMENT_PENDING" | "PAYMENT_FAILED" }`.
  Aynı adisyonu başka üye ödediyse `payment: null` gelir, hata alanı yoktur.

## Panel uçları

`GET /mobile-admin/payments`: `items[]` satırına `refundPending` ve `refundFailed` eklendi; `pending[]` sonucu bekleyen ödemelerdir
(aynı satır biçimi, `status: "PENDING"`, iade düğmesi yok).

| Uç | Gövde | Not |
| --- | --- | --- |
| `POST /mobile-admin/payments/:id/close` | `businessId`, `action`, `reason`, `clientRequestId?`, `approval?` | yanıta `refundPending`, `duplicate?` eklendi |
| `POST /mobile-admin/payments/:id/refunds` | `businessId`, `amount` ya da `lines`, `reason`, `clientRequestId?`, `approval?` | yanıtta `refund.status` |
| `POST /mobile-admin/payments/:id/refunds/:refundId/retry` | `businessId` | yeni; reddedilen iadeyi yeniden dener |
| `GET /mobile-admin/payments/:id/refunds` | | `refunds[]` satırında `status`, `error` |

İkinci onay (`docs/pos-4.md`, "Büyük iadede ikinci onay"): iki uç da 403 `POS_APPROVAL_REQUIRED` dönebilir; hiçbir tutar ayrılmamıştır.
Yanıttaki `approvers` listesinden biri seçilir, istek **aynı `clientRequestId`** ve `approval: { membershipId, pin, requestedAt }` ile
yinelenir. Onaylanan isteğin tekrarı onay istemez. Onaycı yoksa 403 `POS_NO_APPROVER`, kendi PIN'inde 400 `POS_APPROVER_SELF`.

İade durumu: `DONE` para döndü; `PENDING` ödeme kuruluşu yanıt vermedi, sunucu aynı işlem kimliğiyle yeniden sorar (ekranda "İade
sürüyor", düğme kapalı); `FAILED` adisyonda iade edildi ama kuruluş reddetti: para üyeye borçludur, "Yeniden dene" düğmesi gösterilir.
Bütün iadeler bitmeden ödeme `PAID` kalır; `refundedAmount` ayrılmış tutarı da içerir.

```http
POST /mobile-admin/payments/{id}/refunds
{ "businessId": "...", "lines": [{ "lineId": "...", "quantity": 1 }], "reason": "Eksik ürün", "clientRequestId": "..." }

200 { "refund": { "id": "...", "amount": 10000, "ticketAction": "REPOST", "status": "DONE" }, "payment": { ... }, "repost": "POSTED" }
409 { "code": "REFUND_FAILED", "message": "..." }                       hiçbir tutar ayrılmadı, yeniden denenebilir
409 { "message": "Ödeme bu arada değişti." }                            ödeme o anda adisyona işlendi: listeyi yenileyip yeniden deneyin (close)
409 { "code": "REFUND_OWED", "refundId": "...", "message": "..." }      adisyon iade edildi, para dönmedi: yalnız .../retry
```

## Satış ekranı

- Uygulamadan ödenmiş hesapta kasiyer **para vermez**: `REFUND`, `PAYMENT_VOID` ve `PAYMENT_RETURN` komutları "Mobil ödeme" tutarını
  kendiliğinden üyenin kartına gönderir, ödeme kaydı iade görünür. İade penceresine bu bilgi yazılmalı.
- Kendiliğinden işlenemeyen uygulama ödemesi (`postError`) kasada "Mobil ödeme" ile aynı tutarda elle işlenince ödeme kaydına
  bağlanır; sonraki iadesi de üyenin kartına gider. Tutar farklıysa bağlanmaz, iade panelden yapılır.
- Uygulama ödemesinin yöntemi değiştirilemez: 409 `MOBILE_PAYMENT_EDIT` (adisyon ve paket geçmişi).
- Hediye teslim kodu ucu `clientRequestId?` alır; gönderilirse aynı adisyonda yinelenen kod 404 yerine ilk sonucu döndürür.

## Ödeme kuruluşu bağlanırken (sunucu)

`src/mobile-app/mobile-pay.ts` arayüzü: `charge` ödeme kimliğini, `refund` ise `key` değerini istek kimliği (idempotency key) olarak
göndermeli; `find` ödeme kimliğiyle sonucu sormalı. `ok: false` yalnız kesin rette döner; zaman aşımı ve belirsizlik hata olarak fırlatılır.
`find`, bankada süren tahsilatta `PENDING`, kuruluşa hiç ulaşmamış istekte `NONE` döner: 2 dakikadan sonra `NONE` "para çekilmedi" demektir.
60 saniyede yanıt gelmezse sunucu sonucu belirsiz sayar ve sonra sorar.
Bu üçünü desteklemeyen kuruluş bağlanmamalıdır.
