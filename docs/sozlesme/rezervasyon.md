# Rezervasyon, bekleme listesi ve misafir kartı: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Rezervasyon ve misafir şubeye aittir. Başka hesabın ya da şubenin kaydı `404`.

**Yetenek:** masa planında (`GET /pos/floor`) masaların `reservation` alanı varsa (boş da olsa) sunucu yenidir. Alan hiç yoksa sunucu eskidir, rezervasyon ekranını göstermeyin.

`K` = `/pos/terminal/reservations` (kasa oturumu) ya da `/pos/reservations/:branchId` (panel). Oturtma yalnız kasada, silme yalnız paneldedir; öteki uçlar iki yerde aynıdır.

## 1. İzinler

| İzin | Ne açar | Hazır roller |
|---|---|---|
| `POS_RESERVATION` | Bütün uçlar, misafir telefonu ve notu | Sahip, işletme müdürü, şube müdürü, vardiya sorumlusu |
| `POS_GUEST_HISTORY` | Gelmeme ve iptal sayısı, engel notu, engelleme, misafirin son 20 kaydı | Sahip, işletme müdürü, şube müdürü |
| `POS_MANAGE` (panel) | Misafir kartını silme (KVKK) | Sahip, işletme müdürü, şube müdürü |

Kasada ayrıca satış izni (`POS_SELL`) gerekir. Var olan rollere göçle yazıldı: garson atayabilen `POS_RESERVATION`, satış ekranını yöneten `POS_GUEST_HISTORY` aldı. Rezervasyon izni olmayan garson yalnız masa planındaki kısa bilgiyi görür.

**Gelmeme geçmişi izni olmayana sunucu ne gösterir**

- Misafirde `noShows`, `cancelled`, `lastNoShowAt`, `blocked`, `block` alanları hiç gelmez.
- Geçmiş iş gününde iptal de gelmeme de `CLOSED` görünür; kapanış saati, kişisi ve nedeni boştur. Aynı günün kaydı açık adıyla görünür, çünkü işareti çoğu kez kendisi koyar.
- Engelli misafire rezervasyon uyarısız açılır.

Ekran bu alanlar yokken "bilgi gizli" gibi bir şey yazmamalıdır.

## 2. Kayıt

```json
{
  "id": "…", "version": 1, "status": "CONFIRMED", "name": "Deniz Misafir", "partySize": 4, "note": null,
  "day": "2027-03-10", "time": "19:30", "startsAt": "2027-03-10T16:30:00.000Z", "endsAt": "2027-03-10T18:30:00.000Z", "durationMinutes": 120,
  "tables": [{ "id": "…", "name": "M1" }], "seatsShort": false, "late": false, "tableBusy": false,
  "ticket": null,
  "guest": { "id": "…", "name": "Deniz M.", "phone": "905321112233", "note": null, "visits": 3, "lastVisitAt": "…", "member": { "id": "…", "name": "…", "code": "…" },
             "noShows": 1, "cancelled": 0, "lastNoShowAt": "…", "blocked": true, "block": { "note": "…", "at": "…", "byName": "…" } },
  "seatedAt": null, "createdAt": "…", "createdByName": "…", "updatedByName": null, "closedAt": null, "closedByName": null, "closeReason": null
}
```

| `status` | Anlamı | Masa tutar mı |
|---|---|---|
| `PENDING` | Onay bekleyen istek | Hayır |
| `WAITING` | Bekleme listesi | Hayır |
| `CONFIRMED` | Onaylı | Evet |
| `SEATED` | Oturdu, adisyonu açık | Evet |
| `COMPLETED` | Adisyonu ödendi | Hayır |
| `TICKET_CANCELLED` | Oturdu ama adisyonu iptal edildi; yeniden oturtulabilir | Hayır |
| `CANCELLED`, `REJECTED`, `NO_SHOW` | İptal, reddedildi, gelmedi | Hayır |
| `CLOSED` | Geçmiş günün iptali ya da gelmemesi (izni olmayana) | Hayır |

- `name` rezervasyonun, `guest.name` müşteri kartının adıdır; farklı olabilir.
- `seatsShort`: masaların sandalyesi kişi sayısına yetmiyor. Yalnız uyarıdır, kayıt engellenmez.
- `late`: saatinden 15 dakika geçti, gelmedi. "Gelmedi" kendiliğinden işaretlenmez.
- `tableBusy`: saatine 30 dakikadan az kaldı (ya da geçti) ama masasında açık adisyon var.

## 3. Uçlar

Değiştiren her istek `clientRequestId` (UUID) taşır. Yanıt gelmezse **aynı** kimlikle yeniden gönderin: ikinci kayıt ya da adisyon açılmaz. Var olan kaydı değiştiren istek ekrandaki `version` değerini de taşır.

