# Kioskta üye girişi, puan kazanma ve harcama: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Yeni alanların hepsi isteğe bağlıdır. Ayar açılmadıkça kiosk menüsü, hesap ve sipariş yanıtı bugünküyle birebir aynıdır.

- Üye kart kodunu okutarak ya da telefonuna gelen SMS koduyla tanınır.
- Kart kodu yalnız **kazandırır**: kioskta kartın kimde olduğuna bakan görevli yoktur. **Harcamak için SMS kodu** gerekir.
- Kazanılan puan sipariş verilince yazılmaz; adisyon ödenince bir kez yazılır.

**Yetenek bayrakları**

| Nerede | Bayrak | Anlamı |
|---|---|---|
| `GET /pos/delivery/:branchId` kökü | `acceptsKioskMembers: true` | Panel, 1. bölümdeki iki ayarı gösterebilir |
| Kiosk menüsü | `kioskSettings.memberLogin` | Yalnız bu alan varsa üye girişi düğmesini gösterin ve yeni alanları gönderin |

Bayrak yoksa sunucu eskidir: bilinmeyen alan `400` verir, göndermeyin.

## 1. Panel ayarı

`GET` ve `PUT /pos/delivery/:branchId/kiosk` (yetki ve kurallar: `oneri-ve-kiosk.md`, 2. bölüm). `null` alanı varsayılana döndürür.

| Alan | Değer | Boşsa |
|---|---|---|
| `memberLogin` | `OFF`, `CARD`, `SMS`, `BOTH` | `OFF` |
| `memberSpend` | `false`: üye kioskta yalnız kazanır | `true` |

Harcama için işletmede `LOYALTY` türünde bir ödeme yöntemi de olmalıdır (`POST /pos/payment-methods`); yoksa hesap `NO_METHOD` der.

## 2. Kiosk menüsü

`GET /pos/qr/kiosk` yanıtında, sadakat modülü ve şubenin programı etkinse:

```json
{ "kioskSettings": { "memberLogin": { "card": true, "sms": true, "spend": true } } }
```

`sms: false`: ayar kapalı ya da sunucuda SMS sağlayıcısı bağlı değil. `spend: false`: harcama düğmesini göstermeyin (SMS yoksa harcama da yoktur).

## 3. Giriş uçları

Üçü de kioskun cihaz anahtarıyla (`Authorization: Bearer <deviceToken>`) çağrılır; gövdede menüden gelen `session` ve `ticketToken` bulunur. Giriş o oturuma bağlıdır.

| Uç | Ek alan | İş |
|---|---|---|
| `POST /pos/qr/kiosk/member/card` | `code` (okutulan QR ya da elle girilen kart kodu) | Üyeyi tanır |
| `POST /pos/qr/kiosk/member/code` | `phone` | SMS kodu gönderir |
| `POST /pos/qr/kiosk/member/verify` | `code` (6 hane) | Kodu dener, üyeyi tanır |

`member/code` yanıtı. Numara kayıtlı olmasa da aynıdır; ekran "Numara kayıtlıysa kod gönderildi" demelidir:

```json
{ "sent": true, "expiresInSeconds": 300, "retryAfterSec": 60 }
```

`member/card` ve `member/verify` yanıtı. Telefon, kart kodu ve tam ad dönmez:

```json
{
  "name": "Ayşe Y.", "method": "SMS", "balance": 3000,
  "program": { "type": "POINTS", "name": "Kart", "stampThreshold": null, "stampReward": null, "discountRateBp": null },
  "canSpend": true, "expiresInSeconds": 900
}
```

`member/verify` yanıtında ayrıca `past` vardır: üyenin uygulamadan ve bu şubenin kiosklarında SMS girişiyle (son 180 gün) verdiği son siparişlerin sepetleri, `uygulama-gecen-siparis.md` ile aynı biçimde, en çok 6. İptal ve ret, kartla verilen sipariş ve müşterisi kasada ya da fişten sonradan yazılan adisyon girmez; numara el değiştirdiyse önceki sahibinin siparişi gelmez. Kart koduyla girişte `past` yoktur, çünkü kart başkasının elinde olabilir. Ekran sepet boşken ilk üçünü gösterir, dokununca sepete ekler; sipariş kendiliğinden gitmez.

