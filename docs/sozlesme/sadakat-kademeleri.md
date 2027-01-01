# Sadakat kademeleri: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. İşletme kademe adını, harcama sınırını ve oranını kendisi yazar. Kademe yazılmadıkça her şey bugünkü gibi çalışır. Tutarlar kuruş, oranlar on binde (500 = %5), `message` kişinin dilindedir.

**Yetenek bayrağı:** `GET /loyalty/scope` yanıtında `tiers: true`. Yoksa sunucu eskidir, bölümü göstermeyin.

## Kural (ekranda bir cümleyle anlatılmalı)

- Kademe, üyenin **puan yazılan alışverişlerinin net toplamına** bakar: iade ve iptal düşer, sadakatle ödenen kısım sayılmaz. Satışın kendisi sayılmaz; yeni oran bir sonraki alışverişte geçerlidir.
- `resetMonths` verilirse yalnız son o kadar ayın harcaması sayılır; üye kademeden düşebilir.
- Puan satış anındaki kademeyle yazılır. Oran ya da kademe sonradan değişince yazılmış puan değişmez.
- Kademe yalnız para puan (`POINTS`) ve yüzde indirimde (`DISCOUNT`) çalışır. Damgada oran yoktur. Ürün puanı (`productMode`) açıksa puan üründen gelir; kademenin oranı ve tavanı kullanılmaz, en az harcaması ise geçerlidir.

## Okuma: `GET /loyalty/tiers?businessId=`

Yetki: `LOYALTY_MANAGE` ya da `LOYALTY_OPERATE`. Kasa personelinde `members` alanı `null` gelir.

```json
{
  "businessId": "…", "programType": "POINTS", "supported": true, "enabled": true, "resetMonths": 12,
  "items": [
    { "name": "Dost", "threshold": 0, "rateBp": 300, "minSpend": null, "cap": null, "members": 120 },
    { "name": "Yıldız", "threshold": 500000, "rateBp": 700, "minSpend": 10000, "cap": 5000, "members": 8 }
  ],
  "updatedByName": "Ayşe", "updatedAt": "2027-03-01T09:00:00.000Z", "canEdit": true
}
```

`supported: false` ise program damgadır ya da yoktur. Hiç yazılmamışsa `items` boştur.

## Kademesi değişmek üzere olanlar: `GET /loyalty/tiers/moves?businessId=&branchId=`

Yetenek bayrağı: `GET /loyalty/tiers` yanıtında `moves: true` (kademeler etkin ve kişi programı yönetiyor). Yetki programı yazmakla aynıdır.

```json
{ "days": 30, "fallingTotal": 1, "nearTotal": 1,
  "falling": [{ "id": "…", "name": "Gül", "code": "SDK-…", "tier": "Yıldız", "to": "Dost", "amount": 30000, "on": "2027-01-12" }],
  "near": [{ "id": "…", "name": "Hakan", "code": "SDK-…", "tier": "Dost", "to": "Yıldız", "amount": 5000 }] }
```

- `falling`: yeni alışveriş gelmezse `days` gün içinde alt kademeye düşecekler; yalnız `resetMonths` varsa olur. `on` ilk düşeceği gün (alışverişin süresinin dolduğu gün), `to` o gün geçeceği kademe, `amount` o süre sonunda da kademede kalmak için gereken harcama.
- `near`: üst kademeye kalan tutar, üyenin sayılan alışverişlerinin ortalamasını aşmıyorsa. En az üç alışveriş gerekir. Düşecek üye burada yinelenmez.
- Dondurulmuş, arşivlenmiş ve silinmiş üye girmez. Her liste en çok 200 üye verir; toplamlar bütününü sayar.

## Kayıt: `PUT /loyalty/tiers`

```json
{ "businessId": "…", "enabled": true, "resetMonths": 12, "items": [{ "name": "Dost", "threshold": 0, "rateBp": 300, "minSpend": null, "cap": null }] }
```

| Alan | Kural |
|---|---|
| `enabled` | Zorunlu. `false` kademeleri silmez, bekletir |
| `resetMonths` | 1-36 ya da `null` (bütün harcama). Gönderilmezse aynen kalır |
| `items` | 1-10 kademe, sırası önemsiz. Gönderilmezse aynen kalır |
| `threshold` | İlk kademede 0. Ad ve sınır yinelenmez |
| `rateBp` | 0-10000; para puanda en çok 5000 |
| `minSpend` | `null`: programın en az harcaması |
| `cap` | Alışveriş başına en çok puan ya da indirim. `null`: puanda sınırsız, indirimde programın tavanı |

Yanıt okuma ile aynıdır. Yetki: işletmenin tamamında `LOYALTY_MANAGE`.

| Durum | Ne zaman |
|---|---|
| `400` | Alan kuralı bozuk; `message` hangisi olduğunu söyler |
| `403` | Yalnız şube yetkisi var ya da modül kapalı (`MODULE_DISABLED`) |
| `404` | İşletme bu hesapta değil |
| `409 TIERS_NOT_SUPPORTED` | Program damga ya da yok |

Program türü değişince ya da kurulum sıfırlanınca (`POST /pos-admin/loyalty/control/reset`) kademeler kendiliğinden kapanır (`enabled: false`), silinmez. Yeni türün oranını yazıp açın.

## Kademeyi gösteren yerler

- Kasa, `GET /pos/tickets/:id/loyalty`: `memberTier` üyenin kademesidir. Dolu olduğunda eski `tier` alanı `null` gelir; eski ekran sabit kademeyi yanlışlıkla göstermez. `program.discountRateBp`, `discountCap` ve `suggestedAmount` kademeyi zaten içerir.
- Üye ayrıntısı, `GET /loyalty/members/:id`: aynı biçimde `tier`.
- `GET /pos-admin/loyalty/control/insights`: `tiers` dağılımı işletmenin kademeleriyle gelir; biçimi değişmedi.

```json
{ "name": "Dost", "rateBp": 300, "spend": 120000, "resetMonths": 12, "next": { "name": "Yıldız", "threshold": 500000, "left": 380000 } }
```

`next: null` en üst kademedir. Kademe yoksa ya da kapalıysa alanın tamamı `null` olur.