| Uç | Gövde | Yanıt |
|---|---|---|
| `GET K?day=YYYY-AA-GG` | | `{ day, today, timezone, serverNow, items, requests }` |
| `GET K/:id` | | kayıt |
| `POST K` | `{ clientRequestId, name, partySize, day, time, durationMinutes?, phone?, note?, tableIds?, status?, acceptBlocked? }` | `201` kayıt |
| `PUT K/:id` | `{ clientRequestId, version, …değişenler }` | kayıt |
| `POST K/:id/confirm` | `{ clientRequestId, version, day?, time?, durationMinutes?, tableIds?, acceptBlocked? }` | kayıt |
| `POST K/:id/reject`, `/cancel`, `/no-show` | `{ clientRequestId, version, reason? }` | kayıt |
| `POST K/:id/seat` (kasa) | `{ clientRequestId, version, tableIds?, ticketId?, newTicket?, guestCount?, durationMinutes? }` | kayıt |
| `POST K/suggest` | `{ partySize, day?, time?, durationMinutes?, exceptId? }` | `{ startsAt, endsAt, tables, suggested }` |

- **Liste:** `day` verilmezse bugünün iş günü. `items` o günün bütün kayıtları, `requests` gününe bakılmadan saati geçmemiş bütün onay bekleyenlerdir. Bekleme listesi, `items` içindeki `WAITING` kayıtlarıdır; sırası `createdAt`.
- **Açma:** `status` verilmezse `CONFIRMED`; `PENDING` istek, `WAITING` bekleme. `WAITING` için gün ve saat gerekmez (şu an sayılır). `tableIds` boş olabilir, masa sonra verilir. İlk masa adisyonun açılacağı masadır; en çok 10 masa.
- **Güncelleme:** gönderilmeyen alan değişmez, `note` ve `phone` için `null` boşaltır. Oturan misafirde gün, saat ve masa değişmez (`409 RESERVATION_STATE`); masası adisyonun "Masa taşı" işlemiyle değişir, `durationMinutes` oturduğu andan sayılır.
- **Onay:** isteği onaylar, bekleyeni rezervasyona çevirir, yanlış kapatılanı (iptal, ret, gelmedi) geri açar. Masa yeniden denetlenir.
- **Gelmedi:** yalnız `CONFIRMED` ve saati gelmiş kayıtta.
- **Öneri:** `tables` her masa için `{ id, name, seats, areaId, areaName, free, occupied }`; `free` aralıkta rezervasyon yok, `occupied` şu an açık adisyon var. `suggested` yeten en küçük masa, yoksa aynı bölümde birlikte yeten masalar; yer yoksa `[]`. `exceptId`: düzenlenen kaydın kendi masaları boş sayılır.

**Saatler** şubenin saatidir. 00:30 takvimde ertesi gündür: `day` olarak ertesi günü gönderin. Listede ise satıştaki gibi iş gününe girer: şubenin iş günü 04:00'te bitiyorsa önceki günün listesinde görünür. Saatin ileri alındığı gece olmayan saat `400` alır. Süre gerçek dakikadır.

## 4. Oturtma ve adisyon

1. Masa boşsa yeni adisyon açılır: ad, kişi sayısı ve telefon (üyeyse üyeliği) adisyona geçer. Kasa açılışı, masalı satış gibi adisyon kuralları aynen geçerlidir ve kendi hata kodlarını verir.
2. Masada açık adisyon varsa `409 TABLE_OCCUPIED` ve `tickets: [{ id, number, tableId }]` döner. Kasiyere sorun: `ticketId` ile o adisyona bağlayın ya da `newTicket: true` ile ayrı adisyon açın (işletme masada birden çok adisyona izin veriyorsa). Bağlanan adisyonun dolu alanları değişmez.
3. Süre verilmezse rezervasyondaki süre oturduğu andan başlar ve sıradaki rezervasyona kadar **kısalır**: `endsAt` misafire söylenecek "masa şu saatte lazım" bilgisidir. Süreyi elle verirseniz kısalmaz, çakışırsa `409`.
4. Bekleyen misafir (`WAITING`) doğrudan oturtulur; onay bekleyen istek önce onaylanır.

Adisyon sonradan değişince rezervasyona ayrıca istek gerekmez, okunurken izlenir:

| Adisyonda | Rezervasyonda |
|---|---|
| Masa taşıma | Yalnız yeni masa tutulur; ayrılan masalardan birine taşındıysa hepsi kalır |
| Birleştirme | Birleştiği adisyonu ve onun masasını izler |
| Birleştirmeyi geri alma | Kendi adisyonuna ve masasına döner |
| Ödeme | `COMPLETED`, masalar boşalır; adisyon yeniden açılırsa `SEATED` olur |
| İptal | `TICKET_CANCELLED`, masalar boşalır, ziyaret sayılmaz |