`balance` para puanda kuruş karşılığı puan, damgada damga sayısıdır; süresi dolmuşsa 0 görünür. Şubenin kendi programı varsa o şubenin bakiyesidir. `DISCOUNT` programında bakiyeyi göstermeyin.

| Durum | Kod | Ekran |
|---|---|---|
| `403` | `POS_KIOSK_MEMBER_OFF` | Bu yol kapatılmış, menüyü yenileyin |
| `403` | (kodsuz) | Oturum eski ya da kiosk kapalı, menüyü yenileyin |
| `404` | `POS_KIOSK_MEMBER_NOT_FOUND` | Kart tanınmadı |
| `429` | `POS_KIOSK_MEMBER_LIMIT` | Bu kioskta 15 dakikada 10 tanınmayan kart; `retryAfterSec` |
| `400` | `PHONE_INVALID` | Numara geçersiz |
| `429` | `CODE_COOLDOWN`, `CODE_LIMIT` | Yeni kod için bekleyin; `retryAfterSec`. Numara başına 60 sn ara, saatte 5, günde 10; kiosk başına saatte 20 |
| `409` | `SMS_DISABLED` | SMS sağlayıcısı bağlı değil: kart kodunu önerin |
| `409` | `SMS_FAILED` | Gönderilemedi, yeniden denensin |
| `400` | `WRONG_CODE` | `attemptsLeft` kadar hak kaldı (toplam 5) |
| `400` | `CODE_LOCKED`, `CODE_EXPIRED` | Yeni kod istenmeli |
| `409` | `LOYALTY_PROGRAM_INACTIVE` | Program kapatılmış, menüyü yenileyin |
| `403` | `POS_KIOSK_OUT_OF_SERVICE` | Kiosk hizmet dışı |

Yanıtı kaybolan `verify` aynı kodla yinelenebilir. Üye vazgeçerse `member` alanını göndermeyin; sonraki müşteri için menüyü yeniden alın (yeni `session`), eski giriş yeni oturumda geçmez.

## 4. Hesap

`POST /pos/qr/kiosk/quote` gövdesine:

