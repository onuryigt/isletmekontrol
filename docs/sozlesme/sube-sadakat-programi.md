# Şubenin kendi sadakat programı: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. İşletme bir şubeyi ortak sadakat programından ayırır; o şubenin satışı artık yalnız kendi programına yazılır. Hiçbir şube ayrılmadıkça her şey bugünkü gibi çalışır. Tutarlar kuruş, oranlar on binde, `message` kişinin dilindedir.

**Yetenek bayrağı:** `GET /loyalty/scope` yanıtında `branchPrograms: true`. Yoksa bölümü göstermeyin. Aynı yanıtta her şubenin `ownProgram` alanı kendi programını (`{ "name", "active" }`) ya da `null` (ortak program) verir.

## Kural

- Üye, kart kodu ve telefonuyla işletmede **tektir**. Ayrılan şubede ayrı bir bakiyesi olur; ziyaret sayısı ve son geliş ortaktır.
- Ayırırken **yalnız o şubede kullanılmış kartlar** (ya da orada açılıp hiç kullanılmamış olanlar) bütün bakiye, geçmiş ve bekleyen düzeltme talepleriyle taşınır.
- Başka şubede de kullanılmış kartın bakiyesi **ortak programda kalır**. Bu kart ayrılan şubede 0 ile başlar, eski bakiyesini öbür şubelerde kullanır. Ekran bunu onaydan önce göstermelidir (`staying`).
- Şube ortak programa dönünce bakiyeler toplanır. Hiçbir adımda puan silinmez.
- Şubenin kuralları ayrılma anındaki ortak programdan kopyalanır, sonra ayrı düzenlenir. Kademeler de kopyalanır; ortak programda kademe yoksa şube kademesiz başlar.
- Program türü (damga, para puan, yüzde indirim), ürün puanı, puan kazandıran ürünler ve kart görünümü ortaktır. Ayrılmış şube varken tür değişmez (`409`).

## Uçlar

Hepsi `LOYALTY_MANAGE` ister. Taşımalar işletmenin tamamında yetki ister; şube yetkilisi yalnız kendi şubesinin programını düzenler.

### `GET /loyalty/branch-programs?businessId=`

```json
{
  "businessId": "…", "programType": "POINTS", "programName": "Ortak Kart", "programActive": true, "canMove": true,
  "items": [
    { "branchId": "…", "branchName": "Merkez", "archived": false, "own": null },
    { "branchId": "…", "branchName": "Kadıköy", "archived": false, "own": {
      "name": "Kadıköy Kart", "active": true, "stampThreshold": 10, "stampReward": "Bedava kahve", "earnRateBp": 500, "minSpend": 0,
      "discountRateBp": 1000, "discountCap": null, "discountFrequency": "UNLIMITED", "expiryDays": null,
      "startedAt": "2027-03-01T09:00:00.000Z", "updatedByName": "Ayşe", "updatedAt": "2027-03-01T09:00:00.000Z",
      "cards": 42, "balance": 185000 } }
  ]
}
```

`canMove: false` ise ayır ve geri döndür düğmelerini göstermeyin. Damga programında `balance` damga sayısıdır.

### `GET /loyalty/branch-programs/:branchId/preview`

Onay penceresinden önce çağrılır. `action` şubenin bugünkü durumuna göre `SPLIT` ya da `JOIN` gelir.

```json
{
  "branchId": "…", "branchName": "Kadıköy", "action": "SPLIT",
  "moving": { "cards": 42, "balance": 185000 },
  "staying": { "cards": 7, "balance": 31000 },
  "blocked": null
}
```

`JOIN`'de `staying` boştur. `blocked` doluysa (`{ "code", "message" }`) onayı kapatıp iletiyi gösterin.

### `POST /loyalty/branch-programs/:branchId/split` ve `…/join`

İstek, ön izlemedeki `moving` değerini aynen geri gönderir: `{ "confirm": { "cards": 42, "balance": 185000 } }`

Yanıt: `{ "branchId", "moved": { "cards", "balance" } }`; ayırmada ayrıca `program` (yukarıdaki `own` alanları, `cards` ve `balance` hariç).

### `PUT /loyalty/branch-programs/:branchId`

`name` ve `active` zorunlu; öteki kural alanları (`earnRateBp`, `minSpend`, `stampThreshold`, `stampReward`, `discountRateBp`, `discountCap`, `discountFrequency`, `expiryDays`) gönderilmezse aynen kalır. Sınırlar `PUT /loyalty/program` ile aynıdır.

### Kademeler

`GET /loyalty/tiers` ve `PUT /loyalty/tiers` isteğe bağlı `branchId` alır; verilirse o şubenin kendi kademeleridir. Yanıtta `branchId` hangi programın döndüğünü söyler. Bkz. `sadakat-kademeleri.md`.

## Hata kodları

| Durum | Ne zaman |
|---|---|
| `403` | Yetki yok ya da modül kapalı (`MODULE_DISABLED`) |
| `404` | Şube bu hesapta değil ya da işletmenin sadakat programı yok |
| `409 LOYALTY_MOVE_CHANGED` | Ön izlemeden sonra kart ya da bakiye değişti; yeni değer `moving` alanında, yeniden onaylatın |
| `409 LOYALTY_OPEN_TICKETS` | Şubede sadakatle ödeme alınmış açık adisyon var; sayı `tickets` alanında |
| `409 LOYALTY_LAST_BRANCH` | Ortak programda en az bir şube kalmalı |
| `409 LOYALTY_ALREADY_SPLIT` | Şube zaten ayrı |
| `409 NO_OWN_PROGRAM` | Şubenin kendi programı yok |

Taşıma sürerken aynı işletmede üyeli satış ve puan işlemi sırada bekler (30.000 kartta yaklaşık 10 saniye). Bekleme uzarsa `503 BUSY` döner, işlem yapılmamıştır ve yinelenebilir. Onay penceresi taşımayı sakin saatte yapmayı önermelidir.

## Bakiyeyi gösteren yerler

| Yer | Alan |
|---|---|
| Üye ayrıntısı, üye listesi, kart kayıtları (`view=cards`), müşteri uygulaması | `balance` ortak bakiye; yeni `branchBalances`: `[{ "branchId", "branchName", "programName", "balance" }]` (uygulamada `member` ile aynı düzeyde) |
| `GET /loyalty/members?branchId=` | İsteğe bağlı. Verilirse `balance` ve `available` o şubede geçerli programdan gelir. Puan ver ve ödül ekranı seçili şubeyi göndermelidir |
| `POST /loyalty/members/:id/adjust` | İsteğe bağlı `branchId`: o şubenin bakiyesi düzeltilir. Şubenin kendi programı yoksa `400` |
| Düzeltme talepleri | `programBranchId`, `programBranchName`; `balance` o programındır |
| Hareketler | `programBranchId`: boşsa ortak program |
| Kasa | Değişmedi: kasa her zaman kendi şubesinin programını ve bakiyesini gösterir |
| Sadakat raporu, üye raporu, kurulum özeti, kart dışa aktarımı | Bakiye bütün programların toplamıdır |

Kutlama puanı, hediye puanı ve uygulamadaki hediye kataloğu ortak bakiyeyi kullanır.
