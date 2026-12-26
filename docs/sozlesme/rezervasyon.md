# Rezervasyon defteri: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı.

| Terminal (PIN oturumu) | Panel (`POS_MANAGE`, şube) | İş |
|---|---|---|
| `GET /pos/reservations?from&to` | `GET /pos-admin/reservations?branchId&from&to` | Gün listesi ve özeti; tarih yoksa bugün, en çok 62 gün |
| `POST /pos/reservations` | `POST /pos-admin/reservations` (`branchId` ile) | Yeni kayıt |
| `PUT /pos/reservations/:id` | `PUT /pos-admin/reservations/:id` | Düzenleme (`version` ile) |
| `POST /pos/reservations/:id/status` | `POST /pos-admin/reservations/:id/status` | `BOOKED`, `CANCELLED`, `NO_SHOW` |
| `POST /pos/reservations/:id/seat` | yok | Masaya oturtur, adisyonu açar; yanıt `{ reservation, ticketId }` |

Durumlar: `REQUESTED` (onay bekleyen istek), `BOOKED`, `WAITING` (kapıda bekleyen), `SEATED`, `CANCELLED`, `NO_SHOW`.

- Kayıt alanları: `guestName`, `partySize`, `startsAt` (saat dilimiyle; bekleyende boş), `durationMin` (120), `phone`, `note`, `tableIds`, `quotedMinutes`, `status`.
- `409 POS_RESERVATION_OVERLAP`: masa o saatte dolu. "Yine de kaydet" için `allowOverlap: true`.
- `409 POS_GUEST_BLOCKED`: misafir kara listede, `reason` gelir. "Yine de kaydet" için `allowBlocked: true`.
- `409 POS_RESERVATION_CHANGED`: kayıt başka yerde değişti, listeyi yenileyin.
- `shortOfSeats: true`: masaların sandalyesi yetmiyor, uyarı gösterin. `guest`: aynı telefonun geldi, gelmedi ve iptal sayıları ile kara liste sebebi.
- Oturtmada açılan adisyona misafirin adı ve kişi sayısı yazılır. İstek tekrarlanırsa aynı adisyon döner. Masa doluysa `409 TABLE_OCCUPIED`.
- Yanlış oturtma, adisyon boş kapatıldıktan sonra `status: "BOOKED"` ile geri alınır.
- `GET /pos/floor` masalarında, saatine 3 saatten az kalan ilk rezervasyon `reservation: { id, guestName, partySize, startsAt }` olarak gelir. Kayıt değişince `floor` olayı yayımlanır.

Kara liste (panel, işletme geneli): `GET /pos-admin/blocked-guests?businessId`, `POST` (`name`, `phone`, `reason`), `DELETE /:id`.

Telefon şifreli saklanır. Tarihi bir yılı geçen kayıtlarda ad, telefon ve not silinir, sayılar kalır.

Yapılmayan: misafirin internetten rezervasyon yapması, SMS hatırlatma ve ön ödeme (SMS ve ödeme kuruluşu ücretlidir).