| Alan | Anlamı |
|---|---|
| `member: true` | Sipariş, oturumda en son tanınan üye içindir |
| `loyaltyAmount` | Kullanılmak istenen tutar, kuruş. Boşsa en yükseği denenir |
| `loyaltyLine` | Yalnız ürün puanında: ödül alınacak kalemin `lines` içindeki sırası (0'dan) |

```json
{ "session": "…", "ticketToken": "…", "requestId": "…", "lines": [{ "menuItemId": "…", "quantity": 1 }], "member": true }
```

Yanıta `loyalty` eklenir; `total` üyenin kampanyalarıyla hesaplanır, puan düşülmeden önceki tutardır:

```json
{ "subtotal": 10000, "discount": 0, "total": 10000,
  "loyalty": { "canSpend": true, "reason": null, "amount": 3000, "maxAmount": 3000, "exact": false, "points": 3000, "remaining": 7000 } }
```

- `amount`: uygulanacak tutar, `points`: düşecek puan ya da damga, `remaining`: kasada ödenecek kalan.
- `exact: false` (para puan): üye `maxAmount`a kadar daha azını seçebilir. `exact: true` (damga, üye indirimi, ürün puanı): siparişe aynen `amount` gönderilir.
- Ürün puanında `rewards: [{ "line": 1, "name": "Kola", "amount": 4000, "points": 300 }]` seçenekleri gelir; seçimi `loyaltyLine` ile gönderin. Ödül kalemin bir adedidir.
- Hesap hiçbir şey yazmaz.

`canSpend: false` ise yalnız `reason` gelir; sipariş yine üyeye yazılabilir:

| `reason` | Anlamı |
|---|---|
| `SMS_REQUIRED` | Kartla girdi; harcamak için telefonunu doğrulasın |
| `NOT_ENOUGH` | Puan, damga ya da ödüle uygun ürün yok |
| `FREQUENCY` | Üye indirimi bu dönem kullanıldı |
| `FROZEN` | Üyelik dondurulmuş, görevliye yönlendirin |
| `SPEND_OFF` | Kioskta harcama kapalı (üye girdikten sonra kapatılmış da olabilir) |
| `NO_METHOD` | İşletmede sadakat ödeme yöntemi yok |
| `NOT_AVAILABLE` | Bu siparişte kullanılamaz, görevliye yönlendirin |

Şube fiyatı göstermiyorsa (`showRequestPrice: false`) hesap yine `{ "total": null }` döner, `loyalty` gelmez; harcama gönderilemez.

## 5. Sipariş

`POST /pos/qr/kiosk/order` aynı alanları alır. `loyaltyAmount` yoksa puan harcanmaz, sipariş üyeye yazılır. `member` yoksa sipariş üyesizdir.

```json
{ "session": "…", "ticketToken": "…", "requestId": "…", "lines": [{ "menuItemId": "…", "quantity": 1 }], "member": true, "loyaltyAmount": 3000 }
```

```json
{ "id": "…", "status": "APPROVED", "number": "15", "loyalty": { "amount": 3000, "points": 3000, "remaining": 7000, "paid": false } }
```

- `loyalty` yalnız `member: true` ile (ve fiyat gösteriliyorsa) gelir. `paid: true`: adisyon kapandı, kasaya gitmesi gerekmez. `remaining: 0` ama `paid: false`: işletme adisyonu elle kapatıyor.
- **Sipariş takibi** (`POST /pos/qr/kiosk/track`): üyenin siparişinde, fiyat gösteriliyorsa, yanıta güncel ödeme eklenir: `"payment": { "amount": 3000, "points": 3000, "remaining": 0, "paid": true, "refunded": 0 }`. Kasada sonradan alınan ödeme, silinen puan ödemesi ve iade (`refunded`) burada görünür; `status` mutfak aşamasıdır, ödemeyi anlatmaz. `payment: null`: adisyon iptal edildi ya da başka hesapla birleşti, tutar göstermeyin. Alan hiç yoksa sipariş üyesizdir, fiyat gizlidir ya da sunucu eskidir; ilk yanıttaki `loyalty` güncel sayılmaz.
- Yanıt kaybolursa **aynı `requestId` ve aynı gövdeyle** yineleyin: puan ikinci kez düşmez, kayıtlı sonuç döner.
- Giriş tek siparişte kullanılır.
- Adisyonda üye ve puan ödemesi görünür. Ödeme kasada iptal edilirse puan üyeye döner.

| Durum | Kod | Ekran |
|---|---|---|
| `409` | `POS_KIOSK_MEMBER_EXPIRED` | Giriş yok, 15 dakika doldu ya da kullanıldı: yeniden giriş. Hesapta da gelir |
| `409` | `POS_KIOSK_LOYALTY_CHANGED` | Bakiye ya da tutar değişti; varsa `maxAmount` ya da `reason`. **Sipariş yazılmadı**: hesabı yenileyip yeniden gönderin |
| `400` | (kodsuz) | `member` olmadan `loyaltyAmount` ya da `loyaltyLine` gönderildi; ya da masa QR'ından üye alanı geldi |

**Ekran kuralı:** müşterinin görmediği tutar gönderilmez. Sepet, ödül ya da hesaplanan tutar değişince puan seçimi kalkar ve yeniden istenir. Yazılıp uygulanmamış tutar varken sipariş gönderilmez.

## 6. Bu sözleşmede olmayanlar

- Kioskta yeni üye kaydı yoktur; üye kasada ya da mobil uygulamada açılır.
- Kalanı kioskta kartla ödeme ve ödeme cihazının kendiliğinden gün sonu yoktur; ödeme cihazı bağlantısı ister. Kalan kasada ödenir.
- Siparişten kazanılacak puan önceden gösterilmez.