Rezervasyonlu masaya kapıdan gelen misafir oturtulabilir, adisyon da taşınabilir: sunucu engellemez, plan uyarır.

## 5. Masa planı

`GET /pos/floor` içindeki her masada `reservation`: 3 saat içinde başlayacak ya da gecikmiş ilk onaylı rezervasyon, yoksa `null`:

```json
{ "id": "…", "name": "Deniz Misafir", "partySize": 4, "startsAt": "…", "minutesUntil": 25, "late": false }
```

Telefon, not ve engel taşımaz; planı gören herkese gelir. Rezervasyon değişince kasalara mevcut `floor` olayı gider; plan ve liste yenilenmelidir. Dakikayı `serverNow` ile güncel tutun.

## 6. Misafir kartı

Ayrı defter yoktur: misafir, paket servisteki müşteri kartıdır (`docs/sozlesme/musteri-karti.md`). Telefon verilince kart bulunur, yoksa açılır. Kayıtlı ad değişmez. Telefonsuz rezervasyonun kartı olmaz (`guest: null`).

| Uç | Gövde | Yanıt |
|---|---|---|
| `POST K/guests/lookup` | `{ phone }` | `{ guest }`, tanınmıyorsa `{ "guest": null }` |
| `GET K/guests/:id` | | `{ guest, reservations? }` |
| `PUT K/guests/:id` | `{ note?, block? }` | aynı |
| `DELETE K/guests/:id` (panel) | | `{ id, erased: true }` |

- `reservations` (son 20 kayıt) yalnız `POS_GUEST_HISTORY` izniyle gelir.
- `block` dolu metinse misafir engellenir, `null` engeli kaldırır. İzni olmayanın gönderdiği `block` her zaman `403` alır; ekran alanı göstermemeli ve göndermemelidir.
- Engelli misafire kayıt açarken izinli kişi `409 RESERVATION_GUEST_BLOCKED` alır. Notu gösterin, onaylarsa isteği `acceptBlocked: true` ile yeniden gönderin.
- Silme (KVKK): kart, adresler, not ve engel silinir; rezervasyonlar "Silinmiş misafir" adıyla sayı olarak kalır. Engel de silindiği için kişi yeniden gelirse tanınmaz; silmeden önce bunu söyleyin. Sadakat üyeliği ayrıdır: üye silinince rezervasyon adları, misafir notu ve engel notu da silinir.

## 7. Hatalar

| Kod | Durum | Ne yapmalı |
|---|---|---|
| `RESERVATION_CONFLICT` | 409 | `conflicts: [{ reservationId, tableId, tableName, startsAt, endsAt }]`; başka masa ya da saat önerin |
| `RESERVATION_VERSION_CONFLICT` | 409 | Başkası değiştirdi; kaydı yenileyin (`version` günceldir) |
| `RESERVATION_STATE` | 409 | Durum bu işleme uygun değil; listeyi yenileyin |
| `RESERVATION_NOT_DUE` | 409 | "Gelmedi" için saati gelmedi ya da oturtmaya bir günden çok var |
| `RESERVATION_GUEST_BLOCKED` | 409 | Uyarıyı gösterin, `acceptBlocked` ile yineleyin |
| `RESERVATION_REQUEST_USED` | 409 | Yeni `clientRequestId` üretin |
| `TABLE_OCCUPIED`, `TICKET_LOCKED`, `TICKET_CLOSED` | 409 | Adisyon hataları; ilki için bölüm 4 |
| `GUEST_BUSY` | 409 | Açık rezervasyonu ya da siparişi var, silinmez |
| `RESERVATION_TIME_REQUIRED`, `RESERVATION_TIME_INVALID`, `RESERVATION_PAST` | 400 | Gün ve saat alanında gösterin |
| `RESERVATION_TABLE_REQUIRED`, `RESERVATION_TICKET_NO_TABLE`, `POS_TABLE_NOT_FOUND` | 400 | Masa seçtirin |
| `RESERVATION_NOT_ALLOWED`, `GUEST_BLOCK_NOT_ALLOWED` | 403 | İzin yok |
| `RESERVATION_NOT_FOUND`, `GUEST_NOT_FOUND` | 404 | |

## 8. Sonra

- Misafire SMS ya da e-posta (onay, hatırlatma, "masanız hazır") gönderilmez.
- Herkese açık rezervasyon sayfası yoktur; `PENDING` istek şimdilik panelden ya da kasadan girilir.
- Süre (120 dk), gecikme (15 dk), planda görünme (3 saat) şimdilik sabittir; şube ayarı yoktur.
- Ziyaret sonrası misafir yorumu bu işin parçası değildir.
